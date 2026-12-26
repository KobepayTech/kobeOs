import { useState } from 'react';
import { appCatalogue } from '@/os/registry';
import { LanguageChoices } from "./LanguageChoices";
import { KobeFace } from '@/os/KobeFace';

export default function GuestCatalogue({ sw, back }: { sw:boolean; back:()=>void }) {
  const [query,setQuery]=useState('');
  const apps=appCatalogue.filter(a=>(a.name+' '+a.description+' '+a.category).toLowerCase().includes(query.trim().toLowerCase()));
  return <main lang={sw ? 'sw' : 'en'} className="h-[100dvh] overflow-auto bg-[#f7f8f5] px-5 py-8 text-[#172d33]"><div className="mx-auto max-w-3xl">
    <div className="flex justify-end"><LanguageChoices compact /></div>
    <div className="mx-auto h-24 w-24"><KobeFace mood="happy"/></div>
    <h1 className="mt-3 text-center text-3xl font-semibold">{sw?'Chunguza KobeOS':'Explore KobeOS'}</h1>
    <p className="my-3 text-center">{sw?'Unaweza kuangalia programu kabla ya kuunda akaunti.':'Browse the apps before creating an account.'}</p>
    <button className="block mx-auto rounded-xl bg-[#234c40] px-4 py-2 text-white" onClick={back}>{sw?'Rudi kwenye usajili':'Return to signup'}</button>
    <input className="my-6 w-full rounded-xl border bg-white p-3" aria-label={sw?'Tafuta programu':'Search apps'} placeholder={sw?'Tafuta programu…':'Search apps…'} value={query} onChange={e=>setQuery(e.target.value)}/>
    <div className="grid gap-3 sm:grid-cols-2">{apps.map(a=><article key={a.id} className="rounded-xl border bg-white p-4"><h2 className="font-semibold">{a.name}</h2><p className="text-sm">{a.description}</p></article>)}</div>
  </div></main>;
}
