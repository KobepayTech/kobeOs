'use strict';

/**
 * pg-bootstrap.cjs
 *
 * Self-contained PostgreSQL lifecycle manager for packaged Electron apps.
 *
 * Bypasses embedded-postgres's internal binary resolution (which uses
 * import.meta.url and breaks on Windows inside an asar archive) by
 * resolving binary paths directly from app.asar.unpacked.
 *
 * Supports Windows (x64), Linux (x64), macOS (x64/arm64).
 */

const { spawn, execSync } = require('child_process');
const fs   = require('fs');
const path = require('path');
const net  = require('net');

// ── Platform binary resolution ────────────────────────────────────────────────

const PLATFORM_PKG = {
  win32:  '@embedded-postgres/windows-x64',
  linux:  '@embedded-postgres/linux-x64',
  darwin: process.arch === 'arm64'
    ? '@embedded-postgres/darwin-arm64'
    : '@embedded-postgres/darwin-x64',
}[process.platform];

const BIN_EXT = process.platform === 'win32' ? '.exe' : '';

// Cap first-launch cluster creation so a blocked initdb fails loudly instead of
// hanging the splash screen indefinitely.
const INITDB_TIMEOUT_MS = 120_000;

function resolveBinDirs(resourcesPath, isPackaged) {
  if (isPackaged) {
    return [
      // Primary path: copied as a direct extraResource during packaging. This
      // avoids any dependency on ASAR unpack behavior for native executables.
      path.join(resourcesPath, 'postgres', 'bin'),
      // Backward-compatible path used by existing 1.x installers.
      path.join(resourcesPath, 'app.asar.unpacked', 'node_modules', PLATFORM_PKG, 'native', 'bin'),
      // Fallback for unpacked/no-ASAR package layouts.
      path.join(resourcesPath, 'node_modules', PLATFORM_PKG, 'native', 'bin'),
    ];
  }

  return [
    path.join(__dirname, '..', 'build', 'postgres', 'bin'),
    path.join(__dirname, '..', 'node_modules', PLATFORM_PKG, 'native', 'bin'),
  ];
}

function getBinPaths(resourcesPath, isPackaged) {
  const searched = resolveBinDirs(resourcesPath, isPackaged);
  const pathsFor = (binDir) => ({
    initdb: path.join(binDir, `initdb${BIN_EXT}`),
    postgres: path.join(binDir, `postgres${BIN_EXT}`),
    pg_ctl: path.join(binDir, `pg_ctl${BIN_EXT}`),
    binDir,
  });

  for (const binDir of searched) {
    const candidate = pathsFor(binDir);
    if (
      fs.existsSync(candidate.initdb) &&
      fs.existsSync(candidate.postgres) &&
      fs.existsSync(candidate.pg_ctl)
    ) {
      return { ...candidate, searched };
    }
  }

  return { ...pathsFor(searched[0]), searched };
}

// ── Port availability ─────────────────────────────────────────────────────────

function isPortFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.once('listening', () => { s.close(); resolve(true); });
    s.listen(port, '127.0.0.1');
  });
}

// ── PostgresManager ───────────────────────────────────────────────────────────

class PostgresManager {
  /**
   * @param {object} opts
   * @param {string} opts.dataDir       — path to pgdata directory
   * @param {string} opts.resourcesPath — Electron process.resourcesPath
   * @param {boolean} opts.isPackaged   — app.isPackaged
   * @param {number}  [opts.port]       — default 5433
   * @param {string}  [opts.user]       — default 'kobeos'
   * @param {string}  [opts.password]   — default 'kobeos_live'
   * @param {string}  [opts.database]   — default 'kobeos'
   */
  constructor(opts) {
    this.dataDir       = opts.dataDir;
    this.resourcesPath = opts.resourcesPath;
    this.isPackaged    = opts.isPackaged;
    this.port          = opts.port     || 5433;
    this.user          = opts.user     || 'kobeos';
    this.password      = opts.password || 'kobeos_live';
    this.database      = opts.database || 'kobeos';
    this._process      = null;
    this._bins         = null;
    this._windowsStarted = false;
    this._windowsStop = null;
  }

  // ── Validation ──────────────────────────────────────────────────────────────

  validate() {
    if (!PLATFORM_PKG) {
      throw new Error(`Unsupported platform: ${process.platform}`);
    }
    const bins = getBinPaths(this.resourcesPath, this.isPackaged);
    const missing = ['initdb', 'postgres', 'pg_ctl'].filter((name) => !fs.existsSync(bins[name]));
    if (missing.length > 0) {
      const isRunnerBuild = /[\\/]actions-runner[\\/]/i.test(this.resourcesPath);
      throw new Error(
        `Embedded PostgreSQL is incomplete (missing: ${missing.join(', ')}).\n` +
        `Platform package: ${PLATFORM_PKG}\n` +
        `Searched:\n${bins.searched.map((dir) => `  ${dir}`).join('\n')}\n\n` +
        (isRunnerBuild
          ? `This KobeOS copy is running from a GitHub runner build folder that is incomplete or was cleaned. ` +
            `Close it and launch the installed KobeOS application instead.`
          : `Reinstall KobeOS using the latest installer. Your business data in the KobeOS user-data folder will be preserved.`)
      );
    }
    this._bins = bins;
    console.log(`[pg-bootstrap] Binaries resolved: ${bins.binDir}`);
    return bins;
  }

  // ── initdb ──────────────────────────────────────────────────────────────────

  async initialise() {
    const bins = this._bins || this.validate();
    const pgVersionFile = path.join(this.dataDir, 'PG_VERSION');
    if (fs.existsSync(pgVersionFile)) {
      console.log('[pg-bootstrap] Data directory already initialised — skipping initdb');
      return;
    }

    fs.mkdirSync(this.dataDir, { recursive: true });

    // Write password file for --pwfile
    const pwFile = path.join(this.dataDir, '..', '.pgpass_init');
    fs.writeFileSync(pwFile, this.password + '\n', { mode: 0o600 });

    console.log('[pg-bootstrap] Running initdb...');
    await new Promise((resolve, reject) => {
      const args = [
        `--pgdata=${this.dataDir}`,
        `--auth=md5`,
        `--username=${this.user}`,
        `--pwfile=${pwFile}`,
        '--encoding=UTF8',
        '--locale=C',
        // No durable data exists yet, so skip fsync for a much faster first launch.
        '--no-sync',
      ];
      const env = { ...process.env, LC_MESSAGES: 'C' };
      const proc = spawn(bins.initdb, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });

      let settled = false;
      let lastErr = '';
      const finish = (fn, arg) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { fs.unlinkSync(pwFile); } catch { /* ignore */ }
        fn(arg);
      };

      // Without this, a blocked/stalled initdb (e.g. antivirus quarantine, no
      // write permission) hangs the splash forever instead of reporting an error.
      const timer = setTimeout(() => {
        try { proc.kill('SIGKILL'); } catch { /* ignore */ }
        finish(reject, new Error(
          `initdb timed out after ${INITDB_TIMEOUT_MS / 1000}s — the database could not be created.\n` +
          `This is usually antivirus blocking the bundled PostgreSQL, running the app as Administrator, ` +
          `or no write access to:\n  ${this.dataDir}\n` +
          (lastErr ? `Last initdb output: ${lastErr}` : '')
        ));
      }, INITDB_TIMEOUT_MS);

      proc.stdout.on('data', (d) => console.log('[initdb]', d.toString().trim()));
      proc.stderr.on('data', (d) => {
        lastErr = d.toString().trim();
        console.error('[initdb]', lastErr);
      });
      proc.on('close', (code) => {
        if (code === 0) finish(resolve);
        else finish(reject, new Error(`initdb exited with code ${code}${lastErr ? ` — ${lastErr}` : ''}`));
      });
      proc.on('error', (err) => finish(reject, err));
    });

    console.log('[pg-bootstrap] initdb complete');
  }

  // ── start ───────────────────────────────────────────────────────────────────

  async _runWindowsPgCtl(args, timeout) {
    const bins = this._bins || this.validate();
    await new Promise((resolve, reject) => {
      const child = spawn(bins.pg_ctl, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout,
        env: { ...process.env, LC_MESSAGES: 'C' },
      });
      let details = '';
      const collect = (chunk) => { details = (details + chunk.toString()).slice(-4096); };
      child.stdout.on('data', collect);
      child.stderr.on('data', collect);
      const closePipes = () => {
        child.stdout.destroy();
        child.stderr.destroy();
      };
      child.once('error', (error) => {
        closePipes();
        reject(error);
      });
      // pg_ctl waits for the server itself. On Windows a surviving
      // descendant may keep a stdio handle open; waiting on 'close' would
      // leave the splash up until the child-process timeout on every boot.
      child.once('exit', (code, signal) => setImmediate(() => {
        closePipes();
        if (code === 0) {
          resolve();
        } else {
          const output = details.trim();
          reject(new Error(`PostgreSQL control command failed (${code ?? signal ?? 'unknown'}).${output ? '\n' + output : ''}`));
        }
      }));
    });
  }

  async _startWindows() {
    if (this._windowsStarted) return;
    if (!await isPortFree(this.port)) {
      throw new Error(`The KobeOS database port ${this.port} is already in use. Close any other KobeOS session and try again.`);
    }

    // pg_ctl starts PostgreSQL with a restricted Windows token. Launching
    // postgres.exe directly inherits the installer's elevated token, which
    // PostgreSQL correctly refuses. Do not remove the cluster's lock file.
    const logFile = path.join(this.dataDir, 'kobeos-postgres.log');
    await this._runWindowsPgCtl([
      'start', '-D', this.dataDir, '-l', logFile, '-w', '-t', '60',
      '-o', `-p ${this.port} -c listen_addresses=127.0.0.1 -c logging_collector=off`,
    ], 65_000);
    this._windowsStarted = true;
    try {
      await this._waitForReady();
    } catch (error) {
      await this.stop().catch(() => {});
      throw error;
    }
    console.log(`[pg-bootstrap] PostgreSQL ready on 127.0.0.1:${this.port}`);
  }

  async start() {
    if (process.platform === 'win32') return this._startWindows();
    const bins = this._bins || this.validate();

    // Remove stale postmaster.pid
    const pidFile = path.join(this.dataDir, 'postmaster.pid');
    if (fs.existsSync(pidFile)) {
      try { fs.unlinkSync(pidFile); } catch { /* ignore */ }
    }

    // Clean stale shared memory on Linux
    if (process.platform === 'linux') {
      try {
        execSync("ipcs -m | awk 'NR>3 && $6==0 {print $2}' | xargs -r ipcrm -m", { stdio: 'ignore' });
        execSync("ipcs -s | awk 'NR>3 && $6==0 {print $2}' | xargs -r ipcrm -s", { stdio: 'ignore' });
      } catch { /* ignore */ }
    }

    // Check port
    const portFree = await isPortFree(this.port);
    if (!portFree) {
      console.log(`[pg-bootstrap] Port ${this.port} already in use — assuming postgres is running`);
      return;
    }

    console.log(`[pg-bootstrap] Starting postgres on port ${this.port}...`);
    await new Promise((resolve, reject) => {
      const args = [
        '-D', this.dataDir,
        '-p', String(this.port),
        '-c', 'listen_addresses=127.0.0.1',
        '-c', 'log_destination=stderr',
        '-c', 'logging_collector=off',
      ];
      const env = { ...process.env, LC_MESSAGES: 'C' };
      this._process = spawn(bins.postgres, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });

      let started = false;
      const onData = (d) => {
        const msg = d.toString();
        console.log('[postgres]', msg.trim());
        if (!started && (msg.includes('database system is ready') || msg.includes('ready to accept connections'))) {
          started = true;
          resolve();
        }
      };

      this._process.stdout.on('data', onData);
      this._process.stderr.on('data', onData);
      this._process.on('error', reject);
      this._process.on('close', (code) => {
        if (!started) reject(new Error(`postgres exited early with code ${code}`));
      });

      // Hard cap so a silent postgres (no log lines at all) doesn't hang the
      // splash forever. We reject — never resolve blindly — because resolving
      // on a not-actually-running postgres just pushes the failure into
      // createDatabase and gives the user the "database system is starting up"
      // dialog instead of a clear root cause.
      setTimeout(() => {
        if (!started) {
          started = true;
          reject(new Error('postgres did not log "ready" within 60s — check antivirus quarantine or write permissions on the data directory'));
        }
      }, 60_000);
    });

    // The "ready" log line means the postmaster is up, but the default
    // `postgres` database may still return 57P03 ("the database system is
    // starting up") for a moment longer. Probe with SELECT 1 until it
    // succeeds, so subsequent createDatabase + Nest startup connect cleanly.
    await this._waitForReady();
    console.log(`[pg-bootstrap] PostgreSQL ready on 127.0.0.1:${this.port}`);
  }

  /**
   * Poll the cluster with SELECT 1 against the default `postgres` database
   * until it returns success or the deadline expires. Swallows the transient
   * 57P03 / ECONNREFUSED that fire while the cluster is in its startup phase.
   */
  async _waitForReady(timeoutMs = 30_000) {
    const { Client } = require('pg');
    const deadline = Date.now() + timeoutMs;
    let lastErr;
    while (Date.now() < deadline) {
      const client = new Client({
        host: '127.0.0.1',
        port: this.port,
        user: this.user,
        password: this.password,
        database: 'postgres',
        connectionTimeoutMillis: 2_000,
      });
      try {
        await client.connect();
        await client.query('SELECT 1');
        await client.end();
        return;
      } catch (err) {
        lastErr = err;
        try { await client.end(); } catch { /* ignore */ }
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    throw new Error(`PostgreSQL never became ready (last error: ${lastErr ? lastErr.message : 'unknown'})`);
  }

  // ── createDatabase ──────────────────────────────────────────────────────────

  async createDatabase() {
    // Use node-postgres to create the database if it doesn't exist. Retry
    // around 57P03 ("the database system is starting up") for callers that
    // skipped start() — start() already waits for readiness, so a single
    // attempt is almost always enough here.
    const { Client } = require('pg');
    const deadline = Date.now() + 30_000;
    let lastErr;
    while (Date.now() < deadline) {
      const client = new Client({
        host:     '127.0.0.1',
        port:     this.port,
        user:     this.user,
        password: this.password,
        database: 'postgres', // connect to default db first
        connectionTimeoutMillis: 2_000,
      });
      try {
        await client.connect();
        const res = await client.query(
          `SELECT 1 FROM pg_database WHERE datname = $1`, [this.database]
        );
        if (res.rowCount === 0) {
          await client.query(`CREATE DATABASE "${this.database}"`);
          console.log(`[pg-bootstrap] Database '${this.database}' created`);
        }
        await client.end();
        return;
      } catch (err) {
        lastErr = err;
        try { await client.end(); } catch { /* ignore */ }
        const transient = err && (err.code === '57P03' || err.code === 'ECONNREFUSED');
        if (!transient) throw err;
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    throw lastErr || new Error('createDatabase failed: timed out waiting for postgres');
  }

  // ── stop ────────────────────────────────────────────────────────────────────

  async stop() {
    if (this._windowsStop) return this._windowsStop;
    if (this._windowsStarted) {
      this._windowsStop = this._runWindowsPgCtl([
        'stop', '-D', this.dataDir, '-m', 'fast', '-w', '-t', '30',
      ], 35_000).then(() => {
        this._windowsStarted = false;
        console.log('[pg-bootstrap] PostgreSQL stopped');
      }).finally(() => { this._windowsStop = null; });
      return this._windowsStop;
    }
    if (this._process) {
      console.log('[pg-bootstrap] Stopping postgres...');
      this._process.kill('SIGTERM');
      await new Promise((resolve) => {
        this._process.once('close', resolve);
        setTimeout(resolve, 5000); // force after 5s
      });
      this._process = null;
      console.log('[pg-bootstrap] PostgreSQL stopped');
    }
  }

  // ── connectionConfig ────────────────────────────────────────────────────────

  connectionConfig() {
    return {
      host:     '127.0.0.1',
      port:     this.port,
      user:     this.user,
      password: this.password,
      database: this.database,
    };
  }
}

module.exports = PostgresManager;
