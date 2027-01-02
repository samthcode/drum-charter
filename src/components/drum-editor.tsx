'use client';

import {
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import {
  AudioLines,
  ChevronDown,
  ChevronsUpDown,
  ChevronLeft,
  ChevronRight,
  Check,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Keyboard,
  ListMusic,
  Video,
  Eraser,
  Focus,
  FoldHorizontal,
  FoldVertical,
  LockKeyhole,
  Minus,
  PanelBottom,
  PanelRight,
  Pencil,
  Plus,
  Redo2,
  RefreshCw,
  Repeat2,
  RotateCcw,
  Trash2,
  Undo2,
  UnfoldHorizontal,
  UnfoldVertical,
  Unlock,
} from 'lucide-react';
import { MOTION_EASE, prefersReducedMotion } from '@/lib/motion';
import {
  headOf,
  hasGrace,
  musicKey,
  strokeOf,
  graceSources,
  syncMusic,
  onGrid,
  writeOut,
  scoreRange,
  signAt,
  KIT,
  barMeter,
  capitalise,
  METRES,
  endOf,
  MULTI_BAR_REST_MAX,
  restAt,
  restEnd,
  standInName,
  groupingOf,
  signatureOf,
  PART_DIVISIONS,
  PART_LENGTH,
  PART_NAMES,
  SCORE_NAME_MAX,
  beatCells,
  beatLengths,
  cellHits,
  comparePoint,
  divisions,
  describeBeat,
  fitsGrid,
  gridStep,
  gridTick,
  joinBeat,
  splitBeat,
  describeSpan,
  joinedBars,
  polyrhythmBars,
  POLYRHYTHM_BARS_MAX,
  scoreBeats,
  type BeatCell,
  type BeatSpan,
  type Drum,
  type DrumBeat,
  type DrumHit,
  type DrumMeter,
  type Polyrhythm,
  type DrumSheet,
  type Point,
} from '@/lib/drums';
import {
  copyBars,
  copyBeats,
  copySteps,
  describeClipboard,
  hasHits,
  insertBars,
  orderedRange,
  pasteClipboard,
  copyCounts,
  FINE,
  pasteCounts,
  readDrumClipboard,
  scoreSteps,
  writeDrumClipboard,
  type Range,
} from '@/lib/drum-clipboard';
import {
  brushOf,
  brushSelection,
  clearSelection,
  fillSelection,
  gridSelection,
  hairpinSelection,
  hasSelectedHits,
  moveSelection,
  nameSelection,
  repeatSelection,
  selectedSteps,
  stepIndexOf,
  stretchOf,
  swellSelection,
  wholeSelection,
  type Lift,
  type Outcome,
  type Selection,
} from '@/lib/score-selection';
import {
  BRUSHES,
  brushHits,
  describeBrush,
  paintHit,
  toggleBrush,
  type Brush,
  type BrushChoice,
} from '@/lib/drum-brush';
import { handStrokes, setHands, stick, swapHands, type Hand } from '@/lib/sticking';
import {
  beatAt,
  nearestStep,
  newPolyrhythm,
  otherHits,
  spanBetween,
  spanEnds,
  spanFits,
  stepTimes,
  type Ghost,
} from '@/lib/polyrhythm-edit';
import { polyrhythmName } from '@/lib/polyrhythm-notation';
import { placeStaveLabels } from '@/lib/stave-labels';
import {
  beatPadHalfOpenTransform,
  beatPadHitKey,
  beatPadMarkTransform,
  FOCUS_REACH_ABOVE,
  focusGraceShift,
  focusHitCells,
  layoutBeatPad,
  PAD_SPACES,
  PAD_TOP,
} from '@/lib/beat-pad-layout';
import { NON_PAD_DRUMS, PAD_DRUMS, slimPages } from '@/lib/drum-editor-layout';
import { pluralize } from '@/lib/format';
import { LOST_MARKS, losesMarks } from '@/lib/lost-marks';
import { changeMetre, plainChange, type MetreChange } from '@/lib/metre-change';
import { guardDraftNavigation, usePlayingPath } from '@/lib/navigation';
import { onPageLeave } from '@/lib/page-leave';
import { PillActionGroup, PillHeroButton } from './pill-dock';
import { usePreferences } from './preferences';
import { PillSheet, type PillSheetHandle } from './ui';
import {
  beatLeft,
  computeBarLayout,
  computeBarsLayout,
  DrumBar,
  staveInk,
  staveNotes,
  type StaveNote,
} from './drum-stave';
import {
  CoveredBeats,
  LABEL_HEIGHT,
  labelWidth,
  StaveLayers,
  StepCounts,
  useWindowZoom,
  type LayerAction,
} from './polyrhythm-controls';
import { GraceGroup, graceSlur } from './drum-curves';
import { PhraseTools } from './drum-directions';
import { HitTools } from './drum-hit-tools';
import { BrushTools, HandButtons, MarkButtons } from './brush-tools';
import { BarTab, drumFamily, RangeTools, RestBarIcon, type RangeAction } from './score-bars';
import {
  addOrConvertRest,
  editorBarUnits,
  makeMultiBarRest,
  resizeMultiBarRest,
  REST_QUICK_COUNTS,
  writeOutMultiBarRest,
} from '@/lib/score-rests';
import { StickingTools } from './sticking-tools';
import { MetreSheet } from './metre-sheet';
import { ShortcutsSheet } from './shortcuts-sheet';
import {
  EditorPlayButton,
  EditorTransport,
  PlaybackSheet,
  useEditorPlayer,
} from './score-editor-player';
import { PlayFullScreen } from './play-full-screen';
import {
  addBlank,
  barsTogether,
  deleteBars,
  settleRepeat,
  type RepeatPlan,
} from '@/lib/score-repeats';
import { ScoreRepeats } from './score-repeats';
import { StavePlayhead } from './score-stage';
import { ScoreRecording } from './use-reference-media';
import reference from './reference-media.module.css';
import { useAudition } from './use-score-player';
import { GroupingSelect } from './meter-grouping';
import { symbols } from './music-symbols';
import { ActionMenu } from './action-menu';
import { HOLD_MS, HOLD_SLOP } from './use-claim-touch';
import styles from './drum-editor.module.css';

/** Names for each grid, by the span it divides: a simple beat, a compound beat or an eighth. */
const GRIDS: Record<number, Record<number, string>> = {
  48: {
    1: '1/4',
    2: '1/8',
    4: '1/16',
    3: 'Triplets',
    6: 'Sextuplets',
    8: '1/32',
    5: 'Quintuplets',
    7: 'Septuplets',
  },
  72: { 3: '1/8', 6: '1/16', 12: '1/32', 2: 'Duplet', 4: 'Quadruplet' },
  24: { 1: '1/8', 2: '1/16', 4: '1/32', 3: '1/16 triplets', 6: '1/32 sextuplets' },
};
/** Spoken counts for a beat's steps after its number. */
const HINTS: Record<number, Record<number, string>> = {
  48: {
    1: '',
    2: '&',
    4: 'e & a',
    3: 'trip let',
    6: 'la li & la li',
    8: 'ta e ta & ta a ta',
    5: 'ka ta ki ta',
    7: 'ka di mi ta ki ta',
  },
  72: { 3: '& a', 6: 'ta & ta a ta', 12: '· ta · & · ta · a · ta ·', 2: '&', 4: 'e & a' },
};
const isTuplet = (n: number, span: number) =>
  span === 72 ? n === 2 || n === 4 : n === 3 || n === 5 || n === 6 || n === 7;
const ROW_CYMBALS: readonly Drum[] = ['crash', 'hat', 'open', 'ride', 'pedal'];
const ROW_SHELLS: readonly Drum[] = ['high', 'mid', 'snare', 'floor', 'kick'];
/** Pitch-ordered 2×5 legend for side-kit mode, paired top-to-bottom along the stave lines. */
const SIDE_KIT_DRUMS: readonly Drum[] = [
  'crash',
  'hat',
  'open',
  'ride',
  'high',
  'mid',
  'snare',
  'floor',
  'kick',
  'pedal',
];
const EXTRAS: Drum[] = [
  'cowbell',
  'hat',
  'crash2',
  'china',
  'splash',
  'bell',
  'floor2',
  'snare',
  'kick2',
  'kick',
];
/** Letters that enter a drum at the cursor. */
const KEY_DRUMS: Record<string, Drum> = {
  h: 'hat',
  o: 'open',
  p: 'pedal',
  s: 'snare',
  k: 'kick',
  t: 'high',
  y: 'mid',
  f: 'floor',
  r: 'ride',
  b: 'bell',
  c: 'crash',
};
const KEY_BRUSHES: Record<string, BrushChoice['id']> = { a: 'accent', g: 'ghost', m: 'marcato' };
const SLIM_PAGES = slimPages(NON_PAD_DRUMS);
const KIT_MODE_KEY = 'drumcharter:drum-editor-kit:v1';
const KIT_SLIM_KEY = 'drumcharter:drum-editor-kit-slim:v1';
function readSetting(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
/** Only an explicit tap writes, so focus and landscape overrides never replace the choice. */
function writeSetting(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage failures in private browsing.
  }
}
const PHONE_VIDEO_QUERY =
  '(width < 520px) and (height >= 420px), (width < 740px) and (height > 520px)';
const LANDSCAPE_QUERY = '(min-width: 600px) and (max-height: 520px)';
type PadSound = { drum: Drum; technique?: 'half-open' };
type LaneOption = PadSound & { label: string };
type Lane = readonly LaneOption[];
type LaneChoices = Partial<Record<Drum, LaneOption>>;
// The space above the ledger line now accepts Crash 2 or Splash directly.
// Both are still available in the slim kit.
const PAD_TARGETS: Drum[] = [...PAD_DRUMS, 'crash2'];
const LANE_ANCHORS: Lane[] = [
  [
    { drum: 'crash2', label: 'C2' },
    { drum: 'splash', label: 'SP' },
  ],
  [
    { drum: 'crash', label: 'CR' },
    { drum: 'china', label: 'CH' },
  ],
  [
    { drum: 'hat', label: 'HH' },
    { drum: 'open', label: 'OH' },
    { drum: 'hat', label: '½H', technique: 'half-open' },
  ],
  [
    { drum: 'ride', label: 'RD' },
    { drum: 'bell', label: 'RB' },
  ],
  [
    { drum: 'high', label: 'HT' },
    { drum: 'cowbell', label: 'CB' },
  ],
  [{ drum: 'snare', label: 'SN' }],
  [{ drum: 'floor', label: 'FT' }],
  [{ drum: 'kick', label: 'KK' }],
  [{ drum: 'pedal', label: 'HP' }],
];

function soundName(sound: PadSound) {
  return sound.technique ? 'Half-open hi-hat' : KIT[sound.drum].name;
}

function soundBrush(sound: PadSound, brush: Brush): Brush {
  return sound.technique && brush.technique !== 'bark'
    ? { ...brush, technique: sound.technique }
    : brush;
}

function LaneSwitch({
  lane,
  current,
  labelTop,
  onChange,
}: {
  lane: Lane;
  labelTop: number;
  current: LaneOption;
  onChange: (base: Drum, choice: LaneOption) => void;
}) {
  const next = lane[(lane.indexOf(current) + 1) % lane.length];
  const label = `${soundName(current)} · switch to ${soundName(next)}`;
  return (
    <button
      type="button"
      className={styles.laneSwitch}
      aria-label={label}
      title={label}
      data-changed={current !== lane[0] || undefined}
      onClick={() => onChange(lane[0].drum, next)}
    >
      <span style={{ top: labelTop * 100 + '%' }}>
        <ChevronsUpDown size={9} aria-hidden="true" />
        {current.label}
      </span>
    </button>
  );
}

const FUNDAMENTAL: ReadonlySet<Drum> = new Set(['hat', 'snare', 'kick']);
const RIBBON_VIEWBOX_HEIGHT = 44;

/** The spoken count at a tick: `1 e & a`, `1 ta e ta` for 32nds, `1 trip let`,
 * `1 la li & la li`, `1 ta & ta a ta` in compound time, `ka ta ki ta` for fives.
 * Rarer steps read `·`. */
function count(beat: number, tick: number, length: number, cell: BeatCell) {
  if (!tick) return String(beat + 1);
  const { start, length: span, division: n } = cell;
  if (span === length && (n === 5 || n === 7 || (length === 72 && (n === 2 || n === 4))))
    return HINTS[length][n].split(' ')[gridStep(tick - start, span, n) - 1];
  if (length === 72) return tick % 24 ? (tick % 12 ? '·' : 'ta') : ['&', 'a'][tick / 24 - 1];
  if (span === 48 && n === 3) return ['trip', 'let'][tick / 16 - 1];
  if ((span === 48 && n === 6) || (span === 24 && n === 3))
    return { 8: 'la', 16: 'li', 24: '&', 32: 'la', 40: 'li' }[tick] ?? '·';
  return { 12: 'e', 24: '&', 36: 'a' }[tick] ?? (tick % 6 ? '·' : 'ta');
}
/** Name an eighth by its place in the beat. */
const partName = (part: number) => `${PART_NAMES[part]} quaver`;

/** A beamed pair with one beam per flag, or a numeral for a tuplet. */
function BeamedPair({ beams }: { beams: number }) {
  const scale = beams > 1 ? 0.72 : 0.76;
  return (
    <svg width="21" height="18" viewBox="-8 -24 30 32" fill="currentColor" aria-hidden="true">
      <line x1="4.2" y1="0" x2="4.2" y2="-20" stroke="currentColor" strokeWidth="1.5" />
      <line x1="15.2" y1="0" x2="15.2" y2="-20" stroke="currentColor" strokeWidth="1.5" />
      {Array.from({ length: beams }, (_, i) => (
        <line
          key={i}
          x1="3.45"
          y1={-19.6 + i * 4.4}
          x2="15.95"
          y2={-19.6 + i * 4.4}
          stroke="currentColor"
          strokeWidth={beams > 2 ? 2.4 : 2.8}
        />
      ))}
      <path d={symbols.black} transform={`scale(${scale})`} />
      <path d={symbols.black} transform={`translate(11 0) scale(${scale})`} />
    </svg>
  );
}

/** Toolbar glyph for an n-step grid over `span` ticks. */
function RhythmGlyph({ division, span }: { division: number; span: number }) {
  if (isTuplet(division, span)) {
    return (
      <svg width="14" height="16" viewBox="-8 -17 16 19" fill="currentColor" aria-hidden="true">
        <path d={symbols[`t${division}` as 't3']} />
      </svg>
    );
  }
  const step = span / division;
  if (division === 1) {
    return (
      <svg width="16" height="18" viewBox="-8 -24 20 32" fill="currentColor" aria-hidden="true">
        <line x1="4.8" y1="0" x2="4.8" y2="-20" stroke="currentColor" strokeWidth="1.6" />
        {step === 24 && <path d={symbols.up8} transform="translate(4.25 -20) scale(.7)" />}
        <path d={symbols.black} transform="scale(.82)" />
      </svg>
    );
  }
  return <BeamedPair beams={step === 24 ? 1 : step === 12 ? 2 : 3} />;
}

/** Shows whether the beat is split into eighths: one box, or two apart. */
function SplitGlyph({ split }: { split: boolean }) {
  const box = { stroke: 'currentColor', strokeWidth: 1.5, y: 2.5, height: 10, rx: 1.6 };
  return (
    <svg width="17" height="15" viewBox="0 0 17 15" fill="none" aria-hidden="true">
      {split ? (
        <>
          <rect {...box} x="0.75" width="6.6" />
          <rect {...box} x="9.65" width="6.6" />
          <path d="M8.5 0.4v1.4M8.5 13.2v1.4" stroke="currentColor" strokeWidth="1.3" />
        </>
      ) : (
        <>
          <rect {...box} x="0.75" width="15.5" rx="2.2" />
          <path d="M8.5 0.5v14" stroke="currentColor" strokeWidth="1.3" strokeDasharray="1.8 1.6" />
        </>
      )}
    </svg>
  );
}

/** Less common whole-beat grids. The trigger shows the chosen one in place of the ellipsis. */
function MoreRhythms({
  options,
  active,
  span,
  onPick,
  triggerRef,
}: {
  options: number[];
  active: number;
  span: number;
  onPick: (n: number) => void;
  triggerRef: (node: HTMLButtonElement | null) => void;
}) {
  const chosen = options.includes(active);
  return (
    <ActionMenu
      label={chosen ? `More rhythms · ${GRIDS[span][active]}` : 'More rhythms'}
      className={styles.moreRhythmsSlot}
      triggerClassName={`${styles.moreRhythms} ${chosen ? styles.moreChosen : ''}`}
      panelClassName={styles.rhythmMenu}
      minWidth={212}
      triggerRef={chosen ? triggerRef : undefined}
      trigger={
        chosen ? (
          <RhythmGlyph division={active} span={span} />
        ) : (
          <span className={styles.moreDots} aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        )
      }
      groups={[
        {
          items: options.map((n) => ({
            label: GRIDS[span][n],
            description: `1 ${HINTS[span][n]}`,
            checked: n === active,
            icon: (
              <span className={styles.rhythmItemGlyph}>
                <RhythmGlyph division={n} span={span} />
              </span>
            ),
            onClick: () => onPick(n),
          })),
        },
      ]}
    />
  );
}

/** Small family-tinted SMuFL notehead glyph used on the Fill tool and side-kit legend. */
function MiniNotehead({ drum }: { drum: Drum }) {
  return (
    <svg
      className={styles.miniHead}
      width="13"
      height="13"
      viewBox="-10 -9 20 18"
      aria-hidden="true"
    >
      {KIT[drum].y <= -1 && (
        <line
          x1="-9"
          y1={KIT[drum].y === -1 ? 0 : 5}
          x2="9"
          y2={KIT[drum].y === -1 ? 0 : 5}
          stroke="currentColor"
          strokeOpacity="0.8"
          strokeWidth="1.5"
        />
      )}
      <path d={symbols[KIT[drum].head]} fill="currentColor" />
    </svg>
  );
}

type Position = PadSound & { step: number };
/** How the pad's notes arrive: sliding between beats or eighths, or zooming as a beat splits or joins. */
type Motion = 'forward' | 'back' | 'split' | 'join';

function PadNotice({
  text,
  event,
  tone,
  onDismiss,
}: {
  text: string;
  event?: { text: string };
  tone?: string;
  onDismiss: (message: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const lastHint = useRef('');
  useLayoutEffect(() => {
    const chip = ref.current!;
    // A copy or warning can temporarily replace a selection hint. When it
    // expires, don't announce the same hint all over again.
    const repeated = !event && lastHint.current === text;
    if (!event) lastHint.current = text;
    // Keep the live region mounted and empty between messages, so assistive
    // technology can observe the text change even on the first notice.
    chip.textContent = repeated ? '' : text;
    if (!chip.textContent) return;
    const dismiss = () => {
      chip.textContent = '';
      if (tone === 'alert') onDismiss('');
    };
    // Keep the message visible when the title has scrolled off a short screen.
    const body = chip.closest('.pill-sheet-body');
    const keepVisible = () => {
      if (!body) return;
      chip.style.translate = '';
      const bounds = body.getBoundingClientRect();
      const rect = chip.getBoundingClientRect();
      const dy = Math.max(bounds.top + 4 - rect.top, Math.min(0, bounds.bottom - 4 - rect.bottom));
      if (dy) chip.style.translate = `0 ${dy}px`;
    };
    keepVisible();
    body?.addEventListener('scroll', keepVisible);
    const area = chip.closest('dialog');
    // Leave the DOM alone while a touch becomes a click. A drag or a pad
    // gesture can also create a new notice on release, before that click.
    const armDismiss = () =>
      area?.addEventListener('click', dismiss, { capture: true, once: true });
    area?.addEventListener('pointerdown', armDismiss);
    const timer = window.setTimeout(dismiss, tone === 'alert' ? 4000 : 2300);
    return () => {
      clearTimeout(timer);
      body?.removeEventListener('scroll', keepVisible);
      area?.removeEventListener('pointerdown', armDismiss);
      area?.removeEventListener('click', dismiss, true);
    };
  }, [text, event, tone, onDismiss]);
  return <div ref={ref} role="status" className={styles.statusChip} data-tone={tone} />;
}

/** How long a finger rests on a note to open it in Focus. */
const NOTE_HOLD_MS = 450;
/** Enlarged beat (or one eighth of a split beat) for direct touch entry, paired with
 * stave-lane anchors, detached counts. */
function BeatPad({
  beat,
  cell,
  scopeKey,
  motion,
  index,
  length,
  step,
  lit,
  lanes = true,
  laneChoices,
  onLaneChange,
  locked,
  empty,
  activeDrums,
  layoutKey,
  onStep,
  onStepRange,
  onHit,
  rail,
  focus,
  onFocusHit,
  onGrace,
  onDragGrace,
  counter,
  ghosts,
}: {
  /** Set for a polyrhythm, whose steps run true from `inset` pixels in, across its barlines. */
  counter?: { inset: number; barlines: number[] };
  /** What the other layers play meanwhile. */
  ghosts: readonly Ghost[];
  onDragGrace: (hit?: DrumHit) => void;
  focus?: DrumHit;
  onFocusHit: (hit: DrumHit) => void;
  onGrace: (hit: DrumHit, d?: Drum) => void;
  beat: DrumBeat;
  cell: BeatCell;
  scopeKey: string;
  motion?: Motion;
  index: number;
  length: number;
  /** The step new hits go to, where that is on this pad. */
  step?: number;
  /** The selected steps of this pad. */
  lit?: Range;
  /** Whether the names of the drums stand beside it. */
  lanes?: boolean;
  laneChoices: LaneChoices;
  onLaneChange: (base: Drum, choice: LaneOption) => void;
  locked?: PadSound;
  empty: boolean;
  activeDrums: ReadonlySet<Drum>;
  layoutKey: string;
  onStep: (step: number) => void;
  onStepRange: (from: number, to: number) => void;
  onHit: (p: Position) => void;
  rail?: ReactNode;
}) {
  const [hover, setHover] = useState<Position | null>(null);
  const pointer = useRef<number | null>(null);
  const padRef = useRef<HTMLDivElement>(null);
  const [padSize, setPadSize] = useState({ width: 280, height: 185 });
  useLayoutEffect(() => {
    const el = padRef.current;
    if (!el) return;
    const measure = () => {
      if (el.closest('[data-closing="true"]')) return;
      const width = el.clientWidth;
      const height = el.clientHeight;
      if (width > 0 && height > 0) {
        setPadSize((prev) =>
          Math.abs(prev.width - width) < 0.5 && Math.abs(prev.height - height) < 0.5
            ? prev
            : { width, height },
        );
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [layoutKey]);
  function cancelPointer(e: PointerEvent<HTMLDivElement>) {
    if (pointer.current !== e.pointerId) return;
    pointer.current = null;
    clearTimeout(hold.current);
    if (gracePointer.current) onDragGrace();
    gracePointer.current = null;
    setDragTo(undefined);
    setHover(null);
  }
  const n = cell.division;
  const hits = useMemo(
    () =>
      cellHits(beat, { start: cell.start, length: cell.length }).filter(
        (h) => !focus || h.tick === focus.tick,
      ),
    [beat, cell.start, cell.length, focus],
  );
  // On a new beat or eighth, the notes, selection plate and counts slide in from the side the
  // selection moved to, or zoom towards or away from the eighth as a beat splits or joins.
  const layerRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLSpanElement>(null);
  const stepsRef = useRef<HTMLDivElement>(null);
  const lastScope = useRef({ key: scopeKey, part: cell.part });
  useLayoutEffect(() => {
    const last = lastScope.current;
    lastScope.current = { key: scopeKey, part: cell.part };
    if (last.key === scopeKey || !motion) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const zoom = motion === 'split' || motion === 'join';
    const part = motion === 'join' ? last.part : cell.part;
    const origin = `${(((part ?? 0) + 0.5) * PART_LENGTH * 100) / length}% 50%`;
    const from = zoom
      ? `scale(${motion === 'split' ? 0.86 : 1.12})`
      : `translateX(${motion === 'back' ? -18 : 18}px)`;
    for (const el of [layerRef.current, cursorRef.current, stepsRef.current]) {
      const transformOrigin = el === cursorRef.current ? '50% 50%' : origin;
      el?.animate(
        [
          { opacity: 0, transform: from, transformOrigin },
          { opacity: 1, transform: 'none', transformOrigin },
        ],
        { duration: zoom ? 280 : 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      );
    }
  }, [scopeKey, motion, cell.part, length]);
  const [firstStep, lastStep] = lit ?? [step, step];
  const hold = useRef(0);
  const inset = counter?.inset ?? 0;
  // Each step's column starts a little before its note, but never beyond halfway to the last.
  const stepWidth = (padSize.width - inset) / n;
  const lead = Math.min(inset, stepWidth / 2);
  const columnStart = (i: number) =>
    i === 0 ? '0%' : i === n ? '100%' : `(${inset - lead}px + (100% - ${inset}px) * ${i / n})`;
  /** The step in the column under a point `x` pixels into the pad. */
  const stepUnder = (x: number, width: number) =>
    Math.max(0, Math.min(n - 1, Math.floor(((x - inset + lead) / (width - inset)) * n)));
  const stepDrag = useRangeDrag({
    at: (x) => {
      const row = stepsRef.current?.getBoundingClientRect();
      if (!row) return step ?? 0;
      return stepUnder(x - row.left, row.width);
    },
    onRange: onStepRange,
  });
  const tickAt = (i: number) => cell.start + gridTick(i, cell.length, n);
  const where = cell.part === undefined ? '' : `, ${partName(cell.part)},`;
  // Keep one staff scale through the crash guide. The input pad reserves
  // half a space above Crash 2 and below the pedal for the outer labels.
  const topLine = focus ? PAD_TOP : 2;
  const space = padSize.height / PAD_SPACES;
  const percent = (units: number) => (units / PAD_SPACES) * 100 + '%';
  const padTop = (y: number) => percent(topLine + y);
  const cy = (d: Drum) => padTop(KIT[d].y);
  const offset = (from: Drum, to: number, width: number) =>
    ((to - KIT[from].y) * space * 22) / width;
  const staffY = (fraction: number) => fraction * PAD_SPACES - topLine;
  function position(e: PointerEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    if (x < 0 || x >= 1 || y < 0 || y >= 1) return null;
    const target = staffY(y);
    const distance = (d: Drum) => Math.abs(KIT[d].y - target);
    const note = document
      .elementFromPoint(e.clientX, e.clientY)
      ?.closest<SVGElement>('[data-note]');
    const exact = hits.find((h) => note?.dataset.note === h.drum + h.tick);
    if (!locked && exact)
      return { step: gridStep(exact.tick - cell.start, cell.length, n), drum: exact.drum };
    const under = stepUnder(e.clientX - r.left, r.width);
    const existing = hits
      .filter((h) => h.tick === tickAt(under) && distance(h.drum) < 0.28)
      .sort((a, b) => distance(a.drum) - distance(b.drum))[0];
    if (locked) return { step: under, ...locked };
    if (existing) return { step: under, drum: existing.drum };
    const base = PAD_TARGETS.reduce((best, d) => (distance(d) < distance(best) ? d : best));
    return { step: under, ...(laneChoices[base] ?? { drum: base }) };
  }
  /** Where a share of the shown time stands. A beat centres each step in its column, so what
   * falls after the last step closes up towards the edge. */
  function across(at: number) {
    if (counter) return `calc(${inset}px + (100% - ${inset}px) * ${at})`;
    const last = 1 - 1 / n;
    return (at <= last ? at + 0.5 / n : last + 0.5 / n + (at - last) / 2) * 100 + '%';
  }
  const cx = (i: number) => across(i / n);
  const hitLayouts = useMemo(
    () =>
      layoutBeatPad(
        hits,
        focus ? 1 : n,
        padSize.width - (focus ? 0 : inset),
        padSize.height,
        !!focus,
        cell.start,
      ),
    [hits, n, padSize.width, padSize.height, focus, cell.start, inset],
  );
  const focusShift = focus ? focusGraceShift(hitLayouts.values(), padSize.width) : 0;
  function headPosition({ tick, drum }: DrumHit) {
    const centre = focus ? '50%' : cx(gridStep(tick - cell.start, cell.length, n));
    const layout = hitLayouts.get(beatPadHitKey(tick, drum));
    const dx = (layout?.dx ?? 0) + focusShift;
    const left =
      dx === 0 ? centre : `calc(${centre} ${dx > 0 ? '+' : '-'} ${Math.abs(dx).toFixed(2)}px)`;
    return {
      size: layout?.width ?? 28,
      accent: layout?.accent ?? 'above',
      halfBelow: layout?.halfBelow ?? false,
      style: {
        left,
        top: cy(drum),
        width: layout ? `${layout.width.toFixed(2)}px` : undefined,
      },
    };
  }
  const gracePointer = useRef<{ hit: DrumHit; x: number; y: number } | null>(null);
  const [dragTo, setDragTo] = useState<{ hit: DrumHit; drum: Drum }>();
  function destination(e: PointerEvent<HTMLDivElement>, hit: DrumHit) {
    const sources = [...graceSources, hit.drum];
    const key = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-drum]')
      ?.dataset.drum as Drum | undefined;
    if (key) return sources.includes(key) ? key : undefined;
    const r = e.currentTarget.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      return;
    const y = staffY((e.clientY - r.top) / r.height);
    const nearest = sources.reduce((best, d) =>
      Math.abs(KIT[d].y - y) < Math.abs(KIT[best].y - y) ? d : best,
    );
    if (Math.abs(KIT[nearest].y - y) <= 0.52) return nearest;
  }
  return (
    <>
      {lanes && (
        <div className={styles.lanes}>
          {LANE_ANCHORS.map((lane, i) => {
            // Focus has no switches and only needs the original space labels.
            const base = lane[0];
            const y = KIT[base.drum].y;
            if (focus && (y < -0.5 || Number.isInteger(y))) return null;
            const selectable = !focus && lane.length > 1;
            // Share the first three spaces between the five switches without
            // moving the corresponding noteheads or their tap positions.
            const height = selectable ? 3 / 5 : 1;
            const start = selectable ? i * height : topLine + y - 0.5;
            const current = laneChoices[base.drum] ?? base;
            const lit = lane.some(({ drum }) =>
              dragTo ? dragTo.drum === drum : hover ? hover.drum === drum : activeDrums.has(drum),
            );
            return (
              <div
                key={base.drum}
                className={styles.laneTag}
                data-lit={lit || undefined}
                style={{ top: percent(start), height: percent(height) }}
              >
                {selectable ? (
                  <LaneSwitch
                    lane={lane}
                    current={current}
                    labelTop={(topLine + y - start) / height}
                    onChange={onLaneChange}
                  />
                ) : (
                  <span aria-hidden="true">{focus ? base.label : current.label}</span>
                )}
              </div>
            );
          })}
        </div>
      )}
      <div className={styles.padCol}>
        <div
          ref={padRef}
          className={styles.pad}
          data-sheet-gesture="pad"
          aria-hidden="true"
          // Make the pad a click target too. Otherwise touch browsers can retarget
          // an accurate pointer tap to an adjacent tool.
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0 || pointer.current !== null) return;
            const node = (e.target as Element).closest<SVGElement>('[data-note]');
            const h = hits.find((h) => h.drum + h.tick === node?.dataset.note);
            const onGraceNote = h && (e.target as Element).closest('[data-grace]');
            // In Focus the note targets take their own clicks.
            if (focus && !onGraceNote) return;
            pointer.current = e.pointerId;
            e.currentTarget.setPointerCapture(e.pointerId);
            if (onGraceNote) {
              // WebKit otherwise selects the intervening labels when dragging to the kit.
              e.preventDefault();
              gracePointer.current = { hit: h, x: e.clientX, y: e.clientY };
            } else {
              setHover(position(e));
              // Holding a note opens it. Anything else waits for the finger to lift.
              const { currentTarget, pointerId } = e;
              if (h && !locked)
                hold.current = window.setTimeout(() => {
                  if (!padRef.current || pointer.current !== pointerId) return;
                  pointer.current = null;
                  setHover(null);
                  currentTarget.releasePointerCapture(pointerId);
                  onFocusHit(h);
                }, NOTE_HOLD_MS);
            }
          }}
          onPointerMove={(e) => {
            if (pointer.current !== e.pointerId) return;
            const origin = gracePointer.current;
            if (origin) {
              if (Math.hypot(e.clientX - origin.x, e.clientY - origin.y) < 6) {
                onDragGrace();
                setDragTo(undefined);
                return;
              }
              onDragGrace(origin.hit);
              const drum = destination(e, origin.hit);
              setDragTo((previous) =>
                !drum
                  ? undefined
                  : previous?.hit === origin.hit && previous.drum === drum
                    ? previous
                    : { hit: origin.hit, drum },
              );
            } else if (!focus) {
              const to = position(e);
              if (to?.step !== hover?.step || to?.drum !== hover?.drum) clearTimeout(hold.current);
              setHover(to);
            }
          }}
          onPointerCancel={cancelPointer}
          onLostPointerCapture={cancelPointer}
          onPointerUp={(e) => {
            if (pointer.current !== e.pointerId) return;
            const origin = gracePointer.current;
            if (origin) {
              const tap = Math.hypot(e.clientX - origin.x, e.clientY - origin.y) < 6;
              const d = destination(e, origin.hit);
              cancelPointer(e);
              if (tap || d) onGrace(origin.hit, tap ? undefined : d);
              return;
            }
            const target = focus ? null : position(e);
            cancelPointer(e);
            if (target) onHit(target);
          }}
        >
          <span
            ref={cursorRef}
            className={styles.cursor}
            hidden={!!focus || (hover?.step ?? firstStep) === undefined}
            style={{
              left: `calc(${columnStart(hover?.step ?? firstStep ?? 0)})`,
              right: `calc(100% - ${columnStart((hover?.step ?? lastStep ?? 0) + 1)})`,
            }}
          />
          <span className={styles.crashGuide} style={{ top: cy('crash') }} />
          {[0, 1, 2, 3, 4].map((y) => (
            <span key={y} className={styles.staff} style={{ top: padTop(y) }} />
          ))}
          <div ref={layerRef} className={styles.padLayer}>
            {!focus &&
              Array.from({ length: n }, (_, i) => (
                <span key={i} className={styles.guide} style={{ left: cx(i) }} />
              ))}
            {!focus &&
              counter?.barlines.map((at) => (
                <span
                  key={at}
                  className={styles.padBarline}
                  style={{
                    left: across(at),
                    marginLeft: -inset * 0.62,
                    top: padTop(0),
                    height: percent(4),
                  }}
                />
              ))}
            {!focus &&
              ghosts.map(({ hit, at, gap }, i) => {
                // Steps close together get smaller heads, as they do on the layer on show.
                const size = Math.max(14, Math.min(24, gap * (padSize.width - inset) * 1.25));
                return (
                  <svg
                    key={i}
                    className={`${styles.head} ${styles.ghost}`}
                    style={{ left: across(at), top: cy(hit.drum), width: size }}
                    viewBox="-11 -8 22 16"
                  >
                    {KIT[hit.drum].y <= -1 && (
                      <line
                        x1={-10}
                        x2={10}
                        y1={offset(hit.drum, -1, size)}
                        y2={offset(hit.drum, -1, size)}
                        stroke="currentColor"
                      />
                    )}
                    <path d={symbols[headOf(hit)]} />
                  </svg>
                );
              })}
            {/* Behind the notes, so a grace keeps its own handle. WebKit only hit-tests an SVG
              inside its viewport, so this one covers the band above the pad too. Each target
              handles its own click, or a browser would move a tap near the edge to the closest
              button. */}
            {focus && (
              <svg
                className={styles.focusTargets}
                style={{ top: -FOCUS_REACH_ABOVE }}
                width={padSize.width}
                height={padSize.height + FOCUS_REACH_ABOVE}
                viewBox={`0 ${-FOCUS_REACH_ABOVE} ${padSize.width} ${padSize.height + FOCUS_REACH_ABOVE}`}
              >
                {focusHitCells(hitLayouts.values(), padSize.width, padSize.height, focusShift).map(
                  ({ hit, points }) => (
                    <polygon
                      key={hit.drum}
                      onClick={() => onFocusHit(hit)}
                      points={points.map((p) => `${p.x},${p.y}`).join(' ')}
                    />
                  ),
                )}
              </svg>
            )}
            {empty && !hover && !ghosts.length && (
              <span className={styles.padPlaceholder}>Tap stave or kit</span>
            )}
            {hits.map((hit) => {
              const { tick, drum, mark } = hit;
              const { style, accent, halfBelow, size } = headPosition(hit);
              const source = dragTo?.hit === hit ? dragTo.drum : (hit.graceFrom ?? drum);
              const dy = offset(drum, KIT[source].y, size);
              const gx = focus ? -25 : mark === 'ghost' ? -17 : -14;
              const graceScale = ((focus ? 1 : 0.69) * size) / 22;
              return (
                <Fragment key={tick + drum}>
                  <svg
                    className={styles.head}
                    data-note={drum + tick}
                    data-selected={focus ? focus === hit : undefined}
                    style={style}
                    viewBox="-11 -8 22 16"
                  >
                    {KIT[drum].y <= -1 && (
                      <line
                        x1={-10}
                        x2={10}
                        y1={offset(drum, -1, size)}
                        y2={offset(drum, -1, size)}
                        stroke="currentColor"
                      />
                    )}
                    {mark === 'ghost' && (
                      <path
                        d="M-8 -7Q-13 0 -8 7M8 -7Q13 0 8 7"
                        stroke="currentColor"
                        strokeWidth="1.35"
                        fill="none"
                      />
                    )}
                    {(mark === 'accent' || mark === 'marcato') && (
                      <path d={symbols[mark]} transform={beatPadMarkTransform(hit, accent)} />
                    )}
                    {hasGrace(hit) &&
                      graceSlur({
                        stem: gx,
                        source: dy,
                        x: 0,
                        y: 0,
                        rising: KIT[source].y - KIT[drum].y >= 1,
                        ghost: mark === 'ghost',
                        drag: hit.stroke === 'drag',
                        scale: focus ? 1 : 0.69,
                      })}
                    {hit.stroke === 'buzz' && (
                      <path d={symbols.buzz} transform="translate(12 -6) scale(.7)" />
                    )}
                    {hit.technique === 'bark' && (
                      <path d={symbols.closed} transform="translate(12 -4) scale(.64)" />
                    )}
                    {hit.technique === 'half-open' && (
                      <path
                        d={symbols.half}
                        transform={beatPadHalfOpenTransform(hit, accent, halfBelow)}
                      />
                    )}
                    <path d={symbols[headOf(hit)]} />
                  </svg>
                  {/* WebKit only hit-tests the part of an SVG inside its viewport.
                    Keep the graces in a viewport of their own at the source lane. */}
                  {hasGrace(hit) && (
                    <svg
                      className={styles.head}
                      data-note={drum + tick}
                      data-selected={focus ? focus === hit : undefined}
                      style={{
                        left: style.left,
                        top: cy(source),
                        width: 30 * graceScale,
                        transform: `translate(${(gx * size) / 22 - 22 * graceScale}px,${-22 * graceScale}px)`,
                      }}
                      viewBox="-22 -22 30 32"
                    >
                      <g data-grace="" data-preview={dragTo?.hit === hit || undefined}>
                        <GraceGroup
                          notes={[{ x: -3.6, y: 0, drum: source }]}
                          drag={strokeOf(hit) === 'drag'}
                        />
                        <rect
                          x={hit.stroke === 'drag' ? -21 : -10}
                          y={-21}
                          width={hit.stroke === 'drag' ? 28 : 17}
                          height={30}
                          fill="transparent"
                        />
                      </g>
                    </svg>
                  )}
                </Fragment>
              );
            })}
          </div>
          {dragTo && <span className={styles.loupe}>{KIT[dragTo.drum].name}</span>}
          {hover && (
            <>
              <svg
                className={styles.aim}
                style={{ top: cy(hover.drum), left: cx(hover.step) }}
                viewBox="-11 -8 22 16"
              >
                <path d={symbols[KIT[hover.drum].head]} />
              </svg>
              <span className={styles.loupe}>
                {soundName(hover)} · {counter ? hover.step + 1 : index + 1}
                {!counter && tickAt(hover.step)
                  ? ' ' + count(index, tickAt(hover.step), length, cell)
                  : ''}
              </span>
            </>
          )}
        </div>
        {!focus && (
          <div
            ref={stepsRef}
            className={styles.steps}
            role="group"
            aria-label="Count"
            data-counter={!!counter || undefined}
            data-tight={stepWidth < 20 || undefined}
            {...stepDrag.row}
          >
            {Array.from({ length: n }, (_, i) => {
              const hasHits = hits.some((h) => h.tick === tickAt(i));
              const on = hover
                ? hover.step === i
                : firstStep !== undefined && i >= firstStep && i <= lastStep!;
              const said = counter ? `${i + 1}` : count(index, tickAt(i), length, cell);
              return (
                <button
                  type="button"
                  key={i}
                  aria-label={
                    counter ? `Step ${i + 1}` : `Beat ${index + 1}${where} step ${i + 1} · ${said}`
                  }
                  aria-pressed={step === i}
                  data-lit={on || undefined}
                  style={
                    counter &&
                    ({
                      width: `calc(${columnStart(i + 1)} - ${columnStart(i)})`,
                      '--note': `${i ? lead : inset}px`,
                    } as CSSProperties)
                  }
                  {...(lit && !hover && rangeProps(lit, i))}
                  onClick={(e) => {
                    if (e.shiftKey) onStepRange(step ?? i, i);
                    else if (locked) onHit({ step: i, ...locked });
                    else onStep(i);
                  }}
                >
                  <span>{said}</span>
                  {hasHits && !(counter && n > 8) && (
                    <span className={styles.stepPip} aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
      {rail}
    </>
  );
}

/** Slides the drums in from the side their layer sits on. The stave behind them stays still. */
function useLayerMotion(layer: number) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef(layer);
  useLayoutEffect(() => {
    const from = last.current;
    last.current = layer;
    if (from === layer || prefersReducedMotion()) return;
    for (const el of ref.current?.querySelectorAll('[data-drum]') ?? []) {
      // No end keyframe: a disabled drum settles at its own opacity.
      el.animate(
        [{ opacity: 0, transform: `translateX(${layer > from ? 16 : -16}px)`, offset: 0 }],
        { duration: 200, easing: MOTION_EASE },
      );
    }
  }, [layer]);
  return ref;
}

/** Shared-stave ribbon row: borderless instruments arranged along one continuous 5-line stave. */
function RibbonRow({
  drums,
  layer,
  slim,
  available,
  locked,
  selectedDrum,
  activeDrums,
  onPick,
}: {
  drums: readonly Drum[];
  layer: number;
  slim: boolean;
  available?: ReadonlySet<Drum>;
  locked: boolean;
  selectedDrum: Drum;
  activeDrums: ReadonlySet<Drum>;
  onPick: (drum: Drum) => void;
}) {
  const ref = useLayerMotion(layer);
  return (
    <div ref={ref} className={styles.ribbon} data-slim={slim || undefined}>
      <span className={styles.ribbonLines} aria-hidden="true">
        {[0, 1, 2, 3, 4].map((line) => (
          <span key={line} style={{ top: ((12 + line * 6) / RIBBON_VIEWBOX_HEIGHT) * 100 + '%' }} />
        ))}
      </span>
      {drums.map((d) => {
        const pressed = locked ? d === selectedDrum : activeDrums.has(d);
        const py = 12 + KIT[d].y * 6;
        return (
          <button
            type="button"
            key={d}
            data-drum={d}
            disabled={available && !available.has(d)}
            className={styles.kitDrum}
            data-fam={drumFamily(d)}
            data-fundamental={FUNDAMENTAL.has(d) || undefined}
            aria-pressed={pressed}
            onClick={() => onPick(d)}
          >
            <span className={styles.noteStage} aria-hidden="true">
              <svg className={styles.ribbonNote} viewBox={`-18 0 36 ${RIBBON_VIEWBOX_HEIGHT}`}>
                {KIT[d].y <= -1 && (
                  <line
                    x1="-10"
                    y1={6}
                    x2="10"
                    y2={6}
                    stroke="currentColor"
                    strokeOpacity="0.75"
                    strokeWidth="1.3"
                  />
                )}
                <path
                  className={styles.ribbonNotePath}
                  transform={`translate(0 ${py}) scale(.86)`}
                  fill="currentColor"
                  d={symbols[KIT[d].head]}
                />
              </svg>
            </span>
            <span className={styles.drumName}>{KIT[d].name}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Side-docked drum kit beside BeatPad: 2×5 in pitch order, or one slim column. */
function SideKit({
  locked,
  available,
  drums,
  layer,
  slim,
  selectedDrum,
  activeDrums,
  onPick,
}: {
  drums: readonly Drum[];
  layer: number;
  slim: boolean;
  locked: boolean;
  available?: ReadonlySet<Drum>;
  selectedDrum: Drum;
  activeDrums: ReadonlySet<Drum>;
  onPick: (drum: Drum) => void;
}) {
  const ref = useLayerMotion(layer);
  return (
    <div
      ref={ref}
      className={styles.sideKit}
      data-slim={slim || undefined}
      role="group"
      aria-label="Drum kit"
    >
      {drums.map((d) => {
        const pressed = locked ? d === selectedDrum : activeDrums.has(d);
        return (
          <button
            type="button"
            key={d}
            data-drum={d}
            disabled={available && !available.has(d)}
            className={styles.sideDrum}
            data-fam={drumFamily(d)}
            data-fundamental={FUNDAMENTAL.has(d) || undefined}
            aria-pressed={pressed}
            onClick={() => onPick(d)}
          >
            <span className={styles.sideHead} aria-hidden="true">
              <MiniNotehead drum={d} />
            </span>
            <span className={styles.drumName}>{KIT[d].name}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Dragging this close to the end of a scrolling row carries it along. */
const SCROLL_EDGE = 40;
type RangeDrag = {
  pointer: number;
  row: HTMLElement;
  anchor: number;
  to: number;
  position: number;
  start: { x: number; y: number };
  /** Whether movement selects. A touch on a scrolling row waits for the hold. */
  ready: boolean;
  active: boolean;
};

/** Resting this close to the end of the stave turns to the next bar, after this long. */
const TURN_EDGE = 18;
const TURN_MS = 600;
/** Marks the ends of a scrolling row that have more beyond them, for its fades. */
function markEdges(row: HTMLElement) {
  row.toggleAttribute('data-scrolled', row.scrollLeft > 1);
  row.toggleAttribute('data-more', row.scrollLeft + row.clientWidth < row.scrollWidth - 1);
}

/** Dragging along a row of handles selects a run of them. `at` finds the handle under a
 * position along the strip, even when the pointer wanders off it. `turn` brings what comes after the
 * end of the row into view, and gives the first handle of it. */
function useRangeDrag({
  at,
  onRange,
  turn,
  vertical = false,
  scrolls = false,
}: {
  at: (position: number) => number;
  vertical?: boolean;
  onRange: (anchor: number, to: number) => void;
  turn?: (by: -1 | 1) => number | undefined;
  scrolls?: boolean;
}) {
  const drag = useRef<RangeDrag | null>(null);
  const swallowClick = useRef(false);
  const timer = useRef(0);
  const frame = useRef(0);
  const [held, setHeld] = useState<number>();
  const rested = useRef({ side: 0, since: 0 });
  const latest = useRef({ at, onRange, turn });
  useLayoutEffect(() => {
    latest.current = { at, onRange, turn };
  });
  function follow(current: RangeDrag) {
    const to = latest.current.at(current.position);
    if (to === current.to) return;
    current.to = to;
    latest.current.onRange(current.anchor, to);
  }
  function scroll() {
    const current = drag.current;
    if (!current) return;
    const box = current.row.getBoundingClientRect();
    const start = vertical ? box.top : box.left;
    const end = vertical ? box.bottom : box.right;
    const past =
      Math.max(0, current.position - (end - SCROLL_EDGE)) -
      Math.max(0, start + SCROLL_EDGE - current.position);
    if (past) {
      if (scrolls) {
        current.row[vertical ? 'scrollTop' : 'scrollLeft'] += Math.max(-10, Math.min(10, past / 4));
        follow(current);
      }
    }
    const side =
      current.position > end - TURN_EDGE ? 1 : current.position < start + TURN_EDGE ? -1 : 0;
    const now = performance.now();
    if (side !== rested.current.side) rested.current = { side, since: now };
    else if (side && now - rested.current.since > TURN_MS) {
      rested.current.since = now;
      const to = latest.current.turn?.(side);
      if (to !== undefined) {
        current.to = to;
        latest.current.onRange(current.anchor, to);
      }
    }
    frame.current = requestAnimationFrame(scroll);
  }
  function end() {
    clearTimeout(timer.current);
    cancelAnimationFrame(frame.current);
    drag.current = null;
    setHeld(undefined);
  }
  const onMove = useEffectEvent((event: globalThis.PointerEvent) => {
    const current = drag.current;
    if (current?.pointer !== event.pointerId) return;
    if (!event.buttons) return end();
    current.position = vertical ? event.clientY : event.clientX;
    if (!current.active) {
      const { x, y } = current.start;
      const distance = Math.hypot(event.clientX - x, event.clientY - y);
      if (!current.ready) {
        if (distance > HOLD_SLOP) end();
        return;
      }
      if (distance < HOLD_SLOP / 2 || at(current.position) === current.anchor) return;
      current.active = true;
      swallowClick.current = true;
      current.row.setPointerCapture(event.pointerId);
      rested.current = { side: 0, since: 0 };
      if (scrolls || turn) scroll();
    }
    follow(current);
  });
  const onEnd = useEffectEvent((event: globalThis.PointerEvent) => {
    if (event.pointerId === drag.current?.pointer) end();
  });
  // React's touch listeners are passive. This settles a held touch as a drag, not a scroll.
  const onTouchMove = useEffectEvent((event: TouchEvent) => {
    if (!drag.current?.active && !(scrolls && drag.current?.ready)) return;
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
  });
  useEffect(() => {
    // A pointer often drifts off so shallow a row before it reaches the next handle.
    const abort = new AbortController();
    const { signal } = abort;
    window.addEventListener('pointermove', (e) => onMove(e), { signal });
    window.addEventListener('pointerup', (e) => onEnd(e), { signal });
    window.addEventListener('pointercancel', (e) => onEnd(e), { signal });
    window.addEventListener('touchmove', (e) => onTouchMove(e), {
      signal,
      passive: false,
      capture: true,
    });
    return () => {
      abort.abort();
      clearTimeout(timer.current);
      cancelAnimationFrame(frame.current);
    };
  }, []);

  return {
    drag,
    held,
    row: {
      onPointerDown(event: PointerEvent<HTMLElement>) {
        swallowClick.current = false;
        if (!event.isPrimary || event.button !== 0 || event.shiftKey) return;
        // A menu opened from the row is its React child, and a rhythm's label has a hold of its own.
        const { target, currentTarget } = event;
        if (!(target instanceof Element) || !currentTarget.contains(target)) return;
        // Nested counts must clear a preceding bar drag's click guard, but own their drag.
        if (target.closest('[data-layer]') || (vertical && target.closest('[data-beat-selector]')))
          return;
        end();
        const position = vertical ? event.clientY : event.clientX;
        const anchor = at(position);
        const waits = scrolls && event.pointerType === 'touch';
        drag.current = {
          pointer: event.pointerId,
          row: event.currentTarget,
          anchor,
          to: anchor,
          position,
          start: { x: event.clientX, y: event.clientY },
          ready: !waits,
          active: false,
        };
        if (waits)
          timer.current = window.setTimeout(() => {
            if (!drag.current) return;
            drag.current.ready = true;
            setHeld(anchor);
          }, HOLD_MS);
      },
      onContextMenu(event: MouseEvent) {
        if (drag.current) event.preventDefault();
      },
      // The click that ends a drag must not choose a handle. Keyboard clicks have no detail.
      onClickCapture(event: MouseEvent) {
        if (swallowClick.current && event.detail) event.stopPropagation();
        swallowClick.current = false;
      },
    },
  };
}

/** What Copy takes and the tools change: whole bars, beats or steps, from the current one. With
 * `to` they are selected on purpose, up to that one. Beats and steps count through the whole
 * score, or the steps through their polyrhythm. */
type Scope = { kind: Selection['kind']; to?: number };
/** Marks a handle inside the selected run, rounding the run's two outer ends. */
function rangeProps(range: readonly [number, number] | undefined, i: number, held?: number) {
  const [from, to] = range ?? [held, held];
  if (from === undefined || to === undefined || i < from || i > to) return;
  return {
    'data-selected-range': true,
    'data-range-start': i === from || undefined,
    'data-range-end': i === to || undefined,
  };
}

function unitRangeProps(
  range: readonly [number, number] | undefined,
  start: number,
  end: number,
  held?: number,
) {
  const [from, to] = range ?? (held !== undefined ? [held, held] : [undefined, undefined]);
  if (from === undefined || to === undefined || end < from || start > to) return;
  return {
    'data-selected-range': true,
    'data-range-start': start <= from || undefined,
    'data-range-end': end >= to || undefined,
  };
}

/** Inline count editor for a selected multi-bar rest, matching `.linked` for `%` bars. */
function RestPanel({
  bar,
  bars,
  meter,
  inputRef,
  onResize,
  onWriteOut,
}: {
  bar: number;
  bars: number;
  meter: DrumMeter;
  inputRef: { current: HTMLInputElement | null };
  onResize: (count: number) => void;
  onWriteOut: () => void;
}) {
  const [typed, setTyped] = useState<string>();
  const [prevBars, setPrevBars] = useState(bars);
  const skipBlur = useRef(false);
  if (prevBars !== bars) {
    setPrevBars(bars);
    setTyped(undefined);
  }
  const shown = typed ?? String(bars);
  const parsed = typed !== undefined && typed !== '' ? Number(typed) : undefined;
  const current =
    parsed !== undefined && Number.isInteger(parsed) && parsed >= 1
      ? Math.min(MULTI_BAR_REST_MAX, parsed)
      : bars;
  function commit() {
    if (skipBlur.current) return;
    setTyped(undefined);
    const value = Number(shown);
    if (Number.isInteger(value) && value >= 1 && value !== bars) onResize(value);
  }
  function pick(next: number) {
    skipBlur.current = true;
    setTyped(undefined);
    if (document.activeElement === inputRef.current) inputRef.current?.blur();
    skipBlur.current = false;
    onResize(next);
  }
  function writeOut() {
    skipBlur.current = true;
    setTyped(undefined);
    if (document.activeElement === inputRef.current) inputRef.current?.blur();
    skipBlur.current = false;
    onWriteOut();
  }
  const holdFocus = (e: React.MouseEvent) => e.preventDefault();
  return (
    <div className={styles.linked}>
      <div className={styles.restHead}>
        <strong>Multi-bar rest</strong>
        <small>
          Bars {bar + 1}–{bar + bars} · {signatureOf(meter)}
        </small>
      </div>
      <div className={styles.restStepper} role="group" aria-label="Rest length">
        <button
          type="button"
          aria-label="One fewer bar"
          disabled={current <= 1}
          onMouseDown={holdFocus}
          onClick={() => pick(Math.max(1, current - 1))}
        >
          <Minus size={17} />
        </button>
        <label className={styles.restValue}>
          <input
            ref={inputRef}
            type="text"
            inputMode="numeric"
            aria-label="Bars of rest"
            maxLength={2}
            value={shown}
            onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))}
            onFocus={(e) => e.target.select()}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commit();
              }
            }}
          />
          <span>bars</span>
        </label>
        <button
          type="button"
          aria-label="One more bar"
          disabled={current >= MULTI_BAR_REST_MAX}
          onMouseDown={holdFocus}
          onClick={() => pick(Math.min(MULTI_BAR_REST_MAX, current + 1))}
        >
          <Plus size={17} />
        </button>
      </div>
      <div className={styles.restQuick} role="group" aria-label="Common rest lengths">
        {REST_QUICK_COUNTS.map((n) => (
          <button
            key={n}
            type="button"
            aria-pressed={bars === n}
            onMouseDown={holdFocus}
            onClick={() => pick(n)}
          >
            {n}
          </button>
        ))}
      </div>
      <button type="button" onMouseDown={holdFocus} onClick={writeOut}>
        Write out
      </button>
    </div>
  );
}

/** `part` is the selected eighth when the beat is split. `step` counts within it, or through the
 * polyrhythm at `rhythm` in the score, where the bar and beat follow the step. */
type Draft = {
  sheet: DrumSheet;
  bar: number;
  beat: number;
  part: number;
  step: number;
  rhythm: number | undefined;
};
/** A step of a polyrhythm, with the beat it starts in. */
function stepPlace(sheet: DrumSheet, rhythm: number, step: number) {
  const p = sheet.polyrhythms![rhythm];
  const { bar, beat } = beatAt(scoreBeats(sheet), stepTimes(sheet, p)[step]);
  return { rhythm, step, bar, beat, part: 0 };
}
/** The first step of a beat, on the beats' own layer. */
const beatPlace = (bar: number, beat: number, part = 0, step = 0) => ({
  rhythm: undefined,
  bar,
  beat,
  part,
  step,
});

/** The place of a point in the score, on the grid that its beat has there. */
function pointPlace(sheet: DrumSheet, { bar, beat, tick }: Point) {
  const cells = beatCells(sheet.bars[bar][beat], beatLengths(barMeter(sheet, bar))[beat]);
  const part = cells.findLastIndex((c) => c.start <= tick);
  const { start, length, division } = cells[part];
  return beatPlace(bar, beat, part, gridStep(tick - start, length, division));
}

/** Where a selection starts. */
function startOf(sheet: DrumSheet, { kind, from, rhythm }: Selection) {
  if (rhythm !== undefined) return stepPlace(sheet, rhythm, from);
  if (kind === 'bars') return beatPlace(from, 0);
  return pointPlace(
    sheet,
    kind === 'beats' ? { ...scoreBeats(sheet)[from], tick: 0 } : scoreSteps(sheet)[from],
  );
}
function wholeBars(sheet: DrumSheet, a: number, b: number): Selection {
  const [from, to] = barsTogether(sheet, a, b);
  return { kind: 'bars', from, to };
}
/** A selection as the Repeats page has it, which is the bars it reaches into. */
function onPage(sheet: DrumSheet, selection: Selection) {
  const [start, end] = stretchOf(sheet, selection);
  const inside = scoreBeats(sheet).filter(
    (b) => b.start * FINE < end - 0.5 && (b.start + b.length) * FINE > start + 0.5,
  );
  return wholeBars(sheet, inside[0].bar, inside.at(-1)!.bar);
}

/** Bars side by side where the stave has the room, always split at the same places, so moving
 * between the bars on show never shifts them. */
function barsInView(
  sheet: DrumSheet,
  bar: number,
  stage: { width: number; height: number },
): Range {
  const rest = restAt(sheet, bar);
  if (stage.width < WIDE_STAGE) return rest ? [rest.bar, rest.bar + rest.bars - 1] : [bar, bar];
  // The stave's height sets its scale: 128 is about what a bar with stems both ways is drawn in.
  const room = (stage.width * 128) / stage.height;
  const stepEnd = (i: number) =>
    Math.max(joinedBars(sheet, i, i)[1], signEnd(sheet, i), restEnd(sheet, i));
  const width = (a: number, b: number) => {
    let total = 64;
    for (let i = a; i <= b; i++) {
      const r = restAt(sheet, i);
      if (r && r.bar === i) {
        total += 34 + 112;
        i = r.bar + r.bars - 1;
      } else {
        total += 34 + drawnWidth(sheet.bars[i]);
      }
    }
    return total;
  };
  let from = 0;
  while (from <= bar) {
    let to = stepEnd(from);
    while (to + 1 < sheet.bars.length) {
      const next = stepEnd(to + 1);
      if (width(from, next) > room) break;
      to = next;
    }
    if (bar <= to) return [from, to];
    from = to + 1;
  }
  return rest ? [rest.bar, rest.bar + rest.bars - 1] : [bar, bar];
}
const WIDE_STAGE = 600;
/** Narrower than this, a beat's steps stand too close together to tap. */
const PAD_MIN = 118;
const PAD_TOOLS = '[data-pad-tools], [data-pad-command]';
const drawnWidth = (beats: DrumBeat[]) =>
  beats.reduce((total, b) => total + Math.max(46, new Set(b.hits.map((h) => h.tick)).size * 24), 0);
/** The last bar of the sign that starts at a bar. */
const signEnd = (sheet: DrumSheet, bar: number) => {
  const sign = signAt(sheet, bar);
  return sign?.kind === 'two' ? sign.bar + 1 : bar;
};

const AUTOSAVE_MS = 250;

export type DrumEditorMode = 'new' | 'edit' | 'linked';

function prepareSheet(sheet: DrumSheet, rawName: string): DrumSheet {
  const { polyrhythms, ...rest } = sheet;
  const written = polyrhythms?.filter((p) => p.hits.length);
  return {
    ...rest,
    ...(written?.length && { polyrhythms: written }),
    name: rawName.trim() || standInName(sheet),
  };
}

export function DrumEditor({
  initial,
  dirtyBaseline,
  initialBar = 0,
  mode = 'edit',
  onSave,
  onAutosave,
  onPageLeaveSave,
  onDiscard,
  onCancel,
  onClose,
  insert = false,
  sourceMeter,
  tempo,
  chartId,
}: {
  initial: DrumSheet;
  dirtyBaseline?: DrumSheet;
  initialBar?: number;
  /** `'new'` autosaves and asks Keep or Discard on close without pressing Insert/Save;
   * `'edit'` autosaves and closes without prompting; `'linked'` shadow-saves on page leave and
   * prompts about linked placements on close. */
  mode?: DrumEditorMode;
  onSave: (sheet: DrumSheet) => void;
  onAutosave?: (sheet: DrumSheet) => void;
  onPageLeaveSave?: (sheet: DrumSheet) => void;
  /** Called in `'new'` mode on Discard (`emptyOnly = false`) or when closing empty after an
   * earlier autosave (`emptyOnly = true`). */
  onDiscard?: (emptyOnly: boolean) => void;
  /** Called in `'linked'` mode when closing cleanly without saving (e.g. undone back to original
   * or emptied) so any page-leave shadow copy is cleaned up. */
  onCancel?: () => void;
  onClose: () => void;
  insert?: boolean;
  sourceMeter?: string;
  /** The chart's, in quarter notes a minute. */
  tempo?: number;
  /** The chart it is in, if it is in one. */
  chartId?: string;
}) {
  const {
    player: referencePlayer,
    mount,
    transport,
    switchRecording,
  } = useContext(ScoreRecording) ?? {};
  const fullScreen = usePlayingPath();
  const video = referencePlayer?.source === 'youtube';
  const [phoneVideo, setPhoneVideo] = useState(
    () => video && matchMedia(PHONE_VIDEO_QUERY).matches,
  );
  const [showScore, setShowScore] = useState(false);
  useLayoutEffect(() => {
    if (!video) return;
    const query = matchMedia(PHONE_VIDEO_QUERY);
    const update = () => setPhoneVideo(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [video]);
  const compactVideo = video && phoneVideo;
  const [details, setDetails] = useState(false);
  const wrapTitle = !!switchRecording && !video && (!referencePlayer || details);
  const detailsButton = useRef<HTMLButtonElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const modal = useRef<PillSheetHandle>(null);
  const [confirmKind, setConfirmKind] = useState<'keep' | 'empty' | null>(null);
  const warning = useRef<PillSheetHandle>(null);
  const [draft, setDraft] = useState<Draft>({
    sheet: initial,
    bar: initialBar,
    beat: 0,
    part: 0,
    step: 0,
    rhythm: undefined,
  });
  /** Whether the score shows which beats the chosen polyrhythm covers, to change them. */
  const [covering, setCovering] = useState(false);
  /** The beats under a grip while it is dragged. */
  const [reach, setReach] = useState<BeatSpan>();
  const [motion, setMotion] = useState<Motion>();
  // With what was selected in each, for the Repeats page to select again.
  const [past, setPast] = useState<(Draft & { chosen?: Selection })[]>([]);
  const [future, setFuture] = useState<typeof past>([]);
  const [name, setName] = useState(initial.name ?? '');
  const [instrument, setInstrument] = useState<PadSound>({ drum: 'hat' });
  const { drum } = instrument;
  const [laneChoices, setLaneChoices] = useState<LaneChoices>({});
  const [extra, setExtra] = useState(false);
  const [editing, setEditing] = useState<Drum>();
  const [dragGrace, setDragGrace] = useState<DrumHit>();
  const [picking, setPicking] = useState(false);
  const [panel, setPanel] = useState<'phrase' | 'keys' | 'play'>();
  /** Whether the Repeats page is open over the editor. It works on the same draft and selection. */
  const [repeating, setRepeating] = useState(false);
  /** A metre picked for this bar, until it is clear what it covers and keeps. */
  const [metre, setMetre] = useState<DrumMeter>();
  const [locked, setLocked] = useState(false);
  /** How new hits are played, until it is put down. */
  const [brush, setBrush] = useState<Brush>({});
  /** Whether the tools write hands instead, from note to note. */
  const [sticking, setSticking] = useState(false);
  // A turn from landscape must keep the current editing tools within reach.
  const scoreView = compactVideo && (showScore || !!editing || sticking || covering);
  const watching = compactVideo && !scoreView;
  const lift = useRef<Lift>(undefined);
  const [alert, setAlert] = useState<{ text: string }>();
  const notice = alert?.text ?? '';
  const { prefs } = usePreferences();
  // The whole bar until a beat is touched, as a score often opens at a chosen bar.
  const [scope, setScope] = useState<Scope>({ kind: 'bars' });
  const [clipboard, setClipboard] = useState(readDrumClipboard);
  const [copiedScope, setCopiedScope] = useState<Scope>();
  const [done, setDone] = useState<{ action: 'copy' | 'paste' | 'lane'; text: string }>();
  const setNotice = useCallback((text: string) => {
    // A warning supersedes the previous confirmation even if its timer is still running.
    if (text) setDone(undefined);
    setAlert(text ? { text } : undefined);
  }, []);
  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(() => setDone(undefined), 1800);
    return () => clearTimeout(timer);
  }, [done]);
  // DrumEditor only mounts client-side inside an opened dialog, so lazy browser reads are hydration-safe.
  const [kitSide, setKitSide] = useState(() => readSetting(KIT_MODE_KEY) === 'side');
  const [kitSlim, setKitSlim] = useState(() => readSetting(KIT_SLIM_KEY) === 'slim');
  const [slimPage, setSlimPage] = useState(0);
  const [wideAndShort, setWideAndShort] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(LANDSCAPE_QUERY).matches : false,
  );
  const landscape = wideAndShort && !video;
  const selectedGrid = useRef<HTMLButtonElement>(null);
  const undoBtn = useRef<HTMLButtonElement>(null);
  const redoBtn = useRef<HTMLButtonElement>(null);
  const clearBtn = useRef<HTMLButtonElement>(null);
  const refocusTool = useRef<Element | null>(null);
  const splitBtnRef = useRef<HTMLButtonElement>(null);
  const graceChoice = useRef<HTMLButtonElement>(null);
  const kitToggleBtn = useRef<HTMLButtonElement>(null);
  const repeatsBtn = useRef<HTMLButtonElement>(null);
  const restInputRef = useRef<HTMLInputElement>(null);
  const lastRail = useRef<{ element: HTMLElement; vertical: boolean } | null>(null);
  const barTabs = useRef<(HTMLButtonElement | null)[]>([]);
  const beatBtns = useRef<(HTMLButtonElement | null)[]>([]);
  const focusFrame = useRef<number | null>(null);
  const controls = useRef<HTMLDivElement>(null);
  const score = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  /** The rhythm whose count was changed last, with every note it had before. */
  const tried = useRef<{ rhythm: Polyrhythm; hits: DrumHit[] }>(undefined);
  useEffect(() => {
    const mq = window.matchMedia(LANDSCAPE_QUERY);
    const update = () => {
      const root = controls.current;
      const activeEl =
        document.activeElement instanceof HTMLElement && root?.contains(document.activeElement)
          ? document.activeElement
          : null;
      const prevLabel = activeEl?.getAttribute('aria-label') ?? null;
      const prevText = activeEl?.textContent?.trim() ?? '';
      setWideAndShort(mq.matches);
      if (activeEl) {
        if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
        focusFrame.current = requestAnimationFrame(() => {
          focusFrame.current = null;
          if (activeEl.isConnected) return;
          const buttons = [
            ...(controls.current?.querySelectorAll<HTMLButtonElement>('button') ?? []),
          ];
          const match = buttons.find(
            (b) =>
              !b.disabled &&
              (prevLabel
                ? b.getAttribute('aria-label') === prevLabel
                : Boolean(prevText) && b.textContent?.trim() === prevText),
          );
          const fallbackTarget =
            clearBtn.current && !clearBtn.current.disabled
              ? clearBtn.current
              : selectedGrid.current;
          const target = match ?? fallbackTarget;
          if (target?.isConnected && !target.closest('[data-closing]')) {
            target.focus({ preventScroll: true });
          }
        });
      }
    };
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  function toggleKitSide() {
    setNotice('');
    const next = !kitSide;
    setKitSide(next);
    writeSetting(KIT_MODE_KEY, next ? 'side' : 'bottom');
  }
  function toggleKitSlim() {
    setNotice('');
    const next = !kitSlim;
    setKitSlim(next);
    setSlimPage(0);
    setExtra(false);
    writeSetting(KIT_SLIM_KEY, next ? 'slim' : 'full');
  }
  /** Measured body width, and the space the current bar is drawn in. */
  const [room, setRoom] = useState({ width: 0, stage: { width: 0, height: 0 } });
  const [moreBelow, setMoreBelow] = useState(false);
  useLayoutEffect(() => {
    const body = controls.current;
    const scroller = body?.closest<HTMLElement>('.pill-sheet-body');
    const frame = preview.current;
    const section = score.current;
    if (!body || !scroller || !frame || !section) return;
    const measure = () => {
      if (body.closest('[data-closing="true"]')) return;
      setMoreBelow(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 12);
      const width = body.clientWidth;
      // Less the row of beats and the padding around both.
      const stage = frame.hidden
        ? { width: 0, height: 0 }
        : {
            width: section.clientWidth - 68,
            height: frame.clientHeight - 32,
          };
      setRoom((prev) =>
        prev.width === width &&
        prev.stage.width === stage.width &&
        prev.stage.height === stage.height
          ? prev
          : { width, stage },
      );
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(scroller);
    resize.observe(body);
    resize.observe(frame);
    resize.observe(section);
    scroller.addEventListener('scroll', measure);
    return () => {
      resize.disconnect();
      scroller.removeEventListener('scroll', measure);
    };
  }, []);
  const { sheet, bar: rawBarIndex, beat: beatIndex, step } = draft;
  const activeRest = restAt(sheet, rawBarIndex);
  const barIndex = activeRest ? activeRest.bar : rawBarIndex;
  const sign = signAt(sheet, barIndex);
  const linked = !!sign && sign.kind !== 'written';
  const barLocked = linked || !!activeRest;
  const barUnits = useMemo(() => editorBarUnits(sheet, watching), [sheet, watching]);
  const [firstVideoBar, setFirstVideoBar] = useState(0);
  // Keep the same bar handles and pad position on both sides of the video switch.
  const showBars = sheet.bars.length > 1 || compactVideo;
  const activeUnitIndex = Math.max(
    0,
    barUnits.findIndex((u) => barIndex >= u.start && barIndex <= u.end),
  );
  const rhythms = sheet.polyrhythms ?? [];
  const rhythm = draft.rhythm === undefined ? undefined : rhythms[draft.rhythm];
  const activeMeter = barMeter(sheet, barIndex);
  const lengths = beatLengths(activeMeter);
  const barDrag = useRangeDrag({
    scrolls: true,
    vertical: watching,
    at: (position) => {
      const idx = Math.max(
        0,
        barTabs.current
          .slice(0, barUnits.length)
          .findLastIndex(
            (tab) => tab && tab.getBoundingClientRect()[watching ? 'top' : 'left'] <= position,
          ),
      );
      return barUnits[idx]?.start ?? 0;
    },
    onRange: extendBars,
  });
  // Only the intrinsic extent of the tabs matters. Scrolling to the active bar
  // must never change the placement of the recording controls.
  const barRow = useRef<HTMLDivElement>(null);
  const hasTransport = !!(transport && referencePlayer && !video);
  useLayoutEffect(() => {
    const row = barRow.current;
    const last = barTabs.current[barUnits.length - 1];
    const player = row?.querySelector<HTMLElement>('[data-score-recording]');
    const rail = last?.parentElement;
    if (!row || !hasTransport || !showBars || !rail || !player) return;
    const edges = () => markEdges(rail);
    const align = () => {
      const half = player.offsetWidth / 2;
      row.style.setProperty('--half-transport', half + 'px');
      row.toggleAttribute(
        'data-centred',
        last.offsetLeft + last.offsetWidth + 6 + half <= row.clientWidth / 2,
      );
      edges();
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(row);
    observer.observe(player);
    observer.observe(last);
    rail.addEventListener('scroll', edges);
    return () => {
      observer.disconnect();
      rail.removeEventListener('scroll', edges);
      rail.removeAttribute('data-scrolled');
      rail.removeAttribute('data-more');
      row.removeAttribute('data-centred');
      row.style.removeProperty('--half-transport');
    };
  }, [hasTransport, showBars, barUnits.length]);
  const draggingBars = barDrag.drag;
  useLayoutEffect(() => {
    const tab = barTabs.current[activeUnitIndex];
    const rail = tab?.parentElement;
    if (!tab || !rail) return;
    // On a change of axis, show the selected bar from the first frame.
    const mounted = rail === lastRail.current?.element && watching === lastRail.current.vertical;
    lastRail.current = { element: rail, vertical: watching };
    // Keep two whole bars in view beside the video, with the active one's counts
    // just below it. The last bar naturally stops at the bottom of the rail.
    const centre = () =>
      watching ? tab.offsetTop : tab.offsetLeft + (tab.offsetWidth - rail.clientWidth) / 2;
    let position = centre();
    // A drag picks its own tabs, so the row must not slide away beneath it.
    if (!draggingBars.current?.active) {
      // Only nearby staves are engraved, so a long way down the video's list has nothing to show.
      const far = watching && Math.abs(position - rail.scrollTop) > 2 * rail.clientHeight;
      rail.scrollTo({
        [watching ? 'top' : 'left']: position,
        behavior: mounted && !far && !prefersReducedMotion() ? 'smooth' : 'instant',
      });
    }
    // The observer also fires on registration. Only a real resize should
    // interrupt the animated move to the newly selected bar.
    const observer = new ResizeObserver(() => {
      const next = centre();
      if (position === next || draggingBars.current?.active) return;
      position = next;
      rail[watching ? 'scrollTop' : 'scrollLeft'] = position;
    });
    observer.observe(rail);
    observer.observe(tab);
    return () => observer.disconnect();
  }, [activeUnitIndex, barUnits.length, barLocked, draggingBars, watching, showBars]);
  const bar = sheet.bars[barIndex];
  // A polyrhythm goes on the pad as one long beat with a tick for each step.
  const beat: DrumBeat = rhythm ? { division: rhythm.steps, hits: rhythm.hits } : bar[beatIndex];
  const length = rhythm ? rhythm.steps : lengths[beatIndex];
  const cells = beatCells(beat, length);
  const part = beat.split ? Math.min(draft.part, cells.length - 1) : 0;
  const cell = cells[part];
  const span = cell.part === undefined ? length : PART_LENGTH;
  const tickAt = (i: number) => cell.start + gridTick(i, cell.length, cell.division);
  const stepTick = tickAt(step);
  const hasNotes =
    sheet.bars.some((b) => b.some((t) => t.hits.length)) ||
    rhythms.some((p) => p.hits.length) ||
    !!sheet.rests?.length;
  const baseline = dirtyBaseline ?? initial;
  const dirty =
    name.trim() !== (baseline.name ?? '') ||
    JSON.stringify({ ...baseline, name: undefined }) !==
      JSON.stringify({ ...sheet, name: undefined });
  const prepared = useMemo(() => prepareSheet(sheet, name), [sheet, name]);
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closedRef = useRef(false);
  const didAutosaveRef = useRef(false);
  const lastAutosavedRef = useRef<string | null>(
    mode === 'edit' ? JSON.stringify(prepareSheet(initial, initial.name ?? '')) : null,
  );
  const latestSaveRef = useRef({
    prepared,
    hasNotes,
    dirty,
    mode,
    initial,
    onAutosave,
    onPageLeaveSave,
    onDiscard,
    onSave,
    onCancel,
  });
  useEffect(() => {
    latestSaveRef.current = {
      prepared,
      hasNotes,
      dirty,
      mode,
      initial,
      onAutosave,
      onPageLeaveSave,
      onDiscard,
      onSave,
      onCancel,
    };
  });
  const cancelAutosave = useCallback(() => {
    if (autosaveTimer.current) {
      clearTimeout(autosaveTimer.current);
      autosaveTimer.current = null;
    }
  }, []);
  const flushAutosave = useCallback(() => {
    cancelAutosave();
    const { prepared, hasNotes, dirty, mode, onAutosave } = latestSaveRef.current;
    if (closedRef.current || mode === 'linked' || !onAutosave || !hasNotes) return;
    if (mode === 'edit' && !dirty && !didAutosaveRef.current) return;
    const key = JSON.stringify(prepared);
    if (key === lastAutosavedRef.current) return;
    lastAutosavedRef.current = key;
    didAutosaveRef.current = true;
    onAutosave(prepared);
  }, [cancelAutosave]);
  useEffect(() => {
    if (closedRef.current || mode === 'linked' || !onAutosave || !hasNotes) return;
    if (mode === 'edit' && !dirty && !didAutosaveRef.current) return;
    if (JSON.stringify(prepared) === lastAutosavedRef.current) return;
    cancelAutosave();
    autosaveTimer.current = setTimeout(flushAutosave, AUTOSAVE_MS);
    return cancelAutosave;
  }, [prepared, hasNotes, dirty, mode, onAutosave, cancelAutosave, flushAutosave]);
  useEffect(() => {
    const stop = onPageLeave(
      (gone) => {
        if (closedRef.current) return;
        const {
          mode,
          dirty,
          hasNotes,
          prepared,
          initial,
          onAutosave,
          onPageLeaveSave,
          onDiscard,
          onCancel,
        } = latestSaveRef.current;
        if (mode === 'linked') {
          if (dirty && hasNotes) onPageLeaveSave?.(prepared);
          else onCancel?.();
        } else if (mode === 'new' && !hasNotes && didAutosaveRef.current) {
          if (gone) {
            didAutosaveRef.current = false;
            lastAutosavedRef.current = null;
            onDiscard?.(true);
          }
        } else if (mode === 'edit' && !hasNotes && didAutosaveRef.current) {
          lastAutosavedRef.current = JSON.stringify(prepareSheet(initial, initial.name ?? ''));
          onAutosave?.(initial);
        } else {
          flushAutosave();
        }
      },
      { first: true },
    );
    return () => {
      stop();
      cancelAutosave();
      if (closedRef.current) return;
      const {
        mode,
        dirty,
        hasNotes,
        prepared,
        initial,
        onAutosave,
        onPageLeaveSave,
        onDiscard,
        onCancel,
      } = latestSaveRef.current;
      if (mode === 'linked') {
        if (dirty && hasNotes) onPageLeaveSave?.(prepared);
        else onCancel?.();
      } else if (mode === 'new' && !hasNotes && didAutosaveRef.current) {
        didAutosaveRef.current = false;
        lastAutosavedRef.current = null;
        onDiscard?.(true);
      } else if (mode === 'edit') {
        if (!hasNotes && didAutosaveRef.current) {
          lastAutosavedRef.current = JSON.stringify(prepareSheet(initial, initial.name ?? ''));
          onAutosave?.(initial);
        } else {
          flushAutosave();
        }
      }
    };
  }, [cancelAutosave, flushAutosave]);
  const finishLinked = useCallback(() => {
    const { prepared, dirty, hasNotes, onSave, onCancel } = latestSaveRef.current;
    if (closedRef.current) return;
    if (!hasNotes && dirty) {
      setConfirmKind('empty');
      return;
    }
    closedRef.current = true;
    cancelAutosave();
    if (dirty && hasNotes) {
      modal.current?.close({ swap: 'now', onAfterClose: () => onSave(prepared) });
    } else {
      onCancel?.();
      modal.current?.close();
    }
  }, [cancelAutosave, setConfirmKind]);
  useEffect(() => {
    if (mode === 'new' && hasNotes)
      return guardDraftNavigation(
        () => {
          flushAutosave();
          setConfirmKind('keep');
        },
        { warnUnload: false },
      );
    if (mode !== 'new' && !hasNotes && dirty)
      return guardDraftNavigation(() => setConfirmKind('empty'), { warnUnload: false });
    if (mode === 'linked' && dirty && hasNotes)
      return guardDraftNavigation(finishLinked, { warnUnload: false });
  }, [mode, hasNotes, dirty, flushAutosave, finishLinked]);
  const active = beat.hits.filter((h) => h.tick === stepTick);
  const activeDrums = new Set(active.map((h) => h.drum));
  /** Every note on the pad, for Focus to step through. */
  const neighbours = cellHits(beat, cell);
  /** The music a linked bar stands for, without the marks around it. */
  const repeated = linked && {
    ...scoreRange(sheet, sign.bar - (sign.kind === 'two' ? 2 : 1), sign.bar),
    signs: undefined,
    passages: undefined,
    expressions: undefined,
  };
  const focused =
    !barLocked && editing ? (active.find((h) => h.drum === editing) ?? active[0]) : undefined;
  const sideMode = kitSide && !landscape && !focused;
  // Focus needs the whole kit: grace sources are all pad drums.
  const slimMode = kitSlim && !focused;
  const layer = slimMode ? slimPage : extra ? 1 : 0;
  const layers = slimMode ? SLIM_PAGES.length : 2;
  const selecting = !!(focused && hasGrace(focused) && picking);

  // ---- What is selected
  const steps = useMemo(() => scoreSteps(sheet), [sheet]);
  const beatsOf = useMemo(() => scoreBeats(sheet), [sheet]);
  const here = beatsOf.findIndex((b) => b.bar === barIndex && b.beat === beatIndex);
  // A linked bar or multi-bar rest has no beats of its own to choose.
  const scopeKind = barLocked ? 'bars' : scope.kind;
  const scopeStart = {
    bars: barIndex,
    beats: here,
    steps: rhythm ? step : stepIndexOf(steps, { bar: barIndex, beat: beatIndex, tick: stepTick }),
  }[scopeKind];
  const scopeEnd = scope.kind === scopeKind ? scope.to : undefined;
  const rawRange = orderedRange(scopeStart, scopeEnd ?? scopeStart);
  const range: Range = scopeKind === 'bars' ? barsTogether(sheet, ...rawRange) : rawRange;
  const place: Selection = {
    kind: scopeKind,
    from: range[0],
    to: range[1],
    ...(scopeKind === 'steps' && rhythm && { rhythm: draft.rhythm }),
  };
  const selection = !focused && !covering && scopeEnd !== undefined ? place : undefined;
  const barRange = selection?.kind === 'bars' ? range : undefined;
  /** Beats or notes that fill their bars are called those bars, and repeat as they do. */
  const fillsBars = !!selection && wholeSelection(sheet, selection).kind === 'bars';
  // Reflect the actual hit even after kit entry, moving the cursor or Undo.
  // When both variants are present, keep both and only switch the input sound.
  const padChoices = { ...laneChoices };
  const laneHits: Partial<Record<Drum, DrumHit>> = {};
  if (!selection && !barLocked && !focused) {
    for (const lane of LANE_ANCHORS) {
      if (lane.length === 1) continue;
      const hits = active.filter((hit) => lane.some((option) => option.drum === hit.drum));
      if (hits.length !== 1) continue;
      const hit = hits[0];
      const base = lane[0].drum;
      laneHits[base] = hit;
      padChoices[base] = lane.find((option) =>
        hit.technique === 'half-open' ? option.technique === 'half-open' : option.drum === hit.drum,
      );
    }
  }
  const player = useEditorPlayer({
    sheet,
    chartId,
    tempo,
    bar: barIndex,
    selected: barRange,
    onBar: followMusic,
  });
  // Browser Forward can also bring back the full-screen player over this editor.
  useLayoutEffect(() => {
    if (fullScreen || scoreView) referencePlayer?.pause();
  }, [fullScreen, referencePlayer, scoreView]);
  function openVideo() {
    // Leave edit modes whose controls live on the stave or the rhythm toolbar.
    setEditing(undefined);
    setPicking(false);
    setSticking(false);
    setCovering(false);
    setReach(undefined);
    setShowScore(false);
  }
  const onReferenceStart = useEffectEvent(() => {
    // The iframe can report a new start even after the editor has been covered.
    if (
      fullScreen ||
      // Ignore a late iframe start behind the stave. An explicit Play starts in waiting/loading.
      (scoreView && referencePlayer.get().status === 'playing') ||
      (video && controls.current?.closest('dialog[data-covered], dialog[data-video-hidden]'))
    )
      referencePlayer?.pause();
    else {
      if (scoreView) openVideo();
      else if (showScore) setShowScore(false);
      player.stop();
    }
  });
  useEffect(() => {
    if (!referencePlayer) return;
    const off = referencePlayer.subscribe((event) => {
      if (event === 'start') onReferenceStart();
    });
    return () => {
      off();
      referencePlayer.pause();
    };
  }, [referencePlayer]);
  const audition = useAudition(player);
  /** The bar to come back to when the music stops, while the stave follows it. */
  const [followed, setFollowed] = useState<number>();
  /** The moving end of a selection, which the stave follows into other bars. */
  const viewBar =
    scopeEnd === undefined || scopeKind === 'bars' || rhythm
      ? barIndex
      : (scopeKind === 'beats' ? beatsOf : steps)[scopeEnd].bar;
  const scopeName = nameSelection(sheet, place);
  const barFilled = (from: number, to: number) =>
    hasSelectedHits({ ...sheet, signs: undefined }, { kind: 'bars', from, to });
  // Whole-unit actions keep the same bars together as the tab they act on.
  const unit = barUnits[activeUnitIndex];
  const joined: [number, number] =
    unit.start !== unit.end ? [unit.start, unit.end] : joinedBars(sheet, barIndex, barIndex);
  const joinedName = joined[0] === joined[1] ? 'bar' : `bars ${joined[0] + 1}–${joined[1] + 1}`;
  const copied: Selection =
    scopeKind === 'bars'
      ? (([from, to]) => ({ kind: 'bars', from, to }))(barsTogether(sheet, ...range))
      : place;
  const copyName = nameSelection(sheet, copied);
  const scopeFilled =
    scopeKind === 'bars'
      ? barFilled(copied.from, copied.to) || !!restAt(sheet, copied.from)
      : hasSelectedHits(sheet, place);
  const canCopy = !focused && (!!selection || scopeFilled);
  const canPaste = !focused && !!clipboard;
  /** Where the strokes for the hands are, while sticking. */
  const strokes = sticking && !focused ? handStrokes(sheet, draft.rhythm) : [];
  const strokeAt = strokes.findIndex((s) =>
    rhythm ? s.tick === step : !comparePoint(s, { bar: barIndex, beat: beatIndex, tick: stepTick }),
  );
  /** What a pattern goes over: the selection, or this bar from the note under the cursor. */
  const stuck = (() => {
    if (!sticking) return [];
    if (selection && selection.rhythm === undefined) {
      const chosen = selectedSteps(sheet, selection);
      return strokes.filter((s) => chosen.some((c) => !comparePoint(c, s)));
    }
    if (selection) return strokes.filter((s) => s.tick >= range[0] && s.tick <= range[1]);
    if (rhythm) return strokes.slice(Math.max(0, strokeAt));
    const at = { bar: barIndex, beat: beatIndex, tick: stepTick };
    return strokes.filter((s) => s.bar === barIndex && comparePoint(s, at) >= 0);
  })();
  const allGrids = room.width >= 8 * 44 + 16 && !landscape;
  const group = new Set(lengths).size > 1 ? groupingOf(activeMeter) : '';
  const gridName = (n: number) => GRIDS[span][n];
  const grids = cell.part === undefined ? divisions(length) : [...PART_DIVISIONS];
  const inlineGrids = allGrids ? grids : grids.slice(0, 6);
  const moreGrids = allGrids ? [] : grids.slice(6);

  // ---- Polyrhythms on the score
  const now = rhythm ? stepTimes(sheet, rhythm)[step] : beatsOf[here].start + stepTick;
  const ends = rhythm && spanEnds(beatsOf, rhythm);
  const over = covering && rhythm ? (reach ?? rhythm) : undefined;
  const shown =
    reach && rhythm
      ? { ...sheet, polyrhythms: rhythms.map((p) => (p === rhythm ? { ...p, ...reach } : p)) }
      : sheet;
  // Changing the beats it covers brings the neighbouring bars into view, until it is as long as
  // it can be. Otherwise the stave shows as many bars as it has the room for.
  const windowBars = ((): Range => {
    if (watching) return [barIndex, restEnd(sheet, barIndex)];
    if (!over || !rhythm) return barsInView(sheet, viewBar, room.stage);
    const [from, to] = polyrhythmBars(sheet, rhythm);
    const more = to - from + 1 < POLYRHYTHM_BARS_MAX ? 1 : 0;
    return [Math.max(0, from - more), Math.min(sheet.bars.length - 1, to + more)];
  })();
  const barCollapsed = (i: number) => {
    const r = restAt(sheet, i);
    return !!r && r.bar !== i;
  };
  const windowSlots = beatsOf.flatMap((b, flat) =>
    b.bar >= windowBars[0] && b.bar <= windowBars[1] && (over || !barCollapsed(b.bar))
      ? [{ ...b, flat }]
      : [],
  );
  const windowBeats = windowSlots;
  const windowStart = windowSlots[0]?.flat ?? 0;
  const singleWindowUnit =
    windowBars[0] === windowBars[1] ||
    (!over &&
      restAt(sheet, windowBars[0])?.bar === windowBars[0] &&
      restEnd(sheet, windowBars[0]) === windowBars[1]);
  // Repeats are written out while covering, as the window can start or end halfway through one.
  const music = singleWindowUnit
    ? computeBarLayout(
        shown.bars[windowBars[0]],
        barMeter(shown, windowBars[0]),
        over ? { ...shown, signs: undefined } : shown,
        windowBars[0],
      )
    : computeBarsLayout(over ? { ...shown, signs: undefined } : shown, ...windowBars);
  const viewMeter = barMeter(sheet, windowBars[0]);
  const covered = over && spanEnds(beatsOf, over).map((i) => i - windowStart);
  // Leave space for Add between Play and the first count, and for the
  // handles when adjusting the span of a polyrhythm.
  const tail = covered ? 6 : 0;
  const gutter = (() => {
    const { height } = room.stage;
    const width = room.stage.width - tail;
    if (width <= 0 || !height) return 0;
    const lead = music.boxes[0].left / music.viewBoxWidth;
    const across = Math.min(width, (height * music.viewBoxWidth) / music.viewBoxHeight);
    const missing = (covered ? 42 : 36) - lead * across - (width - across) / 2;
    return missing > 0 ? missing / (1 - lead) : 0;
  })();
  const labelScale = room.width >= 640 ? 1.25 : 1;
  const staveLayers = (() => {
    if (barLocked || over) return [];
    const near = rhythms.flatMap((p, i) => {
      const [from, to] = spanEnds(beatsOf, p);
      return p === rhythm || (here >= from && here <= to) ? [i] : [];
    });
    if (!near.length) return [];
    return [-1, ...near].map((layer) => {
      const text = layer < 0 ? 'Beats' : polyrhythmName(sheet, rhythms[layer]);
      // Each label keeps to the side its notes' stems are on.
      const [{ dir, y } = {}] = music.regions.flatMap(({ dirs, source, brackets }) => {
        const voice = source.voices.findIndex((v) => (v.rhythm ?? -1) === layer);
        const bracket = layer < 0 ? undefined : brackets.find((b) => b.voices[0] === voice);
        return voice < 0 ? [] : [{ dir: dirs[voice], y: bracket?.y }];
      });
      return { layer, text, up: dir === undefined ? layer >= 0 : dir < 0, y };
    });
  })();
  const labels = placeStaveLabels(
    music,
    staveLayers.length ? staveInk(music, viewMeter) : [],
    staveLayers.map(({ text, up, y }) => ({
      width: labelWidth(text) * labelScale,
      height: LABEL_HEIGHT * labelScale,
      up,
      y,
    })),
    // Until the stage has been measured, any likely size does.
    room.stage.width && room.stage.height ? room.stage : { width: 320, height: 90 },
    music.boxes[0].left,
  );
  const view = {
    ...music,
    above: labels.above,
    height: labels.height,
    viewBoxHeight: labels.height,
  };
  const stage = useWindowZoom(view, windowBeats, !!over);
  const barLinked = (i: number) => {
    const sign = signAt(sheet, i);
    return (!!sign && sign.kind !== 'written') || !!restAt(sheet, i);
  };
  type Lit = {
    left: number;
    width: number;
    range?: boolean;
    /** The chosen eighth of a split beat. */
    cell?: { left: number; width: number };
  };
  const staveBox = ({ left, width }: Pick<Lit, 'left' | 'width'>) => ({
    left: `${(left / view.viewBoxWidth) * 100}%`,
    width: `${(width / view.viewBoxWidth) * 100}%`,
  });
  /** What is lit on the stave: the covered beats, the selection, or the chosen beat or step. */
  const highlight = ((): Lit | undefined => {
    const { boxes } = music;
    const end = boxes.at(-1)!.left + boxes.at(-1)!.width;
    const run = (from: number, to: number) => {
      const [a, b] = [boxes[Math.max(0, from)], boxes[Math.min(boxes.length - 1, to)]];
      return { left: a.left, width: b.left + b.width - a.left, range: true };
    };
    if (covered) return run(covered[0], covered[1]);
    if (selection?.kind === 'bars' || barLocked) {
      // One bar or one multi-bar rest fills the stave already, and shows as selected on its tab.
      if (singleWindowUnit) return;
      const [from, to] = selection ? range : joined;
      const inside = windowSlots.flatMap((b, i) => (b.bar >= from && b.bar <= to ? [i] : []));
      return inside.length ? { ...run(inside[0], inside.at(-1)!), range: !!selection } : undefined;
    }
    if (selection?.kind === 'beats') {
      const inside = windowSlots.flatMap((b, i) =>
        b.flat >= range[0] && b.flat <= range[1] ? [i] : [],
      );
      return inside.length ? run(inside[0], inside.at(-1)!) : undefined;
    }
    if (rhythm) {
      // The time the chosen steps take, as far as these bars go.
      const times = stepTimes(sheet, rhythm);
      const x = (time: number, otherwise: number) => {
        const at = beatAt(beatsOf, time);
        const left = beatLeft(music, { ...at, tick: time - at.start });
        return left === undefined || time >= beatsOf.at(-1)!.start + beatsOf.at(-1)!.length
          ? otherwise
          : left;
      };
      const left = x(times[range[0]], boxes[0].left);
      const right = Math.max(left + 22, Math.min(end, x(times[range[1] + 1], end)));
      return { left, width: right - left, range: !!selection };
    }
    if (selection || sticking) {
      const left = steps[range[0]].bar < windowBars[0] ? boxes[0].left : stepLeft(range[0]);
      const after = steps[range[1] + 1];
      const closes = !after || after.bar > steps[range[1]].bar;
      const last = steps[range[1]];
      const box = boxes[last.index - windowStart];
      const right = !box ? end : closes ? box.left + box.width : stepLeft(range[1] + 1);
      return { left, width: right - left, range: !!selection };
    }
    const slotAt = windowSlots.findIndex((b) => b.flat === here);
    const box = boxes[Math.max(0, slotAt)];
    return { left: box.left, width: box.width, cell: box.cells?.[part] };
  })();
  /** Where the room for a step starts on the stave. */
  function stepLeft(i: number) {
    return beatLeft(music, steps[i]) ?? music.boxes[0].left;
  }
  const stave = useRef<HTMLDivElement>(null);
  const windowSteps = steps.flatMap((s, i) =>
    s.bar >= windowBars[0] && s.bar <= windowBars[1] ? [i] : [],
  );
  /** How far along the stave a pointer is, in the units it is drawn in. */
  function alongStave(x: number) {
    const row = stave.current!.getBoundingClientRect();
    return ((x - row.left) / row.width) * music.viewBoxWidth;
  }
  const beatSlotUnder = (x: number) =>
    Math.max(
      0,
      music.boxes.findLastIndex((box) => box.left <= alongStave(x)),
    );
  const beatUnder = (x: number) => windowSlots[beatSlotUnder(x)]?.flat ?? windowStart;
  /** Bring the bars before or after these into view, for a drag that rests at that end. */
  function turnTo(by: -1 | 1) {
    const bar = by > 0 ? windowBars[1] + 1 : windowBars[0] - 1;
    return sheet.bars[bar] && !barLinked(bar) ? bar : undefined;
  }
  const beatsRow = useRef<HTMLDivElement>(null);
  const beatDrag = useRangeDrag({
    scrolls: watching,
    at: (x) => {
      if (!watching) return beatUnder(x);
      const beat = windowSlots.findLastIndex(
        (_, i) => (beatBtns.current[i]?.getBoundingClientRect().left ?? Infinity) <= x,
      );
      return windowStart + Math.max(0, beat);
    },
    turn: watching
      ? undefined
      : (by) => {
          const bar = turnTo(by);
          if (bar === undefined) return;
          return by > 0
            ? beatsOf.findIndex((b) => b.bar === bar)
            : beatsOf.findLastIndex((b) => b.bar === bar);
        },
    onRange: extendBeats,
  });
  const draggingBeats = beatDrag.drag;
  const countSlots = bar.reduce((n, beat) => n + (beat.split?.length ?? 1), 0);
  // Many beats or split quavers can need a horizontal scroll inside the vertical list.
  useLayoutEffect(() => {
    const row = beatsRow.current;
    if (!watching || !row) return;
    const { clientWidth } = row;
    // Four counts always fit. Any more scroll once they would be too narrow to tap, at a
    // width that leaves most of the next one showing under the fade.
    const scrolling = countSlots > 4 && clientWidth / countSlots < 22;
    const slot = clientWidth / (Math.floor(clientWidth / 26 - 0.7) + 0.7);
    if (scrolling) row.style.setProperty('--count-w', slot + 'px');
    else row.style.removeProperty('--count-w');
    const selected = row.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (selected && !draggingBeats.current?.active) {
      const centre = selected.offsetLeft + (selected.offsetWidth - clientWidth) / 2;
      // Between the ends, share the part-counts so that both sides show one.
      const before = Math.round(centre / slot - 0.15);
      const last = row.scrollWidth - clientWidth;
      const shared = (before + 0.15) * slot;
      row.scrollLeft = before < 1 ? 0 : last - shared < slot / 2 ? last : shared;
    }
    const edges = () => markEdges(row);
    edges();
    row.addEventListener('scroll', edges);
    return () => row.removeEventListener('scroll', edges);
  }, [
    watching,
    barIndex,
    beatIndex,
    part,
    rhythm,
    room.width,
    barLocked,
    countSlots,
    draggingBeats,
  ]);
  const staveDrag = useRangeDrag({
    at: (x) => {
      const at = alongStave(x);
      if (!rhythm) return windowSteps.findLast((i) => stepLeft(i) <= at) ?? windowSteps[0];
      const times = stepTimes(sheet, rhythm).slice(0, -1);
      return Math.max(
        0,
        times.findLastIndex((time) => {
          const place = beatAt(beatsOf, time);
          const left = beatLeft(music, { ...place, tick: time - place.start });
          return place.bar < windowBars[0] || (left !== undefined && left <= at);
        }),
      );
    },
    turn: (by) => {
      const bar = rhythm ? undefined : turnTo(by);
      if (bar === undefined) return;
      return by > 0
        ? steps.findIndex((s) => s.bar === bar)
        : steps.findLastIndex((s) => s.bar === bar);
    },
    onRange: extendSteps,
  });
  // A new polyrhythm covers the chosen beats or bars, or else the whole of this bar.
  const target =
    selection?.kind === 'beats'
      ? spanBetween(beatsOf, range[0], range[1])
      : {
          bar: barRange?.[0] ?? barIndex,
          beat: 0,
          beats: sheet.bars
            .slice(barRange?.[0] ?? barIndex, (barRange?.[1] ?? barIndex) + 1)
            .reduce((total, b) => total + b.length, 0),
        };
  const canAdd = spanFits(sheet, target);
  // ---- and on the pad
  const padTimes: [number, number] = rhythm
    ? [beatsOf[ends![0]].start, stepTimes(sheet, rhythm).at(-1)!]
    : [now - stepTick + cell.start, now - stepTick + cell.start + cell.length];
  const counter = rhythm && {
    inset: room.width >= 640 ? 30 : 18,
    barlines: beatsOf
      .slice(ends![0] + 1, ends![1] + 1)
      .filter((b) => !b.beat)
      .map((b) => (b.start - padTimes[0]) / (padTimes[1] - padTimes[0])),
  };

  useEffect(() => {
    if (confirmKind && focusFrame.current !== null) {
      cancelAnimationFrame(focusFrame.current);
      focusFrame.current = null;
    }
  }, [confirmKind]);
  useEffect(
    () => () => {
      if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
    },
    [],
  );

  function focusSoon(target: () => HTMLElement | null | undefined) {
    if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
    focusFrame.current = requestAnimationFrame(() => {
      focusFrame.current = null;
      const el = target();
      if (el?.isConnected && !el.closest('[data-closing]')) el.focus({ preventScroll: true });
    });
  }
  /** Moving or editing drops any selection, and goes back from steps to the beat. */
  function select(
    change: Partial<Draft>,
    move?: Motion,
    to: Scope = {
      kind:
        scope.kind === 'bars'
          ? 'bars'
          : ('rhythm' in change ? change.rhythm : draft.rhythm) === undefined
            ? 'beats'
            : 'steps',
    },
  ) {
    setFollowed(undefined);
    setNotice('');
    setDone(undefined);
    setScope(to);
    setMotion(move);
    setDragGrace(undefined);
    setReach(undefined);
    const switched = 'rhythm' in change && change.rhythm !== draft.rhythm;
    if (switched) setCovering(false);
    if (
      switched ||
      (change.bar !== undefined && change.bar !== barIndex) ||
      (change.part !== undefined && change.part !== part) ||
      (change.beat !== undefined && change.beat !== beatIndex) ||
      (change.step !== undefined && change.step !== step)
    ) {
      setEditing(undefined);
      setPicking(false);
    }
    setDraft({ ...draft, ...change });
  }
  /** Choose a beat, or one eighth of a split beat, sliding the pad in from that side. */
  function choose(barTo: number, beatTo: number, partTo = 0) {
    const order = (bar: number, b: number, p: number) => (bar * 32 + b) * 4 + p;
    const delta = order(barTo, beatTo, partTo) - order(barIndex, beatIndex, part);
    select(
      beatPlace(barTo, beatTo, partTo),
      delta > 0 ? 'forward' : delta < 0 ? 'back' : undefined,
      { kind: 'beats' },
    );
  }
  /** Stay with a polyrhythm that has a step in the bar. */
  function chooseBar(i: number) {
    const start = restAt(sheet, i)?.bar ?? i;
    const to = rhythm
      ? stepTimes(sheet, rhythm).findIndex(
          (time, n) => n < rhythm.steps && beatAt(beatsOf, time).bar === start,
        )
      : -1;
    select(to < 0 ? beatPlace(start, 0) : stepPlace(sheet, draft.rhythm!, to), undefined, {
      kind: 'bars',
    });
    setCovering(false);
  }
  /** Bring the bar being played into view, until something is chosen or changed. */
  function followMusic(playing: number | null) {
    barUnits.forEach((u, idx) =>
      barTabs.current[idx]?.toggleAttribute(
        'data-playing',
        playing !== null && playing >= u.start && playing <= u.end,
      ),
    );
    if (playing === null) {
      if (followed !== undefined && followed !== barIndex && sheet.bars[followed])
        chooseBar(followed);
      setFollowed(undefined);
    } else if (followed !== undefined && (playing < windowBars[0] || playing > windowBars[1])) {
      chooseBar(playing);
      setFollowed(followed);
    }
  }
  function togglePlay() {
    if (!player.active && !selection && !focused && !covering && !sticking) setFollowed(barIndex);
    player.toggle();
  }
  /** Go to the beat on the stave under a pointer, or to the bar where that one repeats another. */
  function chooseUnder(x: number) {
    const slotIndex = beatSlotUnder(x);
    const { bar, beat } = windowSlots[slotIndex] ?? beatsOf[here];
    if (barLinked(bar)) return chooseBar(bar);
    const { cells } = music.boxes[slotIndex];
    choose(bar, beat, Math.max(0, cells?.findLastIndex((c) => c.left <= alongStave(x)) ?? 0));
  }
  /** Go to a step on the pad. The score follows one of a polyrhythm to its bar. */
  const stepOnPad = (i: number) => (rhythm ? stepPlace(sheet, draft.rhythm!, i) : { step: i });
  /** Choose a layer by its label, keeping as near as it can to the same moment. */
  function chooseLayer(layer: number) {
    if (layer >= 0) {
      const to = stepPlace(sheet, layer, nearestStep(sheet, rhythms[layer], now));
      select(to, undefined, { kind: 'steps' });
      return;
    }
    const { bar, beat, start, length } = beatAt(beatsOf, now);
    const cells = beatCells(sheet.bars[bar][beat], length);
    const part = cells.findLastIndex((c) => c.start <= now - start + 0.5);
    select(beatPlace(bar, beat, part), undefined, { kind: 'beats' });
  }
  function chooseNote({ bar, beat, players }: StaveNote, layer: number) {
    const tick = players.get(layer)!;
    select(
      layer < 0 ? pointPlace(sheet, { bar, beat, tick }) : stepPlace(sheet, layer, tick),
      undefined,
      { kind: layer < 0 ? 'beats' : 'steps' },
    );
  }
  function addRhythm() {
    if (!canAdd) {
      const [from, to] = polyrhythmBars(sheet, target);
      setNotice(
        to - from >= POLYRHYTHM_BARS_MAX
          ? 'A rhythm covers four bars at most.'
          : spanFits({ ...sheet, polyrhythms: [] }, target)
            ? 'Those beats already have two rhythms.'
            : 'A rhythm can’t start or end inside a repeated passage.',
      );
      return;
    }
    edit((next) => {
      next.sheet.polyrhythms = [...rhythms, newPolyrhythm(sheet, target)];
      next.rhythm = rhythms.length;
      next.step = 0;
    });
    setScope({ kind: 'steps' });
  }
  function setSteps(n: number) {
    if (!rhythm || n === rhythm.steps) return;
    // Trying one count after another keeps the notes that a shorter one has no step for.
    const all = tried.current?.rhythm === rhythm ? tried.current.hits : rhythm.hits;
    const hits = all.filter((h) => h.tick < n);
    edit((next) => {
      const p = { ...rhythm, steps: n, hits };
      tried.current = { rhythm: p, hits: all };
      next.sheet.polyrhythms = rhythms.map((r) => (r === rhythm ? p : r));
      next.step = Math.min(step, n - 1);
    });
    const lost = all.length - hits.length;
    if (lost) setNotice(`${lost} ${lost === 1 ? 'note' : 'notes'} past the end left out.`);
  }
  function coverBeats(from: number, to: number) {
    const next = spanBetween(beatsOf, from + windowStart, to + windowStart);
    edit((draftNext) => Object.assign(draftNext.sheet.polyrhythms![draft.rhythm!], next));
  }
  function removeRhythm(layer: number) {
    edit((next) => {
      next.sheet.polyrhythms = rhythms.filter((_, i) => i !== layer);
      const { bar, beat } = beatAt(beatsOf, now);
      Object.assign(next, beatPlace(bar, beat));
      focusSoon(() => beatBtns.current[beat]);
    });
  }
  const layerActions = (layer: number): LayerAction[] => {
    const p = rhythms[layer];
    const clear = {
      label: 'Clear notes',
      disabled: !(p ? p.hits.length : hasHits(bar)),
      onClick: () =>
        edit((next) => {
          if (p) next.sheet.polyrhythms = rhythms.map((r) => (r === p ? { ...r, hits: [] } : r));
          else for (const b of next.sheet.bars[barIndex]) b.hits = [];
        }),
    };
    if (!p) return [clear];
    return [
      {
        label: 'Beats covered',
        value: capitalise(describeSpan(sheet, p)),
        onClick: () => {
          setCovering(true);
          focusSoon(() => preview.current?.querySelector<HTMLElement>('[role="slider"]'));
        },
      },
      clear,
      { label: 'Remove rhythm', destructive: true, onClick: () => removeRhythm(layer) },
    ];
  };
  /** Select from one place to another, both in the score's own count. The editor stays on the
   * first one touched. */
  function extend(change: Partial<Draft>, to: Scope) {
    select(change, undefined, to);
    setEditing(undefined);
    setPicking(false);
  }
  function extendBars(from: number, to: number) {
    const [a, b] = barsTogether(sheet, from, to);
    const start = from <= to ? a : b;
    const end = from <= to ? b : a;
    extend(
      start === barIndex && !rhythm ? {} : beatPlace(start, start === barIndex ? beatIndex : 0),
      { kind: 'bars', to: end },
    );
  }
  // Coming back to where it began puts a selection of beats or steps down.
  function extendBeats(from: number, to: number) {
    const { bar, beat } = beatsOf[from];
    extend(from === here && !rhythm ? {} : beatPlace(bar, beat), {
      kind: 'beats',
      to: to === from ? undefined : to,
    });
  }
  function extendSteps(from: number, to: number) {
    extend(
      from === (rhythm ? step : cursorStep())
        ? {}
        : rhythm
          ? stepPlace(sheet, draft.rhythm!, from)
          : pointPlace(sheet, steps[from]),
      { kind: 'steps', to: to === from ? undefined : to },
    );
  }
  const cursorStep = () => stepIndexOf(steps, { bar: barIndex, beat: beatIndex, tick: stepTick });
  /** The steps that a selection of beats or steps takes in. */
  const stepsOfRange = ({ kind, from, to }: Selection): Range =>
    kind === 'steps'
      ? [from, to]
      : [steps.findIndex((s) => s.index === from), steps.findLastIndex((s) => s.index === to)];
  function selectWhole(next: Selection) {
    const whole = onPage(sheet, next);
    extend(startOf(sheet, whole), { kind: whole.kind, to: whole.to });
  }
  /** Put down any selection, and stay where the editor is. */
  function deselect() {
    select({}, undefined, { kind: rhythm ? 'steps' : scopeKind === 'bars' ? 'bars' : 'beats' });
  }
  /** Take on a changed score with a selection in it. */
  function apply(outcome: Outcome & { lift?: Lift }) {
    if ('error' in outcome) {
      setNotice(outcome.error);
      return;
    }
    const selected = repeating ? onPage(outcome.sheet, outcome.selection) : outcome.selection;
    const { kind, to } = selected;
    const kept = edit((next) => {
      next.sheet = outcome.sheet;
      Object.assign(next, startOf(next.sheet, selected));
    });
    if (!kept) return;
    setScope({ kind, to });
    lift.current = outcome.lift;
    if (outcome.notice) setNotice(outcome.notice);
  }
  /** Add or delete bars, and go to one of those there are then. */
  function changeBars(plan: RepeatPlan, bar: number) {
    const changed = settleRepeat(sheet, plan);
    if ('error' in changed) return setNotice(changed.error);
    const at = Math.min(bar, changed.sheet.bars.length - 1);
    edit((next) => Object.assign(next, { sheet: changed.sheet }, beatPlace(at, 0)));
    if (changed.notice) setNotice(changed.notice);
  }
  function removeBars(first: number, last: number) {
    changeBars(deleteBars(sheet, [first, last]), first);
    if (sheet.bars.length - (last - first + 1) === 1)
      focusSoon(() => controls.current?.querySelector<HTMLButtonElement>('[aria-label="Add bar"]'));
  }
  function changeRange(action: RangeAction) {
    if (!selection) return;
    const keep = (next?: DrumSheet) => next && apply({ sheet: next, selection });
    if (action === 'earlier' || action === 'later')
      apply(moveSelection(sheet, selection, action === 'later' ? 1 : -1, lift.current));
    else if (action === 'crescendo' || action === 'diminuendo')
      keep(hairpinSelection(sheet, selection, action));
    else if (action === 'swell') {
      const swell = swellSelection(sheet, selection, drum);
      if ('error' in swell) setNotice(swell.error);
      else keep(swell.sheet);
    } else if (action === 'repeat') {
      if (fillsBars) setRepeating(true);
      else apply(repeatSelection(sheet, selection));
    } else if (action === 'rest') {
      const outcome = makeMultiBarRest(sheet, range);
      if ('error' in outcome) setNotice(outcome.error);
      else {
        edit((next) =>
          Object.assign(next, { sheet: outcome.sheet }, beatPlace(outcome.selection.from, 0)),
        );
        setScope({ kind: 'bars' });
        if (outcome.notice) setNotice(outcome.notice);
      }
    } else if (action === 'fill')
      keep(fillSelection(sheet, selection, drum, soundBrush(instrument, brush)));
    else if (action === 'clear') keep(clearSelection(sheet, selection));
    else removeBars(copied.from, copied.to);
  }
  /** A tap on a brush goes onto the note in Focus or the selected notes, or stays on for new hits. */
  function pickBrush({ name, brush: choice }: BrushChoice) {
    setNotice('');
    if (focused) {
      const next = brushHits([{ hits: beat.hits, choose: (h) => h === focused }], choice);
      if (next)
        edit((_, layer) => {
          layer.hits = next[0];
        });
      else setNotice(`The other hand plays the graces here.`);
    } else if (selection) {
      const next = brushSelection(sheet, selection, choice);
      if (next) apply({ sheet: next, selection });
      else
        setNotice(
          `No notes there take ${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name.toLowerCase()}.`,
        );
    } else setBrush(toggleBrush(brush, choice));
  }
  // ---- Sticking
  const strokePlace = (at: (typeof strokes)[number]) =>
    rhythm ? stepPlace(sheet, draft.rhythm!, at.tick) : pointPlace(sheet, at);
  function toggleSticking() {
    setNotice('');
    setSticking(!sticking);
    if (sticking || selection) return;
    // Start on a note, so that the first tap has one to go on.
    const all = handStrokes(sheet, draft.rhythm);
    const first =
      all.find((s) =>
        rhythm
          ? s.tick >= step
          : comparePoint(s, { bar: barIndex, beat: beatIndex, tick: stepTick }) >= 0,
      ) ?? all[0];
    if (first) select(strokePlace(first), undefined, { kind: 'steps' });
  }
  function toStroke(i: number, moved?: Motion) {
    const to = strokes[i];
    if (to) select(strokePlace(to), moved, { kind: 'steps' });
  }
  function writeHand(hand: Hand) {
    const at = strokes[strokeAt] ? strokeAt : nextStroke(1);
    if (at === undefined) return;
    const after = strokes[at + 1] ?? strokes[at];
    const next = setHands(sheet, [strokes[at]], () => hand);
    if (
      edit(
        (d) => Object.assign(d, { sheet: next }, strokePlace(after)),
        after.beat !== beatIndex || after.bar !== barIndex ? 'forward' : undefined,
      )
    )
      setScope({ kind: 'steps' });
  }
  /** The stroke before or after the cursor. */
  function nextStroke(by: -1 | 1) {
    if (strokeAt >= 0) return strokes[strokeAt + by] && strokeAt + by;
    const at = { bar: barIndex, beat: beatIndex, tick: stepTick };
    const later = (s: (typeof strokes)[number]) => (rhythm ? s.tick - step : comparePoint(s, at));
    const i =
      by > 0 ? strokes.findIndex((s) => later(s) > 0) : strokes.findLastIndex((s) => later(s) < 0);
    return i < 0 ? undefined : i;
  }
  function writeSticking(next: DrumSheet, on = false) {
    if (selection) {
      apply({ sheet: next, selection });
      return;
    }
    // After a pattern the next bar is ready for the same again.
    const after = on ? strokes[strokes.indexOf(stuck.at(-1)!) + 1] : undefined;
    if (
      edit(
        (d) => Object.assign(d, { sheet: next }, after && strokePlace(after)),
        after && 'forward',
      )
    )
      setScope({ kind: 'steps' });
  }
  function copy() {
    const [from, to] = range;
    const clip =
      scopeKind === 'bars'
        ? copyBars(sheet, from, to)
        : scopeKind === 'beats'
          ? copyBeats(sheet, from, to)
          : rhythm
            ? copyCounts(rhythm, from, to)
            : copySteps(sheet, from, to);
    writeDrumClipboard(clip);
    setClipboard(clip);
    setCopiedScope(scope);
    setNotice('');
    setDone({ action: 'copy', text: `Copied ${copyName}` });
  }
  function paste() {
    if (!clipboard) return;
    if (rhythm && !barRange && (clipboard.kind === 'counts' || clipboard.kind === 'steps')) {
      const hits = pasteCounts(rhythm, selection ? range[0] : step, clipboard);
      if (!hits) setNotice('Those notes don’t fit from here.');
      else if (JSON.stringify(hits) === JSON.stringify(rhythm.hits))
        setNotice('Already here. Choose where to paste it.');
      else {
        edit((_, layer) => {
          layer.hits = hits;
        });
        setDone({ action: 'paste', text: `Pasted ${describeClipboard(clipboard)}` });
      }
      return;
    }
    // Straight after a copy the same range is still selected. Pasting over it would do nothing,
    // so new bars go in after it instead.
    const again =
      !!selection &&
      scope === copiedScope &&
      (scopeKind === 'bars' || prefs.drumPasteMode === 'new-bar');
    // A selection dragged backwards starts before the place the editor is on.
    const at =
      scopeKind === 'bars' || rhythm
        ? { bar: barIndex, beat: beatIndex, tick: rhythm ? 0 : stepTick }
        : scopeKind === 'beats'
          ? { ...beatsOf[range[0]], tick: selection ? 0 : stepTick }
          : steps[range[0]];
    const result = pasteClipboard(sheet, clipboard, {
      mode: prefs.drumPasteMode,
      barIndex: scopeKind === 'bars' ? range[1] : at.bar,
      // A linked bar or multi-bar rest hides its beats, so it has no place of its own to start from.
      beatIndex: barLocked ? 0 : at.beat,
      stepTick: barLocked ? 0 : at.tick,
      selectedBars: again ? undefined : barRange,
      selectedBeats: !again && selection?.kind === 'beats' ? [at.beat, at.beat] : undefined,
      selectedSteps: !again && selection?.kind === 'steps',
    });
    if ('error' in result) {
      setNotice(result.error);
      return;
    }
    if (musicKey(result.sheet) === musicKey(sheet)) {
      setNotice('Already here. Choose where to paste it.');
      return;
    }
    const activeTool = document.activeElement;
    const pasted = edit((next) => {
      next.sheet = result.sheet;
      // The pasted music can bring another grid. Stay on the step where it starts.
      Object.assign(next, pointPlace(result.sheet, result));
    }, 'forward');
    if (!pasted) return;
    if (activeTool?.closest(PAD_TOOLS)) refocusTool.current = activeTool;
    if (result.notice) setNotice(result.notice);
    else setDone({ action: 'paste', text: `Pasted ${describeClipboard(clipboard)}` });
  }
  /** `layer` holds the hits on the pad: the chosen beat, or the chosen polyrhythm. */
  function edit(fn: (next: Draft, layer: Pick<DrumBeat, 'hits'>) => void, move?: Motion): boolean {
    // History shares untouched measures, even on a long score.
    const bars = sheet.bars.slice();
    bars[barIndex] = structuredClone(bar);
    const next = { ...draft, sheet: { ...sheet, bars } };
    if (rhythm)
      next.sheet.polyrhythms = rhythms.map((p) => (p === rhythm ? structuredClone(p) : p));
    fn(next, rhythm ? next.sheet.polyrhythms![draft.rhythm!] : bars[barIndex][beatIndex]);
    const chosen = next.sheet.polyrhythms?.[next.rhythm ?? -1];
    // A grid, split or metre change must not erase an off-grid direction,
    // even on an otherwise empty beat that follows the selected grid.
    if (
      next.sheet.expressions === sheet.expressions &&
      sheet.expressions?.some((e) => !onGrid(next.sheet, e.at) || !onGrid(next.sheet, endOf(e)))
    ) {
      setNotice('That change would move a phrase mark.');
      return false;
    }
    syncMusic(next.sheet);
    // Repeats can drop, reorder or hide polyrhythms.
    const repeat = chosen && signAt(next.sheet, chosen.bar);
    const hidden = !!repeat && repeat.kind !== 'written';
    const at = chosen && !hidden ? (next.sheet.polyrhythms?.indexOf(chosen) ?? -1) : -1;
    if (at >= 0)
      Object.assign(next, stepPlace(next.sheet, at, Math.min(next.step, chosen!.steps - 1)));
    else if (next.rhythm !== undefined) Object.assign(next, beatPlace(next.bar, 0));
    if (JSON.stringify(next.sheet) !== JSON.stringify(draft.sheet)) {
      setPast([...past.slice(-79), { ...draft, chosen: selection }]);
      setFuture([]);
    }
    select(next, move);
    // A rhythm that reaches into a repeat, or out of what it repeats, leaves it written out.
    if (chosen && losesMarks({ signs: sheet.signs }, { signs: next.sheet.signs }))
      setNotice(LOST_MARKS);
    return true;
  }
  function undo(redo = false, moveFocus = false) {
    const source = redo ? future : past;
    if (!source.length) return;
    const { chosen, ...previous } = source.at(-1)!;
    const left = { ...draft, chosen: selection };
    const willEmpty = source.length === 1;
    setPast(redo ? [...past, left] : past.slice(0, -1));
    setFuture(redo ? future.slice(0, -1) : [...future, left]);
    if (repeating) {
      const { sheet, bar } = previous;
      const again = onPage(sheet, chosen ?? { kind: 'bars', from: bar, to: bar });
      extend({ ...previous, ...startOf(sheet, again) }, { kind: again.kind, to: again.to });
    } else select(previous);
    if (moveFocus && willEmpty) {
      focusSoon(() => (redo ? undoBtn.current : redoBtn.current));
    }
  }
  /** Tap a drum at a step of a beat in this bar, the chosen one unless `at` says otherwise. */
  function hit(p: Position, at = { beat: beatIndex, part }, played = brush) {
    setInstrument({ drum: p.drum, technique: p.technique });
    let written: DrumHit | undefined;
    edit((next, layer) => {
      Object.assign(next, { ...at, step: p.step });
      const target = rhythm ? layer : next.sheet.bars[barIndex][at.beat];
      const { start, length, division } = rhythm
        ? cell
        : beatCells(bar[at.beat], lengths[at.beat])[at.part];
      const tick = start + gridTick(p.step, length, division);
      paintHit(target, { tick, drum: p.drum }, soundBrush(p, played));
      written = target.hits.find((h) => h.tick === tick && h.drum === p.drum);
    });
    if (written) audition([written]);
    setScope({ kind: rhythm ? 'steps' : 'beats' });
  }
  function grid(n: number) {
    // A selection takes the grid wherever its notes allow it.
    if (selection && selection.rhythm === undefined) {
      const { sheet: next, kept } = gridSelection(sheet, selection, n);
      const [from, to] = [
        selectedSteps(sheet, selection)[0],
        selectedSteps(sheet, selection).at(-1)!,
      ];
      const whole: Selection =
        selection.kind === 'steps' ? { kind: 'beats', from: from.index, to: to.index } : selection;
      apply({ sheet: next, selection: whole });
      if (kept) setNotice(`${pluralize(kept, 'beat')} kept as written, to keep every note.`);
      return;
    }
    if (!fitsGrid(cellHits(beat, cell), cell.length, n, cell.start)) {
      setNotice(`Move off-grid hits or clear this ${beat.split ? 'quaver' : 'beat'} first.`);
      selectedGrid.current?.focus({ preventScroll: true });
      return;
    }
    edit((next) => {
      const current = next.sheet.bars[barIndex][beatIndex];
      if (current.split) current.split[part].division = n;
      // Choose the starting grid for empty beats as well. Occupied neighbours never change.
      else
        next.sheet.bars[barIndex].forEach((item, i) => {
          const here = (p: Point) => p.bar === barIndex && p.beat === i;
          const marked = sheet.expressions?.some((e) => here(e.at) || here(endOf(e)));
          if (
            item === current ||
            (!marked && !item.hits.length && !item.split && lengths[i] === length)
          )
            item.division = n;
        });
      next.step = 0;
    });
  }
  /** Split the beat into eighths, keeping the selected step, or join it back up. */
  function toggleSplit() {
    if (beat.split) {
      const joined = joinBeat(beat, length);
      if (!joined) {
        setNotice('Quavers differ. Clear one to join.');
        return;
      }
      edit((next) => {
        next.sheet.bars[barIndex][beatIndex] = joined;
        next.part = 0;
        const fits = fitsGrid([{ tick: stepTick, drum }], length, joined.division);
        next.step = fits ? gridStep(stepTick, length, joined.division) : 0;
      }, 'join');
      return;
    }
    const split = splitBeat(beat, length);
    if (!split?.split) {
      setNotice(`${gridName(beat.division)} fill the beat. Clear to split.`);
      return;
    }
    const to = Math.floor(stepTick / PART_LENGTH);
    const { division } = split.split[to];
    const local = stepTick - to * PART_LENGTH;
    edit((next) => {
      next.sheet.bars[barIndex][beatIndex] = split;
      next.part = to;
      const fits = fitsGrid([{ tick: local, drum }], PART_LENGTH, division);
      next.step = fits ? gridStep(local, PART_LENGTH, division) : 0;
    }, 'split');
  }
  function fill() {
    const all: Selection = rhythm
      ? { kind: 'steps', from: 0, to: rhythm.steps - 1, rhythm: draft.rhythm }
      : { kind: 'bars', from: barIndex, to: barIndex };
    edit((next) => {
      next.sheet = fillSelection(sheet, all, drum, soundBrush(instrument, brush));
    });
  }
  function takeMetre({ sheet: next, bar, loose }: MetreChange) {
    const kept = edit((d) => {
      d.sheet = next;
      // A rhythm on show stays there, on whichever beat now starts with it, unless one had to go.
      if (rhythm && next.polyrhythms?.length === rhythms.length) return;
      const same = !!next.bars[bar][beatIndex] && !rhythm;
      Object.assign(d, beatPlace(bar, same ? beatIndex : 0));
    });
    if (kept && loose) setNotice(LOST_MARKS);
  }
  function pickMetre(meter: DrumMeter) {
    const plain = plainChange(sheet, barIndex, meter);
    if (plain) takeMetre(plain);
    else if (
      signatureOf(meter) === signatureOf(activeMeter) &&
      !changeMetre(sheet, barIndex, meter, 'bar', 'fit')
    )
      setNotice('A rhythm in this bar runs across those groups.');
    else setMetre(meter);
  }
  /** A blank bar after this one, or after the selected ones. */
  function addBar() {
    const plan = addBlank(sheet, barRange ?? joined);
    changeBars(plan, plan.selection.from);
  }
  function addRestBar() {
    if (activeRest) {
      restInputRef.current?.focus({ preventScroll: true });
      return;
    }
    const outcome = addOrConvertRest(sheet, unit.end);
    if ('error' in outcome) {
      setNotice(outcome.error);
      return;
    }
    edit((next) =>
      Object.assign(next, { sheet: outcome.sheet }, beatPlace(outcome.selection.from, 0)),
    );
    setScope({ kind: 'bars' });
    if (outcome.notice) setNotice(outcome.notice);
  }
  function resizeActiveRest(count: number) {
    if (!activeRest) return;
    const outcome = resizeMultiBarRest(sheet, activeRest.bar, count);
    if ('error' in outcome) {
      setNotice(outcome.error);
      return;
    }
    edit((next) => Object.assign(next, { sheet: outcome.sheet }, beatPlace(activeRest.bar, 0)));
    setScope({ kind: 'bars' });
    if (outcome.notice) setNotice(outcome.notice);
  }
  function writeOutActiveRest() {
    if (!activeRest) return;
    const outcome = writeOutMultiBarRest(sheet, activeRest.bar);
    if ('error' in outcome) {
      setNotice(outcome.error);
      return;
    }
    edit((next) => Object.assign(next, { sheet: outcome.sheet }, beatPlace(activeRest.bar, 0)));
    setScope({ kind: 'bars' });
  }
  function duplicateBar() {
    edit((next) => {
      const { sheet: grown, bar } = insertBars(next.sheet, unit.start, true, unit.end);
      Object.assign(next, { sheet: grown }, beatPlace(bar, 0));
    });
  }
  const barsLeft = sheet.bars.length - (joined[1] - joined[0] + 1);
  const canRepeat = rhythm ? active.length > 0 && step + 1 < rhythm.steps : beat.hits.length > 0;
  /** Play the beat, or the step of a rhythm, again straight after it, and go there. */
  function repeat() {
    const next = repeatSelection(
      sheet,
      rhythm
        ? { kind: 'steps', from: step, to: step, rhythm: draft.rhythm }
        : { kind: 'beats', from: here, to: here },
    );
    if ('error' in next) {
      setNotice(next.error);
      return;
    }
    const to = scoreBeats(next.sheet)[next.selection.from];
    edit(
      (d) =>
        Object.assign(
          d,
          { sheet: next.sheet },
          rhythm ? { step: next.selection.from } : beatPlace(to.bar, to.beat),
        ),
      rhythm ? undefined : 'forward',
    );
    if (next.notice) setNotice(next.notice);
    if (rhythm && step + 2 === rhythm.steps) focusSoon(() => clearBtn.current);
  }
  function updateHit(hit: DrumHit, patch: Partial<DrumHit>) {
    audition([{ ...hit, ...patch }]);
    edit((_, b) => {
      const h = b.hits.find((n) => n.drum === hit.drum && n.tick === hit.tick)!;
      if (h.mark === 'flam') {
        delete h.mark;
        h.stroke = 'flam';
      }
      Object.assign(h, patch);
    });
    setPicking(false);
  }
  function focusHit(hit?: DrumHit) {
    setNotice('');
    if (hit) select(stepOnPad(gridStep(hit.tick - cell.start, cell.length, cell.division)));
    setEditing(hit?.drum);
    setPicking(false);
    if (!focused || !hit)
      focusSoon(() =>
        controls.current?.querySelector(
          hit ? '[aria-label="Finish focus"]' : '[data-focus-trigger]',
        ),
      );
  }
  function grace(hit: DrumHit, d?: Drum) {
    if (!d) {
      focusHit(hit);
      setPicking(true);
      return;
    }
    if (d !== hit.drum && !graceSources.includes(d)) {
      setNotice('Choose the same drum, snare or a tom.');
      return;
    }
    updateHit(hit, { graceFrom: d === hit.drum ? undefined : d });
  }
  function changeLane(base: Drum, choice: LaneOption) {
    const current = laneHits[base];
    if (current) {
      // Variants share a staff position. Preserve the hit and its markings,
      // changing the hat technique only when cycling hat sounds.
      updateHit(current, {
        drum: choice.drum,
        ...(base === 'hat' && { technique: choice.technique }),
      });
    } else {
      audition([{ tick: 0, drum: choice.drum, technique: choice.technique }]);
    }
    setLaneChoices((prev) => ({ ...prev, [base]: choice }));
    setInstrument(choice);
    if (base === 'hat' && (brush.technique === 'half-open' || brush.technique === 'bark'))
      setBrush(toggleBrush(brush, { technique: brush.technique }));
    setNotice('');
    setDone({ action: 'lane', text: soundName(choice) });
  }
  function chooseKitLayer(to: number) {
    if (to === layer || to < 0 || to >= layers) return;
    setNotice('');
    if (slimMode) setSlimPage(to);
    else setExtra(to === 1);
  }
  // Keep taps native. Once a horizontal swipe wins, capture it on the kit so
  // releasing over a different drum cannot also write a note.
  const swipe = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  // Without cancelling the native fling, the first tap after a fast swipe
  // can stop the fling instead of playing the drum. Leave vertical scroll alone.
  const kitRef = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const move = (event: TouchEvent) => {
      if (swipe.current?.moved && event.cancelable) event.preventDefault();
    };
    node.addEventListener('touchmove', move, { passive: false });
    return () => node.removeEventListener('touchmove', move);
  }, []);
  const kitSwipe = {
    ref: kitRef,
    onPointerDown(e: PointerEvent<HTMLDivElement>) {
      if (!e.isPrimary || e.button !== 0) return;
      swipe.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    },
    onPointerMove(e: PointerEvent<HTMLDivElement>) {
      const start = swipe.current;
      if (!start || start.id !== e.pointerId || start.moved || !e.buttons) return;
      const dx = Math.abs(e.clientX - start.x);
      if (dx < 10 || dx < Math.abs(e.clientY - start.y)) return;
      start.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerUp(e: PointerEvent<HTMLDivElement>) {
      const start = swipe.current;
      if (!start || start.id !== e.pointerId) return;
      swipe.current = null;
      const dx = e.clientX - start.x;
      if (!start.moved || Math.abs(dx) < 30 || Math.abs(dx) < Math.abs(e.clientY - start.y)) return;
      chooseKitLayer(layer + (dx < 0 ? 1 : -1));
    },
    onPointerCancel() {
      swipe.current = null;
    },
  };
  function pickKitDrum(d: Drum) {
    if (focused) {
      if (selecting) {
        grace(focused, d);
        // The chosen drum can become disabled again as soon as picking ends.
        focusSoon(() => graceChoice.current);
      } else {
        const h = active.find((h) => h.drum === d);
        if (h) focusHit(h);
      }
      return;
    }
    if (locked) {
      setNotice('');
      setInstrument({ drum: d });
      audition([{ tick: 0, drum: d }]);
    } else hit({ step, drum: d });
  }

  function selectedButton(label: string) {
    const button = controls.current?.querySelector<HTMLButtonElement>(
      `[aria-label="${label}"] [aria-pressed="true"]`,
    );
    return button?.offsetWidth && getComputedStyle(button).visibility === 'visible' ? button : null;
  }

  // A repeat or paste can move to a linked bar and replace the focused control.
  useLayoutEffect(() => {
    const before = refocusTool.current;
    refocusTool.current = null;
    if (!before || document.activeElement !== document.body) return;
    const command = before.getAttribute('data-pad-command');
    const replacement =
      command &&
      controls.current?.querySelector<HTMLButtonElement>(
        `[data-pad-command="${command}"]:enabled:not([inert] *)`,
      );
    (replacement || selectedButton('Count') || selectedButton('Bars'))?.focus({
      preventScroll: true,
    });
  });

  function restoreToolFocus(event: KeyboardEvent, toStave = false) {
    if (!(event.target instanceof Element)) return;
    if (watching && beatsRow.current?.contains(event.target)) {
      focusSoon(() => selectedButton('Select beat') ?? selectedButton('Bars'));
      return;
    }
    if (!event.target.closest(PAD_TOOLS)) return;
    focusSoon(
      () =>
        (toStave && selectedButton('Select beat')) ||
        selectedButton('Count') ||
        selectedButton('Bars'),
    );
  }
  /** Go some steps, beats or bars on through the score, or stretch the selection as far. */
  function travel(kind: Selection['kind'], by: -1 | 1, stretch = false) {
    if (stretch) {
      // A selection keeps its kind as it grows.
      const unit = selection?.kind ?? kind;
      const from = { bars: barIndex, beats: here, steps: rhythm ? step : cursorStep() }[unit];
      const to = (selection ? scopeEnd! : from) + by;
      const count = {
        bars: sheet.bars.length,
        beats: beatsOf.length,
        steps: rhythm ? rhythm.steps : steps.length,
      }[unit];
      if (to < 0 || to >= count) return;
      if (unit === 'bars') extendBars(from, to);
      else if (unit === 'beats') extendBeats(from, to);
      else extendSteps(from, to);
      return;
    }
    const moved = by > 0 ? 'forward' : 'back';
    if (kind === 'steps' && rhythm) {
      if (step + by >= 0 && step + by < rhythm.steps)
        select(stepOnPad(step + by), undefined, { kind: 'steps' });
      return;
    }
    if (kind !== 'bars' && !barLocked) {
      const to = kind === 'beats' ? beatsOf[here + by] : steps[cursorStep() + by];
      if (!to) return;
      if (barLinked(to.bar)) {
        // Linked bars have no editable pad or beat to take keyboard focus.
        focusSoon(() =>
          controls.current?.querySelector('[aria-label="Bars"] [aria-pressed="true"]'),
        );
        return chooseBar(to.bar);
      }
      const next = pointPlace(sheet, { tick: 0, ...to });
      const same = next.bar === barIndex && next.beat === beatIndex && next.part === part;
      select(next, same ? undefined : moved, { kind });
      return;
    }
    const targetUnit = barUnits[activeUnitIndex + by];
    if (targetUnit) chooseBar(targetUnit.start);
  }
  /** Notes and moves from a keyboard. Says whether the key did anything. Only moves repeat while
   * a key is held: writing would add bar after bar, or put a note in and take it out again. */
  function type(event: KeyboardEvent) {
    const key = event.altKey && event.code.startsWith('Key') ? event.code[3] : event.key;
    const letter = key.toLowerCase();
    const arrow = { ArrowLeft: -1, ArrowRight: 1 }[event.key] as -1 | 1 | undefined;
    if (arrow) {
      if (sticking && !event.shiftKey && !event.ctrlKey && !event.altKey) {
        const to = nextStroke(arrow);
        if (to !== undefined) {
          restoreToolFocus(event);
          toStroke(to, arrow > 0 ? 'forward' : 'back');
        }
      } else {
        const byBeat = event.ctrlKey || event.altKey;
        restoreToolFocus(event, byBeat);
        travel(byBeat ? 'beats' : 'steps', arrow, event.shiftKey);
      }
      return true;
    }
    if (event.ctrlKey || event.metaKey) return false;
    if (key === ' ') return false;
    const bars = { '[': -1, ']': 1, PageUp: -1, PageDown: 1 }[event.key] as -1 | 1 | undefined;
    if (bars) {
      restoreToolFocus(event, true);
      travel('bars', bars);
      return true;
    }
    if (event.repeat) return /^(\S|Backspace|Delete)$/.test(key);
    if (key.length === 1 || key === 'Backspace' || key === 'Delete') {
      restoreToolFocus(event);
    }
    if (key === '?') setPanel('keys');
    else if (letter === 'n') addBar();
    else if (barLocked) return false;
    else if (sticking && (letter === 'l' || letter === 'r')) writeHand(letter === 'l' ? 'L' : 'R');
    else if (letter in KEY_DRUMS) {
      const mark = event.shiftKey ? 'accent' : event.altKey ? 'ghost' : undefined;
      if (selection) deselect();
      hit({ step, drum: KEY_DRUMS[letter] }, undefined, mark ? { ...brush, mark } : brush);
    } else if (letter in KEY_BRUSHES) pickBrush(BRUSHES.find((b) => b.id === KEY_BRUSHES[letter])!);
    else if (letter === 'x') setBrush({});
    else if (letter === 'w') toggleSticking();
    else if (letter === 'e') {
      if (neighbours.length) focusHit(focused ? undefined : (active[0] ?? neighbours[0]));
    } else if (letter === 'd') {
      if (selection) changeRange('repeat');
      else if (canRepeat) repeat();
    } else if (/^[1-8]$/.test(key) && !rhythm) {
      if (grids[+key - 1]) grid(grids[+key - 1]);
    } else if (key === 'Backspace' || key === 'Delete') {
      if (selection) changeRange('clear');
      else if (active.length)
        edit((_, layer) => {
          layer.hits = layer.hits.filter((h) => h.tick !== stepTick);
        });
    } else return false;
    return true;
  }
  /** The writing keys that mean something on the Repeats page. */
  function repeatKey({ key, ctrlKey, metaKey, altKey, repeat }: KeyboardEvent) {
    const letter = key.toLowerCase();
    if (!/^[dn]$/.test(letter) || ctrlKey || metaKey || altKey) return false;
    if (barRange && selection && !repeat)
      apply(
        letter === 'd'
          ? repeatSelection(sheet, selection)
          : settleRepeat(sheet, addBlank(sheet, barRange)),
      );
    return true;
  }
  // Repeat and the bar actions can disable themselves, returning focus to the
  // document. Keep shortcuts here so they cannot undo a surrounding chart edit.
  const handleKeys = useEffectEvent((event: KeyboardEvent) => {
    const { target } = event;
    if (
      confirmKind ||
      panel ||
      metre ||
      covering ||
      event.defaultPrevented ||
      // The tabs, menus and fields have keys of their own.
      (target instanceof Element &&
        target.closest(
          'input, textarea, select, [contenteditable], [role="menu"], [aria-haspopup="menu"][aria-expanded="true"]',
        )) ||
      // The recording takes navigation keys, but leave the drum keys live after scrubbing.
      ((event.key.startsWith('Arrow') || event.key === 'PageUp' || event.key === 'PageDown') &&
        target instanceof Element &&
        target.closest('[role="slider"]')) ||
      (event.key.startsWith('Arrow') &&
        target instanceof Element &&
        target.closest('[aria-label="Bars"]') &&
        !beatsRow.current?.contains(target))
    )
      return;
    if (!(repeating ? repeatKey(event) : type(event))) return;
    event.preventDefault();
    event.stopPropagation();
  });
  function closeDetails() {
    setDetails(false);
    focusSoon(() => detailsButton.current);
  }
  const handleHistory = useEffectEvent((event: KeyboardEvent) => {
    if (
      confirmKind ||
      panel ||
      metre ||
      event.defaultPrevented ||
      (event.target instanceof Element && event.target.closest('[role="menu"]')) ||
      event.altKey ||
      !(
        event.metaKey ||
        event.ctrlKey ||
        (event.key === 'Escape' &&
          !repeating &&
          !event.isComposing &&
          (details || covering || selection || (sticking && !focused)))
      )
    )
      return;
    if (event.key === 'Escape') {
      // Back to the bar, not out of the sheet.
      event.preventDefault();
      event.stopPropagation();
      if (details) return closeDetails();
      if (selection) return deselect();
      if (!covering) return setSticking(false);
      setCovering(false);
      setReach(undefined);
      focusSoon(() =>
        preview.current?.querySelector<HTMLElement>('[data-layer][aria-pressed="true"]'),
      );
      return;
    }
    if (
      event.target instanceof Element &&
      event.target.closest('input, textarea, [contenteditable]')
    )
      return;
    const key = event.key.toLowerCase();
    if ((key === 'c' || key === 'v') && !event.shiftKey && !repeating) {
      // Leave text that someone has highlighted to the browser.
      if (key === 'c' ? !canCopy || getSelection()?.toString() : !canPaste) return;
      event.preventDefault();
      if (event.repeat) return;
      if (key === 'c') copy();
      else paste();
      return;
    }
    if (key !== 'z' && !(event.ctrlKey && key === 'y')) return;
    event.preventDefault();
    restoreToolFocus(event);
    undo(event.shiftKey || key === 'y');
  });
  useEffect(() => {
    if (fullScreen) return;
    const onKey = (event: KeyboardEvent) => {
      handleHistory(event);
      handleKeys(event);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [fullScreen]);

  const fallback = standInName(sheet);
  /** The draft as it would be saved, to play. */
  const named = prepared;
  const statusTone = notice
    ? 'alert'
    : locked || selection || describeBrush(brush)
      ? 'locked'
      : undefined;
  const statusText =
    notice ||
    (focused
      ? selecting
        ? 'Pick a drum below or drag the grace'
        : hasGrace(focused)
          ? `Grace · ${KIT[focused.graceFrom ?? focused.drum].name} · tap or drag`
          : 'Tap a note or use the arrows'
      : '') ||
    done?.text ||
    (over ? 'Drag the ends over the beats it covers' : '') ||
    (selection ? `${capitalise(scopeName)} selected` : '') ||
    (sticking && !strokes.length ? 'Write some notes first' : '') ||
    (describeBrush(brush) &&
      `${describeBrush(brush)} brush${locked ? ` · ${soundName(instrument)} locked` : ''}`) ||
    (locked
      ? `${soundName(instrument)} locked · tap counts`
      : cell.part !== undefined
        ? `Beat ${beatIndex + 1} · ${partName(cell.part)}`
        : sourceMeter && activeMeter !== sourceMeter
          ? `Chart in ${sourceMeter} · example in ${activeMeter}`
          : group && !rhythm
            ? `Grouped ${group}`
            : '');
  const noticeInBar = !!referencePlayer && !details;
  const statusChip = !repeating && (
    <PadNotice event={alert ?? done} text={statusText} tone={statusTone} onDismiss={setNotice} />
  );
  const rangeOff = new Set<RangeAction>();
  if (selection) {
    if (!hasSelectedHits(sheet, selection))
      for (const action of ['earlier', 'later', 'clear'] as const) rangeOff.add(action);
    if (selection.rhythm !== undefined || selectedSteps(sheet, selection).length < 2)
      for (const action of ['crescendo', 'diminuendo', 'swell'] as const) rangeOff.add(action);
    if (selection.kind === 'bars') {
      const wholeRest =
        !!activeRest &&
        range[0] === activeRest.bar &&
        range[1] === activeRest.bar + activeRest.bars - 1;
      if ((range[0] === range[1] && barLocked) || wholeRest) rangeOff.add('fill');
      if (hasSelectedHits(sheet, selection) || wholeRest) rangeOff.add('rest');
      if (copied.to - copied.from + 1 === sheet.bars.length) rangeOff.add('remove');
    }
  }
  const barEmpty = rhythm ? !rhythm.hits.length : !barFilled(barIndex, barIndex);
  /** One pad for the chosen beat, or one for each beat of the bar where they fit side by side. */
  const pads = (() => {
    const pad = (at: { beat: number; part: number }) => {
      const beatHere = rhythm ? beat : bar[at.beat];
      const cellHere = rhythm ? cell : beatCells(beatHere, lengths[at.beat])[at.part];
      const chosen = at.beat === beatIndex && at.part === part;
      const start = beatsOf[here - beatIndex + at.beat].start + cellHere.start;
      const first = rhythm
        ? 0
        : stepIndexOf(steps, { bar: barIndex, beat: at.beat, tick: cellHere.start });
      const last = first + cellHere.division - 1;
      const on = selection && selection.kind !== 'bars' ? stepsOfRange(selection) : undefined;
      return {
        beat: beatHere,
        cell: cellHere,
        index: at.beat,
        length: rhythm ? length : lengths[at.beat],
        scopeKey: rhythm
          ? `rhythm:${draft.rhythm}`
          : `${barIndex}:${at.beat}:${beatHere.split ? at.part : 'beat'}`,
        ghosts: rhythms.length
          ? otherHits(
              sheet,
              draft.rhythm ?? -1,
              ...(rhythm ? padTimes : ([start, start + cellHere.length] as const)),
            )
          : [],
        step: chosen ? step : undefined,
        lit:
          on && on[0] <= last && on[1] >= first
            ? ([Math.max(on[0], first) - first, Math.min(on[1], last) - first] as Range)
            : undefined,
        empty: barEmpty && !statusText && chosen,
        onStep: (i: number) => {
          select(
            rhythm
              ? stepPlace(sheet, draft.rhythm!, i)
              : { ...beatPlace(barIndex, at.beat, at.part, i) },
            undefined,
            { kind: 'steps' },
          );
        },
        onStepRange: (a: number, b: number) => {
          extendSteps(first + a, first + b);
        },
        onHit: (p: Position) => hit(p, at),
      };
    };
    if (rhythm || focused || landscape || barLocked) return [pad({ beat: beatIndex, part })];
    const all = bar.flatMap((b, i) =>
      beatCells(b, lengths[i]).map((_, j) => ({ beat: i, part: j })),
    );
    const across = room.width - 70 - 5 * (all.length - 1) - (sideMode ? (slimMode ? 110 : 170) : 0);
    return (across / all.length >= PAD_MIN ? all : [{ beat: beatIndex, part }]).map(pad);
  })();
  const scopeHits = rhythm ? active : cellHits(beat, cell);
  const clearLabel = rhythm ? 'Clear step' : beat.split ? 'Clear quaver' : 'Clear beat';
  const clearBeatBtn = (
    <button
      ref={clearBtn}
      type="button"
      aria-label={clearLabel}
      title={clearLabel}
      disabled={!scopeHits.length}
      onClick={() => {
        edit((_, b) => {
          b.hits = b.hits.filter((h) => !scopeHits.some((s) => s.tick === h.tick));
        });
        focusSoon(() => selectedGrid.current);
      }}
    >
      <Eraser size={15} />
    </button>
  );
  const splitTitle = beat.split
    ? 'Join this beat back together'
    : `Split beat into ${length === 72 ? 'three' : 'two'} quavers`;
  const splitBtn = (
    <button
      ref={splitBtnRef}
      type="button"
      aria-label="Split beat"
      title={splitTitle}
      aria-pressed={!!beat.split}
      disabled={!!rhythm}
      onClick={() => {
        toggleSplit();
        focusSoon(() => splitBtnRef.current);
      }}
    >
      <SplitGlyph split={!!beat.split} />
    </button>
  );
  const kitDockToggleBtn = (
    <button
      ref={kitToggleBtn}
      type="button"
      className={`${styles.tool} ${styles.dockToggle}`}
      aria-label="Kit beside stave"
      title={sideMode ? 'Move kit below stave' : 'Move kit beside stave'}
      aria-pressed={sideMode}
      onClick={() => {
        toggleKitSide();
        focusSoon(() => kitToggleBtn.current);
      }}
    >
      {sideMode ? <PanelBottom size={15} /> : <PanelRight size={15} />}
    </button>
  );
  const repeatLabel = selection ? `Repeat ${scopeName}` : rhythm ? 'Repeat step' : 'Repeat beat';
  const repeatBeatBtn = (
    <button
      type="button"
      data-pad-command="repeat"
      aria-label={repeatLabel}
      title={repeatLabel}
      disabled={!selection && !canRepeat}
      onClick={(event) => {
        if (!fillsBars && event.currentTarget === document.activeElement)
          refocusTool.current = event.currentTarget;
        if (selection) changeRange('repeat');
        else repeat();
      }}
    >
      <Repeat2 size={15} />
    </button>
  );

  const SlimIcon = kitSlim
    ? sideMode
      ? UnfoldHorizontal
      : UnfoldVertical
    : sideMode
      ? FoldHorizontal
      : FoldVertical;
  const kitSlimToggleBtn = (
    <button
      type="button"
      className={`${styles.tool} ${styles.dockToggle}`}
      aria-label="Slim drum kit"
      title={kitSlim ? 'Full drum kit' : 'Slim kit (non-pad drums only)'}
      aria-pressed={kitSlim}
      onClick={toggleKitSlim}
    >
      <SlimIcon size={15} />
    </button>
  );

  const nextLayer = (layer + 1) % layers;
  const layerLabel = slimMode
    ? `Show drums · page ${nextLayer + 1} of ${layers}`
    : nextLayer
      ? 'Show extra kit'
      : 'Show main kit';
  const bank = layers > 1 && (
    <button
      type="button"
      className={styles.bank}
      aria-label={layerLabel}
      title={layerLabel}
      style={{ '--layer': layer } as CSSProperties}
      onClick={() => chooseKitLayer(nextLayer)}
    >
      {Array.from({ length: layers }, (_, i) => (
        <span key={i} />
      ))}
    </button>
  );
  const currentHit = focused ? neighbours.indexOf(focused) : -1;
  const selectedDrum = focused
    ? selecting
      ? (focused.graceFrom ?? focused.drum)
      : focused.drum
    : drum;
  const pickingFor = dragGrace ?? (selecting ? focused : undefined);
  const available = pickingFor
    ? new Set([...graceSources, pickingFor.drum])
    : focused
      ? activeDrums
      : undefined;
  const kitProps = {
    slim: slimMode,
    layer,
    available,
    locked: locked || !!focused,
    selectedDrum,
    activeDrums,
    onPick: pickKitDrum,
  };
  const fillButton = (
    <button
      type="button"
      className={styles.barOp}
      data-fam={drumFamily(drum)}
      disabled={rangeOff.has('fill')}
      onClick={() => (selection ? changeRange('fill') : fill())}
      aria-label={`Fill ${selection ? scopeName : rhythm ? 'steps' : 'bar'} · ${soundName(instrument)}`}
      title={`Fill ${selection ? scopeName : rhythm ? 'steps' : 'bar'} with ${soundName(instrument)}`}
    >
      <MiniNotehead drum={drum} />
      <small aria-hidden="true">Fill</small>
    </button>
  );
  const clipButtons = (
    <>
      <button
        type="button"
        className={styles.barOp}
        aria-label={`Copy ${copyName}`}
        title={`Copy ${copyName}`}
        data-ranged={!!selection || undefined}
        disabled={!canCopy}
        onClick={copy}
      >
        {done?.action === 'copy' ? <Check size={15} /> : <Copy size={15} />}
      </button>
      <button
        type="button"
        className={styles.barOp}
        aria-label={clipboard ? `Paste ${describeClipboard(clipboard)}` : 'Paste'}
        title={
          clipboard
            ? `Paste ${describeClipboard(clipboard)}`
            : 'Copy notes, beats or bars to paste them'
        }
        data-pad-command="paste"
        disabled={!canPaste}
        onClick={paste}
      >
        <ClipboardPaste size={15} />
      </button>
    </>
  );
  const focusButton = (
    <button
      type="button"
      aria-label="Focus"
      title="Focus"
      data-focus-trigger=""
      disabled={!neighbours.length}
      onClick={() => focusHit(active.find((h) => h.drum === drum) ?? active[0] ?? neighbours[0])}
    >
      <Focus size={15} />
    </button>
  );
  const padTools = (
    <div className={styles.padTools} data-pad-tools="" role="group" aria-label="Beat tools">
      {!barLocked && (
        <div>
          {clearBeatBtn}
          {splitBtn}
        </div>
      )}
      <div>{clipButtons}</div>
      {!barLocked && (
        <div>
          <button
            type="button"
            aria-pressed={locked}
            aria-label={`Lock instrument · ${soundName(instrument)}`}
            title={
              locked
                ? `Unlock ${soundName(instrument)}`
                : `Lock ${soundName(instrument)} to tap counts`
            }
            onClick={() => {
              setNotice('');
              setLocked(!locked);
            }}
          >
            {locked ? <LockKeyhole size={15} /> : <Unlock size={15} />}
          </button>
          {fillButton}
        </div>
      )}
      {!barLocked && focusButton}
      {barLocked && selection && fillButton}
    </div>
  );
  const scorePlay = (
    <EditorPlayButton
      player={player}
      className={styles.flank}
      disabled={!hasNotes}
      onToggle={togglePlay}
    />
  );
  const fullPlay = (
    <PlayFullScreen
      sheet={named}
      tempo={tempo}
      chartId={chartId}
      player={player}
      bar={selection?.kind === 'bars' ? range[0] : barIndex}
      className={styles.flank}
      disabled={!hasNotes}
    />
  );
  const beatSelector = (
    <div
      ref={beatsRow}
      hidden={!!over}
      aria-hidden={windowSlots.every((b) => barLinked(b.bar)) || undefined}
      className={styles.beats}
      role="group"
      aria-label="Select beat"
      {...beatDrag.row}
      data-beat-selector=""
    >
      {windowSlots.map(({ bar: b, beat: i, flat }, n) => {
        if (barLinked(b)) return null;
        const item = sheet.bars[b][i];
        const box = music.boxes[n];
        const current = !rhythm && b === barIndex && beatIndex === i;
        const named = b === barIndex ? `Beat ${i + 1}` : `Bar ${b + 1}, beat ${i + 1}`;
        const run = selection?.kind === 'beats' ? rangeProps(range, flat) : undefined;
        // A split beat offers each eighth as a joined segment under the stave.
        const cells = beatCells(item, beatsOf[flat].length);
        return cells.map((c, j) => (
          <button
            ref={(el) => {
              if (!j && b === barIndex) beatBtns.current[i] = el;
            }}
            type="button"
            key={`${flat}-${j}`}
            className={box.cells && styles.cellTab}
            data-edge={
              !box.cells ? undefined : !j ? 'start' : j === cells.length - 1 ? 'end' : 'middle'
            }
            data-current={(box.cells && current) || undefined}
            style={watching ? undefined : staveBox(box.cells?.[j] ?? box)}
            aria-label={box.cells ? `${named}, ${partName(j)}` : named}
            aria-pressed={current && part === j}
            {...run}
            onClick={(e) => (e.shiftKey ? extendBeats(here, flat) : choose(b, i, j))}
          >
            <span>{count(i, c.start, beatsOf[flat].length, c)}</span>
            {cellHits(item, c).length > 0 && <span className={styles.beatDot} aria-hidden="true" />}
          </button>
        ));
      })}
    </div>
  );
  const panelProps = {
    sheet,
    close: () => setPanel(undefined),
    change: (fn: (s: DrumSheet) => void) =>
      edit((next) => {
        fn(next.sheet);
      }),
  };
  return (
    <>
      <PillSheet
        title="Write sheet music"
        onBeforeDismiss={() => {
          if (mode === 'new') {
            if (hasNotes) {
              flushAutosave();
              setConfirmKind('keep');
              return false;
            }
            closedRef.current = true;
            cancelAutosave();
            if (didAutosaveRef.current) onDiscard?.(true);
            return true;
          }
          if (!hasNotes && dirty) {
            setConfirmKind('empty');
            return false;
          }
          if (mode === 'linked') {
            if (dirty && hasNotes) {
              finishLinked();
              return false;
            }
            closedRef.current = true;
            onCancel?.();
            return true;
          }
          flushAutosave();
          closedRef.current = true;
          return true;
        }}
        hideTitle
        closeLabel="Close sheet music"
        className={
          video ? `${styles.editor} ${styles.withVideo} ${reference.overVideo}` : styles.editor
        }
        sheetRef={modal}
        initialFocus=".pill-sheet-dismiss"
        onClose={() => {
          const { mode, hasNotes, dirty, prepared, initial, onSave, onAutosave } =
            latestSaveRef.current;
          if (mode === 'edit') {
            if (hasNotes && (dirty || didAutosaveRef.current)) onSave(prepared);
            else if (!hasNotes && didAutosaveRef.current) {
              onAutosave?.(initial);
              onSave(initial);
            }
          }
          onClose();
        }}
        actions={
          <>
            {noticeInBar && statusChip}
            <button
              ref={undoBtn}
              type="button"
              className={styles.tool}
              aria-label="Undo hit or change"
              disabled={!past.length}
              onClick={() => undo(false, true)}
            >
              <Undo2 size={17} />
            </button>
            {!(player.active && room.width < 640) && (
              <>
                <button
                  ref={redoBtn}
                  type="button"
                  className={styles.tool}
                  aria-label="Redo hit or change"
                  disabled={!future.length}
                  onClick={() => undo(true, true)}
                >
                  <Redo2 size={17} />
                </button>
                {!landscape && !focused && !barLocked && kitDockToggleBtn}
                {!focused && !barLocked && kitSlimToggleBtn}
              </>
            )}
            {room.width >= 640 && !landscape && (
              <button
                type="button"
                className={styles.tool}
                aria-label="Keyboard shortcuts"
                title="Keyboard shortcuts (?)"
                onClick={() => setPanel('keys')}
              >
                <Keyboard size={17} />
              </button>
            )}
            {player.active && (
              <EditorTransport
                player={player}
                sheet={sheet}
                className={styles.tool}
                onOptions={() => setPanel('play')}
              />
            )}
            <span className={styles.space} />
            {moreBelow && !video && (
              <button
                type="button"
                className={styles.tool}
                aria-label="Show remaining drum controls"
                onClick={() => {
                  const scroller = controls.current?.closest<HTMLElement>('.pill-sheet-body');
                  scroller?.scrollTo({ top: scroller.scrollHeight });
                  focusSoon(() =>
                    controls.current?.querySelector<HTMLElement>(
                      '[role="group"][aria-label="Drum kit"] button',
                    ),
                  );
                }}
              >
                <ChevronDown size={17} />
              </button>
            )}
            <PillHeroButton
              className={insert ? styles.insert : undefined}
              icon={!insert ? <Check size={15} /> : undefined}
              disabled={!hasNotes}
              onClick={() => {
                if (closedRef.current) return;
                if (mode === 'edit') {
                  flushAutosave();
                  closedRef.current = true;
                  modal.current?.close({ swap: 'now' });
                  return;
                }
                if (mode === 'linked') {
                  finishLinked();
                  return;
                }
                flushAutosave();
                closedRef.current = true;
                modal.current?.close({
                  swap: 'now',
                  onAfterClose: () => onSave(prepared),
                });
              }}
            >
              {insert ? (
                <>
                  <span>Insert</span>
                  <small>+ Save to Sheet Music</small>
                </>
              ) : mode === 'new' ? (
                'Save'
              ) : (
                'Done'
              )}
            </PillHeroButton>
          </>
        }
      >
        <div
          className={styles.body}
          ref={controls}
          // Hold still under a finger, so a hit goes where it was aimed.
          onPointerDownCapture={() => setFollowed(undefined)}
          data-video-view={compactVideo ? (watching ? 'video' : 'score') : undefined}
          data-kit-side={sideMode || undefined}
          data-kit-slim={slimMode || undefined}
        >
          <div
            className={styles.top}
            data-sheet-pinned={video || undefined}
            data-recording={referencePlayer ? (details ? 'details' : 'controls') : undefined}
          >
            {!noticeInBar && statusChip}
            {referencePlayer && (
              <button
                type="button"
                ref={detailsButton}
                className={styles.detailsButton}
                aria-label={
                  details ? 'Close score details' : `Score details, ${signatureOf(activeMeter)}`
                }
                onClick={() => {
                  if (details) closeDetails();
                  else {
                    setDetails(true);
                    focusSoon(() => nameInput.current);
                  }
                }}
              >
                {details ? <Check size={17} /> : 'Tt'}
              </button>
            )}
            {mount && (
              <div
                className={styles.recording}
                ref={mount}
                hidden={!referencePlayer || (details && !watching)}
                data-score-recording
              />
            )}
            {watching && !details && (
              <>
                {scorePlay}
                {fullPlay}
              </>
            )}
            <label className={styles.name} data-wrap={wrapTitle || undefined}>
              {wrapTitle && <span aria-hidden="true">{name || 'Name this score'}</span>}
              <input
                ref={nameInput}
                type="text"
                autoComplete="off"
                aria-label="Sheet name"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    e.currentTarget.blur();
                  }
                }}
                maxLength={SCORE_NAME_MAX}
                placeholder="Name this score"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            {switchRecording && (!referencePlayer || details) && (
              <button
                type="button"
                className={styles.videoSwitch}
                onClick={() => {
                  closeDetails();
                  if (!video) openVideo();
                  switchRecording();
                }}
              >
                {video ? <AudioLines size={16} /> : <Video size={16} />}
                {video ? 'Audio' : 'Video'}
              </button>
            )}
            {compactVideo && !details && (
              <button
                type="button"
                className={styles.videoSwitch}
                aria-label={watching ? 'Show score and pause video' : 'Show video'}
                onClick={watching ? () => setShowScore(true) : openVideo}
              >
                {watching ? <ListMusic size={16} /> : <Video size={16} />}
                {watching ? 'Score' : 'Video'}
              </button>
            )}
          </div>

          <div className={styles.score} ref={score}>
            <div className={styles.barStrip}>
              <div
                className={styles.barRow}
                ref={barRow}
                data-sheet-gesture={watching ? 'bars' : undefined}
                data-sheet-pinned={watching || undefined}
              >
                <span id="bar-signature" className="sr-only">
                  Bar {barIndex + 1} of {sheet.bars.length}
                </span>
                {showBars && (
                  <div
                    className={styles.barTabs}
                    role="group"
                    aria-label="Bars"
                    {...barDrag.row}
                    onScroll={
                      watching
                        ? (event) => {
                            // Each video unit occupies half the rail, including its counts.
                            const stride = barTabs.current[1]?.offsetTop;
                            if (stride)
                              setFirstVideoBar(Math.floor(event.currentTarget.scrollTop / stride));
                          }
                        : undefined
                    }
                  >
                    {barUnits.map((unit, uIndex) => {
                      const isCurrent = barIndex >= unit.start && barIndex <= unit.end;
                      const tabLabel = unit.rest
                        ? `Bars ${unit.start + 1}–${unit.end + 1}, ${unit.rest.bars}-bar rest`
                        : unit.end !== unit.start
                          ? `Bars ${unit.start + 1}–${unit.end + 1}, two-bar repeat`
                          : `Bar ${unit.start + 1}`;
                      // Engrave just the viewport and its neighbours. Keep the destination
                      // ready for keyboard jumps and the first frame after switching views.
                      const nearby =
                        Math.abs(uIndex - firstVideoBar) <= 3 ||
                        Math.abs(uIndex - activeUnitIndex) <= 1;
                      const tab = (
                        <button
                          ref={(el) => {
                            barTabs.current[uIndex] = el;
                          }}
                          type="button"
                          className={styles.barTab}
                          data-rest={unit.rest ? '' : undefined}
                          aria-label={tabLabel}
                          tabIndex={isCurrent ? 0 : -1}
                          aria-pressed={isCurrent}
                          {...unitRangeProps(barRange, unit.start, unit.end, barDrag.held)}
                          onClick={(e) => {
                            // The bar on show is there to select. Tapping it again puts it down.
                            if (e.shiftKey || (isCurrent && !barRange && e.detail))
                              extendBars(barIndex, unit.start);
                            else chooseBar(unit.start);
                          }}
                          onKeyDown={(e) => {
                            const fromIdx =
                              e.shiftKey && scope.kind === 'bars' && scope.to !== undefined
                                ? Math.max(
                                    0,
                                    barUnits.findIndex(
                                      (u) => scope.to! >= u.start && scope.to! <= u.end,
                                    ),
                                  )
                                : uIndex;
                            const toIdx = {
                              ArrowLeft: fromIdx - 1,
                              ArrowRight: fromIdx + 1,
                              ArrowUp: watching ? fromIdx - 1 : undefined,
                              ArrowDown: watching ? fromIdx + 1 : undefined,
                              Home: 0,
                              End: barUnits.length - 1,
                            }[e.key];
                            if (toIdx === undefined) return;
                            e.preventDefault();
                            const target = barUnits[toIdx];
                            if (!target) return;
                            if (e.shiftKey) {
                              extendBars(barIndex, target.start);
                              // Engrave the far end before it scrolls into view.
                              if (watching) setFirstVideoBar(toIdx);
                              barTabs.current[toIdx]?.scrollIntoView({
                                block: 'nearest',
                                inline: 'nearest',
                              });
                              return;
                            }
                            barTabs.current[toIdx]?.focus({ preventScroll: true });
                            barTabs.current[toIdx]?.click();
                          }}
                        >
                          <BarTab
                            sheet={sheet}
                            unit={unit}
                            preview={!watching ? 'thumb' : nearby ? 'stave' : null}
                          />
                        </button>
                      );
                      return (
                        <Fragment key={unit.start}>
                          {tab}
                          {watching && isCurrent && !barLocked && beatSelector}
                        </Fragment>
                      );
                    })}
                  </div>
                )}
                {hasTransport && <div ref={transport} data-score-recording />}
              </div>
              <div className={styles.barOps} role="group" aria-label="Bar actions">
                {selection ? (
                  <RangeTools
                    bars={selection.kind === 'bars'}
                    repeats={fillsBars}
                    onPad={!barLocked}
                    name={scopeName}
                    disabled={rangeOff}
                    onAction={changeRange}
                  />
                ) : (
                  <>
                    <button
                      ref={repeatsBtn}
                      type="button"
                      className={styles.barOp}
                      aria-haspopup="dialog"
                      title="See and change every repeat"
                      onClick={() => setRepeating(true)}
                    >
                      <RefreshCw size={15} />
                      <small>Repeats</small>
                    </button>
                    <button
                      type="button"
                      className={styles.barOp}
                      aria-label="Add bar"
                      title="Add bar"
                      onClick={addBar}
                    >
                      <Plus size={15} />
                      <small aria-hidden="true">Add</small>
                    </button>
                    <button
                      type="button"
                      className={styles.barOp}
                      aria-label="Multi-bar rest"
                      title="Add or convert to a multi-bar rest"
                      aria-pressed={!!activeRest}
                      onClick={addRestBar}
                    >
                      <RestBarIcon width={17} height={15} />
                      <small aria-hidden="true">Rest</small>
                    </button>
                    <button
                      type="button"
                      className={styles.barOp}
                      aria-label={`Duplicate ${joinedName}`}
                      title={`Duplicate ${joinedName}`}
                      onClick={duplicateBar}
                    >
                      <CopyPlus size={15} />
                      <small aria-hidden="true">Duplicate</small>
                    </button>
                    <button
                      type="button"
                      className={styles.barOp}
                      disabled={!barsLeft}
                      aria-label={`Delete ${joinedName}`}
                      title={`Delete ${joinedName}`}
                      onClick={() => removeBars(...joined)}
                    >
                      <Trash2 size={15} />
                      <small aria-hidden="true">Delete</small>
                    </button>
                  </>
                )}
                <label className={styles.metre}>
                  <span>
                    {signatureOf(activeMeter)} <ChevronDown size={11} />
                  </span>
                  <small>Metre</small>
                  <select
                    value={signatureOf(activeMeter)}
                    title={`Time signature for bar ${barIndex + 1}`}
                    aria-label="Time signature for this bar"
                    aria-describedby="bar-signature"
                    onChange={(e) => {
                      const meter = METRES.find((m) => m === e.target.value);
                      if (meter) pickMetre(meter);
                    }}
                  >
                    {METRES.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                </label>
                <GroupingSelect meter={activeMeter} bar={barIndex} onPick={pickMetre} />
              </div>
            </div>

            <span className="sr-only" aria-live="polite">
              Bar {barIndex + 1},{' '}
              {rhythm
                ? `${polyrhythmName(sheet, rhythm).replace(':', ' over ')}, step ${step + 1}`
                : `beat ${beatIndex + 1}`}
              {cell.part !== undefined && `, ${partName(cell.part)} selected`},{' '}
              {describeBeat(beat, length)}
            </span>
            <div
              className={styles.stageRow}
              style={
                {
                  '--stave-ar': view.viewBoxWidth / view.viewBoxHeight,
                  '--lead-ar': view.boxes[0].left / view.viewBoxHeight,
                  // Keep the transport close, but outside layer labels placed left of the clef.
                  '--preview-ar':
                    (view.viewBoxWidth - 2 * Math.min(0, ...labels.labels.map((l) => l.left))) /
                    view.viewBoxHeight,
                } as CSSProperties
              }
            >
              {!watching && scorePlay}
              <div ref={preview} className={styles.preview} hidden={watching}>
                <div
                  ref={stage}
                  className={styles.scoreStage}
                  style={
                    {
                      '--label-scale': labelScale,
                      '--gutter': `${gutter}px`,
                      '--tail': `${tail}px`,
                    } as CSSProperties
                  }
                >
                  <div
                    ref={stave}
                    className={styles.staveDrag}
                    role="group"
                    aria-label="Stave"
                    {...staveDrag.row}
                  >
                    <StaveLayers
                      view={view}
                      layers={staveLayers.map(({ layer, text }, i) => ({
                        layer,
                        text,
                        span: rhythms[layer] && describeSpan(sheet, rhythms[layer]),
                        box: labels.labels[i],
                      }))}
                      notes={over ? [] : staveNotes(music).filter((n) => !barLinked(n.bar))}
                      active={draft.rhythm ?? -1}
                      menuFor={layerActions}
                      onPick={chooseLayer}
                      onNote={chooseNote}
                      onElsewhere={over ? undefined : chooseUnder}
                    >
                      {highlight && (
                        <span
                          data-highlight=""
                          className={styles.lit}
                          data-range={highlight.range || undefined}
                          data-parted={highlight.cell && true}
                          style={staveBox(highlight)}
                        />
                      )}
                      {highlight?.cell && (
                        <span className={styles.lit} style={staveBox(highlight.cell)} />
                      )}
                      <DrumBar
                        sheet={sheet}
                        bar={bar}
                        meter={viewMeter}
                        layout={view}
                        rhythm={rhythms.length ? (draft.rhythm ?? -1) : undefined}
                      />
                      {player.active && (
                        <StavePlayhead
                          sheet={sheet}
                          view={view}
                          moving={player.running}
                          position={player.position}
                        />
                      )}
                    </StaveLayers>
                  </div>
                  {!showBars && !covered && (
                    <div
                      className={styles.singleBar}
                      role="group"
                      aria-label="Bars"
                      style={{ width: `${(view.boxes[0].left / view.viewBoxWidth) * 100}%` }}
                    >
                      <button
                        type="button"
                        aria-label="Bar 1"
                        title={barRange ? 'Deselect bar' : 'Select bar'}
                        aria-pressed={!!barRange}
                        data-selected-range={barRange ? true : undefined}
                        onClick={() => (barRange ? deselect() : extendBars(0, 0))}
                      />
                    </div>
                  )}
                  {!barLocked && !sticking && (
                    <button
                      type="button"
                      className={styles.addRhythm}
                      style={{
                        left: `calc(${(view.boxes[0].left / view.viewBoxWidth) * 100}% - 36px)`,
                      }}
                      aria-label={
                        over ? 'Done' : `Add a rhythm over ${describeSpan(sheet, target)}`
                      }
                      title={over ? 'Done' : `Add a rhythm over ${describeSpan(sheet, target)}`}
                      aria-disabled={!(over || canAdd) || undefined}
                      onClick={() => (over ? setCovering(false) : addRhythm())}
                    >
                      {over ? <Check size={16} /> : <Plus size={15} />}
                    </button>
                  )}
                  {covered && (
                    <CoveredBeats
                      layout={music}
                      beats={windowBeats}
                      ends={[covered[0], covered[1]]}
                      fits={(from, to) =>
                        spanFits(
                          sheet,
                          spanBetween(beatsOf, from + windowStart, to + windowStart),
                          rhythm,
                        )
                      }
                      onChange={(next) =>
                        setReach(
                          next &&
                            spanBetween(beatsOf, next[0] + windowStart, next[1] + windowStart),
                        )
                      }
                      onCommit={coverBeats}
                    />
                  )}
                  {!watching && beatSelector}
                </div>
              </div>
              {!watching && fullPlay}
            </div>
          </div>

          {/* Under a linked bar or multi-bar rest the controls only hide, so the sheet keeps its
              height and the bar controls stay under the finger. */}
          <div className={styles.controls} data-linked={barLocked || undefined}>
            {barLocked && padTools}
            {activeRest && (
              <RestPanel
                key={activeRest.bar}
                bar={activeRest.bar}
                bars={activeRest.bars}
                meter={activeMeter}
                inputRef={restInputRef}
                onResize={resizeActiveRest}
                onWriteOut={writeOutActiveRest}
              />
            )}
            {repeated && (
              <div className={styles.linked}>
                <div className={styles.sourceBars} aria-label="Repeated music">
                  {repeated.bars.map((measure, i) => (
                    <DrumBar
                      key={i}
                      bar={measure}
                      meter={activeMeter}
                      layout={computeBarLayout(measure, activeMeter, repeated, i)}
                    />
                  ))}
                </div>
                <strong>
                  {sign.kind === 'two'
                    ? `Repeats bars ${sign.bar - 1}–${sign.bar}`
                    : `Repeats bar ${sign.bar}`}
                </strong>
                <button
                  type="button"
                  onClick={() =>
                    edit((next) => {
                      writeOut(next.sheet, sign);
                    })
                  }
                >
                  Write out
                </button>
              </div>
            )}
            {/* The same two rows whatever they hold, so nothing below them moves. */}
            <div className={styles.toolbar} hidden={watching} data-focus={!!focused || undefined}>
              {sticking && !focused ? (
                <StickingTools
                  hand={strokes[strokeAt]?.hits[0].hand}
                  scope={selection ? scopeName : rhythm ? 'the rhythm' : `bar ${barIndex + 1}`}
                  first={nextStroke(-1) === undefined}
                  last={nextStroke(1) === undefined}
                  empty={!stuck.length}
                  onPattern={({ hands }) => writeSticking(stick(sheet, stuck, hands), true)}
                  onHand={writeHand}
                  onStep={(by) => toStroke(nextStroke(by)!, by > 0 ? 'forward' : 'back')}
                  onSwap={() => writeSticking(swapHands(sheet, stuck))}
                  onClear={() => writeSticking(setHands(sheet, stuck, () => undefined))}
                  onDone={() => {
                    toggleSticking();
                    focusSoon(() => controls.current?.querySelector('[data-sticking-trigger]'));
                  }}
                />
              ) : (
                <>
                  {focused ? (
                    <div className={styles.focusNav}>
                      <button
                        type="button"
                        aria-label="Previous hit"
                        disabled={!currentHit}
                        onClick={() => focusHit(neighbours[currentHit - 1])}
                      >
                        <ChevronLeft size={16} />
                      </button>
                      <strong aria-live="polite">{KIT[focused.drum].name}</strong>
                      <button
                        type="button"
                        aria-label="Next hit"
                        disabled={currentHit === neighbours.length - 1}
                        onClick={() => focusHit(neighbours[currentHit + 1])}
                      >
                        <ChevronRight size={16} />
                      </button>
                      <button type="button" aria-label="Finish focus" onClick={() => focusHit()}>
                        <Check size={18} />
                      </button>
                    </div>
                  ) : (
                    <div
                      className={styles.rhythm}
                      role="group"
                      aria-label={
                        rhythm
                          ? 'Equal steps'
                          : cell.part === undefined
                            ? 'Subdivision'
                            : `Subdivision of ${partName(cell.part)}`
                      }
                      data-scope={cell.part === undefined ? 'beat' : 'eighth'}
                    >
                      {rhythm && (
                        <StepCounts
                          value={rhythm.steps}
                          perPage={allGrids ? 8 : 6}
                          onPick={setSteps}
                          selectedRef={(node) => {
                            selectedGrid.current = node;
                          }}
                        />
                      )}
                      {(rhythm ? [] : inlineGrids).map((n) => {
                        const label = gridName(n);
                        return (
                          <button
                            key={`${span}-${n}`}
                            type="button"
                            aria-label={label}
                            title={label}
                            aria-pressed={cell.division === n}
                            ref={cell.division === n ? selectedGrid : undefined}
                            onClick={() => grid(n)}
                          >
                            <RhythmGlyph division={n} span={span} />
                          </button>
                        );
                      })}
                      {!rhythm && moreGrids.length > 0 && (
                        <MoreRhythms
                          options={moreGrids}
                          active={cell.division}
                          span={span}
                          onPick={grid}
                          triggerRef={(node) => {
                            selectedGrid.current = node;
                          }}
                        />
                      )}
                    </div>
                  )}
                  <div className={styles.marks}>
                    {focused ? (
                      <>
                        <MarkButtons value={focused} onPick={pickBrush} />

                        <HandButtons
                          value={focused}
                          disabled={drumFamily(focused.drum) === 'foot'}
                          onPick={pickBrush}
                        />
                      </>
                    ) : (
                      <>
                        <BrushTools
                          value={selection ? brushOf(sheet, selection) : brush}
                          sticky={!selection}
                          onPick={pickBrush}
                          onClear={() => {
                            setNotice('');
                            setBrush({});
                          }}
                        />
                        <button
                          type="button"
                          className={styles.stickingTrigger}
                          data-sticking-trigger=""
                          aria-label="Sticking"
                          title="Write the sticking"
                          onClick={toggleSticking}
                        >
                          RL
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className={styles.word}
                      disabled={!!rhythm}
                      onClick={() => setPanel('phrase')}
                    >
                      Phrase
                    </button>
                  </div>
                </>
              )}
            </div>

            <div className={styles.padZone}>
              <div
                className={styles.padGrid}
                data-focus={!!focused || undefined}
                style={{ '--pads': pads.length } as CSSProperties}
              >
                {pads.map((pad, i) => (
                  <BeatPad
                    key={pads.length > 1 ? i : 0}
                    {...pad}
                    focus={focused}
                    onFocusHit={focusHit}
                    onGrace={grace}
                    onDragGrace={setDragGrace}
                    lanes={!i}
                    counter={counter}
                    motion={motion}
                    laneChoices={padChoices}
                    onLaneChange={changeLane}
                    locked={locked && !focused ? instrument : undefined}
                    activeDrums={activeDrums}
                    layoutKey={`${sideMode ? 'side' : 'bottom'}:${slimMode ? 'slim' : 'full'}:${landscape ? 'land' : 'port'}:${pads.length}`}
                    rail={
                      i < pads.length - 1 ? undefined : focused ? (
                        <div className={styles.focusRail}>
                          <HitTools hit={focused} hits={active} onPick={pickBrush} />
                          <div className={styles.focusBottom}>
                            {hasGrace(focused) && (
                              <button
                                type="button"
                                className={styles.graceChoice}
                                ref={graceChoice}
                                aria-pressed={selecting}
                                onClick={() => {
                                  setNotice('');
                                  setPicking(!picking);
                                }}
                              >
                                {selecting ? 'Cancel pick' : 'Grace drum'}
                              </button>
                            )}
                          </div>
                        </div>
                      ) : sideMode ? (
                        <div className={styles.sideCol} {...kitSwipe}>
                          <SideKit
                            key={slimMode ? 'slim' : 'full'}
                            drums={
                              slimMode ? SLIM_PAGES[slimPage] : extra ? EXTRAS : SIDE_KIT_DRUMS
                            }
                            {...kitProps}
                          />
                          {bank}
                        </div>
                      ) : null
                    }
                  />
                ))}
                {!focused && !barLocked && (
                  <>
                    {padTools}
                    {repeatBeatBtn}
                  </>
                )}
              </div>
            </div>

            {!sideMode && (
              <div className={styles.kit} role="group" aria-label="Drum kit" {...kitSwipe}>
                {slimMode ? (
                  <RibbonRow key="slim" drums={SLIM_PAGES[slimPage]} {...kitProps} />
                ) : (
                  <>
                    <RibbonRow drums={extra ? EXTRAS.slice(0, 5) : ROW_CYMBALS} {...kitProps} />
                    <RibbonRow drums={extra ? EXTRAS.slice(5) : ROW_SHELLS} {...kitProps} />
                  </>
                )}
                {bank}
              </div>
            )}
          </div>
        </div>
      </PillSheet>
      {metre && (
        <MetreSheet
          sheet={sheet}
          bar={barIndex}
          meter={metre}
          onChange={takeMetre}
          close={() => setMetre(undefined)}
        />
      )}
      {repeating && (
        <ScoreRepeats
          sheet={sheet}
          name={name.trim() || fallback}
          bars={barRange}
          notice={notice}
          player={player}
          canUndo={!!past.length}
          canRedo={!!future.length}
          onOpen={() => {
            setCovering(false);
            selectWhole(selection ?? { kind: 'bars', from: barIndex, to: barIndex });
          }}
          onSelect={(next) =>
            next ? selectWhole({ kind: 'bars', from: next[0], to: next[1] }) : deselect()
          }
          onClearNotice={() => setNotice('')}
          onApply={apply}
          onUndo={undo}
          onPlay={togglePlay}
          onOptions={() => setPanel('play')}
          close={() => {
            setRepeating(false);
            deselect();
            focusSoon(() => repeatsBtn.current);
          }}
        />
      )}
      {panel === 'play' && (
        <PlaybackSheet player={player} sheet={sheet} close={() => setPanel(undefined)} />
      )}
      {panel === 'keys' && <ShortcutsSheet close={() => setPanel(undefined)} />}
      {panel === 'phrase' && (
        <PhraseTools {...panelProps} at={{ bar: barIndex, beat: beatIndex, tick: stepTick }} />
      )}
      {confirmKind === 'keep' && (
        <PillSheet
          sheetRef={warning}
          className={video ? reference.overVideo : undefined}
          title="Keep this score?"
          subtitle={insert ? 'Saved to this chart and Sheet Music.' : 'Saved to Sheet Music.'}
          initialFocus=".pill-sheet-dismiss"
          closeLabel="Keep editing"
          onClose={() => setConfirmKind(null)}
          actions={
            <PillActionGroup>
              <PillHeroButton
                kind="danger"
                icon={<Trash2 size={14} />}
                onClick={() => {
                  closedRef.current = true;
                  cancelAutosave();
                  warning.current?.close({
                    onAfterClose: () =>
                      modal.current?.close({
                        onAfterClose: () => onDiscard?.(false),
                      }),
                  });
                }}
              >
                Discard
              </PillHeroButton>
              <PillHeroButton
                icon={<Check size={15} />}
                onClick={() => {
                  flushAutosave();
                  closedRef.current = true;
                  warning.current?.close({
                    swap: 'now',
                    onAfterClose: () =>
                      modal.current?.close({
                        swap: 'now',
                        onAfterClose: () => onSave(prepared),
                      }),
                  });
                }}
              >
                Keep
              </PillHeroButton>
            </PillActionGroup>
          }
        >
          {null}
        </PillSheet>
      )}
      {confirmKind === 'empty' && (
        <PillSheet
          sheetRef={warning}
          className={video ? reference.overVideo : undefined}
          title="Score has no notes"
          subtitle="An empty score can’t be saved. Keep editing, or restore the previous notes."
          initialFocus=".pill-sheet-dismiss"
          closeLabel="Keep editing"
          onClose={() => setConfirmKind(null)}
          actions={
            <PillActionGroup>
              <PillHeroButton
                kind="secondary"
                icon={<RotateCcw size={14} />}
                onClick={() => {
                  closedRef.current = true;
                  cancelAutosave();
                  warning.current?.close({
                    onAfterClose: () => {
                      if (mode === 'linked') onCancel?.();
                      modal.current?.close();
                    },
                  });
                }}
              >
                Restore notes
              </PillHeroButton>
              <PillHeroButton icon={<Pencil size={14} />} onClick={() => warning.current?.close()}>
                Keep editing
              </PillHeroButton>
            </PillActionGroup>
          }
        >
          {null}
        </PillSheet>
      )}
    </>
  );
}
