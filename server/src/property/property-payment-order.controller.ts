import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Post,
  Query,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { LalaIdentityService } from '../lala/lala-identity.service';
import { Matches } from 'class-validator';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { Public } from '../common/public.decorator';
import {
  CancelPropertyPaymentOrderDto,
  CreateCollectionPartnerDto,
  CreatePropertyPaymentOrderDto,
  PartnerLoginDto,
  RegisterCollectionPartnerDto,
  RedeemLegacyPropertyTokenDto,
  RedeemPropertyPaymentOrderDto,
} from './dto/property-payment-order.dto';
import { PropertyPaymentOrderService } from './property-payment-order.service';
import type { PropertyPaymentOrderStatus } from './property-payment-order.entity';

class CashierPhoneDto {
  @Matches(/^[+0-9 ()-]{8,24}$/)
  phone!: string;
}
class CashierPhoneVerifyDto extends CashierPhoneDto {
  @Matches(/^\d{6}$/)
  code!: string;
}

class ScannerInviteDto {
  @Matches(/^[a-f0-9]{64}$/)
  invite!: string;
}

class ScannerCodeDto {
  @Matches(/^(?:[A-Z0-9]{8,16}|[a-f0-9]{48})$/)
  code!: string;
}

@UseGuards(JwtAuthGuard)
@Controller('property/payment-orders')
export class PropertyPaymentOrderController {
  constructor(private readonly service: PropertyPaymentOrderService) {}

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('cashier-session')
  cashierSession(@CurrentUser('id') userId: string) {
    return this.service.cloudIdentitySession(userId);
  }

  @Get()
  list(
    @CurrentUser('id') ownerId: string,
    @Query('status') status?: PropertyPaymentOrderStatus,
  ) {
    return this.service.listOrders(ownerId, status);
  }

  @Post()
  create(
    @CurrentUser('id') ownerId: string,
    @Body() dto: CreatePropertyPaymentOrderDto,
  ) {
    return this.service.createOrder(ownerId, dto);
  }

  @Delete(':id')
  cancel(
    @CurrentUser('id') ownerId: string,
    @Param('id') id: string,
    @Body() dto: CancelPropertyPaymentOrderDto,
  ) {
    return this.service.cancelOrder(ownerId, id, dto);
  }

  @Post(':id/balance-code')
  issueBalanceCode(@CurrentUser('id') ownerId: string, @Param('id') id: string) {
    return this.service.issueBalanceCode(ownerId, id);
  }

  @Get('partners/list')
  partners(@CurrentUser('id') ownerId: string) {
    return this.service.listPartners(ownerId);
  }

  @Post('partners')
  createPartner(
    @CurrentUser('id') ownerId: string,
    @Body() dto: CreateCollectionPartnerDto,
  ) {
    return this.service.createPartner(ownerId, dto);
  }

  @Get('reconciliation/report')
  reconciliation(
    @CurrentUser('id') ownerId: string,
    @Query('partnerId') partnerId?: string,
  ) {
    return this.service.reconciliation(ownerId, partnerId);
  }

  @Post('redemptions/:id/reverse')
  reverse(
    @CurrentUser('id') ownerId: string,
    @Param('id') id: string,
    @Body('reason') reason: string,
  ) {
    return this.service.reverse(ownerId, id, reason ?? '');
  }
}

@Public()
@Controller('property/collection')
export class PropertyCollectionPortalController {
  constructor(private readonly service: PropertyPaymentOrderService, private readonly phoneIdentity: LalaIdentityService) {}

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('phone/request')
  requestPhoneCode(@Body() dto: CashierPhoneDto) {
    return this.phoneIdentity.request(dto.phone, 'cashier');
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('phone/verify')
  async verifyPhoneCode(@Body() dto: CashierPhoneVerifyDto) {
    const verified = await this.phoneIdentity.verify(dto.phone, dto.code, 'cashier');
    return this.service.identitySession(`phone:${verified.phone}`);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('scanner/pairings')
  createPairing(@Headers('x-property-agent-session') session: string) {
    return this.service.createScannerPairing(session ?? '');
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('scanner/claim')
  claimPairing(@Body() dto: ScannerInviteDto) {
    return this.service.claimScannerPairing(dto.invite);
  }

  @Post('scanner/scans')
  submitScan(@Headers('x-property-scanner') credential: string, @Body() dto: ScannerCodeDto) {
    return this.service.submitScannerCode(credential ?? '', dto.code);
  }

  @Throttle({ default: { limit: 45, ttl: 60_000 } })
  @Post('scanner/pairings/:id/next')
  nextScan(@Headers('x-property-agent-session') session: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.pollScannerPairing(session ?? '', id);
  }

  @Delete('scanner/pairings/:id')
  removePairing(@Headers('x-property-agent-session') session: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeScannerPairing(session ?? '', id);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('register')
  register(@Body() dto: RegisterCollectionPartnerDto) {
    return this.service.registerPartner(dto);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  login(@Body() dto: PartnerLoginDto) {
    return this.service.login(dto);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('orders/:code')
  lookup(
    @Headers('x-property-agent-session') session: string,
    @Param('code') code: string,
  ) {
    return this.service.lookupForPartner(session ?? '', code);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('orders/:code/redeem')
  redeem(
    @Headers('x-property-agent-session') session: string,
    @Param('code') code: string,
    @Body() dto: RedeemPropertyPaymentOrderDto,
  ) {
    return this.service.redeem(session ?? '', code, dto);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('tokens/:code')
  lookupLegacyToken(
    @Headers('x-property-agent-session') session: string,
    @Param('code') code: string,
  ) {
    return this.service.lookupLegacyTokenForPartner(session ?? '', code);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('tokens/:code/redeem')
  redeemLegacyToken(
    @Headers('x-property-agent-session') session: string,
    @Param('code') code: string,
    @Body() dto: RedeemLegacyPropertyTokenDto,
  ) {
    return this.service.redeemLegacyToken(session ?? '', code, dto);
  }
}
