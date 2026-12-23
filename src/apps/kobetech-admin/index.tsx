import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Activity, ArrowUpRight, Building2, Code2, CreditCard, Layers, RefreshCw, Shield, Users, Wallet } from 'lucide-react';
import { accountApiBase, getToken, isElectronRenderer, ApiError } from '@/lib/api';
import { login, logout } from '@/lib/auth';
import { appCatalogue } from '@/os/registry';
import './admin.css';

type Amount = number | string;
type Team = { id: string; name: string; department: string; contact: string };
type Service = { id: string; name: string; provider: string; teamId: string; amount: Amount; currency: string; cadence: string; renewalDate: string; status: string };
type Order = { appId: string; transactionId: string; orderId: string; amount: Amount; status: string; recorded: boolean };
type Receipt = { appId: string; transactionId: string; orderId: string; amount: Amount; currency: string; provider: string; recordedAt: string };
type Company = { id: string; name: string; status: string; email: string };
type Subscription = { id: string; company: Company; plan: string; status: string; endDate: string; price: Amount; autoRenew: boolean };
type CodeItem = { title: string; url: string; detail: string };
type CodeActivity = { pulls: CodeItem[]; builds: CodeItem[]; releases: CodeItem[] };
type User = { id: string; displayName?: string; email: string; role: string };
type Overview = {
  users: { total: number };
  companies: { total: number };
  subscriptions: { total: number; active: number; trial: number };
  teams: Team[];
  services: Service[];
  ownership: { moduleId: string; teamId: string }[];
  modules: { appId: string; installed: number; paid: number; trial: number }[];
  revenue: { appId: string; provider: string; currency: string; amount: Amount; count: number }[];
  monthly: { month: string; currency: string; amount: Amount }[];
  receipts: Receipt[];
  orders: Order[];
  licenses: { id: string; userId: string; plan: string; status: string; expiresAt?: string; amountTzs: Amount }[];
  mobile: { slug: string; status: string; currentPeriodEndsAt?: string; trialEndsAt?: string; moduleEntitlements: Record<string, string> }[];
  audit: { id: string; action: string; entityType: string; entityId: string; userId: string; createdAt: string }[];
  palmPesaConfigured: boolean;
};

type FinanceMoney = { currency: string; amount: string };
type FinanceSource = { appId: 'k9' | 'kobewifi'; status: 'connected' | 'not_configured' | 'unavailable' | 'stale';
  report: { asOf: string; receipts: number; grossCollections: FinanceMoney[]; paidSubscriptions: number; paidExpenses: FinanceMoney[] | null } | null };
type Finance = {
  asOf: string;
  kobeos: { grossCollections: FinanceMoney[]; receipts: number; paidAccess: { marketplace: number; licenses: number; workspaces: number }; paidExpenses: null };
  operatingCommitments: (FinanceMoney & { cadence: string })[];
  palmPesaBalance: (FinanceMoney & { asOf: string; status: 'checked' | 'stale' }) | null;
  remoteSources: FinanceSource[];
};

const sections = [
  ['Overview', Activity], ['Modules', Layers], ['Departments', Users], ['Customers', Building2],
  ['Subscriptions', CreditCard], ['Revenue', Wallet], ['Code & releases', Code2],
] as const;
type Section = typeof sections[number][0];
const catalogue = [...appCatalogue].sort((a, b) => a.name.localeCompare(b.name));
const repository = 'https://github.com/KobepayTech/kobeOs';
const cloudPanel = 'https://kobeos-app.pages.dev/kobetech-admin';
const money = (value: Amount, currency: string) => new Intl.NumberFormat('en-TZ', { style: 'currency', currency }).format(Number(value));
const date = (value?: string) => value ? new Intl.DateTimeFormat('en-TZ', { dateStyle: 'medium', timeZone: 'Africa/Dar_es_Salaam' }).format(new Date(value)) : '—';
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const productNames: Record<string, string> = { 'mobile-workspace': 'Mobile workspace', 'kobeos-license': 'KobeOS license' };
const moduleName = (id: string) => productNames[id] ?? catalogue.find(item => item.id === id)?.name ?? id;

async function request<T>(path: string, method = 'GET', body?: object): Promise<T> {
  const token = getToken();
  const response = await fetch(accountApiBase() + '/kobetech' + path, {
    method,
    cache: 'no-store',
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body && JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, String(payload?.message ?? response.statusText), payload);
  return payload as T;
}

function Table({ title, columns, children }: { title: string; columns: string[]; children: ReactNode }) {
  return <section className="kt-card"><h2>{title}</h2><div className="kt-scroll"><table>
    <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
    <tbody>{children}</tbody>
  </table></div></section>;
}

function Empty({ columns, children }: { columns: number; children: ReactNode }) {
  return <tr><td colSpan={columns} className="kt-empty">{children}</td></tr>;
}

function Row({ cells }: { cells: ReactNode[] }) {
  return <tr>{cells.map((cell, index) => <td key={index}>{cell}</td>)}</tr>;
}

function TeamOptions({ teams }: { teams: Team[] }) {
  return <>{teams.map(team => <option key={team.id} value={team.id}>{team.department} / {team.name}</option>)}</>;
}

const financeAmounts = (items: FinanceMoney[] | null) =>
  items === null ? 'Not measured' : items.map(item => money(item.amount, item.currency)).join(' · ') || 'No confirmed receipts';
const financeTime = (value: string) => new Intl.DateTimeFormat('en-TZ', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Dar_es_Salaam',
}).format(new Date(value)) + ' EAT';

function FinancePanel({ finance }: { finance?: Finance | null }) {
  if (!finance) return <section className="kt-card"><h2>KobeTech finance</h2>
    <p>{finance === null ? 'The consolidated finance report is unavailable. This does not mean zero revenue.' : 'Loading consolidated finance…'}</p>
  </section>;
  return <>
    <section className="kt-card"><h2>KobeTech finance</h2><p>Reports as of {financeTime(finance.asOf)}. Gross receipts and active subscriptions are separate measures. Currencies are not combined.</p>
      <div className="kt-totals"><strong>{finance.palmPesaBalance ? money(finance.palmPesaBalance.amount, finance.palmPesaBalance.currency) : 'Not checked'}</strong></div>
      <p>PalmPesa available balance: {finance.palmPesaBalance ? (finance.palmPesaBalance.status === 'stale' ? 'Stale dashboard observation' : 'Checked dashboard observation') + ' · ' + financeTime(finance.palmPesaBalance.asOf) : 'No verified balance observation configured'}. Not a live provider feed or additional revenue.</p>
    </section>
    <Table title="Business finance by product" columns={['Product', 'Source status', 'Gross collections', 'Receipts', 'Paid access', 'Paid expenses']}>
      <Row cells={['KobeOS', 'Local ledger · ' + financeTime(finance.asOf), financeAmounts(finance.kobeos.grossCollections), finance.kobeos.receipts,
        finance.kobeos.paidAccess.licenses + ' licenses · ' + finance.kobeos.paidAccess.workspaces + ' workspaces · ' + finance.kobeos.paidAccess.marketplace + ' app entitlements', 'Not measured']} />
      {finance.remoteSources.map(source => <Row key={source.appId} cells={[
        source.appId === 'k9' ? 'K9' : 'KobeWiFi',
        source.report ? 'Connected · ' + financeTime(source.report.asOf) : source.status.replace('_', ' '),
        source.report ? financeAmounts(source.report.grossCollections) : 'Unknown',
        source.report?.receipts ?? 'Unknown', source.report?.paidSubscriptions ?? 'Unknown',
        source.report ? financeAmounts(source.report.paidExpenses) : 'Unknown',
      ]} />)}
    </Table>
    <Table title="Active operating commitments (not confirmed paid expenses)" columns={['Currency', 'Billing cycle', 'Committed amount']}>
      {finance.operatingCommitments.map(item => <Row key={item.currency + item.cadence} cells={[item.currency, item.cadence, money(item.amount, item.currency)]} />)}
      {!finance.operatingCommitments.length && <Empty columns={3}>No active operating commitments recorded.</Empty>}
    </Table>
    <p>Other standalone products have no connected finance feed yet. Their revenue and usage are unknown, not zero.</p>
  </>;
}

function Panel() {
  const [section, setSection] = useState<Section>('Overview');
  const [data, setData] = useState<Overview>();
  const [finance, setFinance] = useState<Finance | null>();
  const [authenticated, setAuthenticated] = useState(Boolean(getToken()));
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [team, setTeam] = useState<Team>();
  const [service, setService] = useState<Service>();
  const [page, setPage] = useState(1);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [code, setCode] = useState<CodeActivity>();
  const [users, setUsers] = useState<User[]>([]);

  const refresh = useCallback(async () => {
    const overview = await request<Overview>('/overview');
    setData(overview);
    if (section === 'Overview' || section === 'Revenue') {
      setFinance(undefined);
      try { setFinance(await request<Finance>('/finance')); }
      catch (cause) {
        setFinance(null);
        if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) throw cause;
      }
    }
    if (section === 'Customers') {
      const [accounts, customers] = await Promise.all([request<User[]>('/users?page=' + page), request<Company[]>('/companies?page=' + page)]);
      setUsers(accounts);
      setCompanies(customers);
    }
    if (section === 'Code & releases') setCode(await request<CodeActivity>('/code'));
    if (section === 'Subscriptions') setSubscriptions(await request<Subscription[]>('/subscriptions?page=' + page));
  }, [section, page]);

  const handleError = useCallback((cause: unknown) => {
    if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) {
      setData(undefined);
      setFinance(undefined);
      if (cause.status === 401) setAuthenticated(false);
    }
    setError(message(cause));
  }, []);

  useEffect(() => {
    if (authenticated) void refresh().catch(handleError);
  }, [authenticated, refresh, handleError]);

  async function action(path: string, method: string, payload?: object) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await request<{ status?: string }>(path, method, payload);
      await refresh();
      setNotice(path.endsWith('/reconcile') ? 'PalmPesa returned ' + result.status + '.' : 'Saved.');
      return true;
    } catch (cause) {
      handleError(cause);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await login(String(values.get('identifier')), String(values.get('password')));
      setAuthenticated(true);
    } catch (cause) {
      handleError(cause);
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    await logout();
    setData(undefined);
    setFinance(undefined);
    setAuthenticated(false);
    setError('');
    setNotice('');
  }

  if (!authenticated || !data) return <div className="kt-shell kt-lock">
    <section className="kt-card"><Shield size={28} /><h1>Kobetech Super Admin</h1>
      {error && <p role="alert" className="kt-error">{error}</p>}
      {!authenticated ? <form onSubmit={signIn} className="kt-form">
        <label>Admin email or phone<input name="identifier" autoComplete="username" required /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        <button disabled={busy} className="kt-primary">{busy ? 'Signing in…' : 'Sign in'}</button>
      </form> : <><p>{error ? 'Use an authorized Kobetech account.' : 'Loading the cloud dashboard…'}</p>
        <div className="kt-actions">{error && <button onClick={() => { setError(''); void refresh().catch(handleError); }}>Retry</button>}
          <button onClick={() => void signOut()}>Sign out</button></div></>}
    </section>
  </div>;

  const assignedTeams = new Map(data.ownership.map(owner => [owner.moduleId, owner.teamId]));
  const teamNames = new Map(data.teams.map(item => [item.id, item.name]));
  const metrics = new Map(data.modules.map(item => [item.appId, item]));
  const totals = new Map<string, number>();
  for (const item of data.revenue) totals.set(item.currency, (totals.get(item.currency) ?? 0) + Number(item.amount));
  const monthlyMax = new Map<string, number>();
  for (const item of data.monthly) {
    monthlyMax.set(item.currency, Math.max(monthlyMax.get(item.currency) ?? 1, Number(item.amount)));
  }
  const currentModules = catalogue.filter(item => (item.name + ' ' + item.id + ' ' + (teamNames.get(assignedTeams.get(item.id) ?? '') ?? '')).toLowerCase().includes(search.trim().toLowerCase()));

  function saveTeam(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    void action('/teams' + (team ? '/' + team.id : ''), team ? 'PUT' : 'POST', Object.fromEntries(new FormData(form)))
      .then(ok => { if (ok) { form.reset(); setTeam(undefined); } });
  }

  function saveService(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    void action('/services' + (service ? '/' + service.id : ''), service ? 'PUT' : 'POST', { ...values, amount: Number(values.amount) })
      .then(ok => { if (ok) { form.reset(); setService(undefined); } });
  }

  const pagination = <div className="kt-actions">
    <button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
    <span>Page {page}</span>
    <button disabled={page * 50 >= (section === 'Customers' ? Math.max(data.companies.total, data.users.total) : data.subscriptions.total)}
      onClick={() => setPage(page + 1)}>Next</button>
  </div>;

  return <div className="kt-shell">
    <aside className="kt-side">
      <div className="kt-brand"><Shield size={22} /><span><strong>Kobetech</strong><small>Super Admin</small></span></div>
      <nav aria-label="Kobetech administration">{sections.map(([item, Icon]) =>
        <button key={item} aria-current={section === item ? 'page' : undefined} onClick={() => { setSection(item); setPage(1); setError(''); setNotice(''); }}>
          <Icon size={17} />{item}
        </button>)}</nav>
      <button className="kt-signout" onClick={() => void signOut()}>Sign out</button>
    </aside>
    <main className="kt-main">
      <header className="kt-header"><div><p>KobeOS company operations</p><h1>{section}</h1></div>
        <button onClick={() => { setError(''); void refresh().catch(handleError); }}><RefreshCw size={15} /> Refresh</button>
      </header>
      {error && <p className="kt-error" role="alert">{error}</p>}
      {notice && <p className="kt-notice" role="status">{notice}</p>}

      {section === 'Overview' && <>
        <FinancePanel finance={finance} />
        <div className="kt-metrics">{[
          ['Customer companies', data.companies.total], ['KobeOS accounts', data.users.total],
          ['Active company plans', data.subscriptions.active], ['Modules with owners', assignedTeams.size + ' / ' + catalogue.length],
        ].map(([label, value]) => <section className="kt-card" key={label}><span>{label}</span><strong>{value}</strong></section>)}</div>
        <section className="kt-card"><h2>Recorded subscription collections</h2>
          <div className="kt-totals">{[...totals].map(([currency, total]) => <strong key={currency}>{money(total, currency)}</strong>)}</div>
          {!totals.size && <p>No subscription receipts recorded yet.</p>}
          <p>PalmPesa {data.palmPesaConfigured ? 'credentials configured' : 'credentials unavailable'}.</p>
        </section>
        <Table title="Operating service renewals" columns={['Service', 'Team', 'Renewal', 'Cost']}>
          {data.services.filter(item => item.status === 'Active').slice(0, 8).map(item => <Row key={item.id} cells={[item.name, teamNames.get(item.teamId), date(item.renewalDate), money(item.amount, item.currency)]} />)}
          {!data.services.some(item => item.status === 'Active') && <Empty columns={4}>No active operating subscriptions yet.</Empty>}
        </Table>
        <Table title="Recent ownership and service changes" columns={['Date', 'Action', 'Record', 'Account ID']}>
          {data.audit.map(item => <Row key={item.id} cells={[date(item.createdAt), item.action, item.entityType + ' / ' + item.entityId, item.userId]} />)}
          {!data.audit.length && <Empty columns={4}>No changes recorded yet.</Empty>}
        </Table>
      </>}

      {section === 'Modules' && <>
        <div className="kt-toolbar"><input aria-label="Search modules" placeholder="Search modules or teams" value={search} onChange={e => setSearch(e.target.value)} />
          <span>{currentModules.length} of {catalogue.length} modules</span></div>
        <Table title="Ownership and marketplace adoption" columns={['Module', 'Team', 'Installs', 'Paid access', 'Trials', 'Recorded collections']}>
          {currentModules.map(item => {
            const stats = metrics.get(item.id);
            const revenue = data.revenue.filter(row => row.appId === item.id);
            return <Row key={item.id} cells={[
              <><strong>{item.name}</strong><small>{item.id}</small></>,
              <select aria-label={'Owner for ' + item.name} value={assignedTeams.get(item.id) ?? ''} disabled={busy || !data.teams.length}
                onChange={e => void action('/modules/' + item.id + '/owner', 'PUT', { teamId: e.target.value })}>
                <option value="" disabled>Unassigned</option><TeamOptions teams={data.teams} />
              </select>,
              stats?.installed ?? 0, stats?.paid ?? 0, stats?.trial ?? 0,
              revenue.map(row => money(row.amount, row.currency)).join(' · ') || '—',
            ]} />;
          })}
          {!currentModules.length && <Empty columns={6}>No modules match your search.</Empty>}
        </Table>
        {!data.teams.length && <p>Create a team in Departments to assign module ownership.</p>}
      </>}

      {section === 'Departments' && <>
        <section className="kt-card"><h2>{team ? 'Edit team' : 'Create a team'}</h2>
          <form className="kt-form kt-grid" key={team?.id ?? 'new'} onSubmit={saveTeam}>
            <label>Department<input name="department" defaultValue={team?.department} required maxLength={120} placeholder="Engineering" /></label>
            <label>Team<input name="name" defaultValue={team?.name} required maxLength={120} placeholder="Platform" /></label>
            <label>Team contact<input name="contact" type="email" defaultValue={team?.contact} required maxLength={254} /></label>
            <div className="kt-actions"><button className="kt-primary" disabled={busy}>{team ? 'Save team' : 'Create team'}</button>
              {team && <button type="button" onClick={() => setTeam(undefined)}>Cancel</button>}</div>
          </form>
        </section>
        <Table title="Department directory" columns={['Department', 'Team', 'Contact', 'Modules', '']}>
          {data.teams.map(item => <Row key={item.id} cells={[item.department, item.name, item.contact,
            data.ownership.filter(owner => owner.teamId === item.id).map(owner => moduleName(owner.moduleId)).join(', ') || '—',
            <button onClick={() => setTeam(item)}>Edit</button>]} />)}
          {!data.teams.length && <Empty columns={5}>No departments or teams have been added.</Empty>}
        </Table>
      </>}

      {section === 'Customers' && <>
        <Table title="Customer companies" columns={['Company', 'Email', 'Status']}>
          {companies.map(item => <Row key={item.id} cells={[item.name, item.email,
            <select aria-label={'Status for ' + item.name} disabled={busy} value={item.status} onChange={e => void action('/companies/' + item.id, 'PATCH', { status: e.target.value })}>
              {Array.from(new Set(['Active', 'Trial', 'Suspended', 'Cancelled', item.status])).map(status => <option key={status}>{status}</option>)}
            </select>]} />)}
          {!companies.length && <Empty columns={3}>No companies on this page.</Empty>}
        </Table>
        <Table title="KobeOS accounts" columns={['Name', 'Email', 'Role']}>
          {users.map(item => <Row key={item.id} cells={[item.displayName || '—', item.email, item.role]} />)}
          {!users.length && <Empty columns={3}>No accounts on this page.</Empty>}
        </Table>{pagination}
      </>}

      {section === 'Subscriptions' && <>
        <Table title="Customer company plans" columns={['Company', 'Plan', 'Monthly price', 'Access ends', 'Status', 'Auto-renew setting']}>
          {subscriptions.map(item => <Row key={item.id} cells={[item.company.name, item.plan, money(item.price, 'USD'),
            <input aria-label={'Access ends for ' + item.company.name} type="date" disabled={busy} value={item.endDate.slice(0, 10)}
              onChange={e => { if (e.target.value) void action('/subscriptions/' + item.id, 'PATCH', { endDate: e.target.value }); }} />,
            <select aria-label={'Plan status for ' + item.company.name} value={item.status} disabled={busy}
              onChange={e => void action('/subscriptions/' + item.id, 'PATCH', { status: e.target.value, ...(e.target.value === 'Cancelled' && { autoRenew: false }) })}>
              {['Trial', 'Active', 'Expired', 'Cancelled'].map(status => <option key={status}>{status}</option>)}
            </select>,
            <input aria-label={'Auto-renew for ' + item.company.name} type="checkbox" checked={item.autoRenew} disabled={busy || item.status === 'Cancelled'}
              onChange={e => void action('/subscriptions/' + item.id, 'PATCH', { autoRenew: e.target.checked })} />]} />)}
          {!subscriptions.length && <Empty columns={6}>No subscriptions on this page.</Empty>}
        </Table>{pagination}
        <Table title="Recent KobeOS licenses" columns={['Account ID', 'Plan', 'Recorded status', 'Expires', 'Price']}>
          {data.licenses.map(item => <Row key={item.id} cells={[item.userId, item.plan, item.status, date(item.expiresAt), money(item.amountTzs, 'TZS')]} />)}
          {!data.licenses.length && <Empty columns={5}>No KobeOS licenses yet.</Empty>}
        </Table>
        <Table title="Recent mobile workspace subscriptions" columns={['Workspace', 'Recorded status', 'Paid through', 'Trial ends', 'Add-ons']}>
          {data.mobile.map(item => <Row key={item.slug} cells={[item.slug, item.status, date(item.currentPeriodEndsAt), date(item.trialEndsAt),
            Object.entries(item.moduleEntitlements ?? {}).map(([id, expiry]) => moduleName(id) + ' until ' + date(expiry)).join(', ') || '—']} />)}
          {!data.mobile.length && <Empty columns={5}>No mobile workspace subscriptions yet.</Empty>}
        </Table>
        <section className="kt-card"><h2>{service ? 'Edit operating subscription' : 'Add an operating subscription'}</h2>
          <form className="kt-form kt-grid" key={service?.id ?? 'new'} onSubmit={saveService}>
            <label>Service<input name="name" defaultValue={service?.name} required maxLength={120} /></label>
            <label>Provider<input name="provider" defaultValue={service?.provider} required maxLength={120} /></label>
            <label>Owner<select name="teamId" defaultValue={service?.teamId ?? ''} required><option value="" disabled>Choose team</option><TeamOptions teams={data.teams} /></select></label>
            <label>Cost per billing cycle<input name="amount" type="number" min="0" max="1000000000000" step="0.01" defaultValue={service?.amount} required /></label>
            <label>Currency<select name="currency" defaultValue={service?.currency ?? 'TZS'}>{['TZS', 'USD', 'EUR', 'GBP', 'CNY'].map(value => <option key={value}>{value}</option>)}</select></label>
            <label>Billing cycle<select name="cadence" defaultValue={service?.cadence}>{['Monthly', 'Quarterly', 'Yearly'].map(value => <option key={value}>{value}</option>)}</select></label>
            <label>Renewal date<input name="renewalDate" type="date" defaultValue={service?.renewalDate} required /></label>
            <label>Status<select name="status" defaultValue={service?.status}>{['Active', 'Paused', 'Cancelled'].map(value => <option key={value}>{value}</option>)}</select></label>
            <div className="kt-actions"><button className="kt-primary" disabled={busy || !data.teams.length}>Save subscription</button>
              {service && <button type="button" onClick={() => setService(undefined)}>Cancel</button>}</div>
          </form>
          {!data.teams.length && <p>Create a team in Departments to assign a service owner.</p>}
        </section>
        <Table title="Operating subscriptions" columns={['Service', 'Provider', 'Owner', 'Cost', 'Renews', 'Status', '']}>
          {data.services.map(item => <Row key={item.id} cells={[item.name, item.provider, teamNames.get(item.teamId),
            money(item.amount, item.currency) + ' / ' + item.cadence.toLowerCase(), date(item.renewalDate), item.status,
            <button onClick={() => setService(item)}>Edit</button>]} />)}
          {!data.services.length && <Empty columns={7}>No operating subscriptions yet.</Empty>}
        </Table>
      </>}

      {section === 'Revenue' && <>
        <FinancePanel finance={finance} />
        <section className="kt-card"><h2>PalmPesa</h2>
          <p>{data.palmPesaConfigured ? 'Server credentials configured. Verify an existing order below.' : 'Server credentials unavailable.'}</p>
          <p>The ledger records verified app, license and mobile subscription payments. You can also check an existing order below. Amounts are gross and shown in the original currency.</p>
        </section>
        <Table title="Monthly recorded collections" columns={['Month in Tanzania', 'Currency', 'Gross amount', 'Relative to highest month in currency']}>
          {data.monthly.map(item => <Row key={item.month + item.currency} cells={[
            item.month, item.currency, money(item.amount, item.currency),
            <meter aria-label={item.month + ' ' + item.currency} min={0} max={monthlyMax.get(item.currency) ?? 1} value={Number(item.amount)} />,
          ]} />)}
          {!data.monthly.length && <Empty columns={4}>No receipts recorded in the last 12 months.</Empty>}
        </Table>
        <Table title="Collections by product" columns={['Product', 'Provider', 'Receipts', 'Gross amount']}>
          {[...data.revenue].sort((a, b) => moduleName(a.appId).localeCompare(moduleName(b.appId))).map(item =>
            <Row key={item.appId + '/' + item.provider + '/' + item.currency} cells={[
              moduleName(item.appId), item.provider, item.count, money(item.amount, item.currency),
            ]} />)}
          {!data.revenue.length && <Empty columns={4}>No product collections recorded yet.</Empty>}
        </Table>
        <Table title="Recent PalmPesa subscription orders" columns={['App', 'Order reference', 'Amount', 'KobeOS status', 'Verification']}>
          {data.orders.map(item => <Row key={item.transactionId} cells={[moduleName(item.appId), item.orderId, money(item.amount, 'TZS'), item.status,
            item.recorded ? 'Receipt recorded' : <button disabled={busy || !data.palmPesaConfigured}
              onClick={() => void action('/payments/' + encodeURIComponent(item.transactionId) + '/reconcile', 'POST')}>Check order</button>]} />)}
          {!data.orders.length && <Empty columns={5}>No PalmPesa subscription orders yet.</Empty>}
        </Table>
        <Table title="Latest recorded subscription receipts" columns={['Recorded', 'App', 'Provider', 'Order reference', 'Amount']}>
          {data.receipts.map(item => <Row key={item.transactionId} cells={[date(item.recordedAt), moduleName(item.appId), item.provider, item.orderId, money(item.amount, item.currency)]} />)}
          {!data.receipts.length && <Empty columns={5}>No receipts recorded yet.</Empty>}
        </Table>
      </>}

      {section === 'Code & releases' && <><section className="kt-card"><h2>KobeOS on GitHub</h2>
        <div className="kt-linkgrid">{[['Source code', ''], ['Pull requests', '/pulls'], ['Issues', '/issues'], ['Releases', '/releases'], ['Builds and deployments', '/actions']].map(([label, path]) =>
          <a key={label} href={repository + path} target="_blank" rel="noreferrer">{label}<ArrowUpRight size={16} /></a>)}</div>
      </section>
      {code && ([
        ['Open pull requests', code.pulls], ['Recent workflow runs', code.builds], ['Recent releases', code.releases],
      ] as const).map(([title, items]) =>
        <Table key={title} title={title} columns={['GitHub activity', 'Details']}>
          {items.map(item => <Row key={item.url} cells={[
            <a href={item.url} target="_blank" rel="noreferrer">{item.title}<ArrowUpRight size={14} /></a>, item.detail,
          ]} />)}
          {!items.length && <Empty columns={2}>No records returned by GitHub.</Empty>}
        </Table>)}
      </>}
    </main>
  </div>;
}

export default function KobetechAdmin() {
  return isElectronRenderer()
    ? <div className="kt-shell kt-lock"><section className="kt-card"><h1>Kobetech Super Admin</h1>
      <a href={cloudPanel} target="_blank" rel="noreferrer">Open cloud administration <ArrowUpRight size={16} /></a>
    </section></div>
    : <Panel />;
}
