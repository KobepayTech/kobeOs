import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PropEasy from './PropEasy';
import { api } from '@/lib/api';

vi.mock('@/lib/api', async (original) => ({ ...await original<typeof import('@/lib/api')>(), api: vi.fn() }));
const properties = [
  { id: 'a', type: 'residential', name: 'Mlimani House' },
  { id: 'b', type: 'commercial', name: 'Upanga Corner' },
];
const units = [
  { id: 'a1', propertyId: 'a', unitNumber: 'A01', currency: 'TZS', status: 'occupied', rentAmount: 350000 },
  { id: 'b1', propertyId: 'b', unitNumber: 'B01', currency: 'USD', status: 'vacant', rentAmount: 200 },
];
const tenants = [
  { id: 'pa', unitId: 'a1', name: 'Test Occupant A', phone: '00001' },
  { id: 'pb', unitId: 'b1', name: 'Test Occupant B', phone: '00002' },
];
const testData: Record<string, object> = {
  '/property/properties': properties,
  '/property/units': units,
  '/property/tenants': tenants,
  '/property/payments': [],
};

describe('Property workspace navigation and live-record scope', () => {
  beforeEach(() => {
    vi.mocked(api).mockImplementation(async (route) => testData[route] ?? []);
  });
  afterEach(() => { cleanup(); vi.resetAllMocks(); });

  it('separates everyday sections, starts with all properties, and scopes results without writes', async () => {
    render(<PropEasy onSetup={() => {}} />);
    const area = screen.getByRole('navigation', { name: 'Property workspace' });
    expect(within(area).getByRole('button', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
    expect(within(area).getAllByRole('button').map(button => button.textContent)).toEqual(['Overview', 'Properties', 'Tenants', 'Collections']);
    expect(await screen.findByText('Multiple currencies')).toBeVisible();
    const filter = screen.getByRole('combobox', { name: 'Filter by property' });
    expect(filter).toHaveValue('');
    fireEvent.change(filter, { target: { value: 'b' } });
    expect(screen.queryByRole('heading', { name: 'Mlimani House' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Upanga Corner' })).toBeVisible();
    expect(screen.getByText('0 / 1')).toBeVisible();
    fireEvent.click(within(area).getByRole('button', { name: 'Tenants' }));
    expect(screen.getByRole('heading', { name: 'Tenants' })).toBeVisible();
    expect(screen.getByText('Test Occupant B')).toBeVisible();
    expect(screen.queryByText('Test Occupant A')).not.toBeInTheDocument();
    fireEvent.click(within(area).getByRole('button', { name: 'Collections' }));
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeVisible();
    expect(vi.mocked(api).mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
  });

  it('puts first-time setup ahead of metrics when no records have been saved', async () => {
    vi.mocked(api).mockResolvedValue([]);
    const start = vi.fn();
    render(<PropEasy onSetup={start} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set up property' }));
    expect(start).toHaveBeenCalledOnce();
    expect(screen.queryByText('Rent roll')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Set up your first property' })).toBeVisible();
  });

  it('keeps setup usable from the standalone Property web entry', async () => {
    vi.mocked(api).mockResolvedValue([]);
    render(<PropEasy />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set up property' }));
    const dialog = screen.getByRole('dialog', { name: 'Add property' });
    expect(within(dialog).getByLabelText('Property name')).toBeVisible();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close form' }));
    expect(dialog).not.toBeInTheDocument();
    expect(vi.mocked(api).mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
  });

  it('shows a load error rather than presenting empty ledger totals', async () => {
    vi.mocked(api).mockRejectedValue(new Error('Test unavailable'));
    render(<PropEasy onSetup={() => {}} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Test unavailable');
    await waitFor(() => expect(screen.queryByText('Payments recorded')).not.toBeInTheDocument());
    expect(screen.queryByRole('heading', { name: 'Set up your first property' })).not.toBeInTheDocument();
  });
});
