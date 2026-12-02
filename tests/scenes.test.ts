import test from 'node:test';
import assert from 'node:assert/strict';
import { captions, clipFrame, describe, makeScenes, move, peopleIn, plainPrompt, type TimedLine } from '../lib/scenes.ts';

const lines: TimedLine[] = Array.from({ length: 40 }, (_, i) => ({ speaker: 'Narrator', text: `Sentence number ${i} of this story goes on for a little while.`, start: i * 3.35, end: i * 3.35 + 3 }));
const total = 40 * 3.35;

test('scenes cover the whole audio, in order, with every line', () => {
  for (const seconds of [4, 9, 14]) {
    const s = makeScenes(lines, total, seconds);
    assert.equal(s[0].start, 0);
    assert.equal(s.at(-1)!.end, total);
    s.slice(1).forEach((x, i) => assert.equal(x.start, s[i].end));
    assert.equal(s.map(x => x.text).join(' '), lines.map(l => l.text).join(' '));
    const mean = total / s.length;
    assert.ok(mean > seconds * 0.6 && mean < seconds * 1.5, `${seconds}: ${mean}`);
  }
});
test('a long line is cut between sentences', () => {
  const text = Array.from({ length: 10 }, (_, i) => `Sentence number ${i} of the line runs on a little.`).join(' ');
  const s = makeScenes([{ speaker: 'Narrator', text, start: 0, end: 40 }], 41, 9);
  assert.ok(s.length >= 4 && s.every(x => x.end - x.start < 14), JSON.stringify(s));
  assert.equal(s.map(x => x.text).join(' '), text);
  assert.equal(s.at(-1)!.end, 41);
});
test('only people in the picture are described', () => {
  const cast = 'The narrator is a woman with dark hair. The grandfather is an elderly man in a sweater.';
  assert.equal(peopleIn('A woman runs up a hill.', cast), 'The narrator is a woman with dark hair.');
  assert.equal(peopleIn('A red kite over an empty valley.', cast), '');
  assert.equal(peopleIn('The grandfather and a woman in the attic.', cast), cast);
  assert.equal(peopleIn('A woman.', ''), '');
});
test('one line makes one scene', () => assert.equal(makeScenes(lines.slice(0, 1), 5, 9).length, 1));
test('captions are short, in order and inside their line', () => {
  const c = captions(lines);
  assert.equal(c.map(x => x.text).join(' '), lines.map(l => l.text).join(' '));
  assert.ok(c.every(x => x.text.length <= 34 && x.end > x.start));
  c.slice(1).forEach((x, i) => assert.ok(x.start >= c[i].end - 1e-6));
  assert.ok(Math.abs(c.at(-1)!.end - lines.at(-1)!.end) < 1e-6);
});
test('clips fill any scene without jumping', () => {
  for (const len of [2, 3, 8, 20]) {
    let last = clipFrame(0, len, 49, 16);
    for (let t = 0; t < len; t += 1 / 30) {
      const f = clipFrame(t, len, 49, 16);
      assert.ok(f >= 0 && f < 49 && Math.abs(f - last) <= 1);
      last = f;
    }
  }
});
test('camera moves never repeat next to each other', () => { for (let i = 0; i < 10; i++) assert.notDeepEqual(move(i), move(i + 1)); });
test('describes each scene and falls back to the story words', async () => {
  const s = makeScenes(lines, total, 9);
  let n = 0;
  const r = await describe(s, 'story', async (_, u) => (u.includes('THIS MOMENT') ? (n++ === 1 ? 'no' : 'Scene 1: A tired man in a **blue** coat stands by the gate at night. The rain fa') : 'A man of 40.'), () => {});
  assert.equal(r.scenes[0].prompt, 'A tired man in a blue coat stands by the gate at night.');
  assert.equal(r.scenes[1].prompt, plainPrompt(s[1].text));
  assert.equal(r.cast, 'A man of 40.');
});
