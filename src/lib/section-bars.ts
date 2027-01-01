import { uid, type SectionChange } from './model-core';
import { buildSectionRuns, displayBpm, pieceTimeAtBar, tempoPieces } from './section-tempo';
import { stateTempo, type MeterRelation } from './section-meter';
import { nextTempo, shownTempo, tempoBeats, writtenUnit, type Tempo } from './tempo-unit';

/** Home on the BPM slider reaches 0.01. Do not round a real tempo down to "unset". */
export function barBpm(value: number) {
  return value > 0 && value < 1 ? Math.max(0.01, Math.round(value * 100) / 100) : displayBpm(value);
}

/** Use the same pulse on the strip, the handles and the numeric editor. */
export function barTempoReading(tempo: Tempo) {
  const { meter, unit } = tempo;
  const shown = shownTempo(tempo);
  const factor = tempoBeats(meter, shown.unit) / tempoBeats(meter, unit);
  const bpm = barBpm(shown.bpm || tempo.bpm * factor);
  return { meter, unit: shown.unit, bpm, factor };
}

export type SectionBar = Tempo & {
  endBpm: number;
  beats: number;
  seconds: number | null;
  left: number;
  width: number;
};

/** Integrate the same runs as Play, including the changing length of each beat within a ramp.
 * Without a clock the whole strip uses beat lengths, never a mixture of beats and seconds. */
export function sectionBarsLayout(start: Tempo, changes: SectionChange[], count: number) {
  const { runs } = buildSectionRuns(start, changes, count);
  const pieces = tempoPieces(runs, count);
  const timed = pieces.every((p) => p.bpm > 0);
  const bars: SectionBar[] = [];
  let total = 0;
  let shortest = Infinity;
  for (const piece of pieces) {
    const { meter, unit, beats } = piece;
    const at = (i: number) => piece.bpm + (piece.endBpm - piece.bpm) * (i / piece.bars);
    for (let i = 0; i < piece.bars; i++) {
      const seconds = piece.bpm ? pieceTimeAtBar(piece, i + 1) - pieceTimeAtBar(piece, i) : null;
      const width = timed ? seconds! : tempoBeats(meter, unit);
      bars.push({ meter, unit, beats, bpm: at(i), endBpm: at(i + 1), seconds, left: total, width });
      total += width;
      shortest = Math.min(shortest, width);
    }
  }
  return { bars, total, shortest, timed };
}

/** A merge can put a starting tempo and a separate first-bar change at the
 * same boundary. Match playback order for each field, keeping both records. */
export function barChange(changes: SectionChange[], bar: number, field: 'meter' | 'bpm' | 'note') {
  return (
    changes.findLast((c) => c.bar === bar && c[field]) ?? changes.findLast((c) => c.bar === bar)
  );
}

export function editBar(
  changes: SectionChange[],
  bar: number,
  patch: Partial<SectionChange>,
  existing = barChange(
    changes,
    bar,
    'note' in patch ? 'note' : 'bpm' in patch || 'toBar' in patch ? 'bpm' : 'meter',
  ),
) {
  const next: SectionChange = {
    ...(existing ?? { id: uid(), bar, meter: '', bpm: null, note: '' }),
    ...patch,
  };
  if (!next.bpm) delete next.toBar;
  if (!next.meter && !next.bpm && !next.note && !next.tempoUnit)
    return changes.filter((c) => c !== existing);
  return existing ? changes.map((c) => (c === existing ? next : c)) : [...changes, next];
}

/** Keep a return change separate from the user's next tempo, ramp or note. A metre edit
 * never replaces a tempo on either boundary. */
export function setBarMeter(
  start: Tempo,
  changes: SectionChange[],
  count: number,
  bar: number,
  meter: string,
  only: boolean,
  relation?: MeterRelation,
) {
  const before = buildSectionRuns(
    start,
    changes.filter((c) => c.bar < bar),
    count,
  ).end;
  const current = barChange(changes, bar, 'meter');
  const atBar = (list: SectionChange[]) =>
    list.filter((c) => c.bar === bar).reduce(nextTempo, before);
  const old = atBar(changes);
  const following = barChange(changes, bar + 1, 'meter');
  const unit = stateTempo(before, { meter, bpm: null, relation }).tempoUnit;
  // Old charts with no stored unit count the written beat at *each* metre.
  // Avoid turning that into an explicit unit that carries across later changes.
  const stated =
    before.unit || unit !== writtenUnit(before.meter) || unit !== writtenUnit(meter)
      ? unit
      : undefined;
  // A merged section may also restate its first metre at the join. Inheriting
  // must clear both declarations, leaving independent tempo and note data.
  let next = editBar(changes, bar, {
    meter: meter === before.meter ? '' : meter,
    tempoUnit: current?.bpm ? (current.tempoUnit ?? stated) : stated,
  });
  if (meter === before.meter) {
    for (const c of next.filter((c) => c.bar === bar && c.meter))
      next = editBar(next, bar, { meter: '', ...(!c.bpm && { tempoUnit: undefined }) }, c);
  }
  let edited = atBar(next);
  // Reverting an odd bar also clears its redundant return. Keep any independent
  // note, pulse change or ramp on that boundary.
  if (
    meter === before.meter &&
    old.meter !== meter &&
    following?.meter === meter &&
    !following.bpm &&
    nextTempo(old, following).unit === edited.unit
  )
    return editBar(next, bar + 1, { meter: '', tempoUnit: undefined });
  if (bar >= count || (meter === old.meter && edited.unit === old.unit)) return next;

  let result = !only || following?.meter ? next : editBar(next, bar + 1, { meter: old.meter });
  // An explicit pulse can be necessary for the odd bar (e.g. quavers held
  // into 6/8). Preserve the original pulse until the two histories converge.
  let original = old;
  for (const change of result.filter((c) => c.bar > bar).sort((a, b) => a.bar - b.bar)) {
    original = nextTempo(original, changes.find((c) => c.id === change.id) ?? {});
    edited = nextTempo(edited, change);
    if (edited.meter === original.meter && edited.unit === original.unit) break;
    if (!change.meter) continue;
    const expected = original.unit ?? writtenUnit(original.meter);
    if (expected && expected !== (edited.unit ?? writtenUnit(edited.meter))) {
      result = editBar(result, change.bar, { tempoUnit: expected }, change);
      edited = { ...edited, unit: expected };
    }
  }
  return result;
}

/** Split a ramp at the downbeat without moving the original arrival. The two
 * targets are stored in the pulse at the start of their respective segments. */
export function addTempoPoint(
  start: Tempo,
  changes: SectionChange[],
  bars: SectionBar[],
  bar: number,
) {
  const active = changes
    .filter((c) => c.bpm && c.bar <= bar)
    .sort((a, b) => a.bar - b.bar)
    .at(-1);
  const point = bars[bar - 1];
  if (!point?.bpm || active?.bar === bar || bar === 1) return null;
  const until = active?.toBar;
  const end = until === 'end' ? bars.length + 1 : Math.min(until ?? 0, bars.length + 1);
  if (!active?.bpm || !until || bar >= end) return null;
  const initial = bars[active.bar - 1].bpm;
  const mid = initial + ((active.bpm - initial) * (bar - active.bar)) / (end - active.bar);
  const target = (point.bpm * active.bpm) / mid;
  if (target > 999.000001 || mid > 999) return null;
  const left = editBar(changes, active.bar, { bpm: mid, toBar: bar }, active);
  const right = { bpm: Math.min(999, target), toBar: until };
  // Resolve a new metre or pulse before starting the second ramp. Combining
  // them would re-interpret a held beat as a change in note length.
  const join = barChange(left, bar, 'bpm');
  const next =
    join?.meter || join?.tempoUnit
      ? [...left, ...editBar([], bar, right)]
      : editBar(left, bar, right);
  // Compound metre or merged pulse changes at a join can have independent
  // readings. Never accept a split that would retime the existing performance.
  const result = sectionBarsLayout(start, next, bars.length);
  if (
    result.bars.some(
      (b, i) => Math.abs(b.bpm - bars[i].bpm) > 1e-6 || Math.abs(b.endBpm - bars[i].endBpm) > 1e-6,
    )
  )
    return null;
  return { changes: next, selected: bar - 1 };
}
