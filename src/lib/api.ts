/**
 * api.ts — HTTP client with offline-first fallback
 *
 * When the backend is unreachable, reads fall back to the local SQLite cache
 * and writes are queued locally so the UI stays responsive offline.
 * All 70 apps get this for free — no per-app changes needed.
 *
 * Token storage uses window.kobeOS.db KV store when in Electron,
 * falling back to localStorage in browser dev mode.
 */

// ── Token storage ─────────────────────────────────────────────────────────────

const TOKEN_KEY   = 'kobe_auth_token';
const REFRESH_KEY = 'kobe_refresh_token';

// Legacy keys an older login flow + several file-upload sites used to
// read directly. The five dead lib/kobeos-*.tsx modules that wrote to
// these were deleted in this branch; the fallback stays so any session
// stored before the deploy still resolves on first load — once the
// canonical TOKEN_KEY is populated the legacy keys are unused.
const LEGACY_TOKEN_KEYS = ['kobe_access_token', 'kobeos_access_token', 'access_token'] as const;
const LEGACY_REFRESH_KEYS = ['kobe_refresh_token', 'kobeos_refresh_token'] as const;

// The Electron KV store is asynchronous, while most callers need a
// synchronous token read when constructing request headers. Keep a small
// in-memory cache that is hydrated before the React tree mounts. This also
// keeps sessions working when browser localStorage is disabled or cleared.
let cachedToken: string | null | undefined;
let cachedRefreshToken: string | null | undefined;
let tokenHydration: Promise<void> | null = null;

function db() {
  return (window as any).kobeOS?.db ?? null;
}

function readStorage(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch { /* private mode or storage disabled */ }
}

/**
 * Hydrate the synchronous request cache from the Electron KV store. The
 * browser path resolves immediately. Calling this once before mounting the
 * app prevents a valid desktop session from being mistaken for a logged-out
 * session after a restart.
 */
export async function hydrateTokens(): Promise<void> {
  if (tokenHydration) return tokenHydration;
  tokenHydration = (async () => {
    const localToken = readStorage(TOKEN_KEY) ?? migrateLegacyToken();
    const localRefresh = readStorage(REFRESH_KEY) ?? migrateLegacyRefreshToken();
    let storedToken: string | null = null;
    let storedRefresh: string | null = null;
    const localDb = db();
    if (localDb?.kvGet) {
      [storedToken, storedRefresh] = await Promise.all([
        Promise.resolve(localDb.kvGet(TOKEN_KEY)).catch(() => null),
        Promise.resolve(localDb.kvGet(REFRESH_KEY)).catch(() => null),
      ]);
    }

    const token = localToken ?? storedToken;
    const refresh = localRefresh ?? storedRefresh;
    cachedToken = token;
    cachedRefreshToken = refresh;

    // Backfill localStorage so code outside this module and future launches
    // see the same session, while retaining the DB copy for Electron.
    if (!localToken && token) writeStorage(TOKEN_KEY, token);
    if (!localRefresh && refresh) writeStorage(REFRESH_KEY, refresh);
  })().catch(() => {
    // Never block app startup because local persistence is unavailable.
    cachedToken = readStorage(TOKEN_KEY) ?? migrateLegacyToken();
    cachedRefreshToken = readStorage(REFRESH_KEY) ?? migrateLegacyRefreshToken();
  });
  return tokenHydration;
}

export function getToken(): string | null {
  if (cachedToken !== undefined) return cachedToken;
  try {
    const primary = localStorage.getItem(TOKEN_KEY);
    if (primary) {
      cachedToken = primary;
      return primary;
    }
    // Fall back to legacy keys AND migrate forward so the shim
    // self-retires on the next read.
    const migrated = migrateLegacyToken();
    cachedToken = migrated;
    return migrated;
  } catch { return null; }
}

export function setToken(token: string | null) {
  cachedToken = token;
  try {
    if (token) {
      localStorage.setItem(TOKEN_KEY, token);
      void db()?.kvSet(TOKEN_KEY, token).catch(() => {});
    } else {
      localStorage.removeItem(TOKEN_KEY);
      void db()?.kvDel(TOKEN_KEY).catch(() => {});
    }
  } catch { /* ignore */ }
}

export function getRefreshToken(): string | null {
  if (cachedRefreshToken !== undefined) return cachedRefreshToken;
  try {
    const primary = localStorage.getItem(REFRESH_KEY);
    if (primary) {
      cachedRefreshToken = primary;
      return primary;
    }
    for (const k of LEGACY_REFRESH_KEYS) {
      const v = localStorage.getItem(k);
      if (v) {
        cachedRefreshToken = v;
        return v;
      }
    }
    cachedRefreshToken = null;
    return null;
  } catch { return null; }
}

export function setRefreshToken(token: string | null) {
  cachedRefreshToken = token;
  try {
    if (token) {
      localStorage.setItem(REFRESH_KEY, token);
      void db()?.kvSet(REFRESH_KEY, token).catch(() => {});
    } else {
      localStorage.removeItem(REFRESH_KEY);
      void db()?.kvDel(REFRESH_KEY).catch(() => {});
    }
  } catch { /* ignore */ }
}

export function clearTokens() {
  setToken(null);
  setRefreshToken(null);
  // Also scrub every legacy key so logout is real for users whose
  // session was stored under an older key. Previously `getToken()`
  // would happily fall back to a stale `access_token` even after
  // logout, giving the app the appearance of being still signed in.
  try {
    for (const k of LEGACY_TOKEN_KEYS)   localStorage.removeItem(k);
    for (const k of LEGACY_REFRESH_KEYS) localStorage.removeItem(k);
  } catch { /* ignore */ }
}

/**
 * One-shot migration: if a legacy key holds the current session and
 * the canonical TOKEN_KEY is empty, copy it forward and delete the
 * legacy entry. Called from getToken() on the miss path so the
 * fallback self-retires after one read.
 */
function migrateLegacyToken(): string | null {
  try {
    for (const k of LEGACY_TOKEN_KEYS) {
      const v = localStorage.getItem(k);
      if (v) {
        localStorage.setItem(TOKEN_KEY, v);
        localStorage.removeItem(k);
        return v;
      }
    }
  } catch { /* ignore */ }
  return null;
}

function migrateLegacyRefreshToken(): string | null {
  try {
    for (const k of LEGACY_REFRESH_KEYS) {
      if (k === REFRESH_KEY) continue;
      const v = localStorage.getItem(k);
      if (v) {
        localStorage.setItem(REFRESH_KEY, v);
        localStorage.removeItem(k);
        return v;
      }
    }
  } catch { /* ignore */ }
  return null;
}

// ── API base URL ──────────────────────────────────────────────────────────────

export function isElectronRenderer(): boolean {
  if (typeof window === 'undefined') return false;
  // Hosted OAuth callbacks run in an Electron child window, but must use
  // the hosted API. The user agent and preload can both be shared with it.
  if (window.location.protocol === 'https:') return false;
  // The preload bridge is the preferred signal, but a packaged Electron
  // window can briefly render before the bridge has finished exposing
  // `kobeOS`.  `file:` and Electron's user agent are stable fallbacks; without
  // them the renderer can resolve `/api` relative to file:// and never reach
  // the local backend, which makes signup look disabled/broken.
  return Boolean(
    (window as any).kobeOS ||
    window.location.protocol === 'file:' ||
    window.navigator.userAgent.includes('Electron'),
  );
}

/**
 * API base URL. Resolution order:
 *   1. Electron desktop app → localhost:3000/api
 *   2. VITE_API_BASE env var (set at build time) — use this for web deployments
 *   3. Local dev → localhost:3000/api
 *   4. Production (Cloudflare Pages, etc.) → '' (relative /api/* is proxied)
 *
 * When hosted on Cloudflare Pages, /api/* is rewritten to the backend
 * via _redirects, so relative paths work without hardcoding a domain.
 */
export const API_BASE =
  (isElectronRenderer()
    ? 'http://127.0.0.1:3000/api'
    : (import.meta.env.VITE_API_BASE as string | undefined) ??
      (import.meta.env.DEV ? 'http://localhost:3000/api' : '/api'));

/**
 * Account OAuth must use the central HTTPS service in the desktop build.
 * Meta and TikTok only redirect to pre-registered public HTTPS callbacks, so
 * sending an installed client through its private localhost API can never
 * complete the provider flow reliably.
 */
export const ACCOUNT_API_BASE =
  ((import.meta.env.VITE_ACCOUNT_API_BASE as string | undefined) ??
    (isElectronRenderer() ? 'https://api.kobeapptz.com/api' : API_BASE))
    .replace(/\/+$/, '');

// Runtime override: when the internet base is unreachable, LAN failover points
// the app at the server's WiFi address instead (see src/lib/lan.ts). apiBase()
// is the effective base every request uses; API_BASE stays the default.
let _runtimeBase: string | null = null;
export function apiBase(): string {
  return _runtimeBase ?? API_BASE;
}

/**
 * Resolve a stored media/asset path into a URL a browser can actually load.
 * Server-stored media is saved as a root-relative `/api/...` path; when the
 * frontend is served from a different origin (Cloudflare Pages) a raw relative
 * src resolves against the page host and 404s, so it must be rebased onto the
 * API origin. Absolute/data/blob URLs are returned untouched.
 */
export function assetUrl(value?: string | null): string {
  if (!value) return '';
  if (/^(https?:|data:|blob:)/i.test(value)) return value;
  const base = apiBase();
  return `${base}${value.startsWith('/api') ? value.slice(4) : value}`;
}
export function accountApiBase(): string {
  return ACCOUNT_API_BASE;
}
export function setRuntimeApiBase(base: string | null): void {
  _runtimeBase = base;
}

// ── Backend reachability ──────────────────────────────────────────────────────

let _backendReachable = true;
let _lastCheck = 0;
const CHECK_TTL = 10_000;

export function markBackendReachable() {
  _backendReachable = true;
  _lastCheck = Date.now();
}

export function isOnline(): boolean {
  return _backendReachable;
}

// ── Path → SQLite table mapping ───────────────────────────────────────────────

const PATH_TABLE_MAP: Record<string, string> = {
  '/store-settings': 'store_settings',
  '/notes': 'notes',
  '/contacts': 'contacts',
  '/todo': 'todo_items',
  '/todo-lists': 'todo_lists',
  '/pos/products': 'pos_products',
  '/pos/orders': 'pos_orders',
  '/pos': 'pos_orders',
  '/cargo/shipments': 'cargo_shipments',
  '/cargo': 'cargo_shipments',
  '/hotel-security/room-links': 'hotel_room_signal_links',
  '/hotel-security/room-reviews': 'hotel_room_reviews',
  '/hotel/rooms': 'hotel_rooms',
  '/hotel/bookings': 'hotel_bookings',
  '/hotel': 'hotel_bookings',
  '/security/clients': 'security_clients',
  '/security/sites': 'client_sites',
  '/security/members': 'team_members',
  '/security/routes': 'service_routes',
  '/security/checks': 'service_checks',
  '/security/signals': 'site_signals',
  '/security/work-items': 'work_items',
  '/studio/media/projects': 'studio_media_projects',
  '/studio/media/jobs': 'studio_media_jobs',
  '/calendar/events': 'calendar_events',
  '/erp/summary-entries': 'erp_summary_entries',
  '/calendar': 'calendar_events',
};

function pathToTable(path: string): string | null {
  const sorted = Object.keys(PATH_TABLE_MAP).sort((a, b) => b.length - a.length);
  for (const prefix of sorted) {
    if (path.startsWith(prefix)) return PATH_TABLE_MAP[prefix];
  }
  return null;
}

function pathId(path: string): string | null {
  const m = path.match(/\/(\d+|[0-9a-f-]{36})$/i);
  return m ? m[1] : null;
}

// ── Offline read from SQLite cache ────────────────────────────────────────────

async function offlineRead<T>(path: string): Promise<T | null> {
  const localDb = db();
  if (!localDb) return null;
  const table = pathToTable(path);
  if (!table) return null;
  const id = pathId(path);
  try {
    if (id) {
      const rows = await localDb.query(table, { id }) as T[];
      return rows[0] ?? null;
    }
    const rows = await localDb.query(table) as Array<Record<string, unknown>>;
    return rows.filter(r => !r.deleted) as unknown as T;
  } catch {
    return null;
  }
}

// ── Offline write: apply locally + enqueue for sync ──────────────────────────

async function offlineWrite(
  path: string,
  method: string,
  body: unknown,
  authHeader: string | null,
): Promise<void> {
  const localDb = db();
  if (!localDb) return;
  const table = pathToTable(path);

  if (table && body && typeof body === 'object') {
    const record = { ...(body as Record<string, unknown>) };
    if (!record.id) record.id = `local_${Date.now()}`;
    record.updated_at = Math.floor(Date.now() / 1000);
    record.synced = 0;

    if (method === 'DELETE') {
      const id = pathId(path);
      if (id) await localDb.delete(table, id).catch(() => {});
    } else {
      await localDb.insert(table, record).catch(() => {});
    }
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (authHeader) headers['Authorization'] = authHeader;
  await localDb.enqueue({ method, path, body, headers }).catch(() => {});
}

// ── Cache a successful GET response into SQLite ───────────────────────────────

function cacheResponse(path: string, data: unknown): void {
  const localDb = db();
  if (!localDb) return;
  const table = pathToTable(path);
  if (!table) return;
  try {
    const rows = Array.isArray(data) ? data : [data];
    for (const row of rows) {
      if (row && typeof row === 'object' && (row as any).id) {
        localDb.insert(table, { ...(row as object), synced: 1 }).catch(() => {});
      }
    }
  } catch { /* ignore */ }
}

// ── Error classes ─────────────────────────────────────────────────────────────

export class ApiError extends Error {
  status: number;
  body?: unknown;
  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export class OfflineError extends Error {
  constructor() {
    super('Offline — changes saved locally and will sync when connected');
  }
}

/**
 * Thrown when a write call fell through to the local offline queue
 * because the backend was unreachable. The write IS saved locally (and
 * will sync later) but the caller should know about it so the UI can
 * decide whether to optimistically render or surface a "backend offline,
 * queued for sync" notice.
 */
export class OfflineWriteQueuedError extends Error {
  readonly queued = true;
  constructor(public readonly path: string, hint?: string) {
    super(
      `Backend unreachable — ${path} write queued locally and will sync when reconnected` +
        (hint ? ` (${hint})` : ''),
    );
  }
}

/**
 * Heuristic reason for a fetch that threw before a status code came
 * back. Distinguishes the three flavours operators actually see:
 *  - "cors":    preflight was rejected (backend responded but the
 *               browser blocked the response)
 *  - "network": DNS / TLS / TCP failure — server never answered
 *  - "abort":   caller cancelled via AbortController
 */
function classifyFetchFailure(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const name = (err as { name?: string }).name;
  const msg  = String((err as { message?: string }).message || '').toLowerCase();
  if (name === 'AbortError') return 'request cancelled';
  if (msg.includes('cors') || msg.includes('preflight') || msg.includes('cross-origin')) {
    return 'CORS preflight rejected — check CORS_ORIGIN / TENANT_BASE_DOMAIN on the API';
  }
  if (msg.includes('failed to fetch') || msg.includes('network')) {
    return 'DNS/TLS/network — check the API host resolves and its cert is valid';
  }
  return undefined;
}

// ── Token refresh ─────────────────────────────────────────────────────────────

let refreshInFlight: Promise<boolean> | null = null;

async function refreshAccessToken(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  const rt = getRefreshToken();
  if (!rt) return false;
  refreshInFlight = (async () => {
    // Network and temporary server failures intentionally propagate to the
    // caller. Converting them to `false` would expose the original 401 and
    // cause startup code to erase an otherwise valid saved session.
    try {
      const res = await fetch(`${apiBase()}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: rt }),
      });
      // Another tab may have rotated the refresh token while this request was
      // in flight. Do not erase that newer session when the old token fails.
      if (!res.ok) {
        // Only a definitive authentication rejection should end the local
        // session. Temporary gateway/rate-limit/server failures must leave the
        // refresh token in place so the user remains signed in and can retry.
        if (res.status === 400 || res.status === 401 || res.status === 403) {
          if (getRefreshToken() === rt) clearTokens();
          return false;
        }
        throw new ApiError(res.status, res.statusText || `HTTP ${res.status}`);
      }
      const body = (await res.json()) as { accessToken: string; refreshToken: string };
      if (!body.accessToken || !body.refreshToken) {
        // A malformed success response is a server problem, not proof that the
        // stored credentials are invalid.
        throw new ApiError(502, 'Token refresh returned an invalid response');
      }
      setToken(body.accessToken);
      setRefreshToken(body.refreshToken);
      return true;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

// ── Raw fetch ─────────────────────────────────────────────────────────────────

type RequestExtras = {
  auth?: boolean;
  _retry?: boolean;
  offlineFallback?: boolean;
};

async function rawFetch(path: string, init: RequestInit, attachAuth: boolean): Promise<Response> {
  const headers = new Headers(init.headers);
  const isFormData = typeof FormData !== 'undefined' && init.body instanceof FormData;
  if (!isFormData && !headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (attachAuth) {
    const token = getToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
  }
  // Forward the active shop id on every request so shop-scoped endpoints
  // (expenses, EOD, POS orders) know which branch to charge. Backend
  // ignores the header on endpoints that aren't shop-scoped.
  try {
    const shopId = window.localStorage.getItem('kobeos:active-shop-id');
    if (shopId && !headers.has('X-Active-Shop-Id')) headers.set('X-Active-Shop-Id', shopId);
  } catch {
    /* storage disabled */
  }
  return fetch(`${apiBase()}${path}`, { ...init, headers });
}

// ── Main api() ────────────────────────────────────────────────────────────────

export async function api<T = unknown>(
  path: string,
  init: RequestInit & RequestExtras = {},
): Promise<T> {
  const { auth = true, _retry, offlineFallback = true, ...rest } = init;
  const method = (rest.method ?? 'GET').toUpperCase();
  const isRead = method === 'GET' || method === 'HEAD';

  if (offlineFallback && isRead && !_backendReachable) {
    const cached = await offlineRead<T>(path);
    if (cached !== null) return cached;
  }

  try {
    let res = await rawFetch(path, rest, auth);

    if (res.status === 401 && auth && !_retry && getRefreshToken()) {
      const refreshed = await refreshAccessToken();
      if (refreshed) res = await rawFetch(path, rest, true);
    }

    if (res.ok) {
      _backendReachable = true;
      _lastCheck = Date.now();
      const text = await res.text();
      const body = text ? safeJson(text) : undefined;
      if (offlineFallback && isRead) cacheResponse(path, body);
      return body as T;
    }

    if (offlineFallback && isRead && res.status >= 500) {
      _backendReachable = false;
      _lastCheck = Date.now();
      const cached = await offlineRead<T>(path);
      if (cached !== null) return cached;
    }

    const text = await res.text();
    const body = text ? safeJson(text) : undefined;
    // Prefer NestJS-style `message` (detail like "Discount exceeds approval
    // threshold; manager approval required") over `error` (which is the
    // bare status name, e.g. "Forbidden") so the user sees something
    // actionable instead of a generic "HTTP 403".
    const bag = (body && typeof body === 'object' ? (body as Record<string, unknown>) : undefined);
    const msgField = bag?.message;
    const errField = bag?.error;
    const msg =
      (typeof msgField === 'string' && msgField) ||
      (Array.isArray(msgField) && msgField.length && typeof msgField[0] === 'string' && msgField.join(', ')) ||
      (typeof errField === 'string' && errField) ||
      res.statusText ||
      `HTTP ${res.status}`;
    throw new ApiError(res.status, msg, body);

  } catch (err) {
    if (err instanceof ApiError) throw err;

    _backendReachable = false;
    _lastCheck = Date.now();

    if (!offlineFallback) throw err;

    if (isRead) {
      const cached = await offlineRead<T>(path);
      if (cached !== null) return cached;
      if (!pathId(path)) return [] as unknown as T;
      throw new OfflineError();
    }

    const bodyStr = typeof rest.body === 'string' ? rest.body : JSON.stringify(rest.body ?? {});
    const token = auth ? getToken() : null;
    await offlineWrite(path, method, safeJson(bodyStr) ?? {}, token ? `Bearer ${token}` : null);
    // The legacy `{ _offline: true, _queued: true }` return looked like a
    // success to callers and crashed any code that tried to read fields
    // off the response. Throw a recognisable error instead so handlers
    // can decide what to do — show a toast, surface inline, etc. The
    // local queue still has the write; nothing is lost.
    throw new OfflineWriteQueuedError(path, classifyFetchFailure(err));
  }
}


export async function apiSse(
  path: string,
  init: RequestInit & Pick<RequestExtras, 'auth'>,
  onEvent: (event: string, data: unknown) => void,
): Promise<void> {
  const { auth = true, ...rest } = init;
  let res = await rawFetch(path, rest, auth);
  if (res.status === 401 && auth && getRefreshToken()) {
    const refreshed = await refreshAccessToken();
    if (refreshed) res = await rawFetch(path, rest, true);
  }
  if (!res.ok) {
    const text = await res.text();
    const body = text ? safeJson(text) : undefined;
    const bag = body && typeof body === 'object' ? body as Record<string, unknown> : undefined;
    const message = typeof bag?.message === 'string'
      ? bag.message
      : res.statusText || `HTTP ${res.status}`;
    throw new ApiError(res.status, message, body);
  }
  if (!res.body) throw new Error('Streaming response had no body.');

  _backendReachable = true;
  _lastCheck = Date.now();
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const dispatch = (block: string) => {
    let event = 'message';
    const data: string[] = [];
    for (const rawLine of block.split(/\r?\n/)) {
      if (rawLine.startsWith('event:')) event = rawLine.slice(6).trim();
      else if (rawLine.startsWith('data:')) data.push(rawLine.slice(5).trimStart());
    }
    if (!data.length) return;
    const joined = data.join('\n');
    onEvent(event, safeJson(joined));
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    buffer = buffer.replace(/\r\n/g, '\n');
    let boundary = buffer.indexOf('\n\n');
    while (boundary >= 0) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      if (block.trim()) dispatch(block);
      boundary = buffer.indexOf('\n\n');
    }
  }
  if (buffer.trim()) dispatch(buffer);
}


// ── File upload ───────────────────────────────────────────────────────────────

export async function uploadFile<T = unknown>(
  path: string,
  file: File | Blob,
  opts: { fieldName?: string; filename?: string; extraFields?: Record<string, string> } = {},
): Promise<T> {
  const form = new FormData();
  const filename = opts.filename ?? (file instanceof File ? file.name : 'upload.bin');
  form.append(opts.fieldName ?? 'file', file, filename);
  if (opts.extraFields) {
    for (const [k, v] of Object.entries(opts.extraFields)) form.append(k, v);
  }
  // Force-disable offline fallback for file uploads: FormData can't be
  // serialised to the local queue (JSON.stringify(formData) → "{}"),
  // so silently queuing would lose the file. Surface the real error to
  // the caller — they can show a clear "backend offline" message
  // instead of pretending the upload worked.
  return api<T>(path, { method: 'POST', body: form, offlineFallback: false });
}

// ── Authenticated binary → object URL ────────────────────────────────────────

export async function fetchObjectUrl(path: string): Promise<string> {
  const res = await rawFetch(path, { method: 'GET' }, true);
  if (res.status === 401 && getRefreshToken()) {
    const refreshed = await refreshAccessToken();
    if (refreshed) return fetchObjectUrl(path);
  }
  if (!res.ok) throw new ApiError(res.status, res.statusText);
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

// ── Cloud API (desktop → Kobe Cloud) ──────────────────────────────────────────
// Social connections (TikTok/Instagram OAuth + tokens) are cloud-owned: the
// HTTPS OAuth callback and server-side token exchange live on Kobe Cloud. The
// desktop build's embedded backend (127.0.0.1) can't be an HTTPS redirect
// target, so on desktop these features talk to the cloud using the cloud session
// token minted at desktop sign-in. On web, accountApiBase()===API_BASE.

const CLOUD_ACCESS_KEY = 'kobe_cloud_access_token';
/** True when a Kobe Cloud session token is available (desktop online sign-in). */
export function hasCloudSession(): boolean {
  try { return !!localStorage.getItem(CLOUD_ACCESS_KEY); } catch { return false; }
}
function cloudAuthToken(): string | null {
  try { return localStorage.getItem(CLOUD_ACCESS_KEY); } catch { return null; }
}

/** Like api(), but targets Kobe Cloud with the cloud session token, no offline
 * fallback (cloud features are inherently online). */
export async function cloudApi<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const isFormData = typeof FormData !== 'undefined' && init.body instanceof FormData;
  if (!isFormData && !headers.has('Content-Type') && init.body) headers.set('Content-Type', 'application/json');
  const token = cloudAuthToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(`${accountApiBase()}${path}`, { ...init, headers });
  const text = await res.text();
  const body = text ? safeJson(text) : undefined;
  if (!res.ok) {
    const bag = body && typeof body === 'object' ? (body as Record<string, unknown>) : undefined;
    const msgField = bag?.message; const errField = bag?.error;
    const msg =
      (typeof msgField === 'string' && msgField) ||
      (Array.isArray(msgField) && msgField.length && typeof msgField[0] === 'string' && msgField.join(', ')) ||
      (typeof errField === 'string' && errField) ||
      res.statusText || `HTTP ${res.status}`;
    throw new ApiError(res.status, msg as string, body);
  }
  return body as T;
}

export async function cloudUploadFile<T = unknown>(
  path: string, file: File | Blob,
  opts: { fieldName?: string; filename?: string; extraFields?: Record<string, string> } = {},
): Promise<T> {
  const form = new FormData();
  const filename = opts.filename ?? (file instanceof File ? file.name : 'upload.bin');
  form.append(opts.fieldName ?? 'file', file, filename);
  if (opts.extraFields) for (const [k, v] of Object.entries(opts.extraFields)) form.append(k, v);
  return cloudApi<T>(path, { method: 'POST', body: form });
}

export async function cloudFetchObjectUrl(path: string): Promise<string> {
  const headers = new Headers();
  const token = cloudAuthToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(`${accountApiBase()}${path}`, { headers });
  if (!res.ok) throw new ApiError(res.status, res.statusText);
  return URL.createObjectURL(await res.blob());
}

// ── Util ──────────────────────────────────────────────────────────────────────

function safeJson(s: string): unknown {
  try { return JSON.parse(s); } catch { return s; }
}

/**
 * Convert the list shapes used by current, paginated, and legacy KobeOS APIs
 * into a plain array. Keeping this at the HTTP boundary prevents a malformed
 * or wrapped response from crashing an entire module with `.map`/`.filter`
 * errors.
 */
export function apiArray<T>(
  value: unknown,
  preferredKeys: readonly string[] = [],
): T[] {
  if (Array.isArray(value)) return value as T[];
  if (!value || typeof value !== 'object') return [];

  const record = value as Record<string, unknown>;
  const keys = [
    ...preferredKeys,
    'items',
    'data',
    'rows',
    'results',
    'records',
    'models',
    'projects',
    'apps',
    'entitlements',
  ];

  for (const key of [...new Set(keys)]) {
    const candidate = record[key];
    if (Array.isArray(candidate)) return candidate as T[];
    if (candidate && typeof candidate === 'object') {
      const nested = candidate as Record<string, unknown>;
      for (const nestedKey of ['items', 'rows', 'results', 'records', ...preferredKeys]) {
        if (Array.isArray(nested[nestedKey])) return nested[nestedKey] as T[];
      }
    }
  }
  return [];
}

/** Unwrap common `{ data: value }` / `{ result: value }` response envelopes. */
export function apiObject<T>(value: unknown): T | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  for (const key of ['data', 'result']) {
    const candidate = record[key];
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      return candidate as T;
    }
  }
  return value as T;
}

/** Public vehicle and property listings live on the same server as Jumla. */
export function usesCloudListings(): boolean {
  return isElectronRenderer();
}

const CLOUD_REFRESH_KEY = 'kobe_cloud_refresh_token';
let listingRefresh: Promise<boolean> | null = null;

function refreshListingSession(): Promise<boolean> {
  if (listingRefresh) return listingRefresh;
  const refreshToken = localStorage.getItem(CLOUD_REFRESH_KEY);
  if (!refreshToken) return Promise.resolve(false);
  listingRefresh = cloudApi<{ accessToken?: string; refreshToken?: string }>('/auth/refresh', {
    method: 'POST', body: JSON.stringify({ refreshToken }),
  }).then(session => {
    if (!session.accessToken || !session.refreshToken || localStorage.getItem(CLOUD_REFRESH_KEY) !== refreshToken) return false;
    localStorage.setItem(CLOUD_ACCESS_KEY, session.accessToken);
    localStorage.setItem(CLOUD_REFRESH_KEY, session.refreshToken);
    return true;
  }).catch(error => {
    if (error instanceof ApiError && [400, 401, 403].includes(error.status)) return false;
    throw error;
  }).finally(() => { listingRefresh = null; });
  return listingRefresh;
}

export async function listingApi<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  if (!usesCloudListings()) return api<T>(path, { ...init, offlineFallback: false });
  const signIn = () => new Error('Sign in to Kobe Cloud to manage online listings.');
  if (!hasCloudSession() && !await refreshListingSession()) throw signIn();
  try {
    return await cloudApi<T>(path, init);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    if (!await refreshListingSession()) throw signIn();
    return cloudApi<T>(path, init);
  }
}

export function listingAssetUrl(value?: string | null): string {
  if (!usesCloudListings()) return assetUrl(value);
  if (!value) return '';
  if (/^(https?:|data:|blob:)/i.test(value)) return value;
  return `${accountApiBase()}${value.startsWith('/api') ? value.slice(4) : value}`;
}
