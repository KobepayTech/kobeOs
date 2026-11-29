import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import KobetechAdmin from './index';

vi.mock('@/lib/api', () => ({
  accountApiBase: () => 'https://api.test/api',
  getToken: () => 'test-token',
  isElectronRenderer: () => false,
  ApiError: class extends Error { constructor(public status: number, message: string) { super(message); } },
}));
vi.mock('@/lib/auth', () => ({ login: vi.fn(), logout: vi.fn() }));
vi.mock('@/os/registry', () => ({ appCatalogue: [{ id: 'cargo', name: 'Cargo' }] }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('leaves company data hidden when the cloud denies access', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ message: 'Forbidden' }, { status: 403 })));
  expect(render(<KobetechAdmin />).queryByText('Customer companies')).toBeNull();
  await screen.findByRole('alert', { name: '' });
  expect(screen.getByText('Forbidden')).toBeTruthy();
  expect(screen.queryByRole('navigation')).toBeNull();
});

it('saves a module owner and records a PalmPesa receipt through the cloud API', async () => {
  const order = { appId: 'cargo', transactionId: 'appsub_order', orderId: 'palm-order', amount: '25000', status: 'pending', recorded: false };
  const state = {
    users: { total: 1 }, companies: { total: 1 }, subscriptions: { total: 0, active: 0, trial: 0 },
    teams: [{ id: 'team', name: 'Platform', department: 'Engineering', contact: 'team@example.com' }],
    ownership: [] as { moduleId: string; teamId: string }[], services: [], modules: [], revenue: [], monthly: [],
    receipts: [] as object[], orders: [order], mobile: [], audit: [], licenses: [], palmPesaConfigured: true,
  };
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/overview')) return Response.json(state);
    if (url.endsWith('/modules/cargo/owner')) {
      expect(init.headers).toMatchObject({ Authorization: 'Bearer test-token' });
      expect(init.method).toBe('PUT');
      state.ownership = [{ moduleId: 'cargo', ...JSON.parse(String(init.body)) }];
      return Response.json(state.ownership[0]);
    }
    if (url.endsWith('/payments/appsub_order/reconcile')) {
      expect(init.method).toBe('POST');
      order.recorded = true;
      state.receipts = [{ ...order, currency: 'TZS', provider: 'palmpesa', recordedAt: '2026-11-29' }];
      return Response.json({ status: 'COMPLETED' });
    }
    throw new Error('Unexpected test request: ' + url);
  });
  vi.stubGlobal('fetch', fetcher);
  render(<KobetechAdmin />);
  fireEvent.click(await screen.findByRole('button', { name: 'Modules' }));
  fireEvent.change(screen.getByLabelText('Owner for Cargo'), { target: { value: 'team' } });
  await screen.findByText('Saved.');
  expect((screen.getByLabelText('Owner for Cargo') as HTMLSelectElement).value).toBe('team');
  fireEvent.click(screen.getByRole('button', { name: 'Revenue' }));
  fireEvent.click(screen.getByRole('button', { name: 'Check order' }));
  await screen.findByText('PalmPesa returned COMPLETED.');
  await waitFor(() => expect(screen.getByText('Receipt recorded')).toBeTruthy());
});
