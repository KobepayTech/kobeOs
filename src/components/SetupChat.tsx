import { KobeFace } from '@/os/KobeFace';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowUp } from 'lucide-react';
import './setup-chat.css';

interface Dictation {
  lang: string;
  start(): void;
  abort(): void;
  onresult: ((event: { results: { [index: number]: { [index: number]: { transcript: string } } } }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

export interface SetupTurn {
  id: string;
  prompt: string;
  value: string;
  beforeNext?: () => Promise<boolean>;
  change?: (answer: string) => void;
  type?: string;
  optional?: boolean;
  hint?: string;
  minLength?: number;
  min?: number;
  pattern?: string;
  autoComplete?: string;
  privateAnswer?: boolean;
  allowDictation?: boolean;
  choices?: { label: string; choose: () => void; external?: boolean; disabled?: boolean }[];
}

export function SetupChat({ turns, finish, submit, busy, error, footer, beforeSubmit, language = 'en', initialPosition = 0, onPosition }: {
  turns: SetupTurn[]; finish: string; submit: () => void; busy?: boolean;
  language?: 'en'|'sw'; initialPosition?: number; onPosition?: (position: number) => void; error?: string | null; footer?: ReactNode; beforeSubmit?: ReactNode;
}) {
  const sw=language==='sw';
  const [position, setPosition] = useState(initialPosition);
  const index = Math.min(position, turns.length - 1);
  const turn = turns[index];
  const goTo = (next: number) => { setPosition(next); onPosition?.(next); };
  const last = index === turns.length - 1;
  const question = useRef<HTMLHeadingElement>(null);
  useEffect(() => { question.current?.focus({ preventScroll: true }); }, [turn.id]);
  const [readAloud, setReadAloud] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceError,setVoiceError] = useState('');
  const activeMic = useRef<Dictation | null>(null);
  const speechWindow = window as Window & { SpeechRecognition?: new () => Dictation; webkitSpeechRecognition?: new () => Dictation };
  const Recognizer = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
  useEffect(() => {
    setListening(false); setSpeaking(false); setVoiceError('');
    let active = true;
    if (readAloud && window.speechSynthesis) {
      const utterance = new SpeechSynthesisUtterance(turn.prompt);
      utterance.lang=sw?'sw-TZ':'en-US';
      utterance.onstart = () => { if (active) setSpeaking(true); };
      utterance.onend = utterance.onerror = () => { if (active) setSpeaking(false); };
      window.speechSynthesis.speak(utterance);
    }
    return () => {
      active = false;
      if (readAloud) window.speechSynthesis?.cancel();
      if (activeMic.current) {
        activeMic.current.onresult = null; activeMic.current.onend = null;
        activeMic.current.onerror = null; activeMic.current.abort(); activeMic.current = null;
      }
    };
  }, [turn.id, turn.prompt, readAloud, sw]);
  function dictate() {
    if (!Recognizer || !turn.allowDictation) return;
    if (listening) { activeMic.current?.abort(); return; }
    window.speechSynthesis?.cancel();
    const mic = new Recognizer(); activeMic.current = mic; mic.lang = sw?'sw-TZ':'en-US';
    mic.onresult = event => turn.change?.(event.results[0][0].transcript);
    mic.onend = () => setListening(false);
    mic.onerror = () => {setVoiceError(sw ? 'Sauti haipatikani. Unaweza kuandika jibu lako.' : 'Voice input is unavailable. You can type your reply.');setListening(false);};
    try { mic.start(); setVoiceError(''); setListening(true); } catch { mic.onerror(); }
  }
  const advance = async () => { if (turn.beforeNext && !(await turn.beforeNext())) return; if (last) submit(); else goTo(index + 1); };
  return <section className="setup-chat" aria-label={sw ? 'Mwongozo wa kuanza' : 'Guided setup'}>
    <div className="setup-thread">{turns.slice(0, index).filter(t => t.type !== 'password' && !t.privateAnswer).reverse().map(t =>
      <div className="setup-exchange" key={t.id}><span>{t.prompt}</span><strong>{t.value.trim() || (sw?'Imerukwa':'Skipped')}</strong></div>)}</div>
    <div className="setup-current" key={turn.id}>
      <div className="setup-speaker"><span className="block h-24 w-24"><KobeFace mood={busy ? 'working' : error || voiceError ? 'worried' : listening ? 'listening' : speaking ? 'speaking' : index === 0 ? 'happy' : 'curious'} /></span> Kobe</div>
      <h2 ref={question} tabIndex={-1} id={'prompt-' + turn.id}>{turn.prompt}</h2>
      {turn.hint && <p>{turn.hint}</p>}
      {turn.choices ? <div className="setup-choices">{turn.choices.map(c => <button type="button" disabled={busy || c.disabled} key={c.label} onClick={() => { c.choose(); if (!c.external) advance(); }}>{c.label}</button>)}</div> :
      <form onSubmit={e => { e.preventDefault(); if (!busy && (turn.optional || turn.value.trim())) advance(); }}>
        {last && beforeSubmit}
        <div className="setup-compose"><input key={turn.id} name={turn.id} aria-labelledby={'prompt-' + turn.id} type={turn.type || 'text'} inputMode={turn.autoComplete === 'one-time-code' ? 'numeric' : undefined} autoComplete={turn.autoComplete || 'off'} minLength={turn.minLength} min={turn.min} pattern={turn.pattern} required={!turn.optional} disabled={busy} value={turn.value} onChange={e => turn.change?.(e.target.value)} placeholder={turn.type === 'password' ? (sw?'Ingiza kwa faragha':'Enter privately') : (sw?'Jibu lako…':'Your reply…')}/>
        <button type="submit" disabled={busy || (!turn.optional && !turn.value.trim())} aria-label={last ? finish : (sw?'Tuma jibu':'Send reply')}>{last ? busy ? (sw?'Inahifadhi…':'Saving…') : finish : <ArrowUp size={19}/>}</button></div>
      </form>}
      {voiceError && <p role="status">{voiceError}</p>}{error && <p role="alert">{error}</p>}
    </div>
    <div className="setup-links">{index > 0 && <button disabled={busy} onClick={() => goTo(index - 1)}><ArrowLeft size={13}/>{sw?'Rudi':'Back'}</button>}{turn.optional && !last && <button disabled={busy} onClick={() => {turn.change?.(''); advance();}}>{sw?'Ruka':'Skip'}</button>}{Recognizer && turn.allowDictation && <button type="button" aria-pressed={listening} onClick={dictate}>{listening ? (sw?'Acha kusikiliza':'Stop listening') : (sw?'Jibu kwa sauti':'Dictate reply')}</button>}
      {window.speechSynthesis && <button type="button" aria-pressed={readAloud} onClick={()=>setReadAloud(!readAloud)}>{readAloud ? (sw?'Zima sauti':'Mute questions') : (sw?'Soma maswali kwa sauti':'Read questions aloud')}</button>}{footer}</div>
  </section>;
}
