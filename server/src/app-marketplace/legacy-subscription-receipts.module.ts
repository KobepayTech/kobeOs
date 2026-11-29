import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PalmPesaModule } from '../creators/palmpesa.module';
import { OsLicense } from '../license/os-license.entity';
import { MobileSubscription } from '../mobile-subscription/mobile-subscription.entity';
import { AppPaymentReceipt } from './app-payment-receipt.entity';
import { LegacySubscriptionReceiptsService } from './legacy-subscription-receipts.service';

@Module({
  imports: [
    PalmPesaModule,
    TypeOrmModule.forFeature([AppPaymentReceipt, OsLicense, MobileSubscription]),
  ],
  providers: [LegacySubscriptionReceiptsService],
  exports: [LegacySubscriptionReceiptsService],
})
export class LegacySubscriptionReceiptsModule {}
