'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Story } from '../lib/types.ts';
import { RATE } from '../lib/audio.ts';
import { captions, describe, LOOKS, makeScenes, peopleIn, plainPrompt, type Narration, type Scene } from '../lib/scenes.ts';
import { granted, makeClip, makeImage, status, waitReady, type Status } from '../lib/bridge.ts';
import type { Box } from '../lib/keep.ts';
import { canRender, renderVideo, type Media } from '../lib/render.ts';
import { Writer } from '../lib/writer.ts';

type Saved = { portrait: boolean; look: string; seconds: number; subtitles: boolean; cast: string; scenes: Record<string, { prompt: string; seed: number }> };
type Film = { blob: Blob; sig: string };
type Shot = Scene & { seed: number; picture?: Blob; media?: Media; url?: string };
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const about = (s: number) => (s < 90 ? 'about a minute' : s < 5400 ? `about ${Math.round(s / 60)} minutes` : `about ${(s / 3600).toFixed(1)} hours`);
const seed = () => Math.floor(Math.random() * 2 ** 32);

export default function Video({ story, box, narration, goAudio }: { story: Story; box: Box; narration?: Narration; goAudio: () => void }) {
  const id = story.id;
  const saved = () => box.get<Saved>(`scenes|${id}`);
  const [portrait, setPortrait] = useState(() => saved()?.portrait ?? true);
  const [look, setLook] = useState(() => LOOKS.find(l => l.id === saved()?.look) ?? LOOKS[0]);
  const [seconds, setSeconds] = useState(() => saved()?.seconds ?? 9);
  const [subtitles, setSubtitles] = useState(() => saved()?.subtitles ?? true);
  const [shots, setShots] = useState<Shot[]>([]);
  const [cast, setCast] = useState(() => saved()?.cast ?? '');
  const [pc, setPc] = useState<Status | null>(null);
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [result, setResult] = useState('');
  const [supported, setSupported] = useState(true);
  const [skippable, setSkippable] = useState(false);
  const skipper = useRef<(() => void) | null>(null);
  const stopper = useRef<(() => void) | null>(null);
  const spent = useRef<Record<'image' | 'clip', number[]>>({ image: [], clip: [] });
  const urls = useRef(new Set<string>());
  const live = useRef(true);

  const total = narration ? narration.pcm.length / RATE : 0;
  const plan = useMemo(() => (narration ? makeScenes(narration.lines, total, seconds) : []), [narration, total, seconds]);
  useEffect(() => { canRender().then(setSupported); }, []);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; stopper.current?.(); /* later, because React's development mode unmounts and returns at once */ setTimeout(() => { if (live.current) return; urls.current.forEach(u => URL.revokeObjectURL(u)); urls.current.clear(); }); };
  }, []);
  // The finished video belongs to these exact scenes.
  const sig = useMemo(() => JSON.stringify([total, plan.map(s => [s.start, s.text])]), [plan, total]);
  // A new recording or scene length makes new scenes; pictures whose words did not change are kept, also from earlier visits.
  useEffect(() => {
    setShots(old => plan.map(s => {
      const same = old.find(o => o.text === s.text);
      if (same) return { ...same, ...s, prompt: same.prompt };
      const words = saved()?.scenes[s.text], made = box.get<{ media: Media; picture?: Blob }>(`media|${id}|${s.text}`);
      return { ...s, prompt: words?.prompt ?? plainPrompt(s.text), seed: words?.seed ?? seed(), ...(made && { ...made, url: address(made.media.blob) }) };
    }));
    clear();
    const film = plan.length ? box.get<Film>(`film|${id}`) : undefined;
    if (film?.sig === sig) setResult(address(film.blob));
  }, [plan]);
  useEffect(() => {
    if (!shots.length) return;
    box.set(`scenes|${id}`, { portrait, look: look.id, seconds, subtitles, cast, scenes: { ...saved()?.scenes, ...Object.fromEntries(shots.map(s => [s.text, { prompt: s.prompt, seed: s.seed }])) } } satisfies Saved);
  }, [portrait, look, seconds, subtitles, cast, shots]);

  function drop() { clear(); box.drop(`film|${id}`); }
  function clear() { setResult(r => { if (r) { URL.revokeObjectURL(r); urls.current.delete(r); } return ''; }); }
  const address = (b: Blob) => { const u = URL.createObjectURL(b); urls.current.add(u); return u; };
  function patch(id: number, v: Partial<Shot>) { setShots(x => x.map(s => (s.id === id ? { ...s, ...v } : s))); drop(); }
  function put(at: number, media: Media, picture?: Blob) {
    const s = shots.find(x => x.id === at);
    if (s) box.set(`media|${id}|${s.text}`, { media, picture: picture ?? box.get<{ picture?: Blob }>(`media|${id}|${s.text}`)?.picture });
    setShots(x => x.map(s => { if (s.id !== at) return s; if (s.url) { URL.revokeObjectURL(s.url); urls.current.delete(s.url); } return { ...s, media, picture: picture ?? s.picture, url: address(media.blob) }; }));
    drop();
  }

  async function task(label: string, work: (signal: AbortSignal) => Promise<void>) {
    const c = new AbortController();
    stopper.current = () => c.abort();
    setBusy(label); setError(''); setNote(''); setProgress(null);
    try { await work(c.signal); } catch (e) { if (!c.signal.aborted && live.current) setError((e as Error).message); }
    if (live.current) { setBusy(''); setProgress(null); }
    stopper.current = null;
  }

  /** Runs the writer over every scene. */
  async function describeScenes(signal: AbortSignal) {
    const writer = new Writer((a, b) => setBusy(a < b ? `Downloading the writer (first time only), ${Math.round(a / 1e6)} of ${Math.round(b / 1e6)} MB` : 'Starting the writer…'));
    const stop = () => writer.stop();
    skipper.current = stop;
    signal.addEventListener('abort', stop);
    setBusy('Starting the writer…'); setProgress(null);
    try { return await describe(plan, story.text, writer.ask, n => { signal.throwIfAborted(); setBusy(`Describing scene ${n + 1} of ${plan.length}…`); setProgress(n / plan.length); }); }
    finally { signal.removeEventListener('abort', stop); writer.stop(); skipper.current = null; /* the picture maker needs the graphics memory */ }
  }
  const write = () => task('Starting the writer…', async signal => {
    const r = await describeScenes(signal);
    setCast(r.cast);
    setShots(x => x.map(s => ({ ...s, prompt: r.scenes.find(y => y.id === s.id)?.prompt ?? s.prompt })));
  });
  const full = (s: Shot, all = cast) => { const people = peopleIn(s.prompt, all); return `${look.prompt}. ${s.prompt} ${people && `People, if seen: ${people}`}`.slice(0, 1400); };
  const left = (kind: 'image' | 'clip', n: number) => { const t = spent.current[kind]; return t.length ? `, ${about(t.reduce((a, b) => a + b) / t.length * n)} left` : ''; };
  async function timed<T>(kind: 'image' | 'clip', f: () => Promise<T>) { const t = Date.now(), r = await f(); spent.current[kind].push((Date.now() - t) / 1000); return r; }
  async function image(s: Shot, signal: AbortSignal, people = cast) { const b = await timed('image', () => makeImage(full(s, people), look.photo, portrait, s.seed, signal)); signal.throwIfAborted(); put(s.id, { kind: 'image', blob: b }, b); return b; }
  /** Makes every missing picture and returns the media of all scenes. */
  async function fill(list: Shot[], signal: AbortSignal, people = cast) {
    const todo = list.filter(s => !s.media), made = new Map<number, Media>();
    for (const [i, s] of todo.entries()) {
      setBusy(`Making picture ${i + 1} of ${todo.length}${left('image', todo.length - i)}`); setProgress(i / todo.length);
      made.set(s.id, { kind: 'image', blob: await image(s, signal, people) });
    }
    return list.map(s => s.media ?? made.get(s.id));
  }
  const makeAll = () => task('Making pictures…', async signal => { await fill(shots, signal); });
  const redo = (s: Shot) => { const next = { ...s, seed: seed() }; patch(s.id, { seed: next.seed }); return task('Making a new picture…', async signal => { await image(next, signal); }); };
  const animate = (s: Shot) => task('Animating this scene. This takes a few minutes…', async signal => {
    const b = await timed('clip', () => makeClip(s.picture!, `${s.prompt} Gentle natural movement, slow camera.`, look.photo, portrait, s.seed, signal));
    if (!signal.aborted) put(s.id, { kind: 'clip', blob: b });
  });
  /** The one button: connects, describes, makes the missing pictures, then the video. `plain` skips the pictures. */
  const build = (plain = false) => task('Making the video…', async signal => {
    let list = shots, media = shots.map(s => s.media), people = cast;
    if (!plain && media.some(m => !m)) {
      setBusy('Connecting to the picture maker…');
      const now = await waitReady(signal, s => { if (live.current) { setPc(s); setBusy(s.message); } });
      signal.throwIfAborted();
      setPc(now);
      if (!now.ready) throw new Error(`No pictures yet, so the video was not made. ${now.message}`);
      // Descriptions the writer or the user already made are kept.
      const raw = (s: Shot) => !s.media && s.prompt === plainPrompt(s.text);
      if (list.some(raw)) {
        setSkippable(true);
        try {
          const r = await describeScenes(signal);
          people ||= r.cast;
          setCast(people);
          list = list.map(s => (raw(s) ? { ...s, prompt: r.scenes.find(y => y.id === s.id)?.prompt ?? s.prompt } : s));
          setShots(list);
        } catch (e) {
          if (signal.aborted) throw e;
          setNote('The writer did not finish, so the pictures use the story’s own words.');
        } finally { setSkippable(false); }
      }
      media = await fill(list, signal, people);
    }
    setBusy('Making the video…');
    const blob = await renderVideo({ scenes: list, media, captions: subtitles && narration ? captions(narration.lines, portrait ? 26 : 44) : [], pcm: narration!.pcm, portrait, signal, onProgress: p => { setProgress(p); setBusy(`Making the video, ${Math.round(p * 100)}%`); } });
    box.set(`film|${id}`, { blob, sig } satisfies Film);
    if (live.current) setResult(address(blob));
  });
  async function connect() { setPc({ ok: false, ready: false, message: 'Looking…' }); setPc(await status()); }
  // Connect without asking where the browser needs no question first.
  useEffect(() => { granted().then(async yes => { if (!yes) return; const s = await status(); if (live.current && s.ok) setPc(s); }); }, []);
  useEffect(() => {
    if (!pc?.ok || pc.ready) return;
    const t = setTimeout(async () => { const s = await status(); if (live.current) setPc(s); }, 4000);
    return () => clearTimeout(t);
  }, [pc]);

  if (!narration) return <div className="card start"><h3>First, the voice</h3><p>The pictures follow the narration, so make the audio before the video. The script can be a rewritten version.</p><div className="row"><button className="primary" onClick={goAudio}>Go to voices and audio</button></div></div>;
  if (!supported) return <p className="card">This browser cannot write videos. Use current Chrome or Edge on a computer.</p>;
  const pictures = shots.filter(s => s.media).length, name = story.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'story';
  return <div className="video">
    <section className="card options">
      <div className="row">
        <label>Shape <select value={portrait ? 'tall' : 'wide'} disabled={!!busy} onChange={e => { setPortrait(e.target.value === 'tall'); drop(); }}><option value="tall">Vertical, for Shorts and Reels</option><option value="wide">Wide, for YouTube</option></select></label>
        <label>Look <select value={look.id} disabled={!!busy} onChange={e => setLook(LOOKS.find(l => l.id === e.target.value)!)}>{LOOKS.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
        <label>New picture every <select value={seconds} disabled={!!busy} onChange={e => setSeconds(+e.target.value)}>{[5, 9, 14, 20].map(n => <option key={n} value={n}>{n} seconds</option>)}</select></label>
        <label className="check"><input type="checkbox" checked={subtitles} disabled={!!busy} onChange={e => { setSubtitles(e.target.checked); drop(); }} /> Captions</label>
      </div>
      <p className="note">{clock(total)} of narration, {shots.length} scenes.</p>
    </section>

    <section className="card maker-step build">
      <h3>Make the video</h3>
      <p className="note">{pictures < shots.length ? <>One button does it all: it describes the scenes, makes {shots.length - pictures} pictures (about 25 seconds each) and then the video. Pictures are made on your computer, so start <strong>Start Picture Maker.bat</strong> in your <em>video gen</em> folder first. The first time, the writer downloads about 1.6 GB. </> : 'All pictures are ready. '}Keep this tab open and in front while it works.</p>
      <div className="row">{busy ? <button className="primary" onClick={() => stopper.current?.()}>Stop</button> : <button className="primary" onClick={() => build()}>{result ? 'Make the video again' : 'Make the video'}</button>}
        {busy && skippable && <button className="text" onClick={() => skipper.current?.()}>Skip the writer and use the story’s own words</button>}
        {!busy && pictures < shots.length && <button className="text" onClick={() => build(true)}>{pictures ? 'Use plain backdrops for the missing pictures' : 'Make it without pictures'}</button>}
        {progress !== null && <progress max={1} value={progress} aria-label="Progress" />}</div>
      <p className="note" role="status">{busy}</p>
      {note && <p className="note">{note}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {result && <><video controls playsInline src={result} className={portrait ? 'tall' : ''} />
        <div className="row"><button className="primary" onClick={() => { const a = document.createElement('a'); a.href = result; a.download = `${name}.mp4`; a.click(); }}>Download MP4</button></div></>}
    </section>

    <section className="card maker-step">
      <h3>Optional: check the descriptions first</h3>
      <p className="note">The free writer turns each moment into a picture description, and keeps the people looking the same. Make the video does this by itself when it is needed.</p>
      <div className="row"><button disabled={!!busy} onClick={write}>{cast ? 'Describe them again' : 'Describe the scenes'}</button></div>
      {cast && <label>How the people look, where a description mentions them<textarea rows={3} value={cast} disabled={!!busy} maxLength={600} onChange={e => setCast(e.target.value)} /></label>}
    </section>

    <section className="card maker-step">
      <h3>Optional: check the pictures first</h3>
      {pc?.ok && pc.ready ? <>
        <p className="note"><span className="on">●</span> Connected to the picture maker on this computer. Pictures that are already made are kept.</p>
        <div className="row"><button className="primary" disabled={!!busy || pictures === shots.length} onClick={makeAll}>{pictures === shots.length ? 'All pictures are ready' : pictures ? 'Make the missing pictures' : 'Make all pictures'}</button><span className="note">{pictures} of {shots.length} ready</span></div>
      </> : <>
        <p>Start <strong>Start Picture Maker.bat</strong> in your <em>video gen</em> folder, then connect. Your browser may ask to reach devices on your network: choose Allow. Without it, add your own pictures or videos to the scenes below.</p>
        <div className="row"><button disabled={!!busy || pc?.message === 'Looking…'} onClick={connect}>Connect to my computer</button>{pc && <span className="note" role="status">{pc.message}</span>}</div>
      </>}
      <label className="file">Add several of your own, in scene order<input type="file" accept="image/*,video/*" multiple disabled={!!busy} onChange={e => {
        const files = [...e.target.files ?? []], free = shots.filter(s => !s.media);
        files.slice(0, free.length).forEach((f, i) => put(free[i].id, { kind: f.type.startsWith('video') ? 'clip' : 'image', blob: f }, f.type.startsWith('video') ? undefined : f));
        e.target.value = '';
      }} /></label>
    </section>

    <h3>Scenes</h3>
    <ol className="shots">{shots.map((s, i) => <li key={s.id} className="card">
      <div className={`thumb ${portrait ? 'tall' : ''}`}>{!s.url ? <span>No picture yet</span> : s.media!.kind === 'clip' ? <video src={s.url} muted loop playsInline onPointerEnter={e => e.currentTarget.play().catch(() => {})} onPointerLeave={e => e.currentTarget.pause()} /> : <img src={s.url} alt={`Scene ${i + 1}`} />}</div>
      <div className="shot">
        <p className="note"><strong>Scene {i + 1}</strong>, {clock(s.start)} to {clock(s.end)}{s.media?.kind === 'clip' && ', moving'}</p>
        <p className="says">{s.text}</p>
        <label>Picture<textarea rows={3} value={s.prompt} disabled={!!busy} maxLength={600} onChange={e => patch(s.id, { prompt: e.target.value })} /></label>
        <div className="row">
          {pc?.ready && <button disabled={!!busy || s.prompt.trim().length < 3} onClick={() => redo(s)}>{s.media ? 'New picture' : 'Make picture'}</button>}
          {pc?.ready && s.picture && s.media?.kind === 'image' && <button disabled={!!busy} onClick={() => animate(s)}>Animate</button>}
          {s.media?.kind === 'clip' && s.picture && <button className="text" disabled={!!busy} onClick={() => put(s.id, { kind: 'image', blob: s.picture! })}>Back to still</button>}
          <label className="file">Use my own<input type="file" accept="image/*,video/*" disabled={!!busy} onChange={e => { const f = e.target.files?.[0]; if (f) put(s.id, { kind: f.type.startsWith('video') ? 'clip' : 'image', blob: f }, f.type.startsWith('video') ? undefined : f); e.target.value = ''; }} /></label>
        </div>
      </div>
    </li>)}</ol>
  </div>;
}
