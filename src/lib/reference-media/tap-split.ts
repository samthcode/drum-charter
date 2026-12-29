import {
  carryOn,
  changedTempos,
  keepTempos,
  mergeTarget,
  sectionRuns,
  splitMusic,
  splitSection,
} from '../arrange';
import { sectionBars } from '../bar-count';
import { newSection, resolveSectionTitles, uid, type Chart, type Section } from '../model-core';
import { isFollowSection, type FollowTimeline } from '../play-follow';
import { LAST_BAR, scorePlaces, silencedNote, splitNote } from '../score-moves';
import {
  barLength,
  barsInSeconds,
  isGradualChange,
  sectionTimings,
  secondsInBars,
  type SectionTiming,
  type Tempo,
} from '../section-tempo';
import { sheetLabel, sheetLines } from '../sheet';
import { lookedUpBpm, setSongBpm, setSongMeter } from '../song-tempo';
import { defaultTempoUnit, writtenUnit } from '../tempo-unit';
import type { Analysis } from './analysis';
import { mediaSections, type MediaSection } from './sync';

/*
 * Tap-to-split and live waveform boundary refinement.
 * Every mutation builds directly on `src/lib/arrange.ts` invariants so lyrics, pinned lines,
 * tempos, metres, mid-section changes and drum scores stay intact under a single Undo step.
 */

const MAX_SECTIONS = 300;
const MAX_NOTES = 10_000;
const MAX_CHANGE_NOTE = 1_000;
const MAX_CHANGES = 100;
const METER_ADOPT_CONF = 0.45;
/** Floating-point tolerance when snapping to the start of the current bar. */
const BAR_EPSILON = 1e-4;
// About four pixels at normal zoom. Never borrow more than a tenth of a short bar.
const EARLY_SECONDS = 0.12;

export type TapSplitPlan =
  | {
      kind: 'split-section';
      sectionId: string;
      sectionLabel: string;
      /** Bars going to the left half (`1 .. total - 1`). */
      barInSection: number;
      totalBars: number;
      snappedTime: number;
    }
  | {
      kind: 'start-chart';
      /** Completed bars from bar 1 up to the tap. */
      barsFromStart: number;
      /** Remaining bars after the tap until the end of the recording (null if unknown). */
      remainingBars: number | null;
      snappedTime: number;
      bpmToAdopt: number | null;
      meterToAdopt: string | null;
      offsetToAdopt: number | null;
    }
  | {
      kind: 'append-section';
      /** Bars for the new section from the end of the last section to the tap. */
      bars: number;
      snappedTime: number;
    }
  | {
      kind: 'fill-open-section';
      sectionId: string;
      sectionLabel: string;
      bars: number;
      snappedTime: number;
    }
  | {
      kind: 'too-close' | 'no-tempo';
      reason: string;
      snappedTime: number;
    };

/**
 * Resolves where a live tap at `mediaTime` should cut, holding at the start of the current bar
 * until just before the next marker. Accepts optional precomputed `timings` and `sections` for
 * allocation-free 60 fps canvas previewing.
 */
export function planTapSplit({
  chart,
  mediaTime,
  offset,
  duration,
  timeline,
  tempo,
  analysis,
  timings: precomputedTimings,
  sections: precomputedSections,
}: {
  chart: Chart;
  mediaTime: number;
  offset: number;
  duration: number;
  timeline: FollowTimeline | null;
  tempo: Tempo;
  analysis: Analysis | null;
  timings?: ReadonlyMap<string, SectionTiming>;
  sections?: readonly MediaSection[];
}): TapSplitPlan {
  const structural = chart.content.sections.filter(isFollowSection);
  const hasChartBpm = tempo.bpm > 0;

  // Existing sections require a chart tempo so splits align with the chart's own bar grid.
  if (structural.length > 0 && !hasChartBpm) {
    return {
      kind: 'no-tempo',
      reason: 'Set a tempo first to snap splits to bars.',
      snappedTime: mediaTime,
    };
  }

  const detectedMeter =
    analysis?.tempo?.meter && analysis.tempo.meter.confidence >= METER_ADOPT_CONF
      ? analysis.tempo.meter.meter
      : null;

  const effectiveMeter =
    hasChartBpm || structural.length > 0
      ? chart.content.meter || '4/4'
      : chart.content.meter && chart.content.meter !== '4/4'
        ? chart.content.meter
        : (detectedMeter ?? chart.content.meter) || '4/4';

  // Never reinterpret an absent `tempoUnit` on a chart that already has a BPM (e.g. legacy 6/8).
  const effectiveUnit = hasChartBpm
    ? tempo.unit
    : (chart.content.tempoUnit ?? defaultTempoUnit(effectiveMeter));

  const effectiveBpm = hasChartBpm
    ? tempo.bpm
    : analysis?.tempo && analysis.tempo.confidence >= 0.25
      ? lookedUpBpm(
          {
            bpm: null,
            meter: effectiveMeter,
            ...(effectiveUnit && { tempoUnit: effectiveUnit }),
          },
          analysis.tempo.bpm,
        )
      : 0;
  if (!effectiveBpm) {
    return {
      kind: 'no-tempo',
      reason: 'Set a tempo first (or wait for analysis) to snap splits to bars.',
      snappedTime: mediaTime,
    };
  }

  const baseTempo: Tempo = {
    bpm: effectiveBpm,
    meter: effectiveMeter,
    ...(effectiveUnit && { unit: effectiveUnit }),
  };
  const fallbackBarSec = barLength(baseTempo);

  // Preview and commit use the same window, including at a tempo change. Don't reach
  // past the recording or advance the playhead itself.
  const ahead =
    duration > 0 ? Math.min(EARLY_SECONDS, Math.max(0, duration - mediaTime)) : EARLY_SECONDS;
  const snap = (bars: number, atLimit: number) =>
    Math.floor(Math.min(bars + 0.1, atLimit) + BAR_EPSILON);

  // Case 1: Empty chart — carve Section 1 up to the start of the current bar and leave Section 2 covering the rest.
  if (structural.length === 0) {
    const effectiveOffset =
      offset !== 0 ? offset : (analysis?.tempo?.firstBeat ?? analysis?.silence.start ?? 0);
    const elapsed = mediaTime - effectiveOffset;
    const barsFromStart = snap(elapsed / fallbackBarSec, (elapsed + ahead) / fallbackBarSec);
    if (barsFromStart < 1) {
      return {
        kind: 'too-close',
        reason: 'Play past bar 1 to mark the first section boundary.',
        snappedTime: effectiveOffset,
      };
    }
    const clampedBars = Math.min(LAST_BAR, barsFromStart);
    const snappedTime = effectiveOffset + clampedBars * fallbackBarSec;
    const songEnd = analysis?.silence.end ?? duration;
    const restSec = Math.max(0, songEnd - snappedTime);
    const remaining = Math.round(restSec / fallbackBarSec);
    const currentMeter = chart.content.meter || '4/4';
    return {
      kind: 'start-chart',
      barsFromStart: clampedBars,
      remainingBars: remaining >= 1 ? Math.min(LAST_BAR, remaining) : null,
      snappedTime,
      bpmToAdopt: chart.content.bpm === null ? effectiveBpm : null,
      meterToAdopt:
        chart.content.bpm === null && effectiveMeter !== currentMeter ? effectiveMeter : null,
      offsetToAdopt: offset === 0 && effectiveOffset > 0.05 ? effectiveOffset : null,
    };
  }

  // Case 2: Chart has sections — locate which section contains `mediaTime`.
  const sections = precomputedSections ?? mediaSections(timeline, offset, duration);
  const timings =
    precomputedTimings ??
    sectionTimings(chart.content.sections, effectiveBpm, effectiveMeter, effectiveUnit);

  // If an earlier section has no real bar count (`assumed`) and no written expression, treat the
  // first such open section at or before the tap as the one being measured rather than relying on
  // its placeholder 8 bars. Expression-backed sections (e.g. "vamp") are skipped here so they
  // never block splitting later sections, while taps inside them are still refused cleanly below.
  const firstAssumed = timeline?.segments.find(
    (seg) =>
      seg.assumed &&
      seg.start + offset <= mediaTime + BAR_EPSILON &&
      !chart.content.sections.find((s) => s.id === seg.id)?.expression,
  );
  if (firstAssumed) {
    const section = chart.content.sections.find((s) => s.id === firstAssumed.id);
    if (section) {
      const segmentStart = firstAssumed.start + offset;
      const runs = timings.get(section.id)?.runs ?? [{ ...baseTempo, offset: 0 }];
      const elapsed = Math.max(0, mediaTime - segmentStart);
      const snappedBar = snap(barsInSeconds(runs, elapsed), barsInSeconds(runs, elapsed + ahead));
      if (snappedBar < 1) {
        return {
          kind: 'too-close',
          reason: 'Move at least one bar into this section to set its length.',
          snappedTime: segmentStart,
        };
      }
      const bars = Math.min(LAST_BAR, snappedBar);
      return {
        kind: 'fill-open-section',
        sectionId: section.id,
        sectionLabel: firstAssumed.label,
        bars,
        snappedTime: segmentStart + secondsInBars(runs, bars),
      };
    }
  }

  const hit = sections.find(
    (s) => mediaTime >= s.start - BAR_EPSILON && mediaTime < s.end - BAR_EPSILON,
  );
  if (hit) {
    const section = chart.content.sections.find((s) => s.id === hit.id);
    if (section) {
      const runs = timings.get(section.id)?.runs ?? [{ ...baseTempo, offset: 0 }];
      const total = sectionBars(section);
      // Use the unclipped segment start from the timeline so negative offsets never shift bar math.
      const timelineSegment = timeline?.segments.find((seg) => seg.id === hit.id);
      const segmentStart = timelineSegment ? timelineSegment.start + offset : hit.start;
      const elapsedInSection = Math.max(0, mediaTime - segmentStart);
      const snappedBar = snap(
        barsInSeconds(runs, elapsedInSection),
        barsInSeconds(runs, elapsedInSection + ahead),
      );

      if (total === null) {
        if (section.fermata) {
          return {
            kind: 'too-close',
            reason: `${hit.label} is a fermata with no bar count; edit its Timing directly.`,
            snappedTime: segmentStart,
          };
        }
        if (section.expression) {
          return {
            kind: 'too-close',
            reason: `${hit.label} has a written bar count (“${section.expression}”); edit it directly to split.`,
            snappedTime: segmentStart,
          };
        }
        if (snappedBar < 1) {
          return {
            kind: 'too-close',
            reason: 'Move at least one bar into this section to split it.',
            snappedTime: segmentStart,
          };
        }
        const bars = Math.min(LAST_BAR, snappedBar);
        return {
          kind: 'fill-open-section',
          sectionId: section.id,
          sectionLabel: hit.label,
          bars,
          snappedTime: segmentStart + secondsInBars(runs, bars),
        };
      }

      if (total < 2) {
        return {
          kind: 'too-close',
          reason: `${hit.label} is only 1 bar long.`,
          snappedTime: segmentStart,
        };
      }
      if (snappedBar < 1 || snappedBar >= total) {
        return {
          kind: 'too-close',
          reason: 'Move away from the section edge to split.',
          snappedTime: snappedBar < 1 ? segmentStart : segmentStart + secondsInBars(runs, total),
        };
      }
      return {
        kind: 'split-section',
        sectionId: section.id,
        sectionLabel: hit.label,
        barInSection: snappedBar,
        totalBars: total,
        snappedTime: segmentStart + secondsInBars(runs, snappedBar),
      };
    }
  }

  // Case 3: Tap is past the end of the last section — append a new section up to the current bar start.
  const last = sections.at(-1);
  if (last && mediaTime >= last.end - BAR_EPSILON) {
    const lastSec = structural.at(-1)!;
    const following = timings.get(lastSec.id)?.following ?? baseTempo;
    const tailBarLen = barLength(following.bpm > 0 ? following : baseTempo);
    const elapsed = mediaTime - last.end;
    const bars = snap(elapsed / tailBarLen, (elapsed + ahead) / tailBarLen);
    if (bars < 1) {
      return {
        kind: 'too-close',
        reason: 'Move at least one bar past the last section to add another.',
        snappedTime: last.end,
      };
    }
    const clamped = Math.min(LAST_BAR, bars);
    return {
      kind: 'append-section',
      bars: clamped,
      snappedTime: last.end + clamped * tailBarLen,
    };
  }

  return {
    kind: 'too-close',
    reason: 'Play past bar 1 to split a section.',
    snappedTime: offset,
  };
}

/** Whether executing `plan` against `chart` will mutate it (for avoiding no-op Undo entries). */
export function canApplyTapSplit(chart: Chart, plan: TapSplitPlan): boolean {
  if (plan.kind === 'no-tempo' || plan.kind === 'too-close') return false;
  if (plan.kind === 'start-chart') return chart.content.sections.length <= MAX_SECTIONS - 2;
  if (plan.kind === 'fill-open-section') {
    const idx = chart.content.sections.findIndex((s) => s.id === plan.sectionId && !s.cue);
    if (idx < 0 || chart.content.sections[idx].expression) return false;
    const hasFollowing = chart.content.sections.slice(idx + 1).some(isFollowSection);
    return hasFollowing || chart.content.sections.length < MAX_SECTIONS;
  }
  if (chart.content.sections.length >= MAX_SECTIONS) return false;
  if (plan.kind === 'split-section') {
    return chart.content.sections.some((s) => s.id === plan.sectionId && !s.cue);
  }
  return true;
}

export type TapSplitOutcome = {
  ok: boolean;
  /** The left section involved in the split (useful for immediate −1/+1 bar nudge). */
  leftId: string | null;
  /** The newly created right section, if any. */
  rightId: string | null;
  message: string;
  adoptedOffset: number | null;
};

/** Executes a `TapSplitPlan` against `chart` as one undoable chart mutation. */
export function applyTapSplit(
  chart: Chart,
  plan: TapSplitPlan,
  duration?: number | null,
): TapSplitOutcome {
  if (plan.kind === 'no-tempo' || plan.kind === 'too-close') {
    return { ok: false, leftId: null, rightId: null, message: plan.reason, adoptedOffset: null };
  }

  if (!canApplyTapSplit(chart, plan)) {
    return {
      ok: false,
      leftId: null,
      rightId: null,
      message:
        chart.content.sections.length >= MAX_SECTIONS
          ? 'This chart has reached the 300-section limit.'
          : 'Couldn’t split this section here.',
      adoptedOffset: null,
    };
  }

  if (plan.kind === 'split-section') {
    const beforePlaces = scorePlaces(chart.content.sections);
    const music = splitMusic(chart, plan.sectionId, plan.barInSection);
    const secondId = splitSection(chart, plan.sectionId, plan.barInSection, duration);
    if (!secondId) {
      return {
        ok: false,
        leftId: null,
        rightId: null,
        message: 'Couldn’t split this section here.',
        adoptedOffset: null,
      };
    }
    const second = chart.content.sections.find((s) => s.id === secondId);
    const secondLabel =
      (second && sheetLabel(second, chart.content.sections)) ?? second?.name ?? 'the new section';
    const notes = [
      `Split ${plan.sectionLabel} after bar ${plan.barInSection}`,
      music ? splitNote(music, secondLabel) : '',
      silencedNote(beforePlaces, chart.content.sections),
    ]
      .filter(Boolean)
      .join('. ');
    return {
      ok: true,
      leftId: plan.sectionId,
      rightId: secondId,
      message: notes,
      adoptedOffset: null,
    };
  }

  if (plan.kind === 'start-chart') {
    if (plan.meterToAdopt) {
      setSongMeter(chart.content, plan.meterToAdopt);
    }
    if (plan.bpmToAdopt !== null && chart.content.bpm === null) {
      setSongBpm(chart.content, plan.bpmToAdopt);
      chart.content.bpmAuto = true;
    }
    const firstRole = plan.barsFromStart <= 8 ? 'intro' : 'verse';
    const first: Section = {
      ...newSection(firstRole === 'intro' ? 'Intro' : 'Verse', firstRole),
      bars: plan.barsFromStart,
      barsAuto: false,
      boundaryLocked: true,
      provenance: 'manual',
    };
    const nextRole = firstRole === 'intro' ? 'verse' : 'chorus';
    const second: Section = {
      ...newSection(nextRole === 'verse' ? 'Verse' : 'Chorus', nextRole),
      bars: plan.remainingBars,
      barsAuto: plan.remainingBars !== null,
      boundaryLocked: true,
      provenance: 'manual',
    };
    chart.content.sections = resolveSectionTitles([...chart.content.sections, first, second]);
    const createdFirst = chart.content.sections.find((s) => s.id === first.id) ?? first;
    const label = sheetLabel(createdFirst, chart.content.sections) ?? createdFirst.name;
    return {
      ok: true,
      leftId: first.id,
      rightId: second.id,
      message: `Marked ${label} (${plan.barsFromStart} ${plan.barsFromStart === 1 ? 'bar' : 'bars'})`,
      adoptedOffset: plan.offsetToAdopt,
    };
  }

  if (plan.kind === 'fill-open-section') {
    const target = chart.content.sections.find((s) => s.id === plan.sectionId);
    if (!target || target.expression) {
      return {
        ok: false,
        leftId: null,
        rightId: null,
        message: target?.expression
          ? `${plan.sectionLabel} has a written bar count (“${target.expression}”); edit it directly to split.`
          : 'Section not found.',
        adoptedOffset: null,
      };
    }
    const beforeRuns = sectionRuns(chart);
    const beforePlaces = scorePlaces(chart.content.sections);
    target.bars = plan.bars;
    target.barsAuto = false;
    target.boundaryLocked = true;
    const idx = chart.content.sections.indexOf(target);
    const followingSection = chart.content.sections.slice(idx + 1).find(isFollowSection) ?? null;
    let rightId: string | null = followingSection?.id ?? null;
    // Only insert a new blank follow-up section when the filled section is last; when another
    // structural section already follows, leave it in place for the next tap to measure.
    if (!followingSection) {
      const next: Section = {
        ...newSection('Section', 'unknown'),
        bars: null,
        barsAuto: false,
        boundaryLocked: true,
        provenance: 'manual',
      };
      chart.content.sections.splice(idx + 1, 0, next);
      rightId = next.id;
    }
    chart.content.sections = resolveSectionTitles(chart.content.sections);
    keepTempos(chart, beforeRuns);
    const silenced = silencedNote(beforePlaces, chart.content.sections);
    const changed = changedTempos(chart, beforeRuns);
    const extras = [silenced, changed.length ? 'Updated tempo carry-over' : '']
      .filter(Boolean)
      .join('. ');
    const baseMsg = followingSection
      ? `Set ${plan.sectionLabel} to ${plan.bars} ${plan.bars === 1 ? 'bar' : 'bars'}`
      : `Set ${plan.sectionLabel} to ${plan.bars} ${plan.bars === 1 ? 'bar' : 'bars'} and started next section`;
    return {
      ok: true,
      leftId: target.id,
      rightId,
      message: [baseMsg, extras].filter(Boolean).join('. '),
      adoptedOffset: null,
    };
  }

  if (plan.kind !== 'append-section') {
    return { ok: false, leftId: null, rightId: null, message: '', adoptedOffset: null };
  }
  const added: Section = {
    ...newSection('Section', 'unknown'),
    bars: plan.bars,
    barsAuto: false,
    boundaryLocked: true,
    provenance: 'manual',
  };
  chart.content.sections = resolveSectionTitles([...chart.content.sections, added]);
  const created = chart.content.sections.find((s) => s.id === added.id) ?? added;
  const label = sheetLabel(created, chart.content.sections) ?? created.name;
  return {
    ok: true,
    leftId: added.id,
    rightId: null,
    message: `Added ${label} (${plan.bars} ${plan.bars === 1 ? 'bar' : 'bars'})`,
    adoptedOffset: null,
  };
}

export type BoundaryAdjustOutcome = {
  ok: boolean;
  leftBars: number | null;
  rightBars: number | null;
  message: string;
};

/**
 * Pure pre-check returning a refusal message when moving the seam is invalid, or `null` when
 * `adjustSectionBoundary` can safely mutate the chart (preventing no-op Undo snapshots).
 */
export function boundaryAdjustRefusal(
  chart: Chart,
  leftSectionId: string,
  deltaBars: number,
): string | null {
  if (!deltaBars || !Number.isInteger(deltaBars)) return '';
  const { sections } = chart.content;
  const left = sections.find((s) => s.id === leftSectionId);
  const right = mergeTarget(sections, leftSectionId);
  if (!left || !right) return 'No adjacent section boundary.';
  const leftCount = sectionBars(left);
  const rightCount = sectionBars(right);
  if (leftCount === null || rightCount === null) {
    return 'Both sections need a bar count to adjust their boundary.';
  }
  if (left.changes.some(isGradualChange) || right.changes.some(isGradualChange)) {
    return 'Edit gradual tempo ramps in Timing before moving this boundary.';
  }
  const nextLeft = leftCount + deltaBars;
  const nextRight = rightCount - deltaBars;
  if (nextLeft < 1 || nextRight < 1 || nextLeft > LAST_BAR || nextRight > LAST_BAR) {
    return 'Each section must keep at least 1 bar.';
  }
  const allTimings = sectionTimings(
    sections,
    chart.content.bpm,
    chart.content.meter || '4/4',
    chart.content.tempoUnit,
  );
  const leftRuns = allTimings.get(left.id)?.runs ?? [];
  const rightRuns = allTimings.get(right.id)?.runs ?? [];
  const seamNeedsChange =
    leftRuns.length > 0 && rightRuns.length > 0 && !sameRunTempo(leftRuns.at(-1)!, rightRuns[0]);
  const { leftNotes, rightNotes, maxChangeNote, leftChanges, rightChanges } = previewFoldedNotes(
    left,
    right,
    leftCount,
    rightCount,
    nextLeft,
    seamNeedsChange,
  );
  if (leftChanges > MAX_CHANGES || rightChanges > MAX_CHANGES) {
    return 'Too many mid-section changes to move this boundary.';
  }
  if (
    leftNotes.length > MAX_NOTES ||
    rightNotes.length > MAX_NOTES ||
    maxChangeNote > MAX_CHANGE_NOTE
  ) {
    return 'Notes in these sections are too long to combine at this boundary.';
  }
  return null;
}

/** Pure pre-check so callers avoid pushing empty Undo entries on invalid boundary nudges. */
export function canAdjustSectionBoundary(
  chart: Chart,
  leftSectionId: string,
  deltaBars: number,
): boolean {
  return boundaryAdjustRefusal(chart, leftSectionId, deltaBars) === null;
}

function previewFoldedNotes(
  left: Section,
  right: Section,
  leftCount: number,
  rightCount: number,
  nextLeft: number,
  seamNeedsChange: boolean,
) {
  const leftExtra = left.changes
    .filter((change) => change.bar < 2 || change.bar > leftCount)
    .map((change) => change.note);
  const rightExtra = right.changes
    .filter((change) => change.bar < 2 || change.bar > rightCount)
    .map((change) => change.note);
  const seamNotes = [
    ...left.changes.filter((c) => c.bar >= 2 && c.bar <= leftCount && c.bar === nextLeft + 1),
    ...right.changes.filter(
      (c) => c.bar >= 2 && c.bar <= rightCount && c.bar + leftCount === nextLeft + 1,
    ),
  ].map((c) => c.note);
  const leftNotes = leftExtra.some((n) => n.trim())
    ? appendNote(left.notes, leftExtra)
    : left.notes;
  let rightNotes = rightExtra.some((n) => n.trim())
    ? appendNote(right.notes, rightExtra)
    : right.notes;
  if (seamNotes.some((n) => n.trim())) rightNotes = appendNote(seamNotes.join('\n'), [rightNotes]);

  const byBarNotes = new Map<number, string>();
  const addBarNote = (bar: number, note: string) => {
    if (bar === nextLeft + 1) return;
    const prev = byBarNotes.get(bar) ?? '';
    byBarNotes.set(bar, appendNote(prev, [note]));
  };
  for (const c of left.changes) if (c.bar >= 2 && c.bar <= leftCount) addBarNote(c.bar, c.note);
  if (seamNeedsChange) addBarNote(leftCount + 1, '');
  for (const c of right.changes)
    if (c.bar >= 2 && c.bar <= rightCount) addBarNote(c.bar + leftCount, c.note);
  let maxChangeNote = 0;
  let leftChanges = 0;
  let rightChanges = 0;
  for (const [bar, text] of byBarNotes.entries()) {
    if (text.length > maxChangeNote) maxChangeNote = text.length;
    if (bar <= nextLeft) leftChanges++;
    else if (bar > nextLeft + 1) rightChanges++;
  }
  return { leftNotes, rightNotes, maxChangeNote, leftChanges, rightChanges };
}

type Runs = SectionTiming['runs'];

const runAtOffset = (runs: Runs, offset: number) => runs.findLast((run) => run.offset <= offset)!;

const counts = ({ meter, unit }: Tempo) => writtenUnit(meter) && (unit ?? writtenUnit(meter));
const sameRunTempo = (a: Tempo, b: Tempo) =>
  a.bpm === b.bpm && a.meter === b.meter && counts(a) === counts(b);

const sliceRuns = (runs: Runs, from: number, to: number): Runs => {
  const start = { ...runAtOffset(runs, from), offset: 0 };
  const inside = runs
    .filter((run) => run.offset > from && run.offset < to)
    .map((run) => ({ ...run, offset: run.offset - from }));
  const out: Runs = [start];
  for (const run of inside) {
    if (!sameRunTempo(out.at(-1)!, run)) out.push(run);
  }
  return out;
};

function appendNote(existing: string, extras: readonly string[]) {
  return [existing, ...extras]
    .map((text) => text.trim())
    .filter((text, index, all) => text && all.indexOf(text) === index)
    .join('\n');
}

/**
 * Moves the boundary between `leftSectionId` and the immediately following section by `deltaBars`,
 * keeping their combined bar length steady, preserving every bar's tempo and metre across both
 * halves and all following sections (including reversible +n / -n moves), preserving every drummer
 * note, and reporting any silenced score.
 */
export function adjustSectionBoundary(
  chart: Chart,
  leftSectionId: string,
  deltaBars: number,
): BoundaryAdjustOutcome {
  if (!deltaBars || !Number.isInteger(deltaBars)) {
    return { ok: false, leftBars: null, rightBars: null, message: '' };
  }
  const { sections } = chart.content;
  const left = sections.find((s) => s.id === leftSectionId);
  const right = mergeTarget(sections, leftSectionId);
  if (!left || !right) {
    return {
      ok: false,
      leftBars: null,
      rightBars: null,
      message: 'No adjacent section boundary.',
    };
  }
  const leftCount = sectionBars(left);
  const rightCount = sectionBars(right);
  if (leftCount === null || rightCount === null) {
    return {
      ok: false,
      leftBars: leftCount,
      rightBars: rightCount,
      message: 'Both sections need a bar count to adjust their boundary.',
    };
  }
  if (left.changes.some(isGradualChange) || right.changes.some(isGradualChange)) {
    return {
      ok: false,
      leftBars: leftCount,
      rightBars: rightCount,
      message: 'Edit gradual tempo ramps in Timing before moving this boundary.',
    };
  }

  const nextLeft = leftCount + deltaBars;
  const nextRight = rightCount - deltaBars;
  if (nextLeft < 1 || nextRight < 1 || nextLeft > LAST_BAR || nextRight > LAST_BAR) {
    return {
      ok: false,
      leftBars: leftCount,
      rightBars: rightCount,
      message: 'Each section must keep at least 1 bar.',
    };
  }
  const allTimings = sectionTimings(
    sections,
    chart.content.bpm,
    chart.content.meter || '4/4',
    chart.content.tempoUnit,
  );
  const beforeRuns = sectionRuns(chart);
  const beforePlaces = scorePlaces(sections);
  const leftRuns = beforeRuns.get(left.id) ?? [];
  const rightRuns = beforeRuns.get(right.id) ?? [];
  const seamNeedsChange =
    leftRuns.length > 0 && rightRuns.length > 0 && !sameRunTempo(leftRuns.at(-1)!, rightRuns[0]);
  const preview = previewFoldedNotes(left, right, leftCount, rightCount, nextLeft, seamNeedsChange);
  if (
    preview.leftNotes.length > MAX_NOTES ||
    preview.rightNotes.length > MAX_NOTES ||
    preview.maxChangeNote > MAX_CHANGE_NOTE ||
    preview.leftChanges > MAX_CHANGES ||
    preview.rightChanges > MAX_CHANGES
  ) {
    return {
      ok: false,
      leftBars: leftCount,
      rightBars: rightCount,
      message:
        preview.leftChanges > MAX_CHANGES || preview.rightChanges > MAX_CHANGES
          ? 'Too many mid-section changes to move this boundary.'
          : 'Notes in these sections are too long to combine at this boundary.',
    };
  }
  const following = allTimings.get(right.id)!.following;
  const totalBars = leftCount + rightCount;

  // Combine per-bar tempo runs across left + right, then slice cleanly at the new seam.
  const combinedRuns: Runs = [
    ...leftRuns,
    ...rightRuns.map((run) => ({ ...run, offset: run.offset + leftCount })),
  ];
  const nextLeftRuns = sliceRuns(combinedRuns, 0, nextLeft);
  const nextRightRuns = sliceRuns(combinedRuns, nextLeft, totalBars);

  // Never discard notes from bar-1 or unplayed changes; fold them safely into section notes.
  const leftBar1Notes = left.changes
    .filter((change) => change.bar < 2 || change.bar > leftCount)
    .map((change) => change.note);
  const rightUnplayedNotes = right.changes
    .filter((change) => change.bar < 2 || change.bar > rightCount)
    .map((change) => change.note);
  if (leftBar1Notes.some((n) => n.trim())) left.notes = appendNote(left.notes, leftBar1Notes);
  if (rightUnplayedNotes.some((n) => n.trim()))
    right.notes = appendNote(right.notes, rightUnplayedNotes);

  // Collect played mid-section changes in absolute 1-based bars across 2..totalBars, joining
  // notes if two changes ever share the same bar.
  const byBar = new Map<number, Section['changes'][number]>();
  const putChange = (bar: number, incoming: Section['changes'][number]) => {
    const existing = byBar.get(bar);
    if (!existing) {
      byBar.set(bar, { ...incoming, bar });
      return;
    }
    byBar.set(bar, {
      ...existing,
      ...incoming,
      bar,
      bpm: incoming.bpm ?? existing.bpm,
      meter: incoming.meter || existing.meter,
      ...(incoming.tempoUnit || existing.tempoUnit
        ? { tempoUnit: incoming.tempoUnit ?? existing.tempoUnit }
        : {}),
      note: appendNote(existing.note, [incoming.note]),
    });
  };
  for (const change of left.changes) {
    if (change.bar >= 2 && change.bar <= leftCount) putChange(change.bar, change);
  }
  // Synthesize an explicit change at the old seam (bar `leftCount + 1`) whenever `right`
  // originally started at a different tempo/metre than `left` ended on (including `section`-only
  // tempo returns!).
  const oldLeftEnd = leftRuns.at(-1)!;
  const oldRightStart = rightRuns[0];
  if (!sameRunTempo(oldLeftEnd, oldRightStart)) {
    putChange(leftCount + 1, {
      id: uid(),
      bar: leftCount + 1,
      bpm: oldRightStart.bpm && oldRightStart.bpm !== oldLeftEnd.bpm ? oldRightStart.bpm : null,
      meter: oldRightStart.meter === oldLeftEnd.meter ? '' : oldRightStart.meter,
      ...(oldRightStart.unit && { tempoUnit: oldRightStart.unit }),
      note: '',
    });
  }
  for (const change of right.changes) {
    if (change.bar >= 2 && change.bar <= rightCount) putChange(change.bar + leftCount, change);
  }

  // Ensure every tempo transition inside `nextLeftRuns` and `nextRightRuns` has a change slot.
  for (const run of nextLeftRuns) {
    if (run.offset > 0 && !byBar.has(run.offset + 1)) {
      byBar.set(run.offset + 1, {
        id: uid(),
        bar: run.offset + 1,
        bpm: run.bpm || null,
        meter: run.meter,
        ...(run.unit && { tempoUnit: run.unit }),
        note: '',
      });
    }
  }
  for (const run of nextRightRuns) {
    if (run.offset > 0 && !byBar.has(nextLeft + run.offset + 1)) {
      byBar.set(nextLeft + run.offset + 1, {
        id: uid(),
        bar: nextLeft + run.offset + 1,
        bpm: run.bpm || null,
        meter: run.meter,
        ...(run.unit && { tempoUnit: run.unit }),
        note: '',
      });
    }
  }

  const allChanges = [...byBar.values()].sort((a, b) => a.bar - b.bar);
  left.changes = allChanges.filter((change) => change.bar <= nextLeft);
  const seamChange = allChanges.find((change) => change.bar === nextLeft + 1);
  right.changes = allChanges
    .filter((change) => change.bar > nextLeft + 1)
    .map((change) => ({ ...change, bar: change.bar - nextLeft }));

  // Clear section-only scopes on `left` and start overrides/scopes on `right` so `keepTempos`
  // and `carryOn` express exact bar-by-bar tempos without stale scope bleed.
  for (const key of ['bpmScope', 'meterScope', 'changeScope'] as const) {
    delete left[key];
    delete right[key];
  }
  right.bpm = seamChange?.bpm ?? null;
  right.meter = seamChange?.meter ?? '';
  if (seamChange?.tempoUnit) right.tempoUnit = seamChange.tempoUnit;
  else delete right.tempoUnit;
  if (seamChange?.note.trim()) right.notes = appendNote(seamChange.note, [right.notes]);

  delete left.expression;
  delete right.expression;
  left.bars = nextLeft;
  left.barsAuto = false;
  left.barsConfident = undefined;
  left.boundaryLocked = true;
  right.bars = nextRight;
  right.barsAuto = false;
  right.barsConfident = undefined;
  right.boundaryLocked = true;

  beforeRuns.set(left.id, nextLeftRuns);
  beforeRuns.set(right.id, nextRightRuns);
  keepTempos(
    chart,
    new Map([
      [left.id, nextLeftRuns],
      [right.id, nextRightRuns],
    ]),
  );
  carryOn(chart, right, following);
  keepTempos(chart, beforeRuns);

  const leftLabel = sheetLabel(left, sections) ?? left.name;
  const rightLabel = sheetLabel(right, sections) ?? right.name;
  const silenced = silencedNote(beforePlaces, sections);
  const changed = changedTempos(chart, beforeRuns);
  const extras = [silenced, changed.length ? 'Updated tempo carry-over' : '']
    .filter(Boolean)
    .join('. ');

  return {
    ok: true,
    leftBars: nextLeft,
    rightBars: nextRight,
    message: [`${leftLabel} ${nextLeft} · ${rightLabel} ${nextRight}`, extras]
      .filter(Boolean)
      .join('. '),
  };
}

export type WaveformSeam = {
  leftId: string;
  rightId: string;
  leftLabel: string;
  rightLabel: string;
  time: number;
  barLength: number;
  /** Unclipped media start of the left section, for multi-tempo drag preview mapping. */
  leftStart: number;
  leftBars: number;
  rightBars: number;
  combinedRuns: SectionTiming['runs'];
};

/** Maps a dragged pointer time onto a clamped bar delta across both sections' tempo/metre runs. */
export function seamDeltaForTime(seam: WaveformSeam, pointerTime: number): number {
  const minDelta = 1 - seam.leftBars;
  const maxDelta = seam.rightBars - 1;
  if (seam.combinedRuns.length > 0 && seam.combinedRuns.every((run) => run.bpm > 0)) {
    const targetBar = Math.round(
      barsInSeconds(seam.combinedRuns, Math.max(0, pointerTime - seam.leftStart)),
    );
    return Math.max(minDelta, Math.min(maxDelta, targetBar - seam.leftBars));
  }
  const rawDelta = Math.round((pointerTime - seam.time) / seam.barLength);
  return Math.max(minDelta, Math.min(maxDelta, rawDelta));
}

/** Computes the exact media timestamp where a seam lands after shifting by `deltaBars`. */
export function seamPreviewTime(seam: WaveformSeam, deltaBars: number): number {
  if (seam.combinedRuns.length > 0 && seam.combinedRuns.every((run) => run.bpm > 0)) {
    return seam.leftStart + secondsInBars(seam.combinedRuns, seam.leftBars + deltaBars);
  }
  return seam.time + deltaBars * seam.barLength;
}

/**
 * Lists all adjustable seams between consecutive sections on the waveform timeline (excluding cue
 * gaps and sections without bar counts).
 */
export function waveformSeams(
  chart: Chart,
  sections: readonly MediaSection[],
  tempo: Tempo,
): WaveformSeam[] {
  const rows = sheetLines(chart.content.sections);
  const timings = sectionTimings(
    chart.content.sections,
    tempo.bpm,
    tempo.meter || '4/4',
    tempo.unit,
  );
  const seams: WaveformSeam[] = [];
  for (let i = 0; i < sections.length - 1; i++) {
    const leftMedia = sections[i];
    const rightMedia = sections[i + 1];
    if (Math.abs(rightMedia.start - leftMedia.end) > 0.1) continue;
    const leftIdx = rows.findIndex((r) => r.id === leftMedia.id);
    if (leftIdx < 0 || rows[leftIdx + 1]?.id !== rightMedia.id) continue;
    const leftRow = rows[leftIdx];
    const rightRow = rows[leftIdx + 1];
    if (leftRow.cue || rightRow.cue) continue;
    const leftBars = sectionBars(leftRow);
    const rightBars = sectionBars(rightRow);
    if (leftBars === null || rightBars === null) continue;
    const leftRuns = timings.get(leftRow.id)?.runs ?? [];
    const rightRuns = timings.get(rightRow.id)?.runs ?? [];
    const run = leftRuns.at(-1);
    const bLen = run && run.bpm > 0 ? barLength(run) : tempo.bpm > 0 ? barLength(tempo) : 0;
    if (!bLen) continue;
    const combinedRuns: SectionTiming['runs'] =
      leftRuns.length > 0 && rightRuns.length > 0
        ? sliceRuns(
            [...leftRuns, ...rightRuns.map((r) => ({ ...r, offset: r.offset + leftBars }))],
            0,
            leftBars + rightBars,
          )
        : [{ offset: 0, ...tempo }];
    const leftStart =
      leftRuns.length > 0 && leftRuns.every((r) => r.bpm > 0)
        ? rightMedia.start - secondsInBars(leftRuns, leftBars)
        : leftMedia.start;
    seams.push({
      leftId: leftRow.id,
      rightId: rightRow.id,
      leftLabel: leftMedia.label,
      rightLabel: rightMedia.label,
      time: rightMedia.start,
      barLength: bLen,
      leftStart,
      leftBars,
      rightBars,
      combinedRuns,
    });
  }
  return seams;
}

/** Finds the nearest adjustable seam to `mediaTime`, within `maxSeconds`. */
export function findNearestSeam(
  seams: readonly WaveformSeam[],
  mediaTime: number,
  maxSeconds = Infinity,
): WaveformSeam | null {
  let best: WaveformSeam | null = null;
  let bestDist = maxSeconds;
  for (const seam of seams) {
    const dist = Math.abs(seam.time - mediaTime);
    if (dist < bestDist || (best === null && dist <= bestDist)) {
      bestDist = dist;
      best = seam;
    }
  }
  return best;
}
