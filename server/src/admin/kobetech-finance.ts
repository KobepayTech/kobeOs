export type Money = { currency: string; amount: string };
export type RemoteApp = 'k9' | 'kobewifi';
type Report = {
  version: 1; appId: RemoteApp; asOf: string; receipts: number;
  grossCollections: Money[]; paidSubscriptions: number; paidExpenses: Money[] | null;
};
export type RemoteSource =
  | { appId: RemoteApp; status: 'connected'; report: Report }
  | { appId: RemoteApp; status: 'not_configured' | 'unavailable' | 'stale'; report: null };

const DAY_MS = 24 * 60 * 60 * 1000;
const CURRENCIES = new Set(['TZS', 'USD', 'EUR', 'GBP', 'CNY']);
const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const positive = /^(?:0|[1-9]\d{0,19})(?:\.\d{1,2})?$/;
const record = (input: unknown): input is Record<string, unknown> =>
  typeof input === 'object' && input !== null && !Array.isArray(input);
const count = (input: unknown): input is number =>
  typeof input === 'number' && Number.isSafeInteger(input) && input >= 0;
function timestamp(input: unknown, now: number): number | null {
  if (typeof input !== 'string' || !iso.test(input)) return null;
  const value = Date.parse(input);
  if (!Number.isFinite(value) || value > now + 60_000) return null;
  return value;
}
export function parseMoney(input: unknown): Money[] | null {
  if (!Array.isArray(input) || input.length > CURRENCIES.size) return null;
  const result: Money[] = [];
  const seen = new Set<string>();
  for (const row of input) {
    if (!record(row) || typeof row.currency !== 'string' || !CURRENCIES.has(row.currency) ||
      seen.has(row.currency) || typeof row.amount !== 'string' || !positive.test(row.amount)) return null;
    const [whole, fraction = ''] = row.amount.split('.');
    result.push({ currency: row.currency, amount: whole + '.' + fraction.padEnd(2, '0') });
    seen.add(row.currency);
  }
  return result;
}

export function decodeReport(input: unknown, appId: RemoteApp, now: number): RemoteSource {
  const invalid: RemoteSource = { appId, status: 'unavailable', report: null };
  if (!record(input) || input.version !== 1 || input.appId !== appId ||
    !count(input.receipts) || !count(input.paidSubscriptions)) return invalid;
  const asOf = timestamp(input.asOf, now);
  const gross = parseMoney(input.grossCollections);
  const expenses = input.paidExpenses === null ? null : parseMoney(input.paidExpenses);
  if (asOf === null || gross === null || (input.paidExpenses !== null && expenses === null)) return invalid;
  if (now - asOf > DAY_MS) return { appId, status: 'stale', report: null };
  return { appId, status: 'connected', report: {
    version: 1, appId, asOf: new Date(asOf).toISOString(),
    receipts: input.receipts, grossCollections: gross, paidSubscriptions: input.paidSubscriptions,
    paidExpenses: expenses,
  } };
}

export function balanceSnapshot(raw: string | undefined, now: number) {
  if (!raw || raw.length > 1000) return null;
  try {
    const input = JSON.parse(raw);
    if (!record(input) || input.source !== 'merchant-dashboard') return null;
    const money = parseMoney([input]);
    const asOf = timestamp(input.asOf, now);
    if (!money || asOf === null) return null;
    return { ...money[0], source: 'merchant-dashboard' as const, asOf: new Date(asOf).toISOString(),
      status: now - asOf > DAY_MS ? 'stale' as const : 'checked' as const };
  } catch { return null; }
}

// Only deployment configuration controls these URLs; neither the UI nor a request can set them.
export function validFinanceUrl(value: string | undefined, appId: RemoteApp): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const path = appId === 'k9' ? '/api/central/v1/finance/summary' : '/api/internal/finance-report';
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.search || url.hash ||
      url.pathname !== path || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(url.hostname) ||
      !/[a-z]{2,}$/i.test(url.hostname) || /(?:^|\.)(localhost|local|internal|lan|test|invalid)$/i.test(url.hostname)) return null;
    return url;
  } catch { return null; }
}

export async function fetchFinanceReport(appId: RemoteApp, urlValue: string | undefined,
  token: string | undefined, now: number, fetcher: typeof fetch = fetch): Promise<RemoteSource> {
  const url = validFinanceUrl(urlValue, appId);
  if (!url || !token || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) return { appId, status: 'not_configured', report: null };
  const unavailable: RemoteSource = { appId, status: 'unavailable', report: null };
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 4000);
  try {
    const response = await fetcher(url, { method: 'GET', headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
      redirect: 'error', cache: 'no-store', signal: abort.signal });
    if (!response.ok || !response.headers.get('content-type')?.toLowerCase().includes('application/json') || !response.body) {
      await response.body?.cancel(); return unavailable;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let length = 0;
    let raw = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 16_384) { await reader.cancel(); return unavailable; }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
    return decodeReport(JSON.parse(raw), appId, now);
  } catch { return unavailable; }
  finally { clearTimeout(timer); }
}
