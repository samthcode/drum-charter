'use client';

import { useEffect, type ReactNode } from 'react';
import { Maximize2 } from 'lucide-react';
import type { DrumSheet } from '@/lib/drums';
import { openToPlay, preloadRoute } from '@/lib/navigation';
import { offerToPlay, playPath } from '@/lib/play-route';
import type { ScorePlayer } from './use-score-player';

/** Opens a score, saved or not, to play full screen. It carries on from where the player is. */
export function PlayFullScreen({
  sheet,
  tempo,
  chartId,
  player,
  bar = 0,
  className,
  disabled,
  onOpen,
  children = <Maximize2 size={17} aria-hidden="true" />,
}: {
  sheet: DrumSheet;
  tempo?: number;
  chartId?: string;
  player: ScorePlayer;
  /** Where to begin when nothing is playing. */
  bar?: number;
  className?: string;
  disabled?: boolean;
  onOpen?: () => void;
  children?: ReactNode;
}) {
  const { id } = sheet;
  useEffect(
    () => offerToPlay({ id, chartId }, { sheet, tempo, player }),
    [id, chartId, sheet, tempo, player],
  );
  useEffect(() => preloadRoute(playPath({ id, chartId })), [id, chartId]);
  return (
    <button
      type="button"
      className={className}
      aria-label="Play full screen"
      title="Play full screen"
      disabled={disabled}
      onClick={() => {
        onOpen?.();
        const at = player.position();
        const start = { bar: at?.bar ?? bar, index: at?.index, playing: player.running };
        player.stop();
        openToPlay({ id, chartId }, start);
      }}
    >
      {children}
    </button>
  );
}
