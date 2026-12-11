import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TrackOrderPage } from './StorefrontPages';

const result = {
  orderNumber: 'SHOP-TEST-REFERENCE',
  status: 'PENDING',
  total: '25000.0000',
  currency: 'TZS',
  paymentMethod: 'MOBILE',
  paymentState: 'PENDING',
  items: [{ productName: 'Synthetic jersey', quantity: 1, lineTotal: 25000 }],
  fulfillmentStatus: null,
};

function lookup() {
  fireEvent.change(screen.getByLabelText('Order number'), { target: { value: result.orderNumber } });
  fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '0700000001' } });
  fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
}

afterEach(() => vi.restoreAllMocks());

describe('ERP storefront order tracking', () => {
  it('shows what the provider actually verified and never claims an unpaid order is in fulfillment', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(result))
      .mockResolvedValueOnce(Response.json({ ...result, status: 'COMPLETED', paymentState: 'PAID', fulfillmentStatus: 'PREPARING' }));
    render(<TrackOrderPage slug="synthetic-shop" />);
    lookup();
    expect(await screen.findByRole('heading', { name: 'Awaiting payment' })).toBeVisible();
    const details = screen.getByRole('region', { name: 'Order status' });
    expect(within(details).queryByText(/Fulfillment:/)).not.toBeInTheDocument();
    expect(fetcher.mock.calls[0][1]).toEqual({ cache: 'no-store' });
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
    expect(await screen.findByRole('heading', { name: 'Payment verified' })).toBeVisible();
    expect(within(screen.getByRole('region', { name: 'Order status' })).getByText('Preparing')).toBeVisible();
  });

  it('reports a rejected lookup without showing a prior order', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 404 }));
    render(<TrackOrderPage slug="synthetic-shop" />);
    lookup();
    expect(await screen.findByRole('alert')).toHaveTextContent('Order not found');
    expect(screen.queryByRole('region', { name: 'Order status' })).not.toBeInTheDocument();
  });
});
