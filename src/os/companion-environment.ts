import { useSyncExternalStore } from 'react';
import { api, apiArray, getToken } from '@/lib/api';
import { weatherFrom, type Environment, type Expression } from './companion-personality';

type CalendarItem = {title:string;startAt:string;endAt:string};
type Prefs = { tone:'friendly'|'playful'|'professional'; language:'auto'|'en'|'sw'; location?:[number,number] };
const key = 'kobe.companion.preferences.v1';
const defaults: Prefs = { tone:'friendly', language:'auto' };
function readPrefs(): Prefs {
  try { const p = JSON.parse(localStorage.getItem(key) || '{}'); return {
    tone:['friendly','playful','professional'].includes(p.tone) ? p.tone : 'friendly',
    language:['auto','en','sw'].includes(p.language) ? p.language : 'auto',
    location:Array.isArray(p.location) && p.location.length === 2 && p.location.every(Number.isFinite) ? p.location : undefined,
  }; } catch { return defaults; }
}
let state: Environment & { prefs:Prefs; upcoming?:CalendarItem } = { hour:new Date().getHours(), weather:'unknown', birthday:false, meeting:false,
  offline:typeof navigator !== 'undefined' && navigator.onLine===false, batteryLow:false, downloading:false, prefs:readPrefs() };
const listeners = new Set<()=>void>();
function update(patch:Partial<typeof state>) { state={...state,...patch}; listeners.forEach(fn=>fn()); }
let refreshWeather = () => {};
export function saveCompanionPrefs(patch:Partial<Prefs>) {
  const prefs={...state.prefs,...patch}; try { localStorage.setItem(key,JSON.stringify(prefs)); } catch { /* device storage unavailable */ }
  update({prefs}); if ('location' in patch) refreshWeather();
}
let reactionTimer: ReturnType<typeof setTimeout>;
export function reactToEvent(reaction:Expression) {
  clearTimeout(reactionTimer); update({reaction}); reactionTimer=setTimeout(()=>update({reaction:undefined}),6500);
}
export function voicePulse() { window.dispatchEvent(new Event('kobe-companion-voice')); }
export function learnPreference(message:string) {
  if (/\b(be playful|more playful|more humor|more humour)\b/i.test(message)) saveCompanionPrefs({tone:'playful'});
  else if (/\b(be professional|less humor|no jokes|be serious)\b/i.test(message)) saveCompanionPrefs({tone:'professional'});
  if (/\b(?:use|speak|kwa|tumia)\s+(kiswahili|swahili)\b/i.test(message)) saveCompanionPrefs({language:'sw'});
  else if (/\b(?:use|speak|kwa|tumia)\s+(english|kiingereza)\b/i.test(message)) saveCompanionPrefs({language:'en'});
}
function start() {
  let active=true, request=0, calendarRun=0;
  let battery: (EventTarget & {level:number;charging:boolean})|undefined;
  let events:CalendarItem[]=[];
  let calendarToken='', lastCalendar=0;
  const clock=()=>{
    const now=new Date(), token=getToken() || '';
    if (calendarToken!==token) { events=[];lastCalendar=0;calendarToken=token;calendarRun++; }
    const sameDay=(s:string)=>new Date(s).toDateString()===now.toDateString();
    const upcoming=events.find(e=>+new Date(e.startAt)>=now.getTime() && +new Date(e.startAt)-now.getTime()<=30*60000);
    update({upcoming,hour:now.getHours(),offline:navigator.onLine===false,
      birthday:events.some(e=>sameDay(e.startAt)&&/birthday|siku ya kuzaliwa/i.test(e.title)),
      meeting:events.some(e=>/meeting|mkutano/i.test(e.title)&&+new Date(e.startAt)-now.getTime()<=15*60000&&+new Date(e.endAt)>=now.getTime())});
    if (!token || Date.now()-lastCalendar<5*60000 || !navigator.onLine) return;
    lastCalendar=Date.now();const run=++calendarRun;
    const from=new Date(now);from.setHours(0,0,0,0);const end=new Date(from);end.setDate(end.getDate()+1);
    void api<unknown>(`/calendar?start=${from.toISOString()}&end=${end.toISOString()}`,{offlineFallback:false}).then(data=>{
      if(active && run===calendarRun && token===getToken()) {events=apiArray(data);clock();}
    }).catch(()=>{});
  };
  async function weather(){
    const run=++request, location=state.prefs.location;
    if (!location || !navigator.onLine) {update({weather:'unknown'});return;}
    try {
      const response=await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${location[0]}&longitude=${location[1]}&current=temperature_2m,weather_code`,{signal:AbortSignal.timeout(10000)});
      if (!response.ok) throw Error();
      const {current}=await response.json();
      if(active && run===request)update({weather:weatherFrom(current.weather_code,current.temperature_2m)});
    } catch {if(active && run===request)update({weather:'unknown'});}
  }
  const connectivity=()=>{clock();void weather();};
  const storage=(e:StorageEvent)=>{if(e.key===key){update({prefs:readPrefs()});void weather();}clock();};
  const power=()=>update({batteryLow:!!battery && !battery.charging && battery.level<=.15});
  const nav=navigator as Navigator & {getBattery?:()=>Promise<NonNullable<typeof battery>>};
  nav.getBattery?.().then(b=>{if(!active)return;battery=b;power();b.addEventListener('levelchange',power);b.addEventListener('chargingchange',power);}).catch(()=>{});
  const unsub=window.kobeOS?.updater?.onEvent(e=>{if(e.event==='progress')update({downloading:true});else if(e.event==='downloaded'||e.event==='error'){update({downloading:false});reactToEvent(e.event==='error'?'warning':'celebrating');}});
  const minute=setInterval(clock,60000), forecast=setInterval(weather,15*60000);
  refreshWeather=()=>{update({weather:'unknown'});void weather();};clock();void weather();
  window.addEventListener('online',connectivity);window.addEventListener('offline',connectivity);window.addEventListener('storage',storage);
  return ()=>{active=false;refreshWeather=()=>{};clearInterval(minute);clearInterval(forecast);unsub?.();battery?.removeEventListener('levelchange',power);battery?.removeEventListener('chargingchange',power);window.removeEventListener('online',connectivity);window.removeEventListener('offline',connectivity);window.removeEventListener('storage',storage);};
}
let stop:(()=>void)|undefined;
function subscribe(fn:()=>void){listeners.add(fn);if(listeners.size===1)stop=start();return ()=>{listeners.delete(fn);if(!listeners.size)stop?.();};}
export function useCompanion(){return useSyncExternalStore(subscribe,()=>state);}
