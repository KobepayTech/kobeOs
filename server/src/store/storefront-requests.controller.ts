import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { CurrentUser } from '../auth/current-user.decorator';
import { Public } from '../common/public.decorator';
import { StorefrontRequestsService } from './storefront-requests.service';

class RequestLine {
  @IsUUID() productId!: string;
  @IsInt() @Min(1) @Max(20) quantity!: number;
}
class StorefrontRequestDto {
  @IsUUID() requestId!: string;
  @IsString() @MaxLength(80) customerName!: string;
  @IsString() @MaxLength(24) customerPhone!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => RequestLine)
  lines!: RequestLine[];
}
@Controller('storefront-requests')
export class StorefrontRequestsController {
  constructor(private readonly requests: StorefrontRequestsService) {}

  @Public()
  @Post(':slug')
  submit(@Param('slug') slug: string, @Body() input: StorefrontRequestDto) {
    return this.requests.submit(slug, input);
  }

  @Get()
  inbox(@CurrentUser('id') ownerId: string) {
    return this.requests.inbox(ownerId);
  }
}
