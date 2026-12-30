'use client';

import {
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
} from 'react';
import {
  AudioWaveform,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Eraser,
  FoldHorizontal,
  Keyboard,
  Minus,
  PencilLine,
  Plus,
  Redo2,
  RefreshCw,
  Repeat2,
  Trash2,
  Undo2,
  UnfoldHorizontal,
  X,
} from 'lucide-react';
import {
  barMeter,
  beatCells,
  beatLengths,
  capitalise,
  cellHits,
  comparePoint,
  describeBeat,
  describeSpan,
  divisions,
  endOf,
  fitsGrid,
  gridStep,
  gridTick,
  groupingOf,
  hasGrace,
  joinBeat,
  joinedBars,
  KIT,
  METRES,
  MULTI_BAR_REST_MAX,
  musicKey,
  onGrid,
  PART_DIVISIONS,
  PART_LENGTH,
  PART_NAMES,
  POLYRHYTHM_BARS_MAX,
  polyrhythmBars,
  restAt,
  SCORE_NAME_MAX,
  scoreBeats,
  signAt,
  signatureOf,
  splitBeat,
  standInName,
  syncMusic,
  writeOut,
  type BeatSpan,
  type Drum,
  type DrumBeat,
  type DrumHit,
  type DrumMeter,
  type DrumSheet,
  type PlaysFrom,
  type Point,
  type Polyrhythm,
} from '@/lib/drums';
import { grouped, groupings } from '@/lib/drum-metres';
import type { Column } from '@/lib/score-tape';
import {
  copyBars,
  copyBeats,
  copyCounts,
  copySteps,
  describeClipboard,
  FINE,
  insertBars,
  orderedRange,
  pasteClipboard,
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
  type Lift,
  type Outcome,
  type Selection,
  wholeSelection,
} from '@/lib/score-selection';
import {
  brushChoices,
  BRUSHES,
  brushHits,
  paintHit,
  suitsDrum,
  toggleBrush,
  type Brush,
  type BrushChoice,
} from '@/lib/drum-brush';
import { handStrokes, setHands, stick, swapHands, type Hand } from '@/lib/sticking';
import {
  beatAt,
  nearestStep,
  newPolyrhythm,
  spanBetween,
  spanEnds,
  spanFits,
  stepTimes,
} from '@/lib/polyrhythm-edit';
import { polyrhythmName } from '@/lib/polyrhythm-notation';
import { chartScoreTrack } from '@/lib/playback/grooves';
import { pluralize } from '@/lib/format';
import { LOST_MARKS, losesMarks } from '@/lib/lost-marks';
import { changeMetre, plainChange, type MetreChange } from '@/lib/metre-change';
import { guardDraftNavigation, usePlayingPath } from '@/lib/navigation';
import { onPageLeave } from '@/lib/page-leave';
import {
  addOrConvertRest,
  editorBarUnits,
  makeMultiBarRest,
  resizeMultiBarRest,
  REST_QUICK_COUNTS,
  writeOutMultiBarRest,
} from '@/lib/score-rests';
import {
  addBlank,
  barsTogether,
  deleteBars,
  settleRepeat,
  type RepeatPlan,
} from '@/lib/score-repeats';
import { ActionMenu } from './action-menu';
import { BarRuler } from './bar-ruler';
import { PhraseTools } from './drum-directions';
import type { StaveNote } from './drum-stave';
import { MetreSheet } from './metre-sheet';
import { NoteFocus } from './note-focus';
import { PillHeroButton } from './pill-dock';
import { PlayFullScreen } from './play-full-screen';
import {
  CoveredBeats,
  Ratio,
  RhythmLabels,
  StepCounts,
  type LayerAction,
} from './polyrhythm-controls';
import { usePreferences } from './preferences';
import reference from './reference-media.module.css';
import {
  BrushGlyph,
  drumFamily,
  Hairpin,
  RestBarIcon,
  RhythmGlyph,
  SplitGlyph,
} from './score-glyphs';
import {
  EditorPlayButton,
  EditorTransport,
  PlaybackSheet,
  useEditorPlayer,
} from './score-editor-player';
import { ScoreRepeats } from './score-repeats';
import { ScoreTape, type TapeHandle } from './score-tape';
import { ScoreWave } from './score-wave';
import { ScoreTools, type Tool, type ToolGroup } from './score-tools';
import { ShortcutsSheet } from './shortcuts-sheet';
import { StickingTools } from './sticking-tools';
import { PillSheet, type PillSheetHandle } from './ui';
import { useMedia } from './use-media';
import { ScoreRecording } from './use-reference-media';
import { useAudition } from './use-score-player';
import tiles from './score-tools.module.css';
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
const LANDSCAPE_QUERY = '(min-width: 520px) and (max-height: 520px)';
const STACK_QUERY = '(min-width: 1024px) and (min-height: 600px)';
/** Name an eighth by its place in the beat. */
const partName = (part: number) => `${PART_NAMES[part]} quaver`;

/** What a selection offers. */
type RangeAction =
  | 'earlier'
  | 'later'
  | 'crescendo'
  | 'diminuendo'
  | 'swell'
  | 'repeat'
  | 'rest'
  | 'fill'
  | 'clear'
  | 'remove';
const NONE: ReadonlySet<Drum> = new Set();
const NEVER = () => () => {};

/** What Copy takes and the tools change: whole bars, beats or steps, from the current one. With
 * `to` they are selected on purpose, up to that one. Beats and steps count through the whole
 * score, or the steps through their polyrhythm. */
type Scope = { kind: Selection['kind']; to?: number };
/** What stands in a multi-bar rest: how long it is, and a way out of it. */
function RestPanel({
  bar,
  bars,
  meter,
  onResize,
  onWriteOut,
}: {
  bar: number;
  bars: number;
  meter: DrumMeter;
  onResize: (count: number) => void;
  onWriteOut: () => void;
}) {
  const [typed, setTyped] = useState<string>();
  const [prevBars, setPrevBars] = useState(bars);
  const skipBlur = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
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
  const holdFocus = (e: MouseEvent) => e.preventDefault();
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
  section,
  placeOf,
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
  /** The chart section it is in, if it is in one, and where in it a new score will play. */
  section?: string;
  placeOf?: (sheet: DrumSheet) => PlaysFrom | undefined;
}) {
  const { player: referencePlayer, mount, timeline, peaks } = useContext(ScoreRecording) ?? {};
  const fullScreen = usePlayingPath();
  const video = referencePlayer?.source === 'youtube';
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
  // With what was selected in each, for the Repeats page to select again.
  const [past, setPast] = useState<(Draft & { chosen?: Selection })[]>([]);
  const [future, setFuture] = useState<typeof past>([]);
  const [name, setName] = useState(initial.name ?? '');
  const [drum, setDrum] = useState<Drum>('hat');
  /** The note open in Focus. */
  const [editing, setEditing] = useState<Drum>();
  const [panel, setPanel] = useState<'phrase' | 'keys' | 'play'>();
  /** Whether the Repeats page is open over the editor. It works on the same draft and selection. */
  const [repeating, setRepeating] = useState(false);
  /** A metre picked for this bar, until it is clear what it covers and keeps. */
  const [metre, setMetre] = useState<{ meter: DrumMeter; bar: number }>();
  /** The drum that every tap on the counts and the pad enters. */
  const [locked, setLocked] = useState<Drum>();
  /** Whether each step has the room to tap it, or the score its own spacing. */
  const [spread, setSpread] = useState(true);
  /** Whether every drum has a name beside the pad. */
  const [everything, setEverything] = useState(false);
  /** Whether the stave goes along with the music, until something is chosen or changed. */
  const [follow, setFollow] = useState(false);
  /** How new hits are played, until it is put down. */
  const [brush, setBrush] = useState<Brush>({});
  /** The stroke picked last from the menu, which stays within reach. */
  const [spare, setSpare] = useState<BrushChoice['id']>('flam');
  /** Whether the tools write hands instead, from note to note. */
  const [sticking, setSticking] = useState(false);
  const lift = useRef<Lift>(undefined);
  const [notice, setNotice] = useState('');
  const { prefs } = usePreferences();
  // The whole bar until a beat is touched, as a score often opens at a chosen bar.
  const [scope, setScope] = useState<Scope>({ kind: 'bars' });
  const [clipboard, setClipboard] = useState(readDrumClipboard);
  const [copiedScope, setCopiedScope] = useState<Scope>();
  const [done, setDone] = useState<{ action: 'copy' | 'paste' | 'lock'; text: string }>();
  // Words over the music go once they have been read.
  useEffect(() => {
    if (!done && !notice) return;
    const timer = window.setTimeout(
      () => {
        setDone(undefined);
        setNotice('');
      },
      notice ? 4500 : 2000,
    );
    return () => clearTimeout(timer);
  }, [done, notice]);
  // DrumEditor only mounts client-side inside an opened dialog, so lazy browser reads are hydration-safe.
  const landscape = useMedia(LANDSCAPE_QUERY);
  /** Whether the tools have the space under a video to themselves. */
  const stacked = useMedia(STACK_QUERY) && video;
  /** Whether that is room for every one of them. */
  const tallStack = useMedia('(min-height: 740px)') && stacked;
  const undoBtn = useRef<HTMLButtonElement>(null);
  const redoBtn = useRef<HTMLButtonElement>(null);
  const focusFrame = useRef<number | null>(null);
  const controls = useRef<HTMLDivElement>(null);
  const tape = useRef<TapeHandle>(null);
  const ruler = useRef<HTMLDivElement>(null);
  /** The rhythm whose count was changed last, with every note it had before. */
  const tried = useRef<{ rhythm: Polyrhythm; hits: DrumHit[] }>(undefined);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const body = controls.current!;
    const measure = () => !body.closest('[data-closing="true"]') && setWidth(body.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, []);
  const { sheet, bar: rawBarIndex, beat: beatIndex, step } = draft;
  const activeRest = restAt(sheet, rawBarIndex);
  const barIndex = activeRest ? activeRest.bar : rawBarIndex;
  const barUnits = useMemo(() => editorBarUnits(sheet), [sheet]);
  const activeUnitIndex = Math.max(
    0,
    barUnits.findIndex((u) => barIndex >= u.start && barIndex <= u.end),
  );
  const rhythms = sheet.polyrhythms ?? [];
  const rhythm = draft.rhythm === undefined ? undefined : rhythms[draft.rhythm];
  const activeMeter = barMeter(sheet, barIndex);
  const lengths = beatLengths(activeMeter);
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
  const sign = signAt(sheet, barIndex);
  const linked = !!sign && sign.kind !== 'written';
  const barLocked = linked || !!activeRest;
  const focused =
    !barLocked && editing ? (active.find((h) => h.drum === editing) ?? active[0]) : undefined;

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
  /** Whether the stave may go along with the music: not while something on it is being worked on. A
   * chosen bar is only where to start from. */
  const canFollow = (!selection || !!barRange) && !focused && !covering && !sticking;
  const player = useEditorPlayer({
    sheet,
    chartId,
    tempo,
    bar: barIndex,
    selected: barRange,
    onBar: (playing) => {
      if (playing === null) setFollow(false);
    },
  });
  // Browser Forward can also bring back the full-screen player over this editor.
  useLayoutEffect(() => {
    if (fullScreen) referencePlayer?.pause();
  }, [fullScreen, referencePlayer]);
  const heard = useSyncExternalStore(
    referencePlayer?.subscribe ?? NEVER,
    () => referencePlayer?.get(),
    () => undefined,
  );
  const hearing = heard?.status === 'playing' || heard?.status === 'waiting';
  const { bar: playsFrom, loop: loops } =
    (timeline && section && (initial.playsFrom ?? placeOf?.(sheet))) || {};
  const { swing } = prefs.playback;
  /** Where the recording is in this score, for one with a set place in the song. */
  const track = useMemo(
    () =>
      timeline && section && playsFrom
        ? chartScoreTrack(
            timeline,
            [{ id: section, sheets: [{ ...sheet, playsFrom: { bar: playsFrom, loop: loops } }] }],
            swing / 100,
          )
        : undefined,
    [timeline, section, playsFrom, loops, sheet, swing],
  );
  const onReferenceStart = useEffectEvent(() => {
    // The iframe can report a new start even after the editor has been covered.
    if (
      fullScreen ||
      (video && controls.current?.closest('dialog[data-covered], dialog[data-video-hidden]'))
    )
      referencePlayer?.pause();
    else {
      player.stop();
      if (canFollow) setFollow(true);
    }
  });
  useEffect(() => {
    if (!referencePlayer) return;
    const off = referencePlayer.subscribe((event) => {
      if (event === 'start') onReferenceStart();
      if (event === 'stop') setFollow(false);
    });
    return () => {
      off();
      referencePlayer.pause();
    };
  }, [referencePlayer]);
  const audition = useAudition(player);

  const scopeName = nameSelection(sheet, place);
  const barFilled = (from: number, to: number) =>
    hasSelectedHits({ ...sheet, signs: undefined }, { kind: 'bars', from, to });
  // Bars that share a polyrhythm or multi-bar rest go together.
  const joined: [number, number] = activeRest
    ? [activeRest.bar, activeRest.bar + activeRest.bars - 1]
    : joinedBars(sheet, barIndex, barIndex);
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
  const gridName = (n: number) => GRIDS[span][n];
  const grids = cell.part === undefined ? divisions(length) : [...PART_DIVISIONS];

  // ---- Polyrhythms on the score
  const now = rhythm ? stepTimes(sheet, rhythm)[step] : beatsOf[here].start + stepTick;
  /** The beats it covers, or is about to. */
  const over = covering && rhythm ? (reach ?? rhythm) : undefined;
  // Repeats are written out while covering, as a rhythm can reach halfway into one.
  const shown = useMemo(
    () => (covering ? { ...sheet, signs: undefined } : sheet),
    [covering, sheet],
  );
  const isLinked = (i: number) => {
    const sign = signAt(sheet, i);
    return (!!sign && sign.kind !== 'written') || !!restAt(sheet, i);
  };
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
    to: Scope = {
      kind:
        scope.kind === 'bars'
          ? 'bars'
          : ('rhythm' in change ? change.rhythm : draft.rhythm) === undefined
            ? 'beats'
            : 'steps',
    },
  ) {
    setFollow(false);
    setNotice('');
    setDone(undefined);
    setScope(to);
    setReach(undefined);
    const switched = 'rhythm' in change && change.rhythm !== draft.rhythm;
    if (switched) setCovering(false);
    if (
      switched ||
      (change.bar !== undefined && change.bar !== barIndex) ||
      (change.part !== undefined && change.part !== part) ||
      (change.beat !== undefined && change.beat !== beatIndex) ||
      (change.step !== undefined && change.step !== step)
    )
      setEditing(undefined);
    setDraft({ ...draft, ...change });
  }
  /** Stay with a polyrhythm that has a step in the bar. */
  function chooseBar(i: number) {
    const start = restAt(sheet, i)?.bar ?? i;
    const to = rhythm
      ? stepTimes(sheet, rhythm).findIndex(
          (time, n) => n < rhythm.steps && beatAt(beatsOf, time).bar === start,
        )
      : -1;
    select(to < 0 ? beatPlace(start, 0) : stepPlace(sheet, draft.rhythm!, to), {
      kind: 'bars',
    });
    setCovering(false);
  }
  function togglePlay() {
    if (!player.active && canFollow) setFollow(true);
    player.toggle();
  }
  /** Go to a step on the pad. The score follows one of a polyrhythm to its bar. */
  const stepOnPad = (i: number) => (rhythm ? stepPlace(sheet, draft.rhythm!, i) : { step: i });
  /** Choose a rhythm by its number on the score, or the beats without one, keeping as near as it
   * can to the same moment. */
  function chooseLayer(layer?: number) {
    if (layer !== undefined) {
      const to = stepPlace(sheet, layer, nearestStep(sheet, rhythms[layer], now));
      select(to, { kind: 'steps' });
      return;
    }
    const { bar, beat, start, length } = beatAt(beatsOf, now);
    const cells = beatCells(sheet.bars[bar][beat], length);
    const part = cells.findLastIndex((c) => c.start <= now - start + 0.5);
    select(beatPlace(bar, beat, part), { kind: 'beats' });
  }
  function chooseNote({ bar, beat, players }: StaveNote) {
    const [layer, tick] = players.entries().next().value!;
    select(layer < 0 ? pointPlace(sheet, { bar, beat, tick }) : stepPlace(sheet, layer, tick), {
      kind: layer < 0 ? 'beats' : 'steps',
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
    if (lost) setNotice(`${lost} ${lost === 1 ? 'note' : 'notes'} past the end left out.`);
  }
  function coverBeats(from: number, to: number) {
    const next = spanBetween(beatsOf, from, to);
    edit((draftNext) => Object.assign(draftNext.sheet.polyrhythms![draft.rhythm!], next));
  }
  function removeRhythm(layer: number) {
    edit((next) => {
      next.sheet.polyrhythms = rhythms.filter((_, i) => i !== layer);
      const { bar, beat } = beatAt(beatsOf, now);
      Object.assign(next, beatPlace(bar, beat));
      focusSoon(atCursor);
    });
  }
  const layerActions = (layer: number): LayerAction[] => {
    const p = rhythms[layer];
    return [
      {
        label: 'Beats covered',
        value: capitalise(describeSpan(sheet, p)),
        onClick: () => {
          setCovering(true);
          focusSoon(() => controls.current?.querySelector<HTMLElement>('[role="slider"]'));
        },
      },
      {
        label: 'Clear notes',
        disabled: !p.hits.length,
        onClick: () =>
          edit((next) => {
            next.sheet.polyrhythms = rhythms.map((r) => (r === p ? { ...r, hits: [] } : r));
          }),
      },
      { label: 'Remove rhythm', destructive: true, onClick: () => removeRhythm(layer) },
    ];
  };
  /** Select from one place to another, both in the score's own count. The editor stays on the
   * first one touched. */
  function extend(change: Partial<Draft>, to: Scope) {
    select(change, to);
    setEditing(undefined);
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
  function extendSteps(from: number, to: number, layer: number | undefined) {
    extend(layer === undefined ? pointPlace(sheet, steps[from]) : stepPlace(sheet, layer, from), {
      kind: 'steps',
      to: to === from ? undefined : to,
    });
  }
  const cursorStep = () => stepIndexOf(steps, { bar: barIndex, beat: beatIndex, tick: stepTick });
  function selectWhole(next: Selection) {
    const whole = onPage(sheet, next);
    extend(startOf(sheet, whole), { kind: whole.kind, to: whole.to });
  }
  /** Put down any selection, and stay where the editor is. */
  function deselect() {
    select({}, { kind: rhythm ? 'steps' : scopeKind === 'bars' ? 'bars' : 'beats' });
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
      // Beats that fill a bar are that bar, which goes in again as a new one.
      const whole = wholeSelection(sheet, selection);
      apply(repeatSelection(sheet, whole.kind === 'bars' ? onPage(sheet, whole) : selection));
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
    } else if (action === 'fill') keep(fillSelection(sheet, selection, drum, brush));
    else if (action === 'clear') keep(clearSelection(sheet, selection));
    else removeBars(copied.from, copied.to);
  }
  /** A tap on a brush goes onto the note in Focus or the selected notes, or stays on for new hits. */
  function pickBrush({ id, name, brush: choice }: BrushChoice) {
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
    if (choice.stroke || choice.technique || id === 'marcato') setSpare(id);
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
    if (first) select(strokePlace(first), { kind: 'steps' });
  }
  function toStroke(i: number) {
    const to = strokes[i];
    if (to) select(strokePlace(to), { kind: 'steps' });
  }
  function writeHand(hand: Hand) {
    const at = strokes[strokeAt] ? strokeAt : nextStroke(1);
    if (at === undefined) return;
    const after = strokes[at + 1] ?? strokes[at];
    const next = setHands(sheet, [strokes[at]], () => hand);
    if (edit((d) => Object.assign(d, { sheet: next }, strokePlace(after))))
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
    if (edit((d) => Object.assign(d, { sheet: next }, after && strokePlace(after))))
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
    edit((next) => {
      next.sheet = result.sheet;
      // The pasted music can bring another grid. Stay on the step where it starts.
      Object.assign(next, pointPlace(result.sheet, result));
    });
    if (result.notice) setNotice(result.notice);
    else setDone({ action: 'paste', text: `Pasted ${describeClipboard(clipboard)}` });
  }
  /** `layer` holds the hits being written in: a beat's, or a polyrhythm's. */
  function edit(
    fn: (next: Draft, layer: Pick<DrumBeat, 'hits'>) => void,
    at: Pick<Draft, 'bar' | 'beat' | 'rhythm'> = { ...draft, bar: barIndex },
  ): boolean {
    // History shares untouched measures, even on a long score.
    const bars = sheet.bars.slice();
    bars[at.bar] = structuredClone(sheet.bars[at.bar]);
    const next = { ...draft, sheet: { ...sheet, bars } };
    if (at.rhythm !== undefined)
      next.sheet.polyrhythms = rhythms.map((p, i) => (i === at.rhythm ? structuredClone(p) : p));
    fn(next, at.rhythm === undefined ? bars[at.bar][at.beat] : next.sheet.polyrhythms![at.rhythm]);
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
    const kept = chosen && !hidden ? (next.sheet.polyrhythms?.indexOf(chosen) ?? -1) : -1;
    if (kept >= 0)
      Object.assign(next, stepPlace(next.sheet, kept, Math.min(next.step, chosen!.steps - 1)));
    else if (next.rhythm !== undefined) Object.assign(next, beatPlace(next.bar, 0));
    if (JSON.stringify(next.sheet) !== JSON.stringify(draft.sheet)) {
      setPast([...past.slice(-79), { ...draft, chosen: selection }]);
      setFuture([]);
    }
    select(next);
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
  /** Put a drum in at a place, or take it out again. */
  function hit(
    d: Drum,
    { bar, beat, part: at, step: on, rhythm: layer }: Omit<Draft, 'sheet'> = {
      ...draft,
      bar: barIndex,
      part,
    },
    played = brush,
  ) {
    if (isLinked(bar)) {
      setNotice('Write this bar out to put notes in it.');
      return;
    }
    setDrum(d);
    const place = { bar, beat, part: at, step: on, rhythm: layer };
    const [target, length] =
      layer === undefined
        ? [sheet.bars[bar][beat], beatLengths(barMeter(sheet, bar))[beat]]
        : [{ division: rhythms[layer].steps, hits: [] }, rhythms[layer].steps];
    const { start, length: span, division } = beatCells(target, length)[at];
    const tick = start + gridTick(on, span, division);
    let written: DrumHit | undefined;
    const kept = edit((next, hits) => {
      Object.assign(next, place);
      paintHit(hits, { tick, drum: d }, played);
      written = hits.hits.find((h) => h.tick === tick && h.drum === d);
    }, place);
    if (!kept) return;
    if (written) audition([written]);
    setScope({ kind: layer === undefined ? 'beats' : 'steps' });
  }
  const columnPlace = ({ bar, beat, part, step, rhythm }: Column) =>
    rhythm === undefined ? beatPlace(bar, beat, part, step) : stepPlace(sheet, rhythm, step);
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
      });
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
    });
  }
  function fill() {
    const all: Selection = rhythm
      ? { kind: 'steps', from: 0, to: rhythm.steps - 1, rhythm: draft.rhythm }
      : { kind: 'bars', from: barIndex, to: barIndex };
    edit((next) => {
      next.sheet = fillSelection(sheet, all, drum, brush);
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
  function pickMetre(meter: DrumMeter, bar: number) {
    const plain = plainChange(sheet, bar, meter);
    if (plain) takeMetre(plain);
    else if (
      signatureOf(meter) === signatureOf(barMeter(sheet, bar)) &&
      !changeMetre(sheet, bar, meter, 'bar', 'fit')
    )
      setNotice('A rhythm in this bar runs across those groups.');
    else setMetre({ meter, bar });
  }
  /** A blank bar after this one, or after the selected ones. */
  function addBar() {
    const plan = addBlank(sheet, barRange ?? joined);
    changeBars(plan, plan.selection.from);
  }
  function addRestBar() {
    if (activeRest) {
      focusSoon(() => controls.current?.querySelector<HTMLElement>('[aria-label="Bars of rest"]'));
      return;
    }
    const outcome = addOrConvertRest(sheet, barIndex);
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
  function resizeRest(bar: number, count: number) {
    const outcome = resizeMultiBarRest(sheet, bar, count);
    if ('error' in outcome) {
      setNotice(outcome.error);
      return;
    }
    edit((next) => Object.assign(next, { sheet: outcome.sheet }, beatPlace(bar, 0)));
    setScope({ kind: 'bars' });
    if (outcome.notice) setNotice(outcome.notice);
  }
  function writeOutRest(bar: number) {
    const outcome = writeOutMultiBarRest(sheet, bar);
    if ('error' in outcome) {
      setNotice(outcome.error);
      return;
    }
    edit((next) => Object.assign(next, { sheet: outcome.sheet }, beatPlace(bar, 0)));
    setScope({ kind: 'bars' });
  }
  /** Add a bar at the end, blank or the last one again. */
  function growEnd(again: boolean) {
    const last = sheet.bars.length - 1;
    if (!again) {
      const plan = addBlank(sheet, [last, last]);
      return changeBars(plan, plan.selection.from);
    }
    edit((next) => {
      const { sheet: grown, bar } = insertBars(next.sheet, last, true);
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
    edit((d) =>
      Object.assign(
        d,
        { sheet: next.sheet },
        rhythm ? { step: next.selection.from } : beatPlace(to.bar, to.beat),
      ),
    );
    if (next.notice) setNotice(next.notice);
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
  }
  function grace(hit: DrumHit, d: Drum) {
    updateHit(hit, { graceFrom: d === hit.drum ? undefined : d });
  }
  /** Open a note in Focus, or close it again. */
  function focusHit(hit?: DrumHit) {
    setNotice('');
    if (hit) select(stepOnPad(gridStep(hit.tick - cell.start, cell.length, cell.division)));
    setEditing(hit?.drum);
    if (!hit) focusSoon(atCursor);
  }
  /** Where a tool was opened from: its own button, where the row has room for one, or the menu. */
  const openedFrom = (name: string) => () =>
    controls.current?.querySelector<HTMLElement>(`button[aria-label="${name}"]`) ??
    controls.current?.querySelector<HTMLElement>('button[aria-label="More tools"]');
  const atCursor = () =>
    controls.current?.querySelector<HTMLElement>('[aria-label="Count"] [aria-pressed="true"]');
  /** Tap a drum's name: into the step under the needle, or to lock another one. */
  function pickDrum(d: Drum) {
    if (!locked) return hit(d);
    setNotice('');
    if (locked === d) setLocked(undefined);
    else lockDrum(d);
  }
  function lockDrum(d: Drum) {
    if (locked === d) return setLocked(undefined);
    setLocked(d);
    setDrum(d);
    audition([{ tick: 0, drum: d }]);
    setDone({ action: 'lock', text: `${KIT[d].name} locked. Tap the counts` });
  }
  /** Take the stave to a bar. */
  const reveal = (bar: number, smooth = true) =>
    tape.current?.reveal(
      barUnits.findIndex((u) => bar >= u.start && bar <= u.end),
      smooth,
    );
  function tapBar(bar: number) {
    const [from, to] = barsTogether(sheet, bar, bar);
    if (barRange && barRange[0] === from && barRange[1] === to) deselect();
    else extendBars(from, to);
    reveal(from);
  }
  const showWindow = useCallback((from: number, to: number) => {
    const line = ruler.current;
    const count = line ? line.parentElement!.querySelectorAll('button').length : 1;
    line?.style.setProperty('--from', `${from / count}`);
    line?.style.setProperty('--to', `${to / count}`);
  }, []);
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
      else extendSteps(from, to, draft.rhythm);
      return;
    }
    if (kind === 'steps' && rhythm) {
      if (step + by >= 0 && step + by < rhythm.steps)
        select(stepOnPad(step + by), { kind: 'steps' });
      return;
    }
    if (kind !== 'bars' && !barLocked) {
      const to = kind === 'beats' ? beatsOf[here + by] : steps[cursorStep() + by];
      if (!to) return;
      if (isLinked(to.bar)) return chooseBar(to.bar);
      select(pointPlace(sheet, { tick: 0, ...to }), { kind });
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
      // The keyboard's own place goes along the counts too.
      if (document.activeElement?.closest('[aria-label="Count"]')) focusSoon(atCursor);
      if (sticking && !event.shiftKey && !event.ctrlKey && !event.altKey) {
        const to = nextStroke(arrow);
        if (to !== undefined) toStroke(to);
      } else travel(event.ctrlKey || event.altKey ? 'beats' : 'steps', arrow, event.shiftKey);
      return true;
    }
    if (event.ctrlKey || event.metaKey) return false;
    const bars = { '[': -1, ']': 1, PageUp: -1, PageDown: 1 }[event.key] as -1 | 1 | undefined;
    if (bars) travel('bars', bars);
    else if (event.repeat) return /^(\S|Backspace|Delete)$/.test(key);
    else if (key === '?') setPanel('keys');
    else if (letter === 'n') addBar();
    else if (barLocked) return false;
    else if (sticking && (letter === 'l' || letter === 'r')) writeHand(letter === 'l' ? 'L' : 'R');
    else if (letter in KEY_DRUMS) {
      const mark = event.shiftKey ? 'accent' : event.altKey ? 'ghost' : undefined;
      if (selection) deselect();
      hit(KEY_DRUMS[letter], undefined, mark ? { ...brush, mark } : brush);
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
        target.closest('[aria-label="Bars"]'))
    )
      return;
    if (!(repeating ? repeatKey(event) : type(event))) return;
    event.preventDefault();
    event.stopPropagation();
  });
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
          (covering || selection || focused || sticking))
      )
    )
      return;
    if (event.key === 'Escape') {
      // Back to the bar, not out of the sheet.
      event.preventDefault();
      event.stopPropagation();
      if (selection) return deselect();
      if (focused) return focusHit();
      if (!covering) return setSticking(false);
      setCovering(false);
      setReach(undefined);
      focusSoon(() =>
        controls.current?.querySelector<HTMLElement>('[data-rhythm][aria-pressed="true"]'),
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
  const statusText =
    notice || done?.text || (sticking && !strokes.length ? 'Write some notes first' : '');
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
    } else rangeOff.add('rest').add('remove');
  }

  // ---- The tools, in the row and in its menu
  const wide = width >= 640 && !landscape && !stacked;
  /** Whether the bar at the bottom has room for everything. */
  const roomy = width >= 640;
  const shape = landscape ? 'tall' : stacked ? 'stack' : 'row';
  const held = selection ? brushOf(sheet, selection) : (focused ?? brush);
  const brushTool = (id: BrushChoice['id']): Tool => {
    const choice = BRUSHES.find((b) => b.id === id)!;
    return {
      label: choice.name,
      name: choice.name,
      glyph: <BrushGlyph {...choice} />,
      on: brushChoices(held).includes(choice),
      disabled: !!focused && !suitsDrum(focused.drum, choice.brush),
      onClick: () => pickBrush(choice),
      onHold:
        selection || focused
          ? undefined
          : () => {
              setNotice('');
              setBrush({});
            },
    };
  };
  const gridTools = (rhythm ? [] : grids).map((n): Tool => ({
    label: gridName(n),
    name: gridName(n).replace(/^\S+ (?=\w+lets)/, ''),
    glyph: <RhythmGlyph division={n} span={span} />,
    on: cell.division === n,
    disabled: barLocked && !selection,
    onClick: () => grid(n),
  }));
  const splitTool: Tool = {
    label: beat.split
      ? 'Join this beat back together'
      : `Split beat into ${length === 72 ? 'three' : 'two'} quavers`,
    name: beat.split ? 'Join beat' : 'Split beat',
    glyph: <SplitGlyph split={!!beat.split} />,
    on: !!beat.split,
    disabled: !!rhythm || barLocked,
    onClick: toggleSplit,
  };
  const scopeHits = rhythm ? active : cellHits(beat, cell);
  const unitName = rhythm ? 'step' : beat.split ? 'quaver' : 'beat';
  const change = (action: RangeAction, label: string, name: string, glyph: ReactNode): Tool => ({
    label,
    name,
    glyph,
    disabled: !selection || rangeOff.has(action),
    onClick: () => changeRange(action),
  });
  const copyTool: Tool = {
    label: `Copy ${copyName}`,
    name: 'Copy',
    glyph: done?.action === 'copy' ? <Check size={16} /> : <Copy size={16} />,
    disabled: !canCopy,
    onClick: copy,
  };
  const pasteTool: Tool = {
    label: clipboard ? `Paste ${describeClipboard(clipboard)}` : 'Paste',
    name: 'Paste',
    glyph: <ClipboardPaste size={16} />,
    disabled: !canPaste,
    onClick: paste,
  };
  const dot = <span className={styles.dot} aria-hidden="true" />;
  const fillTool: Tool = {
    label: `Fill ${selection ? scopeName : rhythm ? 'steps' : 'bar'} · ${KIT[drum].name}`,
    name: 'Fill',
    glyph: dot,
    family: drumFamily(drum),
    disabled: selection ? rangeOff.has('fill') : barLocked,
    onClick: () => (selection ? changeRange('fill') : fill()),
  };
  const clearTool: Tool = {
    label: `Clear ${selection ? scopeName : unitName}`,
    name: 'Clear',
    glyph: <Eraser size={16} />,
    disabled: selection ? rangeOff.has('clear') : barLocked || !scopeHits.length,
    onClick: () =>
      selection
        ? changeRange('clear')
        : edit((_, layer) => {
            layer.hits = layer.hits.filter((h) => !scopeHits.some((s) => s.tick === h.tick));
          }),
  };
  const repeatTool: Tool = {
    label: `Repeat ${selection ? scopeName : rhythm ? 'step' : 'beat'}`,
    name: 'Repeat',
    glyph: <Repeat2 size={17} />,
    disabled: selection ? false : barLocked || !canRepeat,
    onClick: () => (selection ? changeRange('repeat') : repeat()),
  };
  const deleteTool: Tool = {
    label: `Delete ${selection ? scopeName : joinedName}`,
    name: 'Delete',
    glyph: <Trash2 size={15} />,
    destructive: true,
    disabled: selection ? rangeOff.has('remove') : !barsLeft,
    onClick: () => (selection ? changeRange('remove') : removeBars(...joined)),
  };
  const oneBeat = selection?.kind === 'beats' && range[0] === range[1];
  const splitVerb: Tool = { ...splitTool, name: beat.split ? 'Join' : 'Split' };
  const verbs = [
    copyTool,
    pasteTool,
    repeatTool,
    fillTool,
    clearTool,
    selection?.kind === 'bars' || (!selection && (wide || stacked))
      ? deleteTool
      : { ...splitVerb, disabled: splitTool.disabled || !oneBeat },
    ...(tallStack && !selection ? [splitVerb] : []),
  ];
  const stickingTool: Tool = {
    label: 'Sticking',
    name: 'Sticking',
    glyph: <span className={styles.letters}>RL</span>,
    onClick: toggleSticking,
  };
  const phraseTool: Tool = {
    label: 'Phrase',
    name: 'Phrase',
    glyph: <Hairpin opens />,
    disabled: !!rhythm || barLocked,
    onClick: () => setPanel('phrase'),
  };
  const repeatsTool: Tool = {
    label: 'Repeats',
    name: 'Repeats',
    glyph: <RefreshCw size={16} />,
    onClick: () => setRepeating(true),
  };
  const restTool: Tool = {
    label: 'Multi-bar rest',
    name: 'Bar rest',
    glyph: <RestBarIcon width={19} height={15} />,
    on: !!activeRest,
    disabled: !!selection && rangeOff.has('rest'),
    onClick: () => (selection ? changeRange('rest') : addRestBar()),
  };
  const rhythmTool: Tool = {
    label: `Add a rhythm over ${describeSpan(sheet, target)}`,
    name: 'Polyrhythm',
    glyph: <Ratio text="3:2" height={13} />,
    disabled: barLocked,
    onClick: addRhythm,
  };
  const inline = wide && width >= 760 ? gridTools : gridTools.slice(0, 5);
  const restOfGrids = gridTools.slice(inline.length);
  const strokesInline: BrushChoice['id'][] = stacked
    ? ['accent', 'ghost', 'marcato', 'flam', 'drag', 'buzz', 'cross-stick', 'rimshot']
    : width >= 1080
      ? ['accent', 'ghost', 'marcato', 'flam', 'drag', 'buzz']
      : ['accent', 'ghost', spare];
  const words = [stickingTool, phraseTool, repeatsTool, { ...restTool, name: 'Rest' }];
  const rhythmGroup: ToolGroup = rhythm
    ? {
        label: 'Equal steps',
        children: (
          <>
            <button
              type="button"
              aria-label="Write in the beats"
              title="Write in the beats"
              className={styles.beatsButton}
              onClick={() => chooseLayer()}
            >
              Beats
            </button>
            <StepCounts value={rhythm.steps} perPage={wide ? 7 : 4} onPick={setSteps} />
          </>
        ),
      }
    : {
        label: cell.part === undefined ? 'Subdivision' : `Subdivision of ${partName(cell.part)}`,
        tools: stacked ? gridTools : inline,
      };
  const strokeGroup: ToolGroup = {
    label: selection ? 'Mark the selected notes' : 'Brush for new hits',
    tools: strokesInline.map(brushTool),
  };
  const verbGroup: ToolGroup = {
    label: `Change ${selection ? scopeName : unitName}`,
    shows: 'names',
    tools: verbs,
  };
  const noteTool: Tool = {
    label: 'Edit note',
    name: 'Edit note',
    glyph: <PencilLine size={15} />,
    disabled: barLocked || !neighbours.length || !!selection,
    onClick: () => focusHit(active.find((h) => h.drum === drum) ?? active[0] ?? neighbours[0]),
  };
  const others: ToolGroup = {
    label: 'More for the notes',
    tools: [
      ...(['half-open', 'bark', 'choke', 'splash', 'left', 'right'] as const).map(brushTool),
      noteTool,
      rhythmTool,
    ],
  };
  const toolGroups: ToolGroup[] = focused
    ? [
        { label: 'Marks', tools: (['accent', 'ghost', 'marcato'] as const).map(brushTool) },
        { label: 'Hands', tools: (['left', 'right'] as const).map(brushTool) },
      ]
    : stacked || width >= 1080
      ? [
          rhythmGroup,
          strokeGroup,
          ...(tallStack ? [others] : []),
          { label: 'Score', shows: 'words', tools: words },
          verbGroup,
        ]
      : wide
        ? [rhythmGroup, strokeGroup, verbGroup]
        : selection
          ? [verbGroup]
          : [rhythmGroup, strokeGroup];
  // Where the row already has most of the score's own tools, this one would be left by itself.
  const besideGrids = !rhythm && (wide || stacked);
  const menu = [
    ...(rhythm
      ? []
      : [
          {
            label: 'Rhythm',
            tools: [
              ...(selection || restOfGrids.length < 3 ? gridTools : restOfGrids),
              ...(selection ? [] : [splitTool]),
              ...(besideGrids ? [rhythmTool] : []),
            ],
          },
        ]),
    {
      label: 'Strokes',
      tools: (
        ['accent', 'ghost', 'marcato', 'flam', 'drag', 'buzz', 'cross-stick', 'rimshot'] as const
      ).map(brushTool),
    },
    {
      label: 'Cymbals',
      tools: (['half-open', 'bark', 'choke', 'splash'] as const).map(brushTool),
    },
    {
      label: 'Hands',
      tools: [...(['left', 'right'] as const).map(brushTool), stickingTool, noteTool],
    },
    selection
      ? {
          label: capitalise(scopeName),
          tools: [
            change('earlier', 'Move earlier', 'Earlier', <ChevronLeft size={18} />),
            change('later', 'Move later', 'Later', <ChevronRight size={18} />),
            change('crescendo', `Crescendo over ${scopeName}`, 'Crescendo', <Hairpin opens />),
            change(
              'diminuendo',
              `Diminuendo over ${scopeName}`,
              'Diminuendo',
              <Hairpin opens={false} />,
            ),
            change('swell', `Cymbal swell over ${scopeName}`, 'Swell', <AudioWaveform size={16} />),
            ...(besideGrids ? [] : [rhythmTool]),
            repeatsTool,
            restTool,
          ],
        }
      : {
          label: 'Score',
          tools: [
            ...(besideGrids ? [] : [rhythmTool]),
            phraseTool,
            repeatsTool,
            restTool,
            { ...fillTool, name: rhythm ? 'Fill steps' : 'Fill bar' },
            { ...clearTool, name: `Clear ${unitName}` },
            { ...repeatTool, name: `Repeat ${unitName}` },
            { ...deleteTool, name: joined[0] === joined[1] ? 'Delete bar' : 'Delete bars' },
          ],
        },
  ];

  const metreControl = (bar: number) => {
    const meter = barMeter(sheet, bar);
    const signature = signatureOf(meter);
    return (
      <ActionMenu
        label={`Time signature for this bar, ${signature}`}
        triggerClassName={styles.metre}
        panelClassName={`${tiles.tiles} ${styles.metres}`}
        placement="bottom-start"
        minWidth={264}
        trigger={<></>}
        groups={[
          {
            label: `Time signature · bar ${bar + 1}${
              sourceMeter && sourceMeter !== meter ? ` · chart in ${sourceMeter}` : ''
            }`,
            items: METRES.map((m) => ({
              label: m,
              checked: m === signature,
              onClick: () => pickMetre(m, bar),
            })),
          },
          ...(groupings(signature).length > 1
            ? [
                {
                  label: 'Grouping',
                  items: groupings(signature).map((g) => ({
                    label: g || 'Even',
                    checked: g === groupingOf(meter),
                    onClick: () => pickMetre(grouped(signature, g), bar),
                  })),
                },
              ]
            : []),
        ]}
      />
    );
  };
  const currentHit = focused ? neighbours.indexOf(focused) : -1;
  const tools =
    sticking && !focused ? (
      <StickingTools
        hand={strokes[strokeAt]?.hits[0].hand}
        scope={selection ? scopeName : rhythm ? 'the rhythm' : `bar ${barIndex + 1}`}
        first={nextStroke(-1) === undefined}
        last={nextStroke(1) === undefined}
        empty={!stuck.length}
        onPattern={({ hands }) => writeSticking(stick(sheet, stuck, hands), true)}
        onHand={writeHand}
        onStep={(by) => toStroke(nextStroke(by)!)}
        onSwap={() => writeSticking(swapHands(sheet, stuck))}
        onClear={() => writeSticking(setHands(sheet, stuck, () => undefined))}
        onDone={() => {
          toggleSticking();
          focusSoon(openedFrom('Sticking'));
        }}
      />
    ) : over ? (
      <div className={styles.covering}>
        <p>Drag the ends over the beats it covers</p>
        <button type="button" onClick={() => setCovering(false)}>
          Done
        </button>
      </div>
    ) : (
      <ScoreTools
        label="Tools"
        shape={shape}
        groups={toolGroups}
        menu={focused ? undefined : menu}
        concise={wide || stacked}
        // Beside a video only where that leaves the video clear.
        across={shape === 'tall' && (!video || width >= 718)}
      >
        {selection && (
          <button
            type="button"
            aria-label="Done with selection"
            title="Done with selection (Esc)"
            onClick={deselect}
          >
            <X size={17} />
          </button>
        )}
      </ScoreTools>
    );
  const nameField = (
    <input
      type="text"
      className={styles.name}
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
  );
  /** The recording's own controls, which the page that holds it draws. */
  const recording = referencePlayer && (
    <div
      className={styles.recording}
      ref={mount}
      data-score-recording
      data-over-score={(peaks && !!track?.passes.length) || undefined}
    />
  );
  const docked = landscape && !video;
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
            {!(player.active && !roomy) && (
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
            )}
            {clipboard && !selection && !wide && !stacked && !player.active && (
              <button
                type="button"
                className={`${styles.tool} ${styles.paste}`}
                aria-label={`Paste ${describeClipboard(clipboard)}`}
                title={`Paste ${describeClipboard(clipboard)}`}
                disabled={!canPaste}
                onClick={paste}
              >
                <ClipboardPaste size={16} />
                <small aria-hidden="true">Paste</small>
              </button>
            )}
            {roomy && !landscape && (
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
            {docked && recording}
            <span className={styles.space} />
            {!(player.active && !roomy) && (
              <PlayFullScreen
                sheet={prepared}
                tempo={tempo}
                chartId={chartId}
                player={player}
                bar={selection?.kind === 'bars' ? range[0] : barIndex}
                className={styles.tool}
                disabled={!hasNotes}
              />
            )}
            <EditorPlayButton
              player={player}
              className={styles.tool}
              disabled={!hasNotes}
              onToggle={togglePlay}
            />
            <PillHeroButton
              className={insert ? styles.insert : undefined}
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
          data-shape={shape}
          data-wide={wide || undefined}
          // Hold still under a finger, so a hit goes where it was aimed.
          onPointerDownCapture={() => setFollow(false)}
        >
          {!docked && recording}
          <div className={styles.top}>
            {nameField}
            <BarRuler
              windowRef={ruler}
              units={barUnits}
              bar={barIndex}
              selected={barRange}
              playing={player.active ? player.bar : undefined}
              onSelect={tapBar}
              onGo={chooseBar}
              onExtend={extendBars}
              onScrub={(unit) => tape.current?.reveal(unit, false)}
            >
              <button
                type="button"
                aria-label="Spacing as written"
                title={spread ? 'See the score’s own spacing' : 'Give each step room to tap'}
                aria-pressed={!spread}
                onClick={() => setSpread(!spread)}
              >
                {spread ? <FoldHorizontal size={16} /> : <UnfoldHorizontal size={16} />}
              </button>
              <button type="button" aria-label="Add bar" title="Add bar" onClick={addBar}>
                <Plus size={17} />
              </button>
            </BarRuler>
          </div>
          <span className="sr-only" aria-live="polite">
            Bar {barIndex + 1} of {sheet.bars.length},{' '}
            {rhythm
              ? `${polyrhythmName(sheet, rhythm).replace(':', ' over ')}, step ${step + 1}`
              : `beat ${beatIndex + 1}`}
            {cell.part !== undefined && `, ${partName(cell.part)} selected`},{' '}
            {describeBeat(beat, length)}
            {selection && `. ${capitalise(scopeName)} selected`}
          </span>
          <div className={styles.main}>
            <ScoreTape
              ref={tape}
              sheet={shown}
              cursor={{ bar: barIndex, beat: beatIndex, part, step, rhythm: draft.rhythm }}
              selection={selection}
              spread={spread}
              everything={everything}
              onEverything={setEverything}
              active={barLocked ? NONE : activeDrums}
              locked={locked}
              brush={brush}
              metre={metreControl}
              next={
                <>
                  <button type="button" onClick={() => growEnd(false)}>
                    <Plus size={15} />
                    New bar
                  </button>
                  <button type="button" onClick={() => growEnd(true)}>
                    <CopyPlus size={15} />
                    Repeat {sheet.bars.length}
                  </button>
                </>
              }
              status={
                <div
                  role="status"
                  className={styles.status}
                  data-tone={notice ? 'alert' : undefined}
                >
                  {statusText && <span>{statusText}</span>}
                </div>
              }
              head={
                player.active
                  ? { position: player.position, moving: player.running, follow }
                  : track && hearing
                    ? {
                        position: () =>
                          track.at(referencePlayer!.clock.songTime(performance.now()))?.position ??
                          null,
                        moving: true,
                        follow,
                      }
                    : undefined
              }
              wave={
                peaks && track?.passes.length
                  ? ({ tape, px, height, from, to }) => (
                      <ScoreWave
                        player={referencePlayer!}
                        peaks={peaks}
                        passes={track.passes}
                        sheet={shown}
                        tape={tape}
                        px={px}
                        offset={heard!.offset}
                        from={from}
                        to={to}
                        height={height}
                      />
                    )
                  : undefined
              }
              over={
                focused && (
                  <NoteFocus
                    hit={focused}
                    hits={active}
                    first={!currentHit}
                    last={currentHit === neighbours.length - 1}
                    onChoose={focusHit}
                    onStep={(by) => focusHit(neighbours[currentHit + by])}
                    onGrace={grace}
                    onPick={pickBrush}
                    onDone={() => focusHit()}
                  >
                    {hasGrace(focused) && 'Drag the grace, or pick its drum'}
                  </NoteFocus>
                )
              }
              counts={
                over &&
                (({ tape: { beats }, px }) => {
                  const own = spanEnds(beatsOf, over);
                  // Bars without beats of their own cut off the ones beyond them.
                  const whole = (a: number, b: number) =>
                    beats.filter((x) => x.flat >= a && x.flat <= b).length === b - a + 1;
                  const near = beats.filter((x) =>
                    whole(Math.min(x.flat, own[0]), Math.max(x.flat, own[1])),
                  );
                  const first = near[0]?.flat ?? 0;
                  return (
                    near.length > 0 && (
                      <CoveredBeats
                        beats={near.map((x) => ({ ...x, left: px(x.left), right: px(x.right) }))}
                        ends={[own[0] - first, own[1] - first]}
                        fits={(a, b) =>
                          spanFits(sheet, spanBetween(beatsOf, a + first, b + first), rhythm)
                        }
                        onChange={(ends) =>
                          setReach(ends && spanBetween(beatsOf, ends[0] + first, ends[1] + first))
                        }
                        onCommit={(a, b) => coverBeats(a + first, b + first)}
                      />
                    )
                  );
                })
              }
              rhythms={
                rhythms.length > 0 && !over
                  ? (places) => (
                      <RhythmLabels
                        rhythms={places.map((p) => ({
                          ...p,
                          text: polyrhythmName(sheet, rhythms[p.rhythm]),
                          span: describeSpan(sheet, rhythms[p.rhythm]),
                        }))}
                        active={draft.rhythm}
                        menuFor={layerActions}
                        onPick={chooseLayer}
                      />
                    )
                  : undefined
              }
              card={({ bar, end }) => {
                const rest = restAt(sheet, bar);
                const sign = signAt(sheet, bar);
                if (rest)
                  return (
                    <RestPanel
                      bar={bar}
                      bars={end - bar + 1}
                      meter={barMeter(sheet, bar)}
                      onResize={(count) => resizeRest(bar, count)}
                      onWriteOut={() => writeOutRest(bar)}
                    />
                  );
                return (
                  sign && (
                    <div className={styles.linked}>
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
                            Object.assign(next, beatPlace(bar, 0));
                          })
                        }
                      >
                        Write out
                      </button>
                    </div>
                  )
                );
              }}
              onStep={(column, { shiftKey }) => {
                if (shiftKey && column.rhythm === draft.rhythm)
                  extendSteps(rhythm ? step : cursorStep(), column.flat, draft.rhythm);
                else if (locked) hit(locked, columnPlace(column));
                else select(columnPlace(column), { kind: 'steps' });
              }}
              onSteps={(from, to) =>
                from.rhythm === to.rhythm && extendSteps(from.flat, to.flat, from.rhythm)
              }
              onBeat={(flat, { shiftKey }) => {
                if (shiftKey) return extendBeats(here, flat);
                if (oneBeat && range[0] === flat) return deselect();
                const { bar, beat } = beatsOf[flat];
                extend(beatPlace(bar, beat), { kind: 'beats', to: flat });
              }}
              onBar={tapBar}
              onNote={chooseNote}
              onHit={(column, d) => hit(d, columnPlace(column))}
              onHold={(column, note) => {
                select(columnPlace(column));
                setEditing(note.drum);
              }}
              onDrum={pickDrum}
              onLock={lockDrum}
              onWindow={showWindow}
            />
          </div>
          <div className={styles.toolbox}>{tools}</div>
        </div>
      </PillSheet>
      {metre && (
        <MetreSheet
          sheet={sheet}
          bar={metre.bar}
          meter={metre.meter}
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
            focusSoon(openedFrom('Repeats'));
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
            <>
              <PillHeroButton
                kind="danger"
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
            </>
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
            <>
              <button
                type="button"
                className="pill-sheet-close-label"
                onClick={() => warning.current?.close()}
              >
                Keep editing
              </button>
              <PillHeroButton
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
            </>
          }
        >
          {null}
        </PillSheet>
      )}
    </>
  );
}
