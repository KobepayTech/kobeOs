import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';

const returningUser = { id: 'first-run-test', email: 'first-run@example.test', displayName: 'Amina' };
const response = (body: unknown) => new Response(JSON.stringify(body), {
  headers: { 'content-type': 'application/json' },
});

describe('KobeOS first-time workspace entry', () => {
  let setupStatus: () => Promise<Response>;
  let requests: Array<{ url: string; method: string }>;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    localStorage.setItem('kobe_auth_token', 'synthetic-test-token');
    localStorage.setItem('kobeos_auth_user', JSON.stringify(returningUser));
    setupStatus = async () => response({ completed: false, totalCount: 3, completedCount: 0, steps: [] });
    requests = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(typeof input === 'object' && 'url' in input ? input.url : input);
      requests.push({ url, method: init?.method ?? 'GET' });
      if (url.endsWith('/onboarding')) return setupStatus();
      if (url.endsWith('/onboarding/guided')) return response({});
      if (url.endsWith('/health')) return response({ status: 'ok' });
      return response([]);
    }));
  });

  afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); sessionStorage.clear(); });

  it('opens the desktop for a returning user without flashing the first-time questionnaire', async () => {
    setupStatus = async () => response({ completed: true, totalCount: 3, completedCount: 3, steps: [] });
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Preparing your workspace' })).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'Let’s set up together' })).not.toBeInTheDocument();
    expect(await screen.findByPlaceholderText(/Search Apps/i)).toBeVisible();
    expect(localStorage.getItem('kobeos_store_onboarding_complete:first-run-test')).toBe('true');
  });

  it('lets an account open its desktop immediately when the status request hangs', async () => {
    setupStatus = () => new Promise(() => {});
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Open desktop now' }));
    expect(await screen.findByPlaceholderText(/Search Apps/i)).toBeVisible();
    expect(localStorage.getItem('kobeos_store_onboarding_deferred:first-run-test')).toBe('true');
    expect(localStorage.getItem('kobeos_store_onboarding_complete:first-run-test')).toBeNull();
  });

  it('can skip optional business setup without installing an app or opening checkout', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Skip business setup' }));
    expect(await screen.findByPlaceholderText(/Search Apps/i)).toBeVisible();
    expect(screen.queryByText('KobeOS App Store')).not.toBeInTheDocument();
    expect(requests.filter(({ method }) => method !== 'GET')).toEqual([]);
  });

  it('does not blank the desktop if the onboarding API returns a stale or malformed payload', async () => {
    setupStatus = async () => response([]);
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Skip business setup' }));
    expect(await screen.findByPlaceholderText(/Search Apps/i)).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Set up KobeOS' })).not.toBeInTheDocument();
  });

  it('switches the open desktop to Kiswahili and keeps the preference after reopening', async () => {
    localStorage.setItem('kobeos_store_onboarding_complete:first-run-test', 'true');
    const instance = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Kiswahili' }));
    expect(await screen.findByPlaceholderText('Tafuta programu')).toBeVisible();
    expect(document.documentElement.lang).toBe('sw');
    instance.unmount();
    render(<App />);
    expect(await screen.findByPlaceholderText('Tafuta programu')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(await screen.findByPlaceholderText('Search Apps')).toBeVisible();
  });

  it('can browse apps first, go back, and enter the desktop without installing anything', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Choose apps first' }));
    expect(await screen.findByText('KobeOS App Store')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Back to business setup' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Choose apps first' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue to desktop' }));
    expect(await screen.findByPlaceholderText(/Search Apps/i)).toBeVisible();
    expect(window.location.pathname).toBe('/');
    expect(requests.filter(({ method }) => method !== 'GET')).toEqual([]);
  });
});
