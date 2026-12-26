import { useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';

export function printRentOrderSlip(slip: HTMLElement) {
  const frame = document.createElement('iframe');
  frame.title = 'Rent collection slip print preview';
  frame.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;opacity:0;border:0';
  document.body.append(frame);
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) {
    frame.remove();
    throw new Error('Could not open the print preview.');
  }
  doc.title = 'Rent collection slip';
  const style = doc.createElement('style');
  style.textContent = 'body{font:14px system-ui;color:#111;padding:20px} article{border:1px solid #111;padding:16px;max-width:430px} p{margin:8px 0} strong{font:700 20px monospace}';
  doc.head.append(style);
  doc.body.append(slip.cloneNode(true));
  // Browsers emit afterprint even on Cancel. Cleanup is not confirmation.
  win.addEventListener('afterprint', () => frame.remove(), { once: true });
  window.setTimeout(() => frame.remove(), 120_000);
  try { win.focus(); win.print(); }
  catch (error) { frame.remove(); throw error; }
}

interface Props {
  code: string;
  tenant: string;
  unit: string;
  invoiceReference: string;
  qrValue: string;
  active: boolean;
  onConfirm: () => Promise<void>;
  print?: (slip: HTMLElement) => void;
}

/** A slip tells the cashier which invoice to retrieve, never the rent amount. */
export default function PrintRentOrderControl({ code, tenant, unit, invoiceReference, qrValue, active, onConfirm, print = printRentOrderSlip }: Props) {
  const [open, setOpen] = useState(false);
  const [askedForPrint, setAskedForPrint] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const slip = useRef<HTMLElement>(null);

  const printNow = () => {
    if (!slip.current) return;
    try { print(slip.current); setAskedForPrint(true); setError(''); }
    catch (cause) { setError((cause as Error).message || 'Could not open printing.'); }
  };
  const confirm = async () => {
    if (busy || !askedForPrint || active) return;
    setBusy(true);
    setError('');
    try { await onConfirm(); }
    catch (cause) { setError((cause as Error).message || 'Could not activate this code.'); }
    finally { setBusy(false); }
  };

  return <section className="space-y-2 rounded-xl border border-slate-200 p-3 text-sm" aria-label="Rent collection slip">
    <p className="font-semibold">{active ? 'Code is active' : 'Code is inactive until you confirm printing'}</p>
    {!open && <button type="button" className="font-semibold text-blue-700 underline" onClick={() => { setOpen(true); setAskedForPrint(false); }}>
      Preview print slip
    </button>}
    {open && <>
      <article ref={slip} aria-label="Slip preview">
        <h3 className="font-bold">Rent collection slip</h3>
        <p>Tenant: {tenant || 'Tenant'}</p><p>Unit: {unit || '—'}</p><p>Invoice: {invoiceReference || '—'}</p>
        <strong>{code}</strong>
        <div aria-label="Cashier scan code"><QRCodeSVG value={qrValue} size={100} /></div>
      </article>
      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={busy} onClick={printNow} className="font-semibold text-blue-700 underline">Print slip</button>
        <button type="button" disabled={busy} onClick={() => { setOpen(false); setAskedForPrint(false); setError(''); }} className="text-slate-700">Close preview</button>
      </div>
      {askedForPrint && !active && <div className="space-y-2">
        <p>If you cancelled or couldn’t print, close this preview. Only confirm after the slip was printed.</p>
        <button type="button" disabled={busy} onClick={() => void confirm()} className="rounded-lg bg-blue-700 px-3 py-1.5 font-semibold text-white">
          {busy ? 'Activating…' : 'I printed the slip · Activate code'}
        </button>
      </div>}
    </>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
  </section>;
}
