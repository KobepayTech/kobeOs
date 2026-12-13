import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import WarehouseOps from './index';
import { api } from '@/lib/api';
import { ensureSession, hasStoredSession } from '@/lib/auth';

vi.mock('@/lib/auth', () => ({ ensureSession: vi.fn(), hasStoredSession: vi.fn() }));
vi.mock('@/lib/api', () => ({ api: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('shows a sign-in state for guests, and can recover after sign-in without a reload', async () => {
  vi.mocked(hasStoredSession).mockReturnValue(false);
  render(<WarehouseOps />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Sign in to KobeOS');
  expect(screen.queryByText(/No tickets/)).not.toBeInTheDocument();
  expect(api).not.toHaveBeenCalled();
  expect(ensureSession).not.toHaveBeenCalled();
  vi.mocked(hasStoredSession).mockReturnValue(true);
  vi.mocked(api).mockResolvedValue([]);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByText('No tickets in pending.')).toBeVisible();
  expect(api).toHaveBeenCalledWith('/warehouse/pick-tickets', { offlineFallback: false });
});

it('does not present a malformed backend response as an empty warehouse', async () => {
  vi.mocked(hasStoredSession).mockReturnValue(true);
  vi.mocked(api).mockResolvedValue({ bogus: true });
  render(<WarehouseOps />);
  expect(await screen.findByRole('alert')).toHaveTextContent('unexpected response');
  expect(screen.queryByText(/No tickets/)).not.toBeInTheDocument();
});
