'use client';

import { useEffect, useMemo, useState } from 'react';
import { recordingId } from '@/lib/bpm-metadata';
import type { Chart, Song } from '@/lib/model-core';
import { api } from '@/lib/music-api';
import {
  applyTimingReview,
  hasManualTempo,
  proposeTiming,
  reviewKey,
  type BeatRecording,
  type TimingReview,
} from '@/lib/timing-review';
import { useWorkspaceActions } from './workspace';
import { useAutoBpm } from './use-auto-bpm';
import { usePreferences } from './preferences';

/** Only a newly created chart can consume a prediction automatically. The raw
 * beat positions stay in memory and proposals always use the latest sections. */
export function useTimingReview(chart?: Chart, song?: Song, quick = false, held = false) {
  const { prefs } = usePreferences();
  const { editChart, getLibrary } = useWorkspaceActions();
  const [editingTempo, setEditingTempo] = useState(false);
  // A held section draft reconciles against the live chart on Save. Wait until it
  // closes so discovery cannot look like a competing edit from another tab.
  const deferWrites = held || editingTempo;
  const { lookup, checkingBpm } = useAutoBpm(song, chart, deferWrites);
  const initial = !!chart?.initialTimingPending && !quick && prefs.autoFetchPreview;
  const [result, setResult] = useState<{ key: string; beats: BeatRecording | null }>();
  const [dismissed, setDismissed] = useState<string>();
  const { title, artist, album, version, duration, provider, providerId } = song ?? {};
  const mbid = provider === 'musicbrainz' ? recordingId(providerId) : lookup.mbid;
  const enabled =
    !!chart &&
    !quick &&
    !!title &&
    prefs.autoFetchPreview &&
    (provider === 'itunes' || provider === 'musicbrainz') &&
    !!duration &&
    !!(mbid || artist) &&
    (!checkingBpm || !!mbid || lookup.status === 'pending');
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
  const recordingReview = useMemo(
    () => (chart && beats && duration ? proposeTiming(chart, duration, beats, initial) : null),
    [chart, beats, duration, initial],
  );
  // An authoritative beat map can finish while the scalar provider is still backfilling.
  const checking = (checkingBpm && !recordingReview) || (enabled && result?.key !== key);
  const manual = !!chart && hasManualTempo(chart);
  const proposal = useMemo<TimingReview | null>(() => {
    if (!chart || checking || editingTempo) return null;
    if (recordingReview) return recordingReview;
    // A typed tempo can also beat a slower scalar lookup when no beat map is available.
    const fallback = song?.bpm ?? lookup.bpm;
    return initial && manual && fallback && fallback !== chart.content.bpm
      ? { key: reviewKey(chart), bpm: fallback, sections: [] }
      : null;
  }, [chart, checking, editingTempo, recordingReview, initial, manual, song?.bpm, lookup.bpm]);
  const automatic = initial && !manual;
  const review =
    automatic || (proposal?.bpm === chart?.content.bpm && !proposal?.sections.length)
      ? null
      : proposal;

  useEffect(() => {
    if (!chart?.initialTimingPending || quick || checking || deferWrites || review) return;
    // Scalar discovery may have just populated this chart in the same effect flush.
    // Let the next render derive a fresh proposal before consuming the one-shot flag.
    if (getLibrary().charts.find((item) => item.id === chart.id) !== chart) return;
    editChart(chart.id, (current) => {
      if (automatic && proposal && applyTimingReview(current, proposal, duration ?? null, true))
        return;
      delete current.initialTimingPending;
    });
  }, [
    chart,
    quick,
    checking,
    deferWrites,
    review,
    automatic,
    proposal,
    duration,
    getLibrary,
    editChart,
  ]);

  // A notes edit changes the stale-review guard, but should not re-prompt for the same tempos.
  const offer = review && JSON.stringify([key, chart?.id, review.bpm, review.sections]);
  return {
    review: offer === dismissed ? null : review,
    dismiss: () => {
      setDismissed(offer ?? undefined);
      if (chart?.initialTimingPending)
        editChart(chart.id, (current) => {
          delete current.initialTimingPending;
        });
    },
    checking,
    loadingTempo: checking && (initial || !chart?.content.bpm),
    editingTempo,
    setEditingTempo,
    lookup,
  };
}
