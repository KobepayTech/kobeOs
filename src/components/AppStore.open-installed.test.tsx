import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import AppStore from './AppStore';
import { useOSStore } from '@/os/store';

const mocks = vi.hoisted(() => ({ listAppEntitlements: vi.fn(), installMarketplaceApp: vi.fn() }));
vi.mock('@/lib/appMarketplace', async original => ({ ...await original<typeof import('@/lib/appMarketplace')>(), ...mocks }));

afterEach(() => {
  cleanup();
  useOSStore.setState({ windows: [], pendingInstallAppId: null });
  useOSStore.getState().setAppEntitlements([]);
});

it('opens a module from its bundle entitlement and restores it without reinstalling', async () => {
  const now = Date.now();
  mocks.listAppEntitlements.mockResolvedValue([{
    appId: 'kobe-property', access: 'trial', installedAt: now, trialEndsAt: now + 86_400_000,
    periodEndsAt: null, daysRemaining: 1, priceTzs: 25000, priceUsd: 10,
    paymentProviders: { palmPesa: false, paypal: false },
  }]);
  const onAppOpened = vi.fn();
  render(<AppStore onAppOpened={onAppOpened} />);
  const button = await screen.findByRole('button', { name: 'Open Kobe Property' });
  fireEvent.click(button);
  const first = useOSStore.getState().windows.find(w => w.appId === 'property');
  expect(first).toBeTruthy();
  useOSStore.getState().minimizeWindow(first!.id);
  fireEvent.click(button);
  expect(useOSStore.getState().windows.filter(w => w.appId === 'property'))
    .toMatchObject([{ id: first!.id, isMinimized: false }]);
  expect(onAppOpened).toHaveBeenCalledTimes(2);
  expect(mocks.installMarketplaceApp).not.toHaveBeenCalled();
});
