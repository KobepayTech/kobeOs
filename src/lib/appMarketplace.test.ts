import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installMarketplaceApp, listAppEntitlements } from './appMarketplace';
import { api } from './api';

vi.mock('./api', async importOriginal => ({
  ...await importOriginal<typeof import('./api')>(),
  api: vi.fn(),
}));

const shop = { appId: 'erp-dashboard', access: 'trial' };
const currentAccount = (id: string) => localStorage.setItem('kobeos_auth_user', JSON.stringify({ id }));

describe('offline entitlement ownership', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetAllMocks();
  });

  it('preserves issued access for the same account and starts another offline account empty', async () => {
    currentAccount('alpha');
    vi.mocked(api).mockResolvedValueOnce([shop]);
    expect(await listAppEntitlements()).toEqual([shop]);
    vi.mocked(api).mockRejectedValue(new Error('offline'));
    expect(await listAppEntitlements()).toEqual([shop]);
    currentAccount('beta');
    expect(await listAppEntitlements()).toEqual([]);
  });

  it('does not apply or cache a response after the signed-in account changes', async () => {
    currentAccount('alpha');
    let finish: (value: unknown) => void = () => {};
    vi.mocked(api).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = listAppEntitlements();
    currentAccount('beta');
    finish([shop]);
    expect(await pending).toEqual([]);
    expect(localStorage.getItem('kobeos.app.entitlements.v2:beta')).toBeNull();
  });

  it('keeps a confirmed installation in its own account cache', async () => {
    currentAccount('alpha');
    vi.mocked(api).mockResolvedValueOnce(shop);
    expect(await installMarketplaceApp(shop.appId)).toEqual(shop);
    vi.mocked(api).mockRejectedValue(new Error('offline'));
    expect(await listAppEntitlements()).toEqual([shop]);
  });
});
