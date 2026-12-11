import '@testing-library/jest-dom/vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import Reports from './index';

vi.mock('@/lib/api', () => ({ api: vi.fn() }));
const readReport = vi.mocked(api);
const exportButton = () => screen.getByRole('button', { name: 'Export monthly order activity' });
const report = {
  summary: {
    totalOrders: 9, completedOrders: 3, totalRevenue: 6123400,
    revenueByCurrency: [{ currency: 'TZS', revenue: 6000000 }, { currency: 'USD', revenue: 123400 }],
  },
  monthly: [
    { month: 'Nov', period: '2026-11', orders: 2, revenueByCurrency: [{ currency: 'USD', revenue: 123400 }] },
    { month: 'Dec', period: '2026-12', orders: 0, revenueByCurrency: [] },
  ],
};

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('shows reported order activity only, separates currencies and exports only dated live rows', async () => {
  readReport.mockResolvedValueOnce(report);
  const blobs: Blob[] = [];
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  class TestUrl extends URL {
    static createObjectURL(blob: Blob) { blobs.push(blob); return 'blob:test'; }
    static revokeObjectURL() {}
  }
  vi.stubGlobal('URL', TestUrl);
  render(<Reports />);
  expect(exportButton()).toBeDisabled();
  const summary = await screen.findByRole('region', { name: 'All-time order activity' });
  expect(within(summary).getByText('TZS 6,000,000')).toBeInTheDocument();
  expect(within(summary).getByText('USD 123,400')).toBeInTheDocument();
  expect(screen.queryByText(/6,123,400|3,200,000|28.4%/)).not.toBeInTheDocument();
  expect(screen.getByText('Financial statements unavailable here')).toBeInTheDocument();
  expect(readReport).toHaveBeenCalledWith('/erp/reports', expect.objectContaining({ offlineFallback: false }));

  fireEvent.click(exportButton());
  expect(click).toHaveBeenCalledTimes(1);
  expect((click.mock.instances[0] as HTMLAnchorElement).download).toBe('kobe-completed-order-activity.csv');
  const csv = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsText(blobs[0]);
  });
  expect(csv).toBe([
    'Order creation month,Record type,Completed orders,Currency,Completed order sales',
    '2026-11,order count,2,,',
    '2026-11,sales by currency,,USD,123400',
    '2026-12,order count,0,,',
  ].join('\r\n'));
});

it('does not make up figures while offline, then resumes after retry', async () => {
  readReport.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(report);
  render(<Reports />);
  expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
  expect(exportButton()).toBeDisabled();
  expect(screen.queryByText(/TZS/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(exportButton()).toBeEnabled());
});

it('does not label legacy mixed-currency revenue or undated rows as exportable', async () => {
  readReport.mockResolvedValueOnce({
    summary: { totalOrders: 0, completedOrders: 0, totalRevenue: 900 },
    monthly: [{ month: 'Nov', revenue: 900, orders: 0 }],
  });
  await act(async () => { render(<Reports />); });
  expect(screen.getAllByText('Unavailable')).toHaveLength(2);
  expect(screen.queryByText(/900/)).not.toBeInTheDocument();
  expect(exportButton()).toBeDisabled();
  expect(screen.getByText(/did not include dated periods/)).toBeInTheDocument();
});
