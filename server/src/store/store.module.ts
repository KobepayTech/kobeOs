import { Module, NestModule, MiddlewareConsumer, RequestMethod } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { StoreSettings } from '../store-settings/store-settings.entity';
import { PosOrder, PosOrderItem, PosProduct } from '../pos/pos.entity';
import { WarehousePickTicket } from '../warehouse/pick-ticket.entity';
import { CloudOutboxRecord } from '../cloud-continuity/continuity.entity';
import { StorefrontRequestsService } from './storefront-requests.service';
import { StorefrontRequestsController } from './storefront-requests.controller';
import { StoreService } from './store.service';
import { ProductReview } from './product-review.entity';
import { StoreController, StoreReviewsController } from './store.controller';
import { TenantMiddleware } from '../store-settings/tenant.middleware';
import { PosModule } from '../pos/pos.module';
import { CreditModule } from '../credit/credit.module';
import { Coupon } from '../discounts/discount.entity';
import { LoyaltyCustomer, LoyaltyPointsEntry } from '../erp/erp.entity';
import { LiveComment, LivePin, LiveSession } from '../live-sales/live-sale.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      StoreSettings, PosProduct, PosOrder, PosOrderItem, WarehousePickTicket, ProductReview,
      Coupon, LoyaltyCustomer, LoyaltyPointsEntry, CloudOutboxRecord,
      LiveComment, LivePin, LiveSession,
    ]),
    PosModule,
    CreditModule,
  ],
  providers: [StoreService, StorefrontRequestsService],
  controllers: [StoreController, StoreReviewsController, StorefrontRequestsController],
  exports: [StoreService],
})
export class StoreModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // Apply tenant resolution to all routes so req.tenant is always available
    consumer.apply(TenantMiddleware).forRoutes({ path: '*', method: RequestMethod.ALL });
  }
}
