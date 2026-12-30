'use client';

import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { DrumSheet } from '@/lib/drums';
import type { FollowTimeline } from '@/lib/play-follow';
import { chartScoreTrack } from '@/lib/playback/grooves';
import type { MediaClock } from '@/lib/reference-media/player';
import { usePreferences } from './preferences';
import type { ActiveScoreBounds, ChartPlayheadController, ChartScoreHead } from './score-stage';
import type { PlayStatus } from './use-play-follow';

/**
 * Drives playheads over inline scores placed in a chart while Play & follow runs.
 * Runs a single animation loop across all placed scores without React re-renders per frame,
 * and works whether or not drum audio is heard.
 */
export function useChartPlayhead({
  status,
  scrubbing,
  elapsed,
  timeline,
  sections,
  media,
}: {
  status: PlayStatus;
  scrubbing: boolean;
  elapsed: (now: number) => number;
  timeline: FollowTimeline | null;
  sections: readonly { id: string; cue?: boolean; sheets?: DrumSheet[] }[];
  media: MediaClock | null;
}): ChartPlayheadController | null {
  const { swing } = usePreferences().prefs.playback;
  const hasPlaced = useMemo(
    () => sections.some((s) => !s.cue && s.sheets?.some((sheet) => sheet.playsFrom)),
    [sections],
  );
  const active =
    hasPlaced &&
    timeline !== null &&
    (status === 'countin' || status === 'playing' || status === 'paused');
  const moving = active && (scrubbing || status === 'countin' || status === 'playing');

  const track = useMemo(
    () => (active && timeline ? chartScoreTrack(timeline, sections, swing / 100) : null),
    [active, timeline, sections, swing],
  );

  const heads = useRef(new Map<string, Set<ChartScoreHead>>());
  const shownId = useRef<string | null>(null);
  const latest = useRef({ status, elapsed, track });
  useLayoutEffect(() => {
    latest.current = { status, elapsed, track };
  });

  const drawRef = useRef(() => {
    const { status: currentStatus, elapsed: readTime, track: currentTrack } = latest.current;
    const activeStatus =
      currentStatus === 'countin' || currentStatus === 'playing' || currentStatus === 'paused'
        ? currentStatus
        : null;
    const next =
      activeStatus && currentTrack
        ? currentTrack.at(readTime(performance.now()), activeStatus === 'countin')
        : null;
    const prevId = shownId.current;
    const nextId = next?.sheetId ?? null;
    if (prevId && prevId !== nextId) {
      heads.current.get(prevId)?.forEach((h) => h.paint(null, activeStatus ?? 'paused'));
    }
    shownId.current = nextId;
    if (next && activeStatus) {
      heads.current.get(next.sheetId)?.forEach((h) => h.paint(next.position, activeStatus));
    }
  });

  useEffect(() => {
    if (!active) {
      const prevId = shownId.current;
      if (prevId) {
        heads.current.get(prevId)?.forEach((h) => h.paint(null, 'paused'));
        shownId.current = null;
      }
      return;
    }
    let frame = 0;
    const tick = () => {
      drawRef.current();
      if (moving) frame = requestAnimationFrame(tick);
    };
    tick();
    const unsubscribe = media?.subscribe(() => {
      if (!moving) drawRef.current();
    });
    return () => {
      cancelAnimationFrame(frame);
      unsubscribe?.();
    };
  }, [active, moving, track, media]);

  return useMemo<ChartPlayheadController | null>(
    () =>
      hasPlaced
        ? {
            active,
            register(sheetId, head) {
              let set = heads.current.get(sheetId);
              if (!set) heads.current.set(sheetId, (set = new Set()));
              set.add(head);
              drawRef.current();
              return () => {
                set.delete(head);
                if (!set.size) heads.current.delete(sheetId);
              };
            },
            repaint() {
              drawRef.current();
            },
            activeBox(time: number, countIn: boolean): ActiveScoreBounds | null {
              const currentTrack = latest.current.track;
              if (!currentTrack) return null;
              const next = currentTrack.at(time, countIn);
              if (!next) return null;
              const set = heads.current.get(next.sheetId);
              if (!set) return null;
              for (const head of set) {
                const box = head.bounds(next.position);
                if (box) return box;
              }
              return null;
            },
          }
        : null,
    [hasPlaced, active],
  );
}
