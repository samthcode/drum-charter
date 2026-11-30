import type { LyricSource, Role } from './model';
import type { AnalysisOptions } from './sectioning';

export type TimingHint = {
  at: number;
  role: Extract<Role, 'intro' | 'instrumental' | 'outro'>;
  start: number;
  end: number;
  evidence: string;
};

/** Line onsets bracket a possible gap; they never establish when a vocal ends. */
export function timingHints(
  source: LyricSource,
  options: Pick<AnalysisOptions, 'timingGapSeconds' | 'timingGapFactor'>,
): TimingHint[] {
  const { lines } = source;
  if (
    !lines.length ||
    source.warnings.some((warning) => /invalid LRC|timing order/i.test(warning)) ||
    lines.some((line) => line.time === null || !Number.isFinite(line.time) || line.time > 86400)
  )
    return [];
  const times = lines.map((line) => line.time!);
  if (times.some((time, i) => i > 0 && time < times[i - 1])) return [];
  const duration = source.timing?.duration;
  if (duration != null && (duration < times.at(-1)! || !Number.isFinite(duration))) return [];
  const gaps = times.slice(1).map((time, i) => time - times[i]);
  const positive = gaps.filter((gap) => gap > 0).sort((a, b) => a - b);
  // Lower median resists a few long gaps in short songs.
  const cadence = positive[Math.floor((positive.length - 1) / 2)] ?? 0;
  const threshold = Math.max(options.timingGapSeconds, cadence * options.timingGapFactor);
  const hints: TimingHint[] = [];
  const add = (at: number, role: TimingHint['role'], start: number, end: number) => {
    const clear = source.timing?.emptyTimes.find((time) => time > start && time < end);
    hints.push({
      at,
      role,
      start,
      end,
      evidence: `${start.toFixed(1)}–${end.toFixed(1)}s: ${
        role === 'intro' ? 'first lyric starts late' : 'long interval without a new lyric onset'
      }.${clear === undefined ? '' : ` Empty lyric cue at ${clear.toFixed(1)}s supports a gap.`} Possible ${role}; vocal sustains, omitted lyrics or a mismatched recording can explain this. Listen to confirm; these are not passage boundaries or bar counts.`,
    });
  };
  if (times[0] >= options.timingGapSeconds) add(0, 'intro', 0, times[0]);
  if (positive.length >= 2)
    gaps.forEach((gap, i) => {
      if (gap >= threshold) add(i + 1, 'instrumental', times[i], times[i + 1]);
    });
  if (duration != null && duration - times.at(-1)! >= threshold)
    add(lines.length, 'outro', times.at(-1)!, duration);
  return hints;
}
