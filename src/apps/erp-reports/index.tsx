import { useEffect, useState } from 'react';
import { BarChart3, Download } from 'lucide-react';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';

type Revenue = { currency: string; revenue: number };
type Month = { period?: string; month: string; orders: number; revenueByCurrency?: Revenue[] | null };
type Report = {
  summary: { totalOrders: number; completedOrders: number; revenueByCurrency?: Revenue[] | null };
  monthly: Month[];
};

const formatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const isPeriod = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
const amounts = (rows: unknown): Revenue[] | null => Array.isArray(rows) && rows.every(
  row => row && typeof row.currency === 'string' && /^[A-Z]{3}$/.test(row.currency) && Number.isFinite(row.revenue),
) ? rows : null;

function Sales({ rows }: { rows?: Revenue[] | null }) {
  const values = amounts(rows);
  if (!values) return <span>Unavailable</span>;
  if (!values.length) return <span>No currency totals reported</span>;
  return <ul>{values.map(({ currency, revenue }) => <li key={currency}>{currency} {formatter.format(revenue)}</li>)}</ul>;
}

function monthlyCsv(rows: Month[]) {
  return [
    'Order creation month,Record type,Completed orders,Currency,Completed order sales',
    ...rows.flatMap(row => [
      `${row.period},order count,${row.orders},,`,
      ...(amounts(row.revenueByCurrency) ?? []).map(item =>
        `${row.period},sales by currency,,${item.currency},${item.revenue}`),
    ]),
  ].join('\r\n');
}

export default function ERPReports() {
  const [report, setReport] = useState<Report | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api<Report>('/erp/reports', { signal: controller.signal, offlineFallback: false })
      .then(result => {
        if (controller.signal.aborted) return;
        if (!result?.summary || !Array.isArray(result.monthly)
          || !isCount(result.summary.totalOrders) || !isCount(result.summary.completedOrders)
          || result.monthly.some(row => !row || typeof row.month !== 'string' || !isCount(row.orders))) {
          setFailed(true);
          return;
        }
        setReport(result);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [retry]);

  const monthly = report?.monthly ?? [];
  const canExport = monthly.length > 0 && monthly.every(row => isPeriod(row.period));
  const exportCsv = () => {
    if (!canExport) return;
    const url = URL.createObjectURL(new Blob([monthlyCsv(monthly)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'kobe-completed-order-activity.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  return (
    <div className="h-full bg-slate-950 text-slate-100 overflow-auto p-4 space-y-4">
      <header className="flex flex-wrap justify-between items-center gap-3">
        <h1 className="text-lg font-semibold flex items-center gap-2"><BarChart3 className="w-5 h-5 text-blue-400" /> Reports</h1>
        <Button variant="outline" size="sm" disabled={!canExport} onClick={exportCsv}>
          <Download className="w-4 h-4 mr-2" /> Export monthly order activity
        </Button>
      </header>
      {failed ? (
        <div role="alert" className="space-y-2">
          <p>Reports could not be loaded. Check your connection and sign-in, then try again.</p>
          <Button variant="outline" size="sm" onClick={() => { setFailed(false); setRetry(n => n + 1); }}>Try again</Button>
        </div>
      ) : !report ? <p role="status">Loading order activity…</p> : (
        <>
          <section aria-labelledby="order-summary" className="rounded-lg bg-slate-900 border border-slate-800 p-4">
            <h2 id="order-summary" className="font-semibold mb-3">All-time order activity</h2>
            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div><dt className="text-sm text-slate-400">Total orders</dt><dd>{formatter.format(report.summary.totalOrders)}</dd></div>
              <div><dt className="text-sm text-slate-400">Completed orders</dt><dd>{formatter.format(report.summary.completedOrders)}</dd></div>
              <div><dt className="text-sm text-slate-400">Completed order sales</dt><dd><Sales rows={report.summary.revenueByCurrency} /></dd></div>
            </dl>
          </section>
          <section aria-labelledby="monthly-orders" className="rounded-lg bg-slate-900 border border-slate-800 p-4">
            <h2 id="monthly-orders" className="font-semibold">Monthly completed orders</h2>
            <p className="text-sm text-slate-400 mb-3">Grouped by the month each order was created, not the payment or settlement date.</p>
            {monthly.length > 0 ? (
              <table className="w-full text-sm text-left">
                <thead><tr className="text-slate-400">
                  <th scope="col">Month</th><th scope="col">Completed orders</th><th scope="col">Completed order sales</th>
                </tr></thead>
                <tbody>{monthly.map((row, index) => (
                  <tr key={row.period ?? index} className="border-t border-slate-800">
                    <th scope="row" className="py-2 font-medium">{isPeriod(row.period) ? row.period : row.month}</th>
                    <td>{formatter.format(row.orders)}</td><td><Sales rows={row.revenueByCurrency} /></td>
                  </tr>
                ))}</tbody>
              </table>
            ) : <p>No monthly figures were returned.</p>}
            {monthly.length > 0 && !canExport && <p className="text-sm text-slate-400 mt-3">Export unavailable: the report did not include dated periods.</p>}
          </section>
        </>
      )}
      <section className="rounded-lg bg-slate-900 border border-slate-800 p-4">
        <h2 className="font-semibold">Financial statements unavailable here</h2>
        <p className="text-sm text-slate-400 mt-1">Order activity isn’t a profit and loss statement or balance sheet. This report doesn’t include expenses, profit, assets, liabilities or equity.</p>
      </section>
    </div>
  );
}
