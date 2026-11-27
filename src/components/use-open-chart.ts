'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef } from 'react';
import { primaryChart, newChartForSong } from '@/lib/chart-names';
import { createDemo } from '@/lib/demo';
import { newSong, type Song } from '@/lib/model';
import { useWorkspace } from './workspace';

export function useOpenChart() {
  const { library, mutate } = useWorkspace();
  const router = useRouter();
  const libraryRef = useRef(library);
  useEffect(() => {
    libraryRef.current = library;
  }, [library]);

  const blank = useCallback(
    (title = '', replace = false, view?: 'chart' | 'lyrics') => {
      const current = libraryRef.current;
      const song = newSong(title.trim() || 'Untitled song');
      const chart = newChartForSong(
        song.id,
        current.charts,
        undefined,
        current.looks?.defaultProfile ?? undefined,
      );
      if (view === 'lyrics') chart.view = 'lyrics';
      mutate((lib) => {
        lib.songs.unshift(song);
        lib.charts.unshift(chart);
      });
      const href = `/charts/${chart.id}/edit`;
      if (replace) router.replace(href);
      else router.push(href);
    },
    [mutate, router],
  );

  const openSong = useCallback(
    (songId: string) => {
      const current = libraryRef.current;
      const existing = primaryChart(current.charts, songId);
      if (existing) {
        router.push(`/charts/${existing.id}/edit`);
        return;
      }
      const chart = newChartForSong(
        songId,
        current.charts,
        undefined,
        current.looks?.defaultProfile ?? undefined,
      );
      mutate((lib) => {
        lib.charts.unshift(chart);
      });
      router.push(`/charts/${chart.id}/edit`);
    },
    [mutate, router],
  );

  const openRecording = useCallback(
    (song: Song) => {
      const current = libraryRef.current;
      const existing = song.providerId
        ? current.songs.find(
            (item) => item.provider === song.provider && item.providerId === song.providerId,
          )
        : undefined;
      const songId = existing?.id ?? song.id;
      const primary = existing ? primaryChart(current.charts, existing.id) : undefined;
      const chart = primary
        ? null
        : newChartForSong(
            songId,
            current.charts,
            undefined,
            current.looks?.defaultProfile ?? undefined,
          );
      mutate((lib) => {
        if (!existing) lib.songs.unshift(song);
        else {
          const stored = lib.songs.find((item) => item.id === existing.id);
          if (stored) {
            stored.previewMatch = song.previewMatch;
            if (song.artworkUrl) stored.artworkUrl = song.artworkUrl;
          }
        }
        if (chart) lib.charts.unshift(chart);
      });
      router.push(`/charts/${(primary ?? chart)!.id}/edit`);
    },
    [mutate, router],
  );

  const newArrangement = useCallback(
    (songId: string) => {
      const current = libraryRef.current;
      const chart = newChartForSong(
        songId,
        current.charts,
        undefined,
        current.looks?.defaultProfile ?? undefined,
      );
      mutate((lib) => {
        lib.charts.unshift(chart);
      });
      router.push(`/charts/${chart.id}/edit`);
    },
    [mutate, router],
  );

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

  return { blank, openSong, openRecording, newArrangement, demo };
}
