import {
  Body, Controller, Get, Header, NotFoundException, Param, ParseIntPipe, ParseUUIDPipe,
  Patch, Post, Put, Query, DefaultValuePipe, UseGuards,
} from '@nestjs/common';
import {
  IsBoolean, IsDateString, IsEmail, IsIn, IsNumber, IsOptional,
  IsString, IsUUID, Length, Matches, Max, Min,
} from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuditService } from '../audit/audit.service';
import { AdminService } from './admin.service';
import { KobetechService } from './kobetech.service';
import { KobetechCodeService } from './kobetech-code.service';
import { KobetechGuard } from './kobetech.guard';
import { UpdateCompanyStatusDto } from './dto/admin.dto';

class TeamDto {
  @IsString() @Matches(/\S/) @Length(1, 120) name!: string;
  @IsString() @Matches(/\S/) @Length(1, 120) department!: string;
  @IsEmail() @Length(3, 254) contact!: string;
}

class OwnerDto {
  @IsUUID() teamId!: string;
}

class ServiceSubscriptionDto {
  @IsString() @Matches(/\S/) @Length(1, 120) name!: string;
  @IsString() @Matches(/\S/) @Length(1, 120) provider!: string;
  @IsUUID() teamId!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e12) amount!: number;
  @IsIn(['TZS', 'USD', 'EUR', 'GBP', 'CNY']) currency!: string;
  @IsIn(['Monthly', 'Quarterly', 'Yearly']) cadence!: string;
  @IsDateString({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) renewalDate!: string;
  @IsIn(['Active', 'Paused', 'Cancelled']) status!: string;
}

class SubscriptionDto {
  @IsOptional() @IsIn(['Active', 'Trial', 'Expired', 'Cancelled']) status?: string;
  @IsOptional() @IsDateString({ strict: true }) endDate?: string;
  @IsOptional() @IsBoolean() autoRenew?: boolean;
}

@UseGuards(JwtAuthGuard, KobetechGuard)
@Controller('kobetech')
export class KobetechController {
  constructor(
    private readonly service: KobetechService,
    private readonly admin: AdminService,
    private readonly audit: AuditService,
    private readonly code: KobetechCodeService,
  ) {}

  @Get('overview') @Header('Cache-Control', 'no-store')
  async overview() {
    const [counts, operations] = await Promise.all([this.admin.getStats(), this.service.overview()]);
    return { users: counts.users, companies: counts.companies, subscriptions: counts.subscriptions, ...operations };
  }

  @Get('finance') @Header('Cache-Control', 'no-store')
  finance() {
    return this.service.finance();
  }

  @Get('code') @Header('Cache-Control', 'no-store')
  codeActivity() {
    return this.code.getActivity();
  }

  @Get('companies') @Header('Cache-Control', 'no-store')
  companies(@Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number) {
    return this.admin.listCompanies(Math.max(1, Math.min(page, 100000)));
  }

  @Get('users') @Header('Cache-Control', 'no-store')
  users(@Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number) {
    return this.admin.listUsers(Math.max(1, Math.min(page, 100000)));
  }

  @Get('subscriptions') @Header('Cache-Control', 'no-store')
  subscriptions(@Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number) {
    return this.admin.listSubscriptions(Math.max(1, Math.min(page, 100000)));
  }

  @Patch('companies/:id')
  async updateCompany(
    @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCompanyStatusDto, @CurrentUser('id') userId: string,
  ) {
    const result = await this.admin.updateCompanyStatus(id, dto.status);
    await this.audit.log({ userId, action: 'UPDATE', entityType: 'company', entityId: id, newValue: { ...dto } });
    return result;
  }

  @Patch('subscriptions/:id')
  async updateSubscription(
    @Param('id', ParseUUIDPipe) id: string, @Body() dto: SubscriptionDto, @CurrentUser('id') userId: string,
  ) {
    const result = await this.admin.updateSubscription(id, dto);
    await this.audit.log({ userId, action: 'UPDATE', entityType: 'subscription', entityId: id, newValue: { ...dto } });
    return result;
  }

  @Post('teams')
  createTeam(@Body() dto: TeamDto, @CurrentUser('id') userId: string) {
    return this.service.saveTeam(dto, userId);
  }

  @Put('teams/:id')
  updateTeam(@Param('id', ParseUUIDPipe) id: string, @Body() dto: TeamDto, @CurrentUser('id') userId: string) {
    return this.service.saveTeam(dto, userId, id);
  }

  @Put('modules/:id/owner')
  setOwner(@Param('id') id: string, @Body() dto: OwnerDto, @CurrentUser('id') userId: string) {
    if (!/^[a-z0-9][a-z0-9-]{0,99}$/.test(id)) throw new NotFoundException('Invalid module ID');
    return this.service.setOwner(id, dto.teamId, userId);
  }

  @Post('services')
  createService(@Body() dto: ServiceSubscriptionDto, @CurrentUser('id') userId: string) {
    return this.service.saveService(dto, userId);
  }

  @Put('services/:id')
  updateService(
    @Param('id', ParseUUIDPipe) id: string, @Body() dto: ServiceSubscriptionDto, @CurrentUser('id') userId: string,
  ) {
    return this.service.saveService(dto, userId, id);
  }

  @Post('payments/:transactionId/reconcile')
  async reconcile(@Param('transactionId') transactionId: string, @CurrentUser('id') userId: string) {
    const result = await this.service.reconcile(transactionId);
    await this.audit.log({ userId, action: 'UPDATE', entityType: 'app-payment', entityId: transactionId, newValue: result });
    return result;
  }
}

