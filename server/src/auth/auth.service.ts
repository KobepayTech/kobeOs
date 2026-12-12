import { Injectable, UnauthorizedException, ConflictException, BadRequestException, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { randomBytes, createHash, createHmac, timingSafeEqual } from 'crypto';
import * as bcrypt from 'bcryptjs';
import { Cron, CronExpression } from '@nestjs/schedule';
import { UsersService } from '../users/users.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { RefreshToken } from './refresh-token.entity';
import type { User } from '../users/user.entity';
import { ProviderConfigService } from '../system/provider-config.service';
import { resolveFrontendUrl } from '../common/frontend-url';

export function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

function normalizePhone(input: string): string {
  const phone = input.trim().replace(/[\s().-]/g, '');
  if (!/^\+?\d{7,15}$/.test(phone)) {
    throw new BadRequestException('Enter a valid phone number with 7–15 digits');
  }
  return phone;
}

function internalEmailForPhone(phone: string): string {
  return `phone_${sha256(phone).slice(0, 40)}@phone.kobeos.local`;
}

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string; phone?: string | null; displayName?: string; role: User['role'] };
}

type OAuthProvider = 'google' | 'tiktok' | 'meta';
type OAuthState = { provider: OAuthProvider; nonce: string; exp: number; cargoReturn?: string };

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    @InjectRepository(RefreshToken)
    private readonly refreshTokens: Repository<RefreshToken>,
    private readonly providerConfig: ProviderConfigService,
  ) {}

  async register(dto: RegisterDto): Promise<IssuedTokens> {
    const email = dto.email?.trim().toLowerCase() || '';
    if (/@(?:users|phone)\.kobeos\.local$/i.test(email)) {
      throw new BadRequestException('Use your own email address to create an account');
    }
    const phone = dto.phone ? normalizePhone(dto.phone) : null;
    if (!email && !phone) throw new BadRequestException('Provide an email address or phone number');
    if (email && await this.users.findByEmail(email)) throw new ConflictException('Email already registered');
    if (phone && await this.users.findByPhone(phone)) throw new ConflictException('Phone number already registered');
    const passwordHash = await bcrypt.hash(dto.password, 10);
    const user = await this.users.create({
      email: email || internalEmailForPhone(phone!),
      phone,
      passwordHash,
      displayName: dto.displayName ?? (email ? email.split('@')[0] : 'KobeOS user'),
    });
    return this.issue(user.id, user.email, user.displayName, user.role, user.phone);
  }

  async verifiedPhoneSession(phone: string, signupName: string | null): Promise<IssuedTokens> {
    // Only accounts created for this verified-phone login may use SMS as
    // their sole credential. Do not let it replace a legacy password or MFA.
    const email = `verified_${sha256(phone)}@phone.kobeos.local`;
    let user = await this.users.findByPhone(phone);
    const legacyForms = [phone.slice(1), ...(phone.startsWith('+255') ? ['0' + phone.slice(4)] : [])];
    if (!user && (await Promise.all(legacyForms.map(value => this.users.findByPhone(value)))).some(Boolean)) {
      throw new ConflictException('Use your existing sign-in method for this account.');
    }
    if (user && (user.email !== email || user.role !== 'user')) {
      throw new ConflictException('Use your existing sign-in method for this account.');
    }
    if (user && signupName !== null) throw new ConflictException('This number already has an account. Choose Sign in.');
    if (!user) {
      if (signupName === null) throw new UnauthorizedException('No phone-code account found. Choose Create account or use your password.');
      const passwordHash = await bcrypt.hash(randomBytes(32).toString('hex'), 10);
      try { user = await this.users.create({ email, phone, displayName: signupName, passwordHash }); }
      catch (error) {
        if ((error as { code?: string })?.code === '23505') throw new ConflictException('This number already has an account. Choose Sign in.');
        throw error;
      }
    }
    return this.issue(user.id, user.email, user.displayName, user.role, user.phone);
  }

  async login(dto: LoginDto): Promise<IssuedTokens> {
    const identifier = (dto.identifier ?? dto.email ?? dto.phone ?? '').trim();
    if (!identifier) throw new BadRequestException('Provide an email address or phone number');
    const user = identifier.includes('@')
      ? await this.users.findByEmail(identifier)
      : await this.users.findByPhone(normalizePhone(identifier));
    if (!user) throw new UnauthorizedException('Invalid credentials');
    const ok = await bcrypt.compare(dto.password, user.passwordHash);
    if (!ok) throw new UnauthorizedException('Invalid credentials');
    return this.issue(user.id, user.email, user.displayName, user.role, user.phone);
  }

  /**
   * Sign in (or transparently create) a user from a verified OAuth profile.
   * OAuth accounts have no usable password (a random hash is stored), so they
   * can only be entered through the provider. Linked to any existing local
   * account by email.
   */
  async oauthSignIn(profile: { email: string; displayName?: string; avatarUrl?: string | null }): Promise<IssuedTokens> {
    const email = profile.email.trim().toLowerCase();
    if (!email) throw new UnauthorizedException('No email from provider');
    let user = await this.users.findByEmail(email);
    if (!user) {
      const passwordHash = await bcrypt.hash(randomBytes(32).toString('hex'), 10);
      user = await this.users.create({
        email,
        passwordHash,
        displayName: profile.displayName?.trim() || email.split('@')[0],
        avatarUrl: profile.avatarUrl ?? null,
      });
    } else if (profile.avatarUrl && !user.avatarUrl) {
      await this.users.update(user.id, { avatarUrl: profile.avatarUrl });
      user.avatarUrl = profile.avatarUrl;
    }
    return this.issue(user.id, user.email, user.displayName, user.role, user.phone);
  }

  /** Create a short-lived, tamper-proof OAuth state shared by web callbacks. */
  createOAuthState(provider: OAuthProvider, cargoReturn?: string): string {
    const payload: OAuthState = {
      provider,
      cargoReturn: provider === 'google' ? this.cargoReturnPath(cargoReturn) : undefined,
      nonce: randomBytes(24).toString('base64url'),
      exp: Date.now() + 10 * 60_000,
    };
    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signature = createHmac('sha256', this.config.getOrThrow<string>('JWT_SECRET'))
      .update(encoded)
      .digest('base64url');
    return `${encoded}.${signature}`;
  }

  /** Reject callbacks whose state was altered, expired, or issued for another provider. */
  verifyOAuthState(raw: string, provider: OAuthProvider): OAuthState {
    const [encoded, signature] = String(raw || '').split('.');
    if (!encoded || !signature) throw new UnauthorizedException('Invalid OAuth state');
    const expected = createHmac('sha256', this.config.getOrThrow<string>('JWT_SECRET'))
      .update(encoded)
      .digest('base64url');
    const actualBytes = Buffer.from(signature);
    const expectedBytes = Buffer.from(expected);
    if (actualBytes.length !== expectedBytes.length || !timingSafeEqual(actualBytes, expectedBytes)) {
      throw new UnauthorizedException('Invalid OAuth state');
    }
    let state: OAuthState;
    try {
      state = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as OAuthState;
    } catch {
      throw new UnauthorizedException('Invalid OAuth state');
    }
    if (state.provider !== provider || !state.nonce || !Number.isFinite(state.exp) || state.exp < Date.now()) {
      throw new UnauthorizedException('Expired or mismatched OAuth state');
    }
    return state;
  }

  private cargoReturnPath(path?: string): string | undefined {
    if (typeof path !== 'string') return undefined;
    const url = new URL('https://cargotz.kobeapptz.com' + (path.startsWith('/') ? path : '/'));
    if (url.origin !== 'https://cargotz.kobeapptz.com' || !/^\/cargotz\/(collect|board|receive|dispatch|load|destination|warehouse|owner)\/?$/.test(url.pathname)) return undefined;
    return url.pathname;
  }

  /** Build the SPA landing URL. Tokens stay in the fragment and are not sent in HTTP requests. */
  oauthFrontendRedirect(provider: OAuthProvider, result: IssuedTokens | Error, cargoReturn?: string): string {
    const returnPath = provider === 'google' ? this.cargoReturnPath(cargoReturn) : undefined;
    const frontend = returnPath ? 'https://cargotz.kobeapptz.com' : resolveFrontendUrl((key) => this.config.get<string>(key));
    const base = frontend.endsWith('/') ? frontend : `${frontend}/`;
    const redirect = new URL(`oauth/${provider}`, base);
    const fragment = result instanceof Error
      ? new URLSearchParams({ error: result.message || `${provider} sign-in failed` })
      : new URLSearchParams({ access_token: result.accessToken, refresh_token: result.refreshToken });
    if (returnPath) redirect.searchParams.set('next', returnPath);
    redirect.hash = fragment.toString();
    return redirect.toString();
  }

  /**
   * Which sign-in methods this deployment can actually complete.
   *
   * Every provider is a server redirect, so the server is the only side that
   * knows whether one can complete. Without this the login screen renders a
   * button for each, and clicking an unconfigured one bounces the person out
   * to the provider and back with an error — a worse way to learn that it was
   * never set up.
   *
   * Booleans only. No identifier or secret is returned, because nothing in the
   * browser needs one to start a redirect.
   */
  async signInMethods(): Promise<{
    password: boolean;
    google: { enabled: boolean };
    tiktok: { enabled: boolean };
    meta: { enabled: boolean };
  }> {
    // Google is a server redirect, so it needs all three values googleAuthUrl
    // checks — not just the client id. Reporting on the client id alone would
    // offer a button that fails at the redirect.
    const google = Boolean(
      this.config.get<string>('GOOGLE_CLIENT_ID')?.trim()
      && this.config.get<string>('GOOGLE_CLIENT_SECRET')?.trim()
      && this.config.get<string>('GOOGLE_REDIRECT_URI')?.trim(),
    );
    const tiktok = Boolean(
      this.config.get<string>('TIKTOK_CLIENT_KEY')?.trim()
      && this.config.get<string>('TIKTOK_REDIRECT_URI')?.trim(),
    );

    // Meta configuration can come from stored provider settings rather than
    // the environment, so ask the same source the sign-in path uses. A failure
    // here means "not configured", which is exactly what to report.
    let meta = false;
    try {
      const config = await this.providerConfig.assertConfigured();
      meta = Boolean(config.appId && config.redirectUri);
    } catch {
      meta = false;
    }

    return {
      // Email and password need nothing configured, so they always work.
      password: true,
      google: { enabled: google },
      tiktok: { enabled: tiktok },
      meta: { enabled: meta },
    };
  }

  /** Verify a Google ID token (GIS credential) and sign the user in. */
  googleAuthUrl(state: string): string {
    const clientId = this.config.get<string>('GOOGLE_CLIENT_ID');
    const secret = this.config.get<string>('GOOGLE_CLIENT_SECRET');
    const redirect = this.config.get<string>('GOOGLE_REDIRECT_URI');
    if (!clientId || !secret || !redirect) throw new BadRequestException('Google sign-in is not configured. Ask the KobeOS administrator to configure Google Login.');
    return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
      client_id: clientId, redirect_uri: redirect, response_type: 'code',
      scope: 'openid email profile', state, prompt: 'select_account',
    })}`;
  }

  async googleCodeSignIn(code: string): Promise<IssuedTokens> {
    if (!code) throw new BadRequestException('Missing Google authorization code');
    const clientId = this.config.get<string>('GOOGLE_CLIENT_ID');
    const secret = this.config.get<string>('GOOGLE_CLIENT_SECRET');
    const redirect = this.config.get<string>('GOOGLE_REDIRECT_URI');
    if (!clientId || !secret || !redirect) throw new BadRequestException('Google sign-in is not configured');
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: secret,
        redirect_uri: redirect, code, grant_type: 'authorization_code' }).toString(),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    const tokens = response?.ok ? await response.json() as { id_token?: string } : null;
    if (!tokens?.id_token) throw new UnauthorizedException('Google token exchange failed');
    return this.googleSignIn(tokens.id_token);
  }

  async googleSignIn(credential: string): Promise<IssuedTokens> {
    const clientId = this.config.get<string>('GOOGLE_CLIENT_ID');
    if (!clientId) throw new BadRequestException('Google sign-in is not configured');
    if (!credential) throw new BadRequestException('Missing Google credential');
    const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`, { signal: AbortSignal.timeout(15_000) })
      .catch(() => null);
    if (!res || !res.ok) throw new UnauthorizedException('Could not verify Google token');
    const p = (await res.json()) as { aud?: string; iss?: string; exp?: string; email?: string; email_verified?: string | boolean; name?: string; picture?: string };
    if (p.aud !== clientId) throw new UnauthorizedException('Google token was issued for a different app');
    if (!['accounts.google.com', 'https://accounts.google.com'].includes(p.iss || '') || !p.exp || !Number.isFinite(Number(p.exp)) || Number(p.exp) <= Date.now() / 1000) {
      throw new UnauthorizedException('Google token is invalid or expired');
    }
    if (!p.email || !(p.email_verified === true || p.email_verified === 'true')) throw new UnauthorizedException('Google email not verified');
    return this.oauthSignIn({ email: p.email, displayName: p.name, avatarUrl: p.picture });
  }

  /** The URL to send the user to start TikTok Login (auth-code flow). */
  tiktokAuthUrl(state: string): string {
    const key = this.config.get<string>('TIKTOK_CLIENT_KEY');
    const secret = this.config.get<string>('TIKTOK_CLIENT_SECRET');
    const redirect = this.config.get<string>('TIKTOK_REDIRECT_URI');
    if (!key || !secret || !redirect) throw new BadRequestException('TikTok sign-in is not configured');
    const params = new URLSearchParams({
      client_key: key, response_type: 'code', scope: 'user.info.basic',
      redirect_uri: redirect, state,
    });
    return `https://www.tiktok.com/v2/auth/authorize/?${params.toString()}`;
  }

  /** Exchange a TikTok auth code for tokens + profile, then sign in. */
  async tiktokSignIn(code: string): Promise<IssuedTokens> {
    const key = this.config.get<string>('TIKTOK_CLIENT_KEY');
    const secret = this.config.get<string>('TIKTOK_CLIENT_SECRET');
    const redirect = this.config.get<string>('TIKTOK_REDIRECT_URI');
    if (!key || !secret || !redirect) throw new BadRequestException('TikTok sign-in is not configured');
    if (!code) throw new BadRequestException('Missing TikTok code');
    const tokenRes = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_key: key, client_secret: secret, code, grant_type: 'authorization_code', redirect_uri: redirect }).toString(),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    const tok = (tokenRes && tokenRes.ok ? await tokenRes.json() : null) as { access_token?: string; open_id?: string } | null;
    if (!tok?.access_token || !tok.open_id) throw new UnauthorizedException('TikTok token exchange failed');
    let name = 'TikTok user';
    let avatar: string | null = null;
    try {
      const infoRes = await fetch('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url', { headers: { Authorization: `Bearer ${tok.access_token}` }, signal: AbortSignal.timeout(15_000) });
      const info = (await infoRes.json()) as { data?: { user?: { display_name?: string; avatar_url?: string } } };
      name = info.data?.user?.display_name ?? name;
      avatar = info.data?.user?.avatar_url ?? null;
    } catch { /* profile fetch is best-effort */ }
    // TikTok may not return an email → synthesise a stable identity address.
    return this.oauthSignIn({ email: `tiktok_${tok.open_id}@users.kobeos.local`, displayName: name, avatarUrl: avatar });
  }

  /** The Facebook Login consent URL used for "Continue with Meta". */
  async metaAuthUrl(state: string): Promise<string> {
    const meta = await this.providerConfig.assertConfigured();
    const appId = meta.appId;
    const redirectUri = meta.redirectUri;
    const version = meta.graphVersion;
    if (!appId || !redirectUri) throw new BadRequestException('Meta sign-in is not configured');
    const configId = meta.loginConfigId?.trim();
    const params = new URLSearchParams({
      client_id: appId,
      redirect_uri: redirectUri,
      response_type: 'code',
      state,
    });
    // Facebook Login for Business uses a dashboard configuration instead of
    // arbitrary OAuth scopes. Keep the fallback compatible with the standard
    // Facebook Login product, while never requesting Meta's invalid `email`
    // scope for account creation.
    if (configId) params.set('config_id', configId);
    else params.set('scope', 'public_profile');
    return `https://www.facebook.com/${version}/dialog/oauth?${params.toString()}`;
  }

  /** Exchange a Meta authorization code, load the profile, and create/sign in the Kobe account. */
  async metaSignIn(code: string): Promise<IssuedTokens> {
    const meta = await this.providerConfig.assertConfigured();
    const appId = meta.appId;
    const appSecret = meta.appSecret;
    const redirectUri = meta.redirectUri;
    const version = meta.graphVersion;
    if (!appId || !appSecret || !redirectUri) throw new BadRequestException('Meta sign-in is not configured');
    if (!code) throw new BadRequestException('Missing Meta authorization code');

    const tokenUrl = new URL(`https://graph.facebook.com/${version}/oauth/access_token`);
    tokenUrl.search = new URLSearchParams({
      client_id: appId,
      client_secret: appSecret,
      redirect_uri: redirectUri,
      code,
    }).toString();
    const tokenResponse = await fetch(tokenUrl).catch(() => null);
    const tokenBody = tokenResponse
      ? await tokenResponse.json().catch(() => ({})) as { access_token?: string; error?: { message?: string } }
      : null;
    if (!tokenResponse?.ok || !tokenBody?.access_token) {
      throw new UnauthorizedException(tokenBody?.error?.message || 'Meta token exchange failed');
    }

    const profileUrl = new URL(`https://graph.facebook.com/${version}/me`);
    profileUrl.search = new URLSearchParams({
      fields: 'id,name,picture.type(large)',
      access_token: tokenBody.access_token,
    }).toString();
    const profileResponse = await fetch(profileUrl).catch(() => null);
    const profile = profileResponse
      ? await profileResponse.json().catch(() => ({})) as {
          id?: string;
          name?: string;
          email?: string;
          picture?: { data?: { url?: string } };
          error?: { message?: string };
        }
      : null;
    if (!profileResponse?.ok || !profile?.id) {
      throw new UnauthorizedException(profile?.error?.message || 'Could not load the Meta profile');
    }
    const email = profile.email || `meta_${profile.id}@users.kobeos.local`;
    return this.oauthSignIn({
      email,
      displayName: profile.name || 'Meta user',
      avatarUrl: profile.picture?.data?.url || null,
    });
  }

  /**
   * Verify a manager's credentials without issuing JWTs. Used by the POS
   * "inline approve" flow when a discount exceeds the auto-approval
   * threshold and a manager needs to authorise the cashier's checkout
   * without switching the logged-in user on the till.
   *
   * Enforces role ∈ {admin, manager, owner} — a cashier cannot
   * self-approve their own over-threshold discount even if they know
   * their own credentials.
   *
   * Runs bcrypt.compare against a fixed dummy hash on the miss path
   * so the response time doesn't reveal whether the email exists.
   */
  async verifyManager(
    email: string,
    password: string,
  ): Promise<{ id: string; email: string; displayName: string; role: string }> {
    const user = await this.users.findByEmail(email);
    // Compare against a fixed hash when the email doesn't exist so the
    // timing profile matches the real-user path (~100ms bcrypt cost).
    // Prevents email enumeration via response-time analysis.
    const passwordHash = user?.passwordHash ?? AuthService.DUMMY_HASH;
    const ok = await bcrypt.compare(password, passwordHash);
    if (!user || !ok) throw new UnauthorizedException('Invalid manager credentials');
    const APPROVER_ROLES = new Set(['admin', 'manager', 'owner']);
    if (!APPROVER_ROLES.has(user.role)) {
      throw new UnauthorizedException(
        'This account cannot authorise discounts — a manager or owner must sign in',
      );
    }
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
    };
  }

  /**
   * Precomputed bcrypt hash of a random 32-byte secret. Never matches
   * any real password. Used to normalise the timing of verifyManager
   * on cache-miss so email existence isn't leaked via response time.
   */
  private static readonly DUMMY_HASH =
    '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

  /**
   * Exchange a refresh token for a new access + refresh pair. The presented
   * token is revoked atomically so a leaked refresh token is single-use.
   */
  async refresh(rawToken: string): Promise<IssuedTokens> {
    if (!rawToken) throw new UnauthorizedException('Missing refresh token');
    const tokenHash = sha256(rawToken);
    const record = await this.refreshTokens.findOne({ where: { tokenHash } });
    if (!record) throw new UnauthorizedException('Invalid refresh token');
    if (record.revoked) throw new UnauthorizedException('Refresh token revoked');
    if (record.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException('Refresh token expired');
    }
    const user = await this.users.findById(record.userId);
    if (!user) throw new UnauthorizedException('User no longer exists');

    record.revoked = true;
    record.revokedAt = new Date();
    await this.refreshTokens.save(record);

    return this.issue(user.id, user.email, user.displayName, user.role, user.phone);
  }

  async logout(rawToken: string): Promise<{ ok: true }> {
    if (!rawToken) return { ok: true };
    const tokenHash = sha256(rawToken);
    await this.refreshTokens.update({ tokenHash }, { revoked: true, revokedAt: new Date() });
    return { ok: true };
  }

  async revokeAllForUser(userId: string) {
    await this.refreshTokens.update(
      { userId, revoked: false },
      { revoked: true, revokedAt: new Date() },
    );
  }

  private async issue(
    sub: string,
    email: string,
    displayName: string | undefined,
    role: User['role'],
    phone?: string | null,
  ): Promise<IssuedTokens> {
    const accessExpires = this.config.get<string>('JWT_EXPIRES_IN', '15m');
    const refreshDays = Number(this.config.get<string>('REFRESH_EXPIRES_DAYS', '30'));

    const accessToken = await this.jwt.signAsync(
      { sub, email, role },
      { expiresIn: accessExpires },
    );

    const refreshToken = randomBytes(48).toString('base64url');
    const expiresAt = new Date(Date.now() + refreshDays * 24 * 60 * 60 * 1000);
    await this.refreshTokens.save(
      this.refreshTokens.create({
        userId: sub,
        tokenHash: sha256(refreshToken),
        expiresAt,
        revoked: false,
      }),
    );

    return { accessToken, refreshToken, user: { id: sub, email, phone, displayName, role } };
  }

  /** Nightly job: remove expired and revoked refresh tokens older than 7 days. */
  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async pruneRefreshTokens(): Promise<void> {
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const result = await this.refreshTokens.delete({
      expiresAt: LessThan(cutoff),
    });
    const revokedResult = await this.refreshTokens
      .createQueryBuilder()
      .delete()
      .where('revoked = true AND "revokedAt" < :cutoff', { cutoff })
      .execute();
    const total = (result.affected ?? 0) + (revokedResult.affected ?? 0);
    if (total > 0) {
      new Logger('AuthService').log(`Pruned ${total} stale refresh tokens`);
    }
  }
}
