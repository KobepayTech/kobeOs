const { app, BrowserWindow, ipcMain, net, dialog, shell } = require('electron');
// The renderer, embedded database and local API share one runtime per profile.
if (!app.requestSingleInstanceLock()) {
  app.exit(0);
  return;
}
const path = require('path');
const fs = require('fs');
const { editionEnvironment } = require('./ai-edition.cjs');
Object.assign(process.env, editionEnvironment(require('../package.json').kobeEdition));
const { exec, execFile, spawn } = require('child_process');
const { setupAutoUpdater } = require('./update-manager.cjs');
const localdb = require('./localdb');
const syncEngine = require('./sync-engine');
const osUpdateService = require('./os-update-service');
const lanServer = require('./lan-server');
const kobeRuntime = require('./runtime/index');
const { enforceIntegrity } = require('./core-integrity');
const SpeechService = require('../ai/speech/speech-service');
const { registerSpeechIpc } = require('../ai/speech/speech-ipc');
const PostgresManager = require('./pg-bootstrap.cjs');
const { waitForBackend, loadRendererWithRecovery } = require('./startup-recovery.cjs');

let mainWindow;
let splashWindow = null;
let backendProcess = null;
let embeddedPg = null;

app.on('second-instance', () => {
  const window = mainWindow && !mainWindow.isDestroyed() ? mainWindow : splashWindow;
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
});

// ── Splash window ─────────────────────────────────────────────────────────────

function createSplashWindow() {
  splashWindow = new BrowserWindow({
    width: 1920, height: 1080, fullscreen: true,
    frame: false, transparent: false,
    autoHideMenuBar: true,
    resizable: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'splash-preload.cjs'),
    },
  });
  splashWindow.loadFile(path.join(__dirname, 'splash.html'));
  splashWindow.on('closed', () => { splashWindow = null; });
}

function sendBootProgress(pct, msg) {
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.webContents.send('boot-progress', { pct, msg });
  }
}

function closeSplash() {
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.close();
    splashWindow = null;
  }
}

// ── Paths ─────────────────────────────────────────────────────────────────────

const IS_PACKAGED  = app.isPackaged;
const USER_DATA    = app.getPath('userData');

// ── Speech service (whisper.cpp STT + Web Speech TTS) ─────────────────────────
const speechService = new SpeechService({
  userDataPath:   USER_DATA,
  resourcesPath:  IS_PACKAGED ? process.resourcesPath : path.join(__dirname, '../resources'),
  whisperModel:   'whisper:base',
});
registerSpeechIpc(speechService);
const PG_DATA_DIR  = path.join(USER_DATA, 'pgdata');
const SERVER_BUNDLE = IS_PACKAGED
  ? path.join(process.resourcesPath, 'server-bundle', 'index.js')
  : path.join(__dirname, 'server-bundle', 'index.js');

// ── System mode detection ─────────────────────────────────────────────────────
// Desktop app always uses embedded postgres — no system postgres dependency.
// 'live-usb' = embedded postgres on ephemeral storage (ISO boot)
// 'desktop'  = embedded postgres on persistent userData directory
// 'installed' = legacy: system postgres (Linux kiosk installs only)

function isLiveUsb() {
  try {
    const mounts = fs.readFileSync('/proc/mounts', 'utf8');
    if (
      mounts.includes('/dev/sr0') ||
      mounts.includes('/dev/cdrom') ||
      mounts.includes('squashfs') ||
      mounts.includes('overlay') ||
      mounts.includes('aufs')
    ) return true;
  } catch { /* not Linux */ }
  return false;
}

function getSystemMode() {
  // The runtime uses this internal value to choose embedded vs system
  // PostgreSQL. Packaged KobeOS uses embedded PostgreSQL even when installed.
  return isLiveUsb() ? 'live-usb' : 'desktop';
}

function getUiSystemMode() {
  // Keep the renderer contract limited to the modes it can display. The
  // internal "desktop" mode is equivalent to an installed system in the UI.
  return isLiveUsb() ? 'live-usb' : 'installed';
}

// ── Embedded PostgreSQL (live-usb mode) ───────────────────────────────────────

async function startEmbeddedPostgres() {
  const pgManager = new PostgresManager({
    dataDir:       PG_DATA_DIR,
    resourcesPath: IS_PACKAGED ? process.resourcesPath : path.join(__dirname, '..'),
    isPackaged:    IS_PACKAGED,
    port:          5433,
    user:          'kobeos',
    password:      'kobeos_live',
    database:      'kobeos',
  });

  // Throws immediately with a clear message if the binary is missing
  pgManager.validate();

  await pgManager.initialise();
  await pgManager.start();
  embeddedPg = pgManager;
  await pgManager.createDatabase();

  console.log('[KobeOS] Embedded PostgreSQL started on :5433');
  return pgManager.connectionConfig();
}

// ── System PostgreSQL (installed mode) ────────────────────────────────────────

function getOrCreateDbPassword() {
  const pwFile = path.join(USER_DATA, '.db_password');
  if (fs.existsSync(pwFile)) return fs.readFileSync(pwFile, 'utf8').trim();
  const pw = require('crypto').randomBytes(24).toString('hex');
  fs.mkdirSync(USER_DATA, { recursive: true });
  fs.writeFileSync(pwFile, pw, { mode: 0o600 });
  return pw;
}

async function ensureSystemPostgres() {
  const dbPassword = getOrCreateDbPassword();
  return new Promise((resolve) => {
    // Use execFile to avoid shell injection; pass SQL via stdin through psql -c
    const checkUser = `sudo -u postgres psql -tc "SELECT 1 FROM pg_roles WHERE rolname='kobeos'" | grep -q 1`;
    const createUser = `sudo -u postgres psql -c "CREATE USER kobeos WITH PASSWORD '${dbPassword.replace(/'/g, "''")}' CREATEDB"`;
    const checkDb = `sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname='kobeos'" | grep -q 1`;
    const createDb = `sudo -u postgres createdb -O kobeos kobeos`;
    const setup = `${checkUser} || ${createUser} && ${checkDb} || ${createDb}`;
    exec(setup, (err) => {
      if (err) console.warn('[KobeOS] PG setup warning:', err.message);
      resolve({ host: '127.0.0.1', port: 5432, user: 'kobeos', password: dbPassword, database: 'kobeos' });
    });
  });
}

// ── JWT secret ────────────────────────────────────────────────────────────────

function getOrCreateJwtSecret() {
  const secretFile = path.join(USER_DATA, '.jwt_secret');
  if (fs.existsSync(secretFile)) return fs.readFileSync(secretFile, 'utf8').trim();
  const secret = require('crypto').randomBytes(36).toString('hex');
  fs.mkdirSync(USER_DATA, { recursive: true });
  fs.writeFileSync(secretFile, secret, { mode: 0o600 });
  return secret;
}

// ── NestJS backend ────────────────────────────────────────────────────────────

let backendRestartTimer = null;
let backendRestartAttempts = 0;
let backendStopping = false;

function startBackend(dbConfig) {
  if (backendProcess) return;
  backendStopping = false;
  if (!fs.existsSync(SERVER_BUNDLE)) {
    console.warn('[KobeOS] Server bundle not found:', SERVER_BUNDLE);
    return;
  }
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    PORT: '3000',
    DB_HOST: dbConfig.host,
    DB_PORT: String(dbConfig.port),
    DB_USERNAME: dbConfig.user,
    DB_PASSWORD: dbConfig.password,
    DB_DATABASE: dbConfig.database,
    // DB_SYNCHRONIZE is intentionally NOT set: in production the database
    // module ignores it (synchronize stays false) and main.ts throws if it
    // sees both NODE_ENV=production and DB_SYNCHRONIZE=true. Schema is
    // applied via migrations on boot (migrationsRun=true when !isDev).
    KOBEOS_DESKTOP: 'true',   // signals embedded desktop mode to bypass prod guards
    // Per-shop model: each PC runs its OWN local DB + serves its OWN PWA over
    // its OWN Cloudflare Tunnel on {slug}.kobeapptz.com. self-hosted publishing
    // creates a dedicated tunnel per shop (vs the shared wildcard tunnel), so
    // shops are isolated from each other. Override with KOBEOS_DEPLOYMENT.
    KOBEOS_DEPLOYMENT: process.env.KOBEOS_DEPLOYMENT || 'self-hosted',
    // Path to the bundled resources directory so PublishService can resolve
    // the cloudflared binary that's shipped alongside the installer rather
    // than depending on the user having it on PATH.
    KOBEOS_RESOURCES_PATH: IS_PACKAGED ? process.resourcesPath : path.join(__dirname, '..'),
    // Where the backend (plain Node, not asar-aware) can read the built SPA to
    // serve public storefronts (slug.kobeapptz.com). dist is asarUnpack'd, so
    // it lives under app.asar.unpacked/dist when packaged.
    KOBEOS_SPA_PATH: IS_PACKAGED
      ? path.join(process.resourcesPath, 'app.asar.unpacked', 'dist')
      : path.join(__dirname, '..', 'dist'),
    JWT_SECRET: getOrCreateJwtSecret(),
    CORS_ORIGIN: 'file://',
    // Account authentication is public even though the desktop business API
    // is local. OAuth providers must return to the stable tunnel URL, which
    // then hands the result back to the KobeOS web origin.
    APP_FRONTEND_URL: process.env.APP_FRONTEND_URL || 'https://kobeapptz.com/',
    META_REDIRECT_URI: process.env.META_REDIRECT_URI
      || 'https://api.kobeapptz.com/api/auth/oauth/meta/callback',
    TIKTOK_REDIRECT_URI: process.env.TIKTOK_REDIRECT_URI
      || 'https://api.kobeapptz.com/api/auth/oauth/tiktok/callback',
    // OAuth client credentials are supplied at runtime so secrets never ship
    // in the ASAR or the checked-in source tree. The Meta app ID is public and
    // may be provided by the environment when a different app is used.
    META_APP_ID: process.env.META_APP_ID || '1746089383246060',
    META_APP_SECRET: process.env.META_APP_SECRET || '',
    TIKTOK_CLIENT_KEY: process.env.TIKTOK_CLIENT_KEY || '',
    TIKTOK_CLIENT_SECRET: process.env.TIKTOK_CLIENT_SECRET || '',
    // Public Meta Login for Business configuration for the default KobeOS app.
    // Keep the app secret environment-only; config IDs are not credentials.
    META_LOGIN_CONFIG_ID: process.env.META_LOGIN_CONFIG_ID || '1589072156006100',
    META_GRAPH_VERSION: process.env.META_GRAPH_VERSION || 'v26.0',
    // Cloudflare Tunnel credentials for store publishing.
    // These are set at build time via environment variables on the build machine
    // (CI/CD or developer machine running electron:build).
    // They are injected here at runtime so they never appear in ASAR source files.
    CF_API_TOKEN:   process.env.CF_API_TOKEN   || '',
    CF_ACCOUNT_ID:  process.env.CF_ACCOUNT_ID  || 'd379a7d03f3714377f11cc7e22c96b5d',
    CF_ZONE_ID:     process.env.CF_ZONE_ID     || 'c5f9da50402b712eaa6dd0c83751198b',
    CF_DOMAIN:      process.env.CF_DOMAIN      || 'kobeapptz.com',
    // CORS: allow this shop's own storefront subdomains (*.kobeapptz.com) to
    // call the backend through the tunnel, or every browser fetch from the
    // published store fails preflight ("failed to fetch").
    TENANT_BASE_DOMAIN: process.env.TENANT_BASE_DOMAIN || process.env.CF_DOMAIN || 'kobeapptz.com',
    // Local AI: point the backend at the bundled Ollama and make the bundled
    // gguf model the default the "Ask Kobe" assistant talks to (falls back to
    // the AiService default if no model is bundled).
    OLLAMA_URL:    process.env.OLLAMA_URL    || 'http://127.0.0.1:11434',
    OLLAMA_MODEL:  process.env.OLLAMA_MODEL  || defaultBundledModel() || 'deepseek-r1:8b',
  };
  // Kill any stale process on port 3000 before starting
  try {
    const { execSync } = require('child_process');
    if (process.platform !== 'win32') {
      execSync("fuser -k 3000/tcp 2>/dev/null || true", { stdio: 'ignore' });
    }
  } catch { /* ignore */ }

  // Use ELECTRON_RUN_AS_NODE=1 so the Electron binary behaves as plain Node.js
  // without initialising the Electron app (no BrowserWindow, no app.ready, no bootServices).
  backendProcess = spawn(process.execPath, ['--experimental-global-webcrypto', SERVER_BUNDLE], {
    env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: false,
  });
  const child = backendProcess;
  const startedAt = Date.now();
  backendProcess.on('error', (error) => console.error('[backend] spawn failed:', error.message));
  backendProcess.stdout.on('data', (d) => console.log('[backend]', d.toString().trim()));
  backendProcess.stderr.on('data', (d) => console.error('[backend]', d.toString().trim()));
  backendProcess.on('close', (code, signal) => {
    console.log(`[KobeOS] Backend exited code=${code} signal=${signal}`);
    if (backendProcess !== child) return;
    backendProcess = null;
    if (backendStopping) return;
    if (Date.now() - startedAt > 60000) backendRestartAttempts = 0;
    const delay = Math.min(30000, 1000 * 2 ** Math.min(backendRestartAttempts++, 5));
    backendRestartTimer = setTimeout(() => {
      backendRestartTimer = null;
      if (!backendStopping) startBackend(dbConfig);
    }, delay);
  });
  console.log('[KobeOS] Backend started pid=' + backendProcess.pid);
}

function stopBackend() {
  backendStopping = true;
  if (backendRestartTimer) clearTimeout(backendRestartTimer);
  backendRestartTimer = null;
  if (backendProcess) { backendProcess.kill('SIGTERM'); backendProcess = null; }
}

// ── Cloudflared auto-start ───────────────────────────────────────────────────
// The user bootstraps the wildcard tunnel once via System Settings → Cloudflare
// Tunnel → "Bootstrap wildcard tunnel". That call returns a run token which the
// UI persists to a file under userData. On every subsequent boot, we read the
// token and spawn cloudflared automatically so the hosted storefronts stay live
// without manual `cloudflared tunnel run` invocations.

let cloudflaredProcess = null;
let cloudflaredRestartTimer = null;
let cloudflaredRestartAttempts = 0;
let cloudflaredStopping = false;

function tokenPath() {
  return path.join(app.getPath('userData'), 'cloudflared-token.txt');
}

function readPersistedToken() {
  try {
    if (!fs.existsSync(tokenPath())) return null;
    const t = fs.readFileSync(tokenPath(), 'utf8').trim();
    return t || null;
  } catch { return null; }
}

function resolveCloudflaredBinary() {
  if (process.env.CLOUDFLARED_BIN && fs.existsSync(process.env.CLOUDFLARED_BIN)) {
    return process.env.CLOUDFLARED_BIN;
  }
  const resourcesRoot = IS_PACKAGED ? process.resourcesPath : path.join(__dirname, '..');
  const platformName =
    process.platform === 'win32' ? 'cloudflared-win-x64.exe'
    : process.platform === 'darwin' ? (process.arch === 'arm64' ? 'cloudflared-mac-arm64' : 'cloudflared-mac-x64')
    : 'cloudflared-linux-x64';
  const candidate = path.join(resourcesRoot, 'cloudflared', platformName);
  if (fs.existsSync(candidate)) return candidate;
  return 'cloudflared'; // PATH fallback
}

function startCloudflared() {
  if (cloudflaredProcess) return;
  cloudflaredStopping = false;
  const token = process.env.CLOUDFLARED_TOKEN || readPersistedToken();
  if (!token) {
    console.log('[KobeOS] cloudflared not started — no token persisted. Run System Settings → Cloudflare Tunnel → Bootstrap.');
    return;
  }
  const bin = resolveCloudflaredBinary();
  // `--protocol http2` forces the tunnel over TCP/443 instead of the default
  // QUIC (UDP 7844), which home/office firewalls routinely block — the usual
  // cause of a tunnel that starts but shows "0 active connections". Overridable
  // via CLOUDFLARED_PROTOCOL (auto | quic | http2) for networks where QUIC works.
  const protocol = process.env.CLOUDFLARED_PROTOCOL || 'http2';
  cloudflaredProcess = spawn(bin, ['tunnel', '--no-autoupdate', '--protocol', protocol, 'run', '--token', token], {
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: false,
  });
  const child = cloudflaredProcess;
  const startedAt = Date.now();
  cloudflaredProcess.on('error', (error) => console.error('[cloudflared] spawn failed:', error.message));
  cloudflaredProcess.stdout.on('data', (d) => console.log('[cloudflared]', d.toString().trim()));
  cloudflaredProcess.stderr.on('data', (d) => console.error('[cloudflared]', d.toString().trim()));
  cloudflaredProcess.on('close', (code, signal) => {
    console.log(`[KobeOS] cloudflared exited code=${code} signal=${signal}`);
    if (cloudflaredProcess !== child) return;
    cloudflaredProcess = null;
    if (cloudflaredStopping) return;
    if (Date.now() - startedAt > 60000) cloudflaredRestartAttempts = 0;
    const delay = Math.min(30000, 1000 * 2 ** Math.min(cloudflaredRestartAttempts++, 5));
    cloudflaredRestartTimer = setTimeout(() => {
      cloudflaredRestartTimer = null;
      if (!cloudflaredStopping) startCloudflared();
    }, delay);
  });
  console.log(`[KobeOS] cloudflared started pid=${cloudflaredProcess.pid} bin=${bin}`);
}

function stopCloudflared() {
  cloudflaredStopping = true;
  if (cloudflaredRestartTimer) clearTimeout(cloudflaredRestartTimer);
  cloudflaredRestartTimer = null;
  if (cloudflaredProcess) { cloudflaredProcess.kill('SIGTERM'); cloudflaredProcess = null; }
}

/** IPC: renderer (TunnelSection) persists the token after a successful bootstrap. */
function persistCloudflaredToken(token) {
  try {
    fs.mkdirSync(path.dirname(tokenPath()), { recursive: true });
    fs.writeFileSync(tokenPath(), token, { mode: 0o600 });
    if (cloudflaredProcess) stopCloudflared();
    startCloudflared();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * Auto-start the tunnel on boot with ZERO manual steps.
 *
 *  1. If a run token is already persisted (or in CLOUDFLARED_TOKEN) → just
 *     start cloudflared (existing behaviour).
 *  2. Otherwise, if CF_API_TOKEN + CF_ACCOUNT_ID are configured, fetch the
 *     shared `kobeos-storefronts` tunnel's run token straight from the
 *     Cloudflare API, persist it, and start cloudflared. The shop owner never
 *     runs `cloudflared` by hand.
 *
 * Fails soft: any problem just logs and leaves the tunnel down (the app + local
 * data still work; publishing can be retried from System Settings).
 */
async function autoBootstrapTunnel() {
  if (readPersistedToken() || process.env.CLOUDFLARED_TOKEN) {
    startCloudflared();
    return;
  }
  const apiToken = process.env.CF_API_TOKEN;
  const acct = process.env.CF_ACCOUNT_ID;
  if (!apiToken || !acct) {
    console.log('[KobeOS] tunnel auto-start skipped — no CF_API_TOKEN/ACCOUNT set. Publish once from the Store Editor to set it up.');
    return;
  }
  const API = 'https://api.cloudflare.com/client/v4';
  const headers = { Authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' };
  try {
    if (typeof fetch !== 'function') {
      console.log('[KobeOS] global fetch unavailable — skipping tunnel auto-start.');
      return;
    }
    const list = await fetch(`${API}/accounts/${acct}/cfd_tunnel?name=kobeos-storefronts&is_deleted=false`, { headers }).then((r) => r.json());
    const tunnel = list?.result?.[0];
    if (!tunnel?.id) {
      console.log('[KobeOS] shared tunnel "kobeos-storefronts" not found — run deploy/cf-setup.sh --apply once, then relaunch.');
      return;
    }
    const tokResp = await fetch(`${API}/accounts/${acct}/cfd_tunnel/${tunnel.id}/token`, { headers }).then((r) => r.json());
    const runToken = tokResp?.result;
    if (typeof runToken === 'string' && runToken.length > 20) {
      persistCloudflaredToken(runToken); // persists + starts cloudflared (http2)
      console.log(`[KobeOS] tunnel auto-started (${tunnel.id})`);
    } else {
      console.log('[KobeOS] could not fetch tunnel run token (token needs Account → Cloudflare Tunnel → Edit).');
    }
  } catch (e) {
    console.error('[KobeOS] tunnel auto-start failed:', e.message);
  }
}

// ── Ollama (local AI runtime for the "Ask Kobe" assistant) ─────────────────────
// KobeOS bundles the Ollama runtime (scripts/download-ollama.cjs → extraResources)
// and starts `ollama serve` on boot so the AI assistant works with zero manual
// install. Models live under userData so they survive app updates. Everything is
// fail-soft: no bundled binary + no system Ollama → the assistant just reports
// the model is offline, the rest of the OS is unaffected.

let ollamaProcess = null;

function ollamaModelsDir() {
  return path.join(USER_DATA, 'ollama-models');
}

function resolveOllamaBinary() {
  if (process.env.OLLAMA_BIN && fs.existsSync(process.env.OLLAMA_BIN)) return process.env.OLLAMA_BIN;
  const resourcesRoot = IS_PACKAGED ? process.resourcesPath : path.join(__dirname, '..', 'build');
  const rel =
    process.platform === 'win32' ? path.join('ollama', 'win-x64', 'ollama.exe')
    : process.platform === 'darwin' ? path.join('ollama', process.arch === 'arm64' ? 'mac-arm64' : 'mac-x64', 'ollama')
    : path.join('ollama', 'linux-x64', 'bin', 'ollama');
  const candidate = path.join(resourcesRoot, rel);
  if (fs.existsSync(candidate)) return candidate;
  return 'ollama'; // PATH fallback (user already has Ollama installed)
}

function startOllama() {
  if (ollamaProcess) return;
  const bin = resolveOllamaBinary();
  try { fs.mkdirSync(ollamaModelsDir(), { recursive: true }); } catch { /* ignore */ }
  const host = process.env.OLLAMA_HOST || '127.0.0.1:11434';
  const env = { ...process.env, OLLAMA_HOST: host, OLLAMA_MODELS: process.env.OLLAMA_MODELS || ollamaModelsDir() };
  try {
    ollamaProcess = spawn(bin, ['serve'], { stdio: ['ignore', 'pipe', 'pipe'], detached: false, env });
  } catch (e) {
    console.log(`[KobeOS] ollama not started (${e.message}). AI assistant will be offline until Ollama is available.`);
    ollamaProcess = null;
    return;
  }
  ollamaProcess.stdout.on('data', (d) => console.log('[ollama]', d.toString().trim()));
  ollamaProcess.stderr.on('data', (d) => console.log('[ollama]', d.toString().trim()));
  ollamaProcess.on('error', (e) => { console.log('[KobeOS] ollama error:', e.message); ollamaProcess = null; });
  ollamaProcess.on('exit', (code, signal) => {
    console.log(`[KobeOS] ollama exited code=${code} signal=${signal}`);
    ollamaProcess = null;
  });
  console.log(`[KobeOS] ollama started pid=${ollamaProcess.pid} bin=${bin} host=${host}`);
}

function stopOllama() {
  if (ollamaProcess) { ollamaProcess.kill('SIGTERM'); ollamaProcess = null; }
}

// ── Bundled gguf models → import into Ollama on first boot ─────────────────────
// The installer bakes the shop's .gguf files into resources/models (see
// models/bundled + extraResources). On first boot we register each one as a
// named Ollama model via `ollama create` so the AI assistant works fully
// offline. Import is one-time (Ollama stores the weights under userData) and
// fail-soft.

function resolveBundledModelsDir() {
  return IS_PACKAGED
    ? path.join(process.resourcesPath, 'models')
    : path.join(__dirname, '..', 'models', 'bundled');
}

/** Read the optional models.json and merge with auto-discovered *.gguf files. */
function readBundledModels() {
  const dir = resolveBundledModelsDir();
  if (!fs.existsSync(dir)) return { dir, default: '', models: [] };

  let manifest = { default: '', models: [] };
  const manifestPath = path.join(dir, 'models.json');
  if (fs.existsSync(manifestPath)) {
    try { manifest = { default: '', models: [], ...JSON.parse(fs.readFileSync(manifestPath, 'utf8')) }; }
    catch (e) { console.log('[KobeOS] models.json unreadable:', e.message); }
  }

  const byFile = new Map((manifest.models || []).filter((m) => m && m.file).map((m) => [m.file, m]));
  const ggufs = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.gguf'));
  const models = [];
  for (const file of ggufs) {
    const m = byFile.get(file);
    const slug = file.replace(/\.gguf$/i, '').replace(/[^a-z0-9_-]+/gi, '-').toLowerCase();
    models.push({
      name: (m && m.name) || `kobe-${slug}`,
      file,
      system: (m && m.system) || '',
      parameters: (m && m.parameters) || {},
    });
  }
  // Manifest-listed models whose gguf isn't present are skipped (with a note).
  for (const m of manifest.models || []) {
    if (m && m.file && !ggufs.includes(m.file)) console.log(`[KobeOS] models.json references missing gguf "${m.file}" — skipped.`);
  }

  const def = manifest.default || (models[0] && models[0].name) || '';
  return { dir, default: def, models };
}

/** Name of the default bundled model (for OLLAMA_MODEL), or '' if none/unreadable. */
function defaultBundledModel() {
  try { return readBundledModels().default || ''; } catch { return ''; }
}

/** GET http://{host}/api/tags → array of installed model names (empty on error). */
function ollamaInstalledTags(host) {
  return new Promise((resolve) => {
    const http = require('http');
    const req = http.get(`http://${host}/api/tags`, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => {
        try { resolve((JSON.parse(body).models || []).map((m) => m.name)); }
        catch { resolve([]); }
      });
    });
    req.on('error', () => resolve([]));
    req.setTimeout(4000, () => { req.destroy(); resolve([]); });
  });
}

/** Poll Ollama's API until it answers or timeout elapses. */
function waitForOllama(host, timeoutMs) {
  return new Promise((resolve) => {
    const start = Date.now();
    const http = require('http');
    const tick = () => {
      const req = http.get(`http://${host}/api/tags`, (res) => { res.resume(); resolve(true); });
      req.on('error', () => (Date.now() - start > timeoutMs ? resolve(false) : setTimeout(tick, 500)));
      req.setTimeout(2000, () => { req.destroy(); Date.now() - start > timeoutMs ? resolve(false) : setTimeout(tick, 500); });
    };
    tick();
  });
}

/** Register each bundled gguf as a named Ollama model (skips ones already present). */
async function importBundledModels() {
  const host = process.env.OLLAMA_HOST || '127.0.0.1:11434';
  const { dir, models } = readBundledModels();
  if (!models.length) { console.log('[KobeOS] no bundled gguf models to import.'); return; }

  const up = await waitForOllama(host, 30000);
  if (!up) { console.log('[KobeOS] Ollama not responding — skipping model import (will retry next boot).'); return; }

  const installed = new Set(await ollamaInstalledTags(host));
  const bin = resolveOllamaBinary();
  const env = { ...process.env, OLLAMA_HOST: host, OLLAMA_MODELS: process.env.OLLAMA_MODELS || ollamaModelsDir() };

  for (const m of models) {
    // Ollama tags default to ":latest" when no tag is given.
    if (installed.has(m.name) || installed.has(`${m.name}:latest`)) { console.log(`[KobeOS] model "${m.name}" already imported — skip.`); continue; }

    const ggufPath = path.join(dir, m.file);
    if (!fs.existsSync(ggufPath)) { console.log(`[KobeOS] gguf missing for "${m.name}": ${ggufPath} — skip.`); continue; }

    const lines = [`FROM "${ggufPath}"`];
    if (m.system) lines.push(`SYSTEM """${m.system}"""`);
    for (const [k, v] of Object.entries(m.parameters || {})) lines.push(`PARAMETER ${k} ${v}`);
    const modelfilePath = path.join(app.getPath('userData'), `Modelfile.${m.name}`);
    try {
      fs.mkdirSync(path.dirname(modelfilePath), { recursive: true });
      fs.writeFileSync(modelfilePath, lines.join('\n') + '\n');
    } catch (e) { console.log(`[KobeOS] could not write Modelfile for "${m.name}":`, e.message); continue; }

    console.log(`[KobeOS] importing model "${m.name}" from ${m.file} …`);
    await new Promise((resolve) => {
      const p = spawn(bin, ['create', m.name, '-f', modelfilePath], { stdio: ['ignore', 'pipe', 'pipe'], env });
      p.stdout.on('data', (d) => console.log('[ollama create]', d.toString().trim()));
      p.stderr.on('data', (d) => console.log('[ollama create]', d.toString().trim()));
      p.on('error', (e) => { console.log(`[KobeOS] import "${m.name}" failed:`, e.message); resolve(); });
      p.on('exit', (code) => { console.log(`[KobeOS] import "${m.name}" exit=${code}`); resolve(); });
    });
    try { fs.unlinkSync(modelfilePath); } catch { /* ignore */ }
  }
}

async function stopEmbeddedPostgres() {
  if (embeddedPg) {
    try { await embeddedPg.stop(); } catch { /* ignore */ }
    embeddedPg = null;
  }
}

// ── Boot sequence ─────────────────────────────────────────────────────────────

async function bootServices() {
  const mode = getSystemMode();
  console.log('[KobeOS] mode:', mode);

  sendBootProgress(5, 'Starting KobeOS…');
  await new Promise((r) => setTimeout(r, 200));

  let dbConfig;
  if (mode === 'live-usb' || mode === 'desktop') {
    sendBootProgress(15, 'Starting embedded database…');
    dbConfig = await startEmbeddedPostgres();
    sendBootProgress(45, 'Database ready');
  } else {
    // Legacy: Linux kiosk with system postgres
    sendBootProgress(15, 'Connecting to database…');
    dbConfig = await ensureSystemPostgres();
    sendBootProgress(45, 'Database ready');
  }

  await new Promise((r) => setTimeout(r, 400));
  sendBootProgress(55, 'Starting backend services…');
  startBackend(dbConfig);

  // A listener or a storefront homepage is not a healthy local API.
  sendBootProgress(65, 'Waiting for backend…');
  const backendReady = await waitForBackend(3000, 15000);

  // Start the local AI runtime for the "Ask Kobe" assistant. Non-blocking: it
  // warms up in the background while the desktop loads (fail-soft if absent).
  sendBootProgress(80, 'Starting local AI…');
  startOllama();
  // Import any bundled gguf models into Ollama on first boot (one-time, in the
  // background so it never blocks the desktop from appearing).
  importBundledModels().catch((e) => console.log('[KobeOS] model import error:', e.message));

  // Auto-start the tunnel: uses a persisted token if present, else fetches the
  // shared tunnel's run token via CF_API_TOKEN — no manual cloudflared setup.
  void autoBootstrapTunnel().catch(error => console.warn('[KobeOS] Tunnel start failed:', error.message));

  sendBootProgress(90, 'Loading KobeOS…');
  await new Promise((r) => setTimeout(r, 300));
  sendBootProgress(100, backendReady ? 'Ready' : 'Opening KobeOS; local services are unavailable');
  await new Promise((r) => setTimeout(r, 400));
}

// ── Window ────────────────────────────────────────────────────────────────────

function createWindow() {
  const isDev = !IS_PACKAGED;
  const { screen } = require('electron');
  const primaryDisplay = screen.getPrimaryDisplay();
  const { width, height } = primaryDisplay.workAreaSize;

  mainWindow = new BrowserWindow({
    width: Math.min(1440, width),
    height: Math.min(900, height),
    minWidth: 1024,
    minHeight: 640,
    center: true,
    show: false,
    title: 'KobeOS',
    autoHideMenuBar: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.cjs'),
      webSecurity: !isDev,
    },
  });

  // Block devtools shortcuts in production
  if (!isDev) {
    mainWindow.webContents.on('before-input-event', (event, input) => {
      if (input.control && input.key.toLowerCase() === 'r') event.preventDefault();
      if (input.control && input.shift && input.key.toLowerCase() === 'i') event.preventDefault();
      if (input.key === 'F12') event.preventDefault();
    });
  }

  // Build application menu with fullscreen toggle
  const { Menu, MenuItem } = require('electron');
  const menu = Menu.buildFromTemplate([
    {
      label: 'KobeOS',
      submenu: [
        { label: 'About KobeOS', role: 'about' },
        { type: 'separator' },
        { label: 'Quit', accelerator: 'CmdOrCtrl+Q', click: () => app.quit() },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Toggle Fullscreen',
          accelerator: process.platform === 'darwin' ? 'Ctrl+Command+F' : 'F11',
          click: () => {
            const isFS = mainWindow.isFullScreen();
            mainWindow.setFullScreen(!isFS);
            mainWindow.webContents.send('fullscreen-changed', !isFS);
          },
        },
        { type: 'separator' },
        ...(isDev ? [{ label: 'Developer Tools', accelerator: 'F12', role: 'toggleDevTools' }] : []),
      ],
    },
  ]);
  Menu.setApplicationMenu(menu);
}

// Auto-updater with rollback is handled by ./update-manager.cjs

// ── App lifecycle ─────────────────────────────────────────────────────────────

app.whenReady().then(async () => {
  // Verify core file integrity before doing anything else (production only)
  const integrityOk = await enforceIntegrity();
  if (!integrityOk) { app.quit(); return; }

  createSplashWindow();
  await new Promise((r) => setTimeout(r, 200));
  try {
    await bootServices();
  } catch (err) {
    // Without this, any boot failure becomes an unhandled rejection and the
    // splash sits on "Starting embedded database…" forever with no feedback.
    console.error('[KobeOS] Boot failed:', err);
    sendBootProgress(100, 'Startup failed — see error dialog');
    dialog.showErrorBox(
      'KobeOS failed to start',
      `${err && err.message ? err.message : err}\n\n` +
      `Close this window and reopen KobeOS from its usual shortcut. Keep your saved data and security settings unchanged.`
    );
    app.quit();
    return;
  }
  createWindow();
  const opened = await loadRendererWithRecovery(
    () => IS_PACKAGED ? mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
      : mainWindow.loadURL('http://localhost:5173'),
    async error => {
      console.error('[KobeOS] Desktop screen failed to load:', error.message);
      closeSplash();
      const answer = await dialog.showMessageBox({
        type: 'error', title: 'KobeOS could not open the desktop',
        message: 'The desktop screen did not load.',
        detail: 'Your saved data has not been removed. Try again, or close KobeOS and reopen it from its usual shortcut.',
        buttons: ['Try again', 'Close KobeOS'], defaultId: 0, cancelId: 1, noLink: true,
      });
      return answer.response === 0 && !mainWindow.isDestroyed();
    },
  );
  if (!opened) { app.quit(); return; }

  // loadFile/loadURL has settled successfully; don't rely on a ready-to-show
  // event that can be missed during recovery or already have fired.
  mainWindow.show();
  closeSplash();
  void (async () => {
    // Start sync engine after window is visible
    syncEngine.init(mainWindow);
    // Attach speech service renderer (TTS + live STT)
    speechService.attachWindow(mainWindow.webContents);

    // Boot Kobe Runtime (HAL + services + drivers)
    try {
      await kobeRuntime.boot(mainWindow);
      // Attach bluetooth driver to the window for device selection events
      const btDriver = kobeRuntime.driverManager.getDriver('bluetooth');
      if (btDriver) btDriver.attachWindow(mainWindow.webContents);
    } catch (err) {
      console.error('[KobeOS] Runtime boot error:', err.message);
    }
  })().catch(error => console.error('[KobeOS] Desktop runtime initialization failed:', error.message));
  setupAutoUpdater(mainWindow);

  // Force sync drain when network comes back online
  app.on('network-connected', () => syncEngine.forceDrain());
});

app.on('window-all-closed', async () => {
  backendStopping = true;
  cloudflaredStopping = true;
  await kobeRuntime.shutdown().catch(() => {});
  syncEngine.stop();
  lanServer.stop();
  localdb.close();
  stopCloudflared();
  stopOllama();
  stopBackend();
  await stopEmbeddedPostgres();
  if (process.platform !== 'darwin') app.quit();
});

let windowsShutdownPending = false;
let windowsShutdownComplete = false;
app.on('before-quit', async (event) => {
  // Explicit File > Quit is not guaranteed to emit window-all-closed first.
  // Let pg_ctl finish a clean shutdown before exiting the Windows app.
  const waitForDatabase = process.platform === 'win32' && Boolean(embeddedPg);
  if (windowsShutdownComplete) return;
  if (waitForDatabase || windowsShutdownPending) {
    event.preventDefault();
    if (windowsShutdownPending) return;
    windowsShutdownPending = true;
  }
  try {
    backendStopping = true;
    cloudflaredStopping = true;
    await kobeRuntime.shutdown().catch(() => {});
    syncEngine.stop();
    lanServer.stop();
    localdb.close();
    stopCloudflared();
    stopOllama();
    stopBackend();
  } finally {
    await stopEmbeddedPostgres();
    if (windowsShutdownPending) {
      windowsShutdownComplete = true;
      app.quit();
    }
  }
});

// ── Cloudflared IPC ───────────────────────────────────────────────────────────
ipcMain.handle('cloudflared:persist-token', async (_evt, token) => {
  if (typeof token !== 'string' || token.length < 10) return { ok: false, error: 'Invalid token' };
  return persistCloudflaredToken(token);
});

// ── System IPC ────────────────────────────────────────────────────────────────

/**
 * Show a native confirmation dialog with Cancel as the default so a misclick
 * can't trigger a destructive op. Returns true only if the user explicitly
 * picks the destructive button. Used to gate shutdown/reboot/disk-install.
 */
async function confirmDestructive(opts) {
  const win = mainWindow ?? BrowserWindow.getFocusedWindow() ?? undefined;
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    buttons: [opts.actionLabel, 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    title: opts.title,
    message: opts.message,
    detail: opts.detail,
    noLink: true,
  });
  return response === 0;
}

ipcMain.handle('system-shutdown', async () => {
  const ok = await confirmDestructive({
    title: 'Shut down KobeOS',
    message: 'Shut down this device now?',
    detail: 'All open work will be closed. Unsaved changes may be lost.',
    actionLabel: 'Shut Down',
  });
  if (!ok) return { confirmed: false };
  exec(process.platform === 'win32' ? 'shutdown /s /t 0' : 'poweroff', (err) => {
    if (err) console.error('[KobeOS] Shutdown failed:', err.message);
  });
  return { confirmed: true };
});
ipcMain.handle('system-reboot', async () => {
  const ok = await confirmDestructive({
    title: 'Restart KobeOS',
    message: 'Restart this device now?',
    detail: 'All open work will be closed. Unsaved changes may be lost.',
    actionLabel: 'Restart',
  });
  if (!ok) return { confirmed: false };
  exec(process.platform === 'win32' ? 'shutdown /r /t 0' : 'reboot', (err) => {
    if (err) console.error('[KobeOS] Reboot failed:', err.message);
  });
  return { confirmed: true };
});
ipcMain.handle('get-system-mode', () => getUiSystemMode());

ipcMain.handle('open-external', async (_event, target) => {
  const url = new URL(String(target));
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Only HTTP(S) links can be opened outside KobeOS.');
  }
  await shell.openExternal(url.toString());
  return true;
});

ipcMain.handle('toggle-fullscreen', () => {
  if (!mainWindow) return false;
  const next = !mainWindow.isFullScreen();
  mainWindow.setFullScreen(next);
  mainWindow.webContents.send('fullscreen-changed', next);
  return next;
});

ipcMain.handle('is-fullscreen', () => mainWindow ? mainWindow.isFullScreen() : false);

ipcMain.handle('get-backend-status', () => ({
  running: backendProcess !== null,
  pid: backendProcess?.pid ?? null,
  embeddedPg: embeddedPg !== null,
}));

// ── Disk install ──────────────────────────────────────────────────────────────

const DISK_PATH_RE = /^\/dev\/(sd[a-z]|hd[a-z]|vd[a-z]|nvme\d+n\d+|mmcblk\d+)$/;

/** Safely wrap a string for use in a single-quoted shell argument. */
function shellEscapeSingleQuote(str) {
  return "'" + String(str).replace(/'/g, "'\\''") + "'";
}

// The optional installation interview belongs to the newly installed machine.
const INSTALLED_SETUP_DIR = '/userdata/.kobeos-setup';
const INSTALLED_SETUP_FILE = `${INSTALLED_SETUP_DIR}/answers.json`;
ipcMain.handle('read-install-setup', async () => {
  try {
    if (process.platform !== 'linux') return null;
    const info = await fs.promises.lstat(INSTALLED_SETUP_FILE);
    if (!info.isFile() || info.size > 4096) return null;
    return JSON.parse(await fs.promises.readFile(INSTALLED_SETUP_FILE, 'utf8'));
  } catch { return null; }
});
ipcMain.handle('clear-install-setup', async () => {
  if (process.platform === 'linux') await fs.promises.unlink(INSTALLED_SETUP_FILE).catch(() => {});
});

ipcMain.handle('install-to-disk', async (event, diskPath, options = {}) => {
  if (typeof diskPath !== 'string' || !DISK_PATH_RE.test(diskPath)) {
    return { success: false, error: `Invalid disk path: ${diskPath}` };
  }

  // options.luksPassphrase: string — if provided, root partition is LUKS-encrypted
  const safeOptions = options && typeof options === 'object' ? options : {};
  const luksPassphrase = typeof safeOptions.luksPassphrase === 'string' ? safeOptions.luksPassphrase : '';
  if (luksPassphrase && (luksPassphrase.length < 8 || luksPassphrase.length > 512 || luksPassphrase.includes('\0'))) {
    return { success: false, error: 'LUKS passphrase must be between 8 and 512 characters.' };
  }
  const useLuks = luksPassphrase.length > 0;
  const setupProfile = safeOptions.setupProfile;
  const setupJson = setupProfile && typeof setupProfile === 'object' && !Array.isArray(setupProfile)
    ? JSON.stringify(setupProfile)
    : '';
  if (Buffer.byteLength(setupJson, 'utf8') > 4096) return { success: false, error: 'Setup answers are too long' };

  const ok = await confirmDestructive({
    title: 'Install KobeOS to disk',
    message: `Install KobeOS to ${diskPath}?`,
    detail: `THIS WILL ERASE EVERYTHING ON ${diskPath}. All existing partitions and data on this disk will be destroyed.${useLuks ? '\n\nThe root partition will be encrypted with LUKS.' : ''}\n\nThis cannot be undone.`,
    actionLabel: 'Erase & Install',
  });
  if (!ok) return { success: false, error: 'cancelled' };

  // Partition layout (GPT, 4 partitions):
  //   p1  512 MiB  EFI System Partition (FAT32)
  //   p2  2 GiB    Recovery (ext4, read-only squashfs copy)
  //   p3  20 GiB   Root OS  (ext4, optionally LUKS)
  //   p4  rest     User data (ext4, persists across OS reinstalls)

  const script = `
set -e
echo "=== KobeOS Disk Installer (4-partition layout) ==="

# ── Partition ──────────────────────────────────────────────────────────────────
parted -s ${diskPath} mklabel gpt
parted -s ${diskPath} mkpart ESP fat32 1MiB 513MiB
parted -s ${diskPath} set 1 esp on
parted -s ${diskPath} mkpart Recovery ext4 513MiB 2561MiB
parted -s ${diskPath} mkpart Root ext4 2561MiB 22561MiB
parted -s ${diskPath} mkpart UserData ext4 22561MiB 100%

# Inform kernel of new partition table
partprobe ${diskPath} 2>/dev/null || true
sleep 2

# Resolve partition device names (handles both /dev/sdX1 and /dev/nvme0n1p1)
if [ -e "${diskPath}1" ]; then
  PART_EFI="${diskPath}1"
  PART_REC="${diskPath}2"
  PART_ROOT="${diskPath}3"
  PART_DATA="${diskPath}4"
else
  PART_EFI="${diskPath}p1"
  PART_REC="${diskPath}p2"
  PART_ROOT="${diskPath}p3"
  PART_DATA="${diskPath}p4"
fi

# ── Format EFI ─────────────────────────────────────────────────────────────────
mkfs.fat -F32 -n KOBEOS_EFI "$PART_EFI"

# ── Format Recovery ────────────────────────────────────────────────────────────
mkfs.ext4 -F -L KOBEOS_REC "$PART_REC"

# ── Format Root (with optional LUKS) ──────────────────────────────────────────
${useLuks ? `
echo "Setting up LUKS encryption on root partition..."
apt-get install -y --no-install-recommends cryptsetup 2>/dev/null || true
printf '%s' "$KOBEOS_LUKS_PASSPHRASE" | cryptsetup luksFormat --type luks2 --batch-mode "$PART_ROOT" -
printf '%s' "$KOBEOS_LUKS_PASSPHRASE" | cryptsetup open "$PART_ROOT" kobeos_root -
mkfs.ext4 -F -L KOBEOS_ROOT /dev/mapper/kobeos_root
ROOT_DEV=/dev/mapper/kobeos_root
` : `
mkfs.ext4 -F -L KOBEOS_ROOT "$PART_ROOT"
ROOT_DEV="$PART_ROOT"
`}

# ── Format UserData ────────────────────────────────────────────────────────────
mkfs.ext4 -F -L KOBEOS_DATA "$PART_DATA"

# ── Mount ──────────────────────────────────────────────────────────────────────
mkdir -p /mnt/kobeos
mount "$ROOT_DEV" /mnt/kobeos
mkdir -p /mnt/kobeos/boot/efi /mnt/kobeos/boot/recovery /mnt/kobeos/userdata
mount "$PART_EFI" /mnt/kobeos/boot/efi
mount "$PART_REC" /mnt/kobeos/boot/recovery
mount "$PART_DATA" /mnt/kobeos/userdata

# ── Copy OS ────────────────────────────────────────────────────────────────────
echo "Copying KobeOS..."
mkdir -p /mnt/kobeos/opt/kobeos
cp -a /opt/kobeos/. /mnt/kobeos/opt/kobeos/

# ── Copy recovery snapshot (squashfs from live media if present) ───────────────
echo "Setting up recovery partition..."
if [ -f /run/live/medium/live/filesystem.squashfs ]; then
  cp /run/live/medium/live/filesystem.squashfs /mnt/kobeos/boot/recovery/filesystem.squashfs
  cp /run/live/medium/live/vmlinuz /mnt/kobeos/boot/recovery/vmlinuz 2>/dev/null || true
  cp /run/live/medium/live/initrd.img /mnt/kobeos/boot/recovery/initrd.img 2>/dev/null || true
fi

# ── Install system packages ────────────────────────────────────────────────────
echo "Installing system packages..."
apt-get install -y --no-install-recommends \
  openbox xorg xinit xauth util-linux \
  postgresql postgresql-client nodejs \
  2>/dev/null || true

# ── Configure PostgreSQL ───────────────────────────────────────────────────────
echo "Configuring PostgreSQL..."
systemctl enable postgresql || true
KOBEOS_DB_PASS=$(openssl rand -hex 24 2>/dev/null || tr -dc 'a-f0-9' < /dev/urandom | head -c 48)
sudo -u postgres psql -c "CREATE USER kobeos WITH PASSWORD '$KOBEOS_DB_PASS' CREATEDB" 2>/dev/null || true
sudo -u postgres createdb -O kobeos kobeos 2>/dev/null || true

# Write the generated password to the EnvironmentFile so the backend picks it up.
mkdir -p /mnt/kobeos/opt/kobeos/resources
printf 'DB_PASSWORD=%s\n' "$KOBEOS_DB_PASS" >> /mnt/kobeos/opt/kobeos/resources/.env
chmod 600 /mnt/kobeos/opt/kobeos/resources/.env

# ── Symlink userdata dirs ──────────────────────────────────────────────────────
# PostgreSQL data and KobeOS user data live on the persistent partition
mkdir -p /mnt/kobeos/userdata/pgdata /mnt/kobeos/userdata/kobeos-home
ln -sfn /userdata/kobeos-home /mnt/kobeos/home/kobeos 2>/dev/null || true

# ── Systemd services ───────────────────────────────────────────────────────────
# Write units to the TARGET (/mnt/kobeos/etc/...) — writing to /etc/...
# would modify the live USB instead of the installed OS.
mkdir -p /mnt/kobeos/etc/systemd/system
cat > /mnt/kobeos/etc/systemd/system/kobeos-backend.service << 'SVCEOF'
[Unit]
Description=KobeOS Backend API
After=network.target postgresql.service
Requires=postgresql.service

[Service]
Type=simple
User=kobeos
Environment=NODE_ENV=production
Environment=PORT=3000
Environment=DB_HOST=127.0.0.1
Environment=DB_PORT=5432
Environment=DB_USERNAME=kobeos
Environment=DB_DATABASE=kobeos
# DB_PASSWORD is written to the EnvironmentFile below during install.
# DB_SYNCHRONIZE intentionally unset: migrations run automatically in
# production; setting both NODE_ENV=production and DB_SYNCHRONIZE=true
# is rejected by the server bootstrap.
EnvironmentFile=-/opt/kobeos/resources/.env
ExecStart=/usr/bin/node /opt/kobeos/resources/server-bundle/index.js
Restart=on-failure
RestartSec=5
[Install]
WantedBy=multi-user.target
SVCEOF

cat > /mnt/kobeos/etc/systemd/system/kobeos-xorg.service << 'SVCEOF'
[Unit]
Description=KobeOS X Server
After=systemd-udev-settle.service
Before=kobeos-kiosk.service

[Service]
Type=simple
User=root
ExecStart=/usr/bin/Xorg :0 -nolisten tcp -nocursor vt1
Restart=on-failure
RestartSec=2
[Install]
WantedBy=graphical.target
SVCEOF

cat > /mnt/kobeos/etc/systemd/system/kobeos-kiosk.service << 'SVCEOF'
[Unit]
Description=KobeOS Kiosk
After=kobeos-xorg.service kobeos-backend.service
Requires=kobeos-xorg.service kobeos-backend.service

[Service]
Type=simple
User=kobeos
Environment=DISPLAY=:0
Environment=HOME=/home/kobeos
Environment=XAUTHORITY=/home/kobeos/.Xauthority
ExecStartPre=/bin/bash -c "xauth -f /home/kobeos/.Xauthority add :0 . $(mcookie) && chown kobeos:kobeos /home/kobeos/.Xauthority"
ExecStart=/opt/kobeos/kobeos --disable-setuid-sandbox --disable-gpu --kiosk
Restart=on-failure
RestartSec=3
[Install]
WantedBy=graphical.target
SVCEOF

# ── LUKS crypttab (so root unlocks on boot) ────────────────────────────────────
# Write to the target's /etc/crypttab, not the live USB's.
${useLuks ? `
echo "kobeos_root $PART_ROOT none luks,discard" >> /mnt/kobeos/etc/crypttab
` : ''}

# ── fstab ──────────────────────────────────────────────────────────────────────
ROOT_UUID=$(blkid -s UUID -o value "$ROOT_DEV")
EFI_UUID=$(blkid -s UUID -o value "$PART_EFI")
REC_UUID=$(blkid -s UUID -o value "$PART_REC")
DATA_UUID=$(blkid -s UUID -o value "$PART_DATA")

cat > /mnt/kobeos/etc/fstab << FSTABEOF
UUID=$ROOT_UUID  /           ext4  defaults,noatime  0 1
UUID=$EFI_UUID   /boot/efi   vfat  umask=0077        0 2
UUID=$REC_UUID   /boot/recovery ext4 ro,noatime      0 2
UUID=$DATA_UUID  /userdata   ext4  defaults,noatime  0 2
FSTABEOF

# ── Users ──────────────────────────────────────────────────────────────────────
# Create the kobeos user and enable services on the TARGET system, not the
# live USB. chroot + systemctl --root keep both confined to /mnt/kobeos.
chroot /mnt/kobeos useradd -m -s /bin/bash kobeos 2>/dev/null || true
if [ -n "$KOBEOS_INSTALL_SETUP" ]; then
  (
    umask 077
    mkdir -p /mnt/kobeos${INSTALLED_SETUP_DIR}
    printf '%s' "$KOBEOS_INSTALL_SETUP" | base64 -d > /mnt/kobeos${INSTALLED_SETUP_FILE}
    chroot /mnt/kobeos chown -R kobeos:kobeos ${INSTALLED_SETUP_DIR}
  )
fi
systemctl --root=/mnt/kobeos enable kobeos-xorg.service kobeos-backend.service kobeos-kiosk.service || true


# ── GRUB ──────────────────────────────────────────────────────────────────────
grub-install --target=x86_64-efi --efi-directory=/mnt/kobeos/boot/efi --bootloader-id=KobeOS --removable

# Write custom grub.cfg with recovery entry
cat > /mnt/kobeos/boot/grub/grub.cfg << 'GRUBEOF'
set default=0
set timeout=5
set timeout_style=hidden

menuentry "KobeOS" {
  search --no-floppy --label --set=root KOBEOS_ROOT
  linux  /boot/vmlinuz root=LABEL=KOBEOS_ROOT rw quiet splash
  initrd /boot/initrd.img
}

menuentry "KobeOS (safe mode)" {
  search --no-floppy --label --set=root KOBEOS_ROOT
  linux  /boot/vmlinuz root=LABEL=KOBEOS_ROOT rw nomodeset
  initrd /boot/initrd.img
}

menuentry "KobeOS Recovery" {
  search --no-floppy --label --set=root KOBEOS_REC
  linux  /boot/recovery/vmlinuz boot=live root=LABEL=KOBEOS_REC toram
  initrd /boot/recovery/initrd.img
}
GRUBEOF

umount -R /mnt/kobeos
${useLuks ? 'cryptsetup close kobeos_root 2>/dev/null || true' : ''}
echo "INSTALL_COMPLETE"
`;
  return new Promise((resolve) => {
    execFile('/bin/bash', ['-c', script], {
      timeout: 900_000,
      env: { ...process.env, KOBEOS_LUKS_PASSPHRASE: luksPassphrase, KOBEOS_INSTALL_SETUP: Buffer.from(setupJson).toString('base64') },
    }, (error, stdout, stderr) => {
      resolve({ success: !error, output: stdout, error: stderr });
    });
  });
});

ipcMain.handle('scan-disks', async () => {
  return new Promise((resolve) => {
    exec('lsblk -d -o NAME,SIZE,TYPE,MODEL -n | grep disk', (error, stdout) => {
      if (error) return resolve([]);
      const disks = stdout.trim().split('\n').filter(Boolean).map((line) => {
        const parts = line.trim().split(/\s+/);
        return { name: parts[0], size: parts[1], model: parts.slice(3).join(' '), path: `/dev/${parts[0]}` };
      });
      resolve(disks);
    });
  });
});

// ── LocalDB IPC handlers ───────────────────────────────────────────────────────

ipcMain.handle('localdb:kvGet', (_e, key) => localdb.kvGet(key));
ipcMain.handle('localdb:kvSet', (_e, key, value) => localdb.kvSet(key, value));
ipcMain.handle('localdb:kvDel', (_e, key) => localdb.kvDel(key));

ipcMain.handle('localdb:query', (_e, table, filters = {}) => {
  return localdb.query(table, filters);
});

ipcMain.handle('localdb:insert', (_e, table, record) => {
  return localdb.insert(table, record);
});

ipcMain.handle('localdb:update', (_e, table, id, changes) => {
  return localdb.update(table, id, changes);
});

ipcMain.handle('localdb:delete', (_e, table, id) => {
  return localdb.delete(table, id);
});

ipcMain.handle('localdb:enqueue', (_e, operation) => {
  return localdb.enqueueOp(operation);
});

ipcMain.handle('localdb:getStats', () => {
  return localdb.getStats();
});

// ── Sync engine IPC handlers ───────────────────────────────────────────────────

ipcMain.handle('sync:status', () => {
  return syncEngine.getStatus();
});

ipcMain.handle('sync:forceSync', async () => {
  return syncEngine.drain();
});

// ── Kobe Runtime IPC handlers ─────────────────────────────────────────────────

// Runtime status
ipcMain.handle('runtime:status', () => kobeRuntime.getStatus());

// HAL
ipcMain.handle('runtime:hal:platform',  () => kobeRuntime.hal.platform);
ipcMain.handle('runtime:hal:display',   () => kobeRuntime.hal.getDisplayInfo());
ipcMain.handle('runtime:hal:network',   () => kobeRuntime.hal.getNetworkInterfaces());
ipcMain.handle('runtime:hal:storage',   () => kobeRuntime.hal.getStorageInfo());
ipcMain.handle('runtime:hal:power',     () => kobeRuntime.hal.getPowerStatus());
ipcMain.handle('runtime:hal:usb',       () => kobeRuntime.hal.getUSBDevices());

// Audio service
ipcMain.handle('runtime:audio:getVolume',   () => kobeRuntime.serviceManager.get('audio')?.getVolume());
ipcMain.handle('runtime:audio:setVolume',   (_e, level) => kobeRuntime.serviceManager.get('audio')?.setVolume(level));
ipcMain.handle('runtime:audio:getMute',     () => kobeRuntime.serviceManager.get('audio')?.getMute());
ipcMain.handle('runtime:audio:setMute',     (_e, muted) => kobeRuntime.serviceManager.get('audio')?.setMute(muted));
ipcMain.handle('runtime:audio:status',      () => kobeRuntime.serviceManager.get('audio')?.getStatus());

// AI service
ipcMain.handle('runtime:ai:chat',    (_e, messages, opts) => kobeRuntime.serviceManager.get('ai')?.chat(messages, opts));
ipcMain.handle('runtime:ai:embed',   (_e, text)           => kobeRuntime.serviceManager.get('ai')?.embed(text));
ipcMain.handle('runtime:ai:status',  ()                   => kobeRuntime.serviceManager.get('ai')?.getStatus());

// File service
ipcMain.handle('runtime:file:read',   (_e, vpath, appId, enc) => kobeRuntime.serviceManager.get('file')?.read(vpath, appId, enc));
ipcMain.handle('runtime:file:write',  (_e, vpath, appId, data) => kobeRuntime.serviceManager.get('file')?.write(vpath, appId, data));
ipcMain.handle('runtime:file:list',   (_e, vpath, appId)       => kobeRuntime.serviceManager.get('file')?.list(vpath, appId));
ipcMain.handle('runtime:file:delete', (_e, vpath, appId)       => kobeRuntime.serviceManager.get('file')?.delete(vpath, appId));
ipcMain.handle('runtime:file:exists', (_e, vpath, appId)       => kobeRuntime.serviceManager.get('file')?.exists(vpath, appId));
ipcMain.handle('runtime:file:mkdir',  (_e, vpath, appId)       => kobeRuntime.serviceManager.get('file')?.mkdir(vpath, appId));
ipcMain.handle('runtime:file:stat',   (_e, vpath, appId)       => kobeRuntime.serviceManager.get('file')?.stat(vpath, appId));
ipcMain.handle('runtime:file:status', ()                        => kobeRuntime.serviceManager.get('file')?.getStatus());

// Cloud service
ipcMain.handle('runtime:cloud:ping',   () => kobeRuntime.serviceManager.get('cloud')?.ping());
ipcMain.handle('runtime:cloud:status', () => kobeRuntime.serviceManager.get('cloud')?.getStatus());

// Device manager
ipcMain.handle('runtime:devices:list',       ()           => kobeRuntime.serviceManager.get('devices')?.getDevices());
ipcMain.handle('runtime:devices:byType',     (_e, type)   => kobeRuntime.serviceManager.get('devices')?.getDevicesByType(type));
ipcMain.handle('runtime:devices:send',       (_e, id, cmd, data) => kobeRuntime.serviceManager.get('devices')?.sendToDevice(id, cmd, data));
ipcMain.handle('runtime:devices:status',     ()           => kobeRuntime.serviceManager.get('devices')?.getStatus());

// Driver commands (direct driver access for advanced apps)
ipcMain.handle('runtime:driver:send', (_e, driverId, deviceId, command, data) => {
  const driver = kobeRuntime.driverManager.getDriver(driverId);
  if (!driver) throw new Error(`Driver not found: ${driverId}`);
  if (typeof driver.send !== 'function') throw new Error(`Driver ${driverId} does not support send`);
  return driver.send(deviceId, command, data);
});

// Bluetooth device selection (from renderer picker UI)
ipcMain.handle('runtime:bluetooth:select',  (_e, deviceId) => {
  const bt = kobeRuntime.driverManager.getDriver('bluetooth');
  if (bt) bt.selectDevice(deviceId);
});
ipcMain.handle('runtime:bluetooth:cancel',  () => {
  const bt = kobeRuntime.driverManager.getDriver('bluetooth');
  if (bt) bt.cancelSelection();
});
ipcMain.handle('runtime:bluetooth:devices', () => {
  const bt = kobeRuntime.driverManager.getDriver('bluetooth');
  return bt ? bt.listKnownDevices() : [];
});
