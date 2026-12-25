import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { recordingId } from '@/lib/bpm-metadata';
import { LRCLIB_ID } from '@/lib/lrclib-source';
import { DEFAULT_SEARCH_PROVIDER } from '@/lib/model';
import {
  getLyrics,
  getPreview,
  lookupBpm,
  lookupBeats,
  ProviderError,
  searchLyrics,
  searchPreviews,
  searchSongs,
} from '@/lib/server/music';
import { checkMusicApiRateLimit, rateLimitResponseHeaders } from '@/lib/server/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Tempo sources wait for a backfill (FreqBlog, 15 s) or answer slowly (AcousticBrainz, up to 25 s).
export const maxDuration = 60;
const short = z.string().trim().min(1).max(160);
const mbid = z
  .string()
  .refine((value) => !!recordingId(value))
  .optional();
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
  z.object({ action: z.literal('lyrics-by-id'), id: z.string().regex(LRCLIB_ID) }),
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
    action: z.literal('beats'),
    album: z.string().trim().max(300).default(''),
    title: z.string().trim().min(1).max(300),
    artist: z.string().trim().max(300).default(''),
    duration: z.coerce.number().min(0).max(86400).optional(),
    version: z.string().trim().max(300).default(''),
    mbid,
  }),
  z.object({
    action: z.literal('bpm'),
    mbid,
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
  // Run rate limiting before query validation so invalid-request floods are bounded too.
  // Deploy behind a trusted proxy/edge (e.g. Vercel) that sets forwarding headers; see docs/providers.md.
  const rateLimit = checkMusicApiRateLimit(request.headers);
  const rateHeaders = rateLimitResponseHeaders(rateLimit);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: rateLimit.message },
      {
        status: 429,
        headers: {
          'Cache-Control': 'no-store',
          ...rateHeaders,
        },
      },
    );
  }
  const query = QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!query.success)
    return NextResponse.json(
      { error: 'Enter a valid song search or recording.' },
      { status: 400, headers: { 'Cache-Control': 'no-store', ...rateHeaders } },
    );
  try {
    const q = query.data;
    const data =
      q.action === 'search'
        ? await searchSongs(q.q, q.provider, request.signal)
        : q.action === 'lyrics'
          ? await searchLyrics(q.title, q.artist, request.signal)
          : q.action === 'lyrics-by-id'
            ? await getLyrics(q.id, request.signal)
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
              : q.action === 'beats'
                ? await lookupBeats(q, request.signal)
                : q.action === 'bpm'
                  ? await lookupBpm(
                      q.title,
                      q.artist,
                      {
                        deezerId: q.deezerId,
                        mbid: q.mbid,
                        album: q.album,
                        duration: q.duration,
                        version: q.version,
                      },
                      request.signal,
                    )
                  : await getPreview(q.id);
    return NextResponse.json(
      { data },
      { headers: { 'Cache-Control': 'no-store', ...rateHeaders } },
    );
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
          ...rateHeaders,
          ...(known && error.retryAfter ? { 'Retry-After': String(error.retryAfter) } : {}),
        },
      },
    );
  }
}
