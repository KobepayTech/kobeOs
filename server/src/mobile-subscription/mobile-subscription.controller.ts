import { Body, Controller, Get, HttpCode, Param, Post, Query, Request, UseGuards } from '@nestjs/common';
import { Public } from '../common/public.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { MobileSubscriptionService } from './mobile-subscription.service';
import { InstallMobileModuleDto, SubscribeMobileDto, SubscribeMobileModuleDto } from './dto/subscribe.dto';

/**
 * Gates the /m/:slug mobile workspace behind a 14-day trial then a monthly
 * PalmPesa subscription. Sign-in is required (global JwtAuthGuard) — a shopper
 * can't probe a shop's billing state anonymously.
 */
@UseGuards(JwtAuthGuard)
@Controller('mobile-access')
export class MobileSubscriptionController {
  constructor(private readonly svc: MobileSubscriptionService) {}

  /** Current access for a shop (starts the 14-day trial on first call). */
  @Get()
  async access(@Request() req: {user:{id:string}}, @Query('slug') slug: string) {
    await this.svc.assertAccess(slug, req.user.id);
    return this.svc.getAccess(slug);
  }

  /** Start a PalmPesa USSD push for the shop's monthly subscription. */
  @Post('subscribe')
  subscribe(@Request() req: { user: { id: string } }, @Body() dto: SubscribeMobileDto) {
    return this.svc.subscribe(dto.slug, req.user.id, dto.msisdn);
  }

  /** Purchase one optional module; it remains hidden until payment settles. */
  @Post('modules/subscribe')
  subscribeModule(
    @Request() req: { user: { id: string } },
    @Body() dto: SubscribeMobileModuleDto,
  ) {
    return this.svc.subscribeModule(dto.slug, req.user.id, dto.msisdn, dto.moduleId);
  }

  /** Install an optional module and activate its one-time 14-day trial. */
  @Post('modules/install')
  async installModule(@Request() req: {user:{id:string}}, @Body() dto: InstallMobileModuleDto) {
    await this.svc.assertAccess(dto.slug, req.user.id);
    return this.svc.installModuleTrial(dto.slug, dto.moduleId);
  }

  @Public()
  @Post('palmpesa/callback')
  @HttpCode(200)
  async callback(@Body() payload: Record<string, unknown>) {
    if (typeof payload?.transaction_id === 'string' && typeof payload?.order_id === 'string') {
      await this.svc.reconcileByReference(payload.transaction_id, payload.order_id);
    }
    return { received: true };
  }

  /** Poll payment status after the USSD push. */
  @Get('status/:transactionId')
  status(@Request() req: {user:{id:string}}, @Param('transactionId') transactionId: string) {
    return this.svc.getStatus(transactionId, req.user.id);
  }
}
