export const RATE = 24000;

/** Decode any audio file the browser understands to 24 kHz mono. */
export async function decodeAudio(file: Blob): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, 1, RATE);
  const buf = await ctx.decodeAudioData(await file.arrayBuffer());
  const out = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += d[i] / buf.numberOfChannels;
  }
  return out;
}

export function toInt16(f: Float32Array) {
  const out = new Int16Array(f.length);
  for (let i = 0; i < f.length; i++) out[i] = Math.max(-1, Math.min(1, f[i])) * 32767;
  return out;
}

/** Join spoken lines with short pauses, then lay music underneath (looped, fading out). */
export function mix(clips: Int16Array[], gap: number, music?: Float32Array, volume = 0.12) {
  const pause = Math.round(gap * RATE), tail = music ? RATE * 2 : 0;
  const total = clips.reduce((a, c) => a + c.length + pause, 0) + tail;
  const out = new Int16Array(total);
  const times: { start: number; end: number }[] = [];
  let at = 0;
  for (const c of clips) {
    out.set(c, at);
    times.push({ start: at / RATE, end: (at + c.length) / RATE });
    at += c.length + pause;
  }
  if (music?.length) {
    const fade = RATE * 2;
    for (let i = 0; i < total; i++) {
      const g = Math.min(1, i / fade, (total - i) / fade) * volume;
      out[i] = Math.max(-32768, Math.min(32767, out[i] + music[i % music.length] * g * 32767));
    }
  }
  return { pcm: out, times };
}

export function wav(pcm: Int16Array, rate = RATE): Blob {
  const h = new DataView(new ArrayBuffer(44));
  const str = (o: number, s: string) => [...s].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); h.setUint32(4, 36 + pcm.byteLength, true); str(8, 'WAVEfmt ');
  h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
  h.setUint32(24, rate, true); h.setUint32(28, rate * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true);
  str(36, 'data'); h.setUint32(40, pcm.byteLength, true);
  return new Blob([h, pcm as BlobPart], { type: 'audio/wav' });
}

export function mp3(pcm: Int16Array, onProgress: (p: number) => void): Promise<Blob> {
  return new Promise((res, rej) => {
    const w = new Worker('/workers/mp3.js', { type: 'module' });
    const stop = (f: () => void) => { w.terminate(); f(); };
    w.onmessage = ({ data }) => data.blob ? stop(() => res(data.blob)) : data.error ? stop(() => rej(new Error(data.error))) : onProgress(data.progress);
    w.onerror = e => stop(() => rej(new Error(e.message || 'MP3 encoder failed to start.')));
    w.postMessage({ pcm, rate: RATE });
  });
}

export function save(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

type Job = { res: (pcm: Int16Array) => void; rej: (e: Error) => void };
/** One background voice engine. Jobs are answered in order. */
export class Engine {
  private w?: Worker;
  private jobs = new Map<number, Job>();
  private n = 0;
  constructor(private url: string, private onLoading: (loaded: number, total: number) => void) {}
  speak(msg: Record<string, unknown>): Promise<Int16Array> {
    if (!this.w) {
      this.w = new Worker(this.url, { type: 'module' });
      this.w.onmessage = ({ data }) => {
        if (data.type === 'loading') return this.onLoading(data.loaded, data.total);
        const j = this.jobs.get(data.id);
        this.jobs.delete(data.id);
        if (data.type === 'done') j?.res(toInt16(data.pcm)); else j?.rej(new Error(data.message));
      };
      this.w.onerror = e => { this.stop(e.message || 'The voice engine could not start.'); };
    }
    const id = ++this.n;
    return new Promise((res, rej) => { this.jobs.set(id, { res, rej }); this.w!.postMessage({ ...msg, id }); });
  }
  stop(reason = 'Stopped') {
    this.w?.terminate();
    this.w = undefined;
    for (const j of this.jobs.values()) j.rej(new Error(reason));
    this.jobs.clear();
  }
}
