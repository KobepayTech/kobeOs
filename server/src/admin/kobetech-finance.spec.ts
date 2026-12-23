import { balanceSnapshot, decodeReport, fetchFinanceReport, parseMoney, validFinanceUrl } from './kobetech-finance';
const now = Date.parse('2026-12-23T13:04:00Z');
const token = 'x'.repeat(48);
const url = 'https://wifi.example.com/api/internal/finance-report';
const base = { version: 1, appId: 'kobewifi', asOf: '2026-12-23T13:03:00Z', receipts: 2,
  grossCollections: [{ currency: 'TZS', amount: '500' }], paidSubscriptions: 1, paidExpenses: null };
const response = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
describe('owner-only finance report adapter', () => {
  it('accepts only explicitly recognized fields, without provider PII', () => {
    const result = decodeReport({ ...base, phone: 'private', token: 'private' }, 'kobewifi', now);
    expect(result).toEqual({ appId: 'kobewifi', status: 'connected', report: {
      ...base, asOf: '2026-12-23T13:03:00.000Z', grossCollections: [{ currency: 'TZS', amount: '500.00' }],
    } });
  });
  it.each([{}, { version: 2 }, { appId: 'k9' }, { receipts: -1 }, { paidSubscriptions: 1.2 },
    { paidExpenses: [] as unknown[], asOf: 'bad' }, { grossCollections: [{ currency: 'XXX', amount: '100' }] },
    { grossCollections: [{ currency: 'TZS', amount: '-1' }] },
    { grossCollections: [{ currency: 'TZS', amount: '1.001' }] }])('rejects invalid data %p', patch => {
    const input = Object.keys(patch).length ? { ...base, ...patch } : patch;
    expect(decodeReport(input, 'kobewifi', now).status).toBe('unavailable');
  });
  it('distinguishes stale and future reports', () => {
    expect(decodeReport({ ...base, asOf: '2026-12-21T13:03:00Z' }, 'kobewifi', now).status).toBe('stale');
    expect(decodeReport({ ...base, asOf: '2026-12-24T13:03:00Z' }, 'kobewifi', now).status).toBe('unavailable');
  });
  it('rejects duplicate currency rows', () => expect(parseMoney([...base.grossCollections, ...base.grossCollections])).toBeNull());
  it.each(['http://wifi.example.com/api/internal/finance-report', 'https://localhost/api/internal/finance-report',
    'https://127.0.0.1/api/internal/finance-report', 'https://wifi.example.com/api/internal/finance-report?token=x',
    'https://x:y@wifi.example.com/api/internal/finance-report','https://wifi.example.com/other','https://wifi.example.com:8443/api/internal/finance-report'])
    ('rejects unsafe destinations %s', value => expect(validFinanceUrl(value, 'kobewifi')).toBeNull());
  it('does not call with absent or weak credentials', async () => {
    const fetcher = jest.fn();
    expect((await fetchFinanceReport('kobewifi', url, 'short', now, fetcher)).status).toBe('not_configured');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('requests a dedicated read-only report without following redirects', async () => {
    const fetcher = jest.fn(async () => response(base));
    expect((await fetchFinanceReport('kobewifi', url, token, now, fetcher)).status).toBe('connected');
    expect(fetcher).toHaveBeenCalledWith(new URL(url), expect.objectContaining({
      method: 'GET', redirect: 'error', cache: 'no-store', headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
    }));
  });
  it('fails closed on HTTP error, large payload or fetch error', async () => {
    for (const fetcher of [jest.fn(async () => new Response('no', { status: 403 })),
      jest.fn(async () => response({ ...base, padding: 'x'.repeat(20_000) })), jest.fn(async () => { throw new Error('private'); })]) {
      expect(await fetchFinanceReport('kobewifi', url, token, now, fetcher)).toEqual({ appId: 'kobewifi', status: 'unavailable', report: null });
    }
  });
  it('shows a checked balance separately, retaining date and currency', () => {
    const raw = JSON.stringify({ amount: '200.00', currency: 'TZS', asOf: base.asOf, source: 'merchant-dashboard' });
    expect(balanceSnapshot(raw, now)).toEqual({ amount: '200.00', currency: 'TZS', asOf: '2026-12-23T13:03:00.000Z', source: 'merchant-dashboard', status: 'checked' });
    expect(balanceSnapshot(raw, now + 2 * 86400_000)?.status).toBe('stale');
    expect(balanceSnapshot(undefined, now)).toBeNull();
    expect(balanceSnapshot('invalid', now)).toBeNull();
  });
});
