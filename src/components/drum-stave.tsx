import { Fragment, memo, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  beatLengths,
  barMeter,
  describeBar,
  describeScore,
  DRUMS,
  isFoot,
  KIT,
  PART_LENGTH,
  type Drum,
  type DrumBeat,
  type DrumHit,
  type DrumMeter,
  type DrumSheet,
} from '@/lib/drums';
import {
  beamRuns,
  measureBeats,
  chordLayout,
  secondaryBeams,
  graceChord,
  restSpans,
  scoreLines,
  staveLead,
  stemLength,
  type StaveLine,
} from '@/lib/drum-notation';
import { symbols } from './music-symbols';
import styles from './drum-stave.module.css';

// All geometry uses ten units per staff space. x is the centre of a notehead.
function glyph(symbol: keyof typeof symbols, x: number, y: number, scale = 1) {
  return <path transform={`translate(${x} ${y}) scale(${scale})`} d={symbols[symbol]} />;
}
function line(x: number, y: number, x2: number, y2: number, width = 1.2) {
  return <line x1={x} y1={y} x2={x2} y2={y2} stroke="currentColor" strokeWidth={width} />;
}

function metre(value: string, y: number, start = 39) {
  return [...value].map((digit, i) => (
    <Fragment key={i}>{glyph(digit as keyof typeof symbols, start + 16 * i, y)}</Fragment>
  ));
}

function heads(hits: DrumHit[], x: number, feet: boolean, dotted: boolean, beat?: DrumBeat) {
  const chord = chordLayout(hits, feet);
  const left = x + Math.min(...chord.map((head) => head.left));
  const grace = graceChord(hits);
  const top = Math.min(...chord.map((h) => h.y));
  const bottom = Math.max(...chord.map((h) => h.y));
  // On a ghosted floor tom over a ghosted kick, the two voices share
  // only one space. Shorten their facing curves to leave a gap.
  const closeGhosts =
    hits.some((h) => h.mark === 'ghost' && h.drum === (feet ? 'kick' : 'floor')) &&
    beat?.hits.some(
      (h) => h.tick === hits[0].tick && h.mark === 'ghost' && h.drum === (feet ? 'floor' : 'kick'),
    );
  const upper = closeGhosts && feet ? 3.7 : 8;
  const lower = closeGhosts && !feet ? 3.7 : 8;
  const right = x + Math.max(...chord.map((h) => h.right));
  const graceTop = grace.at(-1)?.y ?? 0;
  return (
    <>
      {grace.length > 0 && (
        <g transform={`translate(${left - 10} 0)`}>
          {grace.map((note) => (
            <Fragment key={note.y}>{glyph('black', note.x, note.y, 0.6)}</Fragment>
          ))}
          {line(0, grace[0].y - 1, 0, graceTop - 18, 0.9)}
          {glyph('up8', -0.4, graceTop - 18, 0.6)}
          {line(-4, graceTop - 5, 5, graceTop - 12, 1.1)}
        </g>
      )}
      {chord[0].groupedGhost && (
        <path
          d={`M${left + 3} ${top - upper} Q${left - 3} ${(top + bottom) / 2} ${left + 3} ${bottom + lower} M${right - 3} ${top - upper} Q${right + 3} ${(top + bottom) / 2} ${right - 3} ${bottom + lower}`}
          stroke="currentColor"
          strokeWidth="1.4"
          fill="none"
        />
      )}
      {chord.map(({ hit, y, offset, dotX, dotY, groupedGhost }) => {
        const { head, y: space } = KIT[hit.drum];
        const centre = x + offset;
        return (
          <g key={hit.drum}>
            {space === -1 && line(centre - 10, y, centre + 10, y, 1.5)}
            {glyph(head, centre, y)}
            {hit.mark === 'ghost' && !groupedGhost && (
              <path
                transform={`translate(${centre} ${y})`}
                d={`M-8 -${upper}Q-14 0 -8 ${lower}M8 -${upper}Q14 0 8 ${lower}`}
                stroke="currentColor"
                strokeWidth="1.4"
                fill="none"
              />
            )}
            {Math.abs(offset - (feet ? -6 : 6)) > 7 && line(centre, y, x + (feet ? -6 : 6), y)}
            {dotted && <circle cx={x + dotX} cy={dotY} r={1.65} />}
          </g>
        );
      })}
    </>
  );
}

type BeatLayout = ReturnType<typeof measureBeats>[number];
// Beams are 5 units thick, 2.5 apart, stacked from the stem tip towards the heads.
const beamOffset = (level: number) => 2.5 + 7.5 * (level - 1);
// Distance above and below the centre of each Leland rest.
const restBounds = { 4: [17, 14], 8: [9, 11], 16: [9, 21], 32: [19, 21] };

/** Place rests before beams, then accents and tuplet numbers. Measure exactly
 * those runs for the system margins so a flag on one beat and an accent on
 * another don't add their heights to one another. */
function voiceGeometry(layout: BeatLayout, feet: boolean, both: boolean) {
  const { events, tuplets } = layout.voices[feet ? 1 : 0];
  const dir = feet ? 1 : -1;
  const outer = feet ? Math.max : Math.min;
  const runs = beamRuns(events);
  const rests = new Map<number, number>();
  let edge = feet ? 48 : -8;
  for (const { at, tick, hits, value } of events) {
    if (hits.length) continue;
    const [above, below] = restBounds[value];
    let y = both ? (feet ? 41 : 0) : 20;
    if (both && feet) {
      const lowTom = layout.beat.hits.some((h) => h.tick === tick && h.drum === 'floor');
      const lowAccent = layout.steps.find((s) => s.at === at)?.accents.some((a) => a.y >= 25);
      if (lowTom || lowAccent) y = 51;
      if (lowAccent && lowTom) y = 61;
    }
    rests.set(at, y);
    edge = outer(edge, feet ? y + below : y - above);
  }
  const positions = runs.map((run) => {
    if (!run[0].hits.length) return { y: rests.get(run[0].at)!, accentY: 0 };
    const extreme = outer(...run.flatMap((e) => e.hits.map((h) => KIT[h.drum].y * 10)));
    let y = extreme + dir * stemLength(run, feet);
    for (const [at, centre] of rests) {
      if (at <= run[0].at || at >= run.at(-1)!.at) continue;
      // Leave room for hooks either side of an internal rest.
      const depth = run.some((e) => e.value === 32) ? 20 : 13;
      y = outer(y, centre + dir * (depth + 23));
    }
    // An isolated 32nd flag extends beyond the end of its stem.
    const tip = run.length === 1 && run[0].value === 32 ? y + dir * 9 : y;
    const accentY = outer(tip, feet ? 40 : 0) + dir * 6;
    const accented = run.some((e) => e.hits.every((h) => h.mark === 'accent'));
    edge = outer(edge, accented ? accentY + dir * 10 : tip);
    return { y, accentY };
  });
  const padding = dir * (edge - (feet ? 40 : 0)) + (tuplets.length ? 25 : 6);
  return { runs, positions, padding, numberY: edge + dir * 11 };
}

type SystemBeat = BeatLayout & { geometry: ReturnType<typeof voiceGeometry>[] };

function Voice({ layout, feet }: { layout: SystemBeat; feet: boolean }) {
  const { beat, start, width, place } = layout;
  const { events, tuplets } = layout.voices[feet ? 1 : 0];
  const { runs, positions, numberY } = layout.geometry[feet ? 1 : 0];
  const dir = feet ? 1 : -1;
  const xAt = (at: number) => start + width * place(at);
  const music = [];
  for (const [index, run] of runs.entries()) {
    const { y, accentY } = positions[index];
    if (!run[0].hits.length) {
      const { at, value, dotted } = run[0];
      const x = xAt(at);
      music.push(
        <g key={index}>
          {glyph(`rest${value}`, x, y)}
          {dotted && <circle cx={x + 10} cy={y - 4} r={1.65} />}
        </g>,
      );
      continue;
    }
    const beamed = run.length > 1;
    const beamY = y;
    const stemX = (i: number) => xAt(run[i].at) - dir * 6;
    music.push(
      <g key={index}>
        {beamed && (
          <>
            {line(
              stemX(0) - 0.6,
              beamY - dir * beamOffset(1),
              stemX(run.length - 1) + 0.6,
              beamY - dir * beamOffset(1),
              5,
            )}
            {secondaryBeams(run, events).map(({ level, from, to, side }) => {
              const y = beamY - dir * beamOffset(level);
              const x = stemX(from);
              // Opposing hooks must not join across an eighth or a tuplet boundary.
              const end =
                to !== undefined
                  ? stemX(to)
                  : x + side! * Math.min(10, Math.abs(stemX(from + side!) - x) * 0.4);
              return <Fragment key={`${level}-${from}`}>{line(x, y, end, y, 5)}</Fragment>;
            })}
          </>
        )}
        {run.map((event, i) => {
          const { hits, value, dotted, at } = event;
          const x = xAt(at);
          const stem = stemX(i);
          const inner = hits[feet ? 0 : hits.length - 1];
          const head = KIT[inner.drum];
          const stemBase =
            head.y * 10 + dir * (head.head === 'cross' ? 4 : head.head === 'open' ? 0 : 1.6);
          return (
            <g key={at}>
              {line(stem, stemBase, stem, beamY)}
              {!beamed &&
                value !== 4 &&
                glyph(`${feet ? 'down' : 'up'}${value}`, stem - 0.55, beamY)}
              {heads(hits, x, feet, dotted, beat)}
              {hits.every((h) => h.mark === 'accent') &&
                glyph('accent', x, accentY + (feet ? 9 : 0))}
            </g>
          );
        })}
      </g>,
    );
  }
  const y = numberY;
  return (
    <g>
      {music}
      {tuplets.map(({ n, first, last }) => {
        const group = events.slice(first, last + 1);
        const left = xAt(group[0].at);
        const right = xAt(group.at(-1)!.at);
        const middle = (left + right) / 2;
        // A bracket shows which notes belong when rests, quarters or a longer
        // beam would otherwise leave the numeral ambiguous.
        const run = runs.find((r) => r.includes(group[0]));
        const bracket =
          group.some((e) => !e.hits.length || e.value === 4) ||
          !!run?.some((e) => !group.includes(e)) ||
          (!!run && group.some((e) => e.hits.length && !run.includes(e)));
        return (
          <Fragment key={first}>
            {bracket && (
              <path
                d={`M${left - 6} ${y - dir * 5}v${dir * 5}H${middle - 10}M${middle + 10} ${y}H${right + 6}v${-dir * 5}`}
                stroke="currentColor"
                fill="none"
              />
            )}
            {glyph(`t${n}` as `t${2 | 3 | 4 | 5 | 6 | 7}`, middle, y + 6, 0.87)}
          </Fragment>
        );
      })}
    </g>
  );
}

type BeatBox = { left: number; width: number; cells?: { left: number; width: number }[] };
export type BarLayout = ReturnType<typeof computeSystem> & {
  viewBoxWidth: number;
  viewBoxHeight: number;
  boxes: BeatBox[];
};

/** Ink either side of a selection boundary, including flags and grace notes. */
export function beatVisualSpan(layout: BeatLayout, from = 0, to = layout.length) {
  const { start, width, place, steps } = layout;
  let left = Infinity;
  let right = -Infinity;
  for (const step of steps) {
    if (step.at < from || step.at >= to || (step.empty && !step.rests.some(Boolean))) continue;
    const x = start + width * place(step.at);
    left = Math.min(left, x - step.left);
    right = Math.max(right, x + Math.max(step.right, step.flagRight));
  }
  return { left, right };
}

export function computeSystem(
  bars: DrumBeat[][],
  meter: DrumMeter,
  stave: StaveLine,
  interactive: boolean,
  joined = false,
) {
  const [top] = meter.split('/');
  let currentMeter = meter;
  const parts = stave.ranges.map(({ bar, from, to, change }, index) => {
    if (change) currentMeter = change;
    const lengths = beatLengths(currentMeter);
    const beats = bars[bar];
    const lead = staveLead(
      beats[from],
      change ??
        (index || (joined && !stave.showMeter) ? 'barline' : stave.showMeter ? meter : 'clef'),
    );
    const hits = beats.flatMap((b) => b.hits);
    const hands = hits.some((h) => !isFoot(h.drum));
    const feet = hits.some((h) => isFoot(h.drum));
    const spans = [
      restSpans(beats, false, from, to, currentMeter),
      restSpans(beats, true, from, to, currentMeter),
    ];
    const layouts = measureBeats({ beats, lengths }, interactive)
      .slice(from, to)
      .map((l) => ({
        ...l,
        geometry: [false, true].map((foot) => voiceGeometry(l, foot, hands && feet)),
      }));
    return { hands, feet, spans, layouts, from, lead, change, complete: to === beats.length };
  });
  const layouts = parts.flatMap((p) => p.layouts);
  const notesWidth = layouts.reduce((total, l) => total + l.width, 0);
  const overhead = parts.reduce((total, part) => total + part.lead, 0);
  const width = Math.max(notesWidth + overhead, stave.width);
  const stretch = (width - overhead) / notesWidth;
  let x = 0;
  for (const part of parts) {
    x += part.lead;
    for (const layout of part.layouts) {
      layout.start = x;
      layout.width *= stretch;
      x += layout.width;
    }
  }
  const cushion = interactive ? 6 : 0;
  const above =
    Math.max(
      12,
      ...parts.flatMap((p) => (p.hands ? p.layouts.map((l) => l.geometry[0].padding) : [])),
    ) + cushion;
  const below =
    Math.max(
      12,
      ...parts.flatMap((p) => (p.feet ? p.layouts.map((l) => l.geometry[1].padding) : [])),
    ) + cushion;
  const height = above + 40 + below;
  const meterRight = top.length === 2 ? 64 : 50;
  const partBoxes = interactive
    ? parts.map(({ layouts: partLayouts }) => {
        const spans = partLayouts.map((l) => beatVisualSpan(l));
        // Beats meet halfway between their notes. A split beat keeps the room up to the next
        // beat's first note, so an eighth with nothing written still gets its share.
        const seam = (i: number) => {
          const middle = (spans[i].right + spans[i + 1].left) / 2;
          return partLayouts[i].beat.split || !partLayouts[i].beat.hits.length
            ? Math.max(middle, spans[i + 1].left - 6)
            : middle;
        };
        const last = partLayouts.at(-1)!;
        const end = last.start + last.width;
        return partLayouts.map((l, i) => {
          const left =
            i === 0
              ? Math.max(meterRight + 3, Math.min(spans[0].left - 6, l.start - 14))
              : seam(i - 1) + 1.5;
          const right =
            i === partLayouts.length - 1
              ? Math.min(end - 2, Math.max(spans[i].right + 6, end - 8))
              : seam(i) - 1.5;
          // Keep each selection clear of the actual ink, including a
          // leading flam or a flag that reaches into the next eighth.
          const edge = (c: number) => {
            const tick = c * PART_LENGTH;
            const before = beatVisualSpan(l, 0, tick).right;
            const after = beatVisualSpan(l, tick).left;
            const target = left + (right - left) * l.place(tick);
            const margin = Math.min(2, (after - before) / 2);
            return Math.min(after - margin, Math.max(before + margin, target));
          };
          const cells = l.beat.split?.map((_, c, all) => {
            const from = c ? edge(c) + 1 : left;
            const to = c === all.length - 1 ? right : edge(c + 1) - 1;
            return { left: from, width: Math.max(8, to - from) };
          });
          return { left, width: Math.max(14, right - left), cells };
        });
      })
    : [];
  return { parts, width, above, height, partBoxes };
}

/** Exact beat highlight spans for an interactive DrumBar so external beat tabs align 1:1. */
export function computeBarLayout(bar: DrumBeat[], meter: DrumMeter): BarLayout {
  const stave = { ranges: [{ bar: 0, from: 0, to: bar.length }], showMeter: true, width: 0 };
  const computed = computeSystem([bar], meter, stave, true);
  return {
    ...computed,
    viewBoxWidth: computed.width + 2,
    viewBoxHeight: computed.height,
    boxes: computed.partBoxes[0],
  };
}

type Selection = {
  active?: number;
  /** The selected eighth of a split beat. */
  activeCell?: number;
  selectBeat?: (index: number, cell?: number) => void;
  layout?: ReturnType<typeof computeSystem>;
};
export function DrumBar({
  bar,
  meter,
  ...select
}: { bar: DrumBeat[]; meter: DrumMeter } & Selection) {
  const stave = { ranges: [{ bar: 0, from: 0, to: bar.length }], showMeter: true, width: 0 };
  return <DrumSystem bars={[bar]} meter={meter} stave={stave} {...select} />;
}

export function DrumSystem({
  strip,
  bars,
  meter,
  stave,
  active,
  activeCell,
  selectBeat,
  layout,
  repeats,
}: {
  strip?: 'start' | 'continue';
  bars: DrumBeat[][];
  meter: DrumMeter;
  stave: StaveLine;
  /** Whole bars drawn as a one-bar repeat sign (printed scores only). */
  repeats?: ReadonlySet<number>;
} & Selection) {
  const [top, bottom] = meter.split('/');
  const { parts, width, above, height, partBoxes } =
    layout ?? computeSystem(bars, meter, stave, !!selectBeat);
  return (
    <svg
      className={styles.bar}
      viewBox={strip ? `0 -96 ${width} 232` : `0 ${-above} ${width + 2} ${height}`}
      aria-hidden="true"
      fill="currentColor"
    >
      {selectBeat &&
        partBoxes.map((boxes, part) =>
          boxes.map((box, i) => {
            if (active !== i) return null;
            const cell = box.cells?.[activeCell ?? 0];
            const fill = 'var(--hl-fill, var(--selection-fill, #1b1b20))';
            // The chosen eighth takes the selection; the rest of its beat a quieter tint.
            return (
              <g key={`${part}-${i}`}>
                <rect
                  x={box.left}
                  y={-above + 1}
                  width={box.width}
                  height={height - 2}
                  rx={9}
                  fill={fill}
                  fillOpacity={cell ? 0.4 : 1}
                />
                {cell && (
                  <rect
                    x={cell.left}
                    y={-above + 1}
                    width={cell.width}
                    height={height - 2}
                    rx={9}
                    fill={fill}
                  />
                )}
              </g>
            );
          }),
        )}
      <g opacity=".65">
        {[0, 10, 20, 30, 40].map((y) => (
          <Fragment key={y}>{line(strip ? 0 : 1, y, width + 1, y, strip ? 2 : 1.1)}</Fragment>
        ))}
      </g>
      {strip !== 'continue' && !parts[0].from && line(1, 0, 1, 40, 1.8)}
      {strip !== 'continue' && glyph('clef', 15, 20)}
      {stave.showMeter && (
        <>
          {metre(top, 10, strip === 'continue' ? 20 : 39)}
          {metre(bottom, 30, (top.length === 2 ? 47 : 39) - (strip === 'continue' ? 19 : 0))}
        </>
      )}
      {parts.map(({ hands, feet, spans, layouts, from, complete, change, lead }, part) => {
        const last = layouts.at(-1)!;
        const end = last.start + last.width;
        function voice(layout: SystemBeat, i: number, foot: boolean) {
          const span = spans[foot ? 1 : 0][from + i];
          if (!span) return null;
          if (span === 2) {
            if (!hands || !feet) return glyph('rest2', layout.start, 20);
            const lowAccent = layout.steps[0].accents.some((a) => a.y > 25);
            return glyph('rest2', layout.start, foot ? (lowAccent ? 50 : 40) : 0);
          }
          return <Voice layout={layout} feet={foot} />;
        }
        // Standard engraving: never begin a new system with a one-bar repeat sign — restate
        // the pattern in bar 1 of the system, and centre `%` between the barlines.
        const repeat = part > 0 && repeats?.has(stave.ranges[part].bar) && !from && complete;
        const leftBarline = layouts[0].start - lead;
        return (
          <g key={part}>
            {change && metre(change.split('/')[0], 10, leftBarline + 21)}
            {change && metre(change.split('/')[1], 30, leftBarline + (change === '12/8' ? 29 : 21))}
            {complete &&
              line(strip ? end - 1.5 : end, 0, strip ? end - 1.5 : end, 40, strip ? 3 : 1.8)}
            {repeat && glyph('repeat1Bar', (leftBarline + end) / 2, 20)}
            {!repeat && !hands && !feet && glyph('rest1', (layouts[0].start + end) / 2 - 12, 10)}
            {!repeat &&
              layouts.map((layout, i) => {
                const box = selectBeat ? partBoxes[part]?.[i] : undefined;
                return (
                  <g key={i}>
                    {layout.steps.map(({ at, accents }) =>
                      accents.map(({ x, y }, j) => (
                        <Fragment key={`${at}-${j}`}>
                          {glyph(
                            'accent',
                            layout.start + layout.width * layout.place(at) + x,
                            y + 3.2,
                            0.68,
                          )}
                        </Fragment>
                      )),
                    )}
                    {hands && voice(layout, i, false)}
                    {feet && voice(layout, i, true)}
                    {selectBeat &&
                      box &&
                      (box.cells ?? [box]).map((target, cell) => (
                        <rect
                          key={cell}
                          x={target.left}
                          y={-above + 1}
                          width={target.width}
                          height={height - 2}
                          rx={9}
                          fill="transparent"
                          onClick={() => selectBeat(i, box.cells ? cell : undefined)}
                          style={{ cursor: 'pointer' }}
                        />
                      ))}
                  </g>
                );
              })}
          </g>
        );
      })}
    </svg>
  );
}

/** A shared vertical origin keeps all five staff lines continuous across the buttons. */
export const StripBar = memo(function StripBar({
  bar,
  meter,
  first,
  change,
}: {
  bar: DrumBeat[];
  meter: DrumMeter;
  first: boolean;
  change: boolean;
}) {
  const stave = {
    ranges: [{ bar: 0, from: 0, to: bar.length }],
    showMeter: first || change,
    width: 410,
  };
  const layout = computeSystem([bar], meter, stave, false, !first);
  return (
    <DrumSystem
      bars={[bar]}
      meter={meter}
      stave={stave}
      layout={layout}
      strip={first ? 'start' : 'continue'}
    />
  );
});

export const DrumScore = memo(function DrumScore({
  sheet,
  large = false,
  id,
  scale = 1,
  musicScale = 1,
  frameClassName,
  frameOverlay,
  onBar,
  selection,
}: {
  onBar?: (index: number) => void;
  selection?: [number, number];
  sheet: DrumSheet;
  large?: boolean;
  id?: string;
  /** Text-size multiplier from the chart or lyrics sheet. */
  scale?: number;
  /** Overall sheet-music scale factor (0.4–1.2). <= 1 scales width proportionally; > 1 enlarges notation within 100% width. */
  musicScale?: number;
  frameClassName?: string;
  frameOverlay?: ReactNode;
}) {
  const container = useRef<HTMLSpanElement>(null);
  const labelId = useId();
  // PillSheet measures its natural height immediately on showModal, before
  // ResizeObserver runs. Start with the preview's final inner width (780px
  // cap, page gutters, then 14px padding and 1px border on each side).
  const [width, setWidth] = useState(() =>
    large && typeof document !== 'undefined'
      ? Math.min(780, document.documentElement.clientWidth - 20) - 30
      : 320,
  );
  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    const measure = () => {
      // A changing pill width must not repaginate the score mid-animation.
      if (large && element.closest('[data-morphing="true"], [data-closing="true"]')) return;
      if (element.clientWidth) setWidth(element.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [large]);
  const clamped = Math.max(0.4, Math.min(1.2, musicScale));
  const widthFraction = large ? 1 : Math.min(1, clamped);
  const notationScale = large ? scale : scale * Math.max(1, clamped);
  const lines = scoreLines(sheet, width, large, notationScale);
  const systems = lines.map((stave, i) => {
    const meter = barMeter(sheet, stave.ranges[0].bar);
    if (!onBar) return <DrumSystem key={i} bars={sheet.bars} meter={meter} stave={stave} />;
    const layout = computeSystem(sheet.bars, meter, stave, false);
    return (
      <span
        key={i}
        className={styles.system}
        style={{ aspectRatio: `${layout.width + 2} / ${layout.height}` }}
      >
        <DrumSystem bars={sheet.bars} meter={meter} stave={stave} layout={layout} />
        {layout.parts.map(({ layouts, lead }, part) => {
          const { bar, from } = stave.ranges[part];
          const left = layouts[0].start - lead;
          const last = layouts.at(-1)!;
          return (
            <button
              type="button"
              key={bar}
              className={styles.target}
              aria-label={`${selection ? 'Select' : 'Edit'} bar ${bar + 1}${from ? ', beat ' + (from + 1) : ''}`}
              aria-describedby={labelId + i + '-' + bar}
              aria-pressed={selection ? bar >= selection[0] && bar <= selection[1] : undefined}
              style={{
                left: (left / layout.width) * 100 + '%',
                width: ((last.start + last.width - left) / layout.width) * 100 + '%',
              }}
              onClick={() => onBar(bar)}
            >
              <span>
                {bar + 1}
                {from ? ' …' : ''}
              </span>
              <span hidden id={labelId + i + '-' + bar}>
                {describeBar(sheet, bar)}
              </span>
            </button>
          );
        })}
      </span>
    );
  });
  return (
    <span
      ref={container}
      data-fit-on-open={large ? undefined : ''}
      className={large ? styles.large : styles.score}
      id={id}
      role={onBar ? 'group' : 'img'}
      aria-label={onBar ? 'Score bars' : describeScore(sheet)}
    >
      {onBar && <span className="sr-only" role="img" aria-label={describeScore(sheet)} />}
      {large ? (
        systems
      ) : (
        <span
          className={frameClassName ? `${styles.scaled} ${frameClassName}` : styles.scaled}
          style={widthFraction < 1 ? { width: `${widthFraction * 100}%` } : undefined}
        >
          {systems}
          {frameOverlay}
        </span>
      )}
    </span>
  );
});

/** A reference for the kit key, drawn with the same positions as the score. */
export function DrumKey() {
  return (
    <details className={styles.key}>
      <summary>Drum key</summary>
      <div>
        {[...DRUMS]
          .sort((a, b) => KIT[a].y - KIT[b].y)
          .map((drum: Drum) => (
            <span key={drum}>
              <svg
                width="38"
                height="42"
                viewBox="0 -20 54 80"
                aria-hidden="true"
                fill="currentColor"
              >
                {[0, 10, 20, 30, 40].map((y) => (
                  <Fragment key={y}>{line(0, y, 54, y)}</Fragment>
                ))}
                {heads([{ tick: 0, drum }], 27, isFoot(drum), false)}
              </svg>
              {KIT[drum].name}
            </span>
          ))}
      </div>
    </details>
  );
}
