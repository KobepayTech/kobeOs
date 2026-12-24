import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { finalFailure, recordVerifiedPayment, validateCheckout, validateSubscriptionPhone, verifySubscriptionPayment } from './verified-subscription-payment';
import { AppPaymentReceipt } from './app-payment-receipt.entity';
import { randomUUID } from 'crypto';
import {
  AppEntitlement,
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
    // View computes access from timestamps. Do not overwrite in-flight payment state.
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
    validateSubscriptionPhone(msisdn);
    const entitlement = await this.requireEntitlement(userId, appId);
    let record = await this.repo.manager.transaction(async manager => {
      const repo = manager.getRepository(AppEntitlement);
      const current = await repo.findOne({ where:{id:entitlement.id}, lock:{mode:'pessimistic_write'} });
      if (!current) throw new NotFoundException('App not found.');
      if (current.status === 'pending') {
        if (current.provider !== 'palmpesa') throw new BadRequestException('Complete the pending payment first.');
        return current;
      }
      current.status = 'pending';
      current.provider = 'palmpesa';
      current.transactionId = `${TX_PREFIX}${randomUUID()}`;
      current.palmPesaOrderId = null;
      current.amountTzs = APP_PRICE_TZS;
      current.callbackPayload = null;
      current.palmPesaTransId = null;
      current.channel = null;
      return repo.save(current);
    });
    if (!record.palmPesaOrderId) {
      const payment = validateCheckout(await this.palmPesa.requestCheckoutPayment({
        name: `KobeOS ${this.appName(appId)}`,
        email: `${userId}@kobeos.local`, phone: msisdn, amount: APP_PRICE_TZS, transactionId: record.transactionId!,
        callbackUrl: `${this.palmPesa.callbackBase.replace(/\/$/, '')}/api/app-marketplace/palmpesa/callback`,
      }), record.transactionId!, APP_PRICE_TZS);
      await this.repo.update({ id: record.id, transactionId: record.transactionId! }, { palmPesaOrderId: payment.order_id });
      record = (await this.repo.findOneBy({ transactionId: record.transactionId! }))!;
    }
    if (record.status === 'pending') await this.reconcilePalmPesa(record);
    return { transactionId: record.transactionId, orderId: record.palmPesaOrderId, amount: APP_PRICE_TZS, appId };
  }

  async initiatePayPal(userId: string, appId: string) {
    const entitlement = await this.requireEntitlement(userId, appId);
    return this.repo.manager.transaction(async manager => {
    const repo = manager.getRepository(AppEntitlement);
    const record = await repo.findOne({where:{id:entitlement.id}, lock:{mode:'pessimistic_write'}});
    if (!record) throw new NotFoundException('App not found.');
    if (record.provider === 'palmpesa' && record.status === 'pending') throw new BadRequestException('Complete the pending mobile money payment first.');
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
    await repo.save(record);
    return { ...result, amount: APP_PRICE_USD, currency: 'USD', appId };
    });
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
    if (record.provider === 'palmpesa') {
      const status = await this.reconcilePalmPesa(record);
      const latest = await this.requireEntitlement(userId, record.appId);
      return {
        status,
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
    const record = await this.repo.findOne({ where: { transactionId, provider: 'palmpesa' } });
    if (record) await this.reconcilePalmPesa(record, orderId);
  }

  async reconcileRecordedPalmPesa(transactionId: string) {
    const record = await this.repo.findOne({ where: { transactionId, provider: 'palmpesa' } });
    if (!record?.palmPesaOrderId) throw new NotFoundException('PalmPesa order not found.');
    return { status: await this.reconcilePalmPesa(record) };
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

  private async reconcilePalmPesa(record: AppEntitlement, orderId?: string): Promise<'active' | 'pending' | 'failed'> {
    if (!record.transactionId || record.provider !== 'palmpesa') return 'pending';
    if (await this.repo.manager.getRepository(AppPaymentReceipt).existsBy({ transactionId: record.transactionId })) return 'active';
    const payment = await verifySubscriptionPayment(this.palmPesa, record, orderId);
    if (!payment || (payment.status !== 'COMPLETED' && !finalFailure(payment.status))) return 'pending';
    return this.repo.manager.transaction(async manager => {
      const repo = manager.getRepository(AppEntitlement);
      const current = await repo.findOne({where:{id:record.id}, lock:{mode:'pessimistic_write'}});
      if (!current || current.provider !== 'palmpesa' || current.transactionId !== payment.transactionId ||
          (current.palmPesaOrderId && current.palmPesaOrderId !== payment.orderId)) return 'pending';
      if (await manager.getRepository(AppPaymentReceipt).existsBy({ transactionId: payment.transactionId })) return 'active';
      if (payment.status !== 'COMPLETED') {
        if (current.status === 'pending') await repo.update(current.id, {status:'failed'});
        return 'failed';
      }
      if (current.callbackPayload?.status !== 'COMPLETED' && current.callbackPayload?.payment_status !== 'COMPLETED') this.activate(current);
      current.palmPesaOrderId = payment.orderId;
      current.palmPesaTransId = payment.reference ?? null;
      current.channel = payment.channel ?? null;
      current.callbackPayload = {status:'COMPLETED', verified:true};
      await repo.save(current);
      await recordVerifiedPayment(manager, payment, Number(current.amountTzs), current.appId);
      return 'active';
    });
  }

  private activate(record: AppEntitlement) {
    const now = Date.now();
    const existingEnd = record.currentPeriodEndsAt?.getTime() ?? 0;
    const startsAt = Math.max(now, existingEnd);
    record.status = 'active';
    record.currentPeriodEndsAt = new Date(startsAt + PAID_PERIOD_MS);
  }

  async handlePalmPesaCallback(payload: PalmPesaCallback): Promise<void> {
    const tx = payload.reference ?? '';
    if (!tx.startsWith(TX_PREFIX)) return;
    const record = await this.repo.findOne({ where: {transactionId:tx, provider:'palmpesa'} });
    if (record) await this.reconcilePalmPesa(record, payload.order_id);
  }
}
