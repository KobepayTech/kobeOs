import { describe, expect, it } from 'vitest';
import { personality, reactionTo, weatherFrom, type Environment } from './companion-personality';

const evening: Environment = {hour:22,weather:'rain',birthday:false,meeting:false,offline:false,batteryLow:false,downloading:false};
describe('Kobe companion layers',()=>{
  it('keeps pajamas and rain gear when a task succeeds on a birthday',()=>{
    expect(personality({...evening,birthday:true,reaction:'celebrating'})).toEqual({period:'night',weather:'rain',expression:'celebrating',birthday:true});
  });
  it('tracks active speech while offline and then returns to offline rest',()=>{
    const env={...evening,offline:true};
    expect(personality(env,'speaking').expression).toBe('speaking');
    expect(personality(env).expression).toBe('offline');
  });
  it('prioritizes low battery and downloading over idle expressions',()=>{
    expect(personality({...evening,batteryLow:true}).expression).toBe('warning');
    expect(personality({...evening,downloading:true}).expression).toBe('working');
  });
  it('uses weather observations and local clock boundaries',()=>{
    expect([weatherFrom(95,31),weatherFrom(61,30),weatherFrom(0,31),weatherFrom(0,9),weatherFrom(0,22),weatherFrom(NaN,22)]).toEqual(['storm','rain','hot','cold','clear','unknown']);
    expect([4,5,12,20].map(hour=>personality({...evening,hour}).period)).toEqual(['night','morning','afternoon','night']);
    expect(reactionTo('Asante Kobe!')).toBe('happy');
    expect(reactionTo('😂')).toBe('laughing');
  });
});
