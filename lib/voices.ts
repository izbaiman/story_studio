export const VOICES: [string, string, 'f' | 'm'][] = [
  ['af_heart', 'Heart, US woman', 'f'], ['am_michael', 'Michael, US man', 'm'], ['bf_emma', 'Emma, UK woman', 'f'], ['bm_george', 'George, UK man', 'm'],
  ['af_bella', 'Bella, US woman', 'f'], ['am_fenrir', 'Fenrir, US man', 'm'], ['af_nicole', 'Nicole, US woman, whisper', 'f'], ['am_puck', 'Puck, US man', 'm'],
  ['af_sarah', 'Sarah, US woman', 'f'], ['am_onyx', 'Onyx, US man, deep', 'm'], ['bf_isabella', 'Isabella, UK woman', 'f'], ['bm_fable', 'Fable, UK man', 'm'],
  ['af_aoede', 'Aoede, US woman', 'f'], ['am_echo', 'Echo, US man', 'm'], ['bf_alice', 'Alice, UK woman', 'f'], ['bm_lewis', 'Lewis, UK man', 'm'],
  ['af_kore', 'Kore, US woman', 'f'], ['am_eric', 'Eric, US man', 'm'], ['bf_lily', 'Lily, UK woman', 'f'], ['bm_daniel', 'Daniel, UK man', 'm'],
  ['af_nova', 'Nova, US woman', 'f'], ['am_liam', 'Liam, US man', 'm'], ['af_sky', 'Sky, US woman', 'f'], ['am_adam', 'Adam, US man', 'm'],
  ['af_alloy', 'Alloy, US woman', 'f'], ['af_jessica', 'Jessica, US woman', 'f'], ['af_river', 'River, US woman', 'f'], ['am_santa', 'Santa, US man', 'm'],
];
const F = /^(woman|mom|mother|mum|sister|wife|girlfriend|daughter|aunt|grandma|grandmother|lady|girl|nurse|queen)$/i;
const M = /^(man|dad|father|brother|husband|boyfriend|son|uncle|grandpa|grandfather|boy|guy|king|officer)$/i;

/** Give each speaker a different voice. Names say nothing about gender, so unknown speakers just take the next unused voice. */
export function pickVoice(speaker: string, taken: string[]): string {
  if (speaker === 'Narrator') return 'af_heart';
  const want = F.test(speaker) ? 'f' : M.test(speaker) ? 'm' : null;
  const free = VOICES.filter(v => !taken.includes(v[0]) && v[0] !== 'af_heart');
  return (free.find(v => !want || v[2] === want) ?? free[0] ?? VOICES[1])[0];
}
