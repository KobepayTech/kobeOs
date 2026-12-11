export const expressions = ['happy','excited','laughing','love','surprised','curious','sad','crying','angry','frustrated','confused','worried','scared','shy','embarrassed','cool','calm','focused','thinking','planning','sleepy','sick','neutral','wink','listening','speaking','working','loading','processing','success','error','offline','warning','celebrating','birthday'] as const;
export type Expression = typeof expressions[number];
export type Weather = 'unknown' | 'clear' | 'rain' | 'storm' | 'hot' | 'cold';
export type Period = 'morning' | 'afternoon' | 'night';
export interface Environment {
  hour: number; weather: Weather; birthday: boolean; meeting: boolean; offline: boolean;
  batteryLow: boolean; downloading: boolean; reaction?: Expression;
}
export function weatherFrom(code: number, degrees: number): Weather {
  if (!Number.isFinite(code) || !Number.isFinite(degrees)) return 'unknown';
  if (code >= 95) return 'storm';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if (degrees <= 12 || (code >= 71 && code <= 77) || code === 85 || code === 86) return 'cold';
  return degrees >= 30 ? 'hot' : 'clear';
}
export function personality(env: Environment, activity?: Expression) {
  const period: Period = env.hour < 5 || env.hour >= 20 ? 'night' : env.hour < 12 ? 'morning' : 'afternoon';
  const expression: Expression = activity ?? (env.offline ? 'offline' : env.batteryLow ? 'warning' : env.downloading ? 'working' :
    env.reaction ?? (env.birthday ? 'birthday' : env.meeting ? 'planning' : env.weather === 'storm' ? 'worried' :
    period !== 'afternoon' ? 'sleepy' : 'happy'));
  return { period, weather:env.weather, expression, birthday:env.birthday || expression === 'birthday' };
}
const cues: [Expression, RegExp][] = [
  ['crying',/😭|\bcrying\b/i],['laughing',/😂|🤣|\bhaha|\blol\b/i],['love',/❤️|🥰|😍/u],
  ['worried',/😟|\bworried\b/i],['sad',/😢|😔|\b(sad|huzuni)\b/i],['confused',/😕|\bconfused\b/i],
  ['celebrating',/🎉|🥳|\bwe won\b/i],['excited',/🤩|\bexcited\b/i],['surprised',/😮|😲/u],
  ['shy',/👉👈|☺️/u],['embarrassed',/😳/u],['frustrated',/😤/u],['angry',/😠|😡/u],['scared',/😱/u],
  ['wink',/😉/u],['sick',/🤒|🤧/u],['cool',/😎/u],['curious',/🧐/u],['calm',/😌/u],['happy',/😊|😀|\b(thanks|asante)\b/i],
];
export const reactionTo = (message: string) => cues.find(([,pattern])=>pattern.test(message))?.[0];
