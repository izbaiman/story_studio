import { SourceError } from './sources.ts';

export async function reply(work: () => Promise<unknown>, cacheSeconds: number) {
  try {
    return Response.json(await work(), { headers: { 'cache-control': `public, s-maxage=${cacheSeconds}, stale-while-revalidate=86400` } });
  } catch (e) {
    if (!(e instanceof SourceError)) console.error(e);
    return Response.json(
      { error: e instanceof SourceError ? e.message : 'Something went wrong while fetching this.' },
      { status: 502, headers: { 'cache-control': 'no-store' } });
  }
}
