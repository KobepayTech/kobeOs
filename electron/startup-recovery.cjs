const { setTimeout: delay } = require('node:timers/promises');

async function waitForBackend(port, timeoutMs, options = {}) {
  const fetchHealth = options.fetchHealth ?? fetch;
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const timeLeft = timeoutMs - (Date.now() - started);
      if (timeLeft <= 0) break;
      const response = await fetchHealth(`http://127.0.0.1:${port}/api/health`, {
        headers: { accept: 'application/json' }, redirect: 'error',
        signal: AbortSignal.timeout(Math.min(timeLeft, 1000)), cache: 'no-store',
      });
      if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
        const report = await response.json();
        if (report?.status === 'ok' && report?.db === 'connected') return true;
      } else if (response.body) {
        await response.body.cancel().catch(() => {});
      }
    } catch { /* The local server can still be starting. */ }
    await delay(Math.max(0, Math.min(options.intervalMs ?? 500, timeoutMs - (Date.now() - started))));
  }
  return false;
}

async function loadRendererWithRecovery(load, askToRetry) {
  while (true) {
    try {
      await load();
      return true;
    } catch (error) {
      if (!(await askToRetry(error))) return false;
    }
  }
}

module.exports = { waitForBackend, loadRendererWithRecovery };
