import { DurableObject } from 'cloudflare:workers';

const PRIMARY_INSTANCE = 'kobeos-primary';
const OPTIONAL_CONTAINER_ENV = [
  'APP_FRONTEND_URL',
  'SENDGRID_API_KEY',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASS',
  'WEBHOOK_SECRET',
  'OLLAMA_URL',
  'OLLAMA_MODEL',
  'FOOTBALL_DATA_API_KEY',
  'API_FOOTBALL_KEY',
  'CF_API_TOKEN',
  'CF_STREAM_API_TOKEN',
  'CF_STREAM_ACCOUNT_ID',
  'CF_ZONE_ID',
  'CF_DOMAIN',
  'REGISTRY_API_URL',
  'SCRAPE_CREATORS_API_KEY',
  'KOBETECH_SUPER_ADMIN_IDS',
  'PALMPESA_API_TOKEN',
  'PALMPESA_USER_ID',
  'INSTAGRAM_APP_ID',
  'INSTAGRAM_APP_SECRET',
  'INSTAGRAM_REDIRECT_URI',
  'INSTAGRAM_API_VERSION',
  'INSTAGRAM_OAUTH_SCOPES',
  'IG_WEBHOOK_VERIFY_TOKEN',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_REDIRECT_URI',
  'TIKTOK_CLIENT_KEY',
  'TIKTOK_CLIENT_SECRET',
  'TIKTOK_REDIRECT_URI',
  'TIKTOK_CREATOR_REDIRECT_URI',
  'TIKTOK_CREATOR_OAUTH_SCOPES',
  'META_APP_ID',
  'META_APP_SECRET',
  'META_REDIRECT_URI',
  'META_LOGIN_CONFIG_ID',
  'META_GRAPH_VERSION',
  'LICENSE_HMAC_SECRET',
  'BEEM_API_KEY',
  'BEEM_SECRET_KEY',
  'BEEM_SOURCE_ADDR',
  'BEEM_SMS_URL',
  'FR24_API_KEY',
  'FR24_API_BASE',
  'FR24_API_VERSION',
  'KOBE_MODELS_CDN_URL',
];

function required(env, key) {
  const value = env[key];
  if (value === undefined || value === null || String(value).trim() === '') {
    throw new Error(`Missing required Cloudflare binding: ${key}`);
  }
  return String(value);
}

function containerEnv(env) {
  const requested = String(env.KOBE_PENDING_STOREFRONTS || '');
  const slug = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
  const approved = new RegExp(`^${slug}(?:,${slug}){0,15}import { DurableObject } from 'cloudflare:workers';

const PRIMARY_INSTANCE = 'kobeos-primary';
const OPTIONAL_CONTAINER_ENV = [
  'APP_FRONTEND_URL',
  'SENDGRID_API_KEY',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASS',
  'WEBHOOK_SECRET',
  'OLLAMA_URL',
  'OLLAMA_MODEL',
  'FOOTBALL_DATA_API_KEY',
  'API_FOOTBALL_KEY',
  'CF_API_TOKEN',
  'CF_STREAM_API_TOKEN',
  'CF_STREAM_ACCOUNT_ID',
  'CF_ZONE_ID',
  'CF_DOMAIN',
  'REGISTRY_API_URL',
  'SCRAPE_CREATORS_API_KEY',
  'KOBETECH_SUPER_ADMIN_IDS',
  'PALMPESA_API_TOKEN',
  'PALMPESA_USER_ID',
  'INSTAGRAM_APP_ID',
  'INSTAGRAM_APP_SECRET',
  'INSTAGRAM_REDIRECT_URI',
  'INSTAGRAM_API_VERSION',
  'INSTAGRAM_OAUTH_SCOPES',
  'IG_WEBHOOK_VERIFY_TOKEN',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_REDIRECT_URI',
  'TIKTOK_CLIENT_KEY',
  'TIKTOK_CLIENT_SECRET',
  'TIKTOK_REDIRECT_URI',
  'TIKTOK_CREATOR_REDIRECT_URI',
  'TIKTOK_CREATOR_OAUTH_SCOPES',
  'META_APP_ID',
  'META_APP_SECRET',
  'META_REDIRECT_URI',
  'META_LOGIN_CONFIG_ID',
  'META_GRAPH_VERSION',
  'LICENSE_HMAC_SECRET',
  'BEEM_API_KEY',
  'BEEM_SECRET_KEY',
  'BEEM_SOURCE_ADDR',
  'BEEM_SMS_URL',
  'FR24_API_KEY',
  'FR24_API_BASE',
  'FR24_API_VERSION',
  'KOBE_MODELS_CDN_URL',
];

function required(env, key) {
  const value = env[key];
  if (value === undefined || value === null || String(value).trim() === '') {
    throw new Error(`Missing required Cloudflare binding: ${key}`);
  }
  return String(value);
}

function containerEnv(env) {
).test(requested) && !/\s/.test(requested) ? requested : '';
  const values = {
    KOBE_PENDING_STOREFRONTS: approved,
    NODE_ENV: 'production',
    PORT: '3000',
    KOBEOS_DEPLOYMENT: 'cloudflare-container',
    KOBEOS_DESKTOP: 'false',
    DB_HOST: required(env, 'DB_HOST'),
    DB_PORT: String(env.DB_PORT || '5432'),
    DB_USERNAME: required(env, 'DB_USERNAME'),
    DB_PASSWORD: required(env, 'DB_PASSWORD'),
    DB_DATABASE: String(env.DB_DATABASE || 'neondb'),
    DB_SSL: String(env.DB_SSL ?? 'true'),
    DB_SSL_REJECT_UNAUTHORIZED: String(env.DB_SSL_REJECT_UNAUTHORIZED ?? 'true'),
    DB_SYNCHRONIZE: 'false',
    // Off by default, and deliberately not 'true': the container is started on
    // demand, so migrating here ran all 97 migrations on every cold start
    // before the app began listening. That is what produced 25-second
    // timeouts and 503s on the first request after an idle period.
    //
    // Migrations are applied by the deploy workflow instead, against the same
    // database and before the container rolls, so the schema is still never
    // behind the code — it just is not the request path's problem.
    DB_MIGRATIONS_RUN: String(env.DB_MIGRATIONS_RUN ?? 'false'),
    JWT_SECRET: required(env, 'JWT_SECRET'),
    PROVIDER_ENCRYPTION_KEY: required(env, 'PROVIDER_ENCRYPTION_KEY'),
    TENANT_BASE_DOMAIN: String(env.TENANT_BASE_DOMAIN || 'kobeapptz.com'),
    CORS_ORIGIN: String(
      env.CORS_ORIGIN ||
        'https://lala.kobeapptz.com,https://kobeapptz.com,https://www.kobeapptz.com',
    ),
    APP_PUBLIC_URL: String(env.APP_PUBLIC_URL || 'https://api.kobeapptz.com'),
  };

  for (const key of OPTIONAL_CONTAINER_ENV) {
    if (env[key] !== undefined && env[key] !== null && String(env[key]) !== '') {
      values[key] = String(env[key]);
    }
  }

  return values;
}

function withProductionMarker(response, path) {
  const headers = new Headers(response.headers);
  headers.set('X-Kobe-Production-Path', path);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function fetchLegacy(request, env) {
  // Preview deployments can point explicitly at a direct legacy hostname.
  if (env.LEGACY_ORIGIN_URL) {
    const target = new URL(request.url);
    const legacy = new URL(String(env.LEGACY_ORIGIN_URL));
    target.protocol = legacy.protocol;
    target.hostname = legacy.hostname;
    target.port = legacy.port;

    const response = await fetch(new Request(target.toString(), request));
    return withProductionMarker(response, 'legacy-origin-fallback');
  }

  // In production we use a Workers Route over the existing proxied API DNS
  // record. A subrequest for the incoming Request reaches the DNS-configured
  // origin behind that route, so the old origin remains an immediate fallback.
  if (String(env.ROUTE_ORIGIN_FALLBACK || '').toLowerCase() === 'true') {
    const response = await fetch(request);
    return withProductionMarker(response, 'legacy-origin-fallback');
  }

  return null;
}

export class KobeApiContainer extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.envVars = containerEnv(env);
    this.starting = null;
    this.checkedImage = false;
  }

  async ensureReady() {
    if (this.starting) return this.starting;
    this.starting = this.prepareContainer();
    try {
      await this.starting;
    } finally {
      this.starting = null;
    }
  }

  async prepareContainer() {
    const container = this.ctx.container;
    if (!container) throw new Error('Missing API container binding');
    const image = container.images.api;
    // A Worker update does not roll out durable_object images automatically.
    // Replace an old image once, before forwarding any request to this version.
    if (!this.checkedImage && container.running) {
      const current = await container.inspect();
      if (current && current.image !== image) await container.destroy();
    }
    this.checkedImage = true;
    if (!container.running) {
      container.start({ image, instance: 'standard-1', enableInternet: true, env: this.envVars });
    }
    await container.setInactivityTimeout(10 * 60 * 1000);
    const port = container.getTcpPort(3000);
    // Probe only a read: never retry a customer's POST while booting.
    for (let attempt = 0; attempt < 30; attempt++) {
      try {
        const response = await port.fetch('http://container/api/health', {
          signal: AbortSignal.timeout(2000),
        });
        await response.body?.cancel();
        if (response.ok) return;
      } catch {
        // The process can be running before Nest has opened its HTTP port.
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error('API container did not become ready');
  }

  async fetch(request) {
    await this.ensureReady();
    // The public request is HTTPS; the private container port speaks HTTP.
    // Cloudflare encrypts this internal connection independently of URL scheme.
    const target = new URL(request.url);
    target.protocol = 'http:';
    return this.ctx.container.getTcpPort(3000).fetch(new Request(target.toString(), request));
  }
}

async function primaryFetch(request, env) {
  const container = env.KOBE_API.getByName(PRIMARY_INSTANCE);
  const target = new URL(request.url);
  target.protocol = 'http:';
  const response = await container.fetch(new Request(target.toString(), request));
  return withProductionMarker(response, 'cloudflare-container');
}

function canReplayToLegacy(request) {
  return ['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase());
}

async function maybeFallbackRead(request, env, reason) {
  if (!canReplayToLegacy(request)) {
    console.warn('Not replaying mutating request to legacy origin', {
      method: request.method,
      reason,
    });
    return null;
  }

  try {
    const response = await fetchLegacy(request, env);
    if (!response) return null;

    // A fallback that is itself failing is worse than no fallback. The legacy
    // origin is a Cloudflare Tunnel, and when KobeOS is not running behind it
    // the tunnel answers 502 — so replaying a cold-start 503 to it turned a
    // slow-but-recoverable request into a hard error, and made a healthy
    // cutover look broken. Discard it and let the caller answer 503 with
    // Retry-After, which is both true and retryable.
    if (response.status >= 500) {
      console.warn('Legacy origin fallback was itself failing; ignoring it', {
        reason,
        legacyStatus: response.status,
      });
      return null;
    }
    return response;
  } catch (fallbackError) {
    console.error('Legacy API fallback failed', fallbackError);
    return null;
  }
}

export default {
  async fetch(request, env) {
    try {
      const response = await primaryFetch(request, env);

      if (response.status >= 500) {
        const fallback = await maybeFallbackRead(request, env, `primary-status-${response.status}`);
        if (fallback) return fallback;
      }

      return response;
    } catch (error) {
      console.error('Cloudflare primary API request failed', error);
      const fallback = await maybeFallbackRead(request, env, 'primary-exception');
      if (fallback) return fallback;

      return Response.json(
        { ok: false, error: 'KobeOS primary API is temporarily unavailable' },
        {
          status: 503,
          headers: {
            'Retry-After': '10',
            'X-Kobe-Production-Path': 'cloudflare-container-error',
          },
        },
      );
    }
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      primaryFetch(new Request('https://api.kobeapptz.com/api/health'), env).catch((error) => {
        console.error('KobeOS primary API keep-warm health check failed', error);
      }),
    );
  },
};
