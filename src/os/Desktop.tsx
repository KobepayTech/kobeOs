import { LanguageChoices } from '@/components/LanguageChoices';
import { useKobeCopy, useKobeLanguage } from '@/lib/kobe-language';
import OnboardingChecklist from '@/components/OnboardingChecklist';
import { DesktopStarter } from '@/components/DesktopStarter';
import { readDesktopTasks, saveDesktopTasks, type DesktopTask as Task } from '@/lib/desktop-tasks';
import GuidedBusinessSetup from '@/components/GuidedBusinessSetup';
import { useState, useCallback, useEffect, useRef } from 'react';
import { getInstalledAppRegistry } from './registry';
import {
  Search,
  Mic,
  MessageSquare,
  Calendar,
  FolderOpen,
  Settings,
  Image,
  StickyNote,
  Store as StoreIcon,
  CreditCard,
  Circle,
  CheckCircle2,
  Plus,
  Clock,
  BarChart3,
  Building2,
  Zap,
  Plane, Truck, Printer, Users, Wallet, Shield, Code2, Clapperboard, Sparkles,
  StickyNote as NotepadIcon,
  MessageCircle,
  CheckSquare,
  Moon, User as UserIcon, type LucideIcon,
} from 'lucide-react';
import { useOSStore } from './store';
import { API_BASE } from '@/lib/api';
import { listAppEntitlements } from '@/lib/appMarketplace';
import { wallpapers } from './theme';
import { useTheme } from './useTheme';
import { ContextMenu } from './ContextMenu';
import { WindowManager } from './WindowManager';
import { Taskbar } from './Taskbar';
import { GlobalAssistant } from './GlobalAssistant';
import SafeModeBanner from './SafeModeBanner';
import { ContextualInstallPrompt } from './ContextualInstallPrompt';

/* ------------------------------------------------------------------ */
/*  Bokeh orb background  - lavender/purple tones                     */
/* ------------------------------------------------------------------ */
function BokehBackground() {
  const orbs = [
    { x: 15, y: 20, size: 320, color: 'rgba(180,170,230,0.35)', blur: 90 },
    { x: 75, y: 15, size: 280, color: 'rgba(200,180,240,0.30)', blur: 100 },
    { x: 50, y: 60, size: 380, color: 'rgba(160,190,250,0.28)', blur: 110 },
    { x: 85, y: 75, size: 240, color: 'rgba(190,160,235,0.30)', blur: 80 },
    { x: 25, y: 80, size: 300, color: 'rgba(170,180,245,0.25)', blur: 95 },
    { x: 60, y: 35, size: 220, color: 'rgba(200,195,250,0.22)', blur: 70 },
    { x: 10, y: 50, size: 260, color: 'rgba(175,165,235,0.28)', blur: 85 },
    { x: 90, y: 45, size: 290, color: 'rgba(155,185,245,0.25)', blur: 105 },
  ];

  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none">
      {orbs.map((orb, i) => (
        <div
          key={i}
          className="absolute rounded-full animate-float"
          style={{
            left: `${orb.x}%`,
            top: `${orb.y}%`,
            width: orb.size,
            height: orb.size,
            background: `radial-gradient(circle, ${orb.color} 0%, transparent 70%)`,
            filter: `blur(${orb.blur}px)`,
            animationDelay: `${i * 1.5}s`,
            animationDuration: `${12 + i * 2}s`,
            transform: 'translate(-50%, -50%)',
          }}
        />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Live Clock Component                                               */
/* ------------------------------------------------------------------ */
function LiveClock() {
  const [time, setTime] = useState(new Date());

  useEffect(() => {
    const interval = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(interval);
  }, []);

  const hours = String(time.getHours()).padStart(2, '0');
  const minutes = String(time.getMinutes()).padStart(2, '0');

  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dayName = days[time.getDay()];
  const monthName = months[time.getMonth()];
  const dateNum = time.getDate();

  return (
    <div className="flex flex-col items-center gap-0.5">
      <div
        className="text-[48px] font-light tracking-tight leading-none"
        style={{
          color: 'var(--os-text-primary)',
          fontFamily: "'Inter', Georgia, serif",
        }}
      >
        {hours}:{minutes}
      </div>
      <div
        className="text-[16px] font-normal"
        style={{ color: 'var(--os-text-secondary)' }}
      >
        {dayName}, {monthName} {dateNum}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Left widget rail — fills the left side of the desktop so the      */
/*  layout doesn't have an empty gutter. Stacks weather + a 2x2 grid  */
/*  of one-tap app shortcuts and a tasks card.                        */
/* ------------------------------------------------------------------ */
function LeftWidgetRail({ tasks }: { tasks: Task[] }) {
  const { launchApp } = useOSStore();
  const t = useKobeCopy();
  const language = useKobeLanguage();
  const now = new Date();
  const locale = language === 'sw' ? 'sw-TZ' : 'en-TZ';
  const fullDate = new Intl.DateTimeFormat(locale, { weekday: 'long', month: 'long', day: 'numeric' }).format(now);
  const incompleteCount = tasks.filter((t) => !t.completed).length;
  const widgetCard =
    'glass rounded-2xl transition-all duration-200 hover:scale-[1.02] cursor-pointer overflow-hidden';

  return (
    <aside className="w-64 shrink-0 hidden lg:flex flex-col gap-3 pt-2">
      <button type="button" className={`${widgetCard} p-4 text-left`} onClick={() => launchApp('calendar')}>
        <span className="block text-xs font-medium" style={{ color: 'var(--os-text-secondary)' }}>{t('Today', 'Leo')}</span>
        <span className="block text-lg font-medium mt-1" style={{ color: 'var(--os-text-primary)' }}>{fullDate}</span>
      </button>

      {/* 2×2 app shortcut grid */}
      <div className="grid grid-cols-2 gap-3">
        <WidgetTile
          Icon={Clock}
          label={t("Clock", "Saa")}
          onClick={() => launchApp('clock')}
          accent="var(--os-accent)"
        />
        <WidgetTile
          Icon={Calendar}
          label={t("Calendar", "Kalenda")}
          onClick={() => launchApp('calendar')}
          accent="var(--os-accent)"
        />
        <WidgetTile
          Icon={NotepadIcon}
          label={t("Notes", "Maandishi")}
          onClick={() => launchApp('notepad')}
          accent="var(--os-accent)"
        />
        <WidgetTile
          Icon={MessageCircle}
          label={t("Messages", "Ujumbe")}
          onClick={() => launchApp('chat')}
          accent="var(--os-accent)"
        />
      </div>

      {/* Tasks card */}
      <section className={`${widgetCard} p-4 text-left`}>
        <div className="flex items-center justify-between mb-1">
          <span
            className="text-xs font-semibold"
            style={{ color: 'var(--os-text-primary)' }}
          >
            {t('Tasks', 'Kazi')}
          </span>
          <CheckSquare className="w-4 h-4" style={{ color: 'var(--os-success)' }} />
        </div>
        <div
          className="text-2xl font-bold leading-none"
          style={{ color: 'var(--os-text-primary)' }}
        >
          {incompleteCount}
        </div>
        <span
          className="text-[11px] font-medium"
          style={{ color: 'var(--os-text-secondary)' }}
        >
          {t(incompleteCount === 1 ? 'task left' : 'tasks left', 'kazi zilizobaki')}
        </span>
      </section>
    </aside>
  );
}

function WidgetTile({
  Icon, label, onClick, accent,
}: {
  Icon: LucideIcon;
  label: string;
  onClick: () => void;
  accent: string;
}) {
  return (
    <button
      onClick={onClick}
      className="glass rounded-2xl transition-all duration-200 hover:scale-105 cursor-pointer p-3 flex flex-col items-center justify-center gap-1.5 aspect-square"
    >
      <Icon className="w-6 h-6" style={{ color: accent }} />
      <span
        className="text-[11px] font-semibold"
        style={{ color: 'var(--os-text-primary)' }}
      >
        {label}
      </span>
    </button>
  );
}

function RightAccountPanel({ displayName }: { displayName?: string }) {
  const t = useKobeCopy();
  const launchApp = useOSStore(state => state.launchApp);
  const theme = useOSStore(state => state.settings.theme);
  const toggleTheme = useOSStore(state => state.toggleTheme);
  return (
    <aside className="w-64 shrink-0 hidden lg:flex flex-col gap-3 pt-2">
      <button type="button" onClick={() => launchApp('settings')} className="glass rounded-2xl p-4 flex items-center gap-3 text-left">
        <UserIcon aria-hidden className="w-5 h-5 text-indigo-500 shrink-0" />
        <span className="min-w-0">
          <span className="block text-sm font-semibold truncate" style={{ color: 'var(--os-text-primary)' }}>
            {displayName?.trim() || t('KobeOS account', 'Akaunti ya KobeOS')}
          </span>
          <span className="block text-xs" style={{ color: 'var(--os-text-secondary)' }}>{t('Settings', 'Mipangilio')}</span>
        </span>
      </button>
      <button type="button" aria-pressed={theme === 'dark'} onClick={toggleTheme}
        className="glass rounded-2xl p-4 flex items-center gap-3 text-left text-sm font-semibold" style={{ color: 'var(--os-text-primary)' }}>
        <Moon aria-hidden className="w-5 h-5 text-indigo-500" />{t('Dark appearance', 'Mwonekano mweusi')}
      </button>
    </aside>
  );
}

/* ------------------------------------------------------------------ */
/*  App shortcut data                                                  */
/* ------------------------------------------------------------------ */
const appShortcuts = [
  { id: 'package-manager', label: 'App Store', icon: StoreIcon, appId: 'package-manager', iconBg: 'linear-gradient(135deg, rgba(255,118,22,0.28), rgba(251,146,60,0.18))' },
  { id: 'subscriptions', label: 'Subscriptions', icon: CreditCard, appId: 'subscriptions', iconBg: 'linear-gradient(135deg, rgba(59,130,246,0.30), rgba(45,212,191,0.22))' },
  { id: 'cargo-tz-ops', label: 'CargoTZ', icon: Truck, appId: 'cargo-tz-ops', iconBg: 'linear-gradient(135deg, rgba(16,185,129,0.36), rgba(5,150,105,0.22))' },
  { id: 'kobe-assistant', label: 'Ask Kobe', icon: Sparkles, appId: 'kobe-assistant', iconBg: 'linear-gradient(135deg, rgba(99,102,241,0.30), rgba(147,51,234,0.22))' },
  { id: 'chat', label: 'Messages', icon: MessageSquare, appId: 'chat', iconBg: 'linear-gradient(135deg, rgba(123,140,222,0.25), rgba(167,139,250,0.20))' },
  { id: 'calendar', label: 'Calendar', icon: Calendar, appId: 'calendar', iconBg: 'linear-gradient(135deg, rgba(96,165,250,0.25), rgba(123,140,222,0.20))' },
  { id: 'files', label: 'Files', icon: FolderOpen, appId: 'file-manager', iconBg: 'linear-gradient(135deg, rgba(167,139,250,0.25), rgba(192,132,252,0.20))' },
  { id: 'settings', label: 'Settings', icon: Settings, appId: 'settings', iconBg: 'linear-gradient(135deg, rgba(99,102,241,0.25), rgba(123,140,222,0.20))' },
  { id: 'erp', label: 'ERP', icon: BarChart3, appId: 'erp-dashboard', iconBg: 'linear-gradient(135deg, rgba(132,204,22,0.25), rgba(163,230,53,0.20))' },
  { id: 'posys', label: 'Property', icon: Building2, appId: 'property', iconBg: 'linear-gradient(135deg, rgba(234,179,8,0.25), rgba(250,204,21,0.20))' },
  { id: 'photos', label: 'Photos', icon: Image, appId: 'image-viewer', iconBg: 'linear-gradient(135deg, rgba(236,72,153,0.25), rgba(244,114,182,0.20))' },
  { id: 'notes', label: 'Notes', icon: StickyNote, appId: 'notepad', iconBg: 'linear-gradient(135deg, rgba(249,115,22,0.25), rgba(251,146,60,0.20))' },
  { id: 'cargo', label: 'KOBECARGO', icon: Plane, appId: 'cargo', iconBg: 'linear-gradient(135deg, rgba(6,182,212,0.25), rgba(34,211,238,0.20))' },
  { id: 'kobe-print', label: 'KobePrint', icon: Printer, appId: 'kobe-print', iconBg: 'linear-gradient(135deg, rgba(99,102,241,0.25), rgba(123,140,222,0.20))' },
  { id: 'kobe-studio', label: 'Kobe Studio', icon: Clapperboard, appId: 'kobe-studio', iconBg: 'linear-gradient(135deg, rgba(244,114,182,0.25), rgba(167,139,250,0.20))' },
  { id: 'creator', label: 'Creator', icon: Users, appId: 'creator', iconBg: 'linear-gradient(135deg, rgba(167,139,250,0.25), rgba(192,132,252,0.20))' },
  { id: 'kobe-hotel', label: 'KobeHotel', icon: Building2, appId: 'kobe-hotel', iconBg: 'linear-gradient(135deg, rgba(96,165,250,0.25), rgba(59,130,246,0.20))' },
  { id: 'kobe-pay', label: 'KobePay', icon: Wallet, appId: 'kobe-pay', iconBg: 'linear-gradient(135deg, rgba(34,197,94,0.25), rgba(74,222,128,0.20))' },
  { id: 'kobetech-admin', label: 'Kobetech', icon: Shield, appId: 'kobetech-admin', iconBg: 'linear-gradient(135deg, rgba(99,102,241,0.25), rgba(123,140,222,0.20))' },
  { id: 'kobetech-devops', label: 'DevOps', icon: Code2, appId: 'kobetech-devops', iconBg: 'linear-gradient(135deg, rgba(99,102,241,0.25), rgba(167,139,250,0.20))' },
];

/* ------------------------------------------------------------------ */
/*  Desktop component                                                  */
/* ------------------------------------------------------------------ */
export function Desktop({ ownerId, displayName, onSetupNavigate }: { ownerId?: string; displayName?: string; onSetupNavigate?: (href: string) => void } = {}) {
  useTheme();
  const t = useKobeCopy();
  const {
    launchApp,
    showContextMenu,
    hideContextMenu,
    contextMenu,
    setApps,
    setAppEntitlements,
    isAppInstalled,
  } = useOSStore();

  const [refreshRevision, refreshDesktop] = useState(0);
  const updateSettings = useOSStore(state => state.updateSettings);

  // Register the full catalogue, then restore only the apps this account has
  // installed. Trials and paid periods are authoritative on Kobe Cloud.
  useEffect(() => {
    let active = true;
    setApps(getInstalledAppRegistry());
    void listAppEntitlements().then(records => {
      if (active) setAppEntitlements(records);
    });
    return () => { active = false; };
  }, [ownerId, refreshRevision, setApps, setAppEntitlements]);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  /* tasks */
  const [tasks, setTasks] = useState<Task[]>(() => readDesktopTasks(ownerId));
  useEffect(() => { saveDesktopTasks(ownerId, tasks); }, [ownerId, tasks]);
  const [newTaskText, setNewTaskText] = useState('');
  const [showAddTask, setShowAddTask] = useState(false);

  /* keyboard shortcut: press 's' to focus search */
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (
        e.key === 's' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const toggleTask = useCallback((id: string) => {
    setTasks((prev) =>
      prev.map((t) => (t.id === id ? { ...t, completed: !t.completed } : t))
    );
  }, []);

  const addTask = useCallback(() => {
    if (!newTaskText.trim()) return;
    const newTask: Task = {
      id: globalThis.crypto?.randomUUID?.() ?? `task_${Date.now()}_${Math.random()}`,
      text: newTaskText.trim(),
      completed: false,
    };
    setTasks((prev) => [...prev, newTask]);
    setNewTaskText('');
    setShowAddTask(false);
  }, [newTaskText]);

  const handleBgRightClick = useCallback(
    (e: React.MouseEvent) => {
      if (e.defaultPrevented || (e.target as Element).closest('button, input, textarea, a, [role="dialog"], [data-window-content]')) return;
      e.preventDefault();
      showContextMenu(e.clientX, e.clientY, [
        {
          id: 'refresh',
          label: t('Refresh', 'Onyesha upya'),
          icon: 'RefreshCw',
          action: () => refreshDesktop(previous => previous + 1),
        },
        {
          id: 'background',
          label: t('Change Background', 'Badilisha mandharinyuma'),
          icon: 'Image',
          action: () => setBackgroundPickerOpen(true),
        },
      ]);
    },
    [showContextMenu, t]
  );

  const [backgroundPickerOpen, setBackgroundPickerOpen] = useState(false);

  const availableShortcuts = appShortcuts.filter((app) =>
    isAppInstalled(app.appId)
  );
  const filteredApps = availableShortcuts.filter((a) =>
    a.label.toLowerCase().includes(searchQuery.toLowerCase())
  );

  /* ── render ── */
  return (
    <div
      className="absolute inset-0 overflow-hidden"
      style={{
        background: 'var(--os-wallpaper)',
      }}
      onContextMenu={handleBgRightClick}
    >
      <BokehBackground />
      {backgroundPickerOpen && (
        <dialog ref={element => { if (element && !element.open) element.showModal(); }}
          aria-labelledby="wallpaper-title" onClose={() => setBackgroundPickerOpen(false)}
          className="w-[min(90vw,28rem)] rounded-3xl border border-white/15 bg-slate-900 p-6 text-white shadow-2xl backdrop:bg-black/45">
          <h2 id="wallpaper-title" className="text-lg font-semibold">{t('Change Background', 'Badilisha mandharinyuma')}</h2>
          <p className="mt-1 text-sm text-slate-300">{t('Choose a wallpaper for this device.', 'Chagua mandharinyuma ya kifaa hiki.')}</p>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {wallpapers.map(wallpaper => (
              <button type="button" key={wallpaper.name} onClick={() => {
                updateSettings({ wallpaper: wallpaper.value });
                setBackgroundPickerOpen(false);
              }} className="overflow-hidden rounded-xl border border-white/20 bg-white/5 text-sm hover:border-white/70">
                <span aria-hidden className="block h-14" style={{ background: wallpaper.value }} />
                <span className="block px-1 py-2">{wallpaper.name}</span>
              </button>
            ))}
          </div>
          <form method="dialog" className="mt-4 flex justify-end">
            <button className="rounded-lg px-3 py-1.5 text-sm hover:bg-white/10">{t('Cancel', 'Ghairi')}</button>
          </form>
        </dialog>
      )}

      {/* OTA update banner — appears when the backend reports a new build hash */}
      <UpdateBanner />

      {/* Electron shell update banner — appears when electron-updater finds
          a new binary release on GitHub (signed, GPG-verified by main.cjs). */}
      <ShellUpdateBanner />

      {/* Main content container */}
      <div className="relative z-10 h-full flex flex-col overflow-y-auto scrollbar-hide">
        {/* ── Top Bar ── */}
        <div className="w-full max-w-[1600px] mx-auto px-6 pt-5 pb-2 flex items-center justify-between shrink-0">
          {/* Logo */}
          <div className="flex items-center gap-2.5">
            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center shadow-lg"
              style={{
                background: 'linear-gradient(135deg, var(--os-accent), #A78BFA)',
              }}
            >
              <Zap className="w-4 h-4 text-white" />
            </div>
            <span
              className="text-lg font-bold tracking-[0.2em] uppercase"
              style={{ color: 'var(--os-text-primary)' }}
            >
              KOBE
            </span>
          </div>

          <button type="button" aria-label={t('Settings', 'Mipangilio')} onClick={() => launchApp('settings')}
            className="w-9 h-9 rounded-xl grid place-items-center hover:bg-black/5 dark:hover:bg-white/10">
            <Settings aria-hidden size={18} style={{ color: 'var(--os-text-secondary)' }} />
          </button>
        </div>

        {/* ── 3-column main layout: left widgets | center | right admin ── */}
        <div className="flex-1 w-full max-w-[1600px] mx-auto px-6 pb-8 grid grid-cols-1 lg:grid-cols-[16rem_minmax(0,1fr)_16rem] gap-6 items-start">

          {/* LEFT: widget rail */}
          <LeftWidgetRail tasks={tasks} />

          {/* CENTER: clock + search + apps + tasks */}
          <div className="flex flex-col items-center pt-2">
          {/* Live Clock */}
          <div className="mb-5">
            <LiveClock />
          </div>

          {/* Search bar */}
          <div
            className="w-full max-w-xl relative mb-2 transition-all duration-300"
            style={{
              transform: searchFocused ? 'scale(1.02)' : 'scale(1)',
            }}
          >
            <div
              className="relative flex items-center w-full h-11 rounded-full transition-all duration-300"
              style={{
                background: searchFocused
                  ? 'var(--os-glass-strong-bg)'
                  : 'var(--os-glass-bg)',
                border: searchFocused
                  ? '1px solid var(--os-glass-strong-border)'
                  : '1px solid var(--os-glass-border)',
                backdropFilter: 'blur(20px)',
                WebkitBackdropFilter: 'blur(20px)',
                boxShadow: searchFocused
                  ? '0 0 0 3px rgba(var(--os-accent-rgb),0.15), 0 4px 24px rgba(var(--os-accent-rgb),0.15)'
                  : '0 4px 16px rgba(var(--os-accent-rgb),0.10)',
              }}
            >
              <Search
                className="absolute left-4 shrink-0"
                style={{
                  width: 16,
                  height: 16,
                  color: 'var(--os-text-muted)',
                }}
              />
              <input
                ref={searchRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setSearchFocused(false)}
                placeholder={t("Search Apps", "Tafuta programu")}
                className="w-full h-full bg-transparent pl-11 pr-4 text-sm outline-none"
                style={{
                  color: 'var(--os-text-primary)',
                }}
              />
            </div>
          </div>

          <div className="mb-2" style={{ color: 'var(--os-text-secondary)' }}>
            <LanguageChoices compact />
          </div>

          {/* Voice hint */}
          <div className="flex items-center gap-1.5 mb-6">
            <span className="text-[11px]" style={{ color: 'var(--os-text-muted)' }}>
              {t('Press and hold', 'Bonyeza na ushikilie')}
            </span>
            <kbd
              className="inline-flex items-center justify-center px-1.5 h-4 rounded text-[10px] font-medium"
              style={{
                background: 'rgba(var(--os-accent-rgb),0.12)',
                color: 'var(--os-text-secondary)',
                border: '1px solid rgba(var(--os-accent-rgb),0.15)',
              }}
            >
              S
            </kbd>
            <span className="text-[11px]" style={{ color: 'var(--os-text-muted)' }}>
              {t('to speak', 'ili kuzungumza')}
            </span>
            <Mic
              className="ml-0.5"
              style={{
                width: 11,
                height: 11,
                color: 'var(--os-text-muted)',
              }}
            />
          </div>

          {!searchQuery && <DesktopStarter onLaunch={(appId) => {
            const store = useOSStore.getState();
            if (!store.getApp(appId)) store.requestAppInstall(appId);
            else store.launchApp(appId);
          }} />}

          {/* App shortcuts grid (widget row is now in the left rail) */}
          <div className="w-full grid grid-cols-4 gap-3 mb-6 mt-4">
            {(searchQuery ? filteredApps : availableShortcuts).map((app) => {
              const Icon = app.icon;
              return (
                <button
                  key={app.id}
                  onClick={() => launchApp(app.appId)}
                  className="group flex flex-col items-center gap-2 py-4 px-2 rounded-2xl transition-all duration-200 hover:scale-105 active:scale-95"
                  style={{
                    background: 'var(--os-widget-bg)',
                    backdropFilter: 'blur(16px)',
                    WebkitBackdropFilter: 'blur(16px)',
                    border: '1px solid var(--os-glass-border)',
                    boxShadow:
                      '0 8px 32px rgba(123,140,222,0.10), inset 0 1px 0 rgba(255,255,255,0.50)',
                  }}
                >
                  <div
                    className="w-10 h-10 rounded-full flex items-center justify-center transition-transform duration-200 group-hover:scale-110"
                    style={{
                      background: app.iconBg,
                    }}
                  >
                    <Icon
                      style={{
                        width: 18,
                        height: 18,
                        color: 'var(--os-text-primary)',
                      }}
                    />
                  </div>
                  <span
                    className="text-[11px] font-medium"
                    style={{ color: 'var(--os-text-primary)' }}
                  >
                    {app.label}
                  </span>
                </button>
              );
            })}
          </div>

          {/* My Tasks section */}
          <div
            className="w-full rounded-2xl overflow-hidden"
            style={{
              background: 'var(--os-widget-bg)',
              backdropFilter: 'blur(16px)',
              WebkitBackdropFilter: 'blur(16px)',
              border: '1px solid var(--os-glass-border)',
              boxShadow: '0 8px 32px rgba(var(--os-accent-rgb),0.10)',
            }}
          >
            {/* Tasks header */}
            <div className="flex items-center justify-between px-4 py-3">
              <span
                className="text-sm font-semibold"
                style={{ color: 'var(--os-text-primary)' }}
              >
                {t('My Tasks', 'Kazi zangu')}
              </span>
              <button
                onClick={() => setShowAddTask(!showAddTask)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-medium transition-all hover:bg-black/[0.06] dark:hover:bg-white/[0.06] active:scale-95"
                style={{ color: 'var(--os-text-secondary)' }}
              >
                <Plus style={{ width: 12, height: 12 }} />
                {t('Add Task', 'Ongeza kazi')}
              </button>
            </div>

            {/* Add task input */}
            {showAddTask && (
              <div className="px-4 pb-2">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newTaskText}
                    onChange={(e) => setNewTaskText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') addTask();
                      if (e.key === 'Escape') {
                        setShowAddTask(false);
                        setNewTaskText('');
                      }
                    }}
                    placeholder={t("Enter a new task...", "Andika kazi mpya...")}
                    autoFocus
                    className="flex-1 h-9 px-3 rounded-xl text-sm outline-none placeholder:text-[var(--os-text-muted)]"
                    style={{
                      background: 'var(--os-glass-border)',
                      border: '1px solid rgba(255,255,255,0.50)',
                      color: 'var(--os-text-primary)',
                    }}
                  />
                  <button
                    onClick={addTask}
                    className="h-9 px-4 rounded-xl text-xs font-medium transition-all hover:opacity-90 active:scale-95"
                    style={{
                      background: 'linear-gradient(135deg, var(--os-accent), #A78BFA)',
                      color: 'white',
                    }}
                  >
                    {t('Add', 'Ongeza')}
                  </button>
                </div>
              </div>
            )}

            {/* Task list */}
            <div className="px-2 pb-2">
              {tasks.map((task) => (
                <div
                  key={task.id}
                  className="flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all hover:bg-black/[0.06] dark:hover:bg-white/[0.08] group"
                >
                  <button
                    onClick={() => toggleTask(task.id)}
                    className="shrink-0 transition-all active:scale-90"
                  >
                    {task.completed ? (
                      <CheckCircle2
                        style={{
                          width: 16,
                          height: 16,
                          color: 'var(--os-accent)',
                        }}
                      />
                    ) : (
                      <Circle
                        style={{
                          width: 16,
                          height: 16,
                          color: 'var(--os-text-muted)',
                        }}
                      />
                    )}
                  </button>

                  <span
                    className="flex-1 text-[13px] transition-all"
                    style={{
                      color: task.completed ? 'var(--os-text-muted)' : 'var(--os-text-primary)',
                      textDecoration: task.completed ? 'line-through' : 'none',
                    }}
                  >
                    {task.text}
                  </span>


                </div>
              ))}

              {tasks.length === 0 && (
                <div
                  className="text-center py-6 text-xs"
                  style={{ color: 'var(--os-text-muted)' }}
                >
                  {t('No tasks yet. Add one to plan your work on this device.', 'Hakuna kazi bado. Ongeza kazi kupanga shughuli zako kwenye kifaa hiki.')}
                </div>
              )}
            </div>
          </div>
          </div>{/* /center */}

          {/* RIGHT: admin user + quick settings */}
          <div className="flex flex-col gap-3">
            <RightAccountPanel displayName={displayName} />
            {ownerId && <OnboardingChecklist onNavigate={onSetupNavigate} />}
          </div>
        </div>
      </div>

      {/* Open application windows */}
      <WindowManager />

      {/* Self-healing safe-mode banner (AI offline / DB recovering) */}
      <SafeModeBanner />

      {/* Taskbar */}
      <Taskbar />

      {/* Global AI co-pilot — floating assistant available inside every module */}
      <GlobalAssistant />

      <ContextualInstallPrompt />
      <GuidedBusinessSetup />

      {/* Context menu */}
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={hideContextMenu}
        />
      )}
    </div>
  );
}

/* ─────────────────────────── Trial countdown banner ─────────────────────────── */

/* ─────────────────────────── OTA update banner ─────────────────────────── */

/**
 * Polls /system/version every 5 minutes. When the backend reports a new
 * buildHash (the deployed frontend bundle changed) OR a new startedAt
 * (server was redeployed even if the bundle is identical), surface a
 * "Update available — Reload" banner. Single click → location.reload(),
 * the browser / Electron renderer fetches the new bundle on next boot
 * without the user needing to reinstall anything.
 */
function UpdateBanner() {
  const [available, setAvailable] = useState(false);
  const baselineRef = useRef<{ buildHash: string; startedAt: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const POLL_MS = 5 * 60 * 1000;

    const check = async () => {
      try {
        const res = await fetch(`${API_BASE}/system/version`, { cache: 'no-store' });
        if (!res.ok) return;
        const body = await res.json() as { buildHash: string; startedAt: string };
        if (cancelled) return;
        if (!baselineRef.current) {
          baselineRef.current = { buildHash: body.buildHash, startedAt: body.startedAt };
          return;
        }
        if (
          body.buildHash !== baselineRef.current.buildHash ||
          body.startedAt !== baselineRef.current.startedAt
        ) {
          setAvailable(true);
        }
      } catch { /* offline — try again next tick */ }
    };

    check();
    const t = setInterval(check, POLL_MS);
    return () => { cancelled = true; clearInterval(t); };
  }, []);

  if (!available) return null;

  return (
    <div className="absolute top-3 right-3 z-40 flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/20 backdrop-blur-md border border-emerald-400/40 text-emerald-100 text-xs font-semibold shadow-lg">
      <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-300 animate-pulse" />
      Update available
      <button
        onClick={() => window.location.reload()}
        className="ml-1 px-2 py-0.5 rounded-full bg-emerald-300 text-emerald-900 text-[10px] hover:bg-emerald-200 transition-colors"
      >
        Reload
      </button>
      <button
        onClick={() => setAvailable(false)}
        className="text-emerald-200/70 hover:text-emerald-100 text-[14px] leading-none"
        title="Dismiss"
      >×</button>
    </div>
  );
}

/* ─────────────────────── Electron shell update banner ─────────────────────── */

/**
 * Subscribes to the `updater` IPC channel from electron/main.cjs (already
 * wired in update-manager.cjs — autoUpdater.checkForUpdates runs on boot
 * + every 4 hours). Surfaces the lifecycle states the renderer can act on:
 *
 *   available  → operator can click "Download"
 *   progress   → show download %
 *   verifying  → GPG signature check
 *   downloaded → "Restart to install" button
 *   error      → message + "Try again"
 *
 * The actual binary swap + relaunch is handled by electron-updater on
 * Win/Mac and AppImage/Linux — the renderer just controls timing.
 */
type ShellUpdateState =
  | { event: 'idle' }
  | { event: 'checking' }
  | { event: 'available'; version: string }
  | { event: 'progress'; percent: number }
  | { event: 'verifying'; version: string }
  | { event: 'downloaded'; version: string }
  | { event: 'error'; message: string };

interface KobeOSUpdaterBridge {
  download?: () => Promise<unknown>;
  install?: () => Promise<unknown>;
  onEvent?: (cb: (data: unknown) => void) => () => void;
}

function ShellUpdateBanner() {
  const [state, setState] = useState<ShellUpdateState>({ event: 'idle' });

  useEffect(() => {
    const bridge = (window as unknown as { kobeOS?: { updater?: KobeOSUpdaterBridge } }).kobeOS?.updater;
    if (!bridge?.onEvent) return; // running in a browser tab — no Electron shell
    const off = bridge.onEvent((data) => {
      setState(data as ShellUpdateState);
    });
    return () => { off?.(); };
  }, []);

  const bridge = (window as unknown as { kobeOS?: { updater?: KobeOSUpdaterBridge } }).kobeOS?.updater;
  if (!bridge?.onEvent) return null;
  if (state.event === 'idle' || state.event === 'checking' || state.event === 'not-available' as never) return null;

  const onAction = () => {
    if (state.event === 'available') bridge.download?.();
    else if (state.event === 'downloaded') bridge.install?.();
  };

  const dismiss = () => setState({ event: 'idle' });

  return (
    <div className="absolute top-12 right-3 z-40 flex items-center gap-2 px-3 py-1.5 rounded-full bg-indigo-500/20 backdrop-blur-md border border-indigo-400/40 text-indigo-100 text-xs font-semibold shadow-lg">
      <span className="inline-block w-1.5 h-1.5 rounded-full bg-indigo-300 animate-pulse" />
      {state.event === 'available' && <>Shell update {state.version}</>}
      {state.event === 'progress' && <>Downloading {state.percent}%</>}
      {state.event === 'verifying' && <>Verifying signature…</>}
      {state.event === 'downloaded' && <>Installed — restart to apply</>}
      {state.event === 'error' && <>Update error: {state.message.slice(0, 60)}</>}

      {(state.event === 'available' || state.event === 'downloaded') && (
        <button
          onClick={onAction}
          className="ml-1 px-2 py-0.5 rounded-full bg-indigo-300 text-indigo-900 text-[10px] hover:bg-indigo-200 transition-colors"
        >
          {state.event === 'available' ? 'Download' : 'Restart now'}
        </button>
      )}
      <button onClick={dismiss} className="text-indigo-200/70 hover:text-indigo-100 text-[14px] leading-none" title="Dismiss">×</button>
    </div>
  );
}