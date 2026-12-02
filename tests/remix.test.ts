import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanProse, copied, firstPerson, loops, parsePlan, people, passages, remix, withoutRepeats, type Ask } from '../lib/remix.ts';

const PLAN = 'TITLE: "The Late Ferry"\nPEOPLE: Nadia, 34, wants to leave and hides a debt.\nOwen, 50, wants her to stay.\nPROBLEM: Nobody can leave.\nTRUTH: The ferry never docks.\nSCENES:\n1. Nadia boards the ferry and loses her ticket.\n2. Owen finds the ticket and lies about it.\n3. The ferry passes the dock and keeps going.';
const prose = (seed: number, n = 260) => Array.from({ length: n / 8 }, (_, i) => `Word${seed}x${i} ran past gate${i}${seed} toward lamp${i * 7} again${i}.`).join(' ');

test('reads a plan, with or without markdown', () => {
  for (const raw of [PLAN, PLAN.replace('TITLE:', '**TITLE:**').replace('SCENES:', '## SCENES:')]) {
    const p = parsePlan(raw);
    assert.equal(p.title, 'The Late Ferry');
    assert.match(p.people, /Owen, 50/);
    assert.doesNotMatch(p.people, /PROBLEM/);
    assert.equal(p.hook, 'The ferry never docks.');
    assert.equal(p.scenes.length, 3);
  }
});
test('removes headings, thinking, markdown and cut-off endings', () =>
  assert.equal(cleanProse('<think>hm</think>\n**Scene 1: The Dock**\n\nHe *ran* — fast. “Stop,” she said.\n\nThe door was about to'), 'He ran, fast. “Stop,” she said.'));
test('handles dashes around spoken words', () => {
  assert.equal(cleanProse('He screamed—"Help!" I ran.'), 'He screamed, "Help!" I ran.');
  assert.equal(cleanProse('“But if you—” He stopped.'), '“But if you…” He stopped.');
});
test('keeps ordinary sentences that start like a heading', () =>
  assert.equal(cleanProse('Part of me wanted to run, and I knew that I should have done it when the lights first went out.'), 'Part of me wanted to run, and I knew that I should have done it when the lights first went out.'));
test('notices copying and loops', () => {
  assert.equal(copied('a b c d e f', 'a b c d e f'), 1);
  assert.equal(copied('one two three four five six', 'a b c d e f'), 0);
  assert.ok(loops('the cat sat on the mat again today. '.repeat(12)));
  assert.ok(!loops(prose(1)));
});
test('passages keep every word', () => {
  const t = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} says something short here.`).join('\n\n');
  assert.equal(passages(t, 300).join(' ').replace(/\s+/g, ' '), t.replace(/\s+/g, ' '));
});
test('sees who is telling the story', () => {
  assert.ok(firstPerson('I went home. My dog met me. It was late and I slept.'));
  assert.ok(!firstPerson('He went home. “I am tired,” he said. His dog met him.'));
});

test('drops paragraphs that were already told', () =>
  assert.equal(withoutRepeats('I ran to the old house again.\n\nThen the light went out.', 'I ran to the old house again.'), 'Then the light went out.'));
test('drops stock filler but never spoken words', () =>
  assert.equal(withoutRepeats('I didn’t move. Not a sound. I opened the box. “I didn’t move. Not once.” He left.', ''), 'I opened the box. “I didn’t move. Not once.” He left.'));
test('splits long paragraphs outside of speech', () => {
  const t = cleanProse('“One two three. Four five six.” '.repeat(20) + 'He left.');
  assert.ok(t.includes('\n\n'));
  for (const p of t.split('\n\n')) assert.equal((p.match(/“/g) ?? []).length, (p.match(/”/g) ?? []).length);
});

test('finds the people in a story, not days or places', () => {
  const t = 'It was Monday. I met Kimberly at the gate and she waved. I saw Jonathan there too, but he said nothing. Later Kimberly said she was going to Paris. On Monday Jonathan said he was going to Paris too.';
  assert.deepEqual(people(t), [['Kimberly', 'f'], ['Jonathan', 'm']]);
});

function fake(answer: (user: string, n: number) => string) {
  const asked: string[] = [];
  const ask: Ask = async (_, user) => { asked.push(user); return answer(user, asked.length); };
  return { ask, asked };
}
const story = Array.from({ length: 12 }, (_, i) => `I walked to house ${i} and knocked on the red door while the rain fell.`).join('\n\n');
for (const mode of ['shift', 'new'] as const) test(`${mode}: the writer never sees the original text`, async () => {
  const { ask, asked } = fake((u, n) => u.includes('Reply in exactly this form') ? PLAN : u.includes('NOW WRITE') ? prose(n) : 'The main person wants something.');
  const r = await remix(story, 'Old', { mode, genre: '', idea: 'on a boat', length: 1 }, ask, () => {}, () => 0.4);
  assert.equal(r.title, 'The Late Ferry');
  const scenes = asked.filter(a => a.includes('NOW WRITE'));
  assert.equal(scenes.length, 3);
  assert.ok(scenes.every(s => !s.includes('red door') && s.includes('first person') && s.includes('on a boat')));
});
test('a retelling covers every passage and retries copied text', async () => {
  const long = Array.from({ length: 8 }, () => story).join('\n\n');
  let tries = 0;
  const { ask } = fake((u, n) => u.includes('List the 14') ? 'door, rain' : u.includes('ORIGINAL PASSAGE 1 ') && !tries++ ? story : u.includes('ORIGINAL PASSAGE') ? prose(n, 320) : 'New Name');
  const r = await remix(long, 'Old', { mode: 'retell', genre: '', idea: '', length: 1 }, ask, () => {});
  assert.equal(tries, 2, "the copied passage is asked for again");
  assert.ok(copied(r.text, long) < 0.03);
  assert.equal(r.title, 'New Name');
});
test('says so when no plan can be made', async () =>
  assert.rejects(remix(story, 'Old', { mode: 'new', genre: '', idea: '', length: 1 }, fake(() => 'no').ask, () => {}), /could not plan/));
