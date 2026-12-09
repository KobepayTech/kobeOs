import { PropertyIntelligenceService } from './property-intelligence.service';
import { PropertyIntelligenceController, PropertySelfServiceController } from './property-intelligence.controller';
import { PROPERTY_INTELLIGENCE_ENTITIES } from './property-intelligence.entity';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ErpModule } from '../erp/erp.module';
import { PropertyListing } from './property-listing.entity';
import { PropertyListingController, PublicPropertyListingController } from './property-listing.controller';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiModule } from '../ai/ai.module';
import { CommerceModule } from '../commerce/commerce.module';
import {
  Property,
  PropertyApplication,
  PropertyExpense,
  PropertyLease,
  PropertySetting,
  PropertyUnit,
  PropertyVendor,
  PropertyWorkOrder,
  RentCharge,
  RentIncreaseSimulation,
  RentPayment,
  Tenant,
  TenantScreeningReport,
} from './property.entity';
import { PropertyUnitLayout } from './property-layout.entity';
import { PropertyPaymentToken } from './posys.entity';
import {
  PropertyCollectionPartner,
  PropertyPaymentOrder,
  PropertyPaymentRedemption,
} from './property-payment-order.entity';
import { PropertyDocument } from './property-document.entity';
import { PropertyScannerPairing } from './property-scanner.entity';
import { PosysService } from './posys.service';
import { PropertyPaymentOrderService } from './property-payment-order.service';
import { PosysController, PosysTokensController } from './posys.controller';
import {
  PropertyCollectionPortalController,
  PropertyPaymentOrderController,
} from './property-payment-order.controller';
import { PropertiesService, RentPaymentsService, TenantsService, UnitsService, PropertyDocumentsService } from './property.service';
import { PropertyOnboardingService } from './property-onboarding.service';
import {
  ApplicationsService,
  ExpensesService,
  LeasesService,
  PropertyDashboardService,
  PropertySettingsService,
  RentChargesService,
  RentIncreaseSimulationsService,
  TenantScreeningService,
  VendorsService,
  WorkOrdersService,
} from './property-extra.service';
import { PropertyController } from './property.controller';
import { PropertyExtraController } from './property-extra.controller';

@Module({
  imports: [
    AiModule, AuditModule, NotificationsModule, ErpModule,
    CommerceModule,
    TypeOrmModule.forFeature([
      ...PROPERTY_INTELLIGENCE_ENTITIES,
      Property,
      PropertyUnit,
      PropertyUnitLayout,
      Tenant,
      PropertyLease,
      RentCharge,
      RentPayment,
      PropertyVendor,
      PropertyWorkOrder,
      PropertyApplication,
      PropertySetting,
      PropertyExpense,
      RentIncreaseSimulation,
      TenantScreeningReport,
      PropertyPaymentToken,
      PropertyCollectionPartner,
      PropertyPaymentOrder,
      PropertyPaymentRedemption,
      PropertyDocument,
      PropertyListing,
      PropertyScannerPairing,
    ]),
  ],
  providers: [PropertyIntelligenceService,
    PropertiesService,
    UnitsService,
    PropertyOnboardingService,
    TenantsService,
    RentPaymentsService,
    LeasesService,
    RentChargesService,
    VendorsService,
    WorkOrdersService,
    ApplicationsService,
    PropertySettingsService,
    ExpensesService,
    RentIncreaseSimulationsService,
    PropertyDashboardService,
    TenantScreeningService,
    PosysService,
    PropertyPaymentOrderService,
    PropertyDocumentsService,
  ],
  controllers: [PropertyIntelligenceController, PropertySelfServiceController,
    PropertyController,
    PropertyListingController,
    PublicPropertyListingController,
    PropertyExtraController,
    PosysController,
    PosysTokensController,
    PropertyPaymentOrderController,
    PropertyCollectionPortalController,
  ],
  exports: [RentChargesService, PropertyPaymentOrderService],
})
export class PropertyModule {}
