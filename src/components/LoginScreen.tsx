import GuestCatalogue from './GuestCatalogue';
import { setKobeLanguage, useKobeLanguage } from '@/lib/kobe-language';
import { LanguageChoices } from './LanguageChoices';
import { SetupChat, type SetupTurn } from '@/components/SetupChat';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  Cloud,
  CloudOff,
  Eye,
  EyeOff,
  Loader2,
  LockKeyhole,
  Mail,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Store,
  User,
  Wifi,
} from 'lucide-react';
import {
  login,
  register,
  requestPasswordReset,
  resetPassword,
  desktopLogin,
  desktopRegister,
  desktopOauthExchange,
  desktopRequestPasswordReset,
  desktopResetPassword,
  requestPhoneSignin,
  verifyPhoneSignin,
  type PhoneSigninIntent,
  type AuthUser,
} from '@/lib/auth';
import { accountApiBase, apiBase, ApiError } from '@/lib/api';
import { clearPendingOAuth, isExpectedOAuthMessage, pendingOAuth, providerNames, providerSignInUrl, rememberOAuth } from '@/lib/oauth-flow';

const IS_DESKTOP = typeof window !== 'undefined' && Boolean(window.kobeOS);

type Mode = 'create' | 'signin';
type ConnectionState = 'checking' | 'online' | 'offline' | 'server-down';
type SocialProvider = 'google' | 'tiktok' | 'meta';

type SignInMethods = {
  password: boolean;
  phoneCode?: { enabled: boolean };
  google?: { enabled: boolean };
  tiktok?: { enabled: boolean };
  meta?: { enabled: boolean };
};
const supportedProviders = ['google', 'meta', 'tiktok'] as const;

type DesktopOAuthMessage = {
  type?: string;
  provider?: SocialProvider;
  accessToken?: string;
  refreshToken?: string;
};

export default function LoginScreen({
  onLogin, initialMode,
}: {
  onLogin: (user: AuthUser, created: boolean) => void;
  initialMode?: Mode;
}) {
  const [mode, setMode] = useState<Mode>(() => pendingOAuth() || new URLSearchParams(window.location.search).get('signin') === '1' ? 'signin' : initialMode ?? 'create');
  const [pendingProvider, setPendingProvider] = useState(pendingOAuth);
  const [connection, setConnection] = useState<ConnectionState>('checking');
  const [methods, setMethods] = useState<SignInMethods | null>(null);
  const language = useKobeLanguage();
  const [guest, setGuest] = useState(false);
  const [signupPosition, setSignupPosition] = useState(0);
  const [returningCode, setReturningCode] = useState(false);
  const [code, setCode] = useState('');
  const sw = language === 'sw';
  const t = (en: string, ki: string) => sw ? ki : en;
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [identifierKind, setIdentifierKind] = useState<'email' | 'phone'>('email');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const oauthPopup = useRef<Window | null>(null);
  const oauthProvider = useRef<SocialProvider | null>(null);
  const exchangingOAuth = useRef(false);

  // Back navigation from a provider can restore this page from the browser's
  // cache without remounting it. Show recovery instead of first-time setup.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${IS_DESKTOP ? accountApiBase() : apiBase()}/auth/sign-in-methods`, { signal: AbortSignal.timeout(5000) });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as SignInMethods;
        if (!cancelled) setMethods(body);
      } catch {
        // Leave it unknown rather than asserting the providers are off. TikTok
        // and Meta are server redirect flows that already bounce back with a
        // readable error when unconfigured, so hiding them because a status
        // call failed would remove sign-in that actually works.
        if (!cancelled) setMethods(null);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const returned = () => {
      const provider = pendingOAuth();
      setPendingProvider(provider);
      if (provider) { setMode('signin'); setLoading(false); }
    };
    window.addEventListener('pageshow', returned);
    return () => window.removeEventListener('pageshow', returned);
  }, []);

  const checkConnection = useCallback(async () => {
    setConnection('checking');
    try {
      // Authentication only depends on the API and database being alive. Do
      // not gate sign-in on optional build metadata from /system/version; an
      // older API can still authenticate users correctly.
      const response = await fetch(`${apiBase()}/health`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(8_000),
      });
      const contentType = response.headers.get('content-type') ?? '';
      const body = contentType.includes('application/json')
        ? await response.json() as Record<string, unknown>
        : null;
      // Health is an advisory gate only. Keep the form usable when an older
      // API returns a compatible 200 response without the newest `db` field;
      // the auth request is the authoritative check.
      const isKobeCloud = response.ok && !!body && body.status === 'ok';
      setConnection(isKobeCloud ? 'online' : 'server-down');
    } catch {
      setConnection(navigator.onLine ? 'server-down' : 'offline');
    }
  }, []);

  useEffect(() => {
    checkConnection();
    const online = () => checkConnection();
    const offline = () => setConnection('offline');
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    return () => {
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
    };
  }, [checkConnection]);

  // The embedded desktop backend (and its database) can take a few seconds to
  // finish booting after the window appears. Without this, the first health
  // check fails and the banner stays stuck on "unavailable" until the user
  // manually hits retry. Poll automatically while we are not yet online so the
  // form unblocks itself the moment the backend is ready.
  useEffect(() => {
    if (connection === 'online' || connection === 'checking') return;
    const t = setInterval(() => { checkConnection(); }, 3_000);
    return () => clearInterval(t);
  }, [connection, checkConnection]);

  // The global OS shell intentionally hides document scrolling. The signup
  // screen is the one full-page exception: restore document scrolling while
  // it is mounted so short windows can always reach the submit controls.
  useEffect(() => {
    const root = document.getElementById('root');
    const previous = {
      htmlOverflowY: document.documentElement.style.overflowY,
      bodyOverflowY: document.body.style.overflowY,
      rootHeight: root?.style.height ?? '',
      rootMinHeight: root?.style.minHeight ?? '',
      rootOverflowY: root?.style.overflowY ?? '',
    };
    document.documentElement.style.overflowY = 'auto';
    document.body.style.overflowY = 'auto';
    if (root) {
      root.style.height = 'auto';
      root.style.minHeight = '100%';
      root.style.overflowY = 'auto';
    }
    return () => {
      document.documentElement.style.overflowY = previous.htmlOverflowY;
      document.body.style.overflowY = previous.bodyOverflowY;
      if (root) {
        root.style.height = previous.rootHeight;
        root.style.minHeight = previous.rootMinHeight;
        root.style.overflowY = previous.rootOverflowY;
      }
    };
  }, []);

  // Desktop social OAuth runs in a popup hosted by Kobe Cloud. The hosted
  // callback verifies the provider login, then posts the cloud credentials
  // back here. We accept messages only from Kobe-owned HTTPS origins and then
  // exchange the cloud identity for a local embedded-backend session.
  useEffect(() => {
    if (!IS_DESKTOP) return;

    const receiveOAuth = async (event: MessageEvent) => {
      if (!isExpectedOAuthMessage(event, oauthPopup.current, oauthProvider.current) || exchangingOAuth.current) return;
      const data = event.data as DesktopOAuthMessage;
      if (!data || data.type !== 'kobeos-oauth-complete') return;
      if ((data.provider !== 'google' && data.provider !== 'tiktok' && data.provider !== 'meta') || !data.accessToken) return;

      setLoading(true);
      exchangingOAuth.current = true;
      setError('');
      try {
        const user = await desktopOauthExchange(data.accessToken, data.refreshToken ?? '');
        clearPendingOAuth();
        oauthPopup.current = null; oauthProvider.current = null;
        onLogin(user, false);
      } catch (err) {
        if (err instanceof ApiError) {
          setError(err.message || `${data.provider} sign-in could not be linked to this KobeOS installation.`);
        } else {
          setError(`${data.provider} sign-in finished online, but KobeOS could not create the local session. Try again.`);
        }
        checkConnection();
      } finally {
        exchangingOAuth.current = false;
        setLoading(false);
      }
    };

    window.addEventListener('message', receiveOAuth);
    return () => window.removeEventListener('message', receiveOAuth);
  }, [checkConnection, onLogin]);

  const submit = async () => {
    if (!email.trim()) {
      setError(t('Enter your email address or phone number.', 'Andika anwani yako ya barua pepe au namba ya simu.'));
      return;
    }
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
    const isPhone = /^\+?[\d\s().-]{7,20}$/.test(email.trim());
    if ((identifierKind === 'email' && !isEmail) || (identifierKind === 'phone' && !isPhone)) {
      setError(t('Enter a valid email address or phone number.', 'Andika anwani halali ya barua pepe au namba halali ya simu.'));
      return;
    }
    if (password.length < 8) {
      setError(t('Password must contain at least 8 characters.', 'Nenosiri lazima liwe na angalau herufi au tarakimu 8.'));
      return;
    }
    if (mode === 'create' && !displayName.trim()) {
      setError(t('Enter your name or business name.', 'Andika jina lako au la biashara yako.'));
      return;
    }
    if (mode === 'create' && password !== confirmPassword) {
      setError(t('Passwords do not match.', 'Manenosiri hayafanani.'));
      return;
    }

    setLoading(true);
    setError('');
    try {
      const user = mode === 'create'
        ? IS_DESKTOP
          ? await desktopRegister(email.trim(), password, displayName.trim())
          : await register(email.trim(), password, displayName.trim())
        : IS_DESKTOP
          ? await desktopLogin(email.trim(), password)
          : await login(email.trim(), password);
      clearPendingOAuth();
      onLogin(user, mode === 'create');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setError(t('An account already exists for this email or phone number. Choose Sign in.', 'Akaunti tayari ipo kwa barua pepe au namba hii. Chagua Ingia.'));
      } else if (err instanceof ApiError && err.status === 401) {
        setError(t('The email/phone or password is incorrect.', 'Barua pepe, namba ya simu au nenosiri si sahihi.'));
      } else if (err instanceof ApiError) {
        setError(err.message || t('The account service rejected this request.', 'Huduma ya akaunti haikukubali ombi hili.'));
      } else {
        setError(t('KobeOS could not reach the account service. Check the connection and try again.', 'KobeOS haikuweza kufikia huduma ya akaunti. Hakiki muunganisho na ujaribu tena.'));
        checkConnection();
      }
    } finally {
      setLoading(false);
    }
  };

  const providerAvailable = (provider: SocialProvider) => methods?.[provider]?.enabled ?? true;
  const openProviderAuth = (provider: SocialProvider) => {
    if (!providerAvailable(provider)) return;
    const url = providerSignInUrl(provider);
    rememberOAuth(provider);
    setPendingProvider(provider);
    setError('');
    if (IS_DESKTOP) {
      // Desktop renderer is file:// and can't redirect out to a hosted URL and
      // back, so it keeps the child-window handoff. OAuthCallback posts the
      // result back to this window (origin-validated) and closes the child.
      oauthPopup.current?.close();
      const popup = window.open(
        url,
        `kobeos-${provider}-oauth`,
        'popup=yes,width=560,height=760,resizable=yes,scrollbars=yes',
      );
      if (!popup) {
        clearPendingOAuth(); setPendingProvider(null);
        setError(`${providerNames[provider]} sign-in could not open inside KobeOS. Allow popups and try again.`);
        return;
      }
      oauthPopup.current = popup;
      oauthProvider.current = provider;
      popup.focus();
      return;
    }
    // Web: navigate the whole page to the provider. No popup (works in embedded
    // browsers/Cowork and with popup blockers); the callback lands back in this
    // same tab, persists the session and returns home.
    window.location.assign(url);
  };
  const signInWithGoogle = () => openProviderAuth('google');
  const signInWithTikTok = () => openProviderAuth('tiktok');
  const signInWithMeta = () => openProviderAuth('meta');

  // Forgot password
  const [fpOpen, setFpOpen] = useState(false);
  const [fpStage, setFpStage] = useState<'request' | 'reset'>('request');
  const [fpToken, setFpToken] = useState('');
  const [fpNewPass, setFpNewPass] = useState('');
  const [fpMsg, setFpMsg] = useState('');
  const sendResetCode = async () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setFpMsg('Password reset currently requires the account email address.');
      return;
    }
    setLoading(true); setFpMsg('');
    try {
      const res = IS_DESKTOP
        ? await desktopRequestPasswordReset(email.trim())
        : await requestPasswordReset(email.trim());
      if (res.resetToken) { setFpToken(res.resetToken); setFpMsg('Reset code ready — set a new password below.'); }
      else setFpMsg('If that email exists, a reset code has been sent. Enter it below.');
      setFpStage('reset');
    } catch { setFpMsg('Could not start password reset.'); }
    finally { setLoading(false); }
  };
  const submitReset = async () => {
    if (!fpToken || fpNewPass.length < 8) { setFpMsg('Enter the code and a new password (8+ chars).'); return; }
    setLoading(true); setFpMsg('');
    try {
      if (IS_DESKTOP) await desktopResetPassword(fpToken.trim(), fpNewPass);
      else await resetPassword(fpToken.trim(), fpNewPass);
      setFpMsg('Password changed — sign in with your new password.');
      setFpOpen(false); setFpStage('request'); setFpToken(''); setFpNewPass(''); setMode('signin');
    } catch { setFpMsg('Invalid or expired reset code.'); }
    finally { setLoading(false); }
  };

  const connectionMeta = {
    checking: {
      label: 'Checking Kobe Cloud',
      detail: 'Confirming a secure setup connection…',
      classes: 'border-slate-200 bg-slate-50 text-slate-600',
      icon: Loader2,
    },
    online: {
      label: 'Online and secure',
      detail: mode === 'create' ? 'Kobe Cloud is ready to create your account.' : 'Kobe Cloud is ready to sign you in.',
      classes: 'border-emerald-200 bg-emerald-50 text-emerald-800',
      icon: Wifi,
    },
    offline: {
      label: 'No internet connection',
      detail: 'Connect Wi-Fi or Ethernet to continue setup.',
      classes: 'border-red-200 bg-red-50 text-red-800',
      icon: CloudOff,
    },
    'server-down': {
      label: 'Kobe Cloud unavailable',
      detail: 'Connection check failed. You can still try your preferred sign-in method.',
      classes: 'border-amber-200 bg-amber-50 text-amber-800',
      icon: Cloud,
    },
  }[connection];
  const ConnectionIcon = connectionMeta.icon;

  const phoneCodeEnabled = methods?.phoneCode?.enabled === true;
  const change = (setter: (value: string) => void) => (value: string) => { setter(value); setError(''); };
  const requestCode = async (intent: PhoneSigninIntent) => {
    setLoading(true); setError(''); setCode('');
    try { await requestPhoneSignin(email.trim(), language, IS_DESKTOP, intent); return true; }
    catch (error) {
      setError(error instanceof ApiError && error.status === 429
        ? t('Wait one minute before requesting another code.', 'Subiri dakika moja kabla ya kuomba msimbo mwingine.')
        : t('Could not send the code. Check the number or choose another method.', 'Msimbo haukutumwa. Hakiki namba au chagua njia nyingine.'));
      return false;
    } finally { setLoading(false); }
  };
  const finishCode = async (intent: PhoneSigninIntent) => {
    setLoading(true); setError('');
    try {
      const user = await verifyPhoneSignin(email.trim(), code.trim(), IS_DESKTOP, intent, intent === 'signup' ? displayName.trim() : undefined);
      clearPendingOAuth();
      onLogin(user, intent === 'signup');
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setError(intent === 'signup'
          ? t('This number already has an account. Choose Sign in.', 'Namba hii tayari ina akaunti. Chagua Ingia.')
          : t('Use your existing sign-in method for this account.', 'Tumia njia uliyozoea kuingia kwenye akaunti hii.'));
      } else {
        setError(t('Could not verify the code. Check it, request another, or choose another method.',
          'Msimbo haujathibitishwa. Uhakiki, omba mwingine, au chagua njia nyingine.'));
      }
    } finally { setLoading(false); }
  };
  const otpTurns = (intent: PhoneSigninIntent): SetupTurn[] => [
    { id: 'phone', prompt: t('Which number should receive your code?', 'Tutume msimbo kwenye namba gani?'),
      value: email, change: change(setEmail), type: 'tel', autoComplete: 'tel', privateAnswer: true,
      pattern: '[+]?[0-9 ]{7,20}', hint: t('Include your country code, for example +255.', 'Weka msimbo wa nchi, kwa mfano +255.'),
      beforeNext: () => requestCode(intent) },
    { id: 'code', prompt: t('What six-digit code did you receive?', 'Umepokea msimbo gani wa tarakimu sita?'),
      value: code, change: change(setCode), pattern: '[0-9]{6}', autoComplete: 'one-time-code', privateAnswer: true },
  ];
  const resend = (intent: PhoneSigninIntent) => <button type="button" disabled={loading}
    onClick={() => void requestCode(intent)}>{t('Resend code', 'Tuma msimbo tena')}</button>;

  if (guest) return <GuestCatalogue sw={sw} back={() => setGuest(false)} />;
  if (mode === 'signin' && returningCode && phoneCodeEnabled) {
    return <main lang={language} className="flex min-h-[100dvh] flex-col justify-center bg-[#f7f8f5] px-4 py-10">
      <SetupChat key="returning-phone-code" language={language} turns={otpTurns('signin')} submit={() => void finishCode('signin')}
        finish={t('Verify code', 'Thibitisha msimbo')} busy={loading} error={error} beforeSubmit={resend('signin')}
        footer={<button type="button" disabled={loading} onClick={() => { setReturningCode(false); setCode(''); setError(''); }}>
          {t('Use password or another method', 'Tumia nenosiri au njia nyingine')}
        </button>} />
    </main>;
  }
  if (mode === 'create' && !fpOpen) {
    const signupWithCode = phoneCodeEnabled && identifierKind === 'phone';
    const turns: SetupTurn[] = [
      { id: 'language', prompt: 'English or Kiswahili?', value: sw ? 'Kiswahili' : 'English', choices:
        (['en', 'sw'] as const).map(lang => ({ label: lang === 'sw' ? 'Kiswahili' : 'English', choose: () => setKobeLanguage(lang) })) },
      { id: 'name', prompt: t('Hi, I’m Kobe. What should I call you?', 'Karibu! Mimi ni Kobe. Ungependa nikuitaje?'),
        value: displayName, change: change(setDisplayName), autoComplete: 'name', allowDictation: true },
      { id: 'method', prompt: displayName.trim() + t(', how would you like to create your account?', ', ungependa kufungua akaunti kwa njia gani?'),
        value: identifierKind === 'email' ? t('Email', 'Barua pepe') : t('Phone number', 'Namba ya simu'), choices: [
          ...(['email', 'phone'] as const).map(kind => ({
            label: kind === 'email' ? t('Email', 'Barua pepe') : t('Phone number', 'Namba ya simu'),
            choose: () => { if (identifierKind !== kind) setEmail(''); setIdentifierKind(kind); setError(''); setCode(''); },
          })),
          ...supportedProviders.map(provider => ({
            label: t('Create with ', 'Tumia ') + providerNames[provider] +
              (providerAvailable(provider) ? '' : t(' (unavailable)', ' (haipatikani)')),
            disabled: !providerAvailable(provider), choose: () => openProviderAuth(provider), external: true,
          })),
        ] },
      ...(signupWithCode ? otpTurns('signup') : [
      { id: 'identifier', prompt: identifierKind === 'phone' ? t('What’s your phone number?', 'Namba yako ya simu ni ipi?')
        : t('What’s your email address?', 'Anwani yako ya barua pepe ni ipi?'), value: email, change: change(setEmail),
        type: identifierKind === 'phone' ? 'tel' : 'email', autoComplete: 'username', privateAnswer: true,
        ...(identifierKind === 'phone' ? { pattern: '[+]?[0-9 ]{7,20}',
          hint: t('Include your country code, for example +255. This method uses a password.', 'Weka msimbo wa nchi, kwa mfano +255. Njia hii inatumia nenosiri.') } : {}) },
      { id: 'password', prompt: t('What password would you like to use?', 'Ungependa kutumia nenosiri gani?'),
        value: password, change: change(setPassword), type: 'password', minLength: 8, autoComplete: 'new-password',
        hint: t('Use at least 8 characters.', 'Tumia angalau herufi au tarakimu 8.') },
      { id: 'confirm', prompt: t('Can you type that password once more?', 'Andika nenosiri hilo tena.'),
        value: confirmPassword, change: change(setConfirmPassword), type: 'password', autoComplete: 'new-password' },
      ]),
    ];
    return <main lang={language} className="flex min-h-[100dvh] flex-col justify-center bg-[#f7f8f5] px-4 py-10">
      <SetupChat language={language} turns={turns} initialPosition={signupPosition} onPosition={setSignupPosition} submit={() => void (signupWithCode ? finishCode('signup') : submit())}
        finish={signupWithCode ? t('Verify code', 'Thibitisha msimbo') : t('Create account', 'Fungua akaunti')}
        busy={loading} error={error} beforeSubmit={<>
          <p>{t('By continuing, you agree to the KobeOS terms.', 'Ukiendelea, unakubali masharti ya KobeOS.')}</p>
          {signupWithCode && resend('signup')}
        </>}
        footer={<>
          <button type="button" disabled={loading} onClick={() => setGuest(true)}>{t('Skip for now', 'Ruka kwa sasa')}</button>
          <button type="button" disabled={loading} onClick={() => {
            setMode('signin'); setError(''); setEmail(''); setPassword(''); setConfirmPassword('');
          }}>{t('Already have an account? Sign in', 'Una akaunti? Ingia')}</button>
        </>} />
      {connection !== 'online' && connection !== 'checking' && <p role="status" className="mx-auto text-sm text-slate-600">
        {t(connectionMeta.label, 'Huduma ya Kobe Cloud haipatikani')} · <button type="button" onClick={checkConnection}>{t('Retry', 'Jaribu tena')}</button>
      </p>}
    </main>;
  }
  return (
    <div
      lang={language}
      className="min-h-[100dvh] overflow-y-auto overscroll-y-contain bg-[#071321] text-[#0a1728]"
      data-surface="startup"
      style={{
        '--bg-input': '#ffffff',
        '--border-secondary': '#cbd5e1',
        '--border-focus': '#ff7616',
        '--text-primary': '#0a1728',
        '--text-placeholder': '#94a3b8',
      } as React.CSSProperties}
    >
      <div className="relative grid min-h-[100dvh] lg:grid-cols-[.9fr_1.1fr]">
        <section className="relative hidden min-h-[100dvh] overflow-hidden bg-[#071321] p-10 text-white lg:flex lg:flex-col">
          <div className="absolute -left-40 top-1/3 h-96 w-96 rounded-full bg-blue-600/20 blur-3xl" />
          <div className="absolute -right-40 bottom-0 h-96 w-96 rounded-full bg-[#ff7616]/20 blur-3xl" />
          <div className="relative flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#ff7616] shadow-[0_12px_30px_rgba(255,118,22,.25)]">
              <img src={import.meta.env.BASE_URL + "icon-192.png"} alt="" className="h-full w-full rounded-xl" />
            </span>
            <div>
              <p className="font-black tracking-[0.18em]">KOBE</p>
              <p className="text-[9px] font-bold uppercase tracking-[0.2em] text-slate-500">Operating system</p>
            </div>
          </div>

          <div className="relative my-auto max-w-xl">
            <p className="mb-4 text-xs font-black uppercase tracking-[0.2em] text-[#ff8a3a]">{mode === 'create' ? t('First-time setup', 'Kuanza kutumia KobeOS') : t('Welcome back', 'Karibu tena')}</p>
            <h1 className="text-4xl font-black leading-tight tracking-[-0.04em] xl:text-5xl">
              Your business OS starts with your account.
            </h1>
            <p className="mt-5 max-w-lg text-sm leading-7 text-slate-400">
              Sign in once, choose only the apps your business needs, and receive an independent 14-day trial for every app you install.
            </p>
            <div className="mt-9 grid gap-3 sm:grid-cols-3">
              {[
                [ShieldCheck, 'Verified account', 'Your apps follow you'],
                [Store, 'Choose apps', 'Install only what fits'],
                [Sparkles, 'Kobe AI ready', 'Build and automate'],
              ].map(([Icon, title, description]) => {
                const FeatureIcon = Icon as typeof ShieldCheck;
                return (
                  <div key={String(title)} className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
                    <FeatureIcon className="h-5 w-5 text-[#ff8a3a]" />
                    <p className="mt-3 text-xs font-black">{String(title)}</p>
                    <p className="mt-1 text-[10px] text-slate-500">{String(description)}</p>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="relative flex items-center gap-2 text-[10px] font-semibold text-slate-500">
            <LockKeyhole className="h-3.5 w-3.5" />
            Account setup is encrypted in transit and requires Kobe Cloud.
          </div>
        </section>

        <section className="flex min-h-[100dvh] items-start justify-center bg-[#f4f6fa] px-4 py-6 sm:px-8 sm:py-8">
          <div className="w-full max-w-lg pb-6">
            <div className="mb-7 lg:hidden">
              <div className="flex items-center gap-2">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#ff7616] text-white"><img src={import.meta.env.BASE_URL + "icon-192.png"} alt="" className="h-full w-full rounded-xl" /></span>
                <span className="text-sm font-black tracking-[0.15em]">KOBE OS</span>
              </div>
            </div>

            <div className="rounded-[28px] border border-slate-200 bg-white p-5 shadow-[0_25px_70px_rgba(10,23,40,.09)] sm:p-8">
              <div className="mb-4 flex justify-end"><LanguageChoices compact /></div>
              <div className="mb-6">
                <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[#ff7616]">{mode === 'create' ? t('Account setup', 'Kuanzisha akaunti') : t('Account sign-in', 'Kuingia kwenye akaunti')}</p>
                <h2 className="mt-2 text-2xl font-black tracking-[-0.03em] text-[#0a1728]">
                  {mode === 'create' ? t('Create your Kobe account', 'Fungua akaunti yako ya Kobe') : t('Welcome back', 'Karibu tena')}
                </h2>
                <p className="mt-2 text-xs leading-5 text-slate-500">
                  {mode === 'create'
                    ? 'You can set up your business or go straight to the desktop.'
                    : t('Sign in to restore your apps, trials and subscriptions.', 'Ingia ili urejeshe programu, majaribio na usajili wako.')}
                </p>
              </div>

              <div className={`mb-5 flex items-center gap-3 rounded-2xl border p-3 ${connectionMeta.classes}`}>
                <span className="rounded-xl bg-white/70 p-2">
                  <ConnectionIcon className={`h-4 w-4 ${connection === 'checking' ? 'animate-spin' : ''}`} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-black">{connectionMeta.label}</p>
                  <p className="mt-0.5 text-[10px] opacity-70">{connectionMeta.detail}</p>
                </div>
                {connection !== 'online' && (
                  <button onClick={checkConnection} className="rounded-lg p-2 hover:bg-white/60" title={t('Retry connection', 'Jaribu kuunganisha tena')}>
                    <RefreshCw className="h-4 w-4" />
                  </button>
                )}
              </div>

              <div className="mb-5 grid grid-cols-2 rounded-xl bg-slate-100 p-1">
                {(['create', 'signin'] as const).map((item) => (
                  <button
                    key={item}
                    onClick={() => {
                      setMode(item);
                      setReturningCode(false);
                      setError('');
                    }}
                    className={`rounded-lg px-3 py-2.5 text-xs font-black transition ${
                      mode === item ? 'bg-white text-[#0a1728] shadow-sm' : 'text-slate-500'
                    }`}
                  >
                    {item === 'create' ? t('Create account', 'Fungua akaunti') : t('Sign in', 'Ingia')}
                  </button>
                ))}
              </div>

              {pendingProvider && <div role="status" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">
                <p className="font-bold">{providerNames[pendingProvider]} sign-in has not finished</p>
                <p>Complete any identity check in {providerNames[pendingProvider]}. If you returned without signing in, try again or use your KobeOS email or phone and password below.</p>
                <button type="button" onClick={() => { clearPendingOAuth(); setPendingProvider(null); setMode('signin'); }} className="mt-2 font-bold underline">Use email or phone instead</button>
              </div>}

              <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
                <button type="button" onClick={signInWithGoogle} disabled={loading || !providerAvailable('google')} className="flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:border-slate-400 disabled:opacity-50">
                  <span aria-hidden style={{ color: '#4285F4' }} className="text-base font-black">G</span>
                  {t('Sign in with Google', 'Ingia kupitia Google')}{providerAvailable('google') ? '' : t(' (unavailable)', ' (haipatikani)')}
                </button>
                <button type="button" onClick={signInWithTikTok} disabled={loading || !providerAvailable('tiktok')} className="flex h-11 items-center justify-center gap-2 rounded-xl bg-black text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50">
                  <span aria-hidden className="text-base">♪</span>
                  {t('Sign in with TikTok', 'Ingia kupitia TikTok')}{providerAvailable('tiktok') ? '' : t(' (unavailable)', ' (haipatikani)')}
                </button>
                <button type="button" onClick={signInWithMeta} disabled={loading || !providerAvailable('meta')} className="flex h-11 items-center justify-center gap-2 rounded-xl bg-[#0866ff] text-xs font-bold text-white hover:bg-[#075bd8] disabled:opacity-50">
                  <span aria-hidden className="text-base font-black">f</span>
                  {t('Sign in with Facebook', 'Ingia kupitia Facebook')}{providerAvailable('meta') ? '' : t(' (unavailable)', ' (haipatikani)')}
                </button>
              </div>

              <p className="mb-4 text-xs leading-5 text-slate-500">{t('Use a connected service, or sign in with your email or phone.', 'Tumia huduma iliyounganishwa, au ingia kwa barua pepe au namba ya simu.')}</p>

              <div className="mb-4 flex items-center gap-3">
                <div className="h-px flex-1 bg-slate-200" />
                <span className="text-[10px] text-slate-400">{t('or use email / phone', 'au tumia barua pepe / simu')}</span>
                <div className="h-px flex-1 bg-slate-200" />
              </div>

              <div className="mb-4 grid grid-cols-2 gap-2" role="group" aria-label="Account identifier">
                {(['email', 'phone'] as const).map(kind => <button key={kind} type="button" aria-pressed={identifierKind === kind}
                  onClick={() => { setIdentifierKind(kind); setEmail(''); setError(''); }}
                  className={`h-10 rounded-xl border text-xs font-bold ${identifierKind === kind ? 'border-orange-400 bg-orange-50 text-orange-800' : 'border-slate-200 text-slate-600'}`}>
                  {kind === 'email' ? t('Email address', 'Barua pepe') : t('Phone number', 'Namba ya simu')}
                </button>)}
              </div>

              {identifierKind === 'phone' && <div className="mb-3 space-y-2 text-xs text-slate-500">
                <p>{t('Use your country code, for example +255712345678.', 'Weka msimbo wa nchi, kwa mfano +255712345678.')}</p>
                {phoneCodeEnabled && <button type="button" className="font-bold text-blue-800 underline" disabled={loading}
                  onClick={() => { setReturningCode(true); setCode(''); setError(''); }}>
                  {t('Sign in with an SMS code', 'Ingia kwa msimbo wa SMS')}
                </button>}
              </div>}

              {/* A real <form> with named + identified fields so the browser's
                  password manager reliably offers to save the email/password
                  and autofills them on the next sign-in. */}
              <form onSubmit={(event) => { event.preventDefault(); if (!loading) submit(); }} className="space-y-3">
                {mode === 'create' && (
                  <label htmlFor="login-name" className="block text-[10px] font-black uppercase tracking-wide text-slate-500">
                    Your name or business
                    <div className="relative mt-2">
                      <User className="absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
                      <input
                        id="login-name"
                        name="name"
                        value={displayName}
                        onChange={(event) => setDisplayName(event.target.value)}
                        placeholder="Amina Joseph"
                        autoComplete="name"
                        className="h-12 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-3 text-sm font-semibold outline-none focus:border-[#ff7616]"
                      />
                    </div>
                  </label>
                )}
                <label htmlFor="login-email" className="block text-[10px] font-black uppercase tracking-wide text-slate-500">
                  {identifierKind === 'phone' ? t('Phone number', 'Namba ya simu') : t('Email address', 'Barua pepe')}
                  <div className="relative mt-2">
                    <Mail className="absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
                    <input
                      id="login-email"
                      name="identifier"
                      type={identifierKind === 'phone' ? 'tel' : 'email'}
                      inputMode={identifierKind === 'phone' ? 'tel' : 'email'}
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder={identifierKind === 'phone' ? '+255712345678' : 'you@business.com'}
                      autoComplete="username"
                      className="h-12 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-3 text-sm font-semibold outline-none focus:border-[#ff7616]"
                    />
                  </div>
                </label>
                <label htmlFor="login-password" className="block text-[10px] font-black uppercase tracking-wide text-slate-500">
                  {t('Password', 'Nenosiri')}
                  <div className="relative mt-2">
                    <LockKeyhole className="absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
                    <input
                      id="login-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder={t('At least 8 characters', 'Angalau herufi au tarakimu 8')}
                      autoComplete={mode === 'create' ? 'new-password' : 'current-password'}
                      className="h-12 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-11 text-sm font-semibold outline-none focus:border-[#ff7616]"
                    />
                    <button type="button" onClick={() => setShowPassword((value) => !value)} className="absolute right-3 top-3 rounded-lg p-1 text-slate-400 hover:bg-slate-100">
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </label>
                {mode === 'create' && (
                  <label htmlFor="login-confirm" className="block text-[10px] font-black uppercase tracking-wide text-slate-500">
                    Confirm password
                    <div className="relative mt-2">
                      <Check className="absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
                      <input
                        id="login-confirm"
                        name="confirm-password"
                        type={showPassword ? 'text' : 'password'}
                        value={confirmPassword}
                        onChange={(event) => setConfirmPassword(event.target.value)}
                        placeholder="Repeat your password"
                        autoComplete="new-password"
                        className="h-12 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-3 text-sm font-semibold outline-none focus:border-[#ff7616]"
                      />
                    </div>
                  </label>
                )}

                {error && (
                  <div className="mt-4 rounded-xl border border-red-100 bg-red-50 px-3 py-2.5 text-xs font-semibold leading-5 text-red-700">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#0a1728] text-sm font-black text-white transition hover:bg-[#14253b] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : mode === 'create' ? t('Create account', 'Fungua akaunti') : t('Sign in to KobeOS', 'Ingia kwenye KobeOS')}
                  {!loading && <ArrowRight className="h-4 w-4" />}
                </button>
              </form>

              {mode === 'signin' && (
                <div className="mt-2 text-center">
                  <button type="button" onClick={() => { setFpOpen((v) => !v); setFpMsg(''); }} className="text-[11px] text-slate-500 hover:text-slate-800">
                    {t('Forgot password?', 'Umesahau nenosiri?')}
                  </button>
                </div>
              )}
              {fpOpen && (
                <div className="mt-2 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                  {fpStage === 'request' ? (
                    <button onClick={sendResetCode} disabled={loading || !email.trim()} className="h-9 w-full rounded-lg bg-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-300 disabled:opacity-50">Send reset code to {email.trim() || 'your email'}</button>
                  ) : (
                    <>
                      <input value={fpToken} onChange={(e) => setFpToken(e.target.value)} placeholder="Reset code" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none" />
                      <input type="password" value={fpNewPass} onChange={(e) => setFpNewPass(e.target.value)} placeholder="New password (8+ chars)" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none" />
                      <button onClick={submitReset} disabled={loading} className="h-9 w-full rounded-lg bg-[#0a1728] text-xs font-bold text-white disabled:opacity-50">Set new password</button>
                    </>
                  )}
                  {fpMsg && <p className="text-[10px] text-slate-500">{fpMsg}</p>}
                </div>
              )}

              <p className="mt-4 text-center text-[9px] leading-4 text-slate-400">
                By continuing, you agree to the KobeOS terms. Trials begin only when you install an app.
              </p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
