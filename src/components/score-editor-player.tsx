'use client';

import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { Pause, Play, Repeat, Repeat1, SlidersVertical, Square } from 'lucide-react';
import { restAt, type DrumSheet } from '@/lib/drums';
import type { Range } from '@/lib/drum-clipboard';
import { PillHeroButton } from './pill-dock';
import { BeatNote, ClickPanel, readyMixer, ScoreMixer, TempoPanel } from './score-player';
import styles from './score-player.module.css';
import { usePlayReadout } from './score-progress';
import { PillSheet } from './ui';
import { countedBeat, useScorePlayer, useSpaceToPlay, type PlaySession } from './use-score-player';

const LOOPS = ['off', 'all', 'here'] as const;

/** Plays the score as it is being written, from the bar on show. */
export function useEditorPlayer({
  sheet,
  chartId,
  tempo,
  bar,
  selected,
  onBar,
}: {
  sheet: DrumSheet;
  chartId?: string;
  tempo?: number;
  bar: number;
  /** The bars selected, if any are. */
  selected?: Range;
  /** The music came to another bar, or stopped, which leaves none. */
  onBar: (bar: number | null) => void;
}) {
  const [loop, setLoop] = useState<(typeof LOOPS)[number]>('all');
  const rest = restAt(sheet, bar);
  const here: Range = selected ?? (rest ? [rest.bar, rest.bar + rest.bars - 1] : [bar, bar]);
  const player = useScorePlayer({
    owner: `editor${useId()}`,
    sheet,
    chartId,
    tempo,
    // Writing is a matter of trying things out, so it answers at once.
    countIn: false,
    loop: { on: loop !== 'off', range: loop === 'here' ? here : undefined },
  });
  const readout = usePlayReadout(player);
  const playing = player.active ? readout.bar : null;
  const moved = useEffectEvent(onBar);
  useEffect(() => moved(playing), [playing]);
  return {
    ...player,
    toggle: () => (player.active ? player.toggle() : player.start(selected?.[0] ?? bar)),
    /** The bar being played. */
    bar: readout.bar,
    loop,
    loopName:
      loop === 'off'
        ? 'off'
        : loop === 'all'
          ? 'whole score'
          : selected
            ? 'selected bars'
            : rest
              ? 'this rest'
              : 'this bar',
    session: { ...player.session, loop: loop !== 'off', range: loop === 'here' ? here : null },
    /** Bars chosen elsewhere are not a choice here, so then the loop stays as it was. */
    adopt(next: PlaySession) {
      player.adopt({ ...next, range: null });
      const { range } = next;
      if (!next.loop) setLoop('off');
      else if (!range) setLoop('all');
      else if (range[0] === here[0] && range[1] === here[1]) setLoop('here');
    },
    nextLoop: () => setLoop(LOOPS[(LOOPS.indexOf(loop) + 1) % LOOPS.length]),
  };
}
type EditorPlayer = ReturnType<typeof useEditorPlayer>;

/** Stop, the tempo and the loop, shown while the score plays. */
export function EditorTransport({
  player,
  sheet,
  className,
  onOptions,
}: {
  player: EditorPlayer;
  sheet: DrumSheet;
  className: string;
  onOptions: () => void;
}) {
  const beat = countedBeat(sheet);
  const tempo = Math.round((player.tempo * player.speedNow) / beat.quarters);
  const mix = player.mixLabel;
  const LoopIcon = player.loop === 'here' ? Repeat1 : Repeat;
  return (
    <>
      <button
        type="button"
        className={className}
        aria-label="Stop"
        title="Stop"
        onClick={player.stop}
      >
        <Square size={14} fill="currentColor" />
      </button>
      <button
        type="button"
        className={className}
        aria-label={`Loop, ${player.loopName}`}
        title={`Loop: ${player.loopName}`}
        onClick={player.nextLoop}
      >
        <LoopIcon size={17} opacity={player.loop === 'off' ? 0.45 : 1} />
      </button>
      <button
        type="button"
        className={styles.readout}
        aria-haspopup="dialog"
        aria-label={`Playback options, ${tempo} ${beat.name} a minute${mix ? `, ${mix.long}` : ''}`}
        title="Playback options"
        onClick={onOptions}
      >
        <strong>
          <BeatNote dotted={beat.dotted} /> {tempo}
        </strong>
        {/* Too narrow on a phone for both. The bar tabs show the bar too. */}
        <small>
          {mix ? <span className={styles.mixed}>{mix.short}</span> : `Bar ${player.bar + 1}`}
        </small>
      </button>
    </>
  );
}

export function EditorPlayButton({
  player,
  className,
  disabled,
  onToggle,
}: {
  player: EditorPlayer;
  className: string;
  disabled: boolean;
  onToggle: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const playing = player.running || player.status === 'loading';
  useSpaceToPlay(() => !disabled && onToggle(), button);
  return (
    <button
      ref={button}
      type="button"
      className={`${className} ${styles.play}`}
      data-loading={player.status === 'loading' || undefined}
      aria-label={playing ? 'Pause' : 'Play'}
      title={playing ? 'Pause (Space)' : 'Play from this bar (Space)'}
      disabled={disabled}
      onClick={onToggle}
    >
      {playing ? <Pause size={18} /> : <Play size={18} />}
    </button>
  );
}

export function PlaybackSheet({
  player,
  sheet,
  close,
}: {
  player: EditorPlayer;
  sheet: DrumSheet;
  close: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [mixing, setMixing] = useState(false);
  useSpaceToPlay(player.toggle, root);
  return (
    <>
      <PillSheet
        title="Playback"
        closeLabel="Close playback options"
        onClose={close}
        headAction={
          <button
            type="button"
            className={styles.mixer}
            aria-haspopup="dialog"
            aria-label={player.mixLabel ? `Mixer, ${player.mixLabel.long}` : 'Mixer'}
            onPointerDown={readyMixer}
            onClick={() => setMixing(true)}
          >
            <SlidersVertical size={16} aria-hidden="true" />
            Mixer
            {player.mixLabel && <small aria-hidden="true">{player.mixLabel.short}</small>}
          </button>
        }
        actions={
          <PillHeroButton
            icon={player.running ? <Pause size={13} /> : <Play size={13} />}
            onClick={player.toggle}
          >
            {player.running ? 'Pause' : 'Play'}
          </PillHeroButton>
        }
      >
        <div ref={root} className={styles.options}>
          <section>
            <TempoPanel player={player} sheet={sheet} />
          </section>
          <section>
            <ClickPanel player={player} countIn={false} />
          </section>
        </div>
      </PillSheet>
      {mixing && <ScoreMixer player={player} sheet={sheet} onClose={() => setMixing(false)} />}
    </>
  );
}
