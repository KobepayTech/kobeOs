import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { api, getToken } from '@/lib/api';
import Posys from './index';

vi.mock('@/lib/api', () => ({ api: vi.fn(), getToken: vi.fn(), getRefreshToken: vi.fn() }));
const empty = () => ({ seeded: true, properties: [], tokens: {}, payments: [], reminders: [], hotel: { rooms: [], stays: [] } });
const revision = '2031-03-01T10:00:00.100Z';
const active = { key: 'posys', ownerId: 'fixture-owner', value: empty(), updatedAt: revision };
const activeWithProperty = { ...active, value: { ...empty(), properties: [{ id: 'prior-property', name: 'Verified portfolio', units: [] }] } };
const changeLanguage = () => fireEvent.click(screen.getByRole('button', {name:'EN', exact:true}));
const puts = () => vi.mocked(api).mock.calls.filter(([, options]) => options?.method === 'PUT');
function mockReads(get: () => unknown, put: () => unknown = () => undefined) {
  vi.mocked(api).mockImplementation(async (path, info) => {
    if (path === '/users/me') return { id:'fixture-owner' } as never;
    if (path === '/app-state/posys') return (info?.method === 'PUT' ? put() : get()) as never;
    throw Error('Unexpected fixture request');
  });
}
async function newProperty() {
  fireEvent.click(await screen.findByRole('button', {name:'Create property', exact:true}));
  fireEvent.change(screen.getByPlaceholderText('Kariakoo Plaza'),{target:{value:'Synthetic addition'}});
  fireEvent.click(screen.getByRole('button',{name:'Create',exact:true}));
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getToken).mockReturnValue('fixture-signed-in');
  localStorage.setItem('posys:db:v3', JSON.stringify({ private: 'Foreign cached owner' }));
});
afterEach(() => { cleanup(); localStorage.clear(); });

describe('POSys owner-safe snapshot recovery', () => {
  it('does not display a shared account cache or access state as a guest', async () => {
    vi.mocked(getToken).mockReturnValue(null);
    render(<Posys/>); changeLanguage();
    expect(await screen.findByText(/sign in to open/i)).toBeVisible();
    expect(vi.mocked(api)).not.toHaveBeenCalled();
    expect(screen.queryByText(/foreign cached owner/i)).not.toBeInTheDocument();
    expect(localStorage.getItem('posys:db:v3')).toContain('Foreign cached owner');
  });

  it('recovers from a 503 with a read only, preserving the verified owner data and old cache', async () => {
    let offline=true;
    mockReads(() => { if(offline)throw Object.assign(Error('503'),{status:503});return activeWithProperty; });
    render(<Posys/>); changeLanguage();
    expect(await screen.findByText(/could not be verified/i)).toBeVisible();
    expect(puts()).toHaveLength(0);
    expect(screen.queryByRole('button',{name:'Create property',exact:true})).not.toBeInTheDocument();
    offline=false;
    fireEvent.click(screen.getByRole('button',{name:'Reload POSys records'}));
    expect(await screen.findByRole('button',{name:'Verified portfolio',exact:true})).toBeVisible();
    expect(puts()).toHaveLength(0);
    expect(localStorage.getItem('posys:db:v3')).toContain('Foreign cached owner');
    expect(vi.mocked(api).mock.calls.every(([,init])=>init?.offlineFallback===false)).toBe(true);
  });

  it('locks a malformed or mismatched owner snapshot without replacing it', async () => {
    let data: unknown = {...active,ownerId:'another-owner'};
    mockReads(() => data);
    render(<Posys/>);changeLanguage();
    await screen.findByText(/could not be verified/i);
    data={...active,value:{properties:[null]}};
    fireEvent.click(screen.getByRole('button',{name:'Reload POSys records'}));
    await screen.findByText(/could not be verified/i);
    expect(puts()).toHaveLength(0);
    expect(screen.queryByRole('button',{name:'Create property',exact:true})).not.toBeInTheDocument();
  });

  it('sends the exact owner revision only after an edit and waits for its acknowledgment', async () => {
    let reply!: (value: unknown) => void;
    mockReads(() => active, () => new Promise(resolve=>{reply=resolve;}));
    render(<Posys/>);changeLanguage();
    await newProperty();
    await screen.findByText(/saving with posys/i);
    expect(screen.queryByText(/saved to your/i)).not.toBeInTheDocument();
    const options=puts()[0][1]!;
    expect(options.offlineFallback).toBe(false);
    const body=JSON.parse(String(options.body));
    expect(body).toMatchObject({expectedOwnerId:'fixture-owner',expectedUpdatedAt:revision});
    expect(body.value.properties[0].name).toBe('Synthetic addition');
    await act(async()=>reply({...active,value:body.value,updatedAt:'2031-03-01T10:00:00.101Z'}));
    expect(await screen.findByText(/saved to your/i)).toBeVisible();
  });

  it('never reports success after a rejected competing save and reloads the latest server revision', async () => {
    let data=active;
    mockReads(() => data, () => {throw Object.assign(Error('conflict'), {status:409});});
    render(<Posys/>);changeLanguage();
    await newProperty();
    expect(await screen.findByText(/another device updated/i)).toBeVisible();
    expect(screen.queryByText(/saved to your/i)).not.toBeInTheDocument();
    expect(puts()).toHaveLength(1);
    data=activeWithProperty;
    fireEvent.click(screen.getByRole('button',{name:'Reload POSys records'}));
    await screen.findByRole('button',{name:'Verified portfolio',exact:true});
    await waitFor(()=>expect(puts()).toHaveLength(1));
  });

  it('removes owner data from the view on a cross-tab session change', async () => {
    mockReads(() => activeWithProperty);
    render(<Posys/>);changeLanguage();
    await screen.findByRole('button',{name:'Verified portfolio',exact:true});
    await act(async()=>window.dispatchEvent(new StorageEvent('storage',{key:'kobe_auth_token'})));
    expect(await screen.findByText(/sign in to open/i)).toBeVisible();
    expect(screen.queryByRole('button',{name:'Verified portfolio',exact:true})).not.toBeInTheDocument();
    expect(puts()).toHaveLength(0);
  });
});
