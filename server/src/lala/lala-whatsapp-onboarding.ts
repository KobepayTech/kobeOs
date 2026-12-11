import {
  BadRequestException, Body, ConflictException, Controller, Get, Injectable, NotFoundException,
  Param, ParseUUIDPipe, Patch, Post, ServiceUnavailableException, UseGuards,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { IsBoolean, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { DataSource } from 'typeorm';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { HotelTenant } from '../hotel/hotel.entity';
import { ProviderConfigService } from '../system/provider-config.service';
import { LalaWhatsAppConnection } from './lala-whatsapp-connection.entity';

const numeric = /^\d{4,32}$/;
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const sessionLifetimeMs = 10 * 60_000;
const dayMs = 24 * 60 * 60_000;
const renewWindowMs = 14 * dayMs;
const tokenScopes = ['whatsapp_business_management', 'whatsapp_business_messaging'] as const;

class ConnectWhatsAppDto {
  @IsString() @MinLength(10) @MaxLength(2048) code!: string;
  @IsString() @Matches(numeric) wabaId!: string;
  @IsString() @Matches(numeric) phoneId!: string;
  @IsString() @MaxLength(512) session!: string;
}
class ChangeWhatsAppDto {
  @IsBoolean() active!: boolean;
}

@Injectable()
export class LalaWhatsAppOnboarding {
  constructor(private readonly ds: DataSource, private readonly provider: ProviderConfigService) {}
  private async config() {
    if (process.env.LALA_WA_SELF_SERVE_ENABLED !== 'true' || process.env.LALA_CLOUD_BOOKING_ENABLED !== 'true') return null;
    const existing = await this.provider.getMetaConfig();
    const appId = process.env.LALA_WA_SIGNUP_APP_ID || existing.appId;
    const appSecret = process.env.LALA_WA_APP_SECRET ||
      (appId === existing.appId ? existing.appSecret : '');
    const configId = process.env.LALA_WA_SIGNUP_CONFIG_ID ?? '';
    const version = process.env.LALA_WA_GRAPH_VERSION || existing.graphVersion;
    const verify = process.env.LALA_WA_VERIFY_TOKEN ?? '';
    const quoteSecret = process.env.LALA_WA_QUOTE_SECRET ?? '';
    const key = process.env.PROVIDER_ENCRYPTION_KEY ?? '';
    if (!numeric.test(appId) || !numeric.test(configId) || !appSecret ||
        !/^v\d+\.\d+$/.test(version) || verify.length < 24 || quoteSecret.length < 32 || key.length < 32) return null;
    return { appId, appSecret, configId, version, verify, quoteSecret, key: createHash('sha256').update(key).digest() };
  }

  async requireConfig() {
    const config = await this.config();
    if (!config) throw new ServiceUnavailableException('WhatsApp setup is not available yet.');
    return config;
  }

  private async hotel(ownerId: string, hotelId: string) {
    const hotel = await this.ds.getRepository(HotelTenant).findOneBy({ id: hotelId, ownerId });
    if (!hotel) throw new NotFoundException('Hotel not found.');
    return hotel;
  }

  private view(row: LalaWhatsAppConnection | null) {
    if (!row) return null;
    const left = (row.credentialExpiresAt?.getTime() ?? 0) - Date.now();
    return {
      active: row.active, displayPhone: row.displayPhone, expiresAt: row.credentialExpiresAt,
      credentialStatus: left <= 0 ? 'reconnect' : left <= renewWindowMs ? 'expiring' : 'valid',
    };
  }

  private seal(hotelId: string, phoneId: string, value: string, key: Buffer) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(`${hotelId}:${phoneId}`));
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return [iv.toString('hex'), cipher.getAuthTag().toString('hex'), data.toString('hex')].join('.');
  }

  private open(row: LalaWhatsAppConnection, key: Buffer) {
    const [iv, tag, data] = row.credential.split('.').map(s => Buffer.from(s, 'hex'));
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
      .setAAD(Buffer.from(`${row.hotelId}:${row.phoneId}`)).setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  }

  async status(ownerId: string, hotelId: string) {
    await this.hotel(ownerId, hotelId);
    const [config, connection] = await Promise.all([
      this.config(), this.ds.getRepository(LalaWhatsAppConnection).findOneBy({ hotelId, ownerId }),
    ]);
    return {
      config: config && { appId: config.appId, configId: config.configId, version: config.version },
      connection: this.view(connection),
    };
  }

  private signature(payload: string, ownerId: string, hotelId: string, secret: string) {
    return createHmac('sha256', secret).update(`wa-signup:${ownerId}:${hotelId}:${payload}`).digest('hex');
  }

  async start(ownerId: string, hotelId: string) {
    await this.hotel(ownerId, hotelId);
    const config = await this.requireConfig();
    const expiresAt = Date.now() + sessionLifetimeMs;
    const payload = `${expiresAt}.${randomBytes(24).toString('hex')}`;
    return { session: `${payload}.${this.signature(payload, ownerId, hotelId, config.quoteSecret)}`, expiresAt };
  }

  private validateSession(session: string, ownerId: string, hotelId: string, secret: string) {
    const [expires, nonce, sig, extra] = session.split('.');
    if (extra || !/^\d{13}$/.test(expires ?? '') || !/^[\da-f]{48}$/.test(nonce ?? '') ||
        !/^[\da-f]{64}$/.test(sig ?? '') || Number(expires) <= Date.now() ||
        !same(sig, this.signature(`${expires}.${nonce}`, ownerId, hotelId, secret))) {
      throw new BadRequestException('WhatsApp setup expired. Start again from this hotel.');
    }
  }

  private async graph<T>(version: string, path: string, input: RequestInit = {}): Promise<T> {
    try {
      const response = await fetch(`https://graph.facebook.com/${version}/${path}`, {
        ...input, redirect: 'error', signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error();
      return await response.json() as T;
    } catch {
      // The OAuth URL and provider response can contain account credentials.
      throw new BadRequestException('Meta could not finish setup. Verify this number and your account permissions, then try again.');
    }
  }

  private async credentialExpiry(config: Awaited<ReturnType<LalaWhatsAppOnboarding['requireConfig']>>, token: string) {
    const params = new URLSearchParams({ input_token: token });
    const { data } = await this.graph<{ data?: {
      app_id?: string; is_valid?: boolean; expires_at?: number; data_access_expires_at?: number; scopes?: string[];
    } }>(config.version, `debug_token?${params}`, {
      headers: { Authorization: `Bearer ${config.appId}|${config.appSecret}` },
    });
    const expires = data?.expires_at;
    if (!data?.is_valid || data.app_id !== config.appId || !tokenScopes.every(scope => data.scopes?.includes(scope)) ||
        typeof expires !== 'number' || !Number.isSafeInteger(expires) || expires * 1000 <= Date.now()) {
      throw new BadRequestException('Meta did not grant verifiable WhatsApp access. Reconnect with both requested permissions.');
    }
    const dataExpires = data.data_access_expires_at;
    const effective = typeof dataExpires === 'number' && Number.isSafeInteger(dataExpires) && dataExpires > 0
      ? Math.min(expires, dataExpires) : expires;
    if (effective * 1000 <= Date.now() || !Number.isFinite(new Date(effective * 1000).getTime())) {
      throw new BadRequestException('Meta access has already expired. Reconnect WhatsApp.');
    }
    return new Date(effective * 1000);
  }

  @Cron('23 * * * *', { name: 'lala-whatsapp-renewal', waitForCompletion: true })
  async renewCreds() {
    const config = await this.config();
    if (!config) return;
    const now = new Date();
    const remaining = new Date(now.getTime() + renewWindowMs);
    const cutoff = new Date(now.getTime() - dayMs);
    const nearExpiry = 'connection.credentialExpiresAt > :now AND connection.credentialExpiresAt <= :remaining';
    const notTried = '(connection.credentialRefreshAttemptAt IS NULL OR connection.credentialRefreshAttemptAt < :cutoff)';
    const params = { now, remaining, cutoff };
    const candidates = await this.ds.getRepository(LalaWhatsAppConnection).createQueryBuilder('connection')
      .innerJoin(HotelTenant, 'hotel', 'hotel.id = connection.hotelId AND hotel.ownerId = connection.ownerId')
      .where(nearExpiry, params).andWhere(notTried, params)
      .orderBy('connection.credentialExpiresAt', 'ASC').limit(12).getMany();
    for (const candidate of candidates) {
      await this.ds.transaction(async tx => {
        const [{ locked }] = await tx.query(
          'SELECT pg_try_advisory_xact_lock(hashtext($1)) AS locked', [`lala-hotel:${candidate.hotelId}`],
        );
        if (!locked) return;
        const repo = tx.getRepository(LalaWhatsAppConnection);
        const row = await repo.createQueryBuilder('connection').addSelect('connection.credential')
          .innerJoin(HotelTenant, 'hotel', 'hotel.id = connection.hotelId AND hotel.ownerId = connection.ownerId')
          .where('connection.id = :id', { id: candidate.id })
          .andWhere(nearExpiry, params).andWhere(notTried, params).getOne();
        if (!row) return;
        const change: Partial<LalaWhatsAppConnection> = { credentialRefreshAttemptAt: new Date() };
        try {
          const original = this.open(row, config.key);
          const exchange = new URLSearchParams({
            grant_type: 'fb_exchange_token', fb_exchange_token: original, client_id: config.appId,
            client_secret: config.appSecret, set_token_expires_in_60_days: 'true',
          });
          const { access_token: token } = await this.graph<{ access_token?: string }>(
            config.version, `oauth/access_token?${exchange}`,
          );
          if (token) {
            const deadline = await this.credentialExpiry(config, token);
            if (deadline.getTime() > (row.credentialExpiresAt?.getTime() ?? 0)) {
              change.credential = this.seal(row.hotelId, row.phoneId, token, config.key);
              change.credentialExpiresAt = deadline;
            }
          }
        } catch {
          // Keep the old token until it expires; dashboard shows renewal is due.
        }
        await repo.update({ id: row.id }, change);
      });
    }
  }

  async connect(ownerId: string, hotelId: string, input: ConnectWhatsAppDto) {
    await this.hotel(ownerId, hotelId);
    const config = await this.requireConfig();
    this.validateSession(input.session, ownerId, hotelId, config.quoteSecret);
    if (input.phoneId === process.env.LALA_WA_PHONE_NUMBER_ID) {
      throw new ConflictException('This number is reserved for the main Lala bot.');
    }

    return this.ds.transaction(async tx => {
      // Reserve both identities before contacting Meta so concurrent owners
      // cannot attach the same sender or swap accounts underneath the callback.
      const locks = [`lala-hotel:${hotelId}`, `lala-wa-number:${input.phoneId}`].sort();
      for (const lock of locks) await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [lock]);
      const repo = tx.getRepository(LalaWhatsAppConnection);
      const byPhone = await repo.findOneBy({ phoneId: input.phoneId });
      const byHotel = await repo.findOneBy({ hotelId });
      if ((byPhone && byPhone.hotelId !== hotelId) || (byHotel && (byHotel.ownerId !== ownerId ||
          byHotel.phoneId !== input.phoneId || byHotel.wabaId !== input.wabaId))) {
        throw new ConflictException('The number or hotel already has a different WhatsApp connection.');
      }
      const params = new URLSearchParams({ client_id: config.appId, client_secret: config.appSecret, code: input.code });
      const token = (await this.graph<{ access_token?: string }>(config.version, `oauth/access_token?${params}`)).access_token;
      if (!token) throw new BadRequestException('Meta did not grant the app access to this number.');
      const credentialExpiresAt = await this.credentialExpiry(config, token);
      const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      const phones = await this.graph<{ data?: Array<{ id: string; display_phone_number?: string; status?: string }> }>(
        config.version, `${input.wabaId}/phone_numbers?fields=id,display_phone_number,status&limit=100`, { headers },
      );
      const match = phones.data?.find(phone => phone.id === input.phoneId && phone.display_phone_number);
      if (!match?.display_phone_number) throw new BadRequestException('Meta did not verify that this number belongs to this WhatsApp account.');

      // First launch uses the standard Cloud API flow only, not coexistence
      // or migration of a staffed inbox. Never reregister a connected number.
      if (match.status !== 'CONNECTED') {
        const registered = await this.graph<{ success?: boolean }>(config.version, `${input.phoneId}/register`, {
          headers, method: 'POST', body: JSON.stringify({ messaging_product: 'whatsapp', pin: String(randomInt(100000, 1000000)) }),
        });
        if (!registered.success) throw new BadRequestException('Meta did not register this WhatsApp number.');
      }
      const subscribed = await this.graph<{ success?: boolean }>(config.version, `${input.wabaId}/subscribed_apps`, {
        headers, method: 'POST',
      });
      if (!subscribed.success) throw new BadRequestException('Meta did not connect WhatsApp messages to Lala.');
      const row = await repo.save(repo.create({
        ...byHotel, ownerId, hotelId, wabaId: input.wabaId, phoneId: input.phoneId,
        displayPhone: match.display_phone_number, active: byHotel?.active ?? true,
        credentialExpiresAt, credentialRefreshAttemptAt: null,
        credential: this.seal(hotelId, input.phoneId, token, config.key),
      }));
      return this.view(row);
    });
  }

  async change(ownerId: string, hotelId: string, active: boolean) {
    await this.hotel(ownerId, hotelId);
    if (active) await this.requireConfig();
    return this.ds.transaction(async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`lala-hotel:${hotelId}`]);
      const repo = tx.getRepository(LalaWhatsAppConnection);
      const row = await repo.findOneBy({ hotelId, ownerId });
      if (!row) throw new NotFoundException('No WhatsApp bot is connected.');
      if (active && this.view(row)?.credentialStatus === 'reconnect') {
        throw new BadRequestException('Reconnect WhatsApp before resuming the bot.');
      }
      await repo.update({ id: row.id, ownerId, hotelId }, { active });
      return this.view({ ...row, active });
    });
  }

  async route(wabaId: string, phoneId: string, key: Buffer) {
    if (!numeric.test(wabaId) || !numeric.test(phoneId)) return null;
    const row = await this.ds.getRepository(LalaWhatsAppConnection).createQueryBuilder('connection')
      .addSelect('connection.credential')
      .innerJoin(HotelTenant, 'hotel', 'hotel.id = connection.hotelId AND hotel.ownerId = connection.ownerId')
      .where('connection.wabaId = :wabaId AND connection.phoneId = :phoneId AND connection.active = true', { wabaId, phoneId })
      .andWhere('connection.credentialExpiresAt > :now', { now: new Date() })
      .getOne();
    return row ? { hotelId: row.hotelId, access: this.open(row, key) } : null;
  }
}

@UseGuards(JwtAuthGuard)
@Controller('lala/hotels/:hotelId/whatsapp')
export class LalaWhatsAppOnboardingController {
  constructor(private readonly onboarding: LalaWhatsAppOnboarding) {}
  @Get()
  status(@CurrentUser('id') ownerId: string, @Param('hotelId', ParseUUIDPipe) hotelId: string) {
    return this.onboarding.status(ownerId, hotelId);
  }
  @Post('session')
  start(@CurrentUser('id') ownerId: string, @Param('hotelId', ParseUUIDPipe) hotelId: string) {
    return this.onboarding.start(ownerId, hotelId);
  }
  @Post('connect')
  connect(@CurrentUser('id') ownerId: string, @Param('hotelId', ParseUUIDPipe) hotelId: string, @Body() input: ConnectWhatsAppDto) {
    return this.onboarding.connect(ownerId, hotelId, input);
  }
  @Patch()
  change(@CurrentUser('id') ownerId: string, @Param('hotelId', ParseUUIDPipe) hotelId: string, @Body() input: ChangeWhatsAppDto) {
    return this.onboarding.change(ownerId, hotelId, input.active);
  }
}
