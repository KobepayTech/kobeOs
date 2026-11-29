import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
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
    const orderId = row.palmPesaOrderId;
    const response = await this.palmPesa.getOrderStatus(orderId);
    const order = response.data?.find(item => item.order_id === orderId && item.reference === transactionId);
    if (!order || Number(order.amount) !== Number(row.amountTzs)) {
      throw new BadRequestException('PalmPesa order details do not match the subscription.');
    }
    if (order.payment_status === 'COMPLETED') {
      await this.receipts.createQueryBuilder().insert().values({
        transactionId, orderId, appId: mobile ? 'mobile-workspace' : 'kobeos-license',
        amount: row.amountTzs, provider: 'palmpesa', currency: 'TZS',
      }).orIgnore().execute();
    }
    return { status: order.payment_status };
  }
}
