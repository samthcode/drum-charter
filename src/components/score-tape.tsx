'use client';

import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { FoldVertical, LockKeyhole, UnfoldVertical } from 'lucide-react';
import {
  barMeter,
  KIT,
  PART_NAMES,
  scoreBeats,
  type Drum,
  type DrumHit,
  type DrumMeter,
  type DrumSheet,
} from '@/lib/drums';
import type { Brush } from '@/lib/drum-brush';
import { signatureOf } from '@/lib/drum-metres';
import { layoutBeatPadTick, PAD_SPACES } from '@/lib/beat-pad-layout';
import { prefersReducedMotion } from '@/lib/motion';
import type { Position } from '@/lib/playback/player';
import type { Selection } from '@/lib/score-selection';
import {
  buildTape,
  columnAt,
  columnsFor,
  drumAt,
  MAIN_DRUMS,
  SHORT_NAMES,
  stavePlaces,
  type Column,
  type StavePlace,
  type Tape,
  type TapeBar,
} from '@/lib/score-tape';
import {
  DrumSystem,
  headWidth,
  StaveHead,
  staveNotes,
  systemPieces,
  tickX,
  type StaveNote,
} from './drum-stave';
import { NoteHead, PadNote } from './pad-note';
import { drumFamily } from './score-glyphs';
import { beatStarts, drawnAt, drawnBeats } from './score-stage';
import { claimTouches } from './use-claim-touch';
import { useCrossStick } from './use-cross-stick';
import { useHoldPress } from './use-hold-press';
import { useRangeDrag } from './use-range-drag';
import styles from './score-tape.module.css';

const LINES = [0, 1, 2, 3, 4];
/** How long a finger rests on a note to open it. */
const HOLD_MS = 450;
/** A tap this quick needs no label for what it hits. */
const LABEL_MS = 130;
/** How far a finger strays before it picks between the drums that share a place. */
const SLIDE = 6;
/** A finger this far off the pad has let go of it. */
const AWAY = 28;
/** How near a note on the stave counts as tapping it, in CSS pixels. */
const NOTE_REACH = 24;
/** The height of a polyrhythm's label, in CSS pixels. */
const LABEL = 22;
const LABEL_WIDTH = 48;

type TapeCursor = {
  bar: number;
  beat: number;
  part: number;
  step: number;
  rhythm: number | undefined;
};
export type TapeHandle = {
  /** Slide to a bar, by its place among the bars and rests on show. */
  reveal: (unit: number, smooth?: boolean) => void;
};
/** What sounds now, in ticks from the start of the score. */
type Place = Pick<Position, 'from' | 'to' | 'share'>;

/** How large everything is, for the room there is. */
function shapeOf({ width, height }: { width: number; height: number }) {
  const short = height < 330;
  const wide = width >= 640 && !short;
  // In tenths, so that the lines of the stave all fall on whole pixels.
  const tenths = (low: number, k: number, high: number) =>
    Math.round(Math.max(low, Math.min(high, k)) * 10) / 10;
  const k = wide
    ? tenths(1.2, height / 365, 1.9)
    : short
      ? 0.7
      : height < 400
        ? 0.8
        : tenths(0.9, height / 590, 1.2);
  return {
    k,
    // With room for beams over a cymbal and stems under the kick, where there is the height.
    stave: Math.round(k * (height < 400 ? 116 : height < 480 ? 126 : 145)),
    counts: wide ? 32 : short ? 23 : 29,
    /** The least room for a step, and for a bar with a card in it. */
    step: wide ? 32 : 29,
    card: wide ? 320 : Math.max(236, Math.min(290, width - 80)),
    names: wide ? 84 : 54,
    wide,
  };
}
/** Where the label of each polyrhythm goes: in its bracket, or over everything drawn there while it
 * has no notes to bracket. */
const rhythmLabels = (tape: Tape) =>
  tape.rhythms.flatMap((steps, rhythm) => {
    if (!steps.length) return [];
    for (const { source, brackets } of tape.layout.regions) {
      const voice = source.voices.findIndex((v) => v.rhythm === rhythm);
      const bracket = voice < 0 ? undefined : brackets.find((b) => b.voices[0] === voice);
      if (bracket) return [{ rhythm, x: bracket.middle, y: bracket.y, bracket: true }];
    }
    const y = -tape.layout.above - 8;
    return [{ rhythm, x: (steps[0].left + steps.at(-1)!.right) / 2, y, bracket: false }];
  });

/** Lay the score out at that size, or a little smaller where its marks stand very high. */
function layTape(sheet: DrumSheet, spread: boolean, shape: ReturnType<typeof shapeOf>) {
  const at = (k: number) =>
    buildTape(sheet, spread && { step: shape.step / k, card: shape.card / k });
  let { k } = shape;
  let tape = at(k);
  const needs = (tape: Tape) => {
    const { above, height } = tape.layout;
    const label = rhythmLabels(tape).some((l) => !l.bracket) ? 8 + LABEL / 2 / k : 0;
    return [Math.max(52, above + label), 40, Math.max(24, height - above - 40)];
  };
  const total = needs(tape).reduce((a, b) => a + b);
  if (total * k > shape.stave + 1) {
    k = Math.max(0.5, Math.floor((shape.stave / total) * 10) / 10);
    tape = at(k);
  }
  const [above, , below] = needs(tape);
  const spare = shape.stave - (above + 40 + below) * k;
  return { tape, k, top: Math.round(above * k + Math.max(0, spare) / 2) };
}

/** Five lines, all the way across. They look the same wherever the music has slid to, so the fixed
 * column and the music share the ones behind them both. */
function Staff({ y, thick, quiet }: { y: (line: number) => number; thick: number; quiet?: true }) {
  return LINES.map((line) => (
    <i key={line} data-staff-line data-quiet={quiet} style={{ top: y(line), height: thick }} />
  ));
}

const BARE = { ranges: [], showMeter: false, width: 0 };
/** One bar as engraved. It only draws again when the music changes. */
const Piece = memo(function Piece({
  sheet,
  layout,
  piece,
  left,
  width,
  top,
  rhythm,
}: {
  sheet: DrumSheet;
  layout: Tape['layout'];
  piece: number;
  left: number;
  width: number;
  top: number;
  rhythm?: number;
}) {
  useCrossStick();
  return (
    <div className={styles.piece} style={{ left, width, top }}>
      <DrumSystem
        bare
        sheet={sheet}
        bars={sheet.bars}
        meter={barMeter(sheet, 0)}
        stave={BARE}
        layout={layout}
        piece={piece}
        rhythm={rhythm}
      />
    </div>
  );
});

type Geometry = { tape: Tape; px: (x: number) => number; k: number };
type Pad = {
  places: StavePlace[];
  /** The height of a staff space. */
  space: number;
  /** The widest a note is drawn, so that they match whatever the grid. */
  head: number;
  height: number;
  /** Where a height in staff spaces comes on the pad. */
  y: (space: number) => number;
};
const at = (tape: Tape, { bar, beat, part, step, rhythm }: TapeCursor) =>
  rhythm === undefined
    ? tape.columns.find(
        (c) => c.bar === bar && c.beat === beat && c.part === part && c.step === step,
      )
    : tape.rhythms[rhythm]?.[step];

function byTick(hits: readonly DrumHit[]) {
  const stacks = new Map<number, DrumHit[]>();
  for (const hit of hits) stacks.set(hit.tick, [...(stacks.get(hit.tick) ?? []), hit]);
  return stacks;
}

/** Every note on show, on the lines and spaces of the pad. */
/** The notes of one step, side by side where they would not fit over each other. */
function headsAt(
  hits: DrumHit[],
  x: number,
  { left, right }: Pick<Column, 'left' | 'right'>,
  pad: Pad,
  px: Geometry['px'],
) {
  // Neighbours may all but touch, so that one with a ledger line is as large as the rest.
  const room = 4 + 2 * Math.min(px(x) - px(left), px(right) - px(x));
  return layoutBeatPadTick(hits, pad.space * PAD_SPACES, room, pad.head);
}

const PadNotes = memo(function PadNotes({
  sheet,
  tape,
  columns,
  px,
  pad,
  from,
  to,
  rhythm,
}: {
  sheet: DrumSheet;
  columns: Column[];
  pad: Pad;
  from: number;
  to: number;
  rhythm?: number;
} & Geometry) {
  useCrossStick();
  const stacks: { key: string; x: number; hits: DrumHit[]; ghost: boolean }[] = [];
  const add = (key: string, x: number | undefined, hits: DrumHit[], ghost: boolean) => {
    if (x !== undefined && px(x) > from && px(x) < to) stacks.push({ key, x, hits, ghost });
  };
  const own = rhythm === undefined ? undefined : tape.rhythms[rhythm];
  for (const { bar, beat, left, right } of tape.beats) {
    if (px(right) < from || px(left) > to) continue;
    const part = tape.layout.parts.find((p) => p.indexBar === bar)!;
    const covered = !!own?.length && left >= own[0].left - 1 && right <= own.at(-1)!.right + 1;
    for (const [tick, hits] of byTick(sheet.bars[bar][beat].hits))
      add(`${bar}.${beat}.${tick}`, tickX(part.layouts[beat - part.from], tick), hits, covered);
  }
  for (const [i, p] of (sheet.polyrhythms ?? []).entries())
    for (const [tick, hits] of byTick(p.hits))
      add(`r${i}.${tick}`, tape.rhythms[i][tick]?.x, hits, i !== rhythm);
  return stacks.map(({ key, x, hits, ghost }) => {
    if (ghost)
      return hits.map((hit) => (
        <NoteHead
          key={key + hit.drum}
          className={styles.ghost}
          drum={hit.drum}
          space={pad.space}
          width={Math.max(14, Math.min(22, pad.space * 0.8))}
          style={{ left: px(x), top: pad.y(KIT[hit.drum].y) }}
        />
      ));
    return headsAt(hits, x, columns[columnAt(columns, x)], pad, px).map((note) => (
      <PadNote key={key + note.hit.drum} note={note} x={px(x)} y={pad.y} space={pad.space} />
    ));
  });
});

/** The stave again, tall enough to play on. A tap enters the drum of that line or space. A slide
 * passes through every drum, including those that share one. */
function PadSurface({
  sheet,
  columns,
  px,
  k,
  tape,
  pad,
  brush,
  locked,
  width,
  onHit,
  onHold,
  children,
}: {
  sheet: DrumSheet;
  columns: Column[];
  pad: Pad;
  brush: Brush;
  locked?: Drum;
  width: number;
  onHit: (column: Column, drum: Drum) => void;
  onHold: (column: Column, hit: DrumHit) => void;
  children: ReactNode;
} & Geometry) {
  type Aim = { column: Column; drum: Drum; label: boolean; press: boolean };
  const [aim, setAim] = useState<Aim>();
  const press = useRef<{ id: number; y: number; slid: boolean; label: number; hold: number }>(null);
  const { places, space, height } = pad;
  function hitsAt({ bar, beat, tick, rhythm }: Column) {
    const { hits } =
      rhythm === undefined ? sheet.bars[bar][beat] : (sheet.polyrhythms![rhythm] ?? { hits: [] });
    return hits.filter((h) => h.tick === tick);
  }
  function under(event: PointerEvent<HTMLElement>, slid: boolean) {
    const box = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * width;
    const y = event.clientY - box.top;
    if (x < 0 || x > width || y < -AWAY || y > box.height + AWAY || !columns.length) return;
    const column = columns[columnAt(columns, tape.start + x / k)];
    const share = Math.max(0, Math.min(0.9999, y / box.height));
    const { top } = places[0];
    const drum = drumAt(places, top + share * (places.at(-1)!.bottom - top), slid);
    // A tap on a note means that note, even where another drum has the place to itself.
    return { column, drum: locked ?? (slid ? undefined : nearest(column, drum, x)) ?? drum };
  }
  /** The one that was tapped, where notes that share a place stand side by side. */
  function nearest(column: Column, drum: Drum, x: number) {
    const place = places.find((p) => p.drum === drum);
    const hits = hitsAt(column);
    const share = hits.filter((h) => h.drum === drum || place?.others.includes(h.drum));
    if (share.length < 2) return share[0]?.drum;
    const away = ({ dx }: { dx: number }) => Math.abs(px(column.x) + dx - x);
    return headsAt(hits, column.x, column, pad, px)
      .filter(({ hit }) => share.includes(hit))
      .reduce((best, note) => (away(note) < away(best) ? note : best)).hit.drum;
  }
  function clear() {
    clearTimeout(press.current?.label);
    clearTimeout(press.current?.hold);
    press.current = null;
    setAim(undefined);
  }
  useEffect(
    () => () => {
      clearTimeout(press.current?.label);
      clearTimeout(press.current?.hold);
    },
    [],
  );
  // A note held as the score changes may no longer be there to open.
  useEffect(() => () => clearTimeout(press.current?.hold), [sheet]);
  const size = Math.min(34, Math.max(20, space * 0.75));
  return (
    <div
      className={styles.pad}
      style={{ width, height }}
      aria-hidden="true"
      data-pad
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0 || press.current) return;
        const target = under(event, false);
        if (!target) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const note = locked ? undefined : hitsAt(target.column).find((h) => h.drum === target.drum);
        press.current = {
          id: event.pointerId,
          y: event.clientY,
          slid: false,
          label: window.setTimeout(() => setAim((a) => a && { ...a, label: true }), LABEL_MS),
          hold: note
            ? window.setTimeout(() => {
                clear();
                onHold(target.column, note);
              }, HOLD_MS)
            : 0,
        };
        setAim({ ...target, label: false, press: true });
      }}
      onPointerMove={(event) => {
        const held = press.current;
        if (!held) {
          // A mouse shows where its click would go.
          if (event.pointerType !== 'mouse' || event.buttons) return;
          const target = under(event, false);
          if (target?.column === aim?.column && target?.drum === aim?.drum) return;
          setAim(target && { ...target, label: false, press: false });
          return;
        }
        if (held.id !== event.pointerId) return;
        if (Math.abs(event.clientY - held.y) > SLIDE) held.slid = true;
        const target = under(event, held.slid);
        if (target && target.column === aim?.column && target.drum === aim?.drum) return;
        clearTimeout(held.hold);
        setAim(target && { ...target, label: true, press: true });
      }}
      onPointerUp={(event) => {
        if (press.current?.id !== event.pointerId) return;
        // A quick slide can end before its last move has been drawn.
        const target = under(event, press.current.slid);
        clear();
        if (target) onHit(target.column, target.drum);
      }}
      onPointerCancel={(event) => press.current?.id === event.pointerId && clear()}
      onPointerLeave={() => !press.current && setAim(undefined)}
      onContextMenu={(event) => press.current && event.preventDefault()}
    >
      {children}
      {aim && (
        <span className={styles.aim} data-press={aim.press || undefined}>
          {aim.label && (
            <i
              style={{
                left: px(aim.column.left),
                width: px(aim.column.right) - px(aim.column.left),
              }}
            />
          )}
          <PadNote
            note={{
              hit: { tick: 0, drum: aim.drum, ...(aim.press && brush) },
              dx: 0,
              width: size,
              accent: brush.mark ? 'above' : 'none',
            }}
            x={px(aim.column.x)}
            y={pad.y}
            space={space}
          />
          {aim.label && (
            <b
              style={{
                left: Math.max(48, Math.min(width - 40, px(aim.column.x))),
                top: Math.max(-26, pad.y(KIT[aim.drum].y) - 68),
              }}
            >
              {KIT[aim.drum].name}
            </b>
          )}
        </span>
      )}
    </div>
  );
}

function NameButton({
  drum,
  on,
  locked,
  onPick,
  onLock,
  children,
  className,
}: {
  drum: Drum;
  on: boolean;
  locked: boolean;
  onPick: (drum: Drum) => void;
  onLock: (drum: Drum) => void;
  children: ReactNode;
  className?: string;
}) {
  const { pressing, handlers } = useHoldPress({ onTrigger: () => onLock(drum) });
  return (
    <button
      type="button"
      className={className}
      data-fam={drumFamily(drum)}
      data-drum={drum}
      data-pressing={pressing || undefined}
      data-locked={locked || undefined}
      aria-pressed={on || locked}
      aria-label={locked ? `${KIT[drum].name}, locked` : KIT[drum].name}
      title={locked ? `Unlock ${KIT[drum].name}` : `${KIT[drum].name} · hold to lock`}
      onClick={() => onPick(drum)}
      {...handlers}
    >
      <span>
        {children}
        {locked && <LockKeyhole size={9} strokeWidth={2.6} aria-hidden="true" />}
      </span>
    </button>
  );
}
/** The kit, on the stave as its notes are: names in the spaces at full size, those on the lines
 * smaller and set in. A drum that shares a place shows its notehead beside the name. */
function DrumNames({
  pad,
  active,
  locked,
  wide,
  inert,
  onPick,
  onLock,
}: {
  pad: Pad;
  active: ReadonlySet<Drum>;
  locked?: Drum;
  wide: boolean;
  inert: boolean;
  onPick: (drum: Drum) => void;
  onLock: (drum: Drum) => void;
}) {
  const { space } = pad;
  const large = Math.max(10.5, Math.min(wide ? 14 : 13, space * 0.28));
  const small = Math.max(9.5, Math.min(wide ? 12 : 11, space * 0.25));
  const button = (drum: Drum) => ({
    key: drum,
    drum,
    on: active.has(drum),
    locked: locked === drum,
    onPick,
    onLock,
  });
  return (
    <div
      className={styles.names}
      role="group"
      aria-label="Drum kit"
      inert={inert}
      style={{ height: pad.height }}
    >
      {pad.places.map(({ y, drum, others, top, bottom, line }) => (
        <div
          key={y}
          className={styles.place}
          data-line={line || undefined}
          style={
            {
              top: pad.y(top),
              height: pad.y(bottom) - pad.y(top),
              '--at': `${pad.y(y) - pad.y(top)}px`,
              fontSize: line || !MAIN_DRUMS.includes(drum) ? small : large,
            } as CSSProperties
          }
        >
          <NameButton {...button(drum)} key={drum}>
            {SHORT_NAMES[drum]}
          </NameButton>
          {others.map((d) => (
            <NameButton {...button(d)} key={d} className={styles.mate}>
              <NoteHead drum={d} width={wide ? 20 : 17} className={styles.mateHead} />
            </NameButton>
          ))}
        </div>
      ))}
    </div>
  );
}

/** The line at what sounds now. It moves itself, and can carry the music along with it. */
function Playhead({
  sheet,
  tape,
  px,
  position,
  moving,
  follow,
  roll,
}: {
  sheet: DrumSheet;
  position: () => Place | null;
  moving: boolean;
  follow: boolean;
  roll: { current: HTMLDivElement | null };
} & Geometry) {
  const line = useRef<HTMLSpanElement>(null);
  const beats = useMemo(() => drawnBeats(tape.layout, beatStarts(sheet)), [tape, sheet]);
  const draw = useEffectEvent(() => {
    const marker = line.current;
    const el = roll.current;
    const now = position();
    if (!marker || !el) return;
    marker.style.opacity = now ? '1' : '0';
    if (!now) return;
    const last = beats.at(-1)!;
    const end = last.at + last.layout.length;
    const from = drawnAt(beats, now.from);
    const to = now.to < end - 1e-6 ? drawnAt(beats, now.to) : tape.end;
    const still = prefersReducedMotion();
    const x = px(still ? from : from + (Math.max(from, to) - from) * now.share);
    marker.style.transform = `translateX(${x}px)`;
    if (!follow || !moving) return;
    if (!still) el.scrollTo(x - el.clientWidth * 0.4, 0);
    // Without motion, turn the page.
    else if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth * 0.9) el.scrollTo(x - 24, 0);
  });
  useLayoutEffect(() => draw());
  useEffect(() => {
    if (!moving) return;
    let frame = 0;
    const tick = () => {
      draw();
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [moving]);
  return <span ref={line} className={styles.playhead} data-playhead aria-hidden="true" />;
}

type ScoreTapeProps = {
  ref?: Ref<TapeHandle>;
  sheet: DrumSheet;
  cursor: TapeCursor;
  selection?: Selection;
  /** Room to tap each step, or the score's own spacing. */
  spread: boolean;
  /** Whether every drum has its name down the side, or only the main ones and those in use. */
  everything: boolean;
  onEverything: (everything: boolean) => void;
  active: ReadonlySet<Drum>;
  locked?: Drum;
  brush: Brush;
  /** The control over the metre at the start of the stave. It is for the bar being written, or for
   * the first bar in sight if that has another metre, as that is the one on show. */
  metre: (bar: number) => ReactNode;
  /** Whether the counts and pad take taps, or something else stands in their place. */
  over?: ReactNode;
  /** In place of the counts, while choosing the beats that a polyrhythm covers. */
  counts?: (geometry: Geometry) => ReactNode;
  /** The labels of the polyrhythms, given where each stands on the stave. */
  rhythms?: (at: { rhythm: number; x: number; y: number; bracket: boolean }[]) => ReactNode;
  /** What fills a bar without steps of its own. */
  card: (bar: TapeBar) => ReactNode;
  /** After the last bar. */
  next: ReactNode;
  status: ReactNode;
  /** Follows the music that plays. */
  head?: { position: () => Place | null; moving: boolean; follow: boolean };
  /** The recording under this score, over the stave. */
  wave?: (geometry: Geometry & { height: number; from: number; to: number }) => ReactNode;
  onStep: (column: Column, event: { shiftKey: boolean }) => void;
  onSteps: (from: Column, to: Column) => void;
  onBeat: (flat: number, event: { shiftKey: boolean }) => void;
  onBar: (bar: number) => void;
  onNote: (note: StaveNote) => void;
  onHit: (column: Column, drum: Drum) => void;
  onHold: (column: Column, hit: DrumHit) => void;
  onDrum: (drum: Drum) => void;
  onLock: (drum: Drum) => void;
  /** The part on show, counted in bars and rests. */
  onWindow: (from: number, to: number) => void;
};

/** The score's stave, its counts and a stave to play on, which share one x and slide as one past a
 * column that stays put. */
export function ScoreTape({
  ref,
  sheet,
  cursor,
  selection,
  spread,
  everything,
  onEverything,
  active,
  locked,
  brush,
  metre,
  over,
  counts,
  rhythms,
  card,
  next,
  status,
  head,
  wave,
  onStep,
  onSteps,
  onBeat,
  onBar,
  onNote,
  onHit,
  onHold,
  onDrum,
  onLock,
  onWindow,
}: ScoreTapeProps) {
  const box = useRef<HTMLDivElement>(null);
  const roll = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => {
      if (el.closest('[data-closing="true"]')) return;
      const { clientWidth: width, clientHeight: height } = el;
      if (width && height)
        setSize((now) => (now.width === width && now.height === height ? now : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const shape = useMemo(() => shapeOf(size), [size]);
  const { tape, k, top } = useMemo(() => layTape(sheet, spread, shape), [sheet, spread, shape]);
  const waveHeight = wave ? (size.height < 330 ? 16 : 24) : 0;
  const px = useCallback((x: number) => (x - tape.start) * k, [tape, k]);
  const end = px(tape.end);
  const pad = useMemo((): Pad => {
    const { places, top, bottom } = stavePlaces(sheet, everything);
    const room = size.height - waveHeight - shape.stave - shape.counts;
    const space = Math.max(14, Math.min(66, room / (bottom - top)));
    const y = (at: number) => Math.round((at - top) * space);
    return { places, space, head: shape.step + 2, height: y(bottom), y };
  }, [sheet, everything, size.height, waveHeight, shape]);
  // The stave takes what the pad has no use for.
  const zone = Math.max(shape.stave, size.height - waveHeight - shape.counts - pad.height);
  const staveTop = top + Math.round((zone - shape.stave) / 2);
  const metres = useMemo(
    () => sheet.bars.map((_, bar): DrumMeter => barMeter(sheet, bar)),
    [sheet],
  );
  const side = Math.ceil(
    Math.max(
      shape.names + (everything && !shape.wide ? 13 : 0),
      ...metres.map((m) => headWidth(m) * k),
    ),
  );
  const room = Math.max(0, size.width - side);
  const geometry: Geometry = { tape, px, k };

  // ---- What is on show
  const half = Math.max(80, room / 2);
  const [view, setView] = useState({ page: 0, seat: 0 });
  const seat = metres[Math.min(view.seat, metres.length - 1)];
  const [from, to] = [(view.page - 1) * half, (view.page + 4) * half];
  const look = useCallback(() => {
    const el = roll.current;
    if (!el || !room) return;
    const x = el.scrollLeft;
    const page = Math.floor(x / half);
    const place = (x: number) => {
      const i = Math.max(
        0,
        tape.bars.findLastIndex((b) => px(b.left) <= x),
      );
      const { left, right } = tape.bars[i];
      return i + Math.max(0, Math.min(1, (x - px(left)) / (px(right) - px(left))));
    };
    const start = place(x + 1);
    const { bar } = tape.bars[Math.min(tape.bars.length - 1, Math.floor(start))];
    setView((now) => (now.page === page && now.seat === bar ? now : { page, seat: bar }));
    onWindow(start, place(x + room));
  }, [tape, px, room, half, onWindow]);
  useLayoutEffect(look, [look]);
  function slide(x: number, smooth: boolean) {
    const el = roll.current!;
    const to = Math.max(0, Math.min(x, el.scrollWidth - el.clientWidth));
    // A very long way is quicker by a jump.
    const glide =
      smooth && !prefersReducedMotion() && Math.abs(to - el.scrollLeft) < el.clientWidth * 4;
    el.scrollTo({ left: to, behavior: glide ? 'smooth' : 'instant' });
    if (!glide) look();
  }
  useImperativeHandle(ref, () => ({
    reveal(unit, smooth = true) {
      const bar = tape.bars[unit];
      if (bar) slide(px(bar.left), smooth);
    },
  }));

  // ---- Keeping the place being written in view
  const columns = useMemo(() => columnsFor(tape, cursor.rhythm), [tape, cursor.rhythm]);
  const current = at(tape, cursor);
  const unit = tape.bars.find((b) => cursor.bar >= b.bar && cursor.bar <= b.end) ?? tape.bars[0];
  const x = px(current?.x ?? unit.left);
  const lit = (() => {
    if (!selection) return !current && !counts ? unit : undefined;
    const { kind, from, to, rhythm } = selection;
    const chosen: { left: number; right: number }[] =
      kind === 'bars'
        ? tape.bars.filter((b) => b.end >= from && b.bar <= to)
        : kind === 'beats'
          ? tape.beats.filter((b) => b.flat >= from && b.flat <= to)
          : (rhythm === undefined ? tape.columns : (tape.rhythms[rhythm] ?? [])).filter(
              (c) => c.flat >= from && c.flat <= to,
            );
    return chosen.length ? { left: chosen[0].left, right: chosen.at(-1)!.right } : undefined;
  })();
  const follow = !!head?.follow;
  const was = useRef<{ tape: Tape; px: typeof px; lit?: { left: number; right: number } }>(null);
  function show(x: number) {
    const el = roll.current!;
    if (x >= el.scrollLeft + 12 && x <= el.scrollLeft + room - 16) return;
    const bar = tape.bars.find((b) => x >= px(b.left) - 1 && x < px(b.right)) ?? tape.bars.at(-1)!;
    const [left, width] = [px(bar.left), px(bar.right) - px(bar.left)];
    slide(width <= room + 24 || x - left < room * 0.8 ? left : x - room * 0.6, !!was.current);
  }
  const keep = useEffectEvent(() => {
    if (!room) return;
    const last = was.current;
    if (!follow) {
      // An edit that needs more room leaves the step it was made at where it was.
      if (last && last.tape !== tape) {
        const then = at(last.tape, cursor);
        const before = last.px(then?.x ?? NaN);
        if (current && Number.isFinite(before) && Math.abs(before - x) > 0.5) {
          roll.current!.scrollLeft += x - before;
          look();
        }
      }
      // As a selection grows, its moving end leads.
      const [old, now] = [last?.lit, lit];
      if (now && old && (old.right !== now.right || old.left !== now.left))
        show(old.right !== now.right ? px(now.right) - 18 : px(now.left) + 14);
      else show(x);
    }
    was.current = { tape, px, lit };
  });
  const litKey = lit && `${lit.left}-${lit.right}`;
  useLayoutEffect(() => keep(), [tape, px, x, room, litKey]);
  // Music that stops goes back to the place being written. A touch only stops following it.
  const playing = !!head;
  const followed = useRef(false);
  const settle = useEffectEvent(() => {
    if (!playing && followed.current) show(x);
    followed.current = playing && follow;
  });
  useEffect(() => settle(), [playing, follow]);

  // A wheel that only turns one way slides the music too.
  useEffect(() => {
    const el = roll.current!;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      if (el.scrollWidth <= el.clientWidth) return;
      event.preventDefault();
      el.scrollLeft += event.deltaY;
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  // A mouse drags the stave along, as a finger does.
  const pull = useRef<{ x: number; left: number; moved: boolean }>(null);

  const under = (clientX: number) => {
    const el = roll.current!;
    const { left } = el.getBoundingClientRect();
    return tape.start + (clientX - left + el.scrollLeft) / k;
  };
  const row = useRangeDrag({
    at: (clientX): Column | undefined => columns[columnAt(columns, under(clientX))],
    // Undo can take away the step a press began on.
    onTap: (column, event) => column && columns.includes(column) && onStep(column, event),
    onRange: (from, to) => from && to && columns.includes(from) && onSteps(from, to),
    roll,
  });
  const notes = useMemo(
    () => (sheet.polyrhythms?.length ? staveNotes(tape.layout) : []),
    [sheet, tape],
  );
  function tapStave(event: MouseEvent, flat: number) {
    if (event.detail && notes.length) {
      const y = (event.clientY - roll.current!.getBoundingClientRect().top - waveHeight) as number;
      const near = notes
        .map((note) => ({
          note,
          away: Math.hypot((note.x - under(event.clientX)) * k, staveTop + note.y * k - y),
        }))
        .sort((a, b) => a.away - b.away)[0];
      // A note that only another layer plays is a way over to that layer.
      if (near.away < NOTE_REACH && !near.note.players.has(cursor.rhythm ?? -1))
        return onNote(near.note);
    }
    onBeat(flat, event);
  }

  const pieces = useMemo(() => systemPieces(tape.layout), [tape]);
  const visible = <T extends { left: number; right: number }>(all: readonly T[]) =>
    all.filter((c) => px(c.right) > from && px(c.left) < to);
  const labels = useMemo(() => rhythmLabels(tape), [tape]);
  const staffY = (line: number) => staveTop + line * 10 * k;
  const beats = useMemo(() => scoreBeats(sheet), [sheet]);

  return (
    <div
      ref={box}
      className={styles.tape}
      data-sheet-gesture="tape"
      data-wide={shape.wide || undefined}
      data-short={size.height < 330 || undefined}
      style={
        {
          '--side': `${side}px`,
          '--wave': `${waveHeight}px`,
          '--stave': `${zone}px`,
          '--counts': `${shape.counts}px`,
          '--pad': `${pad.height}px`,
          '--staff-end': `${staffY(4)}px`,
        } as CSSProperties
      }
    >
      <div className={styles.staff} aria-hidden="true">
        <Staff y={(line) => waveHeight + staffY(line)} thick={k > 1.35 ? 1.5 : 1} />
        <Staff y={(line) => waveHeight + zone + shape.counts + pad.y(line)} thick={1} quiet />
      </div>
      <div className={styles.side}>
        <div className={styles.head}>
          <span style={{ top: staveTop - 10 * k }}>
            <StaveHead meter={seat} scale={k} />
          </span>
          <div
            className={styles.metre}
            style={{
              left: 26 * k,
              width: (headWidth(seat) - 25) * k,
              top: staveTop - 4 * k,
              height: 48 * k,
            }}
          >
            {metre(
              signatureOf(barMeter(sheet, cursor.bar)) === signatureOf(seat)
                ? cursor.bar
                : view.seat,
            )}
          </div>
        </div>
        <button
          type="button"
          className={styles.everything}
          inert={!!over}
          aria-pressed={everything}
          aria-label="Every drum"
          title={everything ? 'Show the main drums' : 'Show every drum'}
          onClick={() => onEverything(!everything)}
        >
          {everything ? <FoldVertical size={14} /> : <UnfoldVertical size={14} />}
          <span aria-hidden="true">{everything ? 'Main' : 'All'}</span>
        </button>
        <DrumNames
          pad={pad}
          active={active}
          locked={locked}
          wide={shape.wide}
          inert={!!over}
          onPick={onDrum}
          onLock={onLock}
        />
      </div>
      <div ref={roll} className={styles.roll} onScroll={look} data-tape-roll>
        <div className={styles.music} style={{ width: end + 132 }}>
          <span className={styles.beyond} style={{ left: end }} />
          {lit && (
            <span
              className={styles.lit}
              data-lit
              style={{ left: px(lit.left), width: px(lit.right) - px(lit.left) }}
            />
          )}
          {current && !lit && !follow && !counts && (
            <span className={styles.needle} data-needle style={{ left: x }} />
          )}
          {wave?.({ ...geometry, height: waveHeight, from, to })}
          <div
            className={styles.stave}
            style={{ width: end }}
            role="group"
            aria-label="Stave"
            onPointerDown={(event) => {
              pull.current =
                event.pointerType === 'mouse' && event.button === 0
                  ? { x: event.clientX, left: roll.current!.scrollLeft, moved: false }
                  : null;
            }}
            onPointerMove={(event) => {
              const held = pull.current;
              if (!held || !event.buttons) return;
              if (!held.moved && Math.abs(event.clientX - held.x) < 5) return;
              if (!held.moved) event.currentTarget.setPointerCapture(event.pointerId);
              held.moved = true;
              roll.current!.scrollLeft = held.left - (event.clientX - held.x);
            }}
            onClickCapture={(event) => {
              if (pull.current?.moved && event.detail) event.stopPropagation();
              pull.current = null;
            }}
          >
            {pieces.map(
              ({ left, right, reach }, i) =>
                px(reach) > from &&
                px(left) < to && (
                  <Piece
                    key={tape.bars[i].bar}
                    sheet={sheet}
                    layout={tape.layout}
                    piece={i}
                    left={px(left)}
                    width={(right - left) * k}
                    top={staveTop - tape.layout.above * k}
                    rhythm={sheet.polyrhythms?.length ? (cursor.rhythm ?? -1) : undefined}
                  />
                ),
            )}
            {visible(tape.beats).map(({ bar, beat, flat, left, right }) => (
              <button
                key={`${bar}.${beat}`}
                type="button"
                tabIndex={-1}
                aria-label={`Bar ${bar + 1}, beat ${beat + 1}`}
                aria-pressed={
                  selection?.kind === 'beats' && flat >= selection.from && flat <= selection.to
                }
                style={{ left: px(left), width: px(right) - px(left) }}
                onClick={(event) => tapStave(event, flat)}
              />
            ))}
            {visible(tape.bars).map(
              ({ bar, card, left, right }) =>
                card && (
                  <button
                    key={bar}
                    type="button"
                    tabIndex={-1}
                    aria-label={`Bar ${bar + 1}`}
                    style={{ left: px(left), width: px(right) - px(left) }}
                    onClick={() => onBar(bar)}
                  />
                ),
            )}
            {rhythms?.(
              labels.map((l, i) => {
                // Two over the same beats stand side by side.
                const met = labels
                  .slice(0, i)
                  .some((o) => o.y === l.y && Math.abs(px(l.x) - px(o.x)) < LABEL_WIDTH);
                return {
                  ...l,
                  x: px(l.x) + (met ? LABEL_WIDTH : 0),
                  y: Math.max(11, staveTop + l.y * k),
                };
              }),
            )}
          </div>
          {counts ? (
            <div className={styles.counts} style={{ width: end }}>
              {counts(geometry)}
            </div>
          ) : (
            <div
              ref={claimTouches}
              inert={!!over}
              className={styles.counts}
              style={{ width: end }}
              role="group"
              aria-label="Count"
              {...row}
            >
              {visible(columns).map((c) => {
                const on = c === current;
                const split =
                  c.rhythm === undefined &&
                  !!sheet.bars[c.bar][c.beat].split &&
                  beats.some((b) => b.bar === c.bar && b.beat === c.beat);
                return (
                  <button
                    key={`${c.rhythm ?? ''}/${c.bar}.${c.beat}.${c.part}.${c.step}`}
                    type="button"
                    tabIndex={on ? 0 : -1}
                    aria-label={
                      c.rhythm === undefined
                        ? `Bar ${c.bar + 1}, beat ${c.beat + 1}${split ? `, ${PART_NAMES[c.part]} quaver` : ''}, step ${c.step + 1} · ${c.said}`
                        : `Step ${c.step + 1}`
                    }
                    aria-pressed={on}
                    data-first={(!c.step && !c.part) || undefined}
                    data-part={(split && !!c.part && !c.step) || undefined}
                    data-bead={(on && !selection && !follow) || undefined}
                    data-tight={px(c.right) - px(c.left) < 15 || undefined}
                    style={
                      {
                        left: px(c.left),
                        width: px(c.right) - px(c.left),
                        '--at': `${px(c.x) - px(c.left)}px`,
                      } as CSSProperties
                    }
                    onClick={(event) => !event.detail && onStep(c, event)}
                  >
                    <span>{c.said}</span>
                  </button>
                );
              })}
            </div>
          )}
          <PadSurface
            {...geometry}
            sheet={sheet}
            columns={columns}
            pad={pad}
            brush={brush}
            locked={locked}
            width={end}
            onHit={onHit}
            onHold={onHold}
          >
            {visible(columns).map(
              (c) =>
                !c.step &&
                !c.part &&
                c.rhythm === undefined && (
                  <span
                    key={`${c.bar}.${c.beat}`}
                    className={styles.plumb}
                    style={{ left: px(c.x) }}
                  />
                ),
            )}
            <PadNotes
              {...geometry}
              sheet={sheet}
              columns={columns}
              pad={pad}
              from={from}
              to={to}
              rhythm={cursor.rhythm}
            />
          </PadSurface>
          {visible(tape.bars).map(({ bar, right }) => (
            <span
              key={bar}
              className={styles.barline}
              style={{ left: px(right), height: zone - staffY(4) + shape.counts + pad.y(4) }}
            />
          ))}
          {visible(tape.bars).map(
            (b) =>
              b.card && (
                <div
                  key={b.bar}
                  className={styles.card}
                  inert={!!over}
                  style={{ left: px(b.left) + 1, width: px(b.right) - px(b.left) - 2 }}
                >
                  {card(b)}
                </div>
              ),
          )}
          <div className={styles.next} inert={!!over} style={{ left: end + 10 }}>
            {next}
          </div>
          {head && <Playhead {...geometry} {...head} sheet={sheet} roll={roll} />}
        </div>
      </div>
      {over && <div className={styles.over}>{over}</div>}
      {status}
    </div>
  );
}
