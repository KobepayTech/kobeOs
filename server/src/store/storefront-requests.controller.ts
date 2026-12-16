import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { CurrentUser } from '../auth/current-user.decorator';
import { Public } from '../common/public.decorator';
import { StorefrontRequestsService } from './storefront-requests.service';

class RequestLine {
  @IsUUID() productId!: string;
  @IsOptional() @IsString() @MaxLength(128) variantId?: string;
  @IsInt() @Min(1) @Max(20) quantity!: number;
}
class StorefrontRequestDto {
  @IsUUID() requestId!: string;
  @IsString() @MaxLength(80) customerName!: string;
  @IsString() @MaxLength(24) customerPhone!: string;
  @IsOptional() @IsIn(['PICKUP','DELIVERY']) fulfillmentMethod?: 'PICKUP' | 'DELIVERY';
  @IsOptional() @IsString() @MaxLength(240) deliveryAddress?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => RequestLine)
  lines!: RequestLine[];
}
@Controller('storefront-requests')
export class StorefrontRequestsController {
  constructor(private readonly requests: StorefrontRequestsService) {}

  @Public()
  @Header('Cache-Control', 'no-store')
  @Get('availability/:slug')
  availability(@Param('slug') slug: string) {
    return this.requests.availability(slug);
  }

  @Public()
  @Post(':slug')
  submit(@Param('slug') slug: string, @Body() input: StorefrontRequestDto) {
    return this.requests.submit(slug, input);
  }

  @Public()
  @Header('Cache-Control', 'no-store')
  @Get('status/:reference')
  status(@Param('reference', ParseUUIDPipe) reference: string) {
    // UUID receipt acts as a read capability; no customer or basket fields.
    return this.requests.status(reference);
  }

  @Post(':reference/confirm')
  confirm(@CurrentUser('id') ownerId: string, @Param('reference', ParseUUIDPipe) reference: string) {
    return this.requests.confirm(ownerId, reference);
  }

  @Header('Cache-Control', 'no-store')
  @Get()
  inbox(@CurrentUser('id') ownerId: string) {
    return this.requests.inbox(ownerId);
  }
}
