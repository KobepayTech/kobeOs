import { useKobeCopy, useKobeLanguage } from '@/lib/kobe-language';
import { LanguageChoices } from '@/components/LanguageChoices';
import GuidedBusinessSetup from '@/components/GuidedBusinessSetup';
import { useSystemMode } from '@/hooks/useSystemMode';
import { useEffect, useState } from 'react';
import { BrowserRouter, HashRouter, Routes, Route, Navigate, useNavigate } from 'react-router-dom';

/* Real OS shell — delegates to the full Desktop environment */
import { Desktop } from '@/os/Desktop';

/* Auth & shared chrome */
import LoginScreen from '@/components/LoginScreen';
import LiveModeBanner from '@/components/LiveModeBanner';
import OnboardingChecklist from '@/components/OnboardingChecklist';
import { fetchOnboarding } from '@/lib/onboarding';
import { ShopSwitcher } from '@/components/ShopSwitcher';

/* Direct-access pages (outside the OS window manager) */
import SystemSettings from '@/components/SystemSettings';
import FileManager from '@/components/FileManager';
import AppStore from '@/components/AppStore';
import KobeOSInstaller from '@/components/KobeOSInstaller';
import InstallLandingPage from '@/components/InstallLandingPage';
import KobeSecurity from '@/modules/kobe-security/KobeSecurity';
import HotelSecurity from '@/modules/kobe-hotel/security/HotelSecurity';
import KobeStudio from '@/modules/kobe-studio/KobeStudio';

/* Mobile webapp — entry at /m/:slug, reachable via the QR generated in the
 * store editor. Sellers and admin use this for POS, PO, EOD, etc. on a
 * phone. Has its own sign-in inside MobileShell so it doesn't depend on
 * the desktop OS login. */
import MobileShell, { MobileHome } from '@/mobile/MobileShell';
import MobilePOS from '@/mobile/MobilePOS';
import MobilePO from '@/mobile/MobilePO';
import MobileImageOrder from '@/mobile/MobileImageOrder';
import MobileEod from '@/mobile/MobileEod';
import MobileSummary from '@/mobile/MobileSummary';
import MobileInventory from '@/mobile/MobileInventory';
import MobileHotelDepartmentOrder from '@/mobile/MobileHotelDepartmentOrder';
import MobileOrders from '@/mobile/MobileOrders';
import {
  getStoredAuthUser,
  hasStoredSession,
  type AuthUser,
} from '@/lib/auth';
import { useOSStore } from '@/os/store';

const ENTITLEMENT_OWNER_KEY = 'kobeos_entitlement_owner';

function isElectronShell(): boolean {
  return typeof window !== 'undefined' && 'kobeOS' in window;
}

function initialAccount(): AuthUser | null {
  const stored = getStoredAuthUser();
  if (!stored || !hasStoredSession()) return null;

  // Entitlements are persisted for offline continuity, so explicitly bind
  // that cache to the account that downloaded it. Without this check, a
  // different account on the same computer could briefly inherit the prior
  // user's installed/paid apps while Kobe Cloud was loading.
  try {
    if (localStorage.getItem(ENTITLEMENT_OWNER_KEY) !== stored.id) {
      useOSStore.getState().setAppEntitlements([]);
      localStorage.setItem(ENTITLEMENT_OWNER_KEY, stored.id);
    }
  } catch {
    useOSStore.getState().setAppEntitlements([]);
  }
  return stored;
}

const Router = isElectronShell()
  ? HashRouter
  : BrowserRouter;

/**
 * Thin App shell that:
 *  1. Handles authentication (login screen ↔ localStorage)
 *  2. Keeps /install routes public (shareable install links)
 *  3. Delegates the authenticated desktop to the real OS shell
 *     (src/os/Desktop.tsx) which uses appRegistry and the proper
 *     WindowManager / Taskbar.
 */
const setupCompleteKey = (userId: string) => `kobeos_store_onboarding_complete:${userId}`;
const setupDeferredKey = (userId: string) => `kobeos_store_onboarding_deferred:${userId}`;

function hasEnteredWorkspace(userId: string): boolean {
  try {
    return localStorage.getItem(setupCompleteKey(userId)) === 'true'
      || localStorage.getItem(setupDeferredKey(userId)) === 'true';
  } catch { return false; }
}

function FirstRunRoutes({ liveUsb, checking, accountName, onEnter }: {
  liveUsb: boolean;
  checking: boolean;
  accountName?: string;
  onEnter: (finished: boolean) => void;
}) {
  const navigate = useNavigate();
  const t = useKobeCopy();
  const enter = (finished: boolean) => {
    onEnter(finished);
    navigate('/', { replace: true });
  };
  return <Routes>
    {liveUsb && <Route path="/installer" element={<KobeOSInstaller />} />}
    <Route path="/setup" element={
      checking ? <main className="grid min-h-[100dvh] place-items-center bg-[#071321] px-5 text-white">
        <section className="text-center">
          <h1 className="text-xl font-semibold">{t('Preparing your workspace', 'Tunaandaa eneo lako la kazi')}</h1>
          <p role="status" className="my-3 text-sm text-slate-300">{t('Checking whether you already finished setup.', 'Tunakagua ikiwa tayari umekamilisha maandalizi.')}</p>
          <button type="button" className="rounded-xl border px-4 py-2" onClick={() => enter(false)}>{t('Open desktop now', 'Fungua eneo kazi sasa')}</button>
          <div className="mt-4"><LanguageChoices compact /></div>
        </section>
      </main> : <GuidedBusinessSetup firstRun accountName={accountName} onComplete={() => enter(true)}
        onDefer={() => enter(false)} onChooseApps={() => navigate('/store')} />
    } />
    <Route path="/store" element={<AppStore onboarding onComplete={() => enter(false)} onAppOpened={() => enter(false)}
      onBackToSetup={() => navigate('/setup')} />} />
    <Route path="*" element={<Navigate to="/setup" replace />} />
  </Routes>;
}

function StandaloneAppStore() {
  const navigate = useNavigate();
  return <AppStore onAppOpened={() => navigate('/', { replace: true })} />;
}

export default function App() {
  const systemMode = useSystemMode();
  const language = useKobeLanguage();
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  const [user, setUser] = useState<AuthUser | null>(initialAccount);
  const [storeSetupComplete, setStoreSetupComplete] = useState(() => {
    const user = getStoredAuthUser();
    return !!user && hasEnteredWorkspace(user.id);
  });
  const [setupCheckedFor, setSetupCheckedFor] = useState<string | null>(null);

  // a returning account can be set up on another device; let the server
  // answer before we offer to create a workspace. The escape hatch is always
  // available, even when this account's API cannot be reached.
  useEffect(() => {
    if (!user || storeSetupComplete || setupCheckedFor === user.id) return;
    const abort = new AbortController();
    const completeCheck = () => setSetupCheckedFor(user.id);
    const timeout = window.setTimeout(() => { abort.abort(); completeCheck(); }, 4000);
    void fetchOnboarding(abort.signal).then((state) => {
      if (abort.signal.aborted) return;
      window.clearTimeout(timeout);
      if (state?.completed) {
        try { localStorage.setItem(setupCompleteKey(user.id), 'true'); }
        catch { /* storage may be unavailable */ }
        setStoreSetupComplete(true);
      }
      completeCheck();
    });
    return () => { window.clearTimeout(timeout); abort.abort(); };
  }, [user, storeSetupComplete, setupCheckedFor]);

  const handleLogin = (account: AuthUser, created: boolean) => {
    useOSStore.getState().setAppEntitlements([]);
    try { localStorage.setItem(ENTITLEMENT_OWNER_KEY, account.id); }
    catch { /* storage may be unavailable */ }
    setSetupCheckedFor(created ? account.id : null);
    setUser(account);
    setStoreSetupComplete(hasEnteredWorkspace(account.id));
  };

  /* ---- Public routes (no desktop-OS auth required) ----
   * /m/* is the mobile webapp: gated by its own JWT sign-in inside
   * MobileShell so a seller on their phone doesn't need to go through
   * the desktop login first.
   */
  if (!user) {
    return (
      <Router>
        {systemMode === 'live-usb' && <LiveModeBanner />}
        <Routes>
          {systemMode === 'live-usb' && <Route path="/installer" element={<KobeOSInstaller />} />}
          <Route path="/install" element={<InstallLandingPage />} />
          <Route path="/install/:appId" element={<InstallLandingPage />} />
          <Route path="/m/:slug" element={<MobileShell />}>
            <Route index element={<MobileHome />} />
            <Route path="pos" element={<MobilePOS />} />
            <Route path="po" element={<MobilePO />} />
            <Route path="image-order" element={<MobileImageOrder />} />
            <Route path="eod" element={<MobileEod />} />
            <Route path="summary" element={<MobileSummary />} />
            <Route path="inventory" element={<MobileInventory />} />
            <Route path="hotel/bar" element={<MobileHotelDepartmentOrder department="bar" />} />
            <Route path="hotel/kitchen" element={<MobileHotelDepartmentOrder department="kitchen" />} />
            <Route path="hotel/cleaning" element={<MobileHotelDepartmentOrder department="cleaning" />} />
            <Route path="hotel/room-amenities" element={<MobileHotelDepartmentOrder department="room-amenities" />} />
            <Route path="orders" element={<MobileOrders />} />
          </Route>
          <Route path="*" element={<LoginScreen onLogin={handleLogin} />} />
        </Routes>
      </Router>
    );
  }

  if (!storeSetupComplete) {
    const liveUsb = systemMode === 'live-usb';
    return <Router>
      {liveUsb && <LiveModeBanner />}
      <FirstRunRoutes liveUsb={liveUsb} checking={setupCheckedFor !== user.id} accountName={user.displayName} onEnter={(finished) => {
        try { localStorage.setItem(finished ? setupCompleteKey(user.id) : setupDeferredKey(user.id), 'true'); }
        catch { /* storage may be unavailable */ }
        setStoreSetupComplete(true);
      }} />
    </Router>;
  }

  /* ---- Authenticated shell ---- */
  return (
    <Router>
      <LiveModeBanner />

      <div className="fixed top-1 right-2 z-50">
        <ShopSwitcher compact />
      </div>

      <Routes>
        {/* Root route renders the full OS desktop environment */}
        <Route
          path="/"
          element={
            <div className="relative w-screen h-screen overflow-hidden">
              <Desktop />
              <div className="pointer-events-none fixed bottom-16 right-3 z-40">
                <div className="pointer-events-auto">
                  <OnboardingChecklist />
                </div>
              </div>
            </div>
          }
        />

        {/* Direct-access routes — rendered outside the OS window manager */}
        <Route path="/installer" element={<KobeOSInstaller />} />
        <Route path="/settings" element={<SystemSettings />} />
        <Route path="/files" element={<FileManager />} />
        <Route path="/store" element={<StandaloneAppStore />} />
        <Route path="/security" element={<KobeSecurity />} />
        <Route path="/hotel-security" element={<HotelSecurity />} />
        <Route path="/studio" element={<KobeStudio />} />

        {/* Install routes (also reachable when authenticated) */}
        <Route path="/install" element={<InstallLandingPage />} />
        <Route path="/install/:appId" element={<InstallLandingPage />} />

        {/* Mobile webapp — same routes work whether or not the desktop
         *  login has happened first. */}
        <Route path="/m/:slug" element={<MobileShell />}>
          <Route index element={<MobileHome />} />
          <Route path="pos" element={<MobilePOS />} />
          <Route path="po" element={<MobilePO />} />
          <Route path="image-order" element={<MobileImageOrder />} />
          <Route path="eod" element={<MobileEod />} />
          <Route path="summary" element={<MobileSummary />} />
            <Route path="inventory" element={<MobileInventory />} />
            <Route path="hotel/bar" element={<MobileHotelDepartmentOrder department="bar" />} />
            <Route path="hotel/kitchen" element={<MobileHotelDepartmentOrder department="kitchen" />} />
            <Route path="hotel/cleaning" element={<MobileHotelDepartmentOrder department="cleaning" />} />
            <Route path="hotel/room-amenities" element={<MobileHotelDepartmentOrder department="room-amenities" />} />
          <Route path="orders" element={<MobileOrders />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Router>
  );
}
