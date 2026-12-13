import { Balloon, Cake, ClipboardCheck, Fan, Thermometer, Umbrella } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { useCompanion } from './companion-environment';
import { personality, type Expression } from './companion-personality';
import './kobe-face.css';

const eyeShapes = {
  happy:'M-10 3 Q0 -14 10 3', closed:'M-10 -2 Q0 8 10 -2', flat:'M-9 0 H9',
  nervous:'M-9 1 Q-2 1 7 -5', squeeze:'M-8 -6 L5 0 L-9 5',
  oval:'M0 -6 V4', star:'M0 -10 L3 -3 L10 -3 L5 2 L7 9 L0 5 L-7 9 L-5 2 L-10 -3 L-3 -3Z',
  heart:'M0 7 C-18 -3 -8 -15 0 -6 C9 -15 18 -3 0 7Z',
};
type Shape=keyof typeof eyeShapes;
type Features=[Shape,Shape,string];
const smile='M45 66 Q50 72 56 65', line='M46 67 H54', frown='M44 69 Q50 62 57 68', open='M44 65 Q50 68 57 64 Q53 81 44 65Z';
const features:Record<Expression,Features>={
  happy:['happy','happy',smile], excited:['star','star',open], laughing:['squeeze','squeeze',open],love:['heart','heart',smile],
  surprised:['oval','oval','M49 65 Q55 61 54 69 Q48 76 47 69Z'],curious:['oval','nervous',smile],
  sad:['closed','closed',frown],crying:['closed','closed',open],angry:['nervous','nervous',frown],frustrated:['squeeze','squeeze',frown],
  confused:['nervous','oval',frown],worried:['oval','nervous',frown],scared:['oval','oval',open],shy:['squeeze','squeeze',smile],
  embarrassed:['flat','flat',line],cool:['flat','flat',smile],calm:['closed','closed',smile],focused:['flat','flat',line],
  thinking:['oval','nervous',line],planning:['nervous','oval',smile],sleepy:['closed','closed',open],sick:['closed','nervous',frown],
  neutral:['oval','oval',line],wink:['oval','happy',smile],listening:['oval','oval',smile],speaking:['happy','happy',open],
  working:['flat','flat',line],loading:['nervous','oval',line],processing:['flat','flat',line],success:['happy','happy',smile],
  error:['squeeze','squeeze',frown],offline:['closed','closed',line],warning:['nervous','oval',frown],
  celebrating:['star','happy',open],birthday:['happy','happy',open],
};
function Eye({shape,x,right}:{shape:Shape;x:number;right:boolean}) {
  const fill=shape==='star'?'#ffce44':shape==='heart'?'#ff518e':'none';
  return <g transform={`translate(${x} 53) scale(${right?-1:1} 1)`}><path d={eyeShapes[shape]} fill={fill} stroke={fill==='none'?'#f4fcff':fill} strokeWidth={shape==='oval'?8:3.5} strokeLinecap="round" strokeLinejoin="round"/></g>;
}
const badges:Partial<Record<Expression,string>>={confused:'?',curious:'?',success:'✓',error:'×',warning:'!',wink:'✦',thinking:'· · ·',offline:'z',embarrassed:'〃'};
export function CompanionPortrait({look}:{look:ReturnType<typeof personality>}) {
  const id=useId().replace(/:/g,''), svg=useRef<SVGSVGElement>(null),eyes=useRef<SVGGElement>(null);
  const {expression:m,period,weather,birthday}=look, [left,right,mouth]=features[m];
  const rain=weather==='rain'||weather==='storm',cold=weather==='cold',hot=weather==='hot';
  const party=birthday||m==='celebrating';
  const lens=(n:string)=>`url(#${id}-${n})`;
  useEffect(()=>{
    const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let timer:number;
    function blink(){timer=window.setTimeout(()=>{if(!reduced?.matches)eyes.current?.animate?.([{transform:'scaleY(1)'},{transform:'scaleY(.12)'},{transform:'scaleY(1)'}],{duration:period==='night'?390:165});blink();},2400+Math.random()*3800);}
    function pulse(){if(!reduced?.matches)svg.current?.querySelector('.kobe-rim')?.animate?.([{opacity:1,strokeWidth:5},{opacity:.72,strokeWidth:8},{opacity:1,strokeWidth:5}],{duration:260});}
    blink();window.addEventListener('kobe-companion-voice',pulse);
    return ()=>{clearTimeout(timer);window.removeEventListener('kobe-companion-voice',pulse);};
  },[period]);
  return <svg ref={svg} className="kobe-companion" data-expression={m} data-period={period} data-weather={weather} viewBox="0 0 100 100" role="img" aria-label={`Kobe is ${m}, ${period}${weather==='unknown'?'':', '+weather}${birthday?', birthday':''}`}>
    <defs>
      <linearGradient id={id+'-rim'} x2="0.85" y2="1"><stop stopColor="#acffff"/><stop offset=".23" stopColor="#25ccff"/><stop offset=".55" stopColor="#5948ff"/><stop offset=".83" stopColor="#b347ff"/><stop offset="1" stopColor="#ffb2ec"/></linearGradient>
      <radialGradient id={id+'-glass'} cx=".4" cy=".28" r=".83"><stop stopColor="#171d35"/><stop offset=".48" stopColor="#060917"/><stop offset=".78" stopColor="#040411"/><stop offset="1" stopColor="#342065"/></radialGradient>
      <linearGradient id={id+'-shine'} x2=".65" y2="1"><stop stopColor="#e8faff" stopOpacity=".93"/><stop offset=".54" stopColor="#889bd4" stopOpacity=".62"/><stop offset="1" stopColor="#6772ad" stopOpacity=".09"/></linearGradient>
    </defs>
    <g className="kobe-body">
      <g fill={lens('rim')}><rect x="3" y="40" width="14" height="27" rx="7"/><rect x="83" y="40" width="14" height="27" rx="7"/></g>
      <circle className="kobe-rim" cx="50" cy="51" r="41" fill={lens('glass')} stroke={m==='warning'||m==='error'?'#ffa457':lens('rim')} strokeWidth="4"/>
      <ellipse cx="42" cy="27" rx="23" ry="8" transform="rotate(-18 42 27)" fill={lens('shine')}/><ellipse cx="25" cy="29" rx="3.8" ry="1.5" transform="rotate(-38 25 29)" fill="#fff"/>
      <g ref={eyes} className="kobe-eyes"><Eye shape={left} x={34} right={false}/><Eye shape={right} x={66} right/></g>
      <path className="kobe-mouth" d={mouth} stroke={mouth===open?'#ff658e':'#c4e6ff'} fill={mouth===open?'#ff5784':'none'} strokeWidth="2.6" strokeLinecap="round"/>
      <path d="M24 64l2-3m2 3 2-3m40 3 2-3m2 3 2-3" stroke={m==='shy'||m==='embarrassed'?'#ff5199':'#b896ff'} strokeWidth="2" strokeLinecap="round"/>
      {(m==='crying'||m==='sad'||m==='laughing'||hot)&&<path d="M76 58q-8 10-3 12q7 3 3-12Z" fill="#46cbff"/>}
      {period==='night'&&<g><path d="M19 30Q33 -1 55 8Q69 11 78 27L66 19Q46 12 22 33Z" fill="#796bd5"/><circle cx="79" cy="27" r="4" fill="#ded7ff"/><path d="M23 80Q50 96 77 80L71 89Q47 99 27 88Z" fill="#6356b2"/><path d="M35 88l2-2 2 2m15 1 2-2 2 2" stroke="#d7cfff" fill="none"/></g>}
      {rain&&<path d="M21 79Q50 93 79 79L72 92Q49 99 27 91Z" fill="#ffc33e"/>}
      {cold&&<g fill="#a27bea"><path d="M19 28Q45 -3 76 24L76 29Q49 17 19 34Z"/><circle cx="47" cy="10" r="5"/><path d="M21 78Q50 91 78 77L75 85Q51 97 25 87Z"/><path d="M66 84l-1 13 7-2 2-13Z"/></g>}
      {(hot||m==='cool')&&<g fill="#114b74" stroke="#42c7ff" strokeWidth="2"><path d="M20 47h24q0 17-12 15Q21 62 20 47ZM56 47h24q-1 16-13 15Q56 61 56 47Z"/><path d="M44 50q6-4 12 0" fill="none"/></g>}
      {hot&&<Fan className="kobe-fan" x="73" y="69" width="22" height="22" color="#b7fff9" fill="#228fbc"/>}
      {rain&&<g><Umbrella x="65" y="2" width="31" height="31" color="#fff3b4" fill="#eeb329" /><path className="kobe-drops" d="M9 17l-2 5m16-9-2 5m68 14-2 5" stroke="#6fd9ff" strokeWidth="2.3" strokeLinecap="round"/></g>}
      {party&&<g><path d="M24 24L31 2l13 20Z" fill="#ff79ad"/><path d="m28 13 9 2" stroke="#ffe275" strokeWidth="3"/><g className="kobe-confetti" fill="#ffd865"><circle cx="13" cy="16" r="2"/><circle cx="85" cy="23" r="2"/><path d="m73 8 3-3 2 3-3 3Z"/></g></g>}
      {birthday&&<g><Balloon x="0" y="14" width="18" height="26" color="#ffa5d3" fill="#c43c88"/><Cake x="71" y="73" width="23" height="23" color="#fff5d1" fill="#c976a2"/></g>}
      {m==='planning'&&<ClipboardCheck x="70" y="63" width="24" height="28" stroke="#9bffdf" fill="#183853"/>}
      {m==='sick'&&<Thermometer x="65" y="58" width="22" height="25" stroke="#ffb1c2"/>}
      {badges[m]&&<text x="79" y="37" fill="#ffd2f6" fontSize="14" fontWeight="700">{badges[m]}</text>}
      {['working','loading','processing','focused'].includes(m)&&<circle className="kobe-work-ring" cx="50" cy="51" r="44" fill="none" stroke="#97faff" strokeWidth="2" strokeDasharray="27 250"/>}
    </g>
  </svg>;
}
export function KobeFace({mood='ready'}:{mood?: Expression|'ready'}) {
  const env=useCompanion();
  return <CompanionPortrait look={personality(env,mood==='ready'?undefined:mood)}/>;
}
