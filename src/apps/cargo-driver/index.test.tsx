import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import DriverMode from './index';
import { api } from '@/lib/api';

vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), api: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('does not substitute sample drivers or empty operational totals after a failed read', async () => {
  vi.mocked(api).mockRejectedValue(new Error('Delivery server unavailable'));
  render(<DriverMode />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Delivery server unavailable');
  expect(screen.getByText('Driver records unavailable')).toBeVisible();
  expect(screen.getByText('Shipment records unavailable')).toBeVisible();
  expect(screen.queryByText('No drivers')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Driver' })).toBeDisabled();
  expect(api).toHaveBeenCalledTimes(2);
});
