import { XMLParser } from 'fast-xml-parser';
import { YoutubeTranscript, YoutubeTranscriptDisabledError, YoutubeTranscriptNotAvailableLanguageError } from 'youtube-transcript';
import type { Story, StoryCard } from './types.ts';
import { takeOff, topics, type Timing, type Video } from './timing.ts';
import { captionsToText, cleanReddit, decode, htmlToText, words } from './text.ts';

// Every outgoing request goes to one of these fixed hosts; user input only fills in validated ids.
const ARCHIVE = 'https://arctic-shift.photon-reddit.com/api/posts';
const CHANNELS: [string, string][] = [
  ['UCnM02drQP-dF7WMgtJHR4Xw', 'Mr. Nightmare'], ['UC7dHBh9QmYF1L0TOeGIzZgw', 'Lazy Masquerade'],
  ['UCtPrkXdtCM5DACLufB9jbsA', 'MrBallen'], ['UC0-swBG9Ne0Vh4OuoJ2bjbA', 'rSlash'], ['UCeHGGfhRUiH5wBpjjzbRNXg', 'CreepsMcPasta'],
];
const FEEDS: Record<string, [string, string]> = {
  everyday: ['https://everydayfiction.com/feed/', 'Every Day Fiction'],
};
const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', processEntities: false, parseTagValue: false, isArray: n => n === 'item' || n === 'entry' });

export class SourceError extends Error {}

async function get(url: string, what: string, ms = 25000) {
  let r: Response;
  try { r = await fetch(url, { headers: { 'user-agent': 'story-reader/1.0' }, signal: AbortSignal.timeout(ms), cache: 'no-store' }); }
  catch { throw new SourceError(`${what} did not answer. Try again in a moment.`); }
  if (!r.ok) throw new SourceError(`${what} returned an error (${r.status}). Try again in a moment.`);
  return r;
}

type Post = { id: string; title: string; author: string; subreddit: string; score: number; num_comments: number; created_utc: number; selftext: string; over_18: boolean; };
const FIELDS = 'id,title,author,subreddit,score,num_comments,created_utc,selftext,over_18';
const compact = (n: number) => Intl.NumberFormat('en', { notation: 'compact' }).format(n);

const redditCard = (p: Post): StoryCard => ({
  source: 'reddit', id: p.id, title: decode(p.title), author: `u/${p.author}`, place: `r/${p.subreddit}`,
  url: `https://www.reddit.com/comments/${p.id}`, date: p.created_utc * 1000,
  stat: `${compact(p.score)} upvotes, ${compact(p.num_comments)} comments`, words: words(p.selftext),
});

export async function redditTop(sub: string, days: number): Promise<StoryCard[]> {
  // The archive records settled scores about two days after posting, so rank posts older than that.
  // It returns at most 100 posts per query: sample slices of the window (complete for all but the busiest subreddits).
  const end = Math.floor(Date.now() / 1000) - 2 * 86400, slices = days === 1 ? 4 : 10, step = days * 86400 / slices;
  const queue = Array.from({ length: slices }, (_, i) => i);
  const scores = new Map<string, number>();
  let failed = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
      const before = Math.floor(end - i * step), after = Math.floor(before - step);
      const url = `${ARCHIVE}/search?subreddit=${sub}&limit=100&sort=desc&after=${after}&before=${before}&fields=id,score,over_18`;
      try {
        const { data } = await (await get(url, 'The Reddit archive', 12000)).json() as { data: Pick<Post, 'id' | 'score' | 'over_18'>[] | null };
        for (const p of data ?? []) if (!p.over_18) scores.set(p.id, p.score);
      } catch { failed++; }
    }
  }));
  if (failed > slices / 2) throw new SourceError('The Reddit archive is busy. Try again in a moment.');
  const ids = [...scores].sort((x, y) => y[1] - x[1]).slice(0, 80).map(x => x[0]);
  if (!ids.length) return [];
  const { data } = await (await get(`${ARCHIVE}/ids?ids=${ids.join(',')}&fields=${FIELDS}`, 'The Reddit archive')).json() as { data: Post[] | null };
  return (data ?? []).filter(p => words(p.selftext ?? '') >= 120).sort((x, y) => y.score - x.score).slice(0, 40).map(redditCard);
}

async function redditStory(id: string): Promise<Story> {
  const { data } = await (await get(`${ARCHIVE}/ids?ids=${id}&fields=${FIELDS}`, 'The Reddit archive')).json() as { data: Post[] | null };
  const p = data?.[0];
  if (!p?.selftext || words(p.selftext) < 5) throw new SourceError('That post has no story text, or it was removed.');
  return { ...redditCard(p), text: cleanReddit(p.selftext) };
}

const arr = <T,>(x: T | T[] | undefined): T[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]);

async function videos(): Promise<(Video & { id: string })[]> {
  const done = await Promise.allSettled(CHANNELS.map(async ([id, name]) => {
    const doc = xml.parse(await (await get(`https://www.youtube.com/feeds/videos.xml?channel_id=${id}`, 'YouTube')).text());
    return arr<any>(doc.feed?.entry).map(e => {
      const views = Number(e['media:group']?.['media:community']?.['media:statistics']?.['@views'] ?? 0);
      return { id: String(e['yt:videoId']), time: Date.parse(e.published) / 1000, views, channel: name, title: decode(decode(String(e.title))) };
    });
  }));
  const ok = done.flatMap(d => (d.status === 'fulfilled' ? d.value : []));
  if (!ok.length) throw new SourceError('YouTube is not answering right now. Try again in a moment.');
  return ok;
}

export async function youtubeTop(): Promise<StoryCard[]> {
  const perHour = (v: Video) => v.views / Math.max(6, (Date.now() / 1000 - v.time) / 3600);
  return (await videos()).sort((a, b) => perHour(b) - perHour(a)).slice(0, 40).map(v => (
    { source: 'youtube', id: v.id, title: v.title, author: v.channel, place: 'YouTube', url: `https://www.youtube.com/watch?v=${v.id}`, date: v.time * 1000, stat: `${compact(v.views)} views` }));
}

// Kept in memory so switching back and forth does not ask the archive again.
const kept = new Map<string, { at: number; work: Promise<Timing> }>();
function keep(key: string, make: () => Promise<Timing>): Promise<Timing> {
  const old = kept.get(key);
  if (old && Date.now() - old.at < 6 * 36e5) return old.work;
  if (kept.size > 50) kept.delete(kept.keys().next().value!);
  const work = make();
  kept.set(key, { at: Date.now(), work });
  work.catch(() => { if (kept.get(key)?.work === work) kept.delete(key); });
  return work;
}

export const youtubeTiming = () => keep('youtube', async () => {
  const v = (await videos()).map(({ id, ...rest }) => rest);
  return { name: 'YouTube', from: Math.min(...v.map(x => x.time)), to: Math.max(...v.map(x => x.time)), posts: [], topics: [], videos: v };
});

export const redditTiming = (sub: string) => keep(sub.toLowerCase(), async () => {
  // Four weeks in 13-hour windows: the odd length moves each window to a different hour, so a full window (100 posts) never hides the same hours twice running.
  const HOURS = 13, windows = 52, end = Math.floor(Date.now() / 1000) - 2 * 86400;
  const queue = Array.from({ length: windows }, (_, i) => ({ i, again: true })), stop = Date.now() + 45000;
  const found = new Map<string, Pick<Post, 'id' | 'title' | 'score' | 'num_comments' | 'created_utc'>>();
  let failed = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let q = queue.shift(); q; q = queue.shift()) {
      const before = end - q.i * HOURS * 3600, url = `${ARCHIVE}/search?subreddit=${sub}&limit=100&sort=desc&after=${before - HOURS * 3600}&before=${before}&fields=id,title,score,num_comments,created_utc,over_18`;
      if (Date.now() > stop) { failed++; continue; }
      try {
        const { data } = await (await get(url, 'The Reddit archive', 10000)).json() as { data: Post[] | null };
        if (!data) throw new Error('busy');
        for (const p of data) if (!p.over_18) found.set(p.id, p);
      } catch { if (q.again) queue.push({ i: q.i, again: false }); else failed++; }
    }
  }));
  if (failed > windows / 3) throw new SourceError('The Reddit archive is busy. Try again in a moment.');
  const posts = [...found.values()], threshold = takeOff(posts.map(p => [p.created_utc, p.score, p.num_comments]));
  return {
    name: `r/${sub}`, from: end - windows * HOURS * 3600, to: end, videos: [],
    posts: posts.map(p => [p.created_utc, p.score, p.num_comments]),
    topics: topics(posts.map(p => ({ title: decode(p.title), score: p.score })), threshold),
  };
});

async function youtubeStory(id: string): Promise<Story> {
  let parts: { text: string }[];
  const timed: typeof fetch = (u, o) => fetch(u, { ...o, signal: AbortSignal.timeout(12000) });
  const load = (lang?: string) => YoutubeTranscript.fetchTranscript(id, { lang, fetch: timed });
  try {
    try { parts = await load('en'); }
    catch (e) {
      if (!(e instanceof YoutubeTranscriptNotAvailableLanguageError)) throw e;
      // Regional English (en-GB, en-US) before whatever YouTube happens to list first.
      parts = await load(e.message.split('Available languages:')[1]?.match(/\ben-[\w-]+/)?.[0]);
    }
  } catch (e) {
    console.warn('YouTube transcript failed', id, (e as Error).message);
    // A refused hosted server also sees no captions, so only trust that answer elsewhere.
    if (e instanceof YoutubeTranscriptDisabledError && !process.env.VERCEL) throw new SourceError('This video has no captions, or is not available.');
    throw new SourceError(process.env.VERCEL
      ? 'YouTube refuses transcript requests from hosted servers like this one. Use a Gemini key or paste the transcript instead.'
      : 'YouTube did not give a transcript. Try again in a moment, or copy the transcript from the video and paste it here.');
  }
  const text = captionsToText(parts.map(p => p.text));
  if (!text) throw new SourceError('This video has no transcript.');
  const url = `https://www.youtube.com/watch?v=${id}`;
  let title = 'YouTube transcript', author = '';
  try {
    const o = await (await get(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`, 'YouTube')).json();
    title = o.title; author = o.author_name;
  } catch { /* the title is optional */ }
  return { source: 'youtube', id, title, author, place: 'YouTube', url, date: 0, stat: '', words: words(text), text };
}

async function feed(key: string): Promise<Story[]> {
  const [url, name] = FEEDS[key];
  const doc = xml.parse(await (await get(url, name)).text());
  const raw = (v: unknown) => String(v ?? '');
  return arr<any>(doc.rss?.channel?.item).map(i => {
    const text = htmlToText(raw(i['content:encoded'])).replace(/\n+(Credit:|Copyright Statement|The post )[\s\S]*$/, '');
    const link = raw(i.link);
    return { source: 'web' as const, id: `${key}:${raw(i.guid?.['#text'] ?? i.guid ?? link)}`, title: decode(decode(raw(i.title))), author: raw(i['dc:creator']), place: name, url: /^https:\/\//.test(link) ? link : '', date: Date.parse(raw(i.pubDate)), stat: '', words: words(text), text };
  }).filter(s => s.words >= 120);
}

export async function webTop(): Promise<StoryCard[]> {
  const done = await Promise.allSettled(Object.keys(FEEDS).map(feed));
  const ok = done.flatMap(d => (d.status === 'fulfilled' ? d.value : []));
  if (!ok.length) throw new SourceError('The story sites are not answering right now. Try again in a moment.');
  return ok.sort((a, b) => b.date - a.date).map(({ text, ...c }) => c);
}

async function webStory(id: string): Promise<Story> {
  const key = id.split(':')[0];
  if (!Object.hasOwn(FEEDS, key)) throw new SourceError('Unknown story site.');
  const s = (await feed(key)).find(x => x.id === id);
  if (!s) throw new SourceError('That story is no longer in the feed.');
  return s;
}

export async function loadStory(source: string, id: string): Promise<Story> {
  if (source === 'reddit' && /^[a-z0-9]{4,10}$/.test(id)) return redditStory(id);
  if (source === 'youtube' && /^[\w-]{11}$/.test(id)) return youtubeStory(id);
  if (source === 'web' && id.length < 300) return webStory(id);
  throw new SourceError('That link is not a Reddit post or YouTube video I can read.');
}
