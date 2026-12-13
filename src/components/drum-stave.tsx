import { Fragment, memo, useLayoutEffect, useRef, useState } from 'react';
import {
  beatLengths,
  describeScore,
  DRUMS,
  isFoot,
  KIT,
  type Drum,
  type DrumBeat,
  type DrumHit,
  type DrumMeter,
  type DrumSheet,
} from '@/lib/drums';
import {
  beamRuns,
  beatVisualSpan,
  chordLayout,
  graceChord,
  GRACE_SPACE,
  spellBeat,
  measureWidths,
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
  // An accent above the stem would imply the whole chord. A partial accent
  // sits beside the specific instrument, clear of displaced heads.
  const partial = hits.some((h) => h.mark !== 'accent');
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
            {partial &&
              hit.mark === 'accent' &&
              glyph('accent', left - 7 - (grace.length ? GRACE_SPACE : 0), y + 3.4, 0.68)}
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

type BeatLayout = { beat: DrumBeat; start: number; width: number; length: number };
function Voice({ layout, feet, both }: { layout: BeatLayout; feet: boolean; both: boolean }) {
  const { beat, start, width, length } = layout;
  const { events, tuplet } = spellBeat(beat, length, feet);
  const dir = feet ? 1 : -1;
  const xAt = (tick: number) => start + (width * tick) / length;
  const outer = feet ? Math.max : Math.min;
  let edge = feet ? 48 : -8;
  const music = [];
  for (const [index, run] of beamRuns(events).entries()) {
    if (!run[0].hits.length) {
      const { tick, value, dotted } = run[0];
      const lowTom = beat.hits.some((h) => h.tick === tick && h.drum === 'floor');
      const y = both ? (feet ? (lowTom ? 51 : 41) : 0) : 20;
      const x = xAt(tick);
      music.push(
        <g key={index}>
          {glyph(`rest${value}`, x, y)}
          {dotted && <circle cx={x + 10} cy={y - 4} r={1.65} />}
        </g>,
      );
      continue;
    }
    const beamed = run.length > 1;
    const overRest = events.some(
      (e) => !e.hits.length && e.tick > run[0].tick && e.tick < run.at(-1)!.tick,
    );
    const extreme = outer(...run.flatMap((e) => e.hits.map((h) => KIT[h.drum].y * 10)));
    const beamY = outer(
      extreme + dir * stemLength(run, feet),
      overRest ? (feet ? 77 : -27) : extreme,
    );

    const stemX = (i: number) => xAt(run[i].tick) - dir * 6;
    const accentY = outer(beamY, feet ? 40 : 0) + dir * 6;
    edge = outer(
      edge,
      run.some((e) => e.hits.some((h) => h.mark === 'accent')) ? accentY + dir * 10 : beamY,
    );
    music.push(
      <g key={index}>
        {beamed &&
          line(
            stemX(0) - 0.6,
            beamY - dir * 2.5,
            stemX(run.length - 1) + 0.6,
            beamY - dir * 2.5,
            5,
          )}
        {run.map((event, i) => {
          const { hits, value, dotted, tick } = event;
          const x = xAt(tick);
          const stem = stemX(i);
          const inner = hits[feet ? 0 : hits.length - 1];
          const head = KIT[inner.drum];
          const stemBase =
            head.y * 10 + dir * (head.head === 'cross' ? 4 : head.head === 'open' ? 0 : 1.6);
          const duration = tuplet === 6 ? 8 : 12;
          const nextSixteenth = run[i + 1]?.value === 16 && run[i + 1].tick === tick + duration;
          const previousSixteenth = run[i - 1]?.value === 16 && run[i - 1].tick === tick - duration;
          const isolated = !previousSixteenth && !nextSixteenth;
          const partialEnd = nextSixteenth ? stemX(i + 1) : stem + (i === 0 ? 10 : -10);
          return (
            <g key={tick}>
              {line(stem, stemBase, stem, beamY)}
              {!beamed &&
                value !== 4 &&
                glyph(`${feet ? 'down' : 'up'}${value}`, stem - 0.55, beamY)}
              {beamed &&
                value === 16 &&
                (nextSixteenth || isolated) &&
                line(stem, beamY - dir * 10, partialEnd, beamY - dir * 10, 5)}
              {heads(hits, x, feet, dotted, beat)}
              {hits.every((h) => h.mark === 'accent') &&
                glyph('accent', x, accentY + (feet ? 9 : 0))}
            </g>
          );
        })}
      </g>,
    );
  }
  const middle = (start + xAt(events.at(-1)!.tick)) / 2;
  const bracket = events.some((e) => !e.hits.length || e.value === 4);
  const y = edge + dir * 11;
  return (
    <g>
      {music}
      {tuplet !== 0 && (
        <>
          {bracket && (
            <path
              d={`M${start - 6} ${y - dir * 5}v${dir * 5}H${middle - 10}M${middle + 10} ${y}H${xAt(events.at(-1)!.tick) + 6}v${-dir * 5}`}
              stroke="currentColor"
              fill="none"
            />
          )}
          {glyph(`t${tuplet}`, middle, y + 6, 0.87)}
        </>
      )}
    </g>
  );
}

type BeatBox = { left: number; width: number };
export type BarLayout = ReturnType<typeof computeSystem> & {
  viewBoxWidth: number;
  viewBoxHeight: number;
  boxes: BeatBox[];
};

function computeSystem(
  bars: DrumBeat[][],
  meter: DrumMeter,
  stave: StaveLine,
  interactive: boolean,
) {
  const lengths = beatLengths(meter);
  const [top] = meter.split('/');
  const parts = stave.ranges.map(({ bar, from, to }, index) => {
    const beats = bars[bar];
    const lead = staveLead(beats[from], index ? 'barline' : stave.showMeter ? meter : 'clef');
    const hits = beats.flatMap((b) => b.hits);
    const hands = hits.some((h) => !isFoot(h.drum));
    const feet = hits.some((h) => isFoot(h.drum));
    const spans = [
      restSpans(beats, false, from, to, meter),
      restSpans(beats, true, from, to, meter),
    ];
    const widths = measureWidths({ beats, lengths });
    const layouts: BeatLayout[] = beats.slice(from, to).map((beat, j) => {
      const i = from + j;
      const minWidth = widths[i];
      const width = interactive ? Math.max(lengths[i] * 1.62, minWidth + 10) : minWidth;
      return { beat, length: lengths[i], width, start: 0 };
    });
    return { hands, feet, spans, layouts, from, lead, complete: to === beats.length };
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
  const hits = layouts.flatMap((l) => l.beat.hits);
  const cushion = interactive ? 6 : 0;
  const pad = (foot: boolean) => {
    const part = hits.filter((h) => isFoot(h.drum) === foot);
    if (!part.length) return (parts.some((p) => (foot ? p.feet : p.hands)) ? 26 : 12) + cushion;
    const outside = Math.max(...part.map((h) => (foot ? KIT[h.drum].y - 4 : -KIT[h.drum].y) * 10));
    const voices = layouts.map((l) => spellBeat(l.beat, l.length, foot));
    const acrossRest = voices.some(({ events }) => events.slice(1, -1).some((e) => !e.hits.length));
    const tuplets = voices.some((v) => v.tuplet !== 0);
    const longest = Math.max(
      34,
      ...voices.flatMap((v) => beamRuns(v.events).map((run) => stemLength(run, foot))),
    );
    return (
      Math.max(12, outside + longest + 6, tuplets ? 15 : 0, acrossRest ? 42 : 0) +
      (part.some((h) => h.mark === 'accent') ? 16 : 0) +
      (tuplets ? 19 : 0) +
      cushion
    );
  };
  const above = pad(false);
  const height = above + 40 + pad(true);
  const meterRight = top.length === 2 ? 64 : 50;
  const partBoxes = interactive
    ? parts.map(({ layouts: partLayouts }) => {
        const spans = partLayouts.map((l) => beatVisualSpan(l.beat, l.length, l.start, l.width));
        const last = partLayouts.at(-1)!;
        const end = last.start + last.width;
        return partLayouts.map((l, i) => {
          const left =
            i === 0
              ? Math.max(meterRight + 3, Math.min(spans[0].left - 6, l.start - 14))
              : (spans[i - 1].right + spans[i].left) / 2 + 1.5;
          const right =
            i === partLayouts.length - 1
              ? Math.min(end - 2, Math.max(spans[i].right + 6, end - 8))
              : (spans[i].right + spans[i + 1].left) / 2 - 1.5;
          return { left, width: Math.max(14, right - left) };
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

type Selection = { active?: number; selectBeat?: (index: number) => void; layout?: BarLayout };
export function DrumBar({
  bar,
  meter,
  ...select
}: { bar: DrumBeat[]; meter: DrumMeter } & Selection) {
  const stave = { ranges: [{ bar: 0, from: 0, to: bar.length }], showMeter: true, width: 0 };
  return <DrumSystem bars={[bar]} meter={meter} stave={stave} {...select} />;
}

function DrumSystem({
  bars,
  meter,
  stave,
  active,
  selectBeat,
  layout,
}: {
  bars: DrumBeat[][];
  meter: DrumMeter;
  stave: StaveLine;
} & Selection) {
  const [top, bottom] = meter.split('/');
  const { parts, width, above, height, partBoxes } =
    layout ?? computeSystem(bars, meter, stave, !!selectBeat);
  return (
    <svg
      className={styles.bar}
      viewBox={`0 ${-above} ${width + 2} ${height}`}
      aria-hidden="true"
      fill="currentColor"
    >
      {selectBeat &&
        partBoxes.map((boxes, part) =>
          boxes.map((box, i) =>
            active === i ? (
              <rect
                key={`${part}-${i}`}
                x={box.left}
                y={-above + 1}
                width={box.width}
                height={height - 2}
                rx={9}
                fill="var(--hl-fill, var(--selection-fill, #1b1b20))"
              />
            ) : null,
          ),
        )}
      <g opacity=".65">
        {[0, 10, 20, 30, 40].map((y) => (
          <Fragment key={y}>{line(1, y, width + 1, y, 1.1)}</Fragment>
        ))}
      </g>
      {!parts[0].from && line(1, 0, 1, 40, 1.8)}
      {glyph('clef', 15, 20)}
      {stave.showMeter && (
        <>
          {metre(top, 10)}
          {metre(bottom, 30, top.length === 2 ? 47 : 39)}
        </>
      )}
      {parts.map(({ hands, feet, spans, layouts, from, complete }, part) => {
        const last = layouts.at(-1)!;
        const end = last.start + last.width;
        function voice(layout: BeatLayout, i: number, foot: boolean) {
          const span = spans[foot ? 1 : 0][from + i];
          if (!span) return null;
          if (span === 2) return glyph('rest2', layout.start, hands && feet ? (foot ? 40 : 0) : 20);
          return <Voice layout={layout} feet={foot} both={hands && feet} />;
        }
        return (
          <g key={part}>
            {complete && line(end, 0, end, 40, 1.8)}
            {!hands && !feet && glyph('rest1', (layouts[0].start + end) / 2 - 12, 10)}
            {layouts.map((layout, i) => {
              const box = selectBeat ? partBoxes[part]?.[i] : undefined;
              return (
                <g key={i}>
                  {hands && voice(layout, i, false)}
                  {feet && voice(layout, i, true)}
                  {selectBeat && box && (
                    <rect
                      x={box.left}
                      y={-above + 1}
                      width={box.width}
                      height={height - 2}
                      rx={9}
                      fill="transparent"
                      onClick={() => selectBeat(i)}
                      style={{ cursor: 'pointer' }}
                    />
                  )}
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

export const DrumScore = memo(function DrumScore({
  sheet,
  large = false,
  id,
  scale = 1,
}: {
  sheet: DrumSheet;
  large?: boolean;
  id?: string;
  scale?: number;
}) {
  const container = useRef<HTMLSpanElement>(null);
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
  const lines = scoreLines(sheet, width, large, scale);
  return (
    <span
      ref={container}
      data-fit-on-open={large ? undefined : ''}
      className={large ? styles.large : styles.score}
      id={id}
      role="img"
      aria-label={describeScore(sheet)}
    >
      {lines.map((stave, i) => (
        <DrumSystem key={i} bars={sheet.bars} meter={sheet.meter} stave={stave} />
      ))}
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
