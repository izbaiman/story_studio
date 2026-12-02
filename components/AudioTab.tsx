'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Line, Story } from '../lib/types.ts';
import { toLines, toSrt } from '../lib/text.ts';
import { decodeAudio, Engine, mix, mp3, RATE, save, toInt16, wav } from '../lib/audio.ts';
import type { Box } from '../lib/keep.ts';
import type { Narration } from '../lib/scenes.ts';
import { pickVoice, VOICES } from '../lib/voices.ts';

type Cast = Record<string, { voice: string; speed: number }>;
type OwnVoice = { id: string; name: string; pcm: Float32Array };
type Voice = { pcm: Int16Array; srt: string; lines: Narration['lines'] };
type Script = { lines: Line[]; cast: Cast; gap: number; volume: number };
type Clip = { key: string; pcm: Int16Array };
const HUES = [165, 22, 265, 340, 205, 60, 300, 100];

function castFor(lines: Line[], old: Cast = {}): Cast {
  const cast: Cast = {};
  for (const s of new Set(lines.map(l => l.speaker))) {
    cast[s] = old[s] ?? { voice: pickVoice(s, [...Object.values(old), ...Object.values(cast)].map(c => c.voice)), speed: 1 };
  }
  return cast;
}

export default function AudioTab({ story, box, onResult }: { story: Story; box: Box; onResult?: (n: Narration | undefined) => void }) {
  const id = story.id;
  const [lines, setLines] = useState(() => box.get<Script>(`script|${id}`)?.lines ?? toLines(story.text));
  const [cast, setCast] = useState(() => castFor(lines, box.get<Script>(`script|${id}`)?.cast));
  const [own, setOwn] = useState<OwnVoice[]>([]);
  const [consent, setConsent] = useState(false);
  const [voiceName, setVoiceName] = useState('');
  const [recording, setRecording] = useState(false);
  const [music, setMusic] = useState<{ name: string; pcm: Float32Array } | null>(null);
  const [volume, setVolume] = useState(() => box.get<Script>(`script|${id}`)?.volume ?? 0.12);
  const [gap, setGap] = useState(() => box.get<Script>(`script|${id}`)?.gap ?? 0.35);
  const [status, setStatus] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [result, showResult] = useState<Voice & { url: string } | null>(null);
  const [, redraw] = useState(0);

  const clips = useRef<Map<string, Clip>>(null!);
  clips.current ??= new Map(lines.flatMap(l => { const c = box.get<Clip>(`line|${id}|${l.id}`); return c ? [[l.id, c] as const] : []; }));
  const sent = useRef(new Set<string>());
  const stopFlag = useRef(false);
  const player = useRef<HTMLAudioElement | null>(null);
  const engines = useRef<{ kokoro: Engine; clone: Engine } | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);

  // Finished recordings are kept in this browser. The voice samples behind own voices are not.
  function setClip(line: string, c: Clip) { clips.current.set(line, c); box.set(`line|${id}|${line}`, c); }
  function setResult(v: Voice | null) {
    showResult(v && { ...v, url: URL.createObjectURL(wav(v.pcm)) });
    if (v) box.set(`voice|${id}`, v); else { box.drop(`voice|${id}`); box.drop(`film|${id}`); }
  }
  useEffect(() => { const v = box.get<Voice>(`voice|${id}`); if (v) showResult({ ...v, url: URL.createObjectURL(wav(v.pcm)) }); }, []);
  useEffect(() => { box.set(`script|${id}`, { lines, cast, gap, volume } satisfies Script); }, [lines, cast, gap, volume]);

  function engine() {
    const progress = (what: string) => (a: number, b: number) => setStatus(`Downloading ${what} (first time only), ${Math.round(a / 1e6)} of ${Math.round(b / 1e6)} MB`);
    return engines.current ??= { kokoro: new Engine('/workers/kokoro.js', progress('voices')), clone: new Engine('/workers/clone.js', progress('the own-voice model')) };
  }
  useEffect(() => () => {
    stopFlag.current = true;
    engines.current?.kokoro.stop(); engines.current?.clone.stop();
    engines.current = null; sent.current.clear();
    if (recorder.current?.state === 'recording') recorder.current.stop();
    player.current?.pause();
  }, []);
  const tell = useRef(onResult);
  tell.current = onResult;
  useEffect(() => { tell.current?.(result ? { pcm: result.pcm, lines: result.lines } : undefined); }, [result]);
  useEffect(() => () => { if (result) URL.revokeObjectURL(result.url); }, [result]);

  const speakers = useMemo(() => [...new Set(lines.map(l => l.speaker))], [lines]);
  const hue = (s: string) => HUES[Math.max(0, speakers.indexOf(s)) % HUES.length];
  const keyOf = (l: Line) => { const c = cast[l.speaker]; return `${c.voice}|${c.speed}|${l.text}`; };
  const fresh = (l: Line) => { const c = clips.current.get(l.id); return !!c && (c.key === 'own' || c.key === keyOf(l)); };
  const ready = lines.filter(fresh).length;

  function edit(next: Line[]) { setLines(next); setCast(c => castFor(next, c)); setResult(null); }
  function setVoice(s: string, v: Partial<Cast[string]>) { setCast(c => ({ ...c, [s]: { ...c[s], ...v } })); setResult(null); }

  async function speak(text: string, speaker: string): Promise<Int16Array> {
    const c = cast[speaker], e = engine();
    if (!c.voice.startsWith('own:')) return e.kokoro.speak({ text, voice: c.voice, speed: c.speed });
    const v = own.find(o => o.id === c.voice);
    if (!v) throw new Error('Add the voice sample again.');
    const first = !sent.current.has(v.id);
    sent.current.add(v.id);
    try { return await e.clone.speak({ text, voice: v.id, sample: first ? v.pcm : undefined }); }
    catch (x) { sent.current.delete(v.id); throw x; }
  }
  function play(pcm: Int16Array) {
    player.current?.pause();
    const a = player.current = new Audio(URL.createObjectURL(wav(pcm)));
    a.onended = () => URL.revokeObjectURL(a.src);
    a.play().catch(() => setError('The browser blocked playback. Press play again.'));
  }
  async function task(f: () => Promise<void>) {
    setWorking(true); setError(''); stopFlag.current = false;
    try { await f(); } catch (e) { if (!stopFlag.current) setError((e as Error).message); }
    setWorking(false); setStatus('');
  }
  const makeLine = async (l: Line) => {
    if (!fresh(l)) setClip(l.id, { key: keyOf(l), pcm: await speak(l.text, l.speaker) });
    redraw(n => n + 1);
    return clips.current.get(l.id)!.pcm;
  };
  const playLine = (l: Line) => task(async () => { setStatus('Making this line…'); play(await makeLine(l)); });
  const sampleVoice = (s: string) => task(async () => {
    setStatus('Making a sample…');
    play(await speak((lines.find(l => l.speaker === s && l.text.length > 30) ?? lines.find(l => l.speaker === s))!.text, s));
  });

  const makeAll = () => task(async () => {
    const t0 = Date.now();
    let made = 0;
    const todo = lines.filter(l => !fresh(l)).length;
    for (const l of lines) {
      if (stopFlag.current) return;
      if (fresh(l)) continue;
      const left = made ? ` About ${Math.max(1, Math.round((Date.now() - t0) / made * (todo - made) / 60000))} min left.` : '';
      setStatus(`Recording line ${made + 1} of ${todo}.${left}`);
      await makeLine(l);
      made++;
    }
    const usable = lines.filter(fresh);
    const m = mix(usable.map(l => clips.current.get(l.id)!.pcm), gap, music?.pcm, volume);
    setResult({ pcm: m.pcm, lines: usable.map((l, i) => ({ speaker: l.speaker, text: l.text, ...m.times[i] })), srt: toSrt(usable.map((l, i) => ({ text: `${l.speaker}: ${l.text}`, ...m.times[i] }))) });
  });
  function stop() { stopFlag.current = true; engines.current?.kokoro.stop(); engines.current?.clone.stop(); sent.current.clear(); }

  const name = story.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'story';
  const saveMp3 = () => task(async () => save(await mp3(result!.pcm, p => setStatus(`Saving MP3, ${Math.round(p * 100)}%`)), `${name}.mp3`));

  async function addVoice(file: Blob) {
    setError('');
    try {
      const pcm = await decodeAudio(file);
      if (pcm.length < RATE * 6) throw new Error('The sample is too short. Use at least 6 seconds of clear speech.');
      const id = `own:${Date.now()}`;
      setOwn(o => [...o, { id, name: voiceName.trim() || `Own voice ${o.length + 1}`, pcm: pcm.slice(0, RATE * 15) }]);
      setVoiceName('');
    } catch (e) { setError((e as Error).name === 'EncodingError' ? 'This file could not be read as audio. Try MP3, WAV or M4A.' : (e as Error).message); }
  }
  async function record() {
    if (recording) { recorder.current?.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = recorder.current = new MediaRecorder(stream), parts: Blob[] = [];
      r.ondataavailable = e => parts.push(e.data);
      r.onstop = () => { stream.getTracks().forEach(t => t.stop()); setRecording(false); addVoice(new Blob(parts, { type: r.mimeType })); };
      r.start(); setRecording(true);
    } catch { setError('The microphone is not available. Allow it in the browser, or upload a file.'); }
  }
  async function load(file: File | undefined, use: (pcm: Float32Array) => void) {
    if (!file) return;
    setError('');
    try { use(await decodeAudio(file)); } catch { setError('This file could not be read as audio. Try MP3, WAV or M4A.'); }
  }

  if (!lines.length) return <p className="note">This story has no text to read aloud.</p>;
  return <div className="audio">
    <section>
      <h3>Cast</h3>
      <div className="cast">
        {speakers.map(s => <div key={s} className="member" style={{ ['--h' as string]: hue(s) }}>
          <span className="who">{s}</span>
          <select aria-label={`Voice for ${s}`} value={cast[s].voice} disabled={working} onChange={e => setVoice(s, { voice: e.target.value })}>
            {cast[s].voice.startsWith('own:') && !own.some(o => o.id === cast[s].voice) && <option value={cast[s].voice}>Own voice (add the sample again)</option>}
            {own.length > 0 && <optgroup label="Own voices">{own.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</optgroup>}
            <optgroup label="Ready-made">{VOICES.map(v => <option key={v[0]} value={v[0]}>{v[1]}</option>)}</optgroup>
          </select>
          <label className="speed">Speed <input type="range" min={0.7} max={1.3} step={0.05} value={cast[s].speed} disabled={working || cast[s].voice.startsWith('own:')} onChange={e => setVoice(s, { speed: +e.target.value })} /></label>
          <button disabled={working} onClick={() => sampleVoice(s)}>Hear it</button>
        </div>)}
      </div>
    </section>

    <section className="pair">
      <details>
        <summary>Add your own voice</summary>
        <p>Give 6 to 15 seconds of one person speaking clearly. The sample stays in this browser and is forgotten when you open another story. English only; needs Chrome or Edge on a computer with a graphics card, and a download of about 720 MB the first time.</p>
        <label className="check"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /> This is my voice, or I have the speaker’s permission.</label>
        <input aria-label="Voice name" placeholder="Voice name" value={voiceName} onChange={e => setVoiceName(e.target.value)} />
        <div className="row">
          <input type="file" accept="audio/*" aria-label="Voice sample file" disabled={!consent || recording} onChange={e => { const f = e.target.files?.[0]; if (f) addVoice(f); e.target.value = ''; }} />
          <button disabled={!consent} onClick={record}>{recording ? 'Stop recording' : 'Record'}</button>
        </div>
        {own.length > 0 && <p className="note">Added: {own.map(o => o.name).join(', ')}. Choose it in the cast list above.</p>}
      </details>
      <details>
        <summary>Background music and pauses</summary>
        <input type="file" accept="audio/*" aria-label="Background music file" onChange={e => load(e.target.files?.[0], pcm => { setMusic({ name: e.target.files?.[0]?.name ?? 'music', pcm }); setResult(null); })} />
        {music && <div className="row"><label className="speed">Music volume <input type="range" min={0.02} max={0.5} step={0.02} value={volume} onChange={e => { setVolume(+e.target.value); setResult(null); }} /></label><button className="text" onClick={() => { setMusic(null); setResult(null); }}>Remove music</button></div>}
        <label className="speed">Pause between lines <input type="range" min={0} max={1.5} step={0.05} value={gap} onChange={e => { setGap(+e.target.value); setResult(null); }} /> {gap.toFixed(2)} s</label>
      </details>
    </section>

    <section className="maker">
      <div className="row">
        {working ? <button className="primary" onClick={stop}>Stop</button> : <button className="primary" onClick={makeAll}>{ready === lines.length ? 'Build audio' : ready ? 'Continue making audio' : 'Make audio'}</button>}
        <progress max={lines.length} value={ready} aria-label="Lines ready" /><span className="note">{ready} of {lines.length} lines ready</span>
      </div>
      <p className="note" role="status">{status}</p>
      {error && <p className="error" role="alert">{error}</p>}
      {result && <>
        <audio controls src={result.url} />
        <div className="row actions">
          <button disabled={working} onClick={saveMp3}>Download MP3</button>
          <button onClick={() => save(wav(result.pcm), `${name}.wav`)}>Download WAV</button>
          <button onClick={() => save(new Blob([result.srt], { type: 'text/plain' }), `${name}.srt`)}>Download subtitles</button>
        </div>
      </>}
    </section>

    <section>
      <div className="row head"><h3>Script by speaker</h3>
        <button onClick={() => save(new Blob([lines.map(l => `${l.speaker.toUpperCase()}: ${l.text}`).join('\n\n')], { type: 'text/plain' }), `${name}-script.txt`)}>Download script</button></div>
      <p className="note">Speakers are guessed from the text. Change any that are wrong, or replace a line with your own recording.</p>
      <ol className="lines">
        {lines.map((l, i) => <li key={l.id} style={{ ['--h' as string]: hue(l.speaker) }} className={fresh(l) ? 'ready' : ''}>
          <select aria-label={`Speaker of line ${i + 1}`} value={l.speaker} disabled={working} onChange={e => {
            const v = e.target.value === '+' ? window.prompt('Name of the new speaker')?.trim().slice(0, 30) : e.target.value;
            if (v) edit(lines.map(x => (x.id === l.id ? { ...x, speaker: v } : x)));
          }}>
            {speakers.map(s => <option key={s}>{s}</option>)}<option value="+">New speaker…</option>
          </select>
          <textarea aria-label={`Text of line ${i + 1}`} value={l.text} disabled={working} maxLength={400} rows={Math.max(1, Math.ceil(l.text.length / 75))}
            onChange={e => { if (clips.current.get(l.id)?.key === 'own') { clips.current.delete(l.id); box.drop(`line|${id}|${l.id}`); } edit(lines.map(x => (x.id === l.id ? { ...x, text: e.target.value } : x))); }} />
          <div className="tools">
            <button disabled={working || !l.text.trim()} onClick={() => playLine(l)} aria-label={`Play line ${i + 1}`}>Play</button>
            <label className="file">Use my audio<input type="file" accept="audio/*" disabled={working} onChange={e => { load(e.target.files?.[0], pcm => { setClip(l.id, { key: 'own', pcm: toInt16(pcm) }); setResult(null); redraw(n => n + 1); }); e.target.value = ''; }} /></label>
            <button disabled={working} className="text" onClick={() => { if (lines.length > 1) edit(lines.filter(x => x.id !== l.id)); }} aria-label={`Remove line ${i + 1}`}>Remove</button>
          </div>
        </li>)}
      </ol>
    </section>
  </div>;
}
