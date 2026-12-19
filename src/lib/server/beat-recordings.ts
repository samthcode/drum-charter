import { z } from 'zod';
import { recordingId } from '../bpm-metadata';
import { normalizePreviewText, type PreviewIdentity } from '../preview-matching';

const normalized = (text: string) => normalizePreviewText(text.replace(/['’‘`]/g, ''));
const compatible = (actual: number, expected: number) =>
  Math.abs(actual - expected) <= Math.min(5, Math.max(2, expected * 0.02));

export function sameRecording(target: PreviewIdentity, candidate: PreviewIdentity) {
  const name = (song: PreviewIdentity) => {
    const title = normalized(song.title);
    const version = normalized(song.version ?? '');
    return !version || title.endsWith(' ' + version) ? title : title + ' ' + version;
  };
  return (
    name(target) === name(candidate) &&
    (!target.artist || normalized(target.artist) === normalized(candidate.artist)) &&
    (!target.duration ||
      candidate.duration == null ||
      compatible(candidate.duration, target.duration))
  );
}

/** Submissions fetched for one recording. Each is a few hundred kilobytes, so a few
 * keep the archive's answer quick and within the response cap. */
export const SUBMISSION_LIMIT = 4;
// Apple often adds edition labels to a studio album. Keep live/remix qualifiers.
const albumKey = (name: string) =>
  normalized(
    name.replace(
      /\s*[(\[](?:(?:super )?deluxe(?: edition)?|(?:\d{4} )?remaster(?:ed)?)[)\]]$/i,
      '',
    ),
  );

const recording = z.object({
  releases: z.array(z.object({ title: z.string() })).optional(),
  id: z.string(),
  title: z.string(),
  length: z.number().positive(),
  disambiguation: z.string().nullish(),
  'artist-credit': z.array(z.object({ name: z.string(), joinphrase: z.string().optional() })),
});

export function matchedRecording(target: PreviewIdentity, raw: unknown) {
  const results = z.object({ recordings: z.array(z.unknown()) }).safeParse(raw);
  if (
    !results.success ||
    !target.duration ||
    !normalized(target.artist) ||
    !normalized(target.title)
  )
    return;
  const ids = new Set<string>();
  const albums = new Set<string>();
  const album = albumKey(target.album ?? '');
  for (const item of results.data.recordings.slice(0, 100)) {
    const parsed = recording.safeParse(item);
    if (!parsed.success) continue;
    const r = parsed.data;
    const id = recordingId(r.id);
    if (
      id &&
      sameRecording(target, {
        title: r.title,
        artist: r['artist-credit'].map((a) => a.name + (a.joinphrase ?? '')).join(''),
        duration: r.length / 1000,
        version: r.disambiguation ?? '',
      })
    ) {
      ids.add(id);
      if (album && r.releases?.some((release) => albumKey(release.title) === album)) albums.add(id);
    }
  }
  if (albums.size === 1) return [...albums][0];
  return ids.size === 1 ? [...ids][0] : undefined;
}

const submission = z.object({
  metadata: z.object({
    audio_properties: z.object({ length: z.number().positive().max(86400) }),
    tags: z.object({ musicbrainz_recordingid: z.array(z.string()).optional() }).optional(),
  }),
  rhythm: z.object({ beats_position: z.array(z.number().nonnegative()).min(2).max(20000) }),
});

export function beatSequences(raw: unknown, mbid: string, duration?: number | null) {
  if (!raw || typeof raw !== 'object') return [];
  const records = (raw as Record<string, unknown>)[mbid];
  if (!records || typeof records !== 'object') return [];
  const sequences: number[][] = [];
  for (let i = 0; i < SUBMISSION_LIMIT; i++) {
    const parsed = submission.safeParse((records as Record<number, unknown>)[i]);
    if (!parsed.success) continue;
    const { metadata, rhythm } = parsed.data;
    const length = metadata.audio_properties.length;
    const ids = metadata.tags?.musicbrainz_recordingid;
    if (ids && !ids.some((id) => recordingId(id) === mbid)) continue;
    if (duration && !compatible(length, duration)) continue;
    const beats = rhythm.beats_position;
    if (beats.some((t, j) => t > length || (j > 0 && t <= beats[j - 1]))) continue;
    if (
      !sequences.some((seq) => seq.length === beats.length && seq.every((t, j) => t === beats[j]))
    )
      sequences.push(beats);
  }
  return sequences;
}
