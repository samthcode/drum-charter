'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { idleBpm } from '@/lib/bpm-discovery';
import { recordingId } from '@/lib/bpm-metadata';
import type { Chart, Song } from '@/lib/model-core';
import { api } from '@/lib/music-api';
import { proposeTiming, type BeatRecording } from '@/lib/timing-review';
import { useBpmDiscovery } from './audio';
import { usePreferences } from './preferences';

/** Keep raw beat positions out of the library. A late result can only suggest changes
 * for the currently open recording and is re-evaluated against the latest sections. */
export function useTimingReview(chart?: Chart, song?: Song) {
  const discovery = useBpmDiscovery();
  const { prefs } = usePreferences();
  const lookup = useSyncExternalStore(
    discovery.subscribe,
    () => (song ? discovery.read(song) : idleBpm),
    () => idleBpm,
  );
  const [result, setResult] = useState<{ key: string; beats: BeatRecording | null }>();
  const [dismissed, setDismissed] = useState<string>();
  const { title, artist, album, version, duration, provider, providerId } = song ?? {};
  const mbid = provider === 'musicbrainz' ? recordingId(providerId) : lookup.mbid;
  const enabled =
    !!chart &&
    !!title &&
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
        artist: artist ?? '',
        album: album ?? '',
        version: version ?? '',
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
    () => (chart && beats && duration ? proposeTiming(chart, duration, beats) : null),
    [chart, duration, beats],
  );
  // A notes edit changes the stale-review guard, but should not re-prompt for the same tempos.
  const offer = proposal && JSON.stringify([key, chart?.id, proposal.bpm, proposal.sections]);
  return {
    review: offer === dismissed ? null : proposal,
    dismiss: () => setDismissed(offer ?? undefined),
    checking: enabled && result?.key !== key,
    lookup,
  };
}
