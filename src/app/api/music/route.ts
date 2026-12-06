import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { DEFAULT_SEARCH_PROVIDER } from '@/lib/model';
import {
  getPreview,
  guardRequest,
  lookupBpm,
  ProviderError,
  searchLyrics,
  searchPreviews,
  searchSongs,
} from '@/lib/server/music';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const short = z.string().trim().min(1).max(160);
const QuerySchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('search'),
    q: short.min(2),
    provider: z.enum(['itunes', 'musicbrainz']).default(DEFAULT_SEARCH_PROVIDER),
  }),
  z.object({
    action: z.literal('lyrics'),
    title: short,
    artist: z.string().trim().max(160).default(''),
  }),
  z.object({
    action: z.literal('preview-search'),
    title: z.string().trim().min(1).max(300),
    artist: z.string().trim().max(300).default(''),
    album: z.string().trim().max(300).default(''),
    duration: z.coerce.number().min(0).max(86400).optional(),
    version: z.string().trim().max(300).default(''),
  }),
  z.object({ action: z.literal('preview'), id: z.string().regex(/^\d{1,18}$/) }),
  z.object({
    action: z.literal('bpm'),
    title: z.string().trim().min(1).max(300),
    artist: z.string().trim().max(300).default(''),
    deezerId: z
      .string()
      .regex(/^\d{1,18}$/)
      .optional(),
    album: z.string().trim().max(300).default(''),
    duration: z.coerce.number().min(0).max(86400).optional(),
    version: z.string().trim().max(300).default(''),
  }),
]);
export async function GET(request: NextRequest) {
  const query = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!query.success)
    return NextResponse.json({ error: 'Enter a valid song search or recording.' }, { status: 400 });
  try {
    // Deploy behind a trusted proxy that overwrites forwarding headers; provider-wide quotas
    // additionally bound upstream load regardless of caller identity. See README deployment notes.
    guardRequest(
      (request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local').slice(0, 100),
    );
    const q = query.data;
    const data =
      q.action === 'search'
        ? await searchSongs(q.q, q.provider, request.signal)
        : q.action === 'lyrics'
          ? await searchLyrics(q.title, q.artist, request.signal)
          : q.action === 'preview-search'
            ? await searchPreviews(
                q.title,
                q.artist,
                {
                  album: q.album,
                  duration: q.duration,
                  version: q.version,
                },
                request.signal,
              )
            : q.action === 'bpm'
              ? await lookupBpm(
                  q.title,
                  q.artist,
                  {
                    deezerId: q.deezerId,
                    album: q.album,
                    duration: q.duration,
                    version: q.version,
                  },
                  request.signal,
                )
              : await getPreview(q.id);
    return NextResponse.json({ data }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (request.signal.aborted) return new NextResponse(null, { status: 499 });
    const known = error instanceof ProviderError;
    return NextResponse.json(
      {
        error: known
          ? error.message
          : 'The provider is temporarily unavailable. Manual chart creation still works.',
      },
      {
        status: known ? error.status : 502,
        headers: {
          'Cache-Control': 'no-store',
          ...(known && error.retryAfter ? { 'Retry-After': String(error.retryAfter) } : {}),
        },
      },
    );
  }
}
