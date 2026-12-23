import { applyAutoTimingToChart, computeSectionSpans, snapBarCount } from './bar-detection';
import { beatsPerBar } from './count-in';
import { contentHash, sourceAnalysisKey, type Chart } from './model-core';
import { sectionTimings } from './section-tempo';

export type BeatRecording = { mbid: string; sequences: number[][] };
type Window = { at: number; bpm: number };
export type TimingReview = {
  key: string;
  bpm: number;
  sections: { id: string; bpm: number; uncertain: boolean }[];
  recording?: BeatRecording;
};

function median(numbers: number[]) {
  const sorted = numbers.toSorted((a, b) => a - b);
  const i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2;
}

// Interpolate at both edges. Counting whole detected beats biases short passages.
function position(beats: number[], time: number) {
  let lo = 0,
    hi = beats.length - 1;
  while (hi - lo > 1) {
    const middle = (lo + hi) >>> 1;
    if (beats[middle] <= time) lo = middle;
    else hi = middle;
  }
  return lo + (time - beats[lo]) / (beats[hi] - beats[lo]);
}

function intervals(sequences: number[][], start: number, end: number) {
  return sequences
    .filter((b) => b[0] <= start + 1 && b[b.length - 1] >= end - 1)
    .map((b) => position(b, end) - position(b, start));
}

function agree(values: number[], total: number) {
  if (!values.length) return null;
  const centre = median(values);
  const close = values.filter((v) => Math.abs(v - centre) <= centre * 0.055);
  return close.length > total / 2 ? median(close) : null;
}

/** A tempo needs support across several windows. Drop isolated tracking errors and
 * split votes (including half/double disagreements) rather than averaging them. */
export function recordingTempo(sequences: number[][], duration: number) {
  if (!Number.isFinite(duration) || duration < 16 || duration > 86400 || !sequences.length)
    return null;
  const windows: Window[] = [];
  const width = 4;
  for (let start = 0; start + width <= duration; start += width) {
    const beats = agree(intervals(sequences, start, start + width), sequences.length);
    if (!beats) continue;
    const bpm = (beats * 60) / width;
    if (bpm >= 40 && bpm <= 250) windows.push({ at: start + width / 2, bpm });
  }
  const sustained = windows.filter(({ at, bpm }, index) =>
    [windows[index - 1], windows[index + 1]].some(
      (other) =>
        other && Math.abs(other.at - at) === width && Math.abs(other.bpm - bpm) < 0.08 * bpm,
    ),
  );
  // A duration-weighted cluster resists sparse outliers, free introductions and fades.
  const bins = new Map<number, number>();
  for (const { bpm } of sustained) {
    for (let k = Math.round(bpm * 0.96); k <= Math.round(bpm * 1.04); k++)
      bins.set(k, (bins.get(k) ?? 0) + 1);
  }
  const peak = [...bins].sort((a, b) => b[1] - a[1])[0];
  if (!peak || peak[1] * width < duration * 0.35 || sustained.length * width < duration * 0.55)
    return null;
  const centre = median(
    sustained.filter((w) => Math.abs(w.bpm - peak[0]) <= 0.045 * w.bpm).map((w) => w.bpm),
  );
  const main = sustained.filter((w) => Math.abs(w.bpm - centre) <= 0.05 * centre);
  return { bpm: Math.round(median(main.map((w) => w.bpm))), windows: sustained };
}

export function reviewKey(chart: Chart) {
  const { bpm, bpmAuto, meter, sections, dismissedSpots } = chart.content;
  return JSON.stringify([
    chart.id,
    sourceAnalysisKey(chart.source),
    bpm,
    bpmAuto,
    meter,
    contentHash(sections),
    dismissedSpots,
  ]);
}

export function hasManualTempo({ content }: Chart) {
  return content.bpmAuto === false || (content.bpm !== null && !content.bpmAuto);
}

/** Timing the drummer gave: a tempo, a section tempo or change, a counted bar or a vocal entry.
 * Estimates and automatic tempos are not theirs. */
function hasUserTiming(chart: Chart) {
  return (
    hasManualTempo(chart) ||
    chart.content.sections.some(
      (section) =>
        section.bpm ||
        section.changes.length ||
        ((section.bars !== null || section.expression) && !section.cue && !section.barsAuto) ||
        section.vocalDelayBeats !== undefined ||
        section.pickupBeats !== undefined,
    )
  );
}

/** No tempo at all and none of the drummer's own timing: the recording can fill it in
 * without asking. A tempo the drummer cleared (`bpmAuto: false`) is their choice. */
export function isUntimed(chart: Chart) {
  return chart.content.bpm === null && !hasUserTiming(chart);
}

export function proposeTiming(
  chart: Chart,
  duration: number,
  recording: BeatRecording,
  initial = false,
): TimingReview | null {
  const { content, source } = chart;
  // A reliable recording match doesn't guarantee the lyrics are from the same edit.
  if (
    source.timing?.duration &&
    Math.abs(source.timing.duration - duration) > Math.max(2, duration * 0.01)
  )
    return null;
  const map = recordingTempo(recording.sequences, duration);
  if (!map) return null;
  const { bpm, sections } = content;
  const changeSong =
    !bpm ||
    Math.abs(map.bpm - bpm) > (initial && hasManualTempo(chart) ? 0 : Math.max(3, bpm * 0.04));
  // Only a lookup already under way when the drummer chose a BPM can offer to replace it.
  if (!initial && changeSong && hasManualTempo(chart)) return null;
  const main = changeSong ? map.bpm : bpm;
  const review: TimingReview = { key: reviewKey(chart), bpm: main, sections: [], recording };
  const spans = computeSectionSpans(sections, source, {
    bpm: main,
    meter: content.meter,
    duration,
  });
  const timings = sectionTimings(sections, main, content.meter);
  for (const section of sections) {
    const span = spans.get(section.id);
    const timing = timings.get(section.id);
    if (!span || !timing || section.bpm || section.changes.length || timing.runs[0].bpm !== main)
      continue;
    const local = map.windows.filter((w) => w.at >= span.start && w.at < span.end);
    if (local.length < 2) continue;
    const value = median(local.map((w) => w.bpm));
    if (Math.abs(value - main) < 0.1 * main) continue;
    const cluster = local.filter((w) => Math.abs(w.bpm - value) < 0.08 * value);
    if (
      cluster.length < 2 ||
      cluster.length < local.length * 0.6 ||
      cluster.length * 4 < (span.end - span.start) * 0.5
    )
      continue;
    review.sections.push({
      id: section.id,
      bpm: Math.round(median(cluster.map((w) => w.bpm))),
      uncertain:
        cluster.length * 4 < (span.end - span.start) * 0.8 || recording.sequences.length < 2,
    });
  }
  // Even an unchanged main pulse can refine bar counts on a new chart.
  return changeSong || review.sections.length || initial ? review : null;
}

/** Apply only the version the drummer saw. The recording is transient, the accepted
 * values are plain chart fields and remain available offline. */
export function applyTimingReview(
  chart: Chart,
  review: TimingReview,
  duration: number | null,
  automatic = false,
) {
  if (review.key !== reviewKey(chart)) return false;
  if (automatic && (chart.initialTimingPending ? hasManualTempo(chart) : !isUntimed(chart)))
    return false;
  delete chart.initialTimingPending;
  const { content } = chart;
  const firstTempo = !content.bpm;
  if (content.bpm !== review.bpm) {
    content.bpm = review.bpm;
    content.bpmAuto = automatic;
  }
  const selected = new Map(review.sections.map((row) => [row.id, row]));
  for (const section of content.sections) {
    const local = selected.get(section.id);
    if (!local || section.bpm || section.changes.length) continue;
    section.bpm = local.bpm;
    section.bpmScope = 'section';
  }
  const { barSuggestions } = applyAutoTimingToChart(chart, {
    duration,
    spotGaps: automatic || firstTempo,
  });
  if (!review.recording) return true;
  const timings = sectionTimings(content.sections, content.bpm, content.meter);
  for (const suggestion of barSuggestions) {
    const section = content.sections.find((s) => s.id === suggestion.sectionId);
    if (
      !section?.barsAuto ||
      section.expression ||
      section.changes.length ||
      (section.bpm && !selected.has(section.id))
    )
      continue;
    const { startSeconds: start, endSeconds: end } = suggestion;
    const run = timings.get(section.id)!.runs[0];
    const beats = agree(
      intervals(review.recording.sequences, start, end),
      review.recording.sequences.length,
    );
    if (!beats || Math.abs((beats * 60) / (end - start) - run.bpm) > run.bpm * 0.08) {
      section.barsConfident = false;
      continue;
    }
    const snap = snapBarCount(beats / beatsPerBar(run.meter));
    if (!snap) continue;
    section.bars = snap.bars;
    section.barsConfident =
      snap.confident &&
      !selected.get(section.id)?.uncertain &&
      review.recording.sequences.length >= 2;
  }
  return true;
}
