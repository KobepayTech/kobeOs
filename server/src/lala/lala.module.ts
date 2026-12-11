import { LalaIdentityService } from './lala-identity.service';
import { LalaPhoneChallenge } from './lala-phone-challenge.entity';
import { NotificationsModule } from '../notifications/notifications.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HotelBooking, HotelGuest, HotelRoom, HotelTenant } from '../hotel/hotel.entity';
import { PlatformModule } from '../platform/platform.module';
import { LALA_ENTITIES } from './lala.entity';
import { LalaController, LalaPublicController } from './lala.controller';
import { ContinuityModule } from '../cloud-continuity/continuity.module';
import { LalaWhatsAppController, LalaWhatsAppService } from './lala-whatsapp';
import { LalaWhatsAppOnboarding, LalaWhatsAppOnboardingController } from './lala-whatsapp-onboarding';
import { LalaWhatsAppConnection } from './lala-whatsapp-connection.entity';
import { SystemModule } from '../system/system.module';
import { LalaService } from './lala.service';

@Module({
  imports: [SystemModule, NotificationsModule, ContinuityModule, TypeOrmModule.forFeature([LalaWhatsAppConnection, LalaPhoneChallenge, ...LALA_ENTITIES, HotelTenant, HotelRoom, HotelBooking, HotelGuest]), PlatformModule],
  controllers: [LalaController, LalaPublicController, LalaWhatsAppController, LalaWhatsAppOnboardingController], providers: [LalaWhatsAppOnboarding, LalaService, LalaIdentityService, LalaWhatsAppService], exports: [LalaService],
})
export class LalaModule {}
