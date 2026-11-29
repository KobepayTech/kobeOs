import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CashierPhonePairing, PropertyPhoneScanner } from './PropertyPhoneScanner';
import { publicApi } from './api';

vi.mock('./api', () => ({ publicApi: vi.fn() }));
vi.mock('@/hooks/useQRScanner', () => {
  const scan = { result: { rawValue: 'RNTABCD234567' }, start: vi.fn() };
  return { useQRScanner: () => scan };
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.resetAllMocks();
});

describe('Property phone scanner', () => {
  it('exchanges a one-time QR for a phone credential and relays the payment code', async () => {
    window.history.replaceState(null, '', '/?phone-scanner=1#invitation');
    vi.mocked(publicApi).mockResolvedValueOnce({ credential: 'phone-key' }).mockResolvedValueOnce({ sent: true });
    render(<PropertyPhoneScanner apiBase="https://cloud.example/api" extractCode={value => value} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pair with cashier computer' }));
    await screen.findByText('Scan sent. Check the cashier screen.');
    expect(localStorage.getItem('kobe-property-phone-scanner')).toBe('phone-key');
    expect(window.location.hash).toBe('');
    expect(publicApi).toHaveBeenNthCalledWith(2, '/property/collection/scanner/scans', {
      method: 'POST',
      headers: { 'x-property-scanner': 'phone-key' },
      body: JSON.stringify({ code: 'RNTABCD234567' }),
    }, 'https://cloud.example/api');
  });

  it('reopens a stored pairing and hands the scanned code to cashier lookup', async () => {
    localStorage.setItem('kobe-property-scanner:partner', 'existing-pair');
    const request = vi.fn().mockResolvedValue({ paired: true, expired: false, code: 'RNTABCD234567' });
    const lookup = vi.fn();
    render(<CashierPhonePairing partnerId="partner" request={request} ready onScan={lookup} />);
    await screen.findByText('Phone paired');
    await waitFor(() => expect(lookup).toHaveBeenCalledWith('RNTABCD234567'));
    expect(request).toHaveBeenCalledWith('/property/collection/scanner/pairings/existing-pair/next', expect.objectContaining({ method: 'POST' }));
  });
});
