import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AppPaymentReceipt } from '../app-marketplace/app-payment-receipt.entity';
import { finalFailure, recordVerifiedPayment, validateCheckout, validateSubscriptionPhone, verifySubscriptionPayment } from '../app-marketplace/verified-subscription-payment';
import { RetailMember, RETAIL_ROLES } from '../erp/retail-member.entity';
import { StoreSettings } from '../store-settings/store-settings.entity';
import { randomUUID } from 'crypto';
import {
  MobileSubscription,
  MOBILE_SUB_PRICE_TZS,
  MOBILE_TRIAL_MS,
  MOBILE_MODULE_TRIAL_MS,
  MOBILE_PERIOD_MS,
  type MobileSubStatus,
} from './mobile-subscription.entity';
import { PalmPesaService } from '../creators/palmpesa.service';
import type { PalmPesaCallback } from '../creators/palmpesa.service';

export type MobileAccess = 'active' | 'trial' | 'expired';

export interface MobileModuleDefinition {
  id: string;
  name: string;
  description: string;
  priceTzs: number;
  included: boolean;
}

/**
 * Mobile modules are products of their own. Core selling tools ship with the
 * base mobile subscription; operational add-ons are hidden until purchased.
 */
export const MOBILE_MODULE_CATALOG: MobileModuleDefinition[] = [
  { id: 'pos', name: 'POS', description: 'Sell products and take payment from a phone.', priceTzs: 0, included: true },
  { id: 'inventory', name: 'Inventory', description: 'Check shared stock and product availability.', priceTzs: 0, included: true },
  { id: 'orders', name: 'Orders', description: 'Review store and POS orders.', priceTzs: 0, included: true },
  { id: 'image-order', name: 'Order from image', description: 'Turn an annotated customer image into an order.', priceTzs: 0, included: true },
  { id: 'po', name: 'Purchasing', description: 'Create and receive purchase orders.', priceTzs: 0, included: true },
  { id: 'discounts', name: 'Discount approvals', description: 'Approve, counter, or reject cashier discount requests.', priceTzs: 0, included: true },
  { id: 'dispatch', name: 'Dispatch', description: 'Pack, assign, and dispatch deliveries.', priceTzs: 35_000, included: false },
  { id: 'hotel', name: 'Hotel', description: 'Run hotel operations as a separate mobile app.', priceTzs: 50_000, included: false },
  { id: 'lipa', name: 'Lipa', description: 'Mobile collections and payment operations.', priceTzs: 30_000, included: false },
  { id: 'eod', name: 'Till & EOD', description: 'Close tills and complete end-of-day checks.', priceTzs: 20_000, included: false },
  { id: 'summary', name: 'Business summary', description: 'Mobile sales and expense summaries.', priceTzs: 20_000, included: false },
];

export interface MobileModuleAccess extends MobileModuleDefinition {
  enabled: boolean;
  expiresAt: number | null;
}

export interface MobileAccessResult {
  slug: string;
  access: MobileAccess;
  priceTzs: number;
  /** Trial end (ms epoch) or null once past/never-trialing. */
  trialEndsAt: number | null;
  /** Paid-period end (ms epoch) or null when not on a paid period. */
  periodEndsAt: number | null;
  /** Whole hours left in the trial (0 unless access === 'trial'). */
  hoursRemaining: number;
  modules: MobileModuleAccess[];
  enabledModules: string[];
}

/** PalmPesa reference prefix — routes callbacks back here (see WebhookService). */
const TX_PREFIX = 'msub_';

@Injectable()
export class MobileSubscriptionService {
  private readonly logger = new Logger(MobileSubscriptionService.name);

  constructor(
    @InjectRepository(MobileSubscription)
    private readonly repo: Repository<MobileSubscription>,
    private readonly palmPesa: PalmPesaService,
  ) {}

  private norm(slug: string): string {
    return (slug ?? '').trim().toLowerCase();
  }

  private baseStatus(sub: MobileSubscription, now = Date.now()): MobileSubStatus {
    if (sub.currentPeriodEndsAt && sub.currentPeriodEndsAt.getTime() > now) return 'active';
    if (!sub.currentPeriodEndsAt && sub.trialEndsAt && sub.trialEndsAt.getTime() > now) return 'trialing';
    return 'expired';
  }

  /**
   * Resolve a shop's current access. Lazily starts the 14-day trial the first
   * time a shop is seen. Access is derived from timestamps (paid period wins,
   * else an unused trial that's still valid, else expired) so it can't drift
   * from a stale status column.
   */
  async getAccess(slugRaw: string): Promise<MobileAccessResult> {
    const slug = this.norm(slugRaw);
    if (!slug) throw new BadRequestException('slug is required');

    const now = Date.now();
    let sub = await this.repo.findOne({ where: { slug } });
    if (!sub) {
      await this.repo.createQueryBuilder().insert().values({
        slug, status: 'trialing', trialEndsAt: new Date(now + MOBILE_TRIAL_MS), amountTzs: 0,
      }).orIgnore().execute();
      sub = await this.repo.findOneBy({ slug });
      if (!sub) throw new NotFoundException('Subscription not found.');
      this.logger.log(`Mobile trial started for shop "${slug}" (14 days).`);
    }

    // Upgrade active legacy 48-hour trials to the current 14-day policy
    // without restarting trials for shops older than fourteen days.
    if (!sub.currentPeriodEndsAt && sub.trialEndsAt && sub.createdAt) {
      const policyEnd = sub.createdAt.getTime() + MOBILE_TRIAL_MS;
      if (sub.trialEndsAt.getTime() < policyEnd && policyEnd > now) {
        sub.trialEndsAt = new Date(policyEnd);
        await this.repo.update(sub.id, { trialEndsAt: sub.trialEndsAt });
      }
    }

    const paidActive = !!sub.currentPeriodEndsAt && sub.currentPeriodEndsAt.getTime() > now;
    // A trial only applies when the shop has NEVER paid.
    const trialActive =
      !sub.currentPeriodEndsAt && !!sub.trialEndsAt && sub.trialEndsAt.getTime() > now;
    const access: MobileAccess = paidActive ? 'active' : trialActive ? 'trial' : 'expired';


    const entitlements = sub.moduleEntitlements ?? {};
    const modules = MOBILE_MODULE_CATALOG.map<MobileModuleAccess>((module) => {
      const parsedExpiry = module.included ? NaN : Date.parse(entitlements[module.id] ?? '');
      const expiresAt = Number.isFinite(parsedExpiry) ? parsedExpiry : null;
      return {
        ...module,
        enabled: module.included || (expiresAt !== null && expiresAt > now),
        expiresAt,
      };
    });

    return {
      slug,
      access,
      priceTzs: MOBILE_SUB_PRICE_TZS,
      trialEndsAt: sub.trialEndsAt?.getTime() ?? null,
      periodEndsAt: sub.currentPeriodEndsAt?.getTime() ?? null,
      hoursRemaining: trialActive
        ? Math.max(0, Math.ceil((sub.trialEndsAt!.getTime() - now) / 3_600_000))
        : 0,
      modules,
      enabledModules: modules.filter((module) => module.enabled).map((module) => module.id),
    };
  }

  async assertAccess(slugRaw: string, userId: string) {
    const slug = this.norm(slugRaw);
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(slug)) throw new NotFoundException('Shop not found.');
    const shops = await this.repo.manager.getRepository(StoreSettings).find({ where: { domainSlug: slug }, take: 2 });
    if (shops.length !== 1) throw new NotFoundException('Shop workspace is unavailable.');
    if (shops[0].ownerId === userId) return;
    const member = await this.repo.manager.getRepository(RetailMember).findOneBy({ shopId: shops[0].id, userId });
    if (!member || !RETAIL_ROLES.includes(member.role)) throw new ForbiddenException('Your account has no access to this shop.');
  }

  async subscribe(slug: string, userId: string, msisdn: string) {
    return this.startPayment(slug, userId, msisdn, null);
  }

  private async startPayment(slugRaw: string, userId: string, msisdn: string, moduleId: string | null) {
    const slug = this.norm(slugRaw);
    await this.assertAccess(slug, userId);
    validateSubscriptionPhone(msisdn);
    const module = MOBILE_MODULE_CATALOG.find(m => m.id === moduleId && !m.included);
    const amount = moduleId && module ? module.priceTzs : MOBILE_SUB_PRICE_TZS;
    await this.getAccess(slug);
    let sub = await this.repo.manager.transaction(async manager => {
      const repo = manager.getRepository(MobileSubscription);
      const current = await repo.findOne({ where: { slug }, lock: { mode: 'pessimistic_write' } });
      if (!current) throw new NotFoundException('Subscription not found.');
      if (current.transactionId && current.status === 'pending') {
        if ((current.pendingModuleId ?? null) !== moduleId) throw new BadRequestException('Check the existing payment before starting a new one.');
        return current;
      }
      current.transactionId = `${TX_PREFIX}${randomUUID()}`;
      current.palmPesaOrderId = null;
      current.amountTzs = amount;
      current.status = 'pending';
      current.pendingModuleId = moduleId;
      current.lastPaidByUserId = userId;
      current.callbackPayload = null;
      current.palmPesaTransId = null;
      current.channel = null;
      return repo.save(current);
    });
    if (!sub.palmPesaOrderId) {
      const payment = validateCheckout(await this.palmPesa.requestCheckoutPayment({
        amount, name: `KobeOS Mobile ${slug}`, email: `${slug}@kobeos.local`, phone: msisdn,
        transactionId: sub.transactionId!, callbackUrl: `${this.palmPesa.callbackBase.replace(/\/$/, '')}/api/mobile-access/palmpesa/callback`,
      }), sub.transactionId!, Number(sub.amountTzs));
      await this.repo.update({ id: sub.id, transactionId: sub.transactionId! }, { palmPesaOrderId: payment.order_id });
      sub = (await this.repo.findOneBy({ transactionId: sub.transactionId! }))!;
    }
    if (sub.status === 'pending') await this.reconcile(sub);
    return { transactionId: sub.transactionId, orderId: sub.palmPesaOrderId, amount: Number(sub.amountTzs), slug, moduleId };
  }

  /** Install one optional module without requiring a configured payment
   * provider. The first install gets a single 14-day trial. An expired
   * entitlement remains in the JSON map, which prevents trial resets. */
  async installModuleTrial(slugRaw: string, moduleId: string) {
    const slug = this.norm(slugRaw);
    if (!slug) throw new BadRequestException('slug is required');
    const module = MOBILE_MODULE_CATALOG.find((item) => item.id === moduleId);
    if (!module) throw new BadRequestException('Unknown mobile module');
    if (module.included) {
      return { moduleId, status: 'active', trialEndsAt: null, included: true };
    }

    const access = await this.getAccess(slug);
    if (access.access === 'expired') {
      throw new BadRequestException('Renew the base mobile subscription before adding modules');
    }

    return this.repo.manager.transaction(async manager => {
    const repo = manager.getRepository(MobileSubscription);
    const sub = await repo.findOne({ where: { slug }, lock:{mode:'pessimistic_write'} });
    if (!sub) throw new NotFoundException('Mobile subscription not found');
    const previous = sub.moduleEntitlements?.[module.id];
    const previousExpiry = Date.parse(previous ?? '');
    if (Number.isFinite(previousExpiry) && previousExpiry > Date.now()) {
      return { moduleId, status: 'active', trialEndsAt: previousExpiry, included: false };
    }
    if (previous) {
      throw new BadRequestException(
        `${module.name} trial has ended. Configure PalmPesa to renew this module.`,
      );
    }

    const trialEndsAt = Date.now() + MOBILE_MODULE_TRIAL_MS;
    sub.moduleEntitlements = {
      ...(sub.moduleEntitlements ?? {}),
      [module.id]: new Date(trialEndsAt).toISOString(),
    };
    await repo.save(sub);
    this.logger.log(`Mobile module "${module.id}" trial ACTIVE for shop "${slug}" (14 days).`);
    return { moduleId, status: 'trial', trialEndsAt, included: false };
    });
  }

  /** Start a separate 30-day subscription for one optional mobile module. */
  async subscribeModule(slugRaw: string, userId: string, msisdn: string, moduleId: string) {
    const slug = this.norm(slugRaw);
    await this.assertAccess(slug, userId);
    if (!slug) throw new BadRequestException('slug is required');
    const module = MOBILE_MODULE_CATALOG.find((item) => item.id === moduleId);
    if (!module || module.included) throw new BadRequestException('Unknown or included module');

    const access = await this.getAccess(slug);
    if (access.access === 'expired') {
      throw new BadRequestException('Renew the base mobile subscription before adding modules');
    }
    if (access.enabledModules.includes(module.id)) {
      throw new BadRequestException(`${module.name} is already active`);
    }

    return this.startPayment(slug, userId, msisdn, module.id);
  }

  /** Client polls this after the USSD push to learn when payment settled. */
  async getStatus(transactionId: string, userId: string) {
    let sub = await this.repo.findOne({ where: { transactionId } });
    if (!sub) throw new NotFoundException('Transaction not found');
    await this.assertAccess(sub.slug, userId);
    if (sub.palmPesaOrderId) {
      await this.reconcile(sub);
      sub = (await this.repo.findOneBy({transactionId}))!;
      if (!sub) throw new NotFoundException('Transaction not found');
    }
    const moduleId = sub.pendingModuleId ?? null;
    const moduleExpiry = moduleId ? Date.parse(sub.moduleEntitlements?.[moduleId] ?? '') : NaN;
    const moduleActive = Number.isFinite(moduleExpiry) && moduleExpiry > Date.now();
    const paid = await this.repo.manager.getRepository(AppPaymentReceipt).existsBy({transactionId});
    const result: Record<string, unknown> = {
      status: paid ? 'active' : sub.status === 'failed' ? 'failed' : 'pending',
      moduleId,
      moduleActive,
    };
    if (sub.status === 'active' && sub.currentPeriodEndsAt) {
      result['periodEndsAt'] = sub.currentPeriodEndsAt.getTime();
    }
    return result;
  }

  async handleCallback(payload: PalmPesaCallback): Promise<void> {
    await this.reconcileByReference(payload.reference ?? '', payload.order_id);
  }

  async reconcileByReference(transactionId: string, orderId?: string) {
    if (!transactionId.startsWith(TX_PREFIX)) return;
    const sub = await this.repo.findOneBy({ transactionId });
    if (sub) return this.reconcile(sub, orderId);
  }

  private async reconcile(sub: MobileSubscription, orderId?: string) {
    if (!sub.transactionId || await this.repo.manager.getRepository(AppPaymentReceipt).existsBy({ transactionId: sub.transactionId })) return;
    const payment = await verifySubscriptionPayment(this.palmPesa, sub, orderId);
    if (!payment || (payment.status !== 'COMPLETED' && !finalFailure(payment.status))) return;
    await this.repo.manager.transaction(async manager => {
      const repo = manager.getRepository(MobileSubscription);
      const current = await repo.findOne({ where: { id: sub.id }, lock: { mode: 'pessimistic_write' } });
      if (!current || current.transactionId !== payment.transactionId ||
          (current.palmPesaOrderId && current.palmPesaOrderId !== payment.orderId)) return;
      if (await manager.getRepository(AppPaymentReceipt).existsBy({ transactionId: payment.transactionId })) return;
      if (payment.status !== 'COMPLETED') {
        if (current.status === 'pending') await repo.update(current.id, { status: 'failed' });
        return;
      }
      const now = Date.now();
      const module = current.pendingModuleId ? MOBILE_MODULE_CATALOG.find(m => m.id === current.pendingModuleId && !m.included) : null;
      if (current.pendingModuleId && !module) throw new BadRequestException('Unknown subscription module.');
      // A legacy period already activated for this transaction is not extended again.
      if (current.callbackPayload?.payment_status !== 'COMPLETED' && current.callbackPayload?.status !== 'COMPLETED') {
        if (module) {
          const end = Date.parse(current.moduleEntitlements?.[module.id] ?? '');
          current.moduleEntitlements = {...current.moduleEntitlements, [module.id]: new Date(Math.max(now, Number.isFinite(end) ? end : 0) + MOBILE_PERIOD_MS).toISOString()};
          current.status = this.baseStatus(current);
        } else {
          current.currentPeriodEndsAt = new Date(Math.max(now, current.currentPeriodEndsAt?.getTime() ?? 0) + MOBILE_PERIOD_MS);
          current.status = 'active';
        }
      }
      current.palmPesaOrderId = payment.orderId;
      current.palmPesaTransId = payment.reference ?? null;
      current.channel = payment.channel ?? null;
      current.callbackPayload = {status:'COMPLETED', verified:true};
      await repo.save(current);
      await recordVerifiedPayment(manager, payment, Number(current.amountTzs), module ? `mobile-${module.id}` : 'mobile-workspace');
    });
  }
}
