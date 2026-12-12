/** Consistent human-readable labels for songs, charts, and setlists. */

export function artistLabel(artist: string | null | undefined): string {
  return artist?.trim() || 'Artist not set';
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function bpmLabel(bpm: number | null | undefined, fallback = 'BPM not set'): string {
  return bpm ? `${bpm} BPM` : fallback;
}

export function durationLabel(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return 'Duration unknown';
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${(total % 60).toString().padStart(2, '0')}`;
}

export function compactDuration(seconds: number | null | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return null;
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${(total % 60).toString().padStart(2, '0')}`;
}

/** Sum known song durations in a setlist; note partial coverage cleanly. */
export function totalDurationLabel(
  durations: readonly (number | null | undefined)[],
): string | null {
  let sum = 0;
  let known = 0;
  for (const seconds of durations) {
    if (seconds != null && Number.isFinite(seconds) && seconds > 0) {
      sum += Math.floor(seconds);
      known++;
    }
  }
  if (!known) return null;
  const minutes = Math.round(sum / 60);
  const formatted =
    minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${Math.max(1, minutes)} min`;
  return known < durations.length
    ? `~${formatted} (${known}/${durations.length} timed)`
    : `~${formatted}`;
}

/** Keep the lyric and music counts together when one edit removes both. */
export function removedCueMessage(cues: readonly { sheets?: readonly unknown[] }[]) {
  const withMusic = cues.filter((cue) => cue.sheets?.length).length;
  if (withMusic) return `${pluralize(cues.length, 'lyric cue')} removed, ${withMusic} with music`;
  return cues.length === 1
    ? '1 lyric cue was removed with its line'
    : `${cues.length} lyric cues were removed with their lines`;
}
