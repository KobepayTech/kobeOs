import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { AppEntitlement } from '../app-marketplace/app-entitlement.entity';
import { AppPaymentReceipt } from '../app-marketplace/app-payment-receipt.entity';
import { LegacySubscriptionReceiptsService } from '../app-marketplace/legacy-subscription-receipts.service';
import { AppMarketplaceService } from '../app-marketplace/app-marketplace.service';
import { AuditLog } from '../audit/audit.entity';
import { PalmPesaService } from '../creators/palmpesa.service';
import { OsLicense } from '../license/os-license.entity';
import { MobileSubscription } from '../mobile-subscription/mobile-subscription.entity';
import { KobetechModuleOwner, KobetechServiceSubscription, KobetechTeam } from './kobetech.entity';

@Injectable()
export class KobetechService {
  constructor(
    private readonly db: DataSource,
    private readonly marketplace: AppMarketplaceService,
    private readonly legacyReceipts: LegacySubscriptionReceiptsService,
    private readonly palmPesa: PalmPesaService,
    @InjectRepository(AppEntitlement) private readonly apps: Repository<AppEntitlement>,
    @InjectRepository(AppPaymentReceipt) private readonly receipts: Repository<AppPaymentReceipt>,
    @InjectRepository(OsLicense) private readonly licenses: Repository<OsLicense>,
    @InjectRepository(MobileSubscription) private readonly mobile: Repository<MobileSubscription>,
  ) {}

  async overview() {
    const receiptMonth = `to_char(receipt.recordedAt AT TIME ZONE 'Africa/Dar_es_Salaam', 'YYYY-MM')`;
    const [teams, ownership, services, modules, revenue, monthly, receipts, appOrders, mobile, audit, licenses, mobileOrders] = await Promise.all([
      this.db.getRepository(KobetechTeam).find({ order: { department: 'ASC', name: 'ASC' } }),
      this.db.getRepository(KobetechModuleOwner).find(),
      this.db.getRepository(KobetechServiceSubscription).find({ order: { renewalDate: 'ASC' } }),
      this.apps.createQueryBuilder('app')
        .select('app.appId', 'appId')
        .addSelect('COUNT(*)::int', 'installed')
        .addSelect('COUNT(*) FILTER (WHERE app.currentPeriodEndsAt > CURRENT_TIMESTAMP)::int', 'paid')
        .addSelect(`COUNT(*) FILTER (WHERE
          (app.currentPeriodEndsAt IS NULL OR app.currentPeriodEndsAt <= CURRENT_TIMESTAMP)
          AND app.trialEndsAt > CURRENT_TIMESTAMP)::int`, 'trial')
        .groupBy('app.appId').getRawMany(),
      this.receipts.createQueryBuilder('receipt')
        .select('receipt.appId', 'appId').addSelect('receipt.currency', 'currency')
        .addSelect('receipt.provider', 'provider').addSelect('SUM(receipt.amount)', 'amount')
        .addSelect('COUNT(*)::int', 'count')
        .groupBy('receipt.appId').addGroupBy('receipt.currency').addGroupBy('receipt.provider').getRawMany(),
      this.receipts.createQueryBuilder('receipt')
        .select(receiptMonth, 'month')
        .addSelect('receipt.currency', 'currency').addSelect('SUM(receipt.amount)', 'amount')
        .where(`receipt.recordedAt >= NOW() - INTERVAL '12 months'`)
        .groupBy(receiptMonth).addGroupBy('receipt.currency').orderBy('"month"', 'DESC').getRawMany(),
      this.receipts.find({ take: 50, order: { recordedAt: 'DESC' } }),
      this.apps.createQueryBuilder('app')
        .select('app.appId', 'appId').addSelect('app.transactionId', 'transactionId')
        .addSelect('app.palmPesaOrderId', 'orderId').addSelect('app.amountTzs', 'amount')
        .addSelect(`COALESCE(app."callbackPayload"->>'status', app."callbackPayload"->>'payment_status', 'Awaiting confirmation')`, 'status')
        .where('app.provider = :provider AND app.palmPesaOrderId IS NOT NULL', { provider: 'palmpesa' })
        .addSelect(`EXISTS (SELECT 1 FROM app_payment_receipts receipt WHERE receipt."transactionId" = app."transactionId")`, 'recorded')
        .orderBy('app.updatedAt', 'DESC').limit(50).getRawMany(),

      this.mobile.find({
        select: ['slug', 'status', 'trialEndsAt', 'currentPeriodEndsAt', 'moduleEntitlements'],
        order: { updatedAt: 'DESC' }, take: 50,
      }),
      this.db.getRepository(AuditLog).find({
        where: ['kobetech-team', 'kobetech-module', 'kobetech-service'].map(entityType => ({ entityType })),
        select: ['id', 'action', 'entityType', 'entityId', 'userId', 'createdAt'],
        order: { createdAt: 'DESC' }, take: 30,
      }),
      Promise.all([
        this.licenses.find({
          select: ['id', 'userId', 'plan', 'status', 'expiresAt', 'amountTzs'],
          order: { updatedAt: 'DESC' }, take: 50,
        }),
        this.ordersFrom(this.licenses, 'kobeos-license'),
      ]).then(([rows, orders]) => ({ rows, orders })),
      this.ordersFrom(this.mobile, 'mobile-workspace'),
    ]);
    return {
      teams, ownership, services, modules, revenue, monthly, receipts, orders: [...appOrders, ...mobileOrders, ...licenses.orders], mobile, audit, licenses: licenses.rows,
      palmPesaConfigured: this.palmPesa.isConfigured(),
    };
  }

  private ordersFrom(repo: Repository<MobileSubscription> | Repository<OsLicense>, appId: string) {
    return repo.createQueryBuilder('payment')
      .select(':appId', 'appId').setParameter('appId', appId)
      .addSelect('payment.transactionId', 'transactionId')
      .addSelect('payment.palmPesaOrderId', 'orderId')
      .addSelect('payment.amountTzs', 'amount')
      .addSelect(`COALESCE(payment."callbackPayload"->>'payment_status', 'Awaiting confirmation')`, 'status')
      .addSelect(`EXISTS (SELECT 1 FROM app_payment_receipts receipt WHERE receipt."transactionId" = payment."transactionId")`, 'recorded')
      .where('payment.transactionId IS NOT NULL AND payment.palmPesaOrderId IS NOT NULL')
      .orderBy('payment.updatedAt', 'DESC').limit(50).getRawMany();
  }

  reconcile(transactionId: string) {
    return transactionId.startsWith('appsub_')
      ? this.marketplace.reconcileRecordedPalmPesa(transactionId)
      : this.legacyReceipts.reconcile(transactionId);
  }

  saveTeam(dto: Pick<KobetechTeam, 'name' | 'department' | 'contact'>, userId: string, id?: string) {
    return this.db.transaction(async manager => {
      const repo = manager.getRepository(KobetechTeam);
      if (id && !await repo.existsBy({ id })) throw new NotFoundException('Team not found.');
      const team = await repo.save({ ...dto, id });
      await manager.getRepository(AuditLog).save({
        userId, action: id ? 'UPDATE' : 'CREATE', entityType: 'kobetech-team', entityId: team.id, newValue: dto,
      });
      return team;
    });
  }

  setOwner(moduleId: string, teamId: string, userId: string) {
    return this.db.transaction(async manager => {
      if (!await manager.getRepository(KobetechTeam).existsBy({ id: teamId })) throw new NotFoundException('Team not found.');
      await manager.getRepository(KobetechModuleOwner).upsert({ moduleId, teamId }, ['moduleId']);
      await manager.getRepository(AuditLog).save({
        userId, action: 'UPDATE', entityType: 'kobetech-module', entityId: moduleId, newValue: { teamId },
      });
      return { moduleId, teamId };
    });
  }

  saveService(dto: Omit<KobetechServiceSubscription, 'id' | 'createdAt' | 'updatedAt' | 'team'>, userId: string, id?: string) {
    return this.db.transaction(async manager => {
      const repo = manager.getRepository(KobetechServiceSubscription);
      if (id && !await repo.existsBy({ id })) throw new NotFoundException('Service not found.');
      if (!await manager.getRepository(KobetechTeam).existsBy({ id: dto.teamId })) throw new NotFoundException('Team not found.');
      const service = await repo.save({ ...dto, id });
      await manager.getRepository(AuditLog).save({
        userId, action: id ? 'UPDATE' : 'CREATE', entityType: 'kobetech-service', entityId: service.id, newValue: dto,
      });
      return service;
    });
  }
}
