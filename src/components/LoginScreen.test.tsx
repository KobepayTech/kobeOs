import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LoginScreen from './LoginScreen';
import { pendingOAuth, rememberOAuth } from '@/lib/oauth-flow';

const authMocks = vi.hoisted(() => ({ login: vi.fn(), register: vi.fn(),requestPhoneSignin:vi.fn(),verifyPhoneSignin:vi.fn() }));
vi.mock('@/lib/auth', async (original) => ({ ...await original<typeof import('@/lib/auth')>(), ...authMocks }));

describe('returning to sign-in', () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    window.history.replaceState(null, '', '/');
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
      url.endsWith('/auth/sign-in-methods')
        ? { password: true, phoneCode: { enabled: true }, google: { enabled: true }, meta: { enabled: true }, tiktok: { enabled: true } }
        : { status: 'ok' },
    ), { headers: { 'content-type': 'application/json' } })));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear(); localStorage.clear(); });

  it('keeps every social method usable after a failed health check', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Gateway unavailable')));
    render(<LoginScreen onLogin={vi.fn()} />);
    expect(await screen.findByRole('status')).toHaveTextContent('Kobe Cloud unavailable');
    fireEvent.click(screen.getByRole('button',{name:'English'}));
    fireEvent.change(screen.getByRole('textbox', {name: /what should i call you/i}), {target: {value: 'Amina'}});
    fireEvent.click(screen.getByRole('button', {name: 'Send reply'}));
    for (const provider of ['Google', 'Facebook', 'TikTok']) {
      expect(screen.getByRole('button', { name: `Create with ${provider}` })).toBeEnabled();
    }
  });

  it('creates a phone account and opens the authenticated shell after success', async () => {
    const onLogin = vi.fn();
    const user = { id: 'phone-user', email: 'phone@phone.kobeos.local', phone: '+255712345678' };
    authMocks.verifyPhoneSignin.mockResolvedValue(user);
    render(<LoginScreen onLogin={onLogin} />);
    fireEvent.click(screen.getByRole('button',{name:'English'}));
    fireEvent.change(screen.getByRole('textbox', {name: /what should i call you/i}), {target: {value: 'Amina'}});
    fireEvent.click(screen.getByRole('button', {name: 'Send reply'}));
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith(expect.stringContaining('sign-in-methods'), expect.anything()));
    fireEvent.click(screen.getByRole('button', { name: 'Phone number' }));
    fireEvent.change(await screen.findByLabelText(/which number/i),{target:{value:'+255712345678'}});
    fireEvent.click(screen.getByRole('button',{name:'Send reply'}));
    const field=await screen.findByLabelText(/what six-digit/i);
    fireEvent.change(field,{target:{value:'123456'}});
    fireEvent.click(screen.getByRole('button',{name:'Verify code'}));
    await waitFor(()=>expect(onLogin).toHaveBeenCalledWith(user,true));
    expect(authMocks.verifyPhoneSignin).toHaveBeenCalledWith('+255712345678','123456',false,'signup','Amina');
  });

  it('asks language first, offers a read-only guest catalogue, and returns to the same question', async () => {
    const onLogin = vi.fn();
    render(<LoginScreen onLogin={onLogin} />);
    expect(screen.getByRole('heading', { name: 'English or Kiswahili?' })).toBeVisible();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Kiswahili' }));
    expect(screen.getByRole('heading', { name: /ungependa nikuitaje/i })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Ruka kwa sasa' }));
    expect(screen.getByRole('heading', { name: 'Chunguza KobeOS' })).toBeVisible();
    expect(screen.getByRole('textbox', { name: 'Tafuta programu' })).toBeVisible();
    expect(onLogin).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Rudi kwenye usajili' }));
    expect(screen.getByRole('heading', { name: /ungependa nikuitaje/i })).toBeVisible();
  });

  it('lets a returning code-only user sign in without creating a new account', async () => {
    const onLogin = vi.fn();
    const user = { id: 'phone-user', email: 'placeholder@phone.kobeos.local', phone: '+255712345678' };
    authMocks.verifyPhoneSignin.mockResolvedValue(user);
    render(<LoginScreen onLogin={onLogin} initialMode="signin" />);
    fireEvent.click(screen.getByRole('button', { name: 'Phone number' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with an SMS code' }));
    fireEvent.change(screen.getByLabelText(/which number/i), { target: { value: '+255712345678' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    fireEvent.change(await screen.findByLabelText(/what six-digit/i), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify code' }));
    await waitFor(() => expect(onLogin).toHaveBeenCalledWith(user, false));
    expect(authMocks.requestPhoneSignin).toHaveBeenCalledWith('+255712345678', 'en', false, 'signin');
    expect(authMocks.verifyPhoneSignin).toHaveBeenCalledWith('+255712345678', '123456', false, 'signin', undefined);
  });

  it('keeps a known unavailable social provider visible but disabled', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ status: 'ok', google: { enabled: false } }))));
    render(<LoginScreen onLogin={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    fireEvent.change(screen.getByRole('textbox', { name: /what should i call you/i }), { target: { value: 'Amina' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    expect(await screen.findByRole('button', { name: 'Create with Google (unavailable)' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Create with Facebook' })).toBeEnabled();
  });

  it('signs in with email despite an unavailable health endpoint', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Health endpoint unavailable')));
    const user = { id: 'email-user', email: 'amina@example.com' };
    authMocks.login.mockResolvedValue(user);
    const onLogin = vi.fn();
    window.history.replaceState(null, '', '/?signin=1');
    render(<LoginScreen onLogin={onLogin} />);
    fireEvent.change(screen.getByLabelText('Email address', { exact: true }), { target: { value: 'amina@example.com' } });
    fireEvent.change(screen.getByLabelText('Password', { exact: true }), { target: { value: 'long-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to KobeOS' }));
    await waitFor(() => expect(onLogin).toHaveBeenCalledWith(user, false));
  });

  it('offers recovery after an interrupted Google redirect', async () => {
    rememberOAuth('google');
    render(<LoginScreen onLogin={vi.fn()} />);
    expect(screen.getByText('Google sign-in has not finished')).toBeVisible();
    expect(await screen.findByText('Kobe Cloud is ready to sign you in.')).toBeVisible();
  });

  it('returns to sign-in with recovery choices after an interrupted Facebook login', async () => {
    rememberOAuth('meta');
    render(<LoginScreen onLogin={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    expect(screen.getByText('Facebook sign-in has not finished')).toBeVisible();
    expect(screen.queryByLabelText('Confirm password')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use email or phone instead' }));
    expect(pendingOAuth()).toBeNull();
    expect(screen.queryByText('Facebook sign-in has not finished')).not.toBeInTheDocument();
    expect(await screen.findByText('Kobe Cloud is ready to sign you in.')).toBeVisible();
  });

  it('handles the browser Back button restoring the cached page', async () => {
    render(<LoginScreen onLogin={vi.fn()} />);
    rememberOAuth('meta');
    fireEvent(window, new Event('pageshow'));
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    expect(screen.getByText('Facebook sign-in has not finished')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Sign in with Facebook' })).toBeVisible();
    expect(await screen.findByText('Kobe Cloud is ready to sign you in.')).toBeVisible();
  });

  it('opens sign-in rather than signup when returning from callback recovery', async () => {
    window.history.replaceState(null, '', '/?signin=1');
    render(<LoginScreen onLogin={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    expect(await screen.findByText('Kobe Cloud is ready to sign you in.')).toBeVisible();
  });
});
