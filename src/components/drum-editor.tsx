'use client';

import {
  Fragment,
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
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Check,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Layers2,
  Scan,
  Eraser,
  FoldHorizontal,
  FoldVertical,
  LockKeyhole,
  PanelBottom,
  PanelRight,
  Plus,
  Redo2,
  RefreshCw,
  Repeat2,
  Trash2,
  Undo2,
  UnfoldHorizontal,
  UnfoldVertical,
  Unlock,
} from 'lucide-react';
import { MOTION_EASE, prefersReducedMotion } from '@/lib/motion';
import {
  slot,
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
  passageAt,
  KIT,
  MARKS,
  barMeter,
  setMeters,
  METRES,
  endOf,
  meterChanges,
  meterLabel,
  groupingOf,
  signatureOf,
  PART_DIVISIONS,
  PART_LENGTH,
  PART_NAMES,
  SCORE_NAME_MAX,
  beatCells,
  beatLengths,
  cellHits,
  divisions,
  describeBeat,
  emptyBar,
  fitsGrid,
  gridStep,
  gridTick,
  gridTicks,
  isFoot,
  joinBeat,
  splitBeat,
  toggleHit,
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
  type Polyrhythm,
  type DrumSheet,
  type Point,
} from '@/lib/drums';
import {
  appendRepeatBar,
  canAppendRepeatBar,
  copyBars,
  copyBeats,
  copySteps,
  describeClipboard,
  hasHits,
  insertBars,
  orderedRange,
  pasteClipboard,
  removeBars,
  copyCounts,
  pasteCounts,
  readDrumClipboard,
  scoreSteps,
  writeDrumClipboard,
  type Range,
} from '@/lib/drum-clipboard';
import { beatIndexOf, stepIndexOf } from '@/lib/score-selection';
import {
  beatAt,
  meterKeepsPolyrhythms,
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
} from '@/lib/beat-pad-layout';
import {
  BAR_OPS_GAP,
  BAR_OPS_WIDTH,
  barOpsBeside,
  NON_PAD_DRUMS,
  PAD_DRUMS,
  slimPages,
} from '@/lib/drum-editor-layout';
import { pluralize } from '@/lib/format';
import { guardDraftNavigation } from '@/lib/navigation';
import { PillHeroButton } from './pill-dock';
import { usePreferences } from './preferences';
import { PillSheet, type PillSheetHandle } from './ui';
import {
  beatLeft,
  computeBarLayout,
  computeBarsLayout,
  DrumBar,
  staveInk,
  staveNotes,
  StripBar,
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
import { RepeatTools, PhraseTools } from './drum-directions';
import { HitTools } from './drum-hit-tools';
import { symbols } from './music-symbols';
import { ActionMenu } from './action-menu';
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
  24: { 1: '1/8', 2: '1/16', 4: '1/32', 3: '16th triplets', 6: '32nd sextuplets' },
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
const LANDSCAPE_QUERY = '(min-width: 600px) and (max-height: 520px)';
const LANE_ANCHORS: readonly { label: string; y: number; drums: readonly Drum[] }[] = [
  { label: 'HH', y: -0.5, drums: ['hat', 'open'] },
  { label: 'HT', y: 0.5, drums: ['high'] },
  { label: 'SN', y: 1.5, drums: ['snare'] },
  { label: 'FT', y: 2.5, drums: ['floor'] },
  { label: 'KK', y: 3.5, drums: ['kick'] },
  { label: 'HP', y: 4.5, drums: ['pedal'] },
];

const FUNDAMENTAL: ReadonlySet<Drum> = new Set(['hat', 'snare', 'kick']);
const RIBBON_VIEWBOX_HEIGHT = 44;

function drumFamily(drum: Drum): 'cymbal' | 'snare' | 'shell' | 'foot' {
  if (drum === 'snare') return 'snare';
  if (isFoot(drum)) return 'foot';
  return KIT[drum].head === 'black' ? 'shell' : 'cymbal';
}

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
const partName = (part: number) => `${PART_NAMES[part]} eighth`;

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

function MarkGlyph({ mark }: { mark: (typeof MARKS)[number] }) {
  if (mark === 'accent') {
    return (
      <svg width="14" height="14" viewBox="-9 -10 18 14" fill="currentColor" aria-hidden="true">
        <path d={symbols.accent} />
      </svg>
    );
  }
  if (mark === 'ghost') {
    return (
      <svg width="17" height="14" viewBox="-12 -8 24 16" fill="currentColor" aria-hidden="true">
        <path
          d="M-7 -6Q-11 0 -7 6M7 -6Q11 0 7 6"
          stroke="currentColor"
          strokeWidth="1.6"
          fill="none"
        />
        <path d={symbols.black} transform="scale(.62)" />
      </svg>
    );
  }
  return (
    <svg width="16" height="16" viewBox="-9 -9 18 18" fill="currentColor" aria-hidden="true">
      <path d={symbols.marcato} />
    </svg>
  );
}

/** Small family-tinted SMuFL notehead glyph used on the Lock tool and side-kit legend. */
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

type Position = { step: number; drum: Drum };
/** How the pad's notes arrive: sliding between beats or eighths, or zooming as a beat splits or joins. */
type Motion = 'forward' | 'back' | 'split' | 'join';
/** Enlarged beat (or one eighth of a split beat) for direct touch entry, paired with
 * stave-lane anchors, fused counts and side controls. */
function BeatPad({
  beat,
  cell,
  scopeKey,
  motion,
  index,
  length,
  step,
  stepTo,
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
  step: number;
  /** The other end of a selected run of steps. */
  stepTo?: number;
  locked?: Drum;
  empty: boolean;
  activeDrums: ReadonlySet<Drum>;
  layoutKey: string;
  onStep: (step: number) => void;
  onStepRange: (from: number, to: number) => void;
  onHit: (p: Position) => void;
  rail: ReactNode;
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
  const [firstStep, lastStep] = orderedRange(step, stepTo ?? step);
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
      if (!row) return step;
      return stepUnder(x - row.left, row.width);
    },
    onRange: onStepRange,
  });
  const tickAt = (i: number) => cell.start + gridTick(i, cell.length, n);
  const where = cell.part === undefined ? '' : `, ${partName(cell.part)},`;
  function position(e: PointerEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    if (x < 0 || x >= 1 || y < 0 || y >= 1) return null;
    const distance = (d: Drum) => Math.abs(KIT[d].y - (y * 7 - 1.75));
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
    const drum =
      locked ??
      existing?.drum ??
      PAD_DRUMS.reduce((best, d) => (distance(d) < distance(best) ? d : best));
    return { step: under, drum };
  }
  /** Where a share of the shown time stands. A beat centres each step in its column, so what
   * falls after the last step closes up towards the edge. */
  function across(at: number) {
    if (counter) return `calc(${inset}px + (100% - ${inset}px) * ${at})`;
    const last = 1 - 1 / n;
    return (at <= last ? at + 0.5 / n : last + 0.5 / n + (at - last) / 2) * 100 + '%';
  }
  const cx = (i: number) => across(i / n);
  const cy = (d: Drum) => ((KIT[d].y + 1.75) / 7) * 100 + '%';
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
    const y = ((e.clientY - r.top) * 7) / r.height - 1.75;
    const nearest = sources.reduce((best, d) =>
      Math.abs(KIT[d].y - y) < Math.abs(KIT[best].y - y) ? d : best,
    );
    if (Math.abs(KIT[nearest].y - y) <= 0.52) return nearest;
  }
  return (
    <div className={styles.padGrid} data-focus={!!focus || undefined}>
      <div className={styles.lanes} aria-hidden="true">
        {LANE_ANCHORS.map((lane) => {
          const lit = dragTo
            ? lane.drums.includes(dragTo.drum)
            : hover
              ? lane.drums.includes(hover.drum)
              : lane.drums.some((d) => activeDrums.has(d));
          return (
            <span
              key={lane.label}
              className={styles.laneTag}
              data-lit={lit || undefined}
              style={{ top: ((lane.y + 1.75) / 7) * 100 + '%' }}
            >
              {lane.label}
            </span>
          );
        })}
      </div>
      <div className={styles.padCol}>
        <div
          ref={padRef}
          className={styles.pad}
          data-sheet-gesture=""
          aria-hidden="true"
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
            } else setHover(position(e));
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
            } else if (!focus) setHover(position(e));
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
            hidden={!!focus}
            style={{
              left: `calc(${columnStart(hover?.step ?? firstStep)})`,
              right: `calc(100% - ${columnStart((hover?.step ?? lastStep) + 1)})`,
            }}
          />
          {[0, 1, 2, 3, 4].map((y) => (
            <span key={y} className={styles.staff} style={{ top: ((y + 1.75) / 7) * 100 + '%' }} />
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
                  style={{ left: across(at), marginLeft: -inset * 0.62 }}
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
                        y1={((((-1 - KIT[hit.drum].y) * padSize.height) / 7) * 22) / size}
                        y2={((((-1 - KIT[hit.drum].y) * padSize.height) / 7) * 22) / size}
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
              const dy = ((((KIT[source].y - KIT[drum].y) * padSize.height) / 7) * 22) / size;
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
                        y1={((((-1 - KIT[drum].y) * padSize.height) / 7) * 22) / size}
                        y2={((((-1 - KIT[drum].y) * padSize.height) / 7) * 22) / size}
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
                {KIT[hover.drum].name} · {counter ? hover.step + 1 : index + 1}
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
            data-tight={(!!counter && stepWidth < 20) || undefined}
            {...stepDrag.row}
            onKeyDown={(e) => {
              const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
              if (!by || !e.shiftKey) return;
              e.preventDefault();
              const to = (stepTo ?? step) + by;
              if (to >= 0 && to < n) onStepRange(step, to);
            }}
          >
            {Array.from({ length: n }, (_, i) => {
              const hasHits = hits.some((h) => h.tick === tickAt(i));
              const lit = hover ? hover.step === i : i >= firstStep && i <= lastStep;
              const said = counter ? `${i + 1}` : count(index, tickAt(i), length, cell);
              return (
                <button
                  type="button"
                  key={i}
                  aria-label={
                    counter ? `Step ${i + 1}` : `Beat ${index + 1}${where} step ${i + 1} · ${said}`
                  }
                  aria-pressed={step === i}
                  data-lit={lit || undefined}
                  style={
                    counter &&
                    ({
                      width: `calc(${columnStart(i + 1)} - ${columnStart(i)})`,
                      '--note': `${i ? lead : inset}px`,
                    } as CSSProperties)
                  }
                  {...(firstStep !== lastStep && !hover && rangeProps([firstStep, lastStep], i))}
                  onClick={(e) => {
                    if (e.shiftKey) onStepRange(step, i);
                    else if (locked) onHit({ step: i, drum: locked });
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
    </div>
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

/** One mark per kit layer, with a marker that glides to the one on show. */
function LayerPips({ layer, layers }: { layer: number; layers: number }) {
  return (
    <span className={styles.pips} style={{ '--layer': layer } as CSSProperties} aria-hidden="true">
      {Array.from({ length: layers }, (_, i) => (
        <i key={i} />
      ))}
      <b />
    </span>
  );
}

/** Shared-stave ribbon row: borderless instruments arranged along one continuous 5-line stave. */
function RibbonRow({
  drums,
  layer,
  more,
  available,
  locked,
  selectedDrum,
  activeDrums,
  onPick,
}: {
  drums: readonly Drum[];
  layer: number;
  /** The slim kit's page switch, in the last slot. */
  more?: ReactNode;
  available?: ReadonlySet<Drum>;
  locked: boolean;
  selectedDrum: Drum;
  activeDrums: ReadonlySet<Drum>;
  onPick: (drum: Drum) => void;
}) {
  const ref = useLayerMotion(layer);
  return (
    <div ref={ref} className={styles.ribbon} data-slim={!!more || undefined}>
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
      {more}
    </div>
  );
}

/** Side-docked drum kit beside BeatPad: 2×5 in pitch order, or one slim column. */
function SideKit({
  locked,
  available,
  drums,
  layer,
  more,
  selectedDrum,
  activeDrums,
  onPick,
}: {
  drums: readonly Drum[];
  layer: number;
  more?: ReactNode;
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
      data-slim={!!more || undefined}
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
      {more}
    </div>
  );
}

/** How long a touch rests on a scrolling row before a drag selects, and how far it may stray. */
const HOLD_MS = 220;
const HOLD_SLOP = 8;
/** Dragging this close to the end of a scrolling row carries it along. */
const SCROLL_EDGE = 40;
type RangeDrag = {
  pointer: number;
  row: HTMLElement;
  anchor: number;
  to: number;
  x: number;
  start: { x: number; y: number };
  /** Whether movement selects. A touch on a scrolling row waits for the hold. */
  ready: boolean;
  active: boolean;
};

/** Dragging along a row of handles selects a run of them. `at` finds the handle under an x
 * position, so the pointer can wander above or below the row. */
function useRangeDrag({
  at,
  onRange,
  scrolls = false,
}: {
  at: (x: number) => number;
  onRange: (anchor: number, to: number) => void;
  scrolls?: boolean;
}) {
  const drag = useRef<RangeDrag | null>(null);
  const swallowClick = useRef(false);
  const timer = useRef(0);
  const frame = useRef(0);
  const [held, setHeld] = useState<number>();
  const latest = useRef({ at, onRange });
  useLayoutEffect(() => {
    latest.current = { at, onRange };
  });
  function follow(current: RangeDrag) {
    const to = latest.current.at(current.x);
    if (to === current.to) return;
    current.to = to;
    latest.current.onRange(current.anchor, to);
  }
  function scroll() {
    const current = drag.current;
    if (!current) return;
    const { left, right } = current.row.getBoundingClientRect();
    const past =
      Math.max(0, current.x - (right - SCROLL_EDGE)) - Math.max(0, left + SCROLL_EDGE - current.x);
    if (past) {
      current.row.scrollLeft += Math.max(-10, Math.min(10, past / 4));
      follow(current);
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
    current.x = event.clientX;
    if (!current.active) {
      const { x, y } = current.start;
      const distance = Math.hypot(event.clientX - x, event.clientY - y);
      if (!current.ready) {
        if (distance > HOLD_SLOP) end();
        return;
      }
      if (distance < HOLD_SLOP / 2 || at(event.clientX) === current.anchor) return;
      current.active = true;
      swallowClick.current = true;
      current.row.setPointerCapture(event.pointerId);
      if (scrolls) scroll();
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
        end();
        const anchor = at(event.clientX);
        const waits = scrolls && event.pointerType === 'touch';
        drag.current = {
          pointer: event.pointerId,
          row: event.currentTarget,
          anchor,
          to: anchor,
          x: event.clientX,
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

/** What Copy takes: whole bars, beats of this bar or steps on the pad, from the current one
 * through `to`. */
type Scope = { kind: 'bars' | 'beats' | 'steps'; to?: number };
const rangeText = ([from, to]: readonly [number, number]) =>
  from === to ? `${from + 1}` : `${from + 1}–${to + 1}`;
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
const capitalise = (text: string) => text[0].toUpperCase() + text.slice(1);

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

/** The next beat may start a different metre, or a new bar in the current one. */
function repeatTarget({ sheet, bar, beat }: Draft) {
  const meter = barMeter(sheet, bar);
  const lengths = beatLengths(meter);
  if (beat + 1 < lengths.length)
    return lengths[beat + 1] === lengths[beat] ? { bar, beat: beat + 1 } : null;
  const nextMeter = sheet.bars[bar + 1] ? barMeter(sheet, bar + 1) : meter;
  return beatLengths(nextMeter)[0] === lengths[beat] ? { bar: bar + 1, beat: 0 } : null;
}

export function DrumEditor({
  initial,
  dirtyBaseline,
  initialBar = 0,
  onSave,
  onClose,
  insert = false,
  sourceMeter,
}: {
  initial: DrumSheet;
  dirtyBaseline?: DrumSheet;
  initialBar?: number;
  onSave: (sheet: DrumSheet) => void;
  onClose: () => void;
  insert?: boolean;
  sourceMeter?: string;
}) {
  const modal = useRef<PillSheetHandle>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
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
  const [past, setPast] = useState<Draft[]>([]);
  const [future, setFuture] = useState<Draft[]>([]);
  const [name, setName] = useState(initial.name ?? '');
  const [drum, setDrum] = useState<Drum>('hat');
  const [extra, setExtra] = useState(false);
  const [editing, setEditing] = useState<Drum>();
  const [dragGrace, setDragGrace] = useState<DrumHit>();
  const [picking, setPicking] = useState(false);
  const [panel, setPanel] = useState<'repeat' | 'phrase'>();
  const [locked, setLocked] = useState(false);
  const [mark, setMark] = useState<DrumHit['mark']>();
  const [notice, setNotice] = useState('');
  const { prefs } = usePreferences();
  // The whole bar until a beat is touched, as a score often opens at a chosen bar.
  const [scope, setScope] = useState<Scope>({ kind: 'bars' });
  const [clipboard, setClipboard] = useState(readDrumClipboard);
  const [copiedScope, setCopiedScope] = useState<Scope>();
  const [done, setDone] = useState<{ action: 'copy' | 'paste'; text: string }>();
  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(() => setDone(undefined), 1800);
    return () => clearTimeout(timer);
  }, [done]);
  // DrumEditor only mounts client-side inside an opened dialog, so lazy browser reads are hydration-safe.
  const [kitSide, setKitSide] = useState(() => readSetting(KIT_MODE_KEY) === 'side');
  const [kitSlim, setKitSlim] = useState(() => readSetting(KIT_SLIM_KEY) === 'slim');
  const [slimPage, setSlimPage] = useState(0);
  const [landscape, setLandscape] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(LANDSCAPE_QUERY).matches : false,
  );
  const selectedGrid = useRef<HTMLButtonElement>(null);
  const undoBtn = useRef<HTMLButtonElement>(null);
  const redoBtn = useRef<HTMLButtonElement>(null);
  const lockBtn = useRef<HTMLButtonElement>(null);
  const clearBtn = useRef<HTMLButtonElement>(null);
  const splitBtnRef = useRef<HTMLButtonElement>(null);
  const graceChoice = useRef<HTMLButtonElement>(null);
  const kitToggleBtn = useRef<HTMLButtonElement>(null);
  const staveProbe = useRef<HTMLSpanElement>(null);
  const lastRail = useRef<HTMLElement | null>(null);
  const barTabs = useRef<(HTMLButtonElement | null)[]>([]);
  const beatBtns = useRef<(HTMLButtonElement | null)[]>([]);
  const focusFrame = useRef<number | null>(null);
  const controls = useRef<HTMLDivElement>(null);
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
      setLandscape(mq.matches);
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
  /** Measured body width, stacked stave height, stacked bar-controls height, and the space the
   * current bar is drawn in. */
  const [room, setRoom] = useState({
    width: 0,
    staveHeight: 0,
    opsHeight: 0,
    stage: { width: 0, height: 0 },
  });
  const [moreBelow, setMoreBelow] = useState(false);
  useLayoutEffect(() => {
    const body = controls.current;
    const probe = staveProbe.current;
    const scroller = body?.closest<HTMLElement>('.pill-sheet-body');
    const frame = preview.current;
    if (!body || !probe || !scroller || !frame) return;
    const measure = () => {
      if (body.closest('[data-closing="true"]')) return;
      setMoreBelow(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 12);
      const width = body.clientWidth;
      const staveHeight = probe.offsetHeight;
      const opsHeight = probe.offsetWidth;
      // Less the row of beats and the padding around both.
      const stage = { width: frame.clientWidth - 4, height: frame.clientHeight - 32 };
      setRoom((prev) =>
        prev.width === width &&
        prev.staveHeight === staveHeight &&
        prev.opsHeight === opsHeight &&
        prev.stage.width === stage.width &&
        prev.stage.height === stage.height
          ? prev
          : { width, staveHeight, opsHeight, stage },
      );
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(scroller);
    resize.observe(body);
    resize.observe(probe);
    resize.observe(frame);
    scroller.addEventListener('scroll', measure);
    return () => {
      resize.disconnect();
      scroller.removeEventListener('scroll', measure);
    };
  }, []);
  const { sheet, bar: barIndex, beat: beatIndex, step } = draft;
  const rhythms = sheet.polyrhythms ?? [];
  const rhythm = draft.rhythm === undefined ? undefined : rhythms[draft.rhythm];
  const activeMeter = barMeter(sheet, barIndex);
  const lengths = beatLengths(activeMeter);
  const barDrag = useRangeDrag({
    scrolls: true,
    at: (x) =>
      Math.max(
        0,
        barTabs.current.findLastIndex((tab) => tab && tab.getBoundingClientRect().left <= x),
      ),
    onRange: extendBars,
  });
  const beatsRow = useRef<HTMLDivElement>(null);
  const beatDrag = useRangeDrag({
    at: (x) => {
      const row = beatsRow.current?.getBoundingClientRect();
      if (!row) return beatIndex;
      const at = ((x - row.left) / row.width) * barLayout.viewBoxWidth;
      return Math.max(
        0,
        barLayout.boxes.findLastIndex((box) => box.left <= at),
      );
    },
    onRange: extendBeats,
  });
  const draggingBars = barDrag.drag;
  useLayoutEffect(() => {
    const tab = barTabs.current[barIndex];
    const rail = tab?.parentElement;
    const mounted = rail === lastRail.current;
    lastRail.current = rail ?? null;
    if (!tab || !rail) return;
    const centre = () => tab.offsetLeft + (tab.offsetWidth - rail.clientWidth) / 2;
    let left = centre();
    // A drag picks its own tabs, so the row must not slide away beneath it.
    if (!draggingBars.current?.active)
      rail.scrollTo({ left, behavior: mounted && !prefersReducedMotion() ? 'smooth' : 'instant' });
    // The observer also fires on registration. Only a real resize should
    // interrupt the animated move to the newly selected bar.
    const observer = new ResizeObserver(() => {
      const next = centre();
      if (left === next) return;
      left = next;
      rail.scrollLeft = left;
    });
    observer.observe(rail);
    observer.observe(tab);
    return () => observer.disconnect();
  }, [barIndex, sheet.bars.length, draggingBars]);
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
    sheet.bars.some((b) => b.some((t) => t.hits.length)) || rhythms.some((p) => p.hits.length);
  const baseline = dirtyBaseline ?? initial;
  const dirty =
    name.trim() !== (baseline.name ?? '') ||
    JSON.stringify({ ...baseline, name: undefined }) !==
      JSON.stringify({ ...sheet, name: undefined });
  useEffect(() => {
    if (dirty) return guardDraftNavigation(() => setConfirmDiscard(true));
  }, [dirty]);
  const active = beat.hits.filter((h) => h.tick === stepTick);
  const activeDrums = new Set(active.map((h) => h.drum));
  const sign = signAt(sheet, barIndex);
  const passage = passageAt(sheet, barIndex);
  const linked = !!sign && sign.kind !== 'written';
  /** The music a linked bar stands for, without the marks around it. */
  const repeated = linked && {
    ...scoreRange(sheet, sign.bar - (sign.kind === 'two' ? 2 : 1), sign.bar),
    signs: undefined,
    passages: undefined,
    expressions: undefined,
  };
  const focused =
    !linked && editing ? (active.find((h) => h.drum === editing) ?? active[0]) : undefined;
  const sideMode = kitSide && !landscape && !focused;
  // Focus needs the whole kit: grace sources are all pad drums.
  const slimMode = kitSlim && !focused;
  const layer = slimMode ? slimPage : extra ? 1 : 0;
  const layers = slimMode ? SLIM_PAGES.length : 2;
  const selecting = !!(focused && hasGrace(focused) && picking);
  const canRepeatBar = useMemo(() => canAppendRepeatBar(sheet, barIndex), [sheet, barIndex]);
  // A linked bar has no beats of its own to choose.
  const scopeKind = linked ? 'bars' : scope.kind;
  const scopeStart = { bars: barIndex, beats: beatIndex, steps: step }[scopeKind];
  const range = orderedRange(
    scopeStart,
    (scope.kind === scopeKind ? scope.to : undefined) ?? scopeStart,
  );
  const ranged = range[0] !== range[1];
  const barRange = ranged && scopeKind === 'bars' ? range : undefined;
  const beatRange = ranged && scopeKind === 'beats' ? range : undefined;
  const stepRange = ranged && scopeKind === 'steps' ? range : undefined;
  const nameOf = (r: readonly [number, number]) =>
    `${r[0] === r[1] ? scopeKind.slice(0, -1) : scopeKind} ${rangeText(r)}`;
  const scopeName = nameOf(range);
  const barFilled = (from: number, to: number) =>
    hasHits(sheet.bars.slice(from, to + 1).flat()) ||
    rhythms.some((p) => p.hits.length && p.bar <= to && polyrhythmBars(sheet, p)[1] >= from);
  // Bars that share a polyrhythm go together.
  const joined = joinedBars(sheet, barIndex, barIndex);
  const joinedName = joined[0] === joined[1] ? 'bar' : `bars ${joined[0] + 1}–${joined[1] + 1}`;
  const copyRange = scopeKind === 'bars' ? joinedBars(sheet, ...range) : range;
  const copyName = nameOf(copyRange);
  const scopeFilled =
    scopeKind === 'steps'
      ? active.length > 0
      : scopeKind === 'bars'
        ? barFilled(...copyRange)
        : hasHits([beat]);
  const canCopy = !focused && (ranged || scopeFilled);
  const canPaste = !focused && !!clipboard;
  const barLayout = computeBarLayout(bar, activeMeter, sheet, barIndex);
  // A repeat sign is far narrower than the music it stands for. Measure that music, so a linked
  // bar keeps the layout of the bar it repeats.
  const written = repeated
    ? computeBarLayout(bar, activeMeter, repeated, barIndex - sign.bar)
    : barLayout;
  // The cutoff depends on the layout already on show, so keep it as state and settle it here.
  const [opsSide, setOpsSide] = useState(false);
  const nextOpsSide =
    !landscape &&
    barOpsBeside({
      ...room,
      aspect: written.viewBoxWidth / written.viewBoxHeight,
      beside: opsSide,
    });
  if (nextOpsSide !== opsSide) setOpsSide(nextOpsSide);
  const allGrids = room.width >= 8 * 44 + 16 && !landscape;
  const group = new Set(lengths).size > 1 ? groupingOf(activeMeter) : '';
  const gridName = (n: number) => GRIDS[span][n];
  const grids = cell.part === undefined ? divisions(length) : [...PART_DIVISIONS];
  const inlineGrids = allGrids ? grids : grids.slice(0, 6);
  const moreGrids = allGrids ? [] : grids.slice(6);

  // ---- Polyrhythms on the score
  const beatsOf = scoreBeats(sheet);
  const now = rhythm
    ? stepTimes(sheet, rhythm)[step]
    : beatsOf.find((b) => b.bar === barIndex && b.beat === beatIndex)!.start + stepTick;
  const here = spanEnds(beatsOf, { bar: barIndex, beat: beatIndex, beats: 1 })[0];
  const ends = rhythm && spanEnds(beatsOf, rhythm);
  const over = covering && rhythm ? (reach ?? rhythm) : undefined;
  const shown =
    reach && rhythm
      ? { ...sheet, polyrhythms: rhythms.map((p) => (p === rhythm ? { ...p, ...reach } : p)) }
      : sheet;
  // Changing the beats it covers brings the neighbouring bars into view, until it is as long as
  // it can be.
  const windowBars = (() => {
    if (!over || !rhythm) return;
    const [from, to] = polyrhythmBars(sheet, rhythm);
    const more = to - from + 1 < POLYRHYTHM_BARS_MAX ? 1 : 0;
    return [Math.max(0, from - more), Math.min(sheet.bars.length - 1, to + more)] as const;
  })();
  const windowBeats = windowBars
    ? beatsOf.filter((b) => b.bar >= windowBars[0] && b.bar <= windowBars[1])
    : [];
  const windowStart = windowBeats[0] ? beatsOf.indexOf(windowBeats[0]) : 0;
  // Repeats are written out here, as the window can start or end halfway through one.
  const music = windowBars
    ? computeBarsLayout({ ...shown, signs: undefined }, ...windowBars)
    : barLayout;
  const covered = over && spanEnds(beatsOf, over).map((i) => i - windowStart);
  // Several bars drawn small bring the first beat too near the edge for the tick beside it, and
  // the end of the last under the edge of its grip.
  const tail = covered ? 6 : 0;
  const gutter = (() => {
    const { height } = room.stage;
    const width = room.stage.width - tail;
    if (!covered || width <= 0 || !height) return 0;
    const lead = music.boxes[0].left / music.viewBoxWidth;
    const across = Math.min(width, (height * music.viewBoxWidth) / music.viewBoxHeight);
    const missing = 42 - lead * across - (width - across) / 2;
    return missing > 0 ? missing / (1 - lead) : 0;
  })();
  const labelScale = room.width >= 640 ? 1.25 : 1;
  const staveLayers = (() => {
    if (linked || over) return [];
    const near = rhythms.flatMap((p, i) => {
      const [from, to] = spanEnds(beatsOf, p);
      return p === rhythm || (here >= from && here <= to) ? [i] : [];
    });
    if (!near.length) return [];
    return [-1, ...near].map((layer) => {
      const text = layer < 0 ? 'Beats' : polyrhythmName(sheet, rhythms[layer]);
      // Each label keeps to the side its notes' stems are on.
      const [{ dir, y } = {}] = barLayout.regions.flatMap(({ dirs, source, brackets }) => {
        const voice = source.voices.findIndex((v) => (v.rhythm ?? -1) === layer);
        const bracket = layer < 0 ? undefined : brackets.find((b) => b.voices[0] === voice);
        return voice < 0 ? [] : [{ dir: dirs[voice], y: bracket?.y }];
      });
      return { layer, text, up: dir === undefined ? layer >= 0 : dir < 0, y };
    });
  })();
  const labels = placeStaveLabels(
    music,
    staveLayers.length ? staveInk(music, activeMeter) : [],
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
  const stage = useWindowZoom(
    view,
    windowBars ? windowBeats : beatsOf.filter((b) => b.bar === barIndex),
    !!over,
  );
  const highlight = (() => {
    const { boxes } = music;
    const run = (from: number, to: number) => ({
      left: boxes[from].left,
      width: boxes[to].left + boxes[to].width - boxes[from].left,
      range: true,
    });
    if (covered) return run(covered[0], covered[1]);
    if (beatRange) return run(...beatRange);
    if (!rhythm) return;
    // The time the chosen steps take, as far as this bar goes.
    const times = stepTimes(sheet, rhythm);
    const [from, to] = stepRange ?? [step, step];
    const x = (time: number, otherwise: number) => {
      const place = beatAt(beatsOf, time);
      const at = beatLeft(music, { ...place, tick: time - place.start });
      return at === undefined || time >= beatsOf.at(-1)!.start + beatsOf.at(-1)!.length
        ? otherwise
        : at;
    };
    const end = boxes.at(-1)!.left + boxes.at(-1)!.width;
    const left = x(times[from], boxes[0].left);
    const right = Math.max(left + 22, Math.min(end, x(times[to + 1], end)));
    return { left, width: right - left, range: !!stepRange };
  })();
  // A new polyrhythm covers the chosen beats or bars, or else the whole of this bar.
  const target = beatRange
    ? { bar: barIndex, beat: beatRange[0], beats: beatRange[1] - beatRange[0] + 1 }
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
  const ghosts = rhythms.length ? otherHits(sheet, draft.rhythm ?? -1, ...padTimes) : [];
  const counter = rhythm && {
    inset: room.width >= 640 ? 30 : 18,
    barlines: beatsOf
      .slice(ends![0] + 1, ends![1] + 1)
      .filter((b) => !b.beat)
      .map((b) => (b.start - padTimes[0]) / (padTimes[1] - padTimes[0])),
  };

  useEffect(() => {
    if (confirmDiscard && focusFrame.current !== null) {
      cancelAnimationFrame(focusFrame.current);
      focusFrame.current = null;
    }
  }, [confirmDiscard]);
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
  /** Moving or editing drops any wider selection, and goes back from steps to the beat. */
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
  function choose(beatTo: number, partTo = 0) {
    const order = (b: number, p: number) => b * 4 + p;
    const delta = order(beatTo, partTo) - order(beatIndex, part);
    select(
      beatPlace(barIndex, beatTo, partTo),
      delta > 0 ? 'forward' : delta < 0 ? 'back' : undefined,
      { kind: 'beats' },
    );
  }
  /** Stay with a polyrhythm that has a step in the bar. */
  function chooseBar(i: number) {
    const to = rhythm
      ? stepTimes(sheet, rhythm).findIndex(
          (time, n) => n < rhythm.steps && beatAt(beatsOf, time).bar === i,
        )
      : -1;
    select(to < 0 ? beatPlace(i, 0) : stepPlace(sheet, draft.rhythm!, to), undefined, {
      kind: 'bars',
    });
    setCovering(false);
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
    if (layer >= 0) {
      select(stepPlace(sheet, layer, tick), undefined, { kind: 'steps' });
      return;
    }
    const cells = beatCells(sheet.bars[bar][beat], lengths[beat]);
    const part = cells.findLastIndex((c) => c.start <= tick);
    const { start, length, division } = cells[part];
    select(beatPlace(bar, beat, part, gridStep(tick - start, length, division)), undefined, {
      kind: 'beats',
    });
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
    if (lost) setNotice(`${lost} ${lost === 1 ? 'note' : 'notes'} past step ${n} left out.`);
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
  /** Select every bar from `from` to `to`, leaving the editor on the first one touched. */
  function extendBars(from: number, to: number) {
    select(
      from === barIndex && !rhythm ? {} : beatPlace(from, from === barIndex ? beatIndex : 0),
      undefined,
      { kind: 'bars', to },
    );
    setEditing(undefined);
    setPicking(false);
  }
  function extendBeats(from: number, to: number) {
    const move = from === beatIndex && !rhythm ? {} : beatPlace(barIndex, from);
    select(move, undefined, { kind: 'beats', to });
    setEditing(undefined);
    setPicking(false);
  }
  function extendSteps(from: number, to: number) {
    select(from === step ? {} : stepOnPad(from), undefined, { kind: 'steps', to });
    setEditing(undefined);
    setPicking(false);
  }
  function copy() {
    /** Beats of this bar, or steps on the pad, by their place in the whole score. */
    const flat = (r: Range): Range => {
      const from =
        scopeKind === 'beats'
          ? beatIndexOf(sheet, barIndex, 0)
          : stepIndexOf(scoreSteps(sheet), { bar: barIndex, beat: beatIndex, tick: cell.start });
      return [from + r[0], from + r[1]];
    };
    const clip =
      scopeKind === 'bars'
        ? copyBars(sheet, ...range)
        : scopeKind === 'beats'
          ? copyBeats(sheet, ...flat(range))
          : rhythm
            ? copyCounts(rhythm, ...range)
            : copySteps(sheet, ...flat(range));
    writeDrumClipboard(clip);
    setClipboard(clip);
    setCopiedScope(scope);
    setNotice('');
    setDone({ action: 'copy', text: `Copied ${copyName}` });
  }
  function paste() {
    if (!clipboard) return;
    if (rhythm && !barRange && (clipboard.kind === 'counts' || clipboard.kind === 'steps')) {
      const hits = pasteCounts(rhythm, stepRange?.[0] ?? step, clipboard);
      if (!hits) setNotice('Those steps don’t fit from here.');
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
      ranged &&
      scope === copiedScope &&
      (scopeKind === 'bars' || prefs.drumPasteMode === 'new-bar');
    const result = pasteClipboard(sheet, clipboard, {
      mode: prefs.drumPasteMode,
      barIndex: scopeKind === 'bars' ? range[1] : barIndex,
      // A linked bar hides its beats, so it has no place of its own to start from.
      beatIndex: linked ? 0 : beatIndex,
      stepTick: linked || rhythm ? 0 : tickAt(stepRange?.[0] ?? step),
      selectedBars: again ? undefined : barRange,
      selectedBeats: again ? undefined : beatRange,
      selectedSteps: !again && !!stepRange,
    });
    if ('error' in result) {
      setNotice(result.error);
      return;
    }
    if (musicKey(result.sheet) === musicKey(sheet)) {
      setNotice('Already here. Choose where to paste it.');
      return;
    }
    edit((next) => {
      next.sheet = result.sheet;
      next.rhythm = undefined;
      next.bar = result.bar;
      next.beat = result.beat;
      // The pasted music can bring another grid. Stay on the step where it starts.
      const pasted = result.sheet.bars[result.bar][result.beat];
      const cells = beatCells(pasted, beatLengths(barMeter(result.sheet, result.bar))[result.beat]);
      next.part = cells.findLastIndex((c) => c.start <= result.tick);
      const { start, length, division } = cells[next.part];
      next.step = Array.from({ length: division }, (_, i) =>
        gridTick(i, length, division),
      ).findLastIndex((tick) => start + tick <= result.tick);
    }, 'forward');
    if (result.notice) setNotice(result.notice);
    else setDone({ action: 'paste', text: `Pasted ${describeClipboard(clipboard)}` });
  }
  /** `layer` holds the hits on the pad: the chosen beat, or the chosen polyrhythm. */
  function edit(fn: (next: Draft, layer: Pick<DrumBeat, 'hits'>) => void, move?: Motion) {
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
      return;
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
      setPast([...past.slice(-79), draft]);
      setFuture([]);
    }
    select(next, move);
    // A rhythm that reaches into a repeat, or out of what it repeats, leaves it written out.
    const repeats = (s: DrumSheet) => s.signs?.filter((x) => x.kind !== 'written').length ?? 0;
    if (chosen && repeats(next.sheet) < repeats(sheet))
      setNotice('A repeat or phrase mark no longer fitted.');
  }
  function undo(redo = false, moveFocus = false) {
    const source = redo ? future : past;
    const previous = source.at(-1);
    if (!previous) return;
    const willEmpty = source.length === 1;
    setPast(redo ? [...past, draft] : past.slice(0, -1));
    setFuture(redo ? future.slice(0, -1) : [...future, draft]);
    select(previous);
    if (moveFocus && willEmpty) {
      focusSoon(() => (redo ? undoBtn.current : redoBtn.current));
    }
  }
  // Repeat and the bar actions can disable themselves, returning focus to the
  // document. Keep shortcuts here so they cannot undo a surrounding chart edit.
  const handleHistory = useEffectEvent((event: KeyboardEvent) => {
    if (
      confirmDiscard ||
      panel ||
      event.defaultPrevented ||
      event.altKey ||
      !(event.metaKey || event.ctrlKey || (event.key === 'Escape' && covering))
    )
      return;
    if (event.key === 'Escape') {
      // Back to the bar, not out of the sheet.
      event.preventDefault();
      event.stopPropagation();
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
    if ((key === 'c' || key === 'v') && !event.shiftKey) {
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
    undo(event.shiftKey || key === 'y');
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => handleHistory(event);
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  function hit(p: Position) {
    setDrum(p.drum);
    edit((next, layer) => {
      next.step = p.step;
      const tick = cell.start + gridTick(p.step, cell.length, cell.division);
      toggleHit(layer, { tick, drum: p.drum, mark });
    });
    setScope({ kind: rhythm ? 'steps' : 'beats' });
  }
  function grid(n: number) {
    if (!fitsGrid(cellHits(beat, cell), cell.length, n, cell.start)) {
      setNotice(`Move off-grid hits or clear this ${beat.split ? 'eighth' : 'beat'} first.`);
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
        setNotice('Eighths differ. Clear one to join.');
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
    edit((next, layer) => {
      if (rhythm) {
        for (let tick = 0; tick < rhythm.steps; tick++)
          if (!rhythm.hits.some((h) => h.tick === tick && slot(h.drum) === slot(drum)))
            toggleHit(layer, { tick, drum, mark });
        return;
      }
      for (const [i, b] of next.sheet.bars[barIndex].entries()) {
        for (const tick of gridTicks(b, lengths[i])) {
          if (!b.hits.some((h) => h.tick === tick && slot(h.drum) === slot(drum)))
            toggleHit(b, { tick, drum, mark });
        }
      }
    });
  }
  function addBar(copy: boolean) {
    edit((next) => {
      const { sheet: grown, bar } = insertBars(next.sheet, barIndex, copy);
      Object.assign(next, { sheet: grown }, beatPlace(bar, 0));
    });
  }
  function addRepeatBar() {
    const repeated = appendRepeatBar(sheet, barIndex);
    if (!repeated) return;
    edit((next) => Object.assign(next, { sheet: repeated }, beatPlace(joined[1] + 1, 0)));
  }
  const barsLeft = sheet.bars.length - (joined[1] - joined[0] + 1);
  function removeBar() {
    edit((next) =>
      Object.assign(
        next,
        { sheet: removeBars(next.sheet, barIndex) },
        beatPlace(Math.min(joined[0], barsLeft - 1), 0),
      ),
    );
    if (barsLeft === 1)
      focusSoon(() => controls.current?.querySelector<HTMLButtonElement>('[aria-label="Add bar"]'));
  }
  const candidate = repeatTarget(draft);
  const targetSign = candidate && signAt(sheet, candidate.bar);
  const following = targetSign && targetSign.kind !== 'written' ? undefined : candidate;
  const canRepeat = rhythm
    ? active.length > 0 && step + 1 < rhythm.steps
    : beat.hits.length > 0 && !!following;
  function repeat() {
    if (rhythm) {
      edit((next, layer) => {
        next.step = step + 1;
        layer.hits = pasteCounts(rhythm, step + 1, copyCounts(rhythm, step, step))!;
      });
      if (step + 2 === rhythm.steps) focusSoon(() => clearBtn.current);
      return;
    }
    if (!following) return;
    edit((next) => {
      if (following.bar === sheet.bars.length)
        next.sheet = insertBars(next.sheet, barIndex, false).sheet;
      else if (following.bar !== barIndex) {
        // Only the current bar was cloned by edit. Keep the undo snapshot intact.
        next.sheet.bars[following.bar] = sheet.bars[following.bar].slice();
      }
      next.bar = following.bar;
      next.beat = following.beat;
      next.part = next.step = 0;
      next.sheet.bars[next.bar][next.beat] = structuredClone(beat);
      if (!repeatTarget(next)) focusSoon(() => beatBtns.current[following.beat]);
    }, 'forward');
  }
  function updateHit(hit: DrumHit, patch: Partial<DrumHit>) {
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
  function nextLayer() {
    setNotice('');
    if (slimMode) setSlimPage((slimPage + 1) % layers);
    else setExtra(!extra);
  }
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
      setDrum(d);
    } else hit({ step, drum: d });
  }

  const fallback = `${sheet.bars.length}-bar ${meterLabel(sheet).replace('Mixed', 'mixed-metre')} groove`;
  const statusTone = notice ? 'alert' : locked ? 'locked' : undefined;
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
    (ranged ? `${capitalise(scopeName)} selected` : '') ||
    (locked
      ? `${KIT[drum].name} locked · tap counts`
      : cell.part !== undefined
        ? `Beat ${beatIndex + 1} · ${partName(cell.part)}`
        : sourceMeter && activeMeter !== sourceMeter
          ? `Chart in ${sourceMeter} · example in ${activeMeter}`
          : group && !rhythm
            ? `Grouped ${group}`
            : '');
  const statusChip = (
    <div
      role="status"
      className={styles.statusChip}
      data-tone={statusTone}
      data-empty={!statusText || undefined}
    >
      {statusText}
    </div>
  );
  const barEmpty = rhythm ? !rhythm.hits.length : !barFilled(barIndex, barIndex);
  const scopeHits = rhythm ? active : cellHits(beat, cell);
  const clearLabel = rhythm ? 'Clear step' : beat.split ? 'Clear eighth' : 'Clear beat';
  const clearBeatBtn = (
    <button
      ref={clearBtn}
      type="button"
      className={styles.railBtn}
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
    : `Split beat into ${length === 72 ? 'three' : 'two'} eighths`;
  const splitBtn = (
    <button
      ref={splitBtnRef}
      type="button"
      className={`${styles.railBtn} ${styles.splitBtn}`}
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
  const repeatBeatBtn = (
    <button
      type="button"
      className={`${styles.railBtn} ${styles.repeatBtn}`}
      aria-label={rhythm ? 'Repeat step' : 'Repeat beat'}
      title={rhythm ? 'Repeat step' : 'Repeat beat'}
      disabled={!canRepeat}
      onClick={repeat}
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

  const bankLabel = slimMode
    ? `Next drums · page ${layer + 1} of ${layers}`
    : extra
      ? 'Show main kit'
      : 'Show extra kit';
  const bank = (
    <button
      type="button"
      className={`${styles.railBtn} ${styles.bank}`}
      aria-label={bankLabel}
      title={bankLabel}
      onClick={nextLayer}
    >
      <Layers2 size={19} />
      <LayerPips layer={layer} layers={layers} />
    </button>
  );
  const moreDrums = slimMode && layers > 1 && (
    <button
      type="button"
      className={styles.moreDrums}
      aria-label={`More drums · page ${layer + 1} of ${layers}`}
      title="More drums"
      onClick={nextLayer}
    >
      <span className={styles.moreDots} aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <LayerPips layer={layer} layers={layers} />
    </button>
  );
  const neighbours = cellHits(beat, cell);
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
    layer,
    available,
    locked: locked || !!focused,
    selectedDrum,
    activeDrums,
    onPick: pickKitDrum,
  };
  const positionLabel = (
    <>
      {barRange ? capitalise(scopeName) : `Bar ${barIndex + 1}`}{' '}
      <span>
        {beatRange
          ? `· ${scopeName}`
          : stepRange
            ? `· beat ${beatIndex + 1}`
            : `of ${sheet.bars.length}`}
      </span>
      {passage && (
        <small>
          {passage.start + 1}–{passage.end + 1} · {passage.plays}×
        </small>
      )}
    </>
  );
  const panelProps = {
    sheet,
    close: () => setPanel(undefined),
    change: (fn: (s: DrumSheet) => void) =>
      edit((next) => {
        fn(next.sheet);
        if (panel === 'repeat' && !rhythm) next.step = next.part = 0;
      }),
  };
  return (
    <>
      <PillSheet
        title="Write sheet music"
        onBeforeDismiss={() => {
          if (!dirty) return true;
          setConfirmDiscard(true);
          return false;
        }}
        hideTitle
        closeLabel="Cancel sheet music"
        className={styles.editor}
        sheetRef={modal}
        initialFocus=".pill-sheet-dismiss"
        onClose={onClose}
        actions={
          <>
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
            {!landscape && !focused && !linked && kitDockToggleBtn}
            {!focused && !linked && kitSlimToggleBtn}
            <span className={styles.space} />
            {moreBelow && (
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
              disabled={!hasNotes}
              onClick={() => {
                modal.current?.close({
                  swap: 'now',
                  onAfterClose: () => {
                    const { polyrhythms, ...rest } = sheet;
                    const written = polyrhythms?.filter((p) => p.hits.length);
                    onSave({
                      ...rest,
                      ...(written?.length && { polyrhythms: written }),
                      name: name.trim() || fallback,
                    });
                  },
                });
              }}
            >
              {insert ? (
                <>
                  <span>Insert</span>
                  <small>+ Save to Sheet Music</small>
                </>
              ) : (
                'Save'
              )}
            </PillHeroButton>
          </>
        }
      >
        <div
          className={styles.body}
          ref={controls}
          data-kit-side={sideMode || undefined}
          data-kit-slim={slimMode || undefined}
        >
          <div className={styles.top}>
            <input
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
            <select
              value={signatureOf(activeMeter)}
              title={`Time signature for bar ${barIndex + 1}`}
              aria-label="Time signature for this bar"
              aria-describedby="bar-signature"
              onChange={(e) => {
                const meter = METRES.find((m) => m === e.target.value);
                if (!meter) return;
                const sizes = beatLengths(meter);
                // After the first changed group, even an equally long beat can
                // start later (e.g. the second group of 5/8 versus 6/8).
                const changed = lengths.findIndex((len, i) => len !== sizes[i]);
                if (changed >= 0 && bar.slice(changed).some((v) => v.hits.length)) {
                  setNotice('That metre would move or remove hits.');
                  return;
                }
                if (!meterKeepsPolyrhythms(sheet, barIndex, meter)) {
                  setNotice('That metre would move a rhythm.');
                  return;
                }
                edit((next) => {
                  setMeters(
                    next.sheet,
                    sheet.bars.map((_, i) => (i === barIndex ? meter : barMeter(sheet, i))),
                  );
                  next.sheet.bars[barIndex] = emptyBar(meter).map((blank, i) =>
                    sizes[i] === lengths[i] ? bar[i] : blank,
                  );
                  if (!rhythm) next.beat = next.part = next.step = 0;
                });
              }}
            >
              {METRES.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </div>

          <div
            className={styles.score}
            data-ops-side={opsSide || undefined}
            style={
              {
                '--ops-w': `${BAR_OPS_WIDTH}px`,
                '--ops-gap': `${BAR_OPS_GAP}px`,
              } as CSSProperties
            }
          >
            <span ref={staveProbe} className={styles.staveProbe} aria-hidden="true" />
            <div className={styles.barStrip}>
              <div className={styles.barOps}>
                <button
                  type="button"
                  id="bar-signature"
                  className={styles.position}
                  title={passage ? 'Repeats' : 'Select the whole bar'}
                  aria-pressed={passage ? undefined : scopeKind === 'bars'}
                  onClick={() => {
                    select({}, undefined, { kind: 'bars' });
                    if (passage) setPanel('repeat');
                  }}
                >
                  {positionLabel}
                </button>
                <button
                  type="button"
                  className={`${styles.barIcon} ${styles.clipBtn}`}
                  aria-label={`Copy ${copyName}`}
                  title={`Copy ${copyName}`}
                  data-ranged={ranged || undefined}
                  disabled={!canCopy}
                  onClick={copy}
                >
                  {done?.action === 'copy' ? <Check size={15} /> : <Copy size={15} />}
                  <small aria-hidden="true">
                    {copyRange[0] !== copyRange[1]
                      ? pluralize(copyRange[1] - copyRange[0] + 1, scopeKind.slice(0, -1))
                      : capitalise(scopeName.split(' ')[0])}
                  </small>
                </button>
                <button
                  type="button"
                  className={`${styles.barIcon} ${styles.clipBtn}`}
                  aria-label={clipboard ? `Paste ${describeClipboard(clipboard)}` : 'Paste'}
                  title={
                    clipboard
                      ? `Paste ${describeClipboard(clipboard)}`
                      : 'Copy steps, beats or bars to paste them'
                  }
                  disabled={!canPaste}
                  onClick={paste}
                >
                  <ClipboardPaste size={15} />
                  <small aria-hidden="true">
                    {clipboard ? describeClipboard(clipboard) : 'Paste'}
                  </small>
                </button>
                <button
                  type="button"
                  className={styles.barIcon}
                  aria-label="Add repeat bar"
                  title="Add repeat bar"
                  disabled={!canRepeatBar}
                  onClick={addRepeatBar}
                >
                  <svg
                    width={16}
                    height={16}
                    viewBox="-16 -16 32 32"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path d={symbols.repeat1Bar} />
                  </svg>
                </button>
                <button
                  type="button"
                  className={styles.barIcon}
                  aria-label="Other repeats"
                  title="Other repeats"
                  onClick={() => setPanel('repeat')}
                >
                  <RefreshCw size={15} />
                </button>
                <button
                  type="button"
                  className={styles.barIcon}
                  aria-label="Add bar"
                  title="Add bar"
                  onClick={() => addBar(false)}
                >
                  <Plus size={16} />
                </button>
                <button
                  type="button"
                  className={styles.fillChip}
                  data-fam={drumFamily(drum)}
                  disabled={linked}
                  onClick={fill}
                  aria-label={`Fill ${rhythm ? 'steps' : 'bar'} · ${KIT[drum].name}`}
                  title={`Fill ${rhythm ? 'steps' : 'bar'} with ${KIT[drum].name}`}
                >
                  <span className={styles.famDot} aria-hidden="true" />
                  <span>Fill</span>
                </button>
                <button
                  type="button"
                  className={styles.barIcon}
                  aria-label={`Duplicate ${joinedName}`}
                  title={`Duplicate ${joinedName}`}
                  onClick={() => addBar(true)}
                >
                  <CopyPlus size={15} />
                </button>
                <button
                  type="button"
                  className={styles.barIcon}
                  aria-label={`Remove ${joinedName}`}
                  title={`Remove ${joinedName}`}
                  disabled={!barsLeft}
                  onClick={removeBar}
                >
                  <Trash2 size={14} />
                </button>
              </div>
              {sheet.bars.length > 1 && (
                <div className={styles.barTabs} role="group" aria-label="Bars" {...barDrag.row}>
                  {sheet.bars.map((measure, i) => (
                    <button
                      ref={(el) => {
                        barTabs.current[i] = el;
                      }}
                      type="button"
                      key={i}
                      className={styles.barTab}
                      aria-label={`Bar ${i + 1}`}
                      tabIndex={barIndex === i ? 0 : -1}
                      aria-pressed={barIndex === i}
                      {...rangeProps(barRange, i, barDrag.held)}
                      onClick={(e) => (e.shiftKey ? extendBars(barIndex, i) : chooseBar(i))}
                      onKeyDown={(e) => {
                        const from = e.shiftKey && scope.kind === 'bars' ? (scope.to ?? i) : i;
                        const to = {
                          ArrowLeft: from - 1,
                          ArrowRight: from + 1,
                          Home: 0,
                          End: sheet.bars.length - 1,
                        }[e.key];
                        if (to === undefined) return;
                        e.preventDefault();
                        if (e.shiftKey) {
                          if (!sheet.bars[to]) return;
                          extendBars(barIndex, to);
                          barTabs.current[to]?.scrollIntoView({
                            block: 'nearest',
                            inline: 'nearest',
                          });
                          return;
                        }
                        barTabs.current[to]?.focus({ preventScroll: true });
                        barTabs.current[to]?.click();
                      }}
                    >
                      {i + 1}
                      {passageAt(sheet, i) && (
                        <span
                          className={styles.bracket}
                          data-start={passageAt(sheet, i)?.start === i}
                          data-end={passageAt(sheet, i)?.end === i}
                        />
                      )}
                      <StripBar
                        sheet={sheet}
                        index={i}
                        bar={measure}
                        meter={barMeter(sheet, i)}
                        first={i === 0}
                        change={i > 0 && meterChanges(sheet, i)}
                      />
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div ref={preview} className={styles.preview} data-covering={!!over || undefined}>
              <span className="sr-only" aria-live="polite">
                Bar {barIndex + 1},{' '}
                {rhythm
                  ? `${polyrhythmName(sheet, rhythm).replace(':', ' over ')}, step ${step + 1}`
                  : `beat ${beatIndex + 1}`}
                {cell.part !== undefined && `, ${partName(cell.part)} selected`},{' '}
                {describeBeat(beat, length)}
              </span>
              <div
                ref={stage}
                className={styles.scoreStage}
                style={
                  {
                    '--stave-ar': view.viewBoxWidth / view.viewBoxHeight,
                    '--label-scale': labelScale,
                    '--gutter': `${gutter}px`,
                    '--tail': `${tail}px`,
                  } as CSSProperties
                }
              >
                <StaveLayers
                  view={view}
                  layers={staveLayers.map(({ layer, text }, i) => ({
                    layer,
                    text,
                    span: rhythms[layer] && describeSpan(sheet, rhythms[layer]),
                    box: labels.labels[i],
                  }))}
                  notes={!linked && !over && barLayout.regions.length ? staveNotes(barLayout) : []}
                  active={draft.rhythm ?? -1}
                  menuFor={layerActions}
                  onPick={chooseLayer}
                  onNote={chooseNote}
                >
                  <DrumBar
                    sheet={sheet}
                    bar={bar}
                    meter={windowBars ? barMeter(sheet, windowBars[0]) : activeMeter}
                    layout={view}
                    active={linked ? undefined : beatIndex}
                    activeCell={part}
                    highlight={highlight}
                    rhythm={rhythms.length ? (draft.rhythm ?? -1) : undefined}
                    selectBeat={linked || over ? undefined : (i, cellIndex) => choose(i, cellIndex)}
                  />
                </StaveLayers>
                {!linked && (
                  <button
                    type="button"
                    className={styles.addRhythm}
                    style={{
                      left: `calc(${(view.boxes[0].left / view.viewBoxWidth) * 100}% - 36px)`,
                    }}
                    aria-label={over ? 'Done' : `Add a rhythm over ${describeSpan(sheet, target)}`}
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
                        next && spanBetween(beatsOf, next[0] + windowStart, next[1] + windowStart),
                      )
                    }
                    onCommit={coverBeats}
                  />
                )}
                <div
                  ref={beatsRow}
                  hidden={linked || !!over}
                  className={styles.beats}
                  role="group"
                  aria-label="Select beat"
                  {...beatDrag.row}
                  onKeyDown={(e) => {
                    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
                    if (!by || !e.shiftKey) return;
                    e.preventDefault();
                    const to = ((scope.kind === 'beats' ? scope.to : undefined) ?? beatIndex) + by;
                    if (bar[to]) extendBeats(beatIndex, to);
                  }}
                >
                  {bar.map((item, i) => {
                    const box = barLayout.boxes[i];
                    const at = (left: number, width: number) => ({
                      left: `${(left / barLayout.viewBoxWidth) * 100}%`,
                      width: `${(width / barLayout.viewBoxWidth) * 100}%`,
                    });
                    if (item.split && box.cells) {
                      // A split beat offers each eighth as a joined segment under the stave.
                      return beatCells(item, lengths[i]).map((c, j, all) => {
                        const target = box.cells![j];
                        const selected = !rhythm && beatIndex === i && part === j;
                        return (
                          <button
                            ref={(el) => {
                              if (!j) beatBtns.current[i] = el;
                            }}
                            type="button"
                            key={`${i}-${j}`}
                            className={styles.cellTab}
                            data-edge={!j ? 'start' : j === all.length - 1 ? 'end' : 'middle'}
                            data-current={(!rhythm && beatIndex === i) || undefined}
                            style={at(target.left, target.width)}
                            aria-label={`Beat ${i + 1}, ${partName(j)}`}
                            aria-pressed={selected}
                            {...rangeProps(beatRange, i)}
                            onClick={(e) => (e.shiftKey ? extendBeats(beatIndex, i) : choose(i, j))}
                          >
                            <span>{count(i, c.start, lengths[i], c)}</span>
                            {cellHits(item, c).length > 0 && (
                              <span className={styles.beatDot} aria-hidden="true" />
                            )}
                          </button>
                        );
                      });
                    }
                    return (
                      <button
                        ref={(el) => {
                          beatBtns.current[i] = el;
                        }}
                        type="button"
                        key={i}
                        style={at(box.left, box.width)}
                        aria-label={`Beat ${i + 1}`}
                        aria-pressed={!rhythm && beatIndex === i}
                        {...rangeProps(beatRange, i)}
                        onClick={(e) => (e.shiftKey ? extendBeats(beatIndex, i) : choose(i))}
                      >
                        <span>{i + 1}</span>
                        {item.hits.length > 0 && (
                          <span className={styles.beatDot} aria-hidden="true" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Under a linked bar the controls only hide, so the sheet keeps its height and the bar
              controls stay under the finger. */}
          <div className={styles.controls} data-linked={linked || undefined}>
            {repeated && (
              <div className={styles.linked}>
                {statusChip}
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
                <button type="button" disabled={!!rhythm} onClick={() => setPanel('phrase')}>
                  Phrase
                </button>
                <button type="button" aria-label="Finish focus" onClick={() => focusHit()}>
                  <Check size={18} />
                </button>
              </div>
            ) : (
              <div className={styles.toolbar}>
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

                <div className={styles.marks} role="group" aria-label="Articulation for new hits">
                  {MARKS.filter((m) => m !== 'flam').map((m) => {
                    const label = m[0].toUpperCase() + m.slice(1);
                    return (
                      <button
                        type="button"
                        key={m}
                        aria-label={label}
                        title={label}
                        aria-pressed={mark === m}
                        onClick={() => {
                          setNotice('');
                          setMark(mark === m ? undefined : m);
                        }}
                      >
                        <MarkGlyph mark={m} />
                      </button>
                    );
                  })}
                  <span className={styles.vdivSmall} aria-hidden="true" />
                  <button
                    ref={lockBtn}
                    type="button"
                    className={styles.lockTool}
                    data-fam={drumFamily(drum)}
                    aria-pressed={locked}
                    aria-label={`Lock instrument · ${KIT[drum].name}`}
                    title={
                      locked ? `Unlock ${KIT[drum].name}` : `Lock ${KIT[drum].name} to tap counts`
                    }
                    onClick={() => {
                      setNotice('');
                      setLocked(!locked);
                    }}
                  >
                    {locked ? <LockKeyhole size={13} /> : <Unlock size={13} />}
                    <span className={styles.lockHead} aria-hidden="true">
                      <MiniNotehead drum={drum} />
                    </span>
                  </button>
                  <button type="button" disabled={!!rhythm} onClick={() => setPanel('phrase')}>
                    Phrase
                  </button>
                  <button
                    type="button"
                    data-focus-trigger=""
                    disabled={!neighbours.length}
                    onClick={() =>
                      focusHit(active.find((h) => h.drum === drum) ?? active[0] ?? neighbours[0])
                    }
                  >
                    <Scan size={14} />
                    Focus
                  </button>
                </div>
              </div>
            )}

            <div className={styles.padZone}>
              {!linked && statusChip}
              <BeatPad
                focus={focused}
                onFocusHit={focusHit}
                onGrace={grace}
                onDragGrace={setDragGrace}
                beat={beat}
                cell={cell}
                scopeKey={
                  rhythm
                    ? `rhythm:${draft.rhythm}`
                    : `${barIndex}:${beatIndex}:${beat.split ? part : 'beat'}`
                }
                counter={counter}
                ghosts={ghosts}
                motion={motion}
                index={beatIndex}
                length={length}
                step={step}
                stepTo={stepRange && scope.to}
                locked={locked && !focused ? drum : undefined}
                empty={barEmpty && !statusText}
                activeDrums={activeDrums}
                layoutKey={`${sideMode ? 'side' : 'bottom'}:${slimMode ? 'slim' : 'full'}:${landscape ? 'land' : 'port'}`}
                onStep={(nextStep) => select(stepOnPad(nextStep), undefined, { kind: 'steps' })}
                onStepRange={extendSteps}
                onHit={hit}
                rail={
                  focused ? (
                    <div className={styles.focusRail}>
                      <HitTools
                        hit={focused}
                        hits={active}
                        change={(patch) => updateHit(focused, patch)}
                      />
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
                        {bank}
                      </div>
                    </div>
                  ) : sideMode ? (
                    <div className={styles.sideCol}>
                      <SideKit
                        key={slimMode ? 'slim' : 'full'}
                        drums={slimMode ? SLIM_PAGES[slimPage] : extra ? EXTRAS : SIDE_KIT_DRUMS}
                        more={moreDrums}
                        {...kitProps}
                      />
                      <div className={styles.sideActions}>
                        {clearBeatBtn}
                        {splitBtn}
                        {!moreDrums && bank}
                        {repeatBeatBtn}
                      </div>
                    </div>
                  ) : (
                    <div className={styles.padRail}>
                      {clearBeatBtn}
                      {splitBtn}
                      {repeatBeatBtn}
                      {!moreDrums && bank}
                    </div>
                  )
                }
              />
            </div>

            {!sideMode && (
              <div className={styles.kit} role="group" aria-label="Drum kit">
                {slimMode ? (
                  <RibbonRow
                    key="slim"
                    drums={SLIM_PAGES[slimPage]}
                    more={moreDrums}
                    {...kitProps}
                  />
                ) : (
                  <>
                    <RibbonRow drums={extra ? EXTRAS.slice(0, 5) : ROW_CYMBALS} {...kitProps} />
                    <RibbonRow drums={extra ? EXTRAS.slice(5) : ROW_SHELLS} {...kitProps} />
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </PillSheet>
      {panel === 'repeat' && <RepeatTools {...panelProps} bar={barIndex} />}
      {panel === 'phrase' && (
        <PhraseTools {...panelProps} at={{ bar: barIndex, beat: beatIndex, tick: stepTick }} />
      )}
      {confirmDiscard && (
        <PillSheet
          sheetRef={warning}
          title="Discard changes?"
          subtitle="Your unsaved edits to this score will be lost."
          initialFocus=".pill-sheet-dismiss"
          closeLabel="Cancel"
          onClose={() => setConfirmDiscard(false)}
          actions={
            <>
              <button
                type="button"
                className="pill-sheet-close-label"
                onClick={() => warning.current?.close()}
              >
                Keep editing
              </button>
              <PillHeroButton
                onClick={() =>
                  warning.current?.close({ onAfterClose: () => modal.current?.close() })
                }
              >
                Discard
              </PillHeroButton>
            </>
          }
        >
          {null}
        </PillSheet>
      )}
    </>
  );
}
