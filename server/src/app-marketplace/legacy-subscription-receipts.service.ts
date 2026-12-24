import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { verifySubscriptionPayment, recordVerifiedPayment } from './verified-subscription-payment';
import { PalmPesaService } from '../creators/palmpesa.service';
import { OsLicense } from '../license/os-license.entity';
import { MobileSubscription } from '../mobile-subscription/mobile-subscription.entity';
import { AppPaymentReceipt } from './app-payment-receipt.entity';

@Injectable()
export class LegacySubscriptionReceiptsService {
  constructor(
    private readonly palmPesa: PalmPesaService,
    @InjectRepository(AppPaymentReceipt) private readonly receipts: Repository<AppPaymentReceipt>,
    @InjectRepository(OsLicense) private readonly licenses: Repository<OsLicense>,
    @InjectRepository(MobileSubscription) private readonly mobile: Repository<MobileSubscription>,
  ) {}

  async reconcile(transactionId: string) {
    if (await this.receipts.existsBy({ transactionId })) return { status: 'COMPLETED' };
    const mobile = transactionId.startsWith('msub_');
    if (!mobile && !transactionId.startsWith('lic_')) throw new NotFoundException('PalmPesa order not found.');
    const row = mobile
      ? await this.mobile.findOneBy({ transactionId })
      : await this.licenses.findOneBy({ transactionId });
    if (!row?.palmPesaOrderId) throw new NotFoundException('PalmPesa order not found.');
    const order = await verifySubscriptionPayment(this.palmPesa, row);
    if (!order) throw new BadRequestException('PalmPesa order cannot be verified.');
    if (order.status === 'COMPLETED') {
      // Normal settlement writes the receipt and entitlement in a single transaction.
      // Historical receipt recovery may only register an already activated subscription.
      const settled = mobile
        ? row.callbackPayload?.payment_status === 'COMPLETED' || row.callbackPayload?.status === 'COMPLETED'
        : !!(row as OsLicense).licenseToken && !!(row as OsLicense).expiresAt;
      if (!settled) throw new BadRequestException('Verified payment needs subscription settlement before receipt recovery.');
      await recordVerifiedPayment(this.receipts.manager, order, Number(row.amountTzs),
        mobile && (row as MobileSubscription).pendingModuleId ? `mobile-${(row as MobileSubscription).pendingModuleId}` : mobile ? 'mobile-workspace' : 'kobeos-license');
    }
    return { status: order.status };
  }
}
