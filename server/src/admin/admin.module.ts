import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../users/user.entity';
import { Company } from '../companies/company.entity';
import { Subscription } from '../subscriptions/subscription.entity';
import { AdminService } from './admin.service';
import { AdminController } from './admin.controller';

import { AuditModule } from '../audit/audit.module';
import { LegacySubscriptionReceiptsModule } from '../app-marketplace/legacy-subscription-receipts.module';
import { AppMarketplaceModule } from '../app-marketplace/app-marketplace.module';
import { AppEntitlement } from '../app-marketplace/app-entitlement.entity';
import { AppPaymentReceipt } from '../app-marketplace/app-payment-receipt.entity';
import { PalmPesaModule } from '../creators/palmpesa.module';
import { OsLicense } from '../license/os-license.entity';
import { MobileSubscription } from '../mobile-subscription/mobile-subscription.entity';
import { KobetechController } from './kobetech.controller';
import { KobetechCodeService } from './kobetech-code.service';
import { KobetechGuard } from './kobetech.guard';
import { KobetechService } from './kobetech.service';
import { KobetechModuleOwner, KobetechServiceSubscription, KobetechTeam } from './kobetech.entity';

@Module({
  imports: [
    AuditModule, AppMarketplaceModule, PalmPesaModule, LegacySubscriptionReceiptsModule,
    TypeOrmModule.forFeature([
      User, Company, Subscription, AppEntitlement, AppPaymentReceipt, MobileSubscription, OsLicense,
      KobetechTeam, KobetechModuleOwner, KobetechServiceSubscription,
    ]),
  ],
  providers: [AdminService, KobetechService, KobetechGuard, KobetechCodeService],
  controllers: [AdminController, KobetechController],
})
export class AdminModule {}
