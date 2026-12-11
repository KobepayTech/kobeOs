import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { useOSStore } from '@/os/store';
import SubscriptionsWindow from './index';

vi.mock('@/lib/api', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/api')>(),
  api: vi.fn(),
}));

const billing = {
  trialDays: 14, periodDays: 30, priceTzs: 25000, priceUsd: 10,
  paymentMethods: { palmPesa: 'configured', paypal: 'test' },
};
const fakeLicense = {
  introductoryTrialDays: 7, periodDays: 30, priceTzs: { trial: 2000, pro: 10000 },
  paymentMethod: 'unavailable',
  current: { plan: 'trial', status: 'active', introductoryTrial: true, expiresAt: 1797134400000 },
};
const appRows = [
  { moduleId: 'kobe-hotel', name: 'Kobe Hotels', access: 'trial', daysRemaining: 8 },
  { moduleId: 'kobe-games', name: 'Kobe Games', access: 'none', daysRemaining: 0 },
  { moduleId: 'kobe-retail', name: 'Kobe Retail', access: 'pending', daysRemaining: 0 },
];

describe('Subscriptions and payments', () => {
  beforeEach(() => {
    vi.mocked(api).mockImplementation(async (route) => route === '/app-marketplace/modules' ? appRows :
      route === '/license/billing' ? fakeLicense : billing);
  });
  afterEach(() => {
    vi.resetAllMocks();
    vi.unstubAllGlobals();
  });

  it('distinguishes the hosted free trial, paid periods, installed modules and configuration states', async () => {
    render(<SubscriptionsWindow />);
    expect(await screen.findByText('KobeOS introductory trial')).toBeVisible();
    expect(screen.getByText(/Trial plan: 2,000 TZS/)).toBeVisible();
    expect(await screen.findByText(/14-day trial, then 25,000 TZS or 10 USD/)).toBeVisible();
    expect(screen.getByText('Kobe Hotels')).toBeVisible();
    expect(screen.getByText('8 days left')).toBeVisible();
    expect(screen.getByText('Payment pending')).toBeVisible();
    expect(screen.queryByText('Kobe Games')).not.toBeInTheDocument();
    const payments = screen.getByRole('region', { name: 'Payment methods' });
    expect(within(payments).getByText('Configured')).toBeVisible();
    expect(within(payments).getByText('Test mode')).toBeVisible();
    expect(within(payments).getByText('Unavailable')).toBeVisible();
    expect(api).toHaveBeenCalledTimes(3);
    expect(vi.mocked(api).mock.calls.every(([, options]) => !options?.method && options?.offlineFallback === false)).toBe(true);
  });

  it('keeps the desktop OS license separate from modules and opens the existing App Store', async () => {
    vi.stubGlobal('kobeOS', { runtime: {} });
    const previous = useOSStore.getState().launchApp;
    const launchApp = vi.fn();
    useOSStore.setState({ launchApp });
    try {
      render(<SubscriptionsWindow />);
      expect(screen.getByText('Desktop edition')).toBeVisible();
      expect(await screen.findByText('Kobe Hotels')).toBeVisible();
      expect(vi.mocked(api).mock.calls.some(([url]) => url === '/license/billing')).toBe(false);
      fireEvent.click(screen.getByRole('button', { name: 'Open App Store' }));
      expect(launchApp).toHaveBeenCalledWith('package-manager');
    } finally { useOSStore.setState({ launchApp: previous }); }
  });

  it('marks information unverified if offline or malformed and refresh can recover', async () => {
    vi.mocked(api).mockResolvedValue(null);
    render(<SubscriptionsWindow />);
    expect(await screen.findByText(/couldn’t be verified/)).toBeVisible();
    expect(screen.getAllByText('Not verified')).toHaveLength(3);
    expect(screen.queryByText(/25,000 TZS/)).not.toBeInTheDocument();
    vi.mocked(api).mockImplementation(async (route) => route === '/app-marketplace/modules' ? appRows :
      route === '/license/billing' ? fakeLicense : billing);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(screen.getByText('Test mode')).toBeVisible());
    expect(screen.queryByText(/couldn’t be verified/)).not.toBeInTheDocument();
  });
});
