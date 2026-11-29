import { useEffect, useRef, useState } from 'react';
import { Camera, Smartphone } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useQRScanner } from '@/hooks/useQRScanner';
import { publicApi } from './api';

const route = '/property/collection/scanner';
const phoneKey = 'kobe-property-phone-scanner';
type Request = <T>(path: string, init?: RequestInit) => Promise<T>;

export function CashierPhonePairing({ partnerId, request, ready, onScan }: {
  partnerId: string;
  request: Request;
  ready: boolean;
  onScan: (code: string) => void;
}) {
  const key = `kobe-property-scanner:${partnerId}`;
  const [id, setId] = useState(() => localStorage.getItem(key) || '');
  const [invite, setInvite] = useState('');
  const [paired, setPaired] = useState(false);
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const onScanRef = useRef(onScan);
  useEffect(() => { onScanRef.current = onScan; }, [onScan]);

  useEffect(() => {
    if (!id || !ready || busy) return;
    let stopped = false;
    let timer: number;
    async function poll() {
      try {
        const next = await request<{ paired: boolean; expired: boolean; code: string }>(
          `${route}/pairings/${id}/next`, { method: 'POST', keepalive: true },
        );
        if (stopped) return;
        setPaired(next.paired);
        setExpired(next.expired);
        if (next.paired) setInvite('');
        setMessage('');
        if (next.code) onScanRef.current(next.code);
      } catch {
        if (!stopped) setMessage('Could not check the scanner connection.');
      }
      if (!stopped) timer = window.setTimeout(() => void poll(), 2500);
    }
    void poll();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [id, request, ready, busy]);

  async function changePairing(create: boolean) {
    setBusy(true);
    setMessage('');
    try {
      if (id) {
        await request(`${route}/pairings/${id}`, { method: 'DELETE' });
        localStorage.removeItem(key);
        setId('');
        setPaired(false);
        setInvite('');
        setExpired(false);
      }
      if (create) {
        const next = await request<{ id: string; invite: string }>(`${route}/pairings`, { method: 'POST' });
        localStorage.setItem(key, next.id);
        setId(next.id);
        setInvite(next.invite);
      }
    } catch {
      setMessage('Could not change scanner pairing. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const link = new URL(window.location.href);
  link.search = '?phone-scanner=1';
  link.hash = invite;
  return (
    <section className="mt-4 rounded-xl border border-slate-200 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-bold"><Smartphone size={16} />{paired ? 'Phone paired' : 'Use phone as scanner'}</span>
        {id && <button type="button" disabled={busy} onClick={() => void changePairing(false)} className="text-xs font-bold text-slate-700">Unpair</button>}
      </div>
      {!paired && (
        invite && !expired ? <div className="mt-3 flex flex-col items-center gap-2">
          <QRCodeSVG value={link.href} size={168} marginSize={4} />
          <p className="text-xs text-slate-600">Scan this QR with the phone's camera. The pairing link works for five minutes.</p>
        </div> : <button type="button" disabled={busy} onClick={() => void changePairing(true)} className="mt-2 text-sm font-bold text-blue-700">
          {id ? 'Show a new pairing QR' : 'Show pairing QR'}
        </button>
      )}
      {message && <p role="alert" className="mt-2 text-xs text-rose-700">{message}</p>}
    </section>
  );
}

export function PropertyPhoneScanner({ apiBase, extractCode }: {
  apiBase: string;
  extractCode: (value: string) => string;
}) {
  const [invite, setInvite] = useState(() => window.location.hash.slice(1));
  const [credential, setCredential] = useState(() => localStorage.getItem(phoneKey) || '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const { videoRef, scanning, result, error, start } = useQRScanner({ qrFallback: true });
  const sent = useRef<typeof result>(null);

  async function pair() {
    setBusy(true);
    setMessage('');
    try {
      const next = await publicApi<{ credential: string }>(`${route}/claim`, {
        method: 'POST', body: JSON.stringify({ invite }),
      }, apiBase);
      localStorage.setItem(phoneKey, next.credential);
      setCredential(next.credential);
      setInvite('');
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch {
      setMessage('Pairing link expired or could not be used. Ask the cashier for a new QR.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!result || sent.current === result || !credential || invite) return;
    sent.current = result;
    const code = extractCode(result.rawValue);
    if (!/^(?:[A-Z0-9]{8,16}|[a-f0-9]{48})$/.test(code)) {
      setMessage('This QR does not contain a property payment code.');
      return;
    }
    setBusy(true);
    void publicApi(`${route}/scans`, {
      method: 'POST', headers: { 'x-property-scanner': credential }, body: JSON.stringify({ code }),
    }, apiBase).then(
      () => setMessage('Scan sent. Check the cashier screen.'),
      () => setMessage('Scan could not be sent. Check pairing or let the cashier finish the previous scan.'),
    ).finally(() => setBusy(false));
  }, [apiBase, credential, extractCode, invite, result]);

  return (
    <main className="min-h-[100dvh] bg-slate-950 p-5 text-white">
      <div className="mx-auto max-w-md space-y-4">
        <h1 className="text-2xl font-bold">Property QR scanner</h1>
        {invite ? <button disabled={busy} onClick={() => void pair()} className="w-full rounded-xl bg-blue-600 p-3 font-bold">Pair with cashier computer</button>
          : credential ? <>
            <video ref={videoRef} playsInline muted className="aspect-square w-full rounded-xl bg-black object-cover" />
            <button disabled={busy || scanning} onClick={() => { setMessage(''); void start(); }} className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 p-3 font-bold">
              <Camera size={18} />{scanning ? 'Looking for QR' : 'Scan tenant QR'}
            </button>
          </> : <p>Scan a pairing QR on the cashier computer to connect this phone.</p>}
        {(error || message) && <p role="status" className="text-sm text-slate-200">{error || message}</p>}
      </div>
    </main>
  );
}
