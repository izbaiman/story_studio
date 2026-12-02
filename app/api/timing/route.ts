import { redditTiming, SourceError, youtubeTiming } from '../../../lib/sources.ts';
import { reply } from '../../../lib/reply.ts';

export const maxDuration = 60;

export function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  return reply(async () => {
    if (q.get('source') === 'youtube') return youtubeTiming();
    const sub = q.get('sub') ?? 'nosleep';
    if (!/^\w{2,21}$/.test(sub)) throw new SourceError('That is not a valid subreddit name.');
    return redditTiming(sub);
  }, 21600);
}
