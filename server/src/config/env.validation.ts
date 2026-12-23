import { plainToInstance } from 'class-transformer';
import { IsString, IsNumber, IsEnum, IsOptional, ValidateIf, validateSync, MinLength } from 'class-validator';

class EnvVars {
  @IsString() @MinLength(32) JWT_SECRET!: string;
  @IsNumber() PORT!: number;
  @IsEnum(['development', 'production', 'test']) NODE_ENV!: string;
  @IsOptional() @IsString() DATABASE_URL?: string;
  @IsOptional() @IsString() DATABASE_URL_UNPOOLED?: string;
  @ValidateIf(o => !o.DATABASE_URL) @IsString() DB_HOST!: string;
  @ValidateIf(o => !o.DATABASE_URL) @IsNumber() DB_PORT!: number;
  @ValidateIf(o => !o.DATABASE_URL) @IsString() DB_USERNAME!: string;
  @ValidateIf(o => !o.DATABASE_URL) @IsString() DB_PASSWORD!: string;
  @ValidateIf(o => !o.DATABASE_URL) @IsString() DB_DATABASE!: string;
  @IsOptional() @IsString() DB_SSL?: string;
  @IsOptional() @IsString() DB_SSL_REJECT_UNAUTHORIZED?: string;
  @IsOptional() @IsString() SENDGRID_API_KEY?: string;
  @IsOptional() @IsString() SMTP_HOST?: string;
  @IsOptional() @IsNumber() SMTP_PORT?: number;
  @IsOptional() @IsString() SMTP_USER?: string;
  @IsOptional() @IsString() SMTP_PASS?: string;
  @IsOptional() @IsString() REDIS_URL?: string;
  @IsOptional() @IsString() WEBHOOK_SECRET?: string;
  /**
   * Online continuity sync. Both are needed before anything syncs: the peer's
   * base URL, and a shared secret of at least 32 characters that both sides
   * hold. Unset on desktop and single-shop installs, which have no cloud peer.
   */
  @IsOptional() @IsString() CONTINUITY_PEER_URL?: string;
  @IsOptional() @IsString() @MinLength(32) CONTINUITY_SYNC_TOKEN?: string;
  @IsOptional() @IsString() OLLAMA_URL?: string;
  @IsOptional() @IsString() OLLAMA_MODEL?: string;
  @IsOptional() @IsString() KOBE_AI_EDITION?: string;
  @IsOptional() @IsString() FOOTBALL_DATA_API_KEY?: string;
  @IsOptional() @IsString() API_FOOTBALL_KEY?: string;
  /** Dedicated, fixed key for encrypting provider (Meta) secrets at rest.
   *  Keep it stable — rotating it makes stored provider secrets unreadable. */
  @IsOptional() @IsString() @MinLength(16) PROVIDER_ENCRYPTION_KEY?: string;
  /** Base URL of the Kobe Model CDN, e.g. https://models.kobe or a self-hosted MinIO endpoint */
  @IsOptional() @IsString() KOBE_MODELS_CDN_URL?: string;
  /** Cloudflare API token with Zone:DNS:Edit permission (required for store publishing) */
  @IsOptional() @IsString() CF_API_TOKEN?: string;
  @IsOptional() @IsString() CF_STREAM_API_TOKEN?: string;
  @IsOptional() @IsString() CF_STREAM_ACCOUNT_ID?: string;
  /** Cloudflare Zone ID for kobeapptz.com */
  @IsOptional() @IsString() CF_ZONE_ID?: string;
  /** Base domain for store subdomains, defaults to kobeapptz.com */
  @IsOptional() @IsString() CF_DOMAIN?: string;
  /** URL of the central KobePay registry API (used by KobeOS instances to publish stores) */
  @IsOptional() @IsString() REGISTRY_API_URL?: string;
  /** ScrapeCreators API key — required for creator platform sync (https://scrapecreators.com) */
  @IsOptional() @IsString() SCRAPE_CREATORS_API_KEY?: string;

  /** PalmPesa payment gateway (https://documentation.palmpesa.co.tz) */
  @IsOptional() @IsString() KOBETECH_SUPER_ADMIN_IDS?: string;
  /** Dedicated aggregate finance service credentials. Server-only. */
  @IsOptional() @IsString() KOBETECH_K9_FINANCE_URL?: string;
  @IsOptional() @IsString() KOBETECH_K9_FINANCE_TOKEN?: string;
  @IsOptional() @IsString() KOBETECH_WIFI_FINANCE_URL?: string;
  @IsOptional() @IsString() KOBETECH_WIFI_FINANCE_TOKEN?: string;
  /** Owner-checked dashboard balance observation; never a live provider API value. */
  @IsOptional() @IsString() KOBETECH_PALMPESA_BALANCE_SNAPSHOT?: string;
  @IsOptional() @IsString() PALMPESA_API_TOKEN?: string;
  @IsOptional() @IsString() PALMPESA_CHECKOUT_EMAIL?: string;
  @IsOptional() @IsNumber() PALMPESA_USER_ID?: number;
  /** Public base URL of this server — used as PalmPesa callback base */
  @IsOptional() @IsString() APP_PUBLIC_URL?: string;
  /** Meta Business Login for Instagram configuration. */
  @IsOptional() @IsString() INSTAGRAM_APP_ID?: string;
  @IsOptional() @IsString() INSTAGRAM_APP_SECRET?: string;
  @IsOptional() @IsString() INSTAGRAM_REDIRECT_URI?: string;
  @IsOptional() @IsString() INSTAGRAM_API_VERSION?: string;
  @IsOptional() @IsString() INSTAGRAM_OAUTH_SCOPES?: string;
  @IsOptional() @IsString() APP_FRONTEND_URL?: string;
  /** Explicitly marks the disposable self-hosted test compose profile. */
  @IsOptional() @IsString() KOBEOS_TEST_MODE?: string;
  @IsOptional() @IsString() IG_WEBHOOK_VERIFY_TOKEN?: string;
  /** HMAC-SHA256 secret for signing OS license tokens. Must match VITE_LICENSE_HMAC_SECRET in the frontend build. */
  @IsOptional() @IsString() LICENSE_HMAC_SECRET?: string;

  /** Google Identity Services Web Client ID. Use the same value in VITE_GOOGLE_CLIENT_ID. */
  @IsOptional() @IsString() GOOGLE_CLIENT_ID?: string;
  @IsOptional() @IsString() GOOGLE_CLIENT_SECRET?: string;
  @IsOptional() @IsString() GOOGLE_REDIRECT_URI?: string;

  /** TikTok Login Kit credentials and registered callback URLs. */
  @IsOptional() @IsString() TIKTOK_CLIENT_KEY?: string;
  @IsOptional() @IsString() TIKTOK_CLIENT_SECRET?: string;
  /** Kobe account sign-in callback. */
  @IsOptional() @IsString() TIKTOK_REDIRECT_URI?: string;
  /** Creator/social account callback used by Social Publishing. */
  @IsOptional() @IsString() TIKTOK_CREATOR_REDIRECT_URI?: string;
  /** Creator scopes, e.g. user.info.basic,user.info.profile,user.info.stats,video.list,video.publish. */
  @IsOptional() @IsString() TIKTOK_CREATOR_OAUTH_SCOPES?: string;

  /** Facebook Login credentials for the KobeOS "Continue with Meta" button. */
  @IsOptional() @IsString() META_APP_ID?: string;
  @IsOptional() @IsString() META_APP_SECRET?: string;
  @IsOptional() @IsString() META_REDIRECT_URI?: string;
  @IsOptional() @IsString() META_LOGIN_CONFIG_ID?: string;
  @IsOptional() @IsString() META_GRAPH_VERSION?: string;

  /** One-time self-hosted first-admin bootstrap; remove after first boot. */
  @IsOptional() @IsString() KOBEOS_BOOTSTRAP_ADMIN_EMAIL?: string;
  @IsOptional() @IsString() KOBEOS_BOOTSTRAP_ADMIN_PASSWORD?: string;
  @IsOptional() @IsString() KOBEOS_BOOTSTRAP_ADMIN_DISPLAY_NAME?: string;

  /** Beem Africa SMS / WhatsApp credentials (https://docs.beem.africa). When unset, channel sends are no-ops. */
  @IsOptional() @IsString() BEEM_API_KEY?: string;
  @IsOptional() @IsString() BEEM_SECRET_KEY?: string;
  @IsOptional() @IsString() BEEM_SOURCE_ADDR?: string;
  @IsOptional() @IsString() BEEM_SMS_URL?: string;

  /** Flightradar24 official API (https://fr24api.flightradar24.com/docs). Server-side only — never expose to the frontend. */
  @IsOptional() @IsString() FR24_API_KEY?: string;
  @IsOptional() @IsString() FR24_API_BASE?: string;
  @IsOptional() @IsString() FR24_API_VERSION?: string;
}

export function validateEnv(config: Record<string, unknown>) {
  if (config.KOBEOS_TEST_MODE === 'true' && config.NODE_ENV === 'production') {
    throw new Error('KOBEOS_TEST_MODE cannot run with NODE_ENV=production');
  }
  const validated = plainToInstance(EnvVars, config, { enableImplicitConversion: true });
  const errors = validateSync(validated, { skipMissingProperties: false });
  if (errors.length) {
    const messages = errors.map((e) => `${e.property}: ${Object.values(e.constraints ?? {}).join(', ')}`);
    throw new Error(`Environment validation failed:\n${messages.join('\n')}`);
  }
  return validated;
}
