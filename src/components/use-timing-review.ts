'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { recordingId } from '@/lib/bpm-metadata';
import type { Chart, Song } from '@/lib/model-core';
import { api } from '@/lib/music-api';
import { proposeTiming, type BeatRecording } from '@/lib/timing-review';
import { useBpmDiscovery } from './audio';
import { usePreferences } from './preferences';

/** Keep raw beat positions out of the library. A late result can only suggest changes
 * for the currently open recording and is re-evaluated against the latest sections. */
export function useTimingReview(chart: Chart, song: Song) {
  const discovery = useBpmDiscovery();
  const { prefs } = usePreferences();
  const lookup = useSyncExternalStore(
    discovery.subscribe,
    () => discovery.read(song),
    () => discovery.read(song),
  );
  const [result, setResult] = useState<{ key: string; beats: BeatRecording | null }>();
  const [dismissed, setDismissed] = useState<string>();
  const { title, artist, album, version, duration, provider, providerId } = song;
  const mbid = provider === 'musicbrainz' ? recordingId(providerId) : lookup.mbid;
  const enabled =
    prefs.autoFetchPreview &&
    (provider === 'itunes' || provider === 'musicbrainz') &&
    !!duration &&
    !!(mbid || artist) &&
    (lookup.status !== 'loading' || !!mbid);
  const key = JSON.stringify([provider, providerId, title, artist, album, version, duration, mbid]);
  useEffect(() => {
    if (!enabled || !duration) return;
    const controller = new AbortController();
    api<BeatRecording | null>(
      {
        action: 'beats',
        title,
        artist,
        album,
        version,
        duration: String(duration),
        ...(mbid && { mbid }),
      },
      controller.signal,
    )
      .then((data) => {
        if (!controller.signal.aborted)
          setResult({ key, beats: data?.sequences?.length ? data : null });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ key, beats: null });
      });
    return () => controller.abort();
  }, [enabled, key, title, artist, album, version, duration, mbid]);
  const beats = enabled && result?.key === key ? result.beats : null;
  const proposal = useMemo(
    () => (beats && duration ? proposeTiming(chart, duration, beats) : null),
    [chart, duration, beats],
  );
  return {
    review: proposal?.key === dismissed ? null : proposal,
    dismiss: () => setDismissed(proposal?.key),
    checking: enabled && result?.key !== key,
    lookup,
  };
}
