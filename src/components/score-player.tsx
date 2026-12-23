'use client';

import {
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
import type { DrumSheet, Feel } from '@/lib/drums';
import {
  KIT_IDS,
  KIT_NAMES,
  PART_NAMES,
  type Part,
  type PlayerMemory,
} from '@/lib/playback/settings';
import { COUNT_IN_LABELS } from '@/lib/settings-catalogue';
import { AppLink } from './app-link';
import { symbols } from './music-symbols';
import { usePreferences } from './preferences';
import styles from './score-player.module.css';
import { Segmented } from './settings-controls';
import { MetronomeIcon } from './ui';
import { countedBeat, mixLabel, useSpaceToPlay, type ScorePlayer } from './use-score-player';
import { PlayProgress, usePlayReadout } from './score-progress';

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

/** Tap a first and a last bar: one tap starts again, the next one stretches to it. */
export function pickBars(range: readonly [number, number] | null, bar: number): [number, number] {
  if (!range || range[0] !== range[1] || range[0] === bar) return [bar, bar];
  return [Math.min(range[0], bar), Math.max(range[0], bar)];
}

/** The player's controls: one quiet row, with a panel above it when something is opened. */
export function ScorePlayerBar({
  player,
  sheet,
  panel,
  onPanel,
  links = true,
}: {
  player: ScorePlayer;
  sheet: DrumSheet;
  panel: PlayerPanel | null;
  onPanel: (panel: PlayerPanel | null) => void;
  /** Off where following a link would leave unsaved work behind. */
  links?: boolean;
}) {
  const { status, memory, range, climb } = player;
  const readout = usePlayReadout(player);
  const beat = countedBeat(sheet);
  const shown = Math.round((player.tempo * player.speedNow) / beat.quarters);
  const looping = memory.loop || !!climb;
  const mix = mixLabel(player.balance);
  const toggle = (id: PlayerPanel) => onPanel(panel === id ? null : id);
  const playing = player.running || status === 'loading';
  const root = useRef<HTMLDivElement>(null);
  useSpaceToPlay(player.toggle, root);
  useEscape(!!panel, () => onPanel(null), root);
  return (
    <div ref={root} className={styles.player} data-score-player="">
      {panel && (
        <div className={styles.panel} id="score-player-panel">
          {panel === 'tempo' && <TempoPanel player={player} sheet={sheet} />}
          {panel === 'loop' && <LoopPanel player={player} bars={sheet.bars.length} />}
          {panel === 'click' && <ClickPanel player={player} />}
          {panel === 'mix' && <MixPanel player={player} link={links} />}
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
          aria-expanded={panel === 'mix'}
          aria-controls="score-player-panel"
          aria-label={mix ? `Kit and mix, ${mix.long}` : 'Kit and mix'}
          title="Kit and mix"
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
          That kit couldn’t be downloaded, so the built-in one is playing.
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

function LoopPanel({ player, bars }: { player: ScorePlayer; bars: number }) {
  const { memory, range } = player;
  const value = range ? 'bars' : memory.loop ? 'all' : 'off';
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
              player.setRange([here, here]);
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
            max={range[1]}
            onChange={(from) => player.setRange([from, range[1]])}
          />
          <BarStep
            label="To bar"
            value={range[1]}
            min={range[0]}
            max={bars - 1}
            onChange={(to) => player.setRange([range[0], to])}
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
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
}) {
  return (
    <span className={styles.barStep} role="group" aria-label={label}>
      <span>{label}</span>
      <button
        type="button"
        aria-label={`${label}, earlier`}
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
      >
        <Minus size={16} />
      </button>
      <strong aria-live="polite">{value + 1}</strong>
      <button
        type="button"
        aria-label={`${label}, later`}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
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
  const { prefs, setPref } = usePreferences();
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
      <Slider
        label="Click volume"
        min={10}
        step={5}
        value={prefs.playback.clickVolume}
        display={`${prefs.playback.clickVolume}%`}
        onChange={(clickVolume) => setPref('playback', { ...prefs.playback, clickVolume })}
      />
    </>
  );
}

export function MixPanel({
  player,
  link = true,
}: {
  player: ScorePlayer;
  /** Off where following a link would leave unsaved work behind. */
  link?: boolean;
}) {
  const { prefs, setPref } = usePreferences();
  const { playback } = prefs;
  const { muted, solo } = player.balance;
  const flip = (list: readonly Part[], part: Part) =>
    list.includes(part) ? list.filter((p) => p !== part) : [...list, part];
  return (
    <>
      <div className={styles.kits} role="group" aria-label="Kit">
        {KIT_IDS.map((kit) => (
          <button
            key={kit}
            type="button"
            aria-pressed={playback.kit === kit}
            onClick={() => setPref('playback', { ...playback, kit })}
          >
            {KIT_NAMES[kit]}
          </button>
        ))}
      </div>
      <div className={styles.parts}>
        {player.parts.map((part) => {
          const silent = solo.length ? !solo.includes(part) : muted.includes(part);
          return (
            <div
              key={part}
              role="group"
              aria-label={PART_NAMES[part]}
              data-silent={silent || undefined}
            >
              <span>{PART_NAMES[part]}</span>
              <button
                type="button"
                aria-pressed={muted.includes(part)}
                aria-label={`Mute ${PART_NAMES[part]}`}
                onClick={() => player.setBalance({ muted: flip(muted, part), solo })}
              >
                Mute
              </button>
              <button
                type="button"
                aria-pressed={solo.includes(part)}
                aria-label={`Solo ${PART_NAMES[part]}`}
                onClick={() => player.setBalance({ muted, solo: flip(solo, part) })}
              >
                Solo
              </button>
            </div>
          );
        })}
      </div>
      <Slider
        label="Volume"
        value={playback.volume}
        step={5}
        display={`${playback.volume}%`}
        onChange={(volume) => setPref('playback', { ...playback, volume })}
      />
      {link && (
        <AppLink href="/settings/sounds" className={styles.more}>
          More drum sound settings
        </AppLink>
      )}
    </>
  );
}

/** Which panel is open, as a key for the sheet to animate its height by. */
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
