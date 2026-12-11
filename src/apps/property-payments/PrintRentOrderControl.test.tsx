import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PrintRentOrderControl from './PrintRentOrderControl';

describe('Property collection slip confirmation', () => {
  afterEach(cleanup);
  const order = {
    code: 'RNT12345', tenant: 'Synthetic Tenant', unit: '101', invoiceReference: '2026-01',
    qrValue: 'https://example.test/?code=RNT12345', active: false,
  };
  it('previews the code without a rent amount, and does nothing when print is cancelled', () => {
    const onConfirm = vi.fn(async () => {});
    const print = vi.fn();
    render(<PrintRentOrderControl {...order} onConfirm={onConfirm} print={print} />);
    fireEvent.click(screen.getByRole('button', { name: 'Preview print slip' }));
    const slip = screen.getByRole('article', { name: 'Slip preview' });
    expect(within(slip).getByText('RNT12345')).toBeVisible();
    expect(slip).not.toHaveTextContent(/amount|rent due|balance|TZS/i);
    expect(screen.queryByRole('button', { name: /activate code/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Print slip' }));
    expect(print).toHaveBeenCalledWith(slip);
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByText(/code is inactive/i)).toBeVisible();
  });
  it('sends exactly one confirmation after the user explicitly says the slip printed', async () => {
    const onConfirm = vi.fn(async () => {});
    render(<PrintRentOrderControl {...order} onConfirm={onConfirm} print={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Preview print slip' }));
    fireEvent.click(screen.getByRole('button', { name: 'Print slip' }));
    fireEvent.click(screen.getByRole('button', { name: /activate code/i }));
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});
