import test from 'node:test';
import assert from 'node:assert/strict';
import { captionsToText, chunk, cleanPasted, cleanReddit, htmlToText, quickSummary, toLines, toSrt } from '../lib/text.ts';

test('splits dialogue by speaker', () => {
  const l = toLines('The door opened. “Who is there?” Mark asked.\n\n“Only me, Mark,” my mother said softly.\n\n“You scared me.”\n\n"I am fine," I said.');
  assert.deepEqual(l.map(x => x.speaker), ['Narrator', 'Mark', 'Narrator', 'Mother', 'Narrator', 'Mark', 'Narrator', 'Narrator']);
});
test('scare quotes stay with the narrator', () => assert.ok(toLines('He was my "friend" for years.').every(l => l.speaker === 'Narrator')));
test('no words are lost', () => {
  const s = 'One two three. "Four five six," he said. Seven! Unterminated "eight nine ten';
  assert.equal(toLines(s).map(l => l.text).join(' ').match(/\w+/g)!.join(' '), s.match(/\w+/g)!.join(' '));
});
test('chunks respect the limit', () => {
  assert.ok(chunk('word '.repeat(500)).every(c => c.length <= 280));
  assert.equal(chunk('x'.repeat(700)).join('').length, 700);
});
test('cleans reddit markdown', () => assert.equal(cleanReddit('**Hi** [you](http://x.y) &amp;amp; *me*\n\n---\n\n&#x200B;\n\n# End'), 'Hi you & me\n\nEnd'));
test('html to text', () => assert.equal(htmlToText('<p>a&#8217;s</p><script>x()</script><p>b</p>'), 'a’s\n\nb'));
test('captions without punctuation become paragraphs', () => assert.equal(captionsToText(['w '.repeat(100)]).split('\n\n').length, 3));
test('pasted YouTube transcripts lose their timestamps', () => {
  assert.equal(cleanPasted('0:00\nIt was late.\n0:05\nI ran home.\n1:02:03\nThe end.'), 'It was late. I ran home. The end.');
  assert.equal(cleanPasted('0:055 secondsIt was late.\n1:021 minute, 2 secondsI ran home.\n1:10 The end.'), 'It was late. I ran home. The end.');
});
test('pasted stories keep their paragraphs', () => assert.equal(cleanPasted('It was late.\n\n3:15 came.\n\nI ran.'), 'It was late.\n\n3:15 came.\n\nI ran.'));
test('summary is shorter than the story', () => {
  const s = Array.from({ length: 60 }, (_, i) => `The old house number ${i} stood quietly near the dark river.`).join(' ');
  assert.ok(quickSummary(s).length < s.length / 5);
});
test('srt', () => assert.match(toSrt([{ text: 'hi', start: 0, end: 1.5 }]), /00:00:00,000 --> 00:00:01,500/));
