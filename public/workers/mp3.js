import { Mp3Encoder } from '/vendor/lamejs.js';

onmessage = ({ data: { pcm, rate } }) => {
  try {
    const enc = new Mp3Encoder(1, rate, 96);
    const out = [];
    for (let i = 0; i < pcm.length; i += 1152) {
      const b = enc.encodeBuffer(pcm.subarray(i, i + 1152));
      if (b.length) out.push(new Uint8Array(b));
      if (i % (1152 * 400) === 0) postMessage({ progress: i / pcm.length });
    }
    out.push(new Uint8Array(enc.flush()));
    postMessage({ blob: new Blob(out, { type: 'audio/mpeg' }) });
  } catch (e) {
    postMessage({ error: String(e?.message ?? e) });
  }
};
