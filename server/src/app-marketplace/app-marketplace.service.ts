import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { AppPaymentReceipt } from './app-payment-receipt.entity';
import { randomUUID } from 'crypto';
import {
  AppEntitlement,
  type AppEntitlementStatus,
} from './app-entitlement.entity';
import { PalmPesaService, type PalmPesaCallback } from '../creators/palmpesa.service';
import { PayPalCheckoutService } from './paypal-checkout.service';

const DAY_MS = 86_400_000;
const TRIAL_MS = 14 * DAY_MS;
const PAID_PERIOD_MS = 30 * 24 * 60 * 60 * 1000;
const APP_PRICE_TZS = 25_000;
const APP_PRICE_USD = 10;
const TX_PREFIX = 'appsub_';

export type AppAccess = 'trial' | 'active' | 'expired' | 'pending' | 'failed';

export interface AppEntitlementView {
  appId: string;
  access: AppAccess;
  installedAt: number;
  trialEndsAt: number;
  periodEndsAt: number | null;
  daysRemaining: number;
  priceTzs: number;
  priceUsd: number;
  paymentProviders: {
    palmPesa: boolean;
    paypal: boolean;
  };
}

@Injectable()
export class AppMarketplaceService {
  private readonly logger = new Logger(AppMarketplaceService.name);

  constructor(
    @InjectRepository(AppEntitlement)
    private readonly repo: Repository<AppEntitlement>,
    private readonly palmPesa: PalmPesaService,
    private readonly paypal: PayPalCheckoutService,
  ) {}

  billingDetails() {
    return {
      trialDays: TRIAL_MS / DAY_MS,
      periodDays: PAID_PERIOD_MS / DAY_MS,
      priceTzs: APP_PRICE_TZS,
      priceUsd: APP_PRICE_USD,
      paymentMethods: {
        palmPesa: this.palmPesa.isConfigured() ? 'configured' : 'unavailable',
        paypal: !this.paypal.isConfigured() ? 'unavailable'
          : this.paypal.checkoutMode() === 'sandbox' ? 'test' : 'configured',
      },
    };
  }

  private appName(appId: string): string {
    return appId.split('-').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
  }

  private view(record: AppEntitlement, now = Date.now()): AppEntitlementView {
    const trialEndsAt = record.trialEndsAt.getTime();
    const paid = !!record.currentPeriodEndsAt && record.currentPeriodEndsAt.getTime() > now;
    const trial = !paid && trialEndsAt > now;
    let access: AppAccess;
    if (paid) access = 'active';
    else if (trial) access = 'trial';
    else if (record.status === 'pending') access = 'pending';
    else if (record.status === 'failed') access = 'failed';
    else access = 'expired';

    return {
      appId: record.appId,
      access,
      installedAt: record.installedAt.getTime(),
      trialEndsAt,
      periodEndsAt: record.currentPeriodEndsAt?.getTime() ?? null,
      daysRemaining: access === 'trial'
        ? Math.max(0, Math.ceil((trialEndsAt - now) / DAY_MS))
        : access === 'active' && record.currentPeriodEndsAt
          ? Math.max(0, Math.ceil((record.currentPeriodEndsAt.getTime() - now) / 86_400_000))
          : 0,
      priceTzs: APP_PRICE_TZS,
      priceUsd: APP_PRICE_USD,
      paymentProviders: {
        palmPesa: this.palmPesa.isConfigured(),
        paypal: this.paypal.isConfigured(),
      },
    };
  }

  private async syncStatus(record: AppEntitlement): Promise<AppEntitlement> {
    const current = this.view(record);
    const status: AppEntitlementStatus =
      current.access === 'trial' ? 'trialing' :
        current.access === 'active' ? 'active' :
          current.access === 'pending' ? 'pending' :
            current.access === 'failed' ? 'failed' : 'expired';
    if (record.status !== status) {
      record.status = status;
      return this.repo.save(record);
    }
    return record;
  }

  async list(userId: string): Promise<AppEntitlementView[]> {
    const records = await this.repo.find({ where: { userId }, order: { installedAt: 'ASC' } });
    return Promise.all(records.map(async (record) => this.view(await this.syncStatus(record))));
  }

  async install(userId: string, appId: string): Promise<AppEntitlementView> {
    const existing = await this.repo.findOne({ where: { userId, appId } });
    if (existing) return this.view(await this.syncStatus(existing));

    const now = Date.now();
    const record = await this.repo.save(this.repo.create({
      userId,
      appId,
      status: 'trialing',
      installedAt: new Date(now),
      trialEndsAt: new Date(now + TRIAL_MS),
      amountTzs: 0,
      amountUsd: 0,
    }));
    this.logger.log(`Started 14-day trial for ${userId}/${appId}.`);
    return this.view(record);
  }

  private async requireEntitlement(userId: string, appId: string): Promise<AppEntitlement> {
    const record = await this.repo.findOne({ where: { userId, appId } });
    if (!record) throw new NotFoundException('Install this app before purchasing it.');
    return record;
  }

  async initiatePalmPesa(userId: string, appId: string, msisdn: string) {
    const record = await this.requireEntitlement(userId, appId);
    if (record.provider === 'palmpesa' && record.status === 'pending' &&
        record.transactionId && record.palmPesaOrderId) {
      const previous = await this.reconcilePalmPesa(record);
      if (previous !== 'failed') {
        return { transactionId: record.transactionId, orderId: record.palmPesaOrderId, amount: APP_PRICE_TZS, appId };
      }
    }
    const transactionId = `${TX_PREFIX}${randomUUID()}`;
    const { order_id } = await this.palmPesa.requestCheckoutPayment({
      name: `KobeOS ${this.appName(appId)}`,
      email: `${userId}@kobeos.local`,
      phone: msisdn,
      amount: APP_PRICE_TZS,
      transactionId,
      callbackUrl: `${this.palmPesa.callbackBase.replace(/\/$/, '')}/api/app-marketplace/palmpesa/callback`,
    });
    record.status = 'pending';
    record.provider = 'palmpesa';
    record.transactionId = transactionId;
    record.palmPesaOrderId = order_id;
    record.amountTzs = APP_PRICE_TZS;
    record.callbackPayload = null;
    record.palmPesaTransId = null;
    record.channel = null;
    await this.repo.save(record);
    return { transactionId, orderId: order_id, amount: APP_PRICE_TZS, appId };
  }

  async initiatePayPal(userId: string, appId: string) {
    const record = await this.requireEntitlement(userId, appId);
    const result = await this.paypal.createOrder({
      appId,
      appName: this.appName(appId),
      amountUsd: APP_PRICE_USD,
      entitlementId: record.id,
    });
    record.status = 'pending';
    record.provider = 'paypal';
    record.paypalOrderId = result.orderId;
    record.transactionId = `paypal_${result.orderId}`;
    record.amountUsd = APP_PRICE_USD;
    record.callbackPayload = null;
    await this.repo.save(record);
    return { ...result, amount: APP_PRICE_USD, currency: 'USD', appId };
  }

  async capturePayPal(userId: string, appId: string, orderId: string) {
    const record = await this.requireEntitlement(userId, appId);
    if (record.provider !== 'paypal' || record.paypalOrderId !== orderId) {
      throw new BadRequestException('PayPal order does not match this app.');
    }
    const previousOrder = record.callbackPayload as { status?: string } | null | undefined;
    if (previousOrder?.status === 'COMPLETED') {
      const current = this.view(record);
      return {
        status: current.access,
        appId,
        periodEndsAt: record.currentPeriodEndsAt?.getTime(),
      };
    }
    const order = await this.paypal.captureOrder(orderId);
    const captures = order.purchase_units?.flatMap((unit) => unit.payments?.captures ?? []) ?? [];
    const settled = order.status === 'COMPLETED' && captures.some((capture) =>
      capture.status === 'COMPLETED' && capture.amount?.currency_code === 'USD' &&
      Number(capture.amount.value) === Number(record.amountUsd));
    if (!settled) return { status: 'pending', appId };

    return this.repo.manager.transaction(async (manager) => {
      const repo = manager.getRepository(AppEntitlement);
      const current = await repo.findOne({ where: { id: record.id }, lock: { mode: 'pessimistic_write' } });
      if (!current || current.paypalOrderId !== orderId || current.provider !== 'paypal') {
        throw new BadRequestException('PayPal order does not match the current subscription payment.');
      }
      if (current.callbackPayload?.status !== 'COMPLETED') {
        this.activate(current);
        current.callbackPayload = order as unknown as Record<string, unknown>;
        await repo.save(current);
        await this.recordReceipt(manager, current, 'paypal', orderId);
      }
      return { status: this.view(current).access, appId, periodEndsAt: current.currentPeriodEndsAt?.getTime() };
    });
  }

  async paymentStatus(userId: string, transactionId: string) {
    const record = await this.repo.findOne({ where: { userId, transactionId } });
    if (!record) throw new NotFoundException('Payment transaction not found.');
    if (record.provider === 'palmpesa' && record.palmPesaOrderId) {
      await this.reconcilePalmPesa(record);
      const latest = await this.requireEntitlement(userId, record.appId);
      return {
        status: this.view(latest).access,
        appId: latest.appId,
        periodEndsAt: latest.currentPeriodEndsAt?.getTime() ?? null,
      };
    }
    return {
      status: this.view(await this.syncStatus(record)).access,
      appId: record.appId,
      periodEndsAt: record.currentPeriodEndsAt?.getTime() ?? null,
    };
  }

  async reconcilePalmPesaCallback(transactionId: string, orderId: string): Promise<void> {
    if (!transactionId?.startsWith(TX_PREFIX) || !orderId?.startsWith('PALMPESAV2')) return;
    const record = await this.repo.findOne({
      where: { transactionId, palmPesaOrderId: orderId, provider: 'palmpesa' },
    });
    if (record) await this.reconcilePalmPesa(record);
  }

  async reconcileRecordedPalmPesa(transactionId: string) {
    const record = await this.repo.findOne({ where: { transactionId, provider: 'palmpesa' } });
    if (!record?.palmPesaOrderId) throw new NotFoundException('PalmPesa order not found.');
    if (await this.repo.manager.getRepository(AppPaymentReceipt).existsBy({ transactionId })) return { status: 'active' };
    const orderId = record.palmPesaOrderId;
    if (orderId.startsWith('PALMPESAV2') && record.callbackPayload?.status !== 'COMPLETED') {
      return { status: await this.reconcilePalmPesa(record) };
    }
    if (orderId.startsWith('PALMPESAV2')) {
      const payment = await this.palmPesa.checkoutPaymentStatus(orderId);
      if (payment.order_id !== orderId || payment.transaction_id !== transactionId ||
          payment.currency !== 'TZS' || Number(payment.amount) !== Number(record.amountTzs)) {
        throw new BadRequestException('PalmPesa payment details do not match this subscription.');
      }
      if (payment.status === 'COMPLETED') await this.recordReceipt(this.repo.manager, record, 'palmpesa', orderId);
      return { status: payment.status };
    }
    const result = await this.palmPesa.getOrderStatus(orderId);
    const payment = result.data?.find(item => item.order_id === orderId && item.reference === transactionId);
    if (!payment || Number(payment.amount) !== Number(record.amountTzs)) {
      throw new BadRequestException('PalmPesa order details do not match the subscription.');
    }
    if (payment.payment_status === 'COMPLETED') {
      if (record.callbackPayload?.payment_status !== 'COMPLETED') await this.reconcilePalmPesa(record);
      await this.recordReceipt(this.repo.manager, record, 'palmpesa', orderId);
    }
    return { status: payment.payment_status };
  }

  private async recordReceipt(
    manager: EntityManager,
    record: AppEntitlement,
    provider: 'palmpesa' | 'paypal',
    orderId: string,
  ) {
    if (!record.transactionId) throw new BadRequestException('Payment transaction reference is missing.');
    await manager.getRepository(AppPaymentReceipt).createQueryBuilder().insert().values({
      transactionId: record.transactionId,
      orderId,
      appId: record.appId,
      provider,
      currency: provider === 'palmpesa' ? 'TZS' : 'USD',
      amount: provider === 'palmpesa' ? record.amountTzs : record.amountUsd,
    }).orIgnore().execute();
  }

  private async reconcilePalmPesa(record: AppEntitlement): Promise<'active' | 'pending' | 'failed'> {
    if (record.callbackPayload?.status === 'COMPLETED' || record.callbackPayload?.payment_status === 'COMPLETED') {
      return 'active';
    }
    if (!record.palmPesaOrderId) return 'pending';
    if (!record.palmPesaOrderId.startsWith('PALMPESAV2')) {
      const result = await this.palmPesa.getOrderStatus(record.palmPesaOrderId);
      const payment = result.data?.find((item) => item.order_id === record.palmPesaOrderId);
      if (!payment || Number(payment.amount) !== Number(record.amountTzs)) return 'pending';
      if (payment.payment_status === 'COMPLETED' || payment.payment_status === 'FAILED') {
        await this.handlePalmPesaCallback({
          order_id: payment.order_id,
          reference: record.transactionId ?? undefined,
          payment_status: payment.payment_status,
          data: [payment],
        });
        return payment.payment_status === 'COMPLETED' ? 'active' : 'failed';
      }
      return 'pending';
    }
    const payment = await this.palmPesa.checkoutPaymentStatus(record.palmPesaOrderId);
    if (payment.transaction_id !== record.transactionId ||
        payment.order_id !== record.palmPesaOrderId ||
        payment.currency !== 'TZS' || Number(payment.amount) !== Number(record.amountTzs)) {
      throw new BadRequestException('PalmPesa payment details do not match this subscription.');
    }
    const settled = payment.status === 'COMPLETED';
    const failed = ['CANCELLED', 'REJECTED', 'INITIATION_FAILED', 'EXPIRED'].includes(payment.status);
    if (!settled && !failed) return 'pending';

    await this.repo.manager.transaction(async (manager) => {
      const repo = manager.getRepository(AppEntitlement);
      const current = await repo.findOne({ where: { id: record.id }, lock: { mode: 'pessimistic_write' } });
      if (!current || current.transactionId !== payment.transaction_id ||
          current.callbackPayload?.status === 'COMPLETED') return;
      if (settled) this.activate(current);
      else current.status = 'failed';
      current.callbackPayload = { ...payment };
      await repo.save(current);
      if (settled) await this.recordReceipt(manager, current, 'palmpesa', payment.order_id);
    });
    return settled ? 'active' : 'failed';
  }

  private activate(record: AppEntitlement) {
    const now = Date.now();
    const existingEnd = record.currentPeriodEndsAt?.getTime() ?? 0;
    const startsAt = Math.max(now, existingEnd);
    record.status = 'active';
    record.currentPeriodEndsAt = new Date(startsAt + PAID_PERIOD_MS);
  }

  async handlePalmPesaCallback(payload: PalmPesaCallback): Promise<void> {
    const transactionId = payload.reference ?? payload.order_id;
    if (!transactionId?.startsWith(TX_PREFIX)) return;
    const record = await this.repo.findOne({ where: { transactionId } });
    if (!record) {
      this.logger.warn(`App payment callback for unknown transaction ${transactionId}.`);
      return;
    }
    if (record.provider !== 'palmpesa' || record.palmPesaOrderId?.startsWith('PALMPESAV2')) return;
    const previousCallback = record.callbackPayload as PalmPesaCallback | null | undefined;
    if (
      payload.payment_status === 'COMPLETED' &&
      previousCallback?.payment_status === 'COMPLETED'
    ) {
      this.logger.log(`Ignoring duplicate app payment callback for ${transactionId}.`);
      return;
    }
    record.callbackPayload = payload as unknown as Record<string, unknown>;
    if (payload.payment_status === 'COMPLETED') {
      this.activate(record);
      record.palmPesaTransId = payload.data?.[0]?.transid ?? null;
      record.channel = payload.data?.[0]?.channel ?? null;
    } else if (payload.payment_status === 'FAILED') {
      record.status = 'failed';
    }
    await this.repo.save(record);
  }
}
