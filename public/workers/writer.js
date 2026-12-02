// Free story writer (LFM2.5 2.6B by Liquid AI) that runs in the visitor's browser. Answers one request at a time and streams the text.
import './store.js';
import { pipeline, TextStreamer } from '/vendor/transformers.js';

const MODEL = 'LiquidAI/LFM2.5-2.6B-ONNX';
let ready;
async function load() {
  const gpu = await navigator.gpu?.requestAdapter().catch(() => null);
  if (!gpu) throw new Error('The free writer needs a browser with WebGPU, such as current Chrome or Edge on a computer with a graphics card.');
  const sizes = new Map();
  return pipeline('text-generation', MODEL, {
    device: 'webgpu', dtype: gpu.features.has('shader-f16') ? 'q4f16' : 'q4',
    progress_callback: p => {
      if (p.status !== 'progress' || !p.total) return;
      sizes.set(p.file, [p.loaded, p.total]);
      const [a, b] = [...sizes.values()].reduce((s, x) => [s[0] + x[0], s[1] + x[1]], [0, 0]);
      postMessage({ type: 'loading', loaded: a, total: b });
    },
  });
}

let queue = Promise.resolve();
onmessage = ({ data }) => { queue = queue.then(() => answer(data)); };
async function answer({ id, system, user, max, temperature, think }) {
  try {
    ready ??= load();
    const run = await ready;
    let text = '', tokens = 0, last = 0;
    const t0 = performance.now();
    // A model that thinks may do so first, but only for planning; if it gets lost, ask again without.
    for (const thinking of think ? [true, false] : [false]) {
      let prompt = run.tokenizer.apply_chat_template([{ role: 'system', content: system }, { role: 'user', content: user }],
        { tokenize: false, add_generation_prompt: true, enable_thinking: thinking });
      const open = /<think>\s*$/.test(prompt);
      if (open && !thinking) prompt += '\n</think>\n';
      text = '';
      const streamer = new TextStreamer(run.tokenizer, {
        skip_prompt: true, skip_special_tokens: true,
        token_callback_function: () => { tokens++; },
        callback_function: t => { text += t; if (!thinking && performance.now() - last > 150) { last = performance.now(); postMessage({ type: 'text', id, text }); } },
      });
      await run(prompt, { max_new_tokens: max + (thinking && open ? 1500 : 0), do_sample: true, temperature, top_k: 40, repetition_penalty: 1.05, streamer, add_special_tokens: false });
      if (!thinking || !open) break;
      if (text.includes('</think>')) { text = text.split('</think>').at(-1); break; }
    }
    postMessage({ type: 'done', id, text, tokens, ms: performance.now() - t0 });
  } catch (e) {
    ready = undefined;
    postMessage({ type: 'error', id, message: String(e?.message ?? e) });
  }
}
