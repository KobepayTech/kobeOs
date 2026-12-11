export interface DesktopTask {
  id: string;
  text: string;
  completed: boolean;
}

const taskKey = (ownerId: string) => `kobeos.desktop.tasks:${ownerId}`;

export function readDesktopTasks(ownerId?: string): DesktopTask[] {
  if (!ownerId) return [];
  try {
    const value: unknown = JSON.parse(localStorage.getItem(taskKey(ownerId)) ?? '[]');
    if (!Array.isArray(value)) return [];
    return value.filter(item => item && typeof item.id === 'string'
      && typeof item.text === 'string' && typeof item.completed === 'boolean');
  } catch { return []; }
}

export function saveDesktopTasks(ownerId: string | undefined, tasks: DesktopTask[]): void {
  if (!ownerId) return;
  try { localStorage.setItem(taskKey(ownerId), JSON.stringify(tasks)); } catch { /* local storage unavailable */ }
}
