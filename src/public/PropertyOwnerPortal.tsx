import { useState, type FormEvent } from 'react';
import { accountApiBase } from '@/lib/api';

type PropertySummary = { id: string; name: string; city?: string; type?: string };

export async function loadOwnerPortfolio(email: string, password: string, signal?: AbortSignal) {
  const request = (path: string, options: RequestInit) => fetch(`${accountApiBase()}${path}`, {
    ...options, signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
  });
  const auth = await request('/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email.trim(), password }),
  });
  if ([400, 401, 403].includes(auth.status)) throw new Error('Sign-in failed. Check your Kobe account credentials.');
  if (!auth.ok) throw new Error('Kobe Cloud is unavailable right now.');
  const session = await auth.json();
  if (typeof session.accessToken !== 'string' || !session.accessToken) {
    throw new Error('Kobe Cloud did not confirm your sign-in.');
  }
  // Do not persist this token or fall back to the desktop API/cached data.
  const portfolio = await request('/property/properties', {
    headers: { Authorization: `Bearer ${session.accessToken}` },
  });
  if (!portfolio.ok) throw new Error('Your cloud portfolio could not be loaded.');
  const data: unknown = await portfolio.json();
  if (!Array.isArray(data) || !data.every(row => row && typeof row.id === 'string' && typeof row.name === 'string')) {
    throw new Error('Kobe Cloud returned an unexpected portfolio response.');
  }
  return data.map(({ id, name, city, type }): PropertySummary => ({
    id, name, city: typeof city === 'string' ? city : undefined, type: typeof type === 'string' ? type : undefined,
  }));
}

export default function PropertyOwnerPortal() {
  const [rows, setRows] = useState<PropertySummary[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get('email') ?? '');
    const password = String(data.get('password') ?? '');
    form.reset();
    setError('');
    setBusy(true);
    try { setRows(await loadOwnerPortfolio(email, password)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not reach Kobe Cloud.'); }
    finally { setBusy(false); }
  }
  return <main className="min-h-screen bg-slate-50 p-6 text-slate-900" data-surface="light">
    <div className="mx-auto max-w-2xl space-y-5">
      <h1 className="text-2xl font-bold">Kobe Properties</h1>
      {rows === null ? <form className="grid max-w-sm gap-4" onSubmit={signIn}>
        <p>Sign in to your Kobe account to view your cloud property portfolio.</p>
        <label>Email<input className="block w-full" type="email" name="email" autoComplete="username" required /></label>
        <label>Password<input className="block w-full" type="password" name="password" autoComplete="current-password" required /></label>
        <button className="rounded-lg bg-blue-700 p-2 text-white" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form> : <>
        <button className="underline" onClick={() => setRows(null)}>Sign out</button>
        <h2 className="text-lg font-semibold">Your cloud portfolio</h2>
        <p>This online view is read-only. Use KobeOS desktop to change properties, manage tenants or collect rent.</p>
        {rows.length ? <ul className="grid gap-3 sm:grid-cols-2">{rows.map(row => <li key={row.id} className="rounded-xl border bg-white p-4"><h3 className="font-semibold">{row.name}</h3><p>{[row.city, row.type].filter(Boolean).join(' · ')}</p></li>)}</ul>
          : <p>No properties are saved in this cloud account. Local desktop records are not shown here.</p>}
      </>}
      {error && <p role="alert" className="text-rose-800">{error}</p>}
    </div>
  </main>;
}
