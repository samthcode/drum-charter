'use client';

import {
  Suspense,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { Minus, Pause, Play, Plus, Repeat, SlidersVertical, Square } from 'lucide-react';
import { restAt, restEnd, scoreName, type DrumSheet, type Feel } from '@/lib/drums';
import { flip, isPart, withMuted } from '@/lib/playback/mix';
import { STRIPS, type PlayerMemory } from '@/lib/playback/settings';
import { lazyView } from '@/lib/lazy-view';
import { COUNT_IN_LABELS } from '@/lib/settings-catalogue';
import { symbols } from './music-symbols';
import { usePreferences } from './preferences';
import styles from './score-player.module.css';
import { Segmented } from './settings-controls';
import { MetronomeIcon } from './ui';
import {
  countedBeat,
  meterPlayer,
  unmeterPlayer,
  useSpaceToPlay,
  type ScorePlayer,
} from './use-score-player';
import { useWorkspace } from './workspace';
import { PlayProgress, usePlayReadout } from './score-progress';

/** It needs to know every kit, which nothing else does before it plays. */
const MixerSheet = lazyView(() => import('./mixer').then((m) => m.MixerSheet));
export const readyMixer = () => void MixerSheet.preload().catch(() => undefined);

export type PlayerPanel = 'tempo' | 'loop' | 'click' | 'mix';

const SPEEDS = [0.5, 0.75, 1];
const FEELS: { value: Feel | 'written'; label: string }[] = [
  { value: 'written', label: 'Written' },
  { value: 'straight', label: 'Straight' },
  { value: 'swing-8', label: 'Swing' },
  { value: 'swing-16', label: 'Swing 16' },
];

export function BeatNote({ dotted }: { dotted: boolean }) {
  return (
    <svg
      className={styles.beatNote}
      viewBox={`-9 -35 ${dotted ? 28 : 19} 43`}
      fill="currentColor"
      aria-hidden="true"
    >
      <path d={symbols.noteQuarter} />
      {dotted && <path d={symbols.noteDot} transform="translate(15 0)" />}
    </svg>
  );
}

/** Tap a first and a last bar: one tap starts again, the next one stretches to it. Multi-bar rests
 * are picked as whole units so the loop range never splits an H-bar. */
export function pickBars(
  range: readonly [number, number] | null,
  bar: number,
  sheet?: Pick<DrumSheet, 'rests'>,
): [number, number] {
  const rest = sheet ? restAt(sheet, bar) : undefined;
  const unit: [number, number] = rest ? [rest.bar, rest.bar + rest.bars - 1] : [bar, bar];
  const single = range && (sheet ? restEnd(sheet, range[0]) : range[0]) === range[1];
  if (!range || !single || (unit[0] >= range[0] && unit[1] <= range[1])) return unit;
  return [Math.min(range[0], unit[0]), Math.max(range[1], unit[1])];
}

/** The player's controls: one quiet row, with a panel above it when something is opened. */
export function ScorePlayerBar({
  player,
  sheet,
  panel,
  onPanel,
}: {
  player: ScorePlayer;
  sheet: DrumSheet;
  panel: PlayerPanel | null;
  onPanel: (panel: PlayerPanel | null) => void;
}) {
  const { status, memory, range, climb } = player;
  const readout = usePlayReadout(player);
  const beat = countedBeat(sheet);
  const shown = Math.round((player.tempo * player.speedNow) / beat.quarters);
  const looping = memory.loop || !!climb;
  const mix = player.mixLabel;
  /** The mixer is a sheet of its own. */
  const opened = panel === 'mix' ? null : panel;
  const toggle = (id: PlayerPanel) => onPanel(panel === id ? null : id);
  const playing = player.running || status === 'loading';
  const root = useRef<HTMLDivElement>(null);
  useSpaceToPlay(player.toggle, root);
  useEscape(!!opened, () => onPanel(null), root);
  return (
    <div ref={root} className={styles.player}>
      {opened && (
        <div className={styles.panel} id="score-player-panel">
          {opened === 'tempo' && <TempoPanel player={player} sheet={sheet} />}
          {opened === 'loop' && <LoopPanel player={player} sheet={sheet} />}
          {opened === 'click' && <ClickPanel player={player} />}
        </div>
      )}
      <div className={styles.bar} role="group" aria-label="Playback">
        <PlayProgress player={player} />
        <button
          type="button"
          className={styles.play}
          data-play=""
          data-loading={status === 'loading' || undefined}
          aria-label={playing ? 'Pause' : 'Play'}
          title={playing ? 'Pause' : 'Play'}
          onClick={player.toggle}
        >
          {playing ? <Pause size={18} /> : <Play size={18} />}
        </button>
        <button
          type="button"
          className={styles.icon}
          aria-label="Stop"
          title="Stop"
          disabled={!player.active}
          onClick={player.stop}
        >
          <Square size={14} fill="currentColor" />
        </button>
        <button
          type="button"
          className={styles.tempo}
          aria-expanded={panel === 'tempo'}
          aria-controls="score-player-panel"
          aria-label={`Tempo ${shown} ${beat.name} a minute${player.speed !== 1 ? `, ${Math.round(player.speedNow * 100)}% speed` : ''}`}
          onClick={() => toggle('tempo')}
        >
          {readout.count !== undefined ? (
            <strong className={styles.count}>{readout.count || ' '}</strong>
          ) : (
            <>
              <strong>
                <BeatNote dotted={beat.dotted} /> {shown}
              </strong>
              <small>
                {player.active
                  ? `Bar ${readout.bar + 1}${readout.pass > 1 ? ` · ${readout.pass}×` : ''}`
                  : player.speed !== 1
                    ? `${Math.round(player.speed * 100)}% speed`
                    : 'Tempo'}
              </small>
            </>
          )}
        </button>
        <button
          type="button"
          className={styles.icon}
          data-on={looping || undefined}
          aria-expanded={panel === 'loop'}
          aria-controls="score-player-panel"
          aria-label={`Loop, ${!looping ? 'off' : range ? barsLabel(range) : 'whole score'}`}
          title="Loop"
          onClick={() => toggle('loop')}
        >
          <Repeat size={17} />
          {looping && range && (
            <span className={styles.badge} aria-hidden="true">
              {range[0] === range[1] ? range[0] + 1 : `${range[0] + 1}–${range[1] + 1}`}
            </span>
          )}
        </button>
        <button
          type="button"
          className={styles.icon}
          data-on={memory.click || undefined}
          aria-expanded={panel === 'click'}
          aria-controls="score-player-panel"
          aria-label={`Click and count-in, click ${memory.click ? 'on' : 'off'}`}
          title="Click and count-in"
          onClick={() => toggle('click')}
        >
          <MetronomeIcon size={18} />
        </button>
        <button
          type="button"
          className={styles.icon}
          data-on={mix ? true : undefined}
          aria-haspopup="dialog"
          aria-label={mix ? `Mixer, ${mix.long}` : 'Mixer'}
          title="Mixer"
          onPointerDown={readyMixer}
          onClick={() => toggle('mix')}
        >
          <SlidersVertical size={17} />
          {mix && (
            <span className={styles.badge} aria-hidden="true">
              {mix.short}
            </span>
          )}
        </button>
      </div>
      <span className="sr-only" role="status">
        {status === 'loading'
          ? 'Loading sounds'
          : status === 'counting'
            ? 'Counting in'
            : status === 'paused'
              ? 'Paused'
              : ''}
      </span>
      {player.fallback && (
        <p className={styles.note} role="status">
          That kit couldn’t be downloaded, so the drum machine is playing.
        </p>
      )}
    </div>
  );
}

const barsLabel = ([from, to]: readonly [number, number]) =>
  from === to ? `bar ${from + 1}` : `bars ${from + 1} to ${to + 1}`;

function Row({ label, long, children }: { label: string; long?: boolean; children: ReactNode }) {
  return (
    <div className={styles.row} data-long={long || undefined}>
      <span className={styles.label}>{label}</span>
      {children}
    </div>
  );
}

function Slider({
  label,
  value,
  min = 0,
  max = 100,
  step = 1,
  display,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  display: string;
  onChange: (next: number) => void;
}) {
  const id = useId();
  return (
    <div className={`${styles.slider} settings-range`}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={display}
        style={{ '--range-fill': `${((value - min) / (max - min)) * 100}%` } as CSSProperties}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <output htmlFor={id}>{display}</output>
    </div>
  );
}

export function TempoPanel({ player, sheet }: { player: ScorePlayer; sheet: DrumSheet }) {
  const { prefs, setPref } = usePreferences();
  const beat = countedBeat(sheet);
  const value = Math.round(player.tempo / beat.quarters);
  const set = (next: number) => player.setTempo(next * beat.quarters);
  const swings =
    player.feel === undefined
      ? sheet.expressions?.some((e) => e.kind === 'feel' && e.value !== 'straight')
      : player.feel !== 'straight';
  return (
    <>
      <div className={`${styles.stepper} settings-range`}>
        <button type="button" aria-label="Slower" onClick={() => set(value - 1)}>
          <Minus size={18} />
        </button>
        <input
          type="range"
          min={40}
          max={240}
          value={Math.max(40, Math.min(240, value))}
          aria-label="Tempo"
          aria-valuetext={`${value} ${beat.name} a minute`}
          style={
            {
              '--range-fill': `${((Math.max(40, Math.min(240, value)) - 40) / 200) * 100}%`,
            } as CSSProperties
          }
          onChange={(event) => set(Number(event.target.value))}
        />
        <button type="button" aria-label="Faster" onClick={() => set(value + 1)}>
          <Plus size={18} />
        </button>
        <output>
          <BeatNote dotted={beat.dotted} /> {value}
        </output>
      </div>
      <Row label="Speed">
        <Segmented
          label="Speed"
          value={player.speed}
          options={SPEEDS.map((s) => ({ value: s, label: `${s * 100}%` }))}
          onChange={player.setSpeed}
        />
      </Row>
      <Row label="Speed up 5%" long>
        <Segmented
          label="Speed up 5%"
          value={player.climb?.every ?? 0}
          options={[
            { value: 0, label: 'Off' },
            { value: 1, label: 'Each loop' },
            { value: 2, label: 'Every 2' },
            { value: 4, label: 'Every 4' },
          ]}
          onChange={(every) => player.setClimb(every ? { by: 0.05, every } : null)}
        />
      </Row>
      <Row label="Feel" long>
        <Segmented
          label="Feel"
          value={player.feel ?? 'written'}
          options={FEELS}
          onChange={(next) => player.setFeel(next === 'written' ? undefined : next)}
        />
      </Row>
      {swings && (
        <Slider
          label="Swing amount"
          min={50}
          max={75}
          value={prefs.playback.swing}
          display={swingLabel(prefs.playback.swing)}
          onChange={(swing) => setPref('playback', { ...prefs.playback, swing })}
        />
      )}
    </>
  );
}
export const swingLabel = (swing: number) =>
  swing === 50 ? 'Straight' : swing === 67 ? 'Triplet' : `${swing}%`;

function LoopPanel({ player, sheet }: { player: ScorePlayer; sheet: DrumSheet }) {
  const { memory, range } = player;
  const bars = sheet.bars.length;
  const value = range ? 'bars' : memory.loop ? 'all' : 'off';
  const maxFrom = range ? (restAt(sheet, range[1])?.bar ?? range[1]) : 0;
  const minTo = range ? restEnd(sheet, range[0]) : 0;
  return (
    <>
      <Row label="Loop">
        <Segmented
          label="Loop"
          value={value}
          options={[
            { value: 'off', label: 'Off' },
            { value: 'all', label: 'Whole score' },
            { value: 'bars', label: 'Bars' },
          ]}
          onChange={(next) => {
            if (next === 'bars') {
              const here = player.position()?.bar ?? 0;
              const rest = restAt(sheet, here);
              player.setRange(rest ? [rest.bar, rest.bar + rest.bars - 1] : [here, here]);
            } else player.setRange(null);
            player.remember({ loop: next !== 'off' });
          }}
        />
      </Row>
      {range ? (
        <div className={styles.bars}>
          <BarStep
            label="From bar"
            value={range[0]}
            min={0}
            max={maxFrom}
            onEarlier={() => {
              const prev = range[0] - 1;
              player.setRange([restAt(sheet, prev)?.bar ?? prev, range[1]]);
            }}
            onLater={() => player.setRange([restEnd(sheet, range[0]) + 1, range[1]])}
          />
          <BarStep
            label="To bar"
            value={range[1]}
            min={minTo}
            max={bars - 1}
            onEarlier={() => {
              const start = restAt(sheet, range[1])?.bar ?? range[1];
              player.setRange([range[0], start - 1]);
            }}
            onLater={() => player.setRange([range[0], restEnd(sheet, range[1] + 1)])}
          />
          <p className={styles.hint}>Or tap the first and last bar in the music.</p>
        </div>
      ) : null}
    </>
  );
}
function BarStep({
  label,
  value,
  min,
  max,
  onEarlier,
  onLater,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onEarlier: () => void;
  onLater: () => void;
}) {
  return (
    <span className={styles.barStep} role="group" aria-label={label}>
      <span>{label}</span>
      <button
        type="button"
        aria-label={`${label}, earlier`}
        disabled={value <= min}
        onClick={onEarlier}
      >
        <Minus size={16} />
      </button>
      <strong aria-live="polite">{value + 1}</strong>
      <button
        type="button"
        aria-label={`${label}, later`}
        disabled={value >= max}
        onClick={onLater}
      >
        <Plus size={16} />
      </button>
    </span>
  );
}

export function ClickPanel({
  player,
  countIn = true,
}: {
  player: ScorePlayer;
  /** Whether this player counts in at all. */
  countIn?: boolean;
}) {
  const { memory, remember } = player;
  return (
    <>
      <Row label="Click">
        <Segmented
          label="Click"
          value={!memory.click ? 'off' : memory.clickHalves ? 'halves' : 'beats'}
          options={[
            { value: 'off', label: 'Off' },
            { value: 'beats', label: 'Beats' },
            { value: 'halves', label: 'Half beats' },
          ]}
          onChange={(next) => remember({ click: next !== 'off', clickHalves: next === 'halves' })}
        />
      </Row>
      {countIn && (
        <Row label="Count-in" long>
          <Segmented<PlayerMemory['countIn']>
            label="Count-in"
            value={memory.countIn}
            options={(['none', 'call', '1bar', '2bars'] as const).map((value) => ({
              value,
              label: COUNT_IN_LABELS[value],
            }))}
            onChange={(countIn) => remember({ countIn })}
          />
        </Row>
      )}
    </>
  );
}

/** The mixer for one score, over whatever it is open in. Render it beside that sheet and not in it. */
export function ScoreMixer({
  player,
  sheet,
  onClose,
}: {
  player: ScorePlayer;
  sheet: DrumSheet;
  onClose: () => void;
}) {
  const { library } = useWorkspace();
  const { mixing, memory, solo, setSolo, parts } = player;
  const { owner, mix, change, now } = mixing;
  const song = owner.kind === 'song' && library.songs.find((s) => s.id === owner.id);
  return (
    <Suspense fallback={null}>
      <MixerSheet
        about={song ? song.title : scoreName(sheet)}
        control={mixing}
        strips={['click', 'drums', ...parts]}
        muted={[...mix.muted.filter(isPart), ...(memory.click ? [] : (['click'] as const))]}
        solo={solo}
        // A score is nothing but its drums, so they are only turned up and down together.
        canMute={(strip) => strip !== 'drums'}
        onMute={(strip, on) =>
          strip === 'click'
            ? player.remember({ click: !on })
            : change(withMuted(now(), strip, on, false))
        }
        onSolo={(strip) => setSolo(flip(STRIPS, solo, strip))}
        playing={player.running}
        meters={PLAYER_METERS}
        onPlay={player.toggle}
        onClose={onClose}
      />
    </Suspense>
  );
}
const PLAYER_METERS = { read: meterPlayer, close: unmeterPlayer };

/** Escape puts an open panel away. Only the next press closes what the player is in. */
function useEscape(open: boolean, close: () => void, within: RefObject<HTMLElement | null>) {
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const top = [...document.querySelectorAll('dialog[open]')].at(-1);
    if (event.key !== 'Escape' || !top?.contains(within.current)) return;
    event.preventDefault();
    event.stopPropagation();
    within.current!.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus();
    close();
  });
  useEffect(() => {
    if (!open) return;
    const listen = (event: KeyboardEvent) => onKey(event);
    window.addEventListener('keydown', listen, true);
    return () => window.removeEventListener('keydown', listen, true);
  }, [open]);
}

export function usePlayerPanel() {
  const [panel, setPanel] = useState<PlayerPanel | null>(null);
  return { panel, setPanel };
}
