import { useSyncExternalStore } from 'react';
import { saveCompanionPrefs } from '@/os/companion-environment';

export type KobeLanguage = 'en' | 'sw';
const key = 'kobeos.setup.language';
const changeEvent = 'kobeos:language-change';
let volatile: KobeLanguage = 'en';

function read(): KobeLanguage {
  try {
    const preferred = localStorage.getItem(key);
    if (preferred === 'en' || preferred === 'sw') return preferred;
    const legacy = JSON.parse(localStorage.getItem('kobe-system-settings') ?? '{}');
    return legacy.language === 'swahili' ? 'sw' : 'en';
  } catch { return volatile; }
}

function subscribe(listen: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === key || event.key === 'kobe-system-settings' || event.key === null) listen();
  };
  window.addEventListener(changeEvent, listen);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(changeEvent, listen);
    window.removeEventListener('storage', onStorage);
  };
}

export function setKobeLanguage(language: KobeLanguage) {
  volatile = language;
  try { localStorage.setItem(key, language); } catch { /* private mode */ }
  document.documentElement.lang = language;
  saveCompanionPrefs({ language });
  window.dispatchEvent(new Event(changeEvent));
}

export function useKobeLanguage(): KobeLanguage {
  return useSyncExternalStore(subscribe, read, () => 'en');
}

export function useKobeCopy() {
  const sw = useKobeLanguage() === 'sw';
  return (english: string, kiswahili: string) => sw ? kiswahili : english;
}
