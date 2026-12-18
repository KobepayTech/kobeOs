import { Module, NestModule, MiddlewareConsumer, RequestMethod } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { StoreSettings } from '../store-settings/store-settings.entity';
import { PosOrder, PosOrderItem, PosProduct } from '../pos/pos.entity';
import { WarehousePickTicket } from '../warehouse/pick-ticket.entity';
import { StoreGalleryPhoto } from './gallery-photo.entity';
import { StoreGalleryController } from './store-gallery.controller';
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
      StoreSettings, StoreGalleryPhoto, PosProduct, PosOrder, PosOrderItem, WarehousePickTicket, ProductReview,
      Coupon, LoyaltyCustomer, LoyaltyPointsEntry,
      LiveComment, LivePin, LiveSession,
    ]),
    PosModule,
    CreditModule,
  ],
  providers: [StoreService],
  controllers: [StoreController, StoreReviewsController, StoreGalleryController],
  exports: [StoreService],
})
export class StoreModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // Apply tenant resolution to all routes so req.tenant is always available
    consumer.apply(TenantMiddleware).forRoutes({ path: '*', method: RequestMethod.ALL });
  }
}
