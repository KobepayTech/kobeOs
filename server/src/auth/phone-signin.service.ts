import { BadRequestException, HttpException, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { DataSource } from 'typeorm';
import { BeemService } from '../notifications/beem.service';
import { AuthService } from './auth.service';

export type PhoneSigninIntent = 'signup' | 'signin';

export class RequestPhoneCodeDto {
  @IsString() @Length(7, 24) phone!: string;
  @IsOptional() @IsIn(['en', 'sw']) language?: 'en' | 'sw';
  // Default supports the first December desktop signup build.
  @IsOptional() @IsIn(['signup', 'signin']) intent?: PhoneSigninIntent;
}
export class VerifyPhoneCodeDto {
  @IsString() @Length(7, 24) phone!: string;
  @IsString() @Matches(/^\d{6}$/) code!: string;
  @IsOptional() @IsString() @Length(0, 120) displayName?: string;
  @IsOptional() @IsIn(['signup', 'signin']) intent?: PhoneSigninIntent;
}

@Injectable()
export class PhoneSigninService {
  constructor(
    private readonly db: DataSource,
    private readonly sms: BeemService,
    private readonly config: ConfigService,
    private readonly auth: AuthService,
  ) {}

  isEnabled(): boolean {
    return this.config.get('KOBEOS_DESKTOP') !== 'true'
      && this.config.get('KOBE_PHONE_OTP_ENABLED') === 'true'
      && this.sms.isConfigured();
  }

  private requireEnabled() {
    if (!this.isEnabled()) throw new ServiceUnavailableException('SMS sign-in is unavailable.');
  }

  private number(raw: string) {
    const cleaned = String(raw || '').trim().replace(/[ ()-]/g, '');
    const phone = /^0[0-9]{9}$/.test(cleaned) ? '+255' + cleaned.slice(1) : cleaned;
    if (!/^\+[1-9]\d{6,14}$/.test(phone)) throw new BadRequestException('Include the country code, for example +255.');
    return phone;
  }

  private digest(phone: string, intent: PhoneSigninIntent, code: string) {
    return createHmac('sha256', this.config.getOrThrow<string>('JWT_SECRET'))
      .update(`phone-login:v2:${intent}:${phone}:${code}`).digest('hex');
  }

  async request({ phone: raw, intent = 'signup', language }: RequestPhoneCodeDto) {
    this.requireEnabled();
    const phone = this.number(raw);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const digest = this.digest(phone, intent, code);
    const rows = await this.db.query(`INSERT INTO auth_phone_codes(phone, intent, digest) VALUES($1,$2,$3)
      ON CONFLICT(phone) DO UPDATE SET digest=EXCLUDED.digest,intent=EXCLUDED.intent,issued_at=now(),attempts=0
      WHERE auth_phone_codes.issued_at < now()-interval '60 seconds' RETURNING phone`, [phone, intent, digest]);
    if (!rows.length) throw new HttpException('Please wait one minute before requesting another code.', 429);
    const message = language === 'sw'
      ? `Msimbo wako wa KobeOS ni ${code}. Utatumika kwa dakika 5.`
      : `Your KobeOS code is ${code}. It expires in 5 minutes.`;
    // Keep the cooldown even if the provider reported failure or timed out:
    // its response can be lost after it accepted the message for delivery.
    const result = await this.sms.sendSms(phone, message, AbortSignal.timeout(8000)).catch(() => null);
    if (!result?.ok) {
      await this.db.query('UPDATE auth_phone_codes SET attempts=5 WHERE phone=$1 AND digest=$2', [phone, digest]);
      throw new ServiceUnavailableException('SMS delivery is unavailable.');
    }
    return { sent: true };
  }

  async verify({ phone: raw, code, intent = 'signup', displayName }: VerifyPhoneCodeDto) {
    this.requireEnabled();
    const phone = this.number(raw);
    const name = displayName?.trim() ?? '';
    if (intent === 'signup' && !name) throw new BadRequestException('Enter your name to create an account.');
    if (!/^\d{6}$/.test(String(code))) throw new BadRequestException('Enter the six-digit code.');
    const valid = await this.db.transaction(async tx => {
      const [row] = await tx.query<{ digest: string }[]>(`SELECT digest FROM auth_phone_codes
        WHERE phone=$1 AND intent=$2 AND attempts<5 AND issued_at>now()-interval '5 minutes' FOR UPDATE`, [phone, intent]);
      if (!row) return false;
      const expected = Buffer.from(this.digest(phone, intent, code), 'hex');
      const actual = Buffer.from(row.digest, 'hex');
      if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
        await tx.query('UPDATE auth_phone_codes SET attempts=attempts+1 WHERE phone=$1', [phone]);
        return false;
      }
      // Keep the non-reusable challenge row until cooldown has elapsed.
      await tx.query('UPDATE auth_phone_codes SET attempts=5 WHERE phone=$1', [phone]);
      return true;
    });
    if (!valid) throw new UnauthorizedException('Incorrect or expired code.');
    return this.auth.verifiedPhoneSession(phone, intent === 'signup' ? name : null);
  }

  @Cron('42 3 * * *', { name: 'expire-phone-signin-challenges' })
  async cleanExpired() {
    if (this.isEnabled()) await this.db.query("DELETE FROM auth_phone_codes WHERE issued_at < now()-interval '1 day'");
  }
}
