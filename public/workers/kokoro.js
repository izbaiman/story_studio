// Ready-made voices (Kokoro 82M, Apache-2.0). Runs entirely in the visitor's browser.
import './store.js';
import { KokoroTTS } from '/vendor/kokoro.js';

let ready;
async function load() {
  const gpu = !!(await navigator.gpu?.requestAdapter().catch(() => null));
  const open = device => {
    const sizes = new Map();
    return KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
      device, dtype: device === 'webgpu' ? 'fp32' : 'q8',
      progress_callback: p => {
        if (p.status !== 'progress' || !p.total) return;
        sizes.set(p.file, [p.loaded, p.total]);
        const [a, b] = [...sizes.values()].reduce((s, x) => [s[0] + x[0], s[1] + x[1]], [0, 0]);
        postMessage({ type: 'loading', loaded: a, total: b });
      },
    });
  };
  if (!gpu) return open('wasm');
  return open('webgpu').catch(() => open('wasm'));
}

let chain = Promise.resolve();
onmessage = ({ data }) => {
  chain = chain.then(async () => {
    try {
      ready ??= load();
      const tts = await ready;
      const out = await tts.generate(data.text, { voice: data.voice, speed: data.speed });
      postMessage({ type: 'done', id: data.id, pcm: out.audio, rate: out.sampling_rate }, [out.audio.buffer]);
    } catch (e) {
      ready = ready && (await ready.then(() => ready, () => undefined));
      postMessage({ type: 'error', id: data.id, message: String(e?.message ?? e) });
    }
  });
};
