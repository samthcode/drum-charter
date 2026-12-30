'use client';

import { useRef } from 'react';
import { LocateFixed, Pause, Play, RotateCcw, X } from 'lucide-react';
import { formatElapsed, meterAt, type FollowTimeline } from '@/lib/play-follow';
import { tempoText } from '@/lib/tempo-unit';
import { usePlayReadout, type PlayFollowState, type PlayReadoutStore } from './use-play-follow';

/**
 * The inset shelf's Play transport. One leading button keeps keyboard focus as it changes
 * between Play, Pause, Resume and Start again; the readout names the estimated section.
 * Narrow shelves (ReadingShelf's `data-fit`) drop the clock and "of N" first, then button
 * words, and only then shorten the section name.
 */
export function PlayTransport({
  follow,
  timeline,
  tempo,
  showBpm,
  recording = false,
  onPlay,
  onPause,
  onStop,
  onResume,
  onFromHere,
}: {
  follow: PlayFollowState & { readout: PlayReadoutStore };
  timeline: FollowTimeline | null;
  /** The song tempo as read, or empty without one. */
  tempo: string;
  /** Gig mode shows the tempo on the idle button, which replaces the count-in chip. */
  showBpm: boolean;
  /** Play works a recording, which needs no tempo and shows its own time above the chart. */
  recording?: boolean;
  onPlay: () => void;
  onPause: () => void;
  onStop: () => void;
  onResume: () => void;
  onFromHere: () => void;
}) {
  const { status, following } = follow;
  const readout = usePlayReadout(follow.readout);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const segment = timeline?.segments[readout.index];
  const here = timeline?.segments[readout.hereIndex]?.label ?? '';
  const meter = timeline && readout.bar !== null && meterAt(timeline, readout.index, readout.bar);
  const held = status === 'playing' && !following;
  const time = formatElapsed(readout.seconds);

  /** The secondary buttons remove themselves, so keep focus on the leading one. */
  function refocusAfter(action: () => void) {
    action();
    requestAnimationFrame(() => {
      if (primaryRef.current?.isConnected) primaryRef.current.focus({ preventScroll: true });
      // In Focus the idle transport hides with the shelf; the dock's focus toggle is next to it.
      else
        document.querySelector<HTMLElement>('[data-focus-toggle]')?.focus({ preventScroll: true });
    });
  }

  const phase = held ? 'held' : status;
  let primary: {
    label: string;
    icon: 'play' | 'pause' | 'cancel' | 'restart' | 'follow';
    word: string;
  };
  let onPrimary: () => void;
  let announcement: string;
  switch (phase) {
    case 'idle':
      primary = {
        label: `Play${showBpm && tempo ? ` ${tempo}` : ''}${timeline || recording ? '' : ' (needs a tempo)'}`,
        icon: 'play',
        word: '',
      };
      onPrimary = onPlay;
      announcement = '';
      break;
    case 'countin':
      primary = { label: 'Cancel count-in', icon: 'cancel', word: '' };
      onPrimary = onPause;
      announcement = 'Counting in';
      break;
    case 'held':
      // Its own icon, so it never reads as Play beside the From button.
      primary = { label: 'Follow the song', icon: 'follow', word: 'Follow' };
      onPrimary = onResume;
      announcement = 'Following paused';
      break;
    case 'playing':
      primary = { label: 'Pause', icon: 'pause', word: '' };
      onPrimary = onPause;
      announcement = 'Playing';
      break;
    case 'paused':
      primary = { label: 'Resume', icon: 'play', word: 'Resume' };
      onPrimary = onPlay;
      announcement = 'Paused';
      break;
    case 'ended':
      primary = { label: 'Play again from the start', icon: 'restart', word: '' };
      onPrimary = onPlay;
      announcement = 'End of song';
      break;
  }
  const Icon = {
    play: Play,
    pause: Pause,
    cancel: X,
    restart: RotateCcw,
    follow: LocateFixed,
  }[primary.icon];
  // A lyric-timed song plays without a BPM, so only a missing tempo shows "— BPM".
  const idleBpm = showBpm && (tempo || !timeline) ? tempo || '— BPM' : null;

  return (
    <span className="play-transport" data-status={phase}>
      <button
        ref={primaryRef}
        type="button"
        className="play-transport-primary"
        aria-label={primary.label}
        data-unavailable={status === 'idle' && !timeline && !recording ? true : undefined}
        onClick={onPrimary}
      >
        <Icon size={12} aria-hidden="true" />
        {status === 'idle' && (
          <>
            <span>Play</span>
            {idleBpm && (
              <span className="play-transport-bpm">
                <span className="play-transport-dot" aria-hidden="true">
                  ·
                </span>
                {idleBpm}
              </span>
            )}
          </>
        )}
        {primary.word && <span>{primary.word}</span>}
      </button>

      {status === 'countin' && (
        <span className="play-transport-readout">
          <span>Count-in</span>
          {readout.countBeat ? (
            <strong className="play-transport-beat">{readout.countBeat}</strong>
          ) : null}
        </span>
      )}
      {status === 'playing' && !held && segment && (
        <>
          {segment.fermata && readout.fermataProgress !== null && (
            <span
              className="play-transport-fermata-prog"
              style={{ width: `${readout.fermataProgress}%` }}
              aria-hidden="true"
            />
          )}
          <span className="play-transport-readout">
            <strong className="play-transport-name">{segment.label}</strong>
            {segment.fermata ? (
              <span className="play-transport-fermata-slot">
                <span
                  className="play-transport-fermata-layer"
                  data-hidden={readout.fermataCueBeat !== null ? 'true' : undefined}
                  aria-hidden={readout.fermataCueBeat !== null || undefined}
                >
                  <span className="play-transport-bar">
                    <span className="play-transport-dot" aria-hidden="true">
                      ·
                    </span>
                    {readout.fermataLeft !== null ? (
                      <>
                        <span className="play-transport-fermata-sec">
                          {readout.fermataLeft.toFixed(1)}s
                        </span>
                        <span className="play-transport-of"> left</span>
                      </>
                    ) : (
                      'Hold'
                    )}
                  </span>
                  <span className="play-transport-fermata-silent">Click off</span>
                </span>
                <span
                  className="play-transport-fermata-layer"
                  data-hidden={readout.fermataCueBeat === null ? 'true' : undefined}
                  aria-hidden={readout.fermataCueBeat === null || undefined}
                >
                  <span className="play-transport-bar">
                    <span className="play-transport-dot" aria-hidden="true">
                      ·
                    </span>
                    <span>Count-in </span>
                    <strong className="play-transport-beat">{readout.fermataCueBeat ?? 4}</strong>
                  </span>
                </span>
              </span>
            ) : (
              segment.bars !== null &&
              readout.bar !== null && (
                <span className="play-transport-bar">
                  <span className="play-transport-dot" aria-hidden="true">
                    ·
                  </span>
                  {segment.estimated && !segment.assumed && '~'}
                  <span className="play-transport-barword">bar </span>
                  {readout.bar}
                  {segment.assumed ? (
                    <>
                      <span aria-hidden="true"> of ?</span>
                      <span className="sr-only"> of an unknown count</span>
                    </>
                  ) : (
                    <span className="play-transport-of"> of {segment.bars}</span>
                  )}
                </span>
              )
            )}
          </span>
          {!segment.fermata && readout.liveTempo !== null && (
            <strong className="play-transport-live-bpm">{tempoText(readout.liveTempo)}</strong>
          )}
          {meter && <strong className="play-transport-meter">{meter}</strong>}
          {!recording && <span className="play-transport-time">{time}</span>}
        </>
      )}
      {held && (
        <>
          <button
            type="button"
            className="play-transport-secondary play-transport-from"
            aria-label={`Play from ${here}`}
            onClick={() => refocusAfter(onFromHere)}
          >
            <span className="play-transport-here">
              <span className="play-transport-word">From </span>
              {here}
            </span>
          </button>
          <button
            type="button"
            className="play-transport-secondary"
            aria-label="Pause"
            onClick={() => refocusAfter(onPause)}
          >
            <Pause size={11} aria-hidden="true" />
          </button>
        </>
      )}
      {status === 'paused' && (
        <>
          {segment && (
            <span className="play-transport-readout play-transport-quiet">
              <strong className="play-transport-name">{segment.label}</strong>
              {readout.bar !== null && (
                <span className="play-transport-bar">
                  <span className="play-transport-dot" aria-hidden="true">
                    ·
                  </span>
                  <span className="play-transport-barword">bar </span>
                  {readout.bar}
                </span>
              )}
            </span>
          )}
          <button
            type="button"
            className="play-transport-secondary"
            aria-label="Start again"
            onClick={() => refocusAfter(onStop)}
          >
            <RotateCcw size={11} aria-hidden="true" />
            <span className="play-transport-word">Start</span>
          </button>
        </>
      )}
      {status === 'ended' && (
        <>
          <span className="play-transport-readout">
            <strong>End</strong>
            {!recording && <span className="play-transport-time"> · {time}</span>}
          </span>
          <button
            type="button"
            className="play-transport-secondary"
            aria-label="Done, back to the start"
            onClick={() => refocusAfter(onStop)}
          >
            <span>Done</span>
          </button>
        </>
      )}
      <span className="sr-only" role="status">
        {announcement}
      </span>
    </span>
  );
}
