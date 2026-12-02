import { loadStory } from '../../../lib/sources.ts';
import { reply } from '../../../lib/reply.ts';

export const maxDuration = 60;

export function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  return reply(() => loadStory(q.get('source') ?? '', q.get('id') ?? ''), 86400);
}
