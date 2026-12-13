import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useBackendHealth } from './useBackendHealth';

vi.mock('@/lib/lan', () => ({ discoverLanBase: vi.fn(async () => null), probeBase: vi.fn(async () => false) }));

afterEach(() => vi.unstubAllGlobals());

it('keeps connectivity separate from server backlog, and retries without pretending the old count is current', async () => {
  const f = vi.fn()
    .mockResolvedValueOnce(Response.json({ status: 'ok', db: 'connected', sync: { status: 'warn', pending: 3 } }))
    .mockResolvedValueOnce(Response.json({ message: 'Not ready' }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ status: 'ok', db: 'connected', sync: { status: 'ok', pending: 0 } }));
  vi.stubGlobal('fetch', f);
  const { result } = renderHook(() => useBackendHealth());
  await waitFor(() => expect(result.current).toMatchObject({ status: 'online', sync: { status: 'warn', pending: 3 }, checking: false }));
  act(() => { result.current.retry(); result.current.retry(); });
  await waitFor(() => expect(result.current).toMatchObject({ status: 'degraded', dbConnected: false, sync: null, checking: false }));
  expect(f).toHaveBeenCalledTimes(2);
  act(() => result.current.retry());
  await waitFor(() => expect(result.current).toMatchObject({ status: 'online', sync: { pending: 0 }, checking: false }));
  expect(f).toHaveBeenCalledTimes(3);
});

it('does not report a parked-domain HTML response as an online backend', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('<main>Store</main>', { headers: { 'content-type': 'text/html' } })));
  const { result } = renderHook(() => useBackendHealth());
  await waitFor(() => expect(result.current).toMatchObject({ status: 'offline', sync: null }));
});
