import { uid, type SectionChange } from './model-core';
import { buildSectionRuns, pieceTimeAtBar, tempoPieces } from './section-tempo';
import { stateTempo, type MeterRelation } from './section-meter';
import { nextTempo, tempoBeats, writtenUnit, type Tempo } from './tempo-unit';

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

export function editBar(changes: SectionChange[], bar: number, patch: Partial<SectionChange>) {
  const existing = changes.find((c) => c.bar === bar);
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
  const current = changes.find((c) => c.bar === bar);
  const old = nextTempo(before, current ?? {});
  const following = changes.find((c) => c.bar === bar + 1);
  const unit = stateTempo(before, { meter, bpm: null, relation }).tempoUnit;
  const next = editBar(changes, bar, {
    meter: meter === before.meter ? '' : meter,
    tempoUnit: current?.bpm ? (current.tempoUnit ?? unit) : unit,
  });
  // Reverting an odd bar should also clear the now redundant return marker. Keep
  // any independent note, pulse change or ramp on that boundary.
  if (
    meter === before.meter &&
    old.meter !== meter &&
    following?.meter === meter &&
    !following.bpm &&
    following.tempoUnit === (before.unit ?? writtenUnit(meter))
  )
    return editBar(next, bar + 1, { meter: '', tempoUnit: undefined });
  if (!only || bar >= count || following?.meter || meter === old.meter) return next;
  return editBar(next, bar + 1, {
    meter: old.meter,
    tempoUnit: following?.tempoUnit ?? old.unit ?? writtenUnit(old.meter),
  });
}
