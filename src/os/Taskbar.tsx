import { useKobeCopy } from '@/lib/kobe-language';
import { useState, useCallback, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import * as icons from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useOSStore } from './store';
import { StartMenu } from './StartMenu';
import { useAutoUpdater } from '@/hooks/useAutoUpdater';
import { useBackendHealth, type BackendStatus } from '@/hooks/useBackendHealth';

// Presentation for each backend connection state — dot colour, label, and the
// one-line explanation shown in the tray popover.
const CONN_META: Record<BackendStatus, { dot: string; label: string; detail: string }> = {
  connecting: {
    dot: '#f59e0b',
    label: 'Connecting…',
    detail: 'Reaching the KobeOS platform and database.',
  },
  online: {
    dot: '#10b981',
    label: 'Connected to KobeOS',
    detail: 'The server and database are reachable. Check sync status below.',
  },
  degraded: {
    dot: '#f59e0b',
    label: 'Server not ready',
    detail: 'The server responded, but its data services are not ready. Some data may not load.',
  },
  offline: {
    dot: '#ef4444',
    label: 'Offline',
    detail: 'KobeOS cannot reach the server. Some actions are unavailable; check important records after reconnecting.',
  },
};

export function Taskbar() {
  const t = useKobeCopy();
  const {
    windows,
    settings,
    installedAppIds,
    getApp,
    focusWindow,
    launchApp,
  } = useOSStore();
  const unreadCount = useOSStore((s) => s.unreadCount);
  const { state: updaterState, download, install } = useAutoUpdater();
  const backend = useBackendHealth();

  const [startOpen, setStartOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [connOpen, setConnOpen] = useState(false);
  const [time, setTime] = useState(new Date());
  const [updateDismissed, setUpdateDismissed] = useState(false);

  useEffect(() => {
    const t = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // Re-show the banner whenever a new update version arrives
  useEffect(() => {
    if (updaterState.status === 'available' || updaterState.status === 'ready') {
      setUpdateDismissed(false);
    }
  }, [updaterState.status]);

  const isBottom = settings.taskbarPosition !== 'top';
  const posClass = isBottom ? 'bottom-4' : 'top-4';

  const formatTime = useCallback(
    (d: Date) =>
      d.toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        second: settings.showSeconds ? '2-digit' : undefined,
        hour12: false,
      }),
    [settings.showSeconds]
  );

  const openWindows = windows;

  return (
    <>
      {/* Floating app island */}
      <div
        className={`fixed ${posClass} left-1/2 -translate-x-1/2 h-[60px] flex items-center select-none z-[200] px-2.5 gap-1`}
        style={{
          background: 'var(--os-island-surface, rgba(140,145,200,.22))',
          backdropFilter: 'blur(24px)',
          WebkitBackdropFilter: 'blur(24px)',
          borderRadius: 9999,
          border: '1px solid rgba(255,255,255,0.40)',
          boxShadow: '0 14px 36px rgba(12,15,43,.24), inset 0 1px 0 rgba(255,255,255,.24)',
          maxWidth: '90vw',
        }}
      >
        {/* App launcher */}
        <button
          className="h-10 px-3 flex items-center gap-2 rounded-full transition-colors mr-1"
          style={{ background: startOpen ? 'rgba(123,140,222,0.20)' : 'transparent' }}
          onMouseEnter={(e) => {
            if (!startOpen) e.currentTarget.style.background = 'rgba(123,140,222,0.12)';
          }}
          onMouseLeave={(e) => {
            if (!startOpen) e.currentTarget.style.background = 'transparent';
          }}
          aria-expanded={startOpen}
          aria-label={t("Apps", "Programu")}
          onClick={() => setStartOpen((s) => !s)}
        >
          <icons.LayoutGrid className="w-5 h-5" style={{ color: 'var(--os-accent)' }} />
          <span className="text-xs font-medium hidden sm:inline" style={{ color: 'var(--os-text-primary)' }}>{t('Apps', 'Programu')}</span>
        </button>

        {/* Divider */}
        <div className="w-px h-6 mx-1" style={{ background: 'rgba(45,43,85,0.12)' }} />

        {/* Pinned + Open Windows — grows to fill the bar, scrolls horizontally
            when there are more tabs than fit (dynamic width) instead of clipping. */}
        <div
          className="flex items-center gap-0.5 flex-1 min-w-0 overflow-x-auto overflow-y-hidden"
          style={{ scrollbarWidth: 'thin' }}
        >
          {settings.pinnedApps.filter((appId) => installedAppIds.includes(appId)).map((appId) => {
            const app = getApp(appId);
            if (!app) return null;
            const Icon = (icons[app.icon as keyof typeof icons] as LucideIcon | undefined) ?? icons.Circle;
            const isOpen = openWindows.some((w) => w.appId === appId);
            const isFocused = openWindows.some((w) => w.appId === appId && w.isFocused);
            return (
              <button
                key={appId}
                className="relative shrink-0 w-10 h-10 flex items-center justify-center rounded-full transition-colors group"
                onClick={() => {
                  const existing = windows.find((w) => w.appId === appId);
                  if (existing) {
                    focusWindow(existing.id);
                  } else {
                    launchApp(appId);
                  }
                }}
                title={app.name}
                aria-label={app.name}
                onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(123,140,222,0.12)')}
                onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
              >
                <Icon className="w-5 h-5" style={{ color: 'var(--os-text-primary)' }} />
                {isOpen && (
                  <div
                    className="absolute bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full"
                    style={{ background: isFocused ? '#7B8CDE' : 'rgba(255,255,255,0.15)' }}
                  />
                )}
              </button>
            );
          })}

          {openWindows
            .filter((w) => !settings.pinnedApps.includes(w.appId))
            .map((w) => {
              const app = getApp(w.appId);
              const Icon = app
                ? ((icons[app.icon as keyof typeof icons] as LucideIcon | undefined) ?? icons.Circle)
                : icons.Circle;
              return (
                <button
                  key={w.id}
                  className="h-10 px-2 flex items-center gap-2 rounded-full transition-colors max-w-[140px]"
                  style={{ background: w.isFocused ? 'rgba(123,140,222,0.15)' : 'transparent' }}
                  onClick={() => focusWindow(w.id)}
                  onMouseEnter={(e) => {
                    if (!w.isFocused) e.currentTarget.style.background = 'rgba(123,140,222,0.08)';
                  }}
                  onMouseLeave={(e) => {
                    if (!w.isFocused) e.currentTarget.style.background = 'transparent';
                  }}
                >
                  <Icon className="w-4 h-4 shrink-0" style={{ color: 'var(--os-text-primary)' }} />
                  <span className="text-xs truncate" style={{ color: 'var(--os-text-primary)' }}>{w.title}</span>
                </button>
              );
            })}
        </div>

        {/* Divider */}
        <div className="w-px h-6 mx-1" style={{ background: 'rgba(45,43,85,0.12)' }} />

        {/* System Tray */}
        <div className="flex items-center gap-0.5">
          <div className="relative">
            <button
              className="w-9 h-9 flex items-center justify-center rounded-full transition-colors"
              onClick={() => {
                setVolumeOpen((v) => !v);
                setCalendarOpen(false);
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(123,140,222,0.12)')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
            >
              <icons.Volume2 className="w-4 h-4" style={{ color: 'var(--os-text-primary)' }} />
            </button>
            <AnimatePresence>
              {volumeOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 10 }}
                  className="absolute p-4 rounded-2xl shadow-2xl"
                  style={{
                    bottom: 56,
                    right: 0,
                    width: 192,
                    background: 'rgba(255,255,255,0.40)',
                    backdropFilter: 'blur(24px)',
                    WebkitBackdropFilter: 'blur(24px)',
                    border: '1px solid rgba(255,255,255,0.50)',
                    boxShadow: '0 25px 80px rgba(123,140,222,0.20)',
                  }}
                >
                  <div className="flex items-center gap-3">
                    <icons.Volume2 className="w-4 h-4" style={{ color: 'var(--os-text-secondary)' }} />
                    <div className="flex-1 h-1.5 rounded-full overflow-hidden" style={{ background: 'rgba(45,43,85,0.10)' }}>
                      <div className="h-full rounded-full" style={{ width: '75%', background: 'var(--os-accent)' }} />
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="relative">
            <button
              className="w-9 h-9 flex items-center justify-center rounded-full transition-colors relative"
              title={CONN_META[backend.status].label}
              aria-label={t('Connection and sync', 'Muunganisho na usawazishaji')}
              aria-expanded={connOpen}
              onClick={() => {
                setConnOpen((c) => !c);
                setVolumeOpen(false);
                setCalendarOpen(false);
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(123,140,222,0.12)')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
            >
              <icons.Wifi className="w-4 h-4" style={{ color: 'var(--os-text-primary)' }} />
              <span
                className="absolute bottom-1 right-1 w-2 h-2 rounded-full border border-white/70"
                style={{
                  background: CONN_META[backend.status].dot,
                  boxShadow: `0 0 6px ${CONN_META[backend.status].dot}`,
                }}
              />
            </button>
            <AnimatePresence>
              {connOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 10 }}
                  className="absolute p-4 rounded-2xl shadow-2xl"
                  style={{
                    bottom: 56,
                    right: 0,
                    width: 244,
                    background: 'rgba(255,255,255,0.40)',
                    backdropFilter: 'blur(24px)',
                    WebkitBackdropFilter: 'blur(24px)',
                    border: '1px solid rgba(255,255,255,0.50)',
                    boxShadow: '0 25px 80px rgba(123,140,222,0.20)',
                  }}
                >
                  <div className="flex items-center gap-2 mb-2">
                    <span
                      className="w-2.5 h-2.5 rounded-full"
                      style={{ background: CONN_META[backend.status].dot, boxShadow: `0 0 8px ${CONN_META[backend.status].dot}` }}
                    />
                    <span className="text-sm font-semibold" style={{ color: 'var(--os-text-primary)' }}>
                      {CONN_META[backend.status].label}
                    </span>
                  </div>
                  <p className="text-xs leading-snug" style={{ color: 'var(--os-text-secondary)' }}>
                    {CONN_META[backend.status].detail}
                  </p>
                  <div className="mt-3 pt-2 flex items-center justify-between text-[11px]" style={{ borderTop: '1px solid rgba(45,43,85,0.10)' }}>
                    <span style={{ color: 'var(--os-text-muted)' }}>Database</span>
                    <span className="font-medium" style={{ color: backend.dbConnected ? 'var(--os-success)' : 'var(--os-text-muted)' }}>
                      {backend.dbConnected ? 'Connected' : '—'}
                    </span>
                  </div>
                  <div className="mt-2 text-xs" style={{ color: 'var(--os-text-secondary)' }}>
                    {backend.sync ? (
                      <p>{backend.sync.pending === 0 && backend.sync.status === 'ok'
                        ? t('No server sync backlog reported.', 'Hakuna kazi za seva zinazosubiri usawazishaji.')
                        : t(`Server sync queue: ${backend.sync.pending} pending.`, `Foleni ya usawazishaji: ${backend.sync.pending} zinasubiri.`)}</p>
                    ) : <p>{t('Server sync status not available.', 'Hali ya usawazishaji haipatikani.')}</p>}
                  </div>
                  <button type="button" className="mt-3 rounded-lg border px-2 py-1 text-xs font-medium disabled:opacity-50"
                    onClick={backend.retry} disabled={backend.checking}>
                    {backend.checking ? t('Checking…', 'Inakagua…') : t('Check again', 'Kagua tena')}
                  </button>
                  {backend.lastChecked > 0 && (
                    <div className="mt-1 flex items-center justify-between text-[11px]">
                      <span style={{ color: 'var(--os-text-muted)' }}>{t('Last checked', 'Ilikaguliwa mwisho')}</span>
                      <span style={{ color: 'var(--os-text-secondary)' }}>
                        {new Date(backend.lastChecked).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}
                      </span>
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="relative">
            <button
              className="w-9 h-9 flex items-center justify-center rounded-full transition-colors relative"
              onClick={() => {
                setCalendarOpen(false);
                setVolumeOpen(false);
                // Re-show update banner if dismissed
                if (updateDismissed && (updaterState.status === 'available' || updaterState.status === 'ready' || updaterState.status === 'downloading')) {
                  setUpdateDismissed(false);
                }
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(123,140,222,0.12)')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
              title={updaterState.status === 'available' ? `Update available — v${(updaterState as any).version}` : 'Notifications'}
            >
              <icons.Bell className="w-4 h-4" style={{ color: 'var(--os-text-primary)' }} />
              {(unreadCount > 0 || updaterState.status === 'available' || updaterState.status === 'ready') && (
                <span
                  className="absolute top-0.5 right-0.5 w-4 h-4 flex items-center justify-center rounded-full text-[9px] font-bold text-white"
                  style={{ background: updaterState.status === 'available' || updaterState.status === 'ready' ? 'var(--os-accent)' : 'var(--os-danger)' }}
                >
                  {updaterState.status === 'available' || updaterState.status === 'ready' ? '↑' : unreadCount}
                </span>
              )}
            </button>
          </div>

          <div className="relative">
            <button
              className="h-10 px-2 flex flex-col items-end justify-center rounded-full transition-colors"
              onClick={() => {
                setCalendarOpen((c) => !c);
                setVolumeOpen(false);
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(123,140,222,0.12)')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
            >
              <span className="text-xs font-medium leading-tight" style={{ color: 'var(--os-text-primary)' }}>
                {formatTime(time)}
              </span>
              <span className="text-[10px] leading-tight" style={{ color: 'var(--os-text-secondary)' }}>
                {time.toLocaleDateString('en-GB')}
              </span>
            </button>
            <AnimatePresence>
              {calendarOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 10 }}
                  className="absolute p-4 rounded-2xl shadow-2xl"
                  style={{
                    bottom: 56,
                    right: 0,
                    width: 288,
                    background: 'rgba(255,255,255,0.40)',
                    backdropFilter: 'blur(24px)',
                    WebkitBackdropFilter: 'blur(24px)',
                    border: '1px solid rgba(255,255,255,0.50)',
                    boxShadow: '0 25px 80px rgba(123,140,222,0.20)',
                  }}
                >
                  <MiniCalendar date={time} />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      <StartMenu open={startOpen} onClose={() => setStartOpen(false)} />

      {/* Auto-updater notification banner */}
      <AnimatePresence>
        {!updateDismissed && (updaterState.status === 'available' || updaterState.status === 'ready' || updaterState.status === 'downloading') && (
          <motion.div
            initial={{ opacity: 0, y: 60 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 60 }}
            className={`fixed ${isBottom ? 'bottom-20' : 'top-20'} right-4 z-[9999] flex items-center gap-3 px-4 py-3 rounded-2xl max-w-sm`}
            style={{
              background: 'rgba(255,255,255,0.40)',
              backdropFilter: 'blur(24px)',
              WebkitBackdropFilter: 'blur(24px)',
              border: '1px solid rgba(255,255,255,0.50)',
              boxShadow: '0 25px 80px rgba(123,140,222,0.20)',
            }}
          >
            <icons.RefreshCw className="w-4 h-4 shrink-0" style={{ color: 'var(--os-accent)' }} />
            <div className="flex-1 min-w-0">
              {updaterState.status === 'available' && (
                <>
                  <p className="font-semibold text-xs" style={{ color: 'var(--os-text-primary)' }}>Update available — v{updaterState.version}</p>
                  <p className="text-xs" style={{ color: 'var(--os-text-secondary)' }}>Kobe Studio update ready to download</p>
                </>
              )}
              {updaterState.status === 'downloading' && (
                <>
                  <p className="font-semibold text-xs" style={{ color: 'var(--os-text-primary)' }}>Downloading update… {updaterState.percent}%</p>
                  <div className="mt-1 h-1 rounded-full overflow-hidden" style={{ background: 'rgba(45,43,85,0.10)' }}>
                    <div className="h-full transition-all" style={{ width: `${updaterState.percent}%`, background: 'var(--os-accent)' }} />
                  </div>
                </>
              )}
              {updaterState.status === 'ready' && (
                <>
                  <p className="font-semibold text-xs" style={{ color: 'var(--os-text-primary)' }}>Update ready — v{updaterState.version}</p>
                  <p className="text-xs" style={{ color: 'var(--os-text-secondary)' }}>Restart to apply</p>
                </>
              )}
            </div>
            {updaterState.status === 'available' && (
              <button
                onClick={download}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 transition-colors text-white"
                style={{ background: 'var(--os-accent)' }}
                onMouseEnter={(e) => (e.currentTarget.style.background = '#6B7CCE')}
                onMouseLeave={(e) => (e.currentTarget.style.background = '#7B8CDE')}
              >
                Download
              </button>
            )}
            {updaterState.status === 'ready' && (
              <button
                onClick={install}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 transition-colors text-white"
                style={{ background: 'var(--os-success)' }}
                onMouseEnter={(e) => (e.currentTarget.style.background = '#4CAE6A')}
                onMouseLeave={(e) => (e.currentTarget.style.background = '#5DBE7A')}
              >
                Restart
              </button>
            )}
            {/* Dismiss — hides banner; Bell icon badge persists until installed */}
            {updaterState.status !== 'downloading' && (
              <button
                onClick={() => setUpdateDismissed(true)}
                className="w-6 h-6 flex items-center justify-center rounded-full transition-colors shrink-0 ml-1"
                style={{ color: 'var(--os-text-secondary)' }}
                onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(45,43,85,0.10)')}
                onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                title="Dismiss (update indicator stays on bell)"
              >
                <icons.X className="w-3.5 h-3.5" />
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

function MiniCalendar({ date }: { date: Date }) {
  const year = date.getFullYear();
  const month = date.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDay = new Date(year, month, 1).getDay();
  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);
  const today = date.getDate();

  return (
    <div>
      <div className="text-sm font-semibold mb-2" style={{ color: 'var(--os-text-primary)' }}>
        {date.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
          <div key={d} className="text-[10px] font-medium" style={{ color: 'var(--os-text-muted)' }}>
            {d}
          </div>
        ))}
        {Array.from({ length: firstDay }, (_, i) => (
          <div key={`pad-${i}`} />
        ))}
        {days.map((d) => (
          <div
            key={d}
            className="w-7 h-7 flex items-center justify-center rounded-full text-xs transition-colors cursor-pointer"
            style={
              d === today
                ? { background: 'var(--os-accent)', color: '#fff', fontWeight: 600 }
                : { color: '#2D2B55' }
            }
            onMouseEnter={(e) => {
              if (d !== today) e.currentTarget.style.background = 'rgba(123,140,222,0.12)';
            }}
            onMouseLeave={(e) => {
              if (d !== today) e.currentTarget.style.background = 'transparent';
            }}
          >
            {d}
          </div>
        ))}
      </div>
    </div>
  );
}
