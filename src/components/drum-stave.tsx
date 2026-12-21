import { Fragment, memo, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  beatLengths,
  barMeter,
  describeBar,
  describeScore,
  DRUMS,
  isFoot,
  headOf,
  hasGrace,
  signAt,
  passageAt,
  comparePoint,
  type Point,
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
  emphasis,
  footShift,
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
import { curve, GraceGroup } from './drum-curves';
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
  const owner = chord.find((h) => hasGrace(h.hit));
  const slurEnd =
    owner && owner.hit.mark === 'ghost'
      ? left - 2
      : Math.min(left + 5, x + (owner?.offset ?? 0) - 3);
  const graceX = left - 12;
  const slurClear =
    owner &&
    grace.length === 1 &&
    !chord.some(
      (h) => h !== owner && h.y > owner.y && h.y - owner.y < 14 && x + h.left < slurEnd + 5,
    );
  return (
    <>
      {grace.length > 0 && (
        <>
          <g transform={`translate(${graceX} 0)`}>
            <GraceGroup notes={grace} drag={owner?.hit.stroke === 'drag'} />
          </g>
          {slurClear && curve(graceX - 3, grace[0].y + 5, slurEnd, owner.y + 6, 4)}
        </>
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
        const space = KIT[hit.drum].y;
        const head = headOf(hit);
        const centre = x + offset;
        return (
          <g key={hit.drum}>
            {space <= -1 && line(centre - 10, -10, centre + 10, -10, 1.5)}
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
function voiceGeometry(layout: BeatLayout, feet: boolean, both: boolean, rolls: Point[]) {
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
      const lowTom = layout.beat.hits.some(
        (h) => h.tick === tick && KIT[h.drum].y >= 2.5 && !isFoot(h.drum),
      );
      const lowAccent = layout.steps.find((s) => s.at === at)?.accents.some((a) => a.y >= 25);
      if (lowTom || lowAccent) y = 51;
      if (lowAccent && lowTom) y = 61;
    }
    rests.set(at, y);
    edge = outer(edge, feet ? y + below : y - above);
  }
  const positions = runs.map((run) => {
    if (!run[0].hits.length) return { y: rests.get(run[0].at)!, accentY: 0, stateY: 0 };
    const extreme = outer(...run.flatMap((e) => e.hits.map((h) => KIT[h.drum].y * 10)));
    const roll = !feet && run.some((e) => rolls.some((p) => p.tick === e.tick));
    let y = extreme + dir * (stemLength(run, feet) + (roll ? 21 : 0));
    if (!feet)
      for (const e of run)
        for (const h of e.hits)
          if (hasGrace(h)) edge = Math.min(edge, KIT[h.graceFrom ?? h.drum].y * 10 - 21);
    for (const [at, centre] of rests) {
      if (at <= run[0].at || at >= run.at(-1)!.at) continue;
      // Leave room for hooks either side of an internal rest.
      const depth = run.some((e) => e.value === 32) ? 20 : 13;
      y = outer(y, centre + dir * (depth + 23));
    }
    // An isolated 32nd flag extends beyond the end of its stem.
    const tip = run.length === 1 && run[0].value === 32 ? y + dir * 9 : y;
    const stateY = outer(tip, feet ? 40 : 0) + dir * 9;
    const hatState = run.some((e) =>
      e.hits.some((h) => h.technique === 'bark' || h.technique === 'half-open'),
    );
    if (hatState) edge = outer(edge, stateY + dir * 6);
    const accentY = (hatState ? stateY + dir * 6 : outer(tip, feet ? 40 : 0)) + dir * 7;
    const accented = run.some((e) => e.hits.some((h) => emphasis(h)));
    edge = outer(edge, accented ? accentY + dir * 10 : tip);
    return { y, accentY, stateY };
  });
  const padding = dir * (edge - (feet ? 40 : 0)) + (tuplets.length ? 25 : 6);
  return { runs, positions, padding, numberY: edge + dir * 11 };
}

type SystemBeat = BeatLayout & { rolls: Point[]; geometry: ReturnType<typeof voiceGeometry>[] };

function Voice({ layout, feet }: { layout: SystemBeat; feet: boolean }) {
  const { beat, start, width, place } = layout;
  const { events, tuplets } = layout.voices[feet ? 1 : 0];
  const { runs, positions, numberY } = layout.geometry[feet ? 1 : 0];
  const dir = feet ? 1 : -1;
  const xAt = (at: number) => start + width * place(at);
  const music = [];
  for (const [index, run] of runs.entries()) {
    const { y, accentY, stateY } = positions[index];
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
    const shift = (i: number) =>
      feet ? footShift(beat.hits.filter((h) => h.tick === run[i].tick)) : 0;
    const stemX = (i: number) => xAt(run[i].at) + shift(i) - dir * 6;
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
          const x = xAt(at) + shift(i);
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
              {hits.every((h) => h.mark === hits[0].mark) &&
                emphasis(hits[0]) &&
                (hits[0].mark === 'marcato'
                  ? glyph(feet ? 'marcatoBelow' : 'marcato', x, accentY + dir * 2)
                  : glyph('accent', x, accentY + (feet ? 9 : 0)))}
              {hits.some((h) => h.technique === 'bark') && glyph('closed', x + 15, stateY, 0.76)}
              {hits.some((h) => h.technique === 'half-open') && glyph('half', x, stateY, 0.9)}
              {hits.some((h) => h.stroke === 'buzz') &&
                (hits.some((h) => ['mid', 'high', 'cowbell', 'ride', 'bell'].includes(h.drum)) ? (
                  <>
                    {line(x - 6, 15, x - 6, -4)}
                    {glyph('buzz', x - 6, 4, 0.82)}
                  </>
                ) : (
                  glyph('buzz', stem, 3, 0.84)
                ))}
              {!feet &&
                layout.rolls.some((p) => p.tick === event.tick) &&
                glyph('roll', stem, Math.min(...hits.map((h) => KIT[h.drum].y * 10)) - 16, 0.74)}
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
  sheet?: DrumSheet,
  offset = 0,
) {
  const [top] = meter.split('/');
  let currentMeter = meter;
  const parts = stave.ranges.map(({ bar, from, to, change }, index) => {
    if (change) currentMeter = change;
    const lengths = beatLengths(currentMeter);
    const beats = bars[bar];
    const indexBar = bar + offset;
    const passage = sheet && passageAt(sheet, indexBar);
    const opening = passage?.start === indexBar && !from;
    const closing = passage?.end === indexBar && to === beats.length ? passage : undefined;
    const lead =
      (opening ? 17 : 0) +
      staveLead(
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
    const layouts = measureBeats(
      { beats, lengths, bar: indexBar, expressions: sheet?.expressions },
      interactive,
    )
      .slice(from, to)
      .map((l, i) => {
        const rolls =
          sheet?.expressions
            ?.filter((e) => e.kind === 'swell' && e.at.bar === indexBar && e.at.beat === from + i)
            .map((e) => e.at) ?? [];
        return {
          ...l,
          rolls,
          geometry: [false, true].map((foot) => voiceGeometry(l, foot, hands && feet, rolls)),
        };
      });
    return {
      indexBar,
      opening,
      closing,
      hands,
      feet,
      spans,
      layouts,
      from,
      lead,
      change,
      complete: to === beats.length,
    };
  });
  const layouts = parts.flatMap((p) => p.layouts);
  const notesWidth = layouts.reduce((total, l) => total + l.width, 0);
  const overhead = parts.reduce((total, part) => total + part.lead + (part.closing ? 13 : 0), 0);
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
    if (part.closing) x += 13;
  }
  const cushion = interactive ? 6 : 0;
  const inkAbove =
    Math.max(
      12,
      ...parts.flatMap((p) => (p.hands ? p.layouts.map((l) => l.geometry[0].padding) : [])),
    ) + cushion;
  const inkBelow =
    Math.max(
      12,
      ...parts.flatMap((p) => (p.feet ? p.layouts.map((l) => l.geometry[1].padding) : [])),
    ) + cushion;
  const first = parts[0],
    last = parts.at(-1)!;
  const startPoint = { bar: first.indexBar, beat: first.from, tick: 0 };
  const finishPoint = { bar: last.indexBar, beat: last.from + last.layouts.length, tick: 0 };
  const expressions =
    sheet?.expressions?.filter(
      (e) =>
        comparePoint(e.at, finishPoint) < 0 &&
        comparePoint(e.kind === 'dynamic' ? e.at : e.end, startPoint) >= 0,
    ) ?? [];
  const hits = layouts.flatMap((l) => l.beat.hits);
  const sticking = hits.some((h) => h.hand);
  const choke = hits.some((h) => h.technique === 'choke');
  const labelY = -inkAbove - 7;
  const above =
    inkAbove +
    (sticking ? 15 : 0) +
    (choke ? 15 : 0) +
    (parts.some((p) => p.closing && p.closing.plays > 2) ? 16 : 0);
  const below = inkBelow + (expressions.some((e) => e.kind !== 'swell') ? 26 : 0);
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
  return {
    parts,
    width,
    above,
    height,
    partBoxes,
    labelY,
    sticking,
    expressions,
    startPoint,
    finishPoint,
  };
}

/** Exact beat highlight spans for an interactive DrumBar so external beat tabs align 1:1. */
export function computeBarLayout(
  bar: DrumBeat[],
  meter: DrumMeter,
  sheet?: DrumSheet,
  offset = 0,
): BarLayout {
  const stave = { ranges: [{ bar: 0, from: 0, to: bar.length }], showMeter: true, width: 0 };
  const computed = computeSystem([bar], meter, stave, true, false, sheet, offset);
  return {
    ...computed,
    viewBoxWidth: computed.width + 2,
    viewBoxHeight: computed.height,
    boxes: computed.partBoxes[0],
  };
}

type Selection = {
  sheet?: DrumSheet;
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
  sheet,
}: {
  strip?: 'start' | 'continue';
  bars: DrumBeat[][];
  meter: DrumMeter;
  stave: StaveLine;
  /** Whole bars drawn as a one-bar repeat sign (printed scores only). */
  repeats?: ReadonlySet<number>;
} & Selection) {
  const [top, bottom] = meter.split('/');
  const system = layout ?? computeSystem(bars, meter, stave, !!selectBeat, false, sheet);
  const { parts, width, above, height, partBoxes, labelY, sticking } = system;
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
      {parts.map(
        (
          { indexBar, opening, closing, hands, feet, spans, layouts, from, complete, change, lead },
          part,
        ) => {
          const last = layouts.at(-1)!;
          const end = last.start + last.width + (closing ? 13 : 0);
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
          const sign = sheet && signAt(sheet, indexBar);
          const pair =
            sign?.kind === 'two' &&
            parts.findIndex((p) => p.indexBar === sign.bar) > 0 &&
            [sign.bar, sign.bar + 1].every((i) =>
              parts.some((p) => p.indexBar === i && p.complete && !p.from),
            );
          const pairFirst = pair && sign?.bar === indexBar;
          const single =
            (part > 0 || strip || selectBeat) &&
            (repeats?.has(indexBar) || sign?.kind === 'one') &&
            !from &&
            complete;
          const repeat = pair || single;
          const leftBarline = layouts[0].start - lead;
          const join = !!parts[part - 1]?.closing && !change;
          const openX =
            leftBarline +
            (change
              ? change === '12/8'
                ? 65
                : 47
              : !part
                ? strip === 'continue'
                  ? stave.showMeter
                    ? 34
                    : 0
                  : stave.showMeter
                    ? top.length === 2
                      ? 68
                      : 53
                    : 23
                : 0) +
            (join ? -2 : 3);
          return (
            <g key={part}>
              {change && metre(change.split('/')[0], 10, leftBarline + 21)}
              {change &&
                metre(change.split('/')[1], 30, leftBarline + (change === '12/8' ? 29 : 21))}
              {opening && (
                <>
                  {!join && line(openX, 0, openX, 40, 4)}
                  {line(openX + 5.5, 0, openX + 5.5, 40)}
                  {glyph('repeatDots', openX + 11, 20)}
                </>
              )}
              {closing ? (
                <>
                  {line(end - 2, 0, end - 2, 40, 4)}
                  {line(end - 7.5, 0, end - 7.5, 40)}
                  {glyph('repeatDots', end - 13, 20)}
                  {closing.plays > 2 &&
                    [...(closing.plays + '×')]
                      .reverse()
                      .map((c, i) => (
                        <Fragment key={i}>
                          {glyph(
                            ('label' + c) as keyof typeof symbols,
                            end - 7 - 8 * i,
                            -above + 8,
                          )}
                        </Fragment>
                      ))}
                </>
              ) : (
                complete &&
                !pairFirst &&
                !(parts[part + 1]?.opening && !parts[part + 1]?.change) &&
                line(strip ? end - 1.5 : end, 0, strip ? end - 1.5 : end, 40, strip ? 3 : 1.8)
              )}
              {pairFirst && glyph('repeat2Bars', end, 20)}
              {single &&
                glyph(
                  'repeat1Bar',
                  (leftBarline + (part || strip === 'continue' ? 0 : lead - 20) + end) / 2,
                  20,
                )}
              {!repeat && !hands && !feet && glyph('rest1', (layouts[0].start + end) / 2 - 12, 10)}
              {!repeat &&
                layouts.map((layout, i) => {
                  const box = selectBeat ? partBoxes[part]?.[i] : undefined;
                  return (
                    <g key={i}>
                      {layout.steps.map(({ at, accents }) =>
                        accents.map(({ x, y, symbol }, j) => (
                          <Fragment key={`${at}-${j}`}>
                            {glyph(
                              symbol ?? 'accent',
                              layout.start + layout.width * layout.place(at) + x,
                              y + (symbol ? 0 : 3.2),
                              0.68,
                            )}
                          </Fragment>
                        )),
                      )}
                      {layout.beat.hits.map((h) => {
                        const at =
                          layout.steps.find((s) => Math.round(s.at) === h.tick)?.at ?? h.tick;
                        const x = layout.start + layout.width * layout.place(at);
                        const group = layout.beat.hits.filter(
                          (other) => other.tick === h.tick && other.hand,
                        );
                        return (
                          <Fragment key={h.drum + h.tick}>
                            {h.hand &&
                              glyph(
                                h.hand === 'R' ? 'labelR' : 'labelL',
                                x + (group.indexOf(h) - (group.length - 1) / 2) * 10,
                                labelY,
                                0.88,
                              )}
                            {h.technique === 'choke' &&
                              glyph('labelchoke', x, labelY - (sticking ? 15 : 0), 0.86)}
                          </Fragment>
                        );
                      })}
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
        },
      )}
      {expressionShapes(system)}
    </svg>
  );
}

/** A shared vertical origin keeps all five staff lines continuous across the buttons. */
export const StripBar = memo(function StripBar({
  bar,
  meter,
  first,
  change,
  sheet,
  index,
}: {
  sheet: DrumSheet;
  index: number;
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
  const layout = computeSystem([bar], meter, stave, false, !first, sheet, index);
  return (
    <DrumSystem
      sheet={sheet}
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
    if (!onBar)
      return <DrumSystem key={i} sheet={sheet} bars={sheet.bars} meter={meter} stave={stave} />;
    const layout = computeSystem(sheet.bars, meter, stave, false, false, sheet);
    return (
      <span
        key={i}
        className={styles.system}
        style={{ aspectRatio: `${layout.width + 2} / ${layout.height}` }}
      >
        <DrumSystem sheet={sheet} bars={sheet.bars} meter={meter} stave={stave} layout={layout} />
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

function expressionShapes(system: ReturnType<typeof computeSystem>) {
  const { parts, width, height, above, expressions, startPoint, finishPoint } = system;
  function position(p: Point) {
    const part = parts.find((b) => b.indexBar === p.bar);
    const l = part?.layouts[p.beat - part.from];
    if (!l) return;
    const at = l.steps.find((s) => Math.round(s.at) === p.tick)?.at ?? p.tick;
    return {
      x: l.start + l.width * l.place(at),
      hits: l.beat.hits.filter((h) => h.tick === p.tick && !isFoot(h.drum)),
    };
  }
  const baseline = height - above - 13;
  const dynamic = (p: Point) =>
    expressions.some((e) => e.kind === 'dynamic' && !comparePoint(e.at, p));
  return expressions.map((e, i) => {
    const a = comparePoint(e.at, startPoint) < 0 ? undefined : position(e.at);
    if (e.kind === 'dynamic')
      return a && <Fragment key={i}>{glyph(e.value, a.x, baseline, 0.71)}</Fragment>;
    const b = comparePoint(e.end, finishPoint) >= 0 ? undefined : position(e.end);
    const start = a?.x ?? parts[0].layouts[0].start - 16;
    const end = b?.x ?? width - 2;
    if (e.kind === 'swell') {
      const y = KIT[e.drum].y * 10;
      // A tie below a single cymbal is clear only when intervening rests,
      // beams and lower heads leave that corridor free.
      const between = parts
        .flatMap((p) => p.layouts)
        .filter((l) => l.start > start && l.start < end);
      const upper =
        !a ||
        !b ||
        between.length > 0 ||
        [a, b].some((p) => p?.hits.some((h) => KIT[h.drum].y * 10 > y));
      const dir = upper ? -1 : 1;
      const offset = (p: typeof a) =>
        p ? (chordLayout(p.hits, false).find((n) => n.hit.drum === e.drum)?.offset ?? 0) : 0;
      const x1 = start + offset(a) + (a ? (upper ? 9 : 4) : 0),
        x2 = end + offset(b) - (b ? 5 : 0);
      const level = y + dir * 7;
      return (
        <g key={i}>
          {curve(
            x1,
            level + (a ? 0 : dir * 4),
            x2,
            level + (b ? 0 : dir * 4),
            dir * Math.min(upper ? 19 : 9, Math.max(3, (x2 - x1) / 7)),
          )}
        </g>
      );
    }
    const x1 = a ? start + (dynamic(e.at) ? 14 : 2) : parts[0].layouts[0].start - parts[0].lead + 2,
      x2 = end - (b && dynamic(e.end) ? 14 : 2);
    const left = a ? (e.kind === 'crescendo' ? 0 : 5) : 2.5;
    const right = b ? (e.kind === 'crescendo' ? 5 : 0) : 2.5;
    // Stop on either side of an intervening written dynamic.
    const gaps = expressions
      .flatMap((other) => (other.kind === 'dynamic' ? [position(other.at)?.x] : []))
      .filter((x): x is number => x !== undefined && x > x1 && x < x2)
      .sort((a, b) => a - b);
    const aperture = (x: number) => left + ((right - left) * (x - x1)) / (x2 - x1);
    return (
      <g key={i}>
        {[-1, 1].map((d) => (
          <Fragment key={d}>
            {[x1, ...gaps.map((x) => x + 13)].map((x, j) => {
              const to = gaps[j] !== undefined ? gaps[j] - 13 : x2;
              return (
                to > x && (
                  <Fragment key={j}>
                    {line(x, baseline + d * aperture(x), to, baseline + d * aperture(to), 1.35)}
                  </Fragment>
                )
              );
            })}
          </Fragment>
        ))}
      </g>
    );
  });
}
