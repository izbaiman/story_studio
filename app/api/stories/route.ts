import { redditTop, SourceError, webTop, youtubeTop } from '../../../lib/sources.ts';
import { reply } from '../../../lib/reply.ts';

export const maxDuration = 60;

export function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  return reply(async () => {
    const source = q.get('source');
    if (source === 'youtube') return youtubeTop();
    if (source === 'web') return webTop();
    const sub = q.get('sub') ?? 'nosleep', days = Number(q.get('days') ?? 7);
    if (!/^\w{2,21}$/.test(sub)) throw new SourceError('That is not a valid subreddit name.');
    return redditTop(sub, [1, 7, 30].includes(days) ? days : 7);
  }, 1800);
}
