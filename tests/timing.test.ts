process.env.TZ = 'UTC';
import test from 'node:test';
import assert from 'node:assert/strict';
import { away, best, calendar, daily, next, takeOff, topics, trend, verdict, videoDays, weekly, type Post } from '../lib/timing.ts';

let seed = 7;
const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const START = Date.UTC(2026, 10, 1) / 1000; // a Sunday
/** 28 days; `boost` multiplies the chance of taking off from 6 pm to 9 pm on Tuesdays and Wednesdays. */
const make = (boost: number, n = 4000): Post[] => Array.from({ length: n }, () => {
  const t = START + Math.floor(rnd() * 28 * 86400), d = new Date(t * 1000);
  const hot = [2, 3].includes(d.getUTCDay()) && d.getUTCHours() >= 18 && d.getUTCHours() < 21;
  return [t, rnd() < 0.1 * (hot ? boost : 1) ? 100 + Math.floor(rnd() * 900) : Math.floor(rnd() * 50), 1];
});

test('finds a real best time', () => {
  const p = make(5), top = best(weekly(p, takeOff(p)), 2);
  assert.deepEqual(top.map(c => [c.day, c.block]).sort(), [[2, 6], [3, 6]]);
  assert.ok(top[0].lift > 1.3);
  assert.equal(verdict(p).verdict, 'clear');
});
test('does not promise a best time when timing is random', () => {
  const v = Array.from({ length: 20 }, () => verdict(make(1)).verdict);
  assert.ok(v.filter(x => x === 'clear').length <= 1, v.join());
  const p = make(1);
  assert.ok(best(weekly(p, takeOff(p)), 1)[0].lift < 1.6);
});
test('one lucky post cannot win a thin slot', () => {
  const p: Post[] = [...make(1).filter(([t]) => new Date(t * 1000).getUTCDay() !== 0), [START + 4 * 3600, 9999, 1]];
  const cell = weekly(p, takeOff(p)).find(c => c.day === 0 && c.block === 1)!;
  assert.equal(cell.n, 1);
  assert.ok(cell.lift < 1.6 && !best(weekly(p, takeOff(p)), 56).includes(cell) && !best(weekly(p, takeOff(p)), 56).some(c => c.n < 5));
});
test('says when there is too little data', () => assert.equal(verdict(make(5, 200)).verdict, 'few'));
test('next slot is always ahead', () => {
  const now = new Date('2026-12-01T19:00:00Z'); // Tuesday
  assert.equal(next(2, 6, now).toISOString(), '2026-12-08T18:00:00.000Z');
  assert.equal(next(2, 7, now).toISOString(), '2026-12-01T21:00:00.000Z');
  assert.equal(next(1, 0, now).toISOString(), '2026-12-07T00:00:00.000Z');
  assert.equal(away(next(2, 7, now), now), 'in 2 hours');
});
test('calendar entry escapes the title', () => {
  const c = calendar('A; b, c\nBEGIN:X', 'r/nosleep', new Date('2026-12-01T21:00:00Z'));
  assert.match(c, /DTSTART:20261201T210000Z\r\nDTEND:20261201T213000Z/);
  assert.match(c, /SUMMARY:Post “A\\; b\\, c BEGIN:X” \(r\/nosleep\)/);
});
test('daily trend', () => {
  const p = make(1).map(([t, s, c]): Post => [t, t > START + 14 * 86400 ? s * 2 : s, c]);
  const d = daily(p);
  assert.equal(d.length, 28);
  assert.ok(trend(d) > 0.5);
});
test('topics need several posts and ignore filler', () => {
  const t = Array.from({ length: 400 }, (_, i) => ({ title: i % 20 ? `My neighbor story ${i}` : 'The lighthouse was strange', score: i % 20 ? (i % 12 ? 1 : 100) : (i % 40 ? 100 : 1) }));
  const r = topics([...t, { title: 'zebra zebra', score: 100 }], 50);
  assert.equal(r[0].word, 'lighthouse');
  assert.ok(!r.some(x => ['zebra', 'the', 'was'].includes(x.word)));
});
test('videos are compared with their own channel', () => {
  const v = (channel: string, views: number, day: number) => ({ channel, views, title: '', time: START + day * 86400 + 72000 });
  const r = videoDays([v('big', 1e6, 1), v('big', 1e6, 2), v('big', 2e6, 3), v('small', 100, 1), v('small', 100, 2), v('small', 200, 3)], START + 40 * 86400);
  assert.equal(r.used, 6);
  assert.equal(r.days[3].lift, 2);
  assert.equal(r.days[1].lift, 1);
  assert.equal(r.hours[6], 6);
});
