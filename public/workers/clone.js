// The user's own voice (Chatterbox Turbo, MIT). The sample never leaves the browser.
import './store.js';
import { AutoProcessor, ChatterboxModel, Tensor } from '/vendor/transformers.js';

const MODEL = 'ResembleAI/chatterbox-turbo-ONNX';
let ready;
const samples = new Map();

async function load() {
  const gpu = await navigator.gpu?.requestAdapter().catch(() => null);
  if (!gpu) throw new Error('Own voices need a browser with WebGPU, such as current Chrome or Edge on a computer.');
  const sizes = new Map();
  const progress_callback = p => {
    if (p.status !== 'progress' || !p.total) return;
    sizes.set(p.file, [p.loaded, p.total]);
    const [a, b] = [...sizes.values()].reduce((s, x) => [s[0] + x[0], s[1] + x[1]], [0, 0]);
    postMessage({ type: 'loading', loaded: a, total: b });
  };
  const processor = await AutoProcessor.from_pretrained(MODEL, { progress_callback });
  const model = await ChatterboxModel.from_pretrained(MODEL, {
    device: 'webgpu', progress_callback,
    dtype: { embed_tokens: 'q4', speech_encoder: 'q4', language_model: 'q4', conditional_decoder: 'q4' },
  });
  return { processor, model };
}

let chain = Promise.resolve();
onmessage = ({ data }) => {
  chain = chain.then(async () => {
    try {
      ready ??= load();
      const { processor, model } = await ready;
      if (data.sample) {
        const pcm = data.sample;
        samples.set(data.voice, await model.encode_speech(new Tensor('float32', pcm, [1, pcm.length])));
      }
      const speaker = samples.get(data.voice);
      if (!speaker) throw new Error('Voice sample is missing.');
      const inputs = await processor(data.text);
      const wave = await model.generate({ ...inputs, ...speaker, exaggeration: 0.5, max_new_tokens: 900, repetition_penalty: 1.2 });
      const pcm = new Float32Array(wave.data);
      postMessage({ type: 'done', id: data.id, pcm, rate: 24000 }, [pcm.buffer]);
    } catch (e) {
      ready = ready && (await ready.then(() => ready, () => undefined));
      postMessage({ type: 'error', id: data.id, message: String(e?.message ?? e) });
    }
  });
};
