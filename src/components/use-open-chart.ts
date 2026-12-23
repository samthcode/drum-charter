'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppRouter } from '@/lib/navigation';
import { primaryChart, newChartForSong } from '@/lib/chart-names';
import {
  contentHash,
  newSection,
  newSong,
  parseSongsResponse,
  sourceAnalysisKey,
  type Song,
} from '@/lib/model-core';
import { api } from '@/lib/music-api';
import type { LyricsMatch } from '@/lib/lyrics';
import { setLookedUpBpm, setSongMeter } from '@/lib/song-tempo';
import { useWorkspaceActions } from './workspace';
import { usePreferences } from './preferences';
import { useToast } from './toast';
import { useBpmDiscovery, usePreviewDiscovery } from './audio';
import { canLookupBpm, readCachedBpm } from '@/lib/bpm-discovery';

export const SAMPLE_SONG = {
  title: 'Shut Up and Dance',
  artist: 'WALK THE MOON',
  album: 'TALKING IS HARD',
  duration: 199,
} as const;

const findLyrics = (song: Song, signal?: AbortSignal) =>
  api<LyricsMatch[]>({ action: 'lyrics', title: song.title, artist: song.artist }, signal);

export function useOpenChart() {
  const { mutate, editChart, getLibrary } = useWorkspaceActions();
  const { prefs } = usePreferences();
  const discovery = usePreviewDiscovery();
  const bpmDiscovery = useBpmDiscovery();
  const router = useAppRouter();
  const prefsRef = useRef(prefs);
  const openingRef = useRef(false);
  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => () => requestRef.current?.abort(), []);
  // The recording being opened, so its own row can say so.
  const [openingId, setOpeningId] = useState<string | null>(null);
  const { showToast } = useToast();
  useEffect(() => {
    prefsRef.current = prefs;
  }, [prefs]);

  const createChart = useCallback((songId: string, current: ReturnType<typeof getLibrary>) => {
    const currentPrefs = prefsRef.current;
    const profile = current.looks?.defaultProfile ?? undefined;
    const chart = newChartForSong(songId, current.charts, undefined, profile);
    setSongMeter(chart.content, currentPrefs.defaultMeter);
    if (currentPrefs.autoFetchPreview) chart.initialTimingPending = true;
    return chart;
  }, []);

  const blank = useCallback(
    (title = '', replace = false, view?: 'chart' | 'lyrics' | 'quick', artist = '') => {
      const current = getLibrary();
      const song = newSong(title.trim() || 'Untitled song', artist.trim());
      if (prefsRef.current.autoFetchPreview) {
        void discovery.ensure(song);
        if (canLookupBpm(song)) {
          const cached = readCachedBpm(song);
          if (cached?.status === 'found') {
            song.bpm = cached.bpm;
            song.bpmSource = cached.source;
          } else {
            void bpmDiscovery.ensure(song);
          }
        }
      }
      const chart = createChart(song.id, current);
      if (song.bpm != null) {
        setLookedUpBpm(chart.content, song.bpm);
      }
      if (view === 'lyrics') chart.view = 'lyrics';
      mutate((lib) => {
        lib.songs.unshift(song);
        lib.charts.unshift(chart);
      });
      const href = `/charts/${chart.id}/${view === 'quick' ? 'quick' : 'edit'}`;
      if (replace) router.replace(href);
      else router.push(href);
    },
    [bpmDiscovery, createChart, discovery, getLibrary, mutate, router],
  );

  const openSong = useCallback(
    (songId: string) => {
      const current = getLibrary();
      const existing = primaryChart(current.charts, songId);
      if (existing) {
        router.push(`/charts/${existing.id}/edit`);
        return;
      }
      const chart = createChart(songId, current);
      const existingSong = current.songs.find((item) => item.id === songId);
      if (existingSong?.bpm != null) {
        setLookedUpBpm(chart.content, existingSong.bpm);
      }
      mutate((lib) => {
        lib.charts.unshift(chart);
      });
      router.push(`/charts/${chart.id}/edit`);
    },
    [createChart, getLibrary, mutate, router],
  );

  /** Say that the words couldn't be fetched, and fetch them into the open chart on Retry. */
  const offerLyricsRetry = useCallback(
    (chartId: string, song: Song) => {
      const offer = () =>
        showToast(
          navigator.onLine === false
            ? 'You’re offline, so no lyrics were added'
            : 'Couldn’t reach the lyrics service',
          { tone: 'notice', action: { label: 'Retry', onClick: () => void retry() } },
        );
      const retry = async () => {
        try {
          const [matches, { bestLyrics, matchSource }] = await Promise.all([
            findLyrics(song),
            import('@/lib/lyrics'),
          ]);
          const match = bestLyrics(matches, song.duration);
          if (!match) {
            showToast('No lyrics found for this song', { tone: 'notice' });
            return;
          }
          const { applyFoundLyrics } = await import('@/lib/cut');
          let added = false;
          // The open chart finds its sections itself, as it does for any new words.
          editChart(chartId, (chart) => {
            if (chart.source.lines.length || chart.source.raw.trim()) return;
            applyFoundLyrics(chart, matchSource(match), null);
            added = true;
          });
          showToast(added ? 'Lyrics added' : 'Kept the lyrics already on this chart', {
            tone: added ? 'done' : 'notice',
          });
        } catch {
          offer();
        }
      };
      offer();
    },
    [editChart, showToast],
  );

  const openRecordingWithSignal = useCallback(
    async (song: Song, signal: AbortSignal) => {
      const current = getLibrary();
      const existing = song.providerId
        ? current.songs.find(
            (item) => item.provider === song.provider && item.providerId === song.providerId,
          )
        : undefined;
      const songId = existing?.id ?? song.id;
      const primary = existing ? primaryChart(current.charts, existing.id) : undefined;
      const chart = primary ? null : createChart(songId, current);
      const targetSong = existing ?? song;
      if ((!existing || chart) && prefsRef.current.autoFetchPreview) {
        void discovery.ensure(targetSong);
        if (targetSong.bpm == null && canLookupBpm(targetSong)) {
          void bpmDiscovery.ensure(targetSong);
        }
      }
      const cachedBpm =
        targetSong.bpm != null
          ? { bpm: targetSong.bpm, source: targetSong.bpmSource }
          : prefsRef.current.autoFetchPreview && canLookupBpm(targetSong)
            ? (() => {
                const hit = readCachedBpm(targetSong);
                return hit?.status === 'found' ? { bpm: hit.bpm, source: hit.source } : null;
              })()
            : null;
      if (cachedBpm && !existing) {
        song.bpm = cachedBpm.bpm;
        if (cachedBpm.source) song.bpmSource = cachedBpm.source;
      }
      if (chart && cachedBpm) {
        setLookedUpBpm(chart.content, cachedBpm.bpm);
      }
      let lyricsFailed = false;
      if (chart) {
        try {
          // Load sectioning/timing helpers in parallel with the LRCLIB network request
          // so initial route bundles stay lean without adding latency.
          const [rawMatches, lyricsMod, analyzeMod, slicingMod, barMod] = await Promise.all([
            findLyrics(song, signal).catch((reason) => {
              lyricsFailed = true;
              throw reason;
            }),
            import('@/lib/lyrics'),
            import('@/lib/analyze-client'),
            import('@/lib/slicing-state'),
            import('@/lib/bar-detection'),
          ]);
          const match = lyricsMod.bestLyrics(rawMatches, song.duration);
          if (match) {
            chart.source = lyricsMod.matchSource(match);
            chart.originalSource = structuredClone(chart.source);
            // Ask leaves detection to the chart's Auto-detect chip and Never to the person; the
            // Default view setting picks the view.
            if (chart.source.lines.length && prefsRef.current.autoDetectLyrics === 'auto') {
              chart.content.sections = [
                newSection('Section A', 'unknown', structuredClone(chart.source.lines)),
              ];
              const sections = (await analyzeMod.analyzeInWorker(chart.source, signal)).filter(
                (section) => !section.candidate,
              );
              slicingMod.captureAnalysis(
                chart,
                sections,
                sourceAnalysisKey(chart.source),
                contentHash(chart.content.sections),
              );
              // If BPM already resolved (cached or finished during lyric fetch), apply bar counts & spotting now.
              const ready = bpmDiscovery.read(targetSong);
              if (chart.content.bpm == null && ready.status === 'found' && ready.bpm) {
                setLookedUpBpm(chart.content, ready.bpm);
                if (!existing) {
                  song.bpm = ready.bpm;
                  if (ready.source) song.bpmSource = ready.source;
                }
              }
              if (chart.content.bpm != null) {
                barMod.applyAutoTimingToChart(chart, {
                  duration: song.duration,
                  allowTempoAdjustment: chart.content.bpmAuto === true,
                });
              }
            }
          }
        } catch {
          /* The song stays usable when the lyric provider is unavailable. */
        }
      }
      if (signal.aborted) return;
      mutate((lib) => {
        if (!existing) lib.songs.unshift(song);
        else {
          const stored = lib.songs.find((item) => item.id === existing.id);
          if (stored) {
            if (!stored.previewMatch && song.previewMatch) stored.previewMatch = song.previewMatch;
            if (song.artworkUrl) stored.artworkUrl = song.artworkUrl;
            if (stored.bpm == null && cachedBpm) {
              stored.bpm = cachedBpm.bpm;
              if (cachedBpm.source) stored.bpmSource = cachedBpm.source;
            }
          }
        }
        if (chart) lib.charts.unshift(chart);
      });
      router.push(`/charts/${(primary ?? chart)!.id}/edit`);
      if (chart && lyricsFailed) offerLyricsRetry(chart.id, song);
    },
    [bpmDiscovery, createChart, discovery, getLibrary, mutate, offerLyricsRetry, router],
  );

  const openRecording = useCallback(
    async (song: Song) => {
      if (openingRef.current) return;
      openingRef.current = true;
      setOpeningId(song.id);
      const controller = new AbortController();
      requestRef.current = controller;
      try {
        await openRecordingWithSignal(song, controller.signal);
      } finally {
        openingRef.current = false;
        setOpeningId(null);
      }
    },
    [openRecordingWithSignal],
  );

  const trySampleSong = useCallback(async () => {
    if (openingRef.current) return;
    openingRef.current = true;
    setOpeningId('sample');
    const controller = new AbortController();
    requestRef.current = controller;
    const fallback: Song = {
      ...newSong(SAMPLE_SONG.title, SAMPLE_SONG.artist),
      album: SAMPLE_SONG.album,
      duration: SAMPLE_SONG.duration,
    };
    let candidate = fallback;
    try {
      const data = await api<unknown>(
        {
          action: 'search',
          q: `${SAMPLE_SONG.title} ${SAMPLE_SONG.artist}`,
          provider: prefsRef.current.searchProvider,
        },
        controller.signal,
      );
      const matches = parseSongsResponse(data);
      const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');
      const wantTitle = normalize(SAMPLE_SONG.title);
      const wantArtist = normalize(SAMPLE_SONG.artist);
      const exact =
        matches.find(
          (item) => normalize(item.title) === wantTitle && normalize(item.artist) === wantArtist,
        ) ??
        matches.find(
          (item) =>
            normalize(item.title) === wantTitle && normalize(item.artist).includes(wantArtist),
        );
      if (exact) candidate = exact;
    } catch {
      /* Fall back to direct lyric lookup using the known title and artist. */
    }
    try {
      if (!controller.signal.aborted) await openRecordingWithSignal(candidate, controller.signal);
    } finally {
      openingRef.current = false;
      setOpeningId(null);
    }
  }, [openRecordingWithSignal]);

  const demo = useCallback(async () => {
    const { createDemo } = await import('@/lib/demo');
    const { song, chart } = createDemo();
    const current = getLibrary();
    if (current.looks?.defaultProfile)
      chart.content.profile = structuredClone(current.looks.defaultProfile);
    mutate((lib) => {
      lib.songs.unshift(song);
      lib.charts.unshift(chart);
    });
    router.push(`/charts/${chart.id}/edit`);
  }, [getLibrary, mutate, router]);

  return {
    blank,
    openSong,
    openRecording,
    trySampleSong,
    demo,
    opening: openingId !== null,
    openingId,
  };
}
