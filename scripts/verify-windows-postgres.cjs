'use strict';

// Isolated runtime check, without the Electron installer or customer data.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Client } = require('pg');
const PostgresManager = require('../electron/pg-bootstrap.cjs');

async function main() {
  assert.equal(process.platform, 'win32');
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'pull_request');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kobe-db-smoke-'));
  const resourcesPath = path.join(root, 'resources');
  const source = path.join(process.env.NODE_PATH, '@embedded-postgres', 'windows-x64', 'native');
  fs.cpSync(source, path.join(resourcesPath, 'postgres'), { recursive: true });
  const opts = {
    dataDir: path.join(root, 'pgdata'), resourcesPath, isPackaged: true,
    port: 5497, password: crypto.randomBytes(32).toString('hex'), database: 'kobe_db_smoke',
  };
  const first = new PostgresManager(opts);
  const second = new PostgresManager(opts);
  async function query(manager, text) {
    const client = new Client({ ...manager.connectionConfig(), connectionTimeoutMillis: 2000 });
    try { await client.connect(); return await client.query(text); }
    finally { await client.end(); }
  }
  async function startWithinBudget(manager) {
    const start = performance.now();
    await manager.start();
    const elapsed = Math.round(performance.now() - start);
    console.log(`Database startup took ${elapsed}ms on the Windows runner.`);
    assert.ok(elapsed < 45_000, 'KobeOS waited too long for the Windows database');
  }
  try {
    await first.initialise();
    await startWithinBudget(first);
    await first.createDatabase();
    await query(first, "CREATE TABLE smoke (id integer PRIMARY KEY); INSERT INTO smoke VALUES (1)");
    await first.stop();
    await second.initialise();
    await startWithinBudget(second);
    assert.equal((await query(second, 'SELECT id FROM smoke')).rows[0].id, 1);
    console.log('Fresh cluster, clean restart and synthetic record preservation passed.');
  } finally {
    try { await second.stop(); } finally { await first.stop(); }
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
