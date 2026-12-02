import test from 'node:test';
import assert from 'node:assert/strict';
import { transcribe } from '../lib/gemini.ts';

const real = globalThis.fetch;
const ev = (o: unknown) => `data: ${JSON.stringify(o)}\r\n\r\n`;
const part = (text: string, finishReason?: string, thought?: boolean) => ev({ candidates: [{ finishReason, content: { parts: [{ text, thought }] } }] });
async function run(body: string, status = 200) {
  const bytes = new TextEncoder().encode(body);
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(c) { for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7)); c.close(); },
  }), { status });
  try { return await transcribe('aaaaaaaaaaa', 'k', new AbortController().signal, () => {}); } finally { globalThis.fetch = real; }
}

test('joins a stream split at any byte and drops thoughts', async () =>
  assert.equal(await run(part('hmm', undefined, true) + part('“It was late,” ') + part('she said. I ran.', 'STOP')), '“It was late,” she said. I ran.'));
test('refuses an incomplete transcript', async () => {
  await assert.rejects(run(part('one two three four five six', 'MAX_TOKENS')), /too long/);
  await assert.rejects(run(part('one two three four five six', 'RECITATION')), /stopped before the end/);
  await assert.rejects(run(part('one two three four five six')), /cut off/);
});
async function sequence(replies: (() => Response)[], pauses: number[]) {
  const urls: string[] = [], said: string[] = [];
  globalThis.fetch = async u => { urls.push(String(u)); return replies[Math.min(urls.length, replies.length) - 1](); };
  try { return { text: await transcribe('aaaaaaaaaaa', 'k', new AbortController().signal, s => said.push(s), pauses), urls, said }; }
  finally { globalThis.fetch = real; }
}
const busy = () => new Response('{"error":{"code":503,"message":"high demand"}}', { status: 503 });
const good = () => new Response(part('It was late. I ran home.', 'STOP'));
test('moves to another model when one is busy, before or during the reply', async () => {
  const { urls } = await sequence([busy, () => new Response(part('It was') + ev({ error: { code: 503 } })), good], []);
  assert.equal(new Set(urls).size, 3);
});
test('waits and retries when every model is busy, then gives up', async () => {
  const { text, said } = await sequence([busy, busy, busy, good], [1]);
  assert.equal(text, 'It was late. I ran home.');
  assert.ok(said.some(s => s.startsWith('Gemini is busy')));
  await assert.rejects(sequence([busy], [1, 1]), /Every Gemini model is busy/);
});
test('cancel ends the wait', async () => {
  const c = new AbortController();
  globalThis.fetch = async () => busy();
  setTimeout(() => c.abort(), 30);
  try { await assert.rejects(transcribe('aaaaaaaaaaa', 'k', c.signal, () => {}, [60000]), { name: 'AbortError' }); } finally { globalThis.fetch = real; }
});
test('explains a bad key and a used-up limit', async () => {
  await assert.rejects(run('{"error":{"message":"API key not valid."}}', 400), /did not accept/);
  await assert.rejects(run('{}', 429), /limit/);
});
