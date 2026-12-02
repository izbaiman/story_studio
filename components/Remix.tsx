'use client';
import { useEffect, useRef, useState } from 'react';
import type { Story } from '../lib/types.ts';
import type { Box } from '../lib/keep.ts';
import { words } from '../lib/text.ts';
import { copied, GENRES, remix, type Ask, type Mode, type Progress } from '../lib/remix.ts';
import { GEMINI_KEY, write } from '../lib/gemini.ts';
import { Writer } from '../lib/writer.ts';

type Take = { title: string; text: string };
const MODES: [Mode, string, string][] = [
  ['retell', 'Reword it', 'The same story told by a different writer, with new names.'],
  ['shift', 'Move it to a new world', 'The same plot with different people, place and danger, in all new words.'],
  ['new', 'Make it a new story', 'Keeps only the shape of the plot. New problem, new twist, new ending.'],
];

export default function Remix({ story, box, onUse }: { story: Story; box: Box; onUse: (t: Take) => void }) {
  const [mode, setMode] = useState<Mode>('shift');
  const [genre, setGenre] = useState('');
  const [length, setLength] = useState(1);
  const [idea, setIdea] = useState('');
  const [engine, setEngine] = useState<'free' | 'gemini'>('free');
  const [key, setKey] = useState('');
  const [progress, setProgress] = useState<Progress | null>(null);
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');
  const [takes, setTakes] = useState(() => box.get<Take[]>('takes') ?? []);
  const [at, setAt] = useState(() => Math.max(0, takes.length - 1));
  const job = useRef<{ stop: () => void } | null>(null);

  useEffect(() => {
    try { setKey(localStorage.getItem(GEMINI_KEY) ?? ''); } catch { /* storage blocked */ }
    return () => { job.current?.stop(); job.current = null; };
  }, []);

  useEffect(() => { if (takes.length) box.set('takes', takes); }, [takes]);

  async function make() {
    const c = new AbortController();
    const writer = new Writer((a, b) => setLoading(a < b ? `Downloading the writer (first time only), ${Math.round(a / 1e6)} of ${Math.round(b / 1e6)} MB` : 'Starting the writer…'));
    const mine = job.current = { stop: () => { c.abort(); writer.stop(); } };
    const alive = () => job.current === mine;
    const ask: Ask = engine === 'gemini'
      ? (system, user, o) => write(system, user, o.temperature, key, c.signal)
      : async (system, user, o) => { const t = await writer.ask(system, user, o); if (alive()) setLoading(''); return t; };
    setError(''); setLoading(''); setProgress({ step: 'Starting…', done: 0, total: 1 });
    try {
      const t = await remix(story.text, story.title, { mode, genre, idea, length }, ask, p => { if (alive()) { setProgress(p); if (p.text) setLoading(''); } });
      if (alive()) { setTakes(x => [...x, t]); setAt(takes.length); }
    } catch (e) { if (alive()) setError((e as Error).message); }
    // Give the graphics memory back, so the voices have room.
    writer.stop();
    if (alive()) { job.current = null; setProgress(null); setLoading(''); }
  }
  function cancel() { const j = job.current; job.current = null; j?.stop(); setProgress(null); setLoading(''); }

  const take = takes[at];
  const same = take ? Math.round(copied(take.text, story.text) * 100) : 0;
  const change = (v: Partial<Take>) => setTakes(takes.map((t, i) => (i === at ? { ...t, ...v } : t)));
  return <div className="remix">
    <fieldset className="card" disabled={!!progress}>
      <legend>How much should change?</legend>
      <div className="choices">{MODES.map(([k, l, d]) => <label key={k} className="choice"><input type="radio" name="mode" checked={mode === k} onChange={() => setMode(k)} /> <strong>{l}</strong><span>{d}</span></label>)}</div>
      <div className="row">
        <label>Genre <select value={genre} onChange={e => setGenre(e.target.value)}>{GENRES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        {mode !== 'retell' && <label>Length <select value={length} onChange={e => setLength(+e.target.value)}><option value={0.5}>Half as long</option><option value={1}>About the same</option><option value={1.5}>Longer</option></select></label>}
        <label>Writer <select value={engine} onChange={e => setEngine(e.target.value as 'free' | 'gemini')}><option value="free">Free, in this browser</option><option value="gemini">Gemini, with your key</option></select></label>
      </div>
      <label htmlFor="idea">Your idea (optional)</label>
      <input id="idea" maxLength={300} placeholder="For example: set it on a night train, and make the neighbour the villain" value={idea} onChange={e => setIdea(e.target.value)} />
      {engine === 'gemini' && <>
        <input type="password" aria-label="Gemini API key" placeholder="Gemini API key" autoComplete="off" value={key} onChange={e => { const k = e.target.value.trim(); setKey(k); try { localStorage.setItem(GEMINI_KEY, k); } catch { /* storage blocked */ } }} />
        <p className="note"><a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Get a free key from Google</a>. It stays in this browser and is sent only to Google, together with the story.</p>
      </>}
    </fieldset>
    <div className="row actions">
      {progress ? <button className="primary" onClick={cancel}>Cancel</button>
        : <button className="primary" disabled={engine === 'gemini' && !key} onClick={make}>{takes.length ? 'Write another take' : 'Write the new version'}</button>}
      {progress && <progress max={progress.total} value={progress.done} aria-label="Progress" />}
      {!progress && engine === 'free' && !takes.length && <span className="note">Downloads about 1.6 GB the first time.</span>}
    </div>
    {progress && <p className="note" role="status">{loading || progress.step}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {progress?.text && <div className="prose">{progress.title && <h3>{progress.title}</h3>}{progress.text.split(/\n+/).map((p, i) => <p key={i}>{p}</p>)}</div>}
    {!progress && take && <section className="take">
      {takes.length > 1 && <div className="row">{takes.map((_, i) => <button key={i} aria-pressed={i === at} onClick={() => setAt(i)}>Take {i + 1}</button>)}</div>}
      <input aria-label="Title of the new version" value={take.title} onChange={e => change({ title: e.target.value })} />
      <textarea aria-label="New version" rows={18} value={take.text} onChange={e => change({ text: e.target.value })} />
      <p className="note">{words(take.text).toLocaleString('en')} words. {same ? `${same}% of its phrases also appear in the original.` : 'Almost no phrases shared with the original.'} Read it through and fix anything odd before you record it.</p>
      <div className="row"><button className="primary" disabled={!take.text.trim()} onClick={() => onUse({ title: take.title.trim() || 'New version', text: take.text.trim() })}>Use this version</button>
        <button onClick={() => navigator.clipboard.writeText(take.text)}>Copy</button></div>
    </section>}
  </div>;
}
