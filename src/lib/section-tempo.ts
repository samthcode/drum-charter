import { sectionBars } from './bar-count';
import type { Section, SectionChange } from './model-core';
import {
  beatsPerBar,
  clicksPerBar,
  convertBpm,
  isCompound,
  nextTempo,
  relatedUnit,
  tempoBeats,
  writtenUnit,
  type Tempo,
  type TempoUnit,
} from './tempo-unit';

export type { Tempo } from './tempo-unit';

export type Run = Tempo & {
  offset: number;
  /** Target BPM when this run is a gradual linear-BPM ramp; absent for a steady run. */
  endBpm?: number;
  /** 0-based bar offset where a gradual ramp finishes (arrival bar beat 1, or section end). */
  endOffset?: number;
  /** True when the ramp reaches `endBpm` at the end of the section, whatever its bar count is. */
  rampToEnd?: boolean;
  /** True when this run continues an earlier gradual ramp across a metre-only change. */
  rampContinue?: boolean;
};

export type SectionTiming = { runs: Run[]; start: Tempo; following: Tempo };

/** Round an interpolated ramp BPM cleanly for display (whole when close, else 1 decimal). */
export function displayBpm(bpm: number) {
  const whole = Math.round(bpm);
  return Math.abs(bpm - whole) < 0.05 ? whole : Math.round(bpm * 10) / 10;
}

export type TempoPiece = {
  bars: number;
  secondsPerBar: number;
  endSecondsPerBar: number;
  bpm: number;
  endBpm: number;
  beats: number;
  meter: string;
  unit?: TempoUnit;
};

/** Merging sections can change just the pulse, leaving the metre and BPM unchanged. */
export function changesTiming({ meter, bpm, tempoUnit }: SectionChange) {
  return Boolean(meter || bpm || tempoUnit);
}

/** Whether a change represents a gradual linear-BPM ramp rather than an instant step. */
export function isGradualChange(
  change: Pick<SectionChange, 'bar' | 'toBar' | 'bpm'>,
): change is Pick<SectionChange, 'bar' | 'toBar' | 'bpm'> & {
  toBar: number | 'end';
  bpm: number;
} {
  if (change.toBar === undefined || !change.bpm) return false;
  return change.toBar === 'end' || change.toBar > change.bar;
}

/** Re-express a tempo across a metre-only or unit-only change without losing its speed. */
function reunitTempo(tempo: Tempo, change: Pick<SectionChange, 'meter' | 'tempoUnit'>): Tempo {
  if (change.meter) return nextTempo(tempo, { meter: change.meter, tempoUnit: change.tempoUnit });
  if (change.tempoUnit) {
    return {
      ...tempo,
      unit: change.tempoUnit,
      bpm: convertBpm(tempo, change.tempoUnit),
    };
  }
  return tempo;
}

/**
 * Build the piecewise tempo runs for one section from its starting tempo, internal changes and
 * bar limit (null when the section's length is unknown). Shared by `sectionTimings` and UI previews.
 */
export function buildSectionRuns(
  start: Tempo,
  changes: readonly SectionChange[],
  limit: number | null,
): { runs: Run[]; end: Tempo } {
  let current = start;
  const runs: Run[] = [{ ...current, offset: 0 }];
  const ordered = [...changes].sort((a, b) => a.bar - b.bar);

  for (const change of ordered) {
    if (change.bar > (limit ?? Infinity)) break;
    // Note-only changes never alter tempo or cut off an active ramp.
    if (!changesTiming(change)) continue;

    const startOff = change.bar - 1;
    const last = runs.at(-1)!;
    const activeRamp =
      last.endBpm !== undefined &&
      (last.rampToEnd || (last.endOffset !== undefined && startOff < last.endOffset));

    // A metre-only (or unit-only) change inside an active ramp splits the ramp cleanly while
    // keeping its original target BPM and arrival bar.
    if (!change.bpm && activeRamp) {
      const origEndBpm = last.endBpm!;
      const origEndOffset = last.endOffset;
      const origMeter = last.meter;
      const origUnit = last.unit;
      const origStart: Tempo = {
        bpm: last.bpm,
        meter: origMeter,
        ...(origUnit && { unit: origUnit }),
      };
      const origTarget: Tempo = {
        bpm: origEndBpm,
        meter: origMeter,
        ...(origUnit && { unit: origUnit }),
      };
      if (startOff === last.offset) {
        runs.pop();
        const newStart = reunitTempo(origStart, change);
        const newTarget = reunitTempo(origTarget, change);
        runs.push({
          ...newStart,
          offset: startOff,
          endBpm: newTarget.bpm,
          ...(origEndOffset !== undefined ? { endOffset: origEndOffset } : { rampToEnd: true }),
          ...(last.rampContinue && { rampContinue: true }),
        });
        current = newTarget;
      } else {
        const midBpm =
          origEndOffset !== undefined
            ? last.bpm +
              ((origEndBpm - last.bpm) * (startOff - last.offset)) / (origEndOffset - last.offset)
            : (last.bpm + origEndBpm) / 2;
        last.endBpm = midBpm;
        last.endOffset = startOff;
        delete last.rampToEnd;
        const midStart = reunitTempo(
          { bpm: midBpm, meter: origMeter, ...(origUnit && { unit: origUnit }) },
          change,
        );
        const newTarget = reunitTempo(origTarget, change);
        runs.push({
          ...midStart,
          offset: startOff,
          endBpm: newTarget.bpm,
          ...(origEndOffset !== undefined ? { endOffset: origEndOffset } : { rampToEnd: true }),
          rampContinue: true,
        });
        current = newTarget;
      }
      continue;
    }

    // Close or truncate any active ramp before starting a new BPM change (or after a ramp ended).
    if (last.endBpm !== undefined) {
      if (last.endOffset !== undefined && startOff < last.endOffset) {
        if (startOff === last.offset) {
          current = { bpm: last.bpm, meter: last.meter, ...(last.unit && { unit: last.unit }) };
          runs.pop();
        } else {
          const frac = (startOff - last.offset) / (last.endOffset - last.offset);
          const midBpm = last.bpm + (last.endBpm - last.bpm) * frac;
          last.endBpm = midBpm;
          last.endOffset = startOff;
          current = { bpm: midBpm, meter: last.meter, ...(last.unit && { unit: last.unit }) };
        }
      } else if (last.endOffset !== undefined && startOff > last.endOffset) {
        runs.push({ ...current, offset: last.endOffset });
      } else if (last.rampToEnd) {
        if (startOff === last.offset) {
          current = { bpm: last.bpm, meter: last.meter, ...(last.unit && { unit: last.unit }) };
          runs.pop();
        } else {
          last.endOffset = startOff;
          delete last.rampToEnd;
        }
      }
    } else if (last.offset === startOff) {
      runs.pop();
    }

    if (isGradualChange(change) && current.bpm > 0) {
      const target = nextTempo(current, change);
      // Carry the incoming tempo into the new metre first, then express it in the target's unit
      // so a gradual change that also changes metre starts at the real carried speed.
      const carried =
        change.meter && change.meter !== current.meter
          ? nextTempo(current, {
              meter: change.meter,
              tempoUnit: relatedUnit(current, change.meter),
            })
          : current;
      const startTempo = { ...target, bpm: convertBpm(carried, target.unit) };
      const endOff =
        change.toBar === 'end'
          ? limit
          : limit !== null
            ? Math.min(limit, change.toBar - 1)
            : change.toBar - 1;
      if (endOff !== null && endOff <= startOff) {
        current = target;
        runs.push({ ...current, offset: startOff });
      } else {
        runs.push({
          ...startTempo,
          offset: startOff,
          endBpm: target.bpm,
          ...(endOff !== null ? { endOffset: endOff } : { rampToEnd: true }),
        });
        current = target;
      }
    } else {
      current = nextTempo(current, change);
      runs.push({ ...current, offset: startOff });
    }
  }

  // After a bounded ramp finishes before the section ends, hold the arrived tempo steady.
  const tail = runs.at(-1);
  if (
    tail &&
    tail.endBpm !== undefined &&
    tail.endOffset !== undefined &&
    (limit === null || tail.endOffset < limit)
  ) {
    runs.push({ ...current, offset: tail.endOffset });
  }

  return { runs, end: current };
}

/**
 * Zero represents an unknown song BPM until a row supplies one. Cues and fermatas carry changes
 * too. A section's tempo, its metre and the changes inside it each carry on unless they are for
 * that section only.
 */
export function sectionTimings(
  sections: readonly Section[],
  bpm: number | null,
  meter = '4/4',
  unit?: TempoUnit,
) {
  let previous: Tempo = { bpm: bpm ?? 0, meter, ...(unit && { unit }) };
  const result = new Map<string, SectionTiming>();
  for (const section of sections) {
    if (section.candidate) continue;
    const limit = sectionBars(section);
    const start = nextTempo(previous, section);
    const built = buildSectionRuns(start, section.changes, limit);
    const { runs } = built;
    let current = built.end;

    const inside = section.changeScope !== 'section';
    if (!inside) current = nextTempo(previous, section);
    const { meter: back } = previous;
    const metreCarries = section.meterScope !== 'section' || current.meter === back;
    const tempoStated = section.bpm || (inside && section.changes.some((change) => change.bpm));
    if (section.bpmScope === 'section' || (!metreCarries && !tempoStated)) {
      // Only the metre carries on, at the speed there was before this section.
      if (metreCarries && current.meter !== back)
        previous = nextTempo(previous, {
          meter: current.meter,
          tempoUnit: current.unit && (previous.unit ?? writtenUnit(back)),
        });
    } else
      previous = metreCarries
        ? current
        : nextTempo(current, { meter: back, tempoUnit: relatedUnit(current, back) });
    result.set(section.id, { runs, start, following: previous });
  }
  return result;
}

/** The tempo and metre in force where a section starts, for its label and its written music. */
export function sectionStart(
  sections: readonly Section[],
  id: string,
  { bpm, meter, unit }: { bpm?: number | null; meter?: string; unit?: TempoUnit },
): Tempo {
  const song = { bpm: bpm ?? 0, meter: meter || '4/4', ...(unit && { unit }) };
  return sectionTimings(sections, song.bpm, song.meter, unit).get(id)?.runs[0] ?? song;
}

/** The metre of every bar in a section, or null if its length is unknown. */
export function barMeters(
  sections: readonly Section[],
  id: string,
  { bpm, meter, unit }: { bpm?: number | null; meter?: string; unit?: TempoUnit },
): string[] | null {
  const section = sections.find((s) => s.id === id);
  const bars = section && sectionBars(section);
  const runs = sectionTimings(sections, bpm ?? 0, meter || '4/4', unit).get(id)?.runs;
  if (!bars || !runs) return null;
  return tempoPieces(runs, bars).flatMap((piece) => Array<string>(piece.bars).fill(piece.meter));
}

export function barLength(tempo: Tempo) {
  return (60 * tempoBeats(tempo.meter, tempo.unit)) / tempo.bpm;
}

/** Elapsed seconds from the start of a piece to fractional bar offset `barOffset` (0..piece.bars). */
export function pieceTimeAtBar(piece: TempoPiece, barOffset: number): number {
  const b = Math.max(0, barOffset);
  if (b <= 0) return 0;
  if (b > piece.bars) return pieceDuration(piece) + (b - piece.bars) * piece.endSecondsPerBar;
  const delta = piece.endBpm - piece.bpm;
  if (Math.abs(delta) < 1e-6 || piece.bars <= 0 || piece.bpm <= 0) return b * piece.secondsPerBar;
  const barFactor = piece.bpm * piece.secondsPerBar;
  const ratio = 1 + (delta / piece.bpm) * (b / piece.bars);
  return ((barFactor * piece.bars) / delta) * Math.log(ratio);
}

/** Total duration of one piece in seconds (exact closed-form for linear-BPM ramps). */
export function pieceDuration(piece: TempoPiece): number {
  const delta = piece.endBpm - piece.bpm;
  if (Math.abs(delta) < 1e-6 || piece.bars <= 0 || piece.bpm <= 0)
    return piece.bars * piece.secondsPerBar;
  const barFactor = piece.bpm * piece.secondsPerBar;
  return ((barFactor * piece.bars) / delta) * Math.log(piece.endBpm / piece.bpm);
}

/** Inverse of `pieceTimeAtBar`: fractional bar offset (0..piece.bars) at `seconds` into the piece. */
export function pieceBarAtTime(piece: TempoPiece, seconds: number): number {
  if (seconds <= 0) return 0;
  const total = pieceDuration(piece);
  if (seconds >= total) return piece.bars;
  const delta = piece.endBpm - piece.bpm;
  if (Math.abs(delta) < 1e-6 || piece.bars <= 0 || piece.bpm <= 0)
    return seconds / piece.secondsPerBar;
  const barFactor = piece.bpm * piece.secondsPerBar;
  return (
    piece.bars * (piece.bpm / delta) * (Math.exp((seconds * delta) / (barFactor * piece.bars)) - 1)
  );
}

/** Instantaneous BPM at `seconds` into a piece. */
export function pieceBpmAtTime(piece: TempoPiece, seconds: number): number {
  if (Math.abs(piece.endBpm - piece.bpm) < 1e-6 || piece.bars <= 0) return piece.bpm;
  const b = pieceBarAtTime(piece, seconds);
  return piece.bpm + ((piece.endBpm - piece.bpm) * b) / piece.bars;
}

/** Integrate the same piecewise (steady + linear-BPM ramp) grid from seconds to bars. */
export function barsInSeconds(runs: readonly Run[], seconds: number) {
  let remaining = seconds;
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    const nextOff = runs[i + 1]?.offset ?? run.endOffset ?? Infinity;
    const available = nextOff - run.offset;
    if (available <= 0) continue;
    const startLen = barLength(run);
    const endBpm = run.endBpm ?? run.bpm;
    if (!Number.isFinite(available)) {
      if (
        run.endBpm !== undefined &&
        run.rampToEnd &&
        Math.abs(run.endBpm - run.bpm) >= 1e-6 &&
        run.bpm > 0 &&
        run.endBpm > 0
      ) {
        const n =
          (remaining * (run.endBpm - run.bpm)) /
          (60 * tempoBeats(run.meter, run.unit) * Math.log(run.endBpm / run.bpm));
        return run.offset + n;
      }
      return run.offset + remaining / startLen;
    }
    const piece: TempoPiece = {
      bars: available,
      secondsPerBar: startLen,
      endSecondsPerBar: barLength({ ...run, bpm: endBpm }),
      bpm: run.bpm,
      endBpm,
      beats: clicksPerBar(run.meter, run.unit),
      meter: run.meter,
      ...(run.unit && { unit: run.unit }),
    };
    const dur = pieceDuration(piece);
    if (remaining <= dur) return run.offset + pieceBarAtTime(piece, remaining);
    remaining -= dur;
  }
  const last = runs.at(-1);
  if (!last) return 0;
  const tailOffset = last.endOffset ?? last.offset;
  return tailOffset + remaining / barLength({ ...last, bpm: last.endBpm ?? last.bpm });
}

export function tempoPieces(runs: readonly Run[], bars: number): TempoPiece[] {
  return runs.flatMap((run, i) => {
    const nextOff = runs[i + 1]?.offset ?? (run.rampToEnd ? bars : (run.endOffset ?? Infinity));
    const end = Math.min(bars, nextOff);
    const count = end - run.offset;
    if (count <= 0) return [];
    let endBpm = run.endBpm ?? run.bpm;
    // If a bounded ramp was cut short by `bars`, stop at the interpolated tempo at `end`.
    if (run.endBpm !== undefined && run.endOffset !== undefined && end < run.endOffset) {
      const span = run.endOffset - run.offset;
      if (span > 0) endBpm = run.bpm + ((run.endBpm - run.bpm) * count) / span;
    }
    return [
      {
        bars: count,
        secondsPerBar: barLength(run),
        endSecondsPerBar: barLength({ ...run, bpm: endBpm }),
        bpm: run.bpm,
        endBpm,
        beats: clicksPerBar(run.meter, run.unit),
        meter: run.meter,
        ...(run.unit && { unit: run.unit }),
      },
    ];
  });
}

export function secondsInBars(runs: readonly Run[], bars: number) {
  return tempoPieces(runs, bars).reduce((sum, piece) => sum + pieceDuration(piece), 0);
}

/** Where the vocal comes in against the section's downbeat, in beats: negative
 * before the 1 (a pickup), positive after it, 0 on it, undefined automatic. */
export function vocalOffset(
  section: Pick<Section, 'pickupBeats' | 'vocalDelayBeats'>,
): number | undefined {
  if (section.vocalDelayBeats) return section.vocalDelayBeats;
  return section.pickupBeats === undefined ? undefined : -section.pickupBeats || 0;
}

export function withVocalOffset(
  offset: number | undefined,
): Pick<Section, 'pickupBeats' | 'vocalDelayBeats'> {
  if (offset === undefined) return { pickupBeats: undefined, vocalDelayBeats: undefined };
  return offset > 0
    ? { pickupBeats: undefined, vocalDelayBeats: offset }
    : { pickupBeats: -offset || 0, vocalDelayBeats: undefined };
}

/**
 * `2-beat pickup`, `vocal on the 1`, `1-bar delay`: whole bars read as bars. Offsets are stored in
 * written beats, so where the pulse is a dotted crotchet the ones between read as quavers.
 */
export function vocalEntryText(offset: number, meter?: string, unit?: TempoUnit) {
  if (!offset) return 'vocal on the 1';
  const beats = Math.abs(offset);
  const bar = beatsPerBar(meter);
  const quavers = isCompound(meter) && clicksPerBar(meter, unit) !== bar;
  const amount =
    beats % bar === 0
      ? `${beats / bar}-bar`
      : !quavers
        ? `${beats}-beat`
        : beats % 3
          ? `${beats}-quaver`
          : `${beats / 3}-beat`;
  return `${amount} ${offset > 0 ? 'delay' : 'pickup'}`;
}

/** The same, starting a line: `Vocal on the 1`. */
export function vocalEntryLabel(offset: number, meter?: string, unit?: TempoUnit) {
  const text = vocalEntryText(offset, meter, unit);
  return text[0].toUpperCase() + text.slice(1);
}
