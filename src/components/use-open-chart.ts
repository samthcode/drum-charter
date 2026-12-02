'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { primaryChart, newChartForSong } from '@/lib/chart-names';
import { createDemo } from '@/lib/demo';
import { analyzeInWorker } from '@/lib/analyze-client';
import {
  contentHash,
  defaultProfile,
  newSection,
  newSong,
  SongSchema,
  sourceAnalysisKey,
  type Song,
} from '@/lib/model';
import { captureAnalysis } from '@/lib/slicing-state';
import { api } from '@/lib/music-api';
import { bestLyrics, matchSource, type LyricsMatch } from '@/lib/lyrics';
import { useWorkspace } from './workspace';
import { usePreferences } from './preferences';
import { usePreviewDiscovery } from './audio';

export const SAMPLE_SONG = {
  title: 'Shut Up and Dance',
  artist: 'WALK THE MOON',
  album: 'TALKING IS HARD',
  duration: 199,
} as const;

export function useOpenChart() {
  const { library, mutate } = useWorkspace();
  const { prefs } = usePreferences();
  const discovery = usePreviewDiscovery();
  const router = useRouter();
  const libraryRef = useRef(library);
  const prefsRef = useRef(prefs);
  const openingRef = useRef(false);
  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => () => requestRef.current?.abort(), []);
  const [opening, setOpening] = useState(false);
  useEffect(() => {
    libraryRef.current = library;
  }, [library]);
  useEffect(() => {
    prefsRef.current = prefs;
  }, [prefs]);

  const createChart = useCallback((songId: string, current: typeof library) => {
    const currentPrefs = prefsRef.current;
    const profile = current.looks?.defaultProfile ?? {
      ...defaultProfile(),
      paper: currentPrefs.printPaper,
      lyricMode: currentPrefs.printLyrics,
      density: currentPrefs.printDensity,
    };
    const chart = newChartForSong(songId, current.charts, undefined, profile);
    chart.content.meter = currentPrefs.defaultMeter;
    chart.content.beatUnit = currentPrefs.defaultBeatUnit;
    return chart;
  }, []);

  const blank = useCallback(
    (title = '', replace = false, view?: 'chart' | 'lyrics' | 'quick', artist = '') => {
      const current = libraryRef.current;
      const song = newSong(title.trim() || 'Untitled song', artist.trim());
      if (prefsRef.current.autoFetchPreview) void discovery.ensure(song);
      const chart = createChart(song.id, current);
      if (view === 'lyrics') chart.view = 'lyrics';
      mutate((lib) => {
        lib.songs.unshift(song);
        lib.charts.unshift(chart);
      });
      const href = `/charts/${chart.id}/${view === 'quick' ? 'quick' : 'edit'}`;
      if (replace) router.replace(href);
      else router.push(href);
    },
    [createChart, discovery, mutate, router],
  );

  const openSong = useCallback(
    (songId: string) => {
      const current = libraryRef.current;
      const existing = primaryChart(current.charts, songId);
      if (existing) {
        router.push(`/charts/${existing.id}/edit`);
        return;
      }
      const chart = createChart(songId, current);
      mutate((lib) => {
        lib.charts.unshift(chart);
      });
      router.push(`/charts/${chart.id}/edit`);
    },
    [createChart, mutate, router],
  );

  const openRecordingWithSignal = useCallback(
    async (song: Song, signal: AbortSignal) => {
      const current = libraryRef.current;
      const existing = song.providerId
        ? current.songs.find(
            (item) => item.provider === song.provider && item.providerId === song.providerId,
          )
        : undefined;
      const songId = existing?.id ?? song.id;
      const primary = existing ? primaryChart(current.charts, existing.id) : undefined;
      const chart = primary ? null : createChart(songId, current);
      if ((!existing || chart) && prefsRef.current.autoFetchPreview)
        void discovery.ensure(existing ?? song);
      if (chart) {
        try {
          const match = bestLyrics(
            await api<LyricsMatch[]>(
              { action: 'lyrics', title: song.title, artist: song.artist },
              signal,
            ),
            song.duration,
          );
          if (match) {
            chart.source = matchSource(match);
            chart.originalSource = structuredClone(chart.source);
            chart.view = 'chart';
            if (chart.source.lines.length) {
              chart.content.sections = [
                newSection('Section A', 'unknown', structuredClone(chart.source.lines)),
              ];
              const sections = (await analyzeInWorker(chart.source, signal)).filter(
                (section) => !section.candidate,
              );
              captureAnalysis(
                chart,
                sections,
                sourceAnalysisKey(chart.source),
                contentHash(chart.content.sections),
              );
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
          }
        }
        if (chart) lib.charts.unshift(chart);
      });
      router.push(`/charts/${(primary ?? chart)!.id}/edit`);
    },
    [createChart, discovery, mutate, router],
  );

  const openRecording = useCallback(
    async (song: Song) => {
      if (openingRef.current) return;
      openingRef.current = true;
      setOpening(true);
      const controller = new AbortController();
      requestRef.current = controller;
      try {
        await openRecordingWithSignal(song, controller.signal);
      } finally {
        openingRef.current = false;
        setOpening(false);
      }
    },
    [openRecordingWithSignal],
  );

  const trySampleSong = useCallback(async () => {
    if (openingRef.current) return;
    openingRef.current = true;
    setOpening(true);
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
      const matches = SongSchema.array().parse(data);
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
      setOpening(false);
    }
  }, [openRecordingWithSignal]);

  const demo = useCallback(() => {
    const { song, chart } = createDemo();
    if (libraryRef.current.looks?.defaultProfile)
      chart.content.profile = structuredClone(libraryRef.current.looks.defaultProfile);
    mutate((lib) => {
      lib.songs.unshift(song);
      lib.charts.unshift(chart);
    });
    router.push(`/charts/${chart.id}/edit`);
  }, [mutate, router]);

  return { blank, openSong, openRecording, trySampleSong, demo, opening };
}
