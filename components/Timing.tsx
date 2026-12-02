'use client';
import { useEffect, useMemo, useState } from 'react';
import { SUBREDDITS, type Story } from '../lib/types.ts';
import { away, best, blockName, calendar, daily, DAYS, FULL_DAYS, hour, BLOCK, next, takeOff, trend, verdict, videoDays, weekly, type Cell, type Timing as Data } from '../lib/timing.ts';
import { save } from '../lib/audio.ts';
import { Bars, Columns, Figure, Line, times, WeekMap } from './Charts.tsx';

const loaded = new Map<string, Data>();
const date = (d: Date) => d.toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric' });

export default function Timing({ start, story }: { start: string; story?: Story }) {
  const [where, setWhere] = useState(start);
  const [custom, setCustom] = useState('');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Only known in the browser: the page itself is built in the server's time zone.
  const [zone, setZone] = useState('');
  useEffect(() => { setZone(Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll('_', ' ')); }, []);
  useEffect(() => { setWhere(start); }, [start]);

  useEffect(() => {
    const key = where.toLowerCase(), old = loaded.get(key);
    setError('');
    if (old) { setData(old); setBusy(false); return; }
    const c = new AbortController();
    setBusy(true);
    fetch(where === 'youtube' ? '/api/timing?source=youtube' : `/api/timing?sub=${encodeURIComponent(where)}`, { signal: c.signal })
      .then(async r => { const d = await r.json().catch(() => ({ error: 'The server did not answer properly.' })); if (!r.ok) throw new Error(d.error); loaded.set(key, d); setData(d); setBusy(false); })
      .catch(e => { if (!c.signal.aborted) { setError(e.message); setData(null); setBusy(false); } });
    return () => c.abort();
  }, [where, attempt]);

  return <div className="timing">
    <div className="row filters-row">
      <label>Where will you post? <select value={SUBREDDITS.includes(where) || where === 'youtube' ? where : ''} onChange={e => e.target.value && setWhere(e.target.value)}>
        {!SUBREDDITS.includes(where) && where !== 'youtube' && <option value="">r/{where}</option>}
        <option value="youtube">YouTube</option>{SUBREDDITS.map(s => <option key={s} value={s}>r/{s}</option>)}
      </select></label>
      <form className="row" onSubmit={e => { e.preventDefault(); const s = custom.trim().replace(/^\/?r\//, ''); if (s) setWhere(s); }}>
        <input aria-label="Another subreddit" placeholder="Another subreddit" value={custom} onChange={e => setCustom(e.target.value)} /><button>Show</button>
      </form>
      <span className="note">Times are in your time zone{zone && `, ${zone}`}.</span>
    </div>
    {error && <p className="error" role="alert">{error} <button className="text" onClick={() => setAttempt(a => a + 1)}>Try again</button></p>}
    {busy && <p className="note" role="status">{where === 'youtube' ? 'Reading the channels…' : 'Reading four weeks of posts. The first time takes about 20 seconds…'}</p>}
    {busy && !data && <div className="skeleton" aria-hidden="true"><i /><i /><i /></div>}
    {data && <div className={busy ? 'stale' : ''}>{data.videos.length ? <YouTube data={data} /> : <Reddit data={data} story={story} />}</div>}
    <p className="note">TikTok and Instagram do not publish data like this. Their own analytics page shows when your followers are online.</p>
  </div>;
}

function Reddit({ data, story }: { data: Data; story?: Story }) {
  const r = useMemo(() => {
    const threshold = takeOff(data.posts), cells = weekly(data.posts, threshold), days = daily(data.posts);
    return { threshold, cells, top: best(cells), days, change: trend(days), judged: data.posts.length ? verdict(data.posts) : null };
  }, [data]);
  if (!r.judged || data.posts.length < 100) return <p className="card">Only {data.posts.length} posts in {data.name} in four weeks. That is too few to say anything about timing. Try a busier subreddit.</p>;
  const { verdict: v, lift } = r.judged, pct = Math.round((lift - 1) * 100), [first, ...others] = r.top;
  const inStory = story ? new Set(`${story.title} ${story.text}`.toLowerCase().replace(/['’]s\b/g, '').match(/[\p{L}’']{4,}/gu) ?? []) : null;
  const add = (c: Cell) => save(new Blob([calendar(story?.title ?? 'My story', data.name, next(c.day, c.block))], { type: 'text/calendar' }), 'post-reminder.ics');
  const say = {
    clear: ['Timing matters here', `In a fair test on weeks the app had not seen, posts at times picked this way took off ${pct}% more often than usual.`],
    slight: ['Timing may help a little', `In a fair test, posts at times picked this way took off ${pct}% more often than usual. Some of that could be luck.`],
    none: ['Timing hardly matters here', `In a fair test, posts at times picked this way did ${pct > 0 ? `only ${pct}% better than` : 'no better than'} usual. Post when you are ready and spend the effort on the title and opening.`],
    few: ['Not enough posts to be sure', `Only ${data.posts.length} posts in four weeks, so treat these times as a rough guess.`],
  }[v];
  return <>
    <section className="card hero">
      <div>
        <p className="kicker">{v === 'none' ? 'If you can choose, post to' : 'Best time to post to'} {data.name}</p>
        <p className="big">{FULL_DAYS[first.day]}, {blockName(first.block)}</p>
        <p>{date(next(first.day, first.block))}, {away(next(first.day, first.block))}</p>
        <div className="row actions"><button className="primary" onClick={() => add(first)}>Add to calendar</button></div>
        {others.length > 0 && <p className="note">Next best: {others.map(c => `${FULL_DAYS[c.day]}, ${blockName(c.block)}`).join(', or ')}.</p>}
      </div>
      <div className={`judge ${v}`}><h3>{say[0]}</h3><p>{say[1]}</p><p className="note">A post takes off when it lands in the top tenth. No time can promise views: the story and title matter more.</p></div>
    </section>
    <dl className="tiles">
      <div className="card"><dt>Posts studied</dt><dd>{data.posts.length.toLocaleString('en')}</dd></div>
      <div className="card"><dt>Upvotes to reach the top tenth</dt><dd>{r.threshold.toLocaleString('en')}</dd></div>
      <div className="card"><dt>Top posts, last two weeks</dt><dd>{r.days.length < 8 ? 'Too few' : `${r.change >= 0 ? '+' : '−'}${Math.abs(Math.round(r.change * 100))}%`}</dd><span className="note">{r.days.length < 8 ? '' : 'upvotes, against the two weeks before'}</span></div>
    </dl>
    <Figure title="When posts take off" note="Green squares did better than usual for this subreddit, orange ones worse." head={['Day', 'Time', 'Chance against usual', 'Posts']}
      rows={r.cells.map(c => [FULL_DAYS[c.day], blockName(c.block), times(c.lift), c.n])}><WeekMap cells={r.cells} top={r.top} /></Figure>
    <div className="pair">
      {r.days.length >= 4 && <Figure title="What a top post earns each day" note="Upvotes needed that day to be in the top tenth." head={['Day', 'Upvotes', 'Posts']}
        rows={r.days.map(d => [date(new Date(d.time)), d.top, d.n])}>
        <Line label="Upvotes of a top-tenth post per day" unit="upvotes" points={r.days.map(d => ({ time: d.time, value: d.top, extra: `${d.n} posts` }))} /></Figure>}
      {data.topics.length > 0 && <Figure title="Title words that take off" note="How often posts with the word take off, against usual. A hint, not a cause." head={['Word', 'Against usual', 'Posts']}
        rows={data.topics.map(t => [t.word, times(t.lift), t.posts])}>
        <Bars bars={data.topics.map(t => ({ name: t.word, value: t.lift, extra: `${t.posts} posts`, mark: !!inStory?.has(t.word) }))} /></Figure>}
    </div>
  </>;
}

function YouTube({ data }: { data: Data }) {
  const r = useMemo(() => videoDays(data.videos), [data]);
  const channels = [...new Set(data.videos.map(v => v.channel))], busiest = r.hours.indexOf(Math.max(...r.hours));
  const strong = [...r.days].filter(d => d.n >= 5).sort((a, b) => b.lift - a.lift)[0];
  return <>
    <section className="card hero">
      <div><p className="kicker">When story channels publish</p><p className="big">Mostly {blockName(busiest)}</p>
        <p>{r.hours[busiest]} of {r.used} recent videos came out in these hours, your time.</p></div>
      <div className="judge few"><h3>A guide, not proof</h3><p>{strong && strong.lift >= 1.15 ? `${FULL_DAYS[strong.day]} videos did best, with ${times(strong.lift)} their channel’s usual views, but from only ${strong.n} videos.` : 'No day clearly does better than another.'} Channels post at their own set times, so this shows what they do, not what would happen at other hours.</p>
        <p className="note">From {channels.join(', ')}.</p></div>
    </section>
    <div className="pair">
      <Figure title="Views by day published" note="Middle video of each day. 1× is that channel’s usual views." head={['Day', 'Against usual', 'Videos']} rows={r.days.map(d => [FULL_DAYS[d.day], times(d.lift), d.n])}>
        <Columns label="Views by weekday against usual" baseline={1} format={v => `${+v.toFixed(2)}×`} bars={r.days.map(d => ({ name: DAYS[d.day], value: d.lift, extra: `${d.n} videos` }))} /></Figure>
      <Figure title="Videos by time published" note="How many of the recent videos came out in each part of the day." head={['Time', 'Videos']} rows={r.hours.map((n, b) => [blockName(b), n])}>
        <Columns label="Videos by time of day" format={v => String(Math.round(v))} bars={r.hours.map((n, b) => ({ name: hour(b * BLOCK).replace(' ', ''), value: n, extra: 'and the next 3 hours' }))} /></Figure>
    </div>
  </>;
}
