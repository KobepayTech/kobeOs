import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { api } from '@/lib/api';

type SetupStatus = {
  config: { appId: string; configId: string; version: string } | null;
  connection: {
    active: boolean; displayPhone: string; expiresAt: string | null;
    credentialStatus: 'valid' | 'expiring' | 'reconnect';
  } | null;
};
type Assets = { wabaId: string; phoneId: string };
type SignupSession = { session: string; expiresAt: number };
const launchWindowMs = 8 * 60_000;
const sessionSafetyMs = 15_000;
type MetaSdk = {
  init(options: { appId: string; version: string; autoLogAppEvents: boolean; xfbml: boolean }): void;
  login(callback: (value: { authResponse?: { code?: string } }) => void, options: {
    config_id: string; response_type: 'code'; override_default_response_type: true; extras: { setup: Record<string, never> };
  }): void;
};
type MetaWindow = Window & { FB?: MetaSdk };
const platforms = new Set(['https://www.facebook.com', 'https://web.facebook.com', 'https://facebook.com']);
const numberId = /^\d{4,32}$/;
const button = 'rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50';
let loadingSdk: Promise<MetaSdk> | undefined;
function loadSdk() {
  const host = window as MetaWindow;
  if (host.FB) return Promise.resolve(host.FB);
  loadingSdk ??= new Promise<MetaSdk>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://connect.facebook.net/en_US/sdk.js';
    script.async = true;
    script.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => failed(), 10000);
    const failed = () => {
      window.clearTimeout(timer);
      script.remove(); loadingSdk = undefined; reject(new Error('Meta signup could not load. Try again.'));
    };
    script.onerror = failed;
    script.onload = () => {
      if (!host.FB) return failed();
      window.clearTimeout(timer);
      resolve(host.FB);
    };
    document.head.appendChild(script);
  });
  return loadingSdk;
}

// Treat popup payload as a hint only; the backend verifies the code, scoped
// token and relationship between the WABA and phone against Meta.
export function embeddedWhatsAppAssets(event: MessageEvent): Assets | null {
  if (!platforms.has(event.origin)) return null;
  try {
    const payload = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
    const { waba_id: wabaId, phone_number_id: phoneId } = payload?.data ?? {};
    if (payload?.type !== 'WA_EMBEDDED_SIGNUP' || payload.event !== 'FINISH' ||
        typeof wabaId !== 'string' || typeof phoneId !== 'string' ||
        !numberId.test(wabaId) || !numberId.test(phoneId)) return null;
    return { wabaId, phoneId };
  } catch { return null; }
}

function signupInterrupted(event: MessageEvent): boolean {
  if (!platforms.has(event.origin)) return false;
  try {
    const payload = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
    return payload?.type === 'WA_EMBEDDED_SIGNUP' && ['CANCEL', 'ERROR'].includes(payload.event);
  } catch { return false; }
}

export function LalaWhatsAppSetup({ hotelId }: { hotelId: string }) {
  const path = `/lala/hotels/${encodeURIComponent(hotelId)}/whatsapp`;
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [ready, setReady] = useState<{ sdk: MetaSdk } & SignupSession>();
  const [busy, setBusy] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [error, setError] = useState('');
  const [reload, retry] = useState(0);
  const attempt = useRef<{ code?: string; assets?: Assets; done?: boolean; abort: AbortController; timer: number } | null>(null);
  const allowedWeb = window.location.protocol === 'https:' &&
    !navigator.userAgent.includes('Electron');
  const stop = useCallback(() => {
    if (attempt.current) {
      clearTimeout(attempt.current.timer);
      attempt.current.abort.abort();
    }
    attempt.current = null;
  }, []);
  useEffect(() => {
    let expired = false;
    let refreshTimer: number | undefined;
    setReady(undefined);
    void (async () => {
      try {
        const data = await api<SetupStatus>(path, { offlineFallback: false, signal: AbortSignal.timeout(15_000) });
        if (expired) return;
        setStatus(data);
        if (data.config && allowedWeb) {
          const [sdk, session] = await Promise.all([
            loadSdk(),
            api<SignupSession>(`${path}/session`, { method: 'POST', offlineFallback: false, signal: AbortSignal.timeout(15_000) }),
          ]);
          if (expired) return;
          sdk.init({ appId: data.config.appId, version: data.config.version, autoLogAppEvents: false, xfbml: false });
          setReady({ sdk, ...session });
          // Keep a fresh session without opening the popup outside a click.
          refreshTimer = window.setTimeout(() => {
            if (!attempt.current) retry(r => r + 1);
          }, Math.max(0, session.expiresAt - Date.now() - launchWindowMs - sessionSafetyMs));
        }
      } catch (cause) {
        if (!expired) setError(cause instanceof Error ? cause.message : 'Could not open WhatsApp setup.');
      }
    })();
    return () => { expired = true; window.clearTimeout(refreshTimer); stop(); };
  }, [path, allowedWeb, reload, stop]);

  const restart = useCallback((message: string) => {
    stop(); setBusy(false); setFinishing(false); setError(message); setReady(undefined);
    retry(r => r + 1);
  }, [stop]);

  const finish = useCallback(async () => {
    const current = attempt.current;
    if (!current?.code || !current?.assets || !ready || current.done) return;
    current.done = true;
    setFinishing(true);
    clearTimeout(current.timer);
    try {
      const connection = await api<SetupStatus['connection']>(`${path}/connect`, {
        method: 'POST', offlineFallback: false, signal: AbortSignal.any([current.abort.signal, AbortSignal.timeout(60_000)]),
        body: JSON.stringify({ ...current.assets, code: current.code, session: ready.session }),
      });
      if (attempt.current !== current) return;
      setStatus(prev => prev ? { ...prev, connection } : prev);
      setError('');
    } catch (cause) {
      if (attempt.current === current) setError(cause instanceof Error ? cause.message : 'Meta connection failed.');
    } finally {
      if (attempt.current === current) {
        stop(); setBusy(false); setFinishing(false); setReady(undefined); retry(r => r + 1);
      }
    }
  }, [path, ready, stop]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!attempt.current || attempt.current.done) return;
      if (signupInterrupted(event)) { restart('Setup was interrupted. You can try again.'); return; }
      const assets = embeddedWhatsAppAssets(event);
      if (!assets) return;
      attempt.current.assets = assets;
      void finish();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [finish, restart]);

  const launch = () => {
    if (!ready || !status?.config || attempt.current) return;
    if (ready.expiresAt - Date.now() < launchWindowMs + sessionSafetyMs) {
      restart('Setup was refreshed. Open WhatsApp setup again when the button is ready.');
      return;
    }
    setBusy(true); setError('');
    const timer = window.setTimeout(() => {
      restart('Setup timed out. Close the Meta window if it is still open, then try again.');
    }, launchWindowMs);
    const current = { timer, abort: new AbortController(), code: undefined as string | undefined };
    attempt.current = current;
    try {
      ready.sdk.login((response) => {
        if (attempt.current !== current) return;
        const code = response?.authResponse?.code;
        if (!code) { restart('WhatsApp setup was not completed. You can try again.'); return; }
        current.code = code;
        void finish();
      }, { config_id: status.config.configId, response_type: 'code', override_default_response_type: true, extras: { setup: {} } });
    } catch {
      restart('Meta could not open the setup window. Allow pop-ups and try again.');
    }
  };

  const toggle = async () => {
    if (!status?.connection) return;
    setBusy(true); setError('');
    try {
      const connection = await api<SetupStatus['connection']>(path, {
        method: 'PATCH', offlineFallback: false, signal: AbortSignal.timeout(15_000), body: JSON.stringify({ active: !status.connection.active }),
      });
      setStatus(prev => prev ? { ...prev, connection } : prev);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update the bot.');
    } finally { setBusy(false); }
  };

  return <section className="xl:col-span-2 rounded-2xl border bg-white p-5 space-y-3">
    <h2 className="flex items-center gap-2 font-black"><MessageCircle className="h-5 w-5 text-emerald-700" />WhatsApp booking bot</h2>
    <p className="text-sm text-slate-600">Connect a dedicated business number. Lala sets up the bot for this hotel’s rooms after you authorize it in Meta.</p>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {status?.connection && <p className="text-sm font-bold">{status.connection.displayPhone} · {
      status.connection.credentialStatus === 'reconnect' ? 'Reconnect required' : status.connection.active ? 'Connected' : 'Paused'
    }</p>}
    {status?.connection?.credentialStatus === 'expiring' && <p className="text-sm text-amber-800">WhatsApp access expires {
      status.connection.expiresAt ? new Date(status.connection.expiresAt).toLocaleDateString() : 'soon'
    }. Lala tries to renew it automatically; you can reconnect now to avoid an interruption.</p>}
    {status?.connection?.credentialStatus === 'reconnect' && <p className="text-sm text-amber-800">
      The bot cannot answer messages until you reconnect this number.
    </p>}
    {status && !status.config ? <p className="text-sm text-slate-600">WhatsApp setup has not been enabled for this service yet.</p>
      : !allowedWeb ? <p className="text-sm text-slate-600">Open Lala Distribution in a secure browser to connect a number.</p>
      : <button type="button" className={button} disabled={!ready || busy} onClick={launch}>{finishing ? 'Connecting WhatsApp…' : busy ? 'Waiting for Meta…' : status?.connection ? 'Reconnect WhatsApp' : 'Create WhatsApp bot'}</button>}
    {busy && !finishing && attempt.current && <button type="button" className="rounded-xl border px-4 py-2 text-sm font-bold"
      onClick={() => restart('Setup stopped. Close the previous Meta window before you try again.')}>Stop setup</button>}
    {status?.connection && <button type="button" className="rounded-xl border px-4 py-2 text-sm font-bold" disabled={busy || (!status.connection.active &&
      (!status.config || status.connection.credentialStatus === 'reconnect'))}
      onClick={() => void toggle()}>{status.connection.active ? 'Pause bot' : 'Resume bot'}</button>}
    {error && !busy && !ready && <button type="button" className="rounded-xl border px-4 py-2 text-sm font-bold" onClick={() => { setError(''); retry(r => r + 1); }}>Retry setup</button>}
  </section>;
}
