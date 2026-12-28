'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { recordingId } from '@/lib/bpm-metadata';
import { DISMISSED_TIMING } from '@/lib/kept';
import type { Chart, Song } from '@/lib/model-core';
import { api } from '@/lib/music-api';
import { lookedUpBpm } from '@/lib/song-tempo';
import {
  applyTimingReview,
  hasManualTempo,
  isUntimed,
  proposeTiming,
  reviewKey,
  tempoTolerance,
  type BeatRecording,
  type TimingReview,
} from '@/lib/timing-review';
import { useWorkspaceActions } from './workspace';
import { useAutoBpm } from './use-auto-bpm';
import { usePreferences } from './preferences';

/** A failed beat-map request (MusicBrainz often answers 429 or 503) is retried after these
 * waits before it counts as a failure. */
const BEAT_RETRY_MS = [2_000, 5_000, 10_000];

type DeclinedTempos = { song: number[]; sections: number[] };

function declined(tempos: number[], bpm: number) {
  return tempos.some((tempo) => Math.abs(bpm - tempo) <= tempoTolerance(tempo));
}

// A cut can give the same passage a new ID or a slightly different estimate.
// Compare the tempos the drummer declined, regardless of how many rows they span.
function wasDeclined(review: TimingReview, current: number | null, kept?: DeclinedTempos | null) {
  return (
    !!kept &&
    (review.bpm === current || declined(kept.song, review.bpm)) &&
    review.sections.every(({ bpm }) => declined(kept.sections, bpm))
  );
}

/** A newly created chart, or one with no timing of its own yet, takes a prediction
 * automatically through `onAutoApply` (which offers Undo). The raw beat positions stay in
 * memory and proposals always use the latest sections. */
export function useTimingReview(
  chart?: Chart,
  song?: Song,
  quick = false,
  held = false,
  onAutoApply?: (review: TimingReview) => boolean,
) {
  const { prefs } = usePreferences();
  const { editChart, getLibrary } = useWorkspaceActions();
  const [editingTempo, setEditingTempo] = useState(false);
  // A held section draft reconciles against the live chart on Save. Wait until it
  // closes so discovery cannot look like a competing edit from another tab.
  const deferWrites = held || editingTempo;
  const { lookup, checkingBpm, bpmUnavailable } = useAutoBpm(song, chart, deferWrites);
  const initial = !!chart?.initialTimingPending && !quick && prefs.autoFetchPreview;
  const [result, setResult] = useState<{
    key: string;
    beats: BeatRecording | null;
    failed?: boolean;
  }>();
  const dismissalKey = chart && DISMISSED_TIMING + chart.id;
  const stored = useMemo<DeclinedTempos | null>(() => {
    try {
      const text = dismissalKey && localStorage.getItem(dismissalKey);
      const value = text && JSON.parse(text);
      return Array.isArray(value?.song) && Array.isArray(value?.sections) ? value : null;
    } catch {
      return null;
    }
  }, [dismissalKey]);
  const [dismissed, setDismissed] = useState<{ key: string; offer: DeclinedTempos }>();
  const { title, artist, album, version, duration, provider, providerId } = song ?? {};
  const mbid = provider === 'musicbrainz' ? recordingId(providerId) : lookup.mbid;
  const enabled =
    !!chart &&
    !quick &&
    !!title &&
    prefs.autoFetchPreview &&
    (provider === 'itunes' || provider === 'musicbrainz') &&
    !!duration &&
    !!artist?.trim() &&
    (!checkingBpm || !!mbid || lookup.status === 'pending');
  const key = JSON.stringify([provider, providerId, title, artist, album, version, duration, mbid]);
  useEffect(() => {
    if (!enabled || !duration) return;
    const controller = new AbortController();
    const { signal } = controller;
    const params = {
      action: 'beats',
      title,
      artist: artist ?? '',
      album: album ?? '',
      version: version ?? '',
      duration: String(duration),
      ...(mbid && { mbid }),
    };
    void (async () => {
      for (let attempt = 0; ; attempt++) {
        try {
          const data = await api<BeatRecording | null>(params, signal);
          if (!signal.aborted) setResult({ key, beats: data?.sequences?.length ? data : null });
          return;
        } catch {
          if (signal.aborted) return;
          // A provider asking us to slow down is not an answer: wait and ask again.
          const wait = BEAT_RETRY_MS[attempt];
          if (wait === undefined) {
            setResult({ key, beats: null, failed: true });
            return;
          }
          await new Promise((resolve) => window.setTimeout(resolve, wait));
          if (signal.aborted) return;
        }
      }
    })();
    return () => controller.abort();
  }, [enabled, key, title, artist, album, version, duration, mbid]);
  const beats = enabled && result?.key === key ? result.beats : null;
  const failed = enabled && result?.key === key && !!result.failed;
  const recordingReview = useMemo(
    () => (chart && beats && duration ? proposeTiming(chart, duration, beats, initial) : null),
    [chart, beats, duration, initial],
  );
  // An authoritative beat map can finish while the scalar provider is still backfilling.
  const checking = (checkingBpm && !recordingReview) || (enabled && result?.key !== key);
  const manual = !!chart && hasManualTempo(chart);
  const proposal = useMemo<TimingReview | null>(() => {
    if (!chart || checking || editingTempo || !artist?.trim()) return null;
    if (recordingReview) return recordingReview;
    // A typed tempo can also beat a slower scalar lookup when no beat map is available.
    const found = song?.bpm ?? lookup.bpm;
    const fallback = found && lookedUpBpm(chart.content, found);
    return initial && manual && fallback && fallback !== chart.content.bpm
      ? { key: reviewKey(chart), bpm: fallback, sections: [] }
      : null;
  }, [
    chart,
    checking,
    editingTempo,
    artist,
    recordingReview,
    initial,
    manual,
    song?.bpm,
    lookup.bpm,
  ]);
  // A chart with no tempo yet takes the recording's timing without asking.
  const untimed = !!chart && isUntimed(chart);
  const automatic = (initial && !manual) || (untimed && !!recordingReview);
  const review =
    automatic || (proposal?.bpm === chart?.content.bpm && !proposal?.sections.length)
      ? null
      : proposal;

  const onAutoApplyRef = useRef(onAutoApply);
  useEffect(() => {
    onAutoApplyRef.current = onAutoApply;
  }, [onAutoApply]);
  // One automatic application per chart and recording, so Undo is never fought.
  const autoApplied = useRef(new Set<string>());
  useEffect(() => {
    const pending = !!chart?.initialTimingPending;
    if (!chart || (!pending && !automatic) || quick || checking || deferWrites || review) return;
    // Scalar discovery may have just populated this chart in the same effect flush.
    // Let the next render derive a fresh proposal before consuming the one-shot flag.
    if (getLibrary().charts.find((item) => item.id === chart.id) !== chart) return;
    const once = JSON.stringify([chart.id, key]);
    if (automatic && proposal && !autoApplied.current.has(once)) {
      autoApplied.current.add(once);
      const apply = onAutoApplyRef.current;
      if (apply ? apply(proposal) : false) return;
      if (!apply) {
        let applied = false;
        editChart(chart.id, (current) => {
          applied = applyTimingReview(current, proposal, duration ?? null, true);
        });
        if (applied) return;
      }
    }
    // A failed lookup is no answer: leave the flag so the next open tries again.
    if (pending && !failed)
      editChart(chart.id, (current) => {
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
    failed,
    key,
    getLibrary,
    editChart,
  ]);

  const kept = dismissed && dismissed.key === dismissalKey ? dismissed.offer : stored;
  return {
    review: review && chart && wasDeclined(review, chart.content.bpm, kept) ? null : review,
    dismiss: () => {
      if (!review || !dismissalKey) return;
      // Undo can restore an earlier proposal. Keep both decisions.
      const song = new Set(kept?.song);
      if (review.bpm !== chart?.content.bpm) song.add(review.bpm);
      const offer = {
        song: [...song],
        sections: [
          ...new Set([...(kept?.sections ?? []), ...review.sections.map(({ bpm }) => bpm)]),
        ],
      };
      setDismissed({ key: dismissalKey, offer });
      try {
        localStorage.setItem(dismissalKey, JSON.stringify(offer));
      } catch {
        // Keep the choice for this visit when storage is blocked.
      }
      if (chart?.initialTimingPending)
        editChart(chart.id, (current) => {
          delete current.initialTimingPending;
        });
    },
    checking,
    // The first tempo ends the wait. A beat map still on its way checks it in the background.
    loadingTempo: !chart?.content.bpm && (checkingBpm || (enabled && result?.key !== key)),
    // A beat map that arrived brings its own tempo, so only its absence leaves none.
    tempoUnavailable:
      !!chart &&
      !chart.content.bpm &&
      bpmUnavailable &&
      !(enabled && result?.key !== key) &&
      !beats,
    editingTempo,
    setEditingTempo,
    lookup,
  };
}
