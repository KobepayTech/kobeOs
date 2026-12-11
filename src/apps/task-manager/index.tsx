import { Activity } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useOSStore } from '@/os/store';

export default function TaskManagerApp() {
  const windows = useOSStore(state => state.windows);
  const focusWindow = useOSStore(state => state.focusWindow);

  return (
    <div className="h-full overflow-auto bg-slate-950 text-slate-100 p-4 space-y-4">
      <header>
        <h1 className="flex items-center gap-2 text-lg font-semibold"><Activity className="w-5 h-5 text-emerald-400" /> Task Manager</h1>
        <p className="text-sm text-slate-400 mt-1">This view shows open KobeOS windows, including minimized ones.</p>
      </header>
      <section aria-labelledby="open-windows" className="rounded-lg border border-slate-800 bg-slate-900 p-3">
        <h2 id="open-windows" className="font-semibold mb-2">Open windows ({windows.length})</h2>
        {windows.length ? (
          <ul className="divide-y divide-slate-800">
            {windows.map(win => (
              <li key={win.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate">{win.title}</p>
                  <p className="text-xs text-slate-400">{win.isMinimized ? 'Minimized' : win.isFocused ? 'In focus' : 'Open'}</p>
                </div>
                <Button variant="outline" size="sm" onClick={() => focusWindow(win.id)} disabled={win.isFocused && !win.isMinimized} aria-label={`Switch to ${win.title}`}>
                  {win.isMinimized ? 'Restore' : 'Switch to'}
                </Button>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-slate-400">No KobeOS windows are open.</p>}
      </section>
      <section className="rounded-lg border border-slate-800 bg-slate-900 p-3">
        <h2 className="font-semibold">Device activity and startup</h2>
        <p className="text-sm text-slate-400 mt-1">KobeOS doesn’t have access to device processes, CPU, memory, disk, network activity or startup settings. To see or manage those, use your device’s system tools.</p>
      </section>
    </div>
  );
}
