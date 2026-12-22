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
  emptyBar,
  passageAt,
  comparePoint,
  type Point,
  type Expression,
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
  SIGN_SPAN,
  staveLead,
  stemLength,
  type StaveLine,
} from '@/lib/drum-notation';
import { curve, graceSlur, GraceGroup } from './drum-curves';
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

function heads(
  hits: DrumHit[],
  x: number,
  feet: boolean,
  dotted: boolean,
  beat?: DrumBeat,
  marks?: { buzzY?: number; rollY?: number },
) {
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
  const graceX = left - 12;
  const feetHere =
    feet || !owner
      ? []
      : (beat?.hits.filter((h) => isFoot(h.drum) && h.tick === owner?.hit.tick) ?? []);
  return (
    <>
      {grace.length > 0 && (
        <>
          <g transform={`translate(${graceX} 0)`}>
            <GraceGroup notes={grace} drag={owner?.hit.stroke === 'drag'} />
          </g>
          {owner &&
            grace.length === 1 &&
            graceSlur({
              stem: graceX,
              source: grace[0].y,
              x: x + owner.offset,
              y: owner.y,
              rising: grace[0].y - owner.y >= 10,
              ghost: owner.hit.mark === 'ghost',
              drag: owner.hit.stroke === 'drag',
              blocked: (px, py) =>
                (!feet && px >= x + 5 && py < bottom) ||
                (Math.abs(px - x - 6) < 6 &&
                  ((marks?.buzzY !== undefined && Math.abs(py - marks.buzzY) < 6) ||
                    (marks?.rollY !== undefined && Math.abs(py - marks.rollY) < 11))) ||
                chord.some(
                  (h) =>
                    h !== owner &&
                    px >= x + h.left - 1 &&
                    px <= x + h.right + 1 &&
                    Math.abs(py - h.y) < (h.hit.mark === 'ghost' ? 9 : 6.5),
                ) ||
                feetHere.some(
                  (h) => px >= x - 14 && py > KIT[h.drum].y * 10 - (h.mark === 'ghost' ? 9 : 7),
                ) ||
                (owner.y <= -10 && px >= x + owner.offset - 11 && Math.abs(py + 10) < 2),
            })}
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

function footRest(layout: BeatLayout, at: number, above: number, normal: number) {
  const step = layout.steps.find((s) => s.at === at)!;
  let bottom = -Infinity;
  for (const h of step.hands) {
    bottom = Math.max(bottom, KIT[h.drum].y * 10 + (h.mark === 'ghost' ? 8 : 6));
    if (hasGrace(h))
      bottom = Math.max(bottom, KIT[h.graceFrom ?? h.drum].y * 10 + 11, KIT[h.drum].y * 10 + 14);
  }
  return Math.max(normal, Math.max(bottom, ...step.accents.map((a) => a.y + 5)) + above + 4);
}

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
  for (const { at, hits, value } of events) {
    if (hits.length) continue;
    const [above, below] = restBounds[value];
    let y = both ? (feet ? 41 : 0) : 20;
    if (both && feet) y = footRest(layout, at, above, y);
    rests.set(at, y);
    edge = outer(edge, feet ? y + below : y - above);
  }
  const positions = runs.map((run) => {
    if (!run[0].hits.length) return { y: rests.get(run[0].at)!, accentY: 0, stateY: 0 };
    const extreme = outer(...run.flatMap((e) => e.hits.map((h) => KIT[h.drum].y * 10)));
    let y = extreme + dir * stemLength(run, feet);
    if (!feet) {
      // Clear the lowest beam or the tail of an isolated Leland flag.
      const depth =
        run.length === 1
          ? run[0].value === 4
            ? 4
            : 33
          : run.some((e) => e.value === 32)
            ? 20
            : run.some((e) => e.value === 16)
              ? 12.5
              : 5;
      for (const e of run) {
        const { buzzY, rollY } = layout.steps.find((s) => s.at === e.at)!;
        if (buzzY !== undefined) y = Math.min(y, buzzY - 6 - depth);
        if (rollY !== undefined) y = Math.min(y, rollY - 11 - depth);
        for (const h of e.hits)
          if (hasGrace(h)) edge = Math.min(edge, KIT[h.graceFrom ?? h.drum].y * 10 - 25);
      }
    }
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

type SystemBeat = BeatLayout & { geometry: ReturnType<typeof voiceGeometry>[] };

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
    const stemX = (i: number) =>
      xAt(run[i].at) -
      dir * 6 +
      (feet ? footShift(beat.hits.filter((h) => h.tick === run[i].tick)) : 0);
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
              let end = stemX(to ?? from);
              if (side) {
                const neighbour = stemX(from + side);
                end += side * Math.min(10, Math.abs(neighbour - end) * 0.4);
              }
              return <Fragment key={`${level}-${from}`}>{line(x, y, end, y, 5)}</Fragment>;
            })}
          </>
        )}
        {run.map(({ hits, value, dotted, at }, i) => {
          const stem = stemX(i);
          const x = stem + dir * 6;
          const step = feet ? undefined : layout.steps.find((s) => s.at === at);
          const inner = hits[feet ? 0 : hits.length - 1];
          const head = headOf(inner);
          const stemBase =
            KIT[inner.drum].y * 10 +
            dir *
              (head === 'cross'
                ? 4
                : head === 'open' || head === 'diamond'
                  ? 0
                  : head === 'triangle'
                    ? -4.8
                    : 1.6);
          return (
            <g key={at}>
              {line(stem, stemBase, stem, beamY)}
              {!beamed &&
                value !== 4 &&
                glyph(`${feet ? 'down' : 'up'}${value}`, stem - 0.55, beamY)}
              {heads(hits, x, feet, dotted, beat, step)}
              {hits.every((h) => h.mark === hits[0].mark) &&
                emphasis(hits[0]) &&
                (hits[0].mark === 'marcato'
                  ? glyph(feet ? 'marcatoBelow' : 'marcato', x, accentY + dir * 2)
                  : glyph('accent', x, accentY + (feet ? 9 : 0)))}
              {hits.some((h) => h.technique === 'bark') && glyph('closed', x + 15, stateY, 0.76)}
              {hits.some((h) => h.technique === 'half-open') && glyph('half', x, stateY, 0.9)}
              {step?.buzzY !== undefined && glyph('buzz', stem, step.buzzY, 0.7)}
              {step?.rollY !== undefined && glyph('roll', stem, step.rollY, 0.74)}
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

type MusicPart = { indexBar: number; from: number; layouts: SystemBeat[] };
function anchor(parts: MusicPart[], p: Point) {
  const part = parts.find((b) => b.indexBar === p.bar);
  const l = part?.layouts[p.beat - part.from];
  if (!l) return;
  const step = l.steps.find((s) => Math.round(s.at) === p.tick);
  return { x: l.start + l.width * l.place(step?.at ?? p.tick), hands: step?.hands ?? [] };
}

// Plan ties after horizontal justification but before measuring the margins.
// A solo pair can use the head side. Across intervening music take a high
// arc with short shoulders so even the first intervening stem clears it.
function swellTie(parts: MusicPart[], width: number, e: Extract<Expression, { kind: 'swell' }>) {
  const a = anchor(parts, e.at),
    b = anchor(parts, e.end);
  const y = KIT[e.drum].y * 10;
  function endpoint(p: typeof a) {
    if (!p) return;
    const head = chordLayout(p.hands, false).find((h) => h.hit.drum === e.drum);
    if (head) return p.x + head.offset;
  }
  const start = endpoint(a) ?? parts[0].layouts[0].start - 16,
    end = endpoint(b) ?? width - 3;
  const inside = (x: number) => x > (a?.x ?? start) && x < (b?.x ?? end);
  let clearance = Infinity;
  let leftTip = y - 7,
    rightTip = y - 7;
  const higher = (h: DrumHit) => KIT[h.drum].y * 10 <= y && !hasGrace(h);
  let lower = !!a && !!b && [a, b].every((p) => p.hands.every(higher));
  for (const part of parts)
    for (const l of part.layouts) {
      const { runs, positions } = l.geometry[0];
      for (const [i, run] of runs.entries()) {
        const xs = run.map((r) => l.start + l.width * l.place(r.at));
        const top = -l.geometry[0].padding;
        // If a beam extends into the tie, both its stem and its entire
        // horizontal span are obstacles, including at the endpoint itself.
        if (a && xs.includes(a.x) && xs.at(-1)! > a.x) leftTip = Math.min(leftTip, top);
        if (b && xs.includes(b.x) && xs[0] < b.x) rightTip = Math.min(rightTip, top);
        for (const [j, r] of run.entries()) {
          if (!inside(xs[j])) continue;
          if (!r.hits.length || !r.hits.every(higher)) lower = false;
          clearance = Math.min(
            clearance,
            r.hits.length ? top : positions[i].y - restBounds[r.value][0] - 5,
          );
        }
      }
    }
  if (lower)
    return {
      top: y,
      shape: curve(start + 4, y + 7, end - 5, y + 7, Math.min(9, (end - start) / 7)),
    };
  const left = start + (a ? 12 : 0),
    right = b ? Math.min(end - 6, b.x + 2) : end;
  const peak = Math.min(
    leftTip - 7,
    rightTip - 7,
    clearance,
    y - 10 - Math.min(14, (right - left) / 7),
  );
  const shoulder = Math.min(26, (right - left) * 0.29);
  const from = a ? leftTip : peak + 3,
    to = b ? rightTip : peak + 3;
  // Two joined cubics keep a smooth, tapered edge over long holds.
  const mid = (left + right) / 2;
  const side = (x: number, tip: number, h: number, dx: number, reverse = false) => {
    const near = `${x + dx * 0.36} ${h + (tip - h) * 0.22}`,
      far = `${x + dx} ${h}`;
    return reverse ? `C${far} ${near} ${x} ${tip}` : `C${near} ${far} ${mid} ${h}`;
  };
  const d = [
    `M${left} ${from}`,
    side(left, from, peak, shoulder),
    side(right, to, peak, -shoulder, true),
    side(right, to, peak - 1.6, -shoulder),
    side(left, from, peak - 1.6, shoulder, true),
    'Z',
  ].join(' ');
  return { top: peak - 3, shape: <path d={d} /> };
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
    const indexBar = bar + offset;
    const sign = sheet && signAt(sheet, indexBar);
    const linked = sign && sign.kind !== 'written' && !from && to === bars[bar].length;
    const beats = linked ? emptyBar(currentMeter) : bars[bar];
    const passage = sheet && passageAt(sheet, indexBar);
    const opening = passage?.start === indexBar && !from;
    const closing = passage?.end === indexBar && to === beats.length ? passage : undefined;
    // Width of the clef/metre alone, independent of a written first
    // note's grace group. Joined filmstrip cells omit the clef.
    const prefix = change
      ? change === '12/8'
        ? 65
        : 47
      : index
        ? 0
        : stave.showMeter
          ? (top.length === 2 ? 68 : 53) - (joined ? 19 : 0)
          : joined
            ? 0
            : 23;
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
      .map((l) => ({
        ...l,
        width: linked ? SIGN_SPAN / beats.length : l.width,
        geometry: [false, true].map((foot) => voiceGeometry(l, foot, hands && feet)),
      }));
    return {
      indexBar,
      prefix,
      sign: linked ? sign : undefined,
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
  const ties = expressions.flatMap((e) => (e.kind === 'swell' ? [swellTie(parts, width, e)] : []));
  const cushion = interactive ? 6 : 0;
  const inkAbove =
    Math.max(
      14,
      ...ties.map((t) => -t.top),
      ...parts.flatMap((p) => (p.hands ? p.layouts.map((l) => l.geometry[0].padding) : [])),
    ) + cushion;
  const inkBelow =
    Math.max(
      12,
      ...parts.flatMap((p) => (p.feet ? p.layouts.map((l) => l.geometry[1].padding) : [])),
    ) + cushion;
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
    finishPoint: last.complete ? { bar: last.indexBar + 1, beat: 0, tick: 0 } : finishPoint,
    ties,
    time: (p: Point) => {
      const lengths = beatLengths(sheet ? barMeter(sheet, p.bar) : meter);
      return p.bar + (p.beat + p.tick / (lengths[p.beat] ?? 1)) / lengths.length;
    },
  };
}

// The preview and filmstrip both need the whole pair to place its shared sign.
function editorBars(bar: DrumBeat[], sheet: DrumSheet | undefined, index: number) {
  const sign = sheet && signAt(sheet, index);
  const offset = sign?.bar ?? index;
  const bars = sheet && sign?.kind === 'two' ? sheet.bars.slice(offset, offset + 2) : [bar];
  const ranges = bars.map((beats, i) => ({ bar: i, from: 0, to: beats.length }));
  return { bars, offset, ranges, linked: sign && sign.kind !== 'written' };
}

/** Exact beat highlight spans for an interactive DrumBar so external beat tabs align 1:1. */
export function computeBarLayout(
  bar: DrumBeat[],
  meter: DrumMeter,
  sheet?: DrumSheet,
  offset = 0,
): BarLayout {
  const group = editorBars(bar, sheet, offset);
  const stave = { ranges: group.ranges, showMeter: true, width: group.linked ? 320 : 0 };
  const computed = computeSystem(group.bars, meter, stave, true, false, sheet, group.offset);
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
  /** A run of selected beats, first to last, drawn as one highlight in place of `active`. */
  activeRange?: readonly [number, number];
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
  stripHalf,
  bars,
  meter,
  stave,
  active,
  activeCell,
  activeRange,
  selectBeat,
  layout,
  repeats,
  numberAll,
  sheet,
}: {
  strip?: 'start' | 'continue';
  stripHalf?: 0 | 1;
  bars: DrumBeat[][];
  meter: DrumMeter;
  stave: StaveLine;
  /** Whole bars drawn as a one-bar repeat sign (printed scores only). */
  repeats?: ReadonlySet<number>;
  numberAll?: boolean;
} & Selection) {
  const [top, bottom] = meter.split('/');
  const system = layout ?? computeSystem(bars, meter, stave, !!selectBeat, false, sheet);
  const { parts, width, above, height, partBoxes, labelY, sticking } = system;
  // Closing dots can make a paired sign's second cell slightly wider.
  const seam = stripHalf === undefined ? 0 : parts[1].layouts[0].start - parts[1].lead;
  return (
    <svg
      className={styles.bar}
      viewBox={
        stripHalf !== undefined
          ? `${stripHalf ? seam : 0} -96 ${stripHalf ? width - seam : seam} 232`
          : strip
            ? `0 -96 ${width} 232`
            : `0 ${-above} ${width + 2} ${height}`
      }
      aria-hidden="true"
      fill="currentColor"
    >
      {selectBeat &&
        partBoxes.map((boxes, part) =>
          boxes.map((box, i) => {
            const fill = 'var(--hl-fill, var(--selection-fill, #1b1b20))';
            if (activeRange) {
              if (activeRange[0] !== i) return null;
              const last = boxes[activeRange[1]];
              return (
                <rect
                  key={`${part}-range`}
                  x={box.left}
                  y={-above + 1}
                  width={last.left + last.width - box.left}
                  height={height - 2}
                  rx={9}
                  fill={fill}
                  stroke="var(--hl-ink, currentColor)"
                  strokeOpacity={0.4}
                />
              );
            }
            if (active !== i) return null;
            const cell = box.cells?.[activeCell ?? 0];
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
              return glyph('rest2', layout.start, foot ? footRest(layout, 0, 6, 40) : 0);
            }
            return <Voice layout={layout} feet={foot} />;
          }
          // Only automatic print shortening restates the pattern at a line break.
          const sign = parts[part].sign;
          const pair = sign?.kind === 'two';
          const pairFirst = pair && sign.bar === indexBar;
          const singleX = singleRepeatX(parts[part], part, repeats);
          const repeat = pair || singleX !== undefined;
          const leftBarline = layouts[0].start - lead;
          const join = !!parts[part - 1]?.closing && !change;
          const openX = leftBarline + parts[part].prefix + (join ? -2 : 3);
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
                !(parts[part + 1]?.opening && !parts[part + 1]?.change) &&
                line(strip ? end - 1.5 : end, 0, strip ? end - 1.5 : end, 40, strip ? 3 : 1.8)
              )}
              {pairFirst && (
                <>
                  {glyph('repeat2Bars', end, 20)}
                  {!numberAll && glyph('label2', end, -8)}
                </>
              )}
              {singleX !== undefined && glyph('repeat1Bar', singleX, 20)}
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
                              layout.beat.hits.find(
                                (n) => n.tick === h.tick && n.technique === 'choke',
                              ) === h &&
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

// A deliberate sign survives at the start of a system. Only automatic
// shortening restates the music. Print counts use the same optical centre.
export function singleRepeatX(
  part: ReturnType<typeof computeSystem>['parts'][number],
  index: number,
  repeats?: ReadonlySet<number>,
) {
  if (
    part.sign?.kind !== 'one' &&
    !(index > 0 && repeats?.has(part.indexBar) && !part.from && part.complete)
  )
    return;
  const left = part.layouts[0].start - part.lead + part.prefix;
  const last = part.layouts.at(-1)!;
  const right = last.start + last.width - (part.closing ? 3 : 0);
  return (left + right) / 2;
}

/** A shared vertical origin keeps all five staff lines continuous across the buttons. */
export const StripBar = memo(
  function StripBar({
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
    const { bars, offset, ranges } = editorBars(bar, sheet, index);
    const stave = { ranges, showMeter: first || change, width: 410 * bars.length };
    const layout = computeSystem(bars, meter, stave, false, !first, sheet, offset);
    return (
      <DrumSystem
        sheet={sheet}
        bars={bars}
        stripHalf={bars.length === 2 ? (index === offset ? 0 : 1) : undefined}
        meter={meter}
        stave={stave}
        layout={layout}
        strip={first ? 'start' : 'continue'}
      />
    );
  },
  // The editor copies the sheet envelope on every tap. Unchanged measures
  // retain their beat arrays and neighbours' directions are immaterial.
  (a, b) =>
    a.index === b.index &&
    a.bar === b.bar &&
    a.meter === b.meter &&
    a.first === b.first &&
    a.change === b.change &&
    signAt(a.sheet, a.index) === signAt(b.sheet, b.index) &&
    passageAt(a.sheet, a.index) === passageAt(b.sheet, b.index) &&
    sameDirections(a.sheet, b.sheet, a.index),
);
function sameDirections(a: DrumSheet, b: DrumSheet, i: number) {
  // The taper of a continued hairpin depends on the metre at each end.
  if (a.meters !== b.meters && b.expressions?.length) return false;
  if (a.expressions === b.expressions) return true;
  const touching = (s: DrumSheet) =>
    s.expressions?.filter((e) => e.at.bar <= i && (e.kind === 'dynamic' ? e.at : e.end).bar >= i) ??
    [];
  const left = touching(a),
    right = touching(b);
  return left.length === right.length && left.every((e, n) => e === right[n]);
}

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
  /** The score's own size (0.4–1.2). Smaller fits more bars on each line; larger wraps sooner. */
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
  const lines = scoreLines(sheet, width, large, scale, clamped);
  // The frame hugs the widest line, and a short final line sits within it.
  const widthFraction = Math.max(...lines.map((l) => l.share ?? 1));
  const systems = lines.map((stave, i) => {
    const meter = barMeter(sheet, stave.ranges[0].bar);
    if (!onBar) {
      const share = (stave.share ?? 1) / widthFraction;
      return (
        <span
          key={i}
          className={styles.line}
          style={share < 1 ? { width: `${share * 100}%` } : undefined}
        >
          <DrumSystem sheet={sheet} bars={sheet.bars} meter={meter} stave={stave} />
        </span>
      );
    }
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
                viewBox="0 -23 54 86"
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
  const position = (p: Point) => anchor(parts, p);
  const baseline = height - above - 13;
  const dynamic = (p: Point) =>
    expressions.some((e) => e.kind === 'dynamic' && !comparePoint(e.at, p));
  return (
    <>
      {system.ties.map((tie, i) => (
        <Fragment key={i}>{tie.shape}</Fragment>
      ))}
      {expressions.map((e, i) => {
        if (e.kind === 'swell') return null;
        const a = comparePoint(e.at, startPoint) < 0 ? undefined : position(e.at);
        if (e.kind === 'dynamic')
          return a && <Fragment key={i}>{glyph(e.value, a.x, baseline, 0.71)}</Fragment>;
        // If the destination is the next downbeat close the wedge at the
        // preceding system's edge, leaving the new clef and dynamic clear.
        if (!comparePoint(e.end, startPoint)) return null;
        const b = position(e.end);
        const x1 = a ? a.x + (dynamic(e.at) ? 14 : 2) : parts[0].layouts[0].start - 14;
        const x2 = b ? b.x - (dynamic(e.end) ? 14 : 2) : width - 4;
        const progress = system.time;
        const spread = (p: Point) => {
          const fraction = (progress(p) - progress(e.at)) / (progress(e.end) - progress(e.at));
          return 5 * (e.kind === 'crescendo' ? fraction : 1 - fraction);
        };
        const left = spread(a ? e.at : startPoint);
        const right = spread(b ? e.end : finishPoint);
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
      })}
    </>
  );
}
