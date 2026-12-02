import { RATE } from './audio.ts';
import { clipFrame, ease, move, type Caption, type Scene } from './scenes.ts';

export type Media = { kind: 'image' | 'clip'; blob: Blob };
export type Job = { scenes: Scene[]; media: (Media | undefined)[]; captions: Caption[]; pcm: Int16Array; portrait: boolean; onProgress: (p: number) => void; signal: AbortSignal };

const FPS = 30, FADE = 0.5;
type Frames = { draw: (c: OffscreenCanvasRenderingContext2D, w: number, h: number, t: number, length: number, i: number) => void; close: () => void };

function cover(c: OffscreenCanvasRenderingContext2D, img: CanvasImageSource & { width: number; height: number }, w: number, h: number, zoom = 1, x = 0, y = 0) {
  const s = Math.max(w / img.width, h / img.height) * zoom, iw = img.width * s, ih = img.height * s;
  c.drawImage(img, (w - iw) / 2 * (1 + x), (h - ih) / 2 * (1 + y), iw, ih);
}

/** Scenes without a picture get a quiet backdrop, so a video can always be made. */
function backdrop(i: number): Frames {
  const hue = (i * 47 + 190) % 360;
  return {
    close: () => {},
    draw: (c, w, h, t, length) => {
      const k = t / Math.max(0.1, length), g = c.createRadialGradient(w * (0.3 + 0.4 * k), h * 0.35, 0, w / 2, h / 2, Math.max(w, h) * 0.8);
      g.addColorStop(0, `hsl(${hue} 30% 30%)`); g.addColorStop(1, `hsl(${hue + 30} 35% 8%)`);
      c.fillStyle = g; c.fillRect(0, 0, w, h);
    },
  };
}

async function load(m: Media | undefined, i: number): Promise<Frames> {
  if (!m) return backdrop(i);
  if (m.kind === 'image') {
    const img = await createImageBitmap(m.blob);
    const [a, b] = move(i);
    return {
      close: () => img.close(),
      draw: (c, w, h, t, length) => { const k = ease(Math.min(1, Math.max(0, t / Math.max(0.1, length)))); cover(c, img, w, h, a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k); },
    };
  }
  const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await import('mediabunny');
  const input = new Input({ source: new BlobSource(m.blob), formats: ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error('One of the clips has no picture.');
  const frames: ImageBitmap[] = [];
  let seconds = 0;
  // Held in memory while its scene is drawn, so cap what a long uploaded video can take.
  for await (const f of new CanvasSink(track).canvases()) {
    frames.push(await createImageBitmap(f.canvas));
    seconds = f.timestamp + f.duration;
    if (frames.length >= 240) break;
  }
  if (!frames.length) throw new Error('One of the clips could not be read.');
  return {
    close: () => frames.forEach(f => f.close()),
    draw: (c, w, h, t, length) => cover(c, frames[Math.max(0, Math.min(frames.length - 1, clipFrame(Math.max(0, t), length, frames.length, frames.length / Math.max(0.1, seconds))))], w, h),
  };
}

function caption(c: OffscreenCanvasRenderingContext2D, text: string, w: number, h: number, portrait: boolean) {
  const size = Math.round(Math.min(w, h) * (portrait ? 0.058 : 0.05));
  c.font = `700 ${size}px "Segoe UI", system-ui, sans-serif`;
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
  const lines: string[] = [];
  for (const word of text.split(' ')) {
    const last = lines.at(-1);
    if (last !== undefined && c.measureText(`${last} ${word}`).width < w * 0.84) lines[lines.length - 1] = `${last} ${word}`; else lines.push(word);
  }
  const y = h * (portrait ? 0.76 : 0.87) - (lines.length - 1) * size * 0.62;
  lines.forEach((l, i) => {
    c.lineWidth = size * 0.2; c.strokeStyle = 'rgb(0 0 0 / .8)'; c.strokeText(l, w / 2, y + i * size * 1.24);
    c.fillStyle = '#fff'; c.fillText(l, w / 2, y + i * size * 1.24);
  });
}

export async function canRender(): Promise<boolean> {
  if (typeof VideoEncoder === 'undefined') return false;
  const { canEncodeVideo } = await import('mediabunny');
  return canEncodeVideo('avc', { width: 1080, height: 1920 });
}

/** Draw every frame and write an MP4, all in this browser. */
export async function renderVideo(job: Job): Promise<Blob> {
  const { AudioBufferSource, canEncodeAudio, CanvasSource, Mp4OutputFormat, Output, StreamTarget } = await import('mediabunny');
  const [w, h] = job.portrait ? [1080, 1920] : [1920, 1080];
  const canvas = new OffscreenCanvas(w, h), c = canvas.getContext('2d', { alpha: false })!;
  c.imageSmoothingQuality = 'high';
  // Written to private file storage as it goes, so a long story does not have to fit in memory.
  const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('videos', { create: true });
  const old: string[] = [];
  for await (const n of folder.keys()) old.push(n);
  for (const n of old) await folder.removeEntry(n).catch(() => {});
  const file = await folder.getFileHandle(`${Date.now()}.mp4`, { create: true });
  const out = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target: new StreamTarget(await file.createWritable(), { chunked: true }) });
  const video = new CanvasSource(canvas, { codec: 'avc', bitrate: 4e6, keyFrameInterval: 2 });
  out.addVideoTrack(video, { frameRate: FPS });
  // AAC plays everywhere; Opus is the fallback where the browser cannot write AAC.
  const audio = new AudioBufferSource({ codec: await canEncodeAudio('aac') ? 'aac' : 'opus', bitrate: 160e3 });
  out.addAudioTrack(audio);
  let frames: Frames | undefined, before: Frames | undefined;
  try {
    await out.start();
    const total = job.pcm.length / RATE, count = Math.ceil(total * FPS);
    // 48 kHz stereo: the rate every player and upload site expects.
    const addSound = async (from: number, to: number) => {
      const n = to - from;
      if (n <= 0) return;
      const buf = new AudioBuffer({ length: n * 2, numberOfChannels: 2, sampleRate: RATE * 2 }), a = buf.getChannelData(0);
      for (let i = 0; i < n; i++) { const v = job.pcm[from + i] / 32768, next = (job.pcm[Math.min(job.pcm.length - 1, from + i + 1)]) / 32768; a[2 * i] = v; a[2 * i + 1] = (v + next) / 2; }
      buf.copyToChannel(a, 1);
      await audio.add(buf);
    };
    let sound = 0, at = -1, cap = 0;
    for (let f = 0; f < count; f++) {
      if (job.signal.aborted) throw new DOMException('Stopped', 'AbortError');
      const t = f / FPS;
      while (at + 1 < job.scenes.length && (at < 0 || t >= job.scenes[at + 1].start)) {
        before?.close(); before = frames; at++;
        frames = await load(job.media[at], at);
      }
      const s = job.scenes[at], into = t - s.start, prev = job.scenes[at - 1];
      c.globalAlpha = 1; c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
      const fade = Math.min(FADE, (s.end - s.start) / 3);
      if (before && prev && into < fade) { before.draw(c, w, h, t - prev.start, prev.end - prev.start + fade, at - 1); c.globalAlpha = into / fade; }
      else if (before) { before.close(); before = undefined; }
      frames!.draw(c, w, h, into, s.end - s.start + fade, at);
      c.globalAlpha = 1;
      while (cap < job.captions.length && t >= job.captions[cap].end) cap++;
      const line = job.captions[cap];
      if (line && t >= line.start) caption(c, line.text, w, h, job.portrait);
      const edge = Math.min(1, t / 0.4, (total - t) / 0.8);
      if (edge < 1) { c.fillStyle = `rgb(0 0 0 / ${1 - Math.max(0, edge)})`; c.fillRect(0, 0, w, h); }
      await video.add(t, 1 / FPS);
      if (f % FPS === 0) {
        const to = Math.min(job.pcm.length, sound + RATE);
        await addSound(sound, to); sound = to;
        job.onProgress(f / count);
        // Let the page breathe so Stop and the progress bar work.
        await new Promise(r => setTimeout(r));
      }
    }
    await addSound(sound, job.pcm.length);
    await out.finalize();
    return (await file.getFile()).slice(0, undefined, 'video/mp4');
  } catch (e) {
    if (out.state !== 'finalized') await out.cancel().catch(() => {});
    throw e;
  } finally { frames?.close(); before?.close(); }
}
