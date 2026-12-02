/** When do posts take off? Works on real post times and upvotes; everything is shown in the visitor's own time zone. */
export type Post = [time: number, score: number, comments: number];
export type Topic = { word: string; posts: number; lift: number };
export type Video = { time: number; views: number; channel: string; title: string };
export type Timing = { name: string; from: number; to: number; posts: Post[]; topics: Topic[]; videos: Video[] };

export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const FULL_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const BLOCK = 3; // hours
export const PER_DAY = 24 / BLOCK;
export const hour = (h: number) => `${h % 12 || 12} ${h % 24 < 12 ? 'am' : 'pm'}`;
export const blockName = (b: number) => `${hour(b * BLOCK)} to ${hour((b + 1) * BLOCK)}`;

export const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0;
};

export type Cell = { day: number; block: number; n: number; hits: number; lift: number };
const place = (t: number) => { const d = new Date(t * 1000); return d.getDay() * PER_DAY + Math.floor(d.getHours() / BLOCK); };

/** Share of posts that took off in each slot of the week, against the usual share. Thin slots lean on their day and hour, so one lucky post cannot win. */
export function weekly(posts: Post[], threshold: number, strength = 300): Cell[] {
  const n = Array(7 * PER_DAY).fill(0), hits = Array(7 * PER_DAY).fill(0);
  for (const [t, s] of posts) { const i = place(t); n[i]++; if (s >= threshold) hits[i]++; }
  const sum = (a: number[], f: (i: number) => boolean) => a.reduce((x, v, i) => (f(i) ? x + v : x), 0);
  const base = sum(hits, () => true) / Math.max(1, posts.length) || 1;
  const rate = (f: (i: number) => boolean) => (sum(hits, f) + 2 * strength * base) / (sum(n, f) + 2 * strength);
  const byDay = Array.from({ length: 7 }, (_, d) => rate(i => Math.floor(i / PER_DAY) === d));
  const byBlock = Array.from({ length: PER_DAY }, (_, b) => rate(i => i % PER_DAY === b));
  return n.map((count, i) => {
    const day = Math.floor(i / PER_DAY), block = i % PER_DAY, prior = byDay[day] * byBlock[block] / base;
    return { day, block, n: count, hits: hits[i], lift: (hits[i] + strength * prior) / (count + strength) / base };
  });
}

/** A post "takes off" when it lands in the top tenth. */
export const takeOff = (posts: Post[]) => Math.max(2, quantile(posts.map(p => p[1]), 0.9));
export const best = (cells: Cell[], count = 3) => [...cells].filter(c => c.n >= 5).sort((a, b) => b.lift - a.lift).slice(0, count);

/** Pick the best slots from three quarters of the period and see how they did in the quarter left out, four times over. This is the honest test of whether timing matters. */
export function check(posts: Post[], folds = 4): { lift: number; n: number } {
  const threshold = takeOff(posts), times = posts.map(p => p[0]), from = Math.min(...times), width = (Math.max(...times) - from) / folds + 1;
  const fold = (p: Post) => Math.floor((p[0] - from) / width);
  let hits = 0, expected = 0, n = 0;
  for (let k = 0; k < folds; k++) {
    const judge = posts.filter(p => fold(p) === k);
    const slots = new Set(best(weekly(posts.filter(p => fold(p) !== k), threshold), 12).map(c => c.day * PER_DAY + c.block));
    const base = judge.filter(p => p[1] >= threshold).length / Math.max(1, judge.length);
    const there = judge.filter(p => slots.has(place(p[0])));
    n += there.length; hits += there.filter(p => p[1] >= threshold).length; expected += there.length * base;
  }
  return { lift: expected ? hits / expected : 1, n };
}
export type Verdict = 'clear' | 'slight' | 'none' | 'few';
export function verdict(posts: Post[]): { verdict: Verdict; lift: number; n: number } {
  if (posts.length < 250) return { verdict: 'few', lift: 1, n: 0 };
  const c = check(posts);
  // Roughly one standard error of the observed share.
  const noise = 1 / Math.sqrt(Math.max(1, c.n * 0.1));
  return { ...c, verdict: c.lift > 1.2 && c.lift - 1 > 2 * noise ? 'clear' : c.lift > 1.08 ? 'slight' : 'none' };
}

/** The next time this slot comes round, in the visitor's time zone. */
export function next(day: number, block: number, now = new Date()): Date {
  const d = new Date(now);
  d.setHours(block * BLOCK, 0, 0, 0);
  d.setDate(d.getDate() + (day - d.getDay() + 7) % 7);
  if (d <= now) d.setDate(d.getDate() + 7);
  return d;
}
export function away(d: Date, now = new Date()): string {
  const h = Math.max(0, Math.round((d.getTime() - now.getTime()) / 36e5));
  return h < 1 ? 'within the hour' : h < 36 ? `in ${h} hour${h === 1 ? '' : 's'}` : `in ${Math.round(h / 24)} days`;
}
export function calendar(title: string, where: string, start: Date): string {
  const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const safe = (s: string) => s.replace(/[\\;,]/g, '\\$&').replace(/\s+/g, ' ').slice(0, 120);
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Story Studio//EN', 'BEGIN:VEVENT', `UID:${start.getTime()}@story-studio`, `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(start)}`, `DTEND:${stamp(new Date(start.getTime() + 30 * 60000))}`, `SUMMARY:${safe(`Post “${title}” (${where})`)}`,
    'BEGIN:VALARM', 'TRIGGER:-PT15M', 'ACTION:DISPLAY', 'DESCRIPTION:Time to post', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}

export type Day = { time: number; n: number; top: number };
/** Per day, the upvotes that a top-tenth post reached. */
export function daily(posts: Post[]): Day[] {
  const days = new Map<number, number[]>();
  for (const [t, s] of posts) { const d = new Date(t * 1000).setHours(0, 0, 0, 0); days.set(d, [...(days.get(d) ?? []), s]); }
  return [...days].sort((a, b) => a[0] - b[0]).filter(([, s]) => s.length >= 8).map(([time, s]) => ({ time, n: s.length, top: quantile(s, 0.9) }));
}
/** Change from the first half of the period to the second. */
export function trend(days: Day[]): number {
  const h = Math.floor(days.length / 2), mean = (d: Day[]) => d.reduce((a, x) => a + x.top, 0) / Math.max(1, d.length);
  return h < 3 ? 0 : mean(days.slice(-h)) / Math.max(1, mean(days.slice(0, h))) - 1;
}

const STOP = new Set('the and for that this with was were are have has had not but you your his her she him they them their our out who what when where why how all any can will just from into about after before because been being then than there here did does don’t dont didn’t didnt i’m im i’ve ive it’s its get got new one two three part update first last time day still made make more very some over only would could should says said told want wants won’t wont isn’t never ever off back too really like know think need also going now which while us'.split(' '));
/** Title words whose posts take off more often than usual. */
export function topics(titles: { title: string; score: number }[], threshold: number, count = 8): Topic[] {
  const seen = new Map<string, { posts: number; hits: number }>();
  for (const { title, score } of titles) {
    for (const w of new Set(title.toLowerCase().replace(/['’]s\b/g, '').match(/[\p{L}’']{4,}/gu) ?? [])) {
      if (STOP.has(w)) continue;
      const e = seen.get(w) ?? { posts: 0, hits: 0 };
      e.posts++; if (score >= threshold) e.hits++;
      seen.set(w, e);
    }
  }
  const base = titles.filter(t => t.score >= threshold).length / Math.max(1, titles.length) || 1, need = Math.max(8, titles.length / 200);
  return [...seen].filter(([, e]) => e.posts >= need && e.hits >= 2)
    .map(([word, e]) => ({ word, posts: e.posts, lift: (e.hits + 15 * base) / (e.posts + 15) / base }))
    .filter(t => t.lift > 1.1).sort((a, b) => b.lift - a.lift).slice(0, count);
}

export type VideoDay = { day: number; n: number; lift: number };
/** Videos against their own channel's usual views, once they are three days old. */
export function videoDays(videos: Video[], now = Date.now() / 1000): { days: VideoDay[]; hours: number[]; used: number } {
  const old = videos.filter(v => now - v.time > 3 * 86400);
  const usual = new Map([...new Set(old.map(v => v.channel))].map(c => [c, quantile(old.filter(v => v.channel === c).map(v => v.views), 0.5)]));
  const ratio = (v: Video) => v.views / Math.max(1, usual.get(v.channel)!);
  const days = Array.from({ length: 7 }, (_, day) => { const d = old.filter(v => new Date(v.time * 1000).getDay() === day); return { day, n: d.length, lift: d.length ? quantile(d.map(ratio), 0.5) : 0 }; });
  const hours = Array(PER_DAY).fill(0);
  for (const v of old) hours[Math.floor(new Date(v.time * 1000).getHours() / BLOCK)]++;
  return { days, hours, used: old.length };
}
