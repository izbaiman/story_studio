// Copies the browser builds of the voice, AI and MP3 libraries next to the app so workers can import them.
import { copyFileSync, mkdirSync } from 'node:fs';
mkdirSync('public/vendor', { recursive: true });
for (const [from, to] of [
  ['kokoro-js/dist/kokoro.web.js', 'kokoro.js'],
  ['@huggingface/transformers/dist/transformers.min.js', 'transformers.js'],
  ['@breezystack/lamejs/dist/lamejs.js', 'lamejs.js'],
]) copyFileSync(`node_modules/${from}`, `public/vendor/${to}`);
