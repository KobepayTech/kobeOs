const assert = require('node:assert/strict');
const { test } = require('node:test');
const { waitForBackend, loadRendererWithRecovery } = require('../electron/startup-recovery.cjs');

test('does not treat storefront HTML, stale redirects or disconnected JSON as a healthy API', async () => {
  const responses = [
    new Response('<h1>Store</h1>', {status: 200, headers: {'content-type': 'text/html'}}),
    Response.json({status: 'ok', db: 'disconnected'}),
    Response.json({status: 'ok', db: 'connected'}),
  ];
  const result = await waitForBackend(3000, 500, {
    intervalMs: 1,
    fetchHealth: async (url, options) => {
      assert.equal(url, 'http://127.0.0.1:3000/api/health');
      assert.equal(options.redirect, 'error');
      return responses.shift();
    },
  });
  assert.equal(result, true);
  assert.equal(responses.length, 0);
});

test('backend readiness stops waiting when local services remain unavailable', async () => {
  assert.equal(await waitForBackend(3000, 15, {
    intervalMs: 1, fetchHealth: async () => new Response(null, {status: 503}),
  }), false);
});

test('a failed renderer load allows a clean retry or exit rather than a black window', async () => {
  let loads = 0;
  let prompts = 0;
  const result = await loadRendererWithRecovery(async () => {
    if (++loads === 1) throw new Error('failed startup load');
  }, async error => { prompts++; assert.match(error.message, /failed startup/); return true; });
  assert.equal(result, true);
  assert.equal(loads, 2);
  assert.equal(prompts, 1);
  assert.equal(await loadRendererWithRecovery(async () => { throw Error(); }, async () => false), false);
});
