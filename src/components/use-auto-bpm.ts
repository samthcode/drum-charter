'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { Chart, Song } from '@/lib/model';
import { canLookupBpm, idleBpm } from '@/lib/bpm-discovery';
import { applyAutoTimingToChart } from '@/lib/bar-detection';
import { usePreferences } from './preferences';
import { useWorkspaceActions } from './workspace';
import { useBpmDiscovery } from './audio';

/**
 * Resolve automatic BPM on open (FreqBlog -> Deezer) via the persistent client cache.
 * Stores BPM on the song and populates auto BPM / bar counts / timing spots on the chart
 * without ever overwriting user-edited BPM or bars.
 */
export function useAutoBpm(song: Song | undefined, chart: Chart | undefined, enabled = true) {
  const { prefs } = usePreferences();
  const bpmDiscovery = useBpmDiscovery();
  const { mutate } = useWorkspaceActions();
  const retriedPendingRef = useRef<string | null>(null);

  const active = Boolean(enabled && prefs.autoFetchPreview && song && chart && canLookupBpm(song));
  const songId = song?.id ?? '';
  const chartId = chart?.id ?? '';
  const songTitle = song?.title ?? '';
  const songArtist = song?.artist ?? '';
  const songBpm = song?.bpm ?? null;
  const chartBpm = chart?.content.bpm ?? null;
  const chartBpmAuto = chart?.content.bpmAuto;
  const needsLookup = active && songBpm === null;

  const lookup = useSyncExternalStore(
    bpmDiscovery.subscribe,
    () => (song ? bpmDiscovery.read(song) : idleBpm),
    () => idleBpm,
  );

  const songRef = useRef(song);
  useEffect(() => {
    songRef.current = song;
  }, [song]);

  // Start async BPM lookup when the song has no stored BPM yet.
  // Keyed on song identity (id, title, artist) rather than object reference so edits never re-trigger it.
  useEffect(() => {
    if (!needsLookup || !songRef.current) return;
    void bpmDiscovery.ensure(songRef.current);
  }, [bpmDiscovery, needsLookup, songId, songTitle, songArtist]);

  // If FreqBlog returned 202 (backfill in progress), retry once after Retry-After (~15s).
  useEffect(() => {
    if (!needsLookup || !songRef.current || lookup.status !== 'pending') return;
    const retryKey = `${songId}:${songTitle}:${songArtist}`;
    if (retriedPendingRef.current === retryKey) return;
    const delayMs = Math.max(5_000, Math.min(30_000, (lookup.retryAfter || 15) * 1000));
    const timer = window.setTimeout(() => {
      retriedPendingRef.current = retryKey;
      if (songRef.current) void bpmDiscovery.ensure(songRef.current, true);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [bpmDiscovery, lookup.retryAfter, lookup.status, needsLookup, songArtist, songId, songTitle]);

  // Apply resolved BPM (from cache/network or already on song) to the song and chart.
  const resolvedBpm = songBpm ?? (lookup.status === 'found' ? lookup.bpm : null);
  const resolvedSource = song?.bpmSource ?? (lookup.status === 'found' ? lookup.source : null);
  useEffect(() => {
    if (!active || !resolvedBpm || !songId || !chartId) return;
    const shouldSaveSong = songBpm === null;
    const shouldPopulateChart = chartBpm === null && chartBpmAuto !== false;
    if (!shouldSaveSong && !shouldPopulateChart) return;
    mutate((current) => {
      const storedSong = current.songs.find((item) => item.id === songId);
      if (storedSong && storedSong.bpm == null) {
        storedSong.bpm = resolvedBpm;
        if (resolvedSource) storedSong.bpmSource = resolvedSource;
      }
      const storedChart = current.charts.find((item) => item.id === chartId);
      if (storedChart && storedChart.content.bpm == null && storedChart.content.bpmAuto !== false) {
        storedChart.content.bpm = resolvedBpm;
        storedChart.content.bpmAuto = true;
        applyAutoTimingToChart(storedChart, {
          duration: storedSong?.duration ?? null,
          allowTempoAdjustment: true,
        });
      }
    });
  }, [
    active,
    chartBpm,
    chartBpmAuto,
    chartId,
    mutate,
    resolvedBpm,
    resolvedSource,
    songBpm,
    songId,
  ]);

  return lookup;
}
