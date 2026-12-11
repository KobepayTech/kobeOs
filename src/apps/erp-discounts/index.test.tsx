import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Discounts from './index';
import { api } from '@/lib/api';

vi.mock('@/lib/api', () => ({ api: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('shows unavailable metrics and disables creation when a real read failed', async () => {
  vi.mocked(api).mockRejectedValue(new Error('Discounts service unavailable'));
  render(<Discounts />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Discounts service unavailable');
  expect(screen.getByRole('button', { name: 'Add Rule' })).toBeDisabled();
  expect(screen.queryByText('TSh -1.2M')).not.toBeInTheDocument();
  expect(screen.queryByText('+18%')).not.toBeInTheDocument();
  expect(within(screen.getByText('Active Discounts').parentElement!).getByText('—')).toBeVisible();
  expect(api).toHaveBeenCalledWith('/discounts/rules', { offlineFallback: false });
});

it('counts actual current rules and coupon usage without inventing financial metrics', async () => {
  vi.mocked(api).mockImplementation(async path => path.endsWith('/rules') ? [
    { id: 'one', name: 'Verified fixture rule', type: 'Percentage', value: '5', status: 'Active' },
    { id: 'two', name: 'Expired fixture rule', type: 'Percentage', value: '5', status: 'Expired' },
  ] : path.endsWith('/coupons') ? [
    { id: 'coupon', code: 'SAMPLE5', type: 'Percentage', value: '5', usageCount: 3, usageLimit: 5, active: true },
  ] : []);
  render(<Discounts />);
  expect(await screen.findByText('Verified fixture rule')).toBeVisible();
  expect(within(screen.getByText('Active Discounts').parentElement!).getByText('1')).toBeVisible();
  expect(screen.getByText('3 reported redemptions')).toBeVisible();
  expect(screen.getAllByText('Not reported by this service')).toHaveLength(2);
});
