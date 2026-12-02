'use client';
import { useEffect, useRef, useState } from 'react';
import { SUBREDDITS, type Source, type Story, type StoryCard } from '../lib/types.ts';
import { cleanPasted, words } from '../lib/text.ts';
import { GEMINI_KEY, transcribe } from '../lib/gemini.ts';
import { Box, findProject, getList, listProjects, loadBox, onKeepError, projectKey, prune, removeProject, saveProject, setList as keepList, timeLeft, type Project } from '../lib/keep.ts';
import Summary from './Summary.tsx';
import AudioTab from './AudioTab.tsx';
import Remix from './Remix.tsx';
import Timing from './Timing.tsx';
import Video from './Video.tsx';
import type { Narration } from '../lib/scenes.ts';

const TABS: [Source, string][] = [['reddit', 'Reddit'], ['youtube', 'YouTube'], ['web', 'Story sites'], ['own', 'Your own']];

type Step = 'read' | 'remix' | 'audio' | 'video' | 'post';
const STEPS: [Step, string][] = [['read', 'Read'], ['remix', 'Rewrite'], ['audio', 'Voices and audio'], ['video', 'Video'], ['post', 'When to post']];
type Sort = 'top' | 'new' | 'short' | 'long';
const SORTS: Record<Sort, (a: StoryCard, b: StoryCard) => number> = { top: () => 0, new: (a, b) => b.date - a.date, short: (a, b) => (a.words ?? 0) - (b.words ?? 0), long: (a, b) => (b.words ?? 0) - (a.words ?? 0) };

async function api<T>(url: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(url, { signal });
  const d = await r.json().catch(() => ({ error: 'The server did not answer properly.' }));
  if (!r.ok) throw new Error(d.error ?? 'Could not load this.');
  return d;
}
const OPEN = 'open-story';
const ago = (t: number) => { const m = Math.round((Date.now() - t) / 60000); return m < 2 ? 'just now' : m < 60 ? `${m} minutes ago` : m < 120 ? 'an hour ago' : `${Math.round(m / 60)} hours ago`; };
const mins = (w: number) => `${Math.max(1, Math.round(w / 160))} min listen`;

/** Accepts a full YouTube or Reddit post link. */
function parseLink(s: string): [Source, string] | null {
  const yt = s.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/))([\w-]{11})/);
  if (yt) return ['youtube', yt[1]];
  const rd = s.match(/(?:reddit\.com\/.*comments|redd\.it)\/([a-z0-9]+)/i);
  return rd ? ['reddit', rd[1].toLowerCase()] : null;
}

export default function Studio() {
  const [source, setSource] = useState<Source>('reddit');
  const [sub, setSub] = useState('nosleep');
  const [custom, setCustom] = useState('');
  const [days, setDays] = useState(7);
  const [list, setList] = useState<StoryCard[] | null>(null);
  const [listError, setListError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [story, setStory] = useState<Story | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Step>('read');
  const [version, setVersion] = useState<Story | null>(null);
  const [voices, setVoices] = useState<Record<string, Narration | undefined>>({});
  const [useNew, setUseNew] = useState(false);
  const [link, setLink] = useState('');
  const [failedVideo, setFailedVideo] = useState('');
  const [progress, setProgress] = useState('');
  const [key, setKey] = useState('');
  const abort = useRef<AbortController | null>(null);
  const [own, setOwn] = useState({ title: '', text: '' });
  const [box, setBox] = useState<Box | null>(null);
  const [saved, setSaved] = useState<Project[]>([]);
  const [listAt, setListAt] = useState(0);
  const [keepError, setKeepError] = useState('');
  const request = useRef(0);
  const [find, setFind] = useState('');
  const [sort, setSort] = useState<Sort>('top');
  // The start page shows best times; an open story stays mounted behind it. On phones, only the list or the desk is visible.
  const [home, setHome] = useState(true);
  const [pane, setPane] = useState<'list' | 'desk'>('list');
  const desk = useRef<HTMLElement>(null);
  const fetched = useRef(0);
  function go(t: Step) { setTab(t); desk.current?.scrollTo({ top: 0 }); window.scrollTo({ top: 0 }); }

  useEffect(() => {
    if (source === 'own') return;
    const c = new AbortController();
    setList(null); setListError('');
    const url = `/api/stories?source=${source}${source === 'reddit' ? `&sub=${encodeURIComponent(sub)}&days=${days}` : ''}`;
    (async () => {
      // A list that was already loaded stays until it expires or is refreshed.
      const old = attempt === fetched.current ? await getList(url) : undefined;
      if (c.signal.aborted) return;
      if (old) { setList(old.list); setListAt(old.at); return; }
      try {
        const l = await api<StoryCard[]>(url, c.signal);
        if (c.signal.aborted) return;
        fetched.current = attempt;
        setList(l); setListAt(Date.now());
        if (l.length) keepList(url, l);
      } catch (e) { if (!c.signal.aborted) setListError((e as Error).message); }
    })();
    return () => c.abort();
  }, [source, sub, days, attempt]);

  // Back to the story that was open before the page was closed or reloaded.
  useEffect(() => {
    onKeepError(setKeepError);
    const mine = request.current;
    (async () => {
      await prune();
      setSaved(await listProjects());
      let key = '';
      try { key = localStorage.getItem(OPEN) ?? ''; } catch { /* storage blocked */ }
      const p = key ? await findProject(key) : undefined;
      if (p && mine === request.current) await reopen(p, mine);
    })();
  }, []);
  useEffect(() => {
    if (!story || !box) return;
    try { localStorage.setItem(OPEN, box.key); } catch { /* storage blocked */ }
    saveProject({ key: box.key, story, version, useNew, tab }).then(listProjects).then(setSaved);
  }, [box, story, version, useNew, tab]);

  function stop() { request.current++; abort.current?.abort(); abort.current = null; setBusy(''); setProgress(''); }
  function savedKey() { try { return localStorage.getItem(GEMINI_KEY) ?? ''; } catch { return ''; /* storage blocked */ } }
  function show(s: Story, b = new Box(projectKey(s.source, s.id)), p?: Project) { stop(); setBusy(''); setError(''); setFailedVideo(''); setStory(s); setBox(b); setVersion(p?.version ?? null); setVoices({}); setUseNew(!!p?.version && p.useNew); go(STEPS.some(([k]) => k === p?.tab) ? p!.tab as Step : 'read'); setHome(false); setPane('desk'); }
  /** Opens a saved story with everything made from it, without loading anything from its source. */
  async function reopen(p: Project, mine: number) {
    const b = await loadBox(p.key).catch(() => new Box(p.key));
    if (mine === request.current) show(p.story, b, p);
  }
  async function openSaved(p: Project) {
    if (box?.key === p.key) { setHome(false); setPane('desk'); return; }
    stop();
    const mine = request.current;
    setBusy(p.story.id); setPane('desk');
    await reopen(p, mine);
  }
  async function forget(p: Project) {
    if (!window.confirm(`Remove “${p.story.title}” and everything made from it from this browser? This cannot be undone.`)) return;
    if (box?.key === p.key) { box.close(); stop(); setStory(null); setBox(null); setVersion(null); setVoices({}); setHome(true); }
    try { await removeProject(p.key); } catch { setKeepError('This story could not be removed.'); }
    setSaved(await listProjects());
  }
  async function open(src: Source, id: string) {
    stop();
    const mine = request.current;
    setError(''); setFailedVideo(''); setPane('desk');
    const k = projectKey(src, id);
    if (box?.key === k) { setHome(false); return; }
    setBusy(id);
    const old = await findProject(k);
    if (mine !== request.current) return;
    if (old) return reopen(old, mine);
    try { const s = await api<Story>(`/api/story?source=${src}&id=${encodeURIComponent(id)}`); if (mine === request.current) show(s); }
    catch (e) {
      if (mine !== request.current) return;
      setError((e as Error).message); setBusy('');
      if (src !== 'youtube') return;
      const k = savedKey();
      setFailedVideo(id); setKey(k);
      if (k) gemini(id, k);
    }
  }
  /** YouTube refuses hosted servers, so this browser asks Gemini to transcribe the video. */
  async function gemini(id: string, k: string) {
    stop();
    const mine = request.current, c = abort.current = new AbortController();
    const card = list?.find(x => x.id === id);
    setBusy(id); setError(''); setProgress('Gemini is listening to the video. This can take a few minutes…');
    try {
      const text = await transcribe(id, k, c.signal, s => { if (mine === request.current) setProgress(s); });
      if (mine !== request.current) return;
      try { localStorage.setItem(GEMINI_KEY, k); } catch { /* storage blocked */ }
      show({ source: 'youtube', id, title: card?.title ?? 'YouTube video', author: card?.author ?? '', place: 'YouTube, transcribed by AI', url: `https://www.youtube.com/watch?v=${id}`, date: card?.date ?? 0, stat: card?.stat ?? '', words: words(text), text });
    } catch (e) {
      if (mine === request.current) { stop(); setError((e as Error).message); }
    }
  }

  // The chosen new version replaces the original in every tab; switching back keeps the work in both.
  const current = useNew && version ? version : story;
  const found = list?.filter(c => `${c.title} ${c.author}`.toLowerCase().includes(find.trim().toLowerCase())).sort(SORTS[sort]);
  const destination = (s: Story) => (s.source === 'reddit' ? s.place.replace('r/', '') : s.source === 'youtube' ? 'youtube' : 'nosleep');
  return (
    <div className={`shell show-${pane}`}>
      <aside className="finder">
        <div className="brand"><svg viewBox="0 0 28 28" aria-hidden="true"><rect width="28" height="28" rx="8" /><path d="M7 12v4M11 8v12M15 11v6M19 6v16M23 12v4" /></svg><h1>Story Studio</h1></div>
        <button className="besttimes" aria-current={home} onClick={() => { setHome(true); setPane('desk'); }}>Best times to post</button>
        {saved.length > 0 && <details className="saved" open>
          <summary>Saved stories ({saved.length})</summary>
          <p className="note">Kept in this browser for 2 days after you last use them, with their audio, pictures and videos.</p>
          <ul className="list">{saved.map(p => <li key={p.key}>
            <button aria-current={box?.key === p.key && !home} onClick={() => openSaved(p)}><strong>{p.story.title}</strong><span>{p.story.place} · kept for {timeLeft(p.at)}</span></button>
            <button className="text" aria-label={`Remove ${p.story.title}`} onClick={() => forget(p)}>Remove</button>
          </li>)}</ul>
        </details>}
        {keepError && <p className="error" role="alert">{keepError}</p>}
        <div className="tabs" role="tablist" aria-label="Story source">
          {TABS.map(([k, label]) => <button key={k} role="tab" aria-selected={source === k} onClick={() => setSource(k)}>{label}</button>)}
        </div>

        {source === 'reddit' && <div className="filters">
          <select aria-label="Subreddit" value={SUBREDDITS.includes(sub) ? sub : ''} onChange={e => e.target.value && setSub(e.target.value)}>
            {!SUBREDDITS.includes(sub) && <option value="">r/{sub}</option>}
            {SUBREDDITS.map(s => <option key={s} value={s}>r/{s}</option>)}
          </select>
          <select aria-label="Time range" value={days} onChange={e => setDays(+e.target.value)}>
            <option value={1}>Top of a day</option><option value={7}>Top of a week</option><option value={30}>Top of a month</option>
          </select>
          <form onSubmit={e => { e.preventDefault(); const s = custom.trim().replace(/^\/?r\//, ''); if (s) setSub(s); }}>
            <input aria-label="Another subreddit" placeholder="Another subreddit" value={custom} onChange={e => setCustom(e.target.value)} />
            <button>Show</button>
          </form>
        </div>}

        {source === 'own' ? <div className="own">
          <form onSubmit={e => { e.preventDefault(); const p = parseLink(link.trim()); if (p) open(...p); else { setFailedVideo(''); setError('Paste a full YouTube video or Reddit post link.'); } }}>
            <label htmlFor="link">YouTube or Reddit link</label>
            <div className="row"><input id="link" value={link} onChange={e => setLink(e.target.value)} placeholder="https://" /><button disabled={!!busy}>{busy ? 'Opening…' : 'Open'}</button></div>
          </form>
          <form onSubmit={e => { e.preventDefault(); const text = cleanPasted(own.text); if (text) show({ source: 'own', id: String(Date.now()), title: own.title.trim() || 'My story', author: '', place: 'Your own', url: '', date: 0, stat: '', words: words(text), text }); }}>
            <label htmlFor="t">Or write or paste a story</label>
            <input id="t" placeholder="Title" value={own.title} onChange={e => setOwn({ ...own, title: e.target.value })} />
            <textarea aria-label="Story text" rows={10} placeholder="Story text or transcript" value={own.text} onChange={e => setOwn({ ...own, text: e.target.value })} />
            <button disabled={!own.text.trim()}>Use this story</button>
          </form>
        </div> : <>
          {!list && !listError && <p className="note" role="status">Finding stories…</p>}
          {listError && <p className="error" role="alert">{listError} <button className="text" onClick={() => setAttempt(a => a + 1)}>Try again</button></p>}
          {list && <p className="note">Loaded {ago(listAt)}. <button className="text" onClick={() => setAttempt(a => a + 1)}>Refresh</button></p>}
          {!!list?.length && <div className="filters find">
            <input type="search" aria-label="Search these stories" placeholder="Search" value={find} onChange={e => setFind(e.target.value)} />
            <select aria-label="Sort" value={sort} onChange={e => setSort(e.target.value as Sort)}><option value="top">Most popular</option><option value="new">Newest</option>{source !== 'youtube' && <><option value="short">Shortest</option><option value="long">Longest</option></>}</select>
          </div>}
          {!!list?.length && !found?.length && <p className="note">No story here matches that search.</p>}
          {list?.length === 0 && <p className="note">No stories here for this period. Try a longer range or another source.</p>}
          <ul className="list">
            {found?.map(c => <li key={c.id}>
              <button aria-current={story?.id === c.id && !home} disabled={busy === c.id} onClick={() => open(c.source, c.id)}>
                <strong>{c.title}</strong>
                <span>{[source === 'reddit' ? '' : c.author || c.place, c.stat, c.words ? mins(c.words) : ''].filter(Boolean).join(' · ')}</span>
              </button>
            </li>)}
          </ul>
          {source === 'reddit' && !!list?.length && <p className="note">Posts are at least two days old, once their votes have settled. Busy subreddits are sampled.</p>}
        </>}
      </aside>

      <main className="desk" ref={desk}>
        <button className="text back" onClick={() => setPane('list')}>Back to stories</button>
        {error && <p className="error" role="alert">{error}</p>}
        {failedVideo && !busy && <form className="row actions" onSubmit={e => { e.preventDefault(); if (key) gemini(failedVideo, key); }}>
          <input type="password" aria-label="Gemini API key" placeholder="Gemini API key" autoComplete="off" value={key} onChange={e => setKey(e.target.value.trim())} />
          <button className="primary" disabled={!key}>Get the transcript with Gemini</button>
          <p className="note"><a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Get a free key from Google</a>. It stays in this browser and is sent only to Google. Public videos only, and AI can mishear words.</p>
        </form>}
        {failedVideo && !busy && <div className="row actions">
          <a href={`https://www.youtube.com/watch?v=${failedVideo}`} target="_blank" rel="noreferrer">Open the video</a>
          <button onClick={() => {
            const title = list?.find(c => c.id === failedVideo)?.title ?? '';
            setOwn({ title, text: '' }); setSource('own'); setPane('list');
          }}>Paste the transcript</button>
        </div>}
        {busy && <p className="note" role="status">{progress || 'Opening the story…'} {progress && <button className="text" onClick={stop}>Cancel</button>}</p>}
        {home && !busy && <section className="homepage">
          <header><h2>Best times to post</h2><p>See when stories take off and what is trending, then pick a story from the list to read, rewrite and record it.</p></header>
          <Timing start={source === 'youtube' ? 'youtube' : sub} />
        </section>}
        {story && current && box && <article key={box.key} hidden={home}>
          <header>
            <h2>{current.title}</h2>
            <p>{[current.author, current.place, `${words(current.text).toLocaleString('en')} words`, mins(words(current.text))].filter(Boolean).join(' · ')}{story.url && <> · <a href={story.url} target="_blank" rel="noreferrer">Original</a></>}</p>
            {version && <div className="row" role="group" aria-label="Version">
              <button aria-pressed={!useNew} onClick={() => setUseNew(false)}>Original</button><button aria-pressed={useNew} onClick={() => setUseNew(true)}>New version</button>
            </div>}
          </header>
          <div className="steps" role="tablist" aria-label="Steps">
            {STEPS.map(([k, l], i) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => go(k)}><b>{i + 1}</b>{l}</button>)}
          </div>
          <div hidden={tab !== 'remix'}><Remix story={story} box={box} onUse={t => {
            setVersion({ ...story, ...t, id: `${story.id}-${Date.now()}`, author: '', place: 'New version', stat: '', words: words(t.text) });
            setUseNew(true); go('audio');
          }} /></div>
          {[story, ...(version ? [version] : [])].map(v => <div key={v.id} hidden={v !== current}>
            <div hidden={tab !== 'read'}>
              <div className="card"><Summary story={v} box={box} /></div>
              <div className="row head script"><h3>Full script</h3><button onClick={() => navigator.clipboard.writeText(v.text)}>Copy script</button></div>
              <div className="prose">{v.text.split(/\n+/).map((p, i) => <p key={i}>{p}</p>)}</div>
            </div>
            <div hidden={tab !== 'audio'}><AudioTab story={v} box={box} onResult={n => setVoices(x => ({ ...x, [v.id]: n }))} /></div>
            <div hidden={tab !== 'video'}><Video story={v} box={box} narration={voices[v.id]} goAudio={() => go('audio')} /></div>
          </div>)}
          {tab === 'post' && <Timing start={destination(story)} story={current} />}
          {tab !== 'post' && <div className="row next"><button onClick={() => go(STEPS[STEPS.findIndex(x => x[0] === tab) + 1][0])}>Next: {STEPS[STEPS.findIndex(x => x[0] === tab) + 1][1]}</button></div>}
        </article>}
      </main>
    </div>
  );
}
