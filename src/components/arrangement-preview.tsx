import type { Chart } from '@/lib/model';
import { resolvedSheetLines } from '@/lib/sheet';
import { isUntouchedLyricStart } from '@/lib/slicing-state';
import { MusicSummary } from './sheet-music';
import { ChartTimeline } from './chart-timeline';

/** Shared, non-editable preview for the song hub and inline library. */
export function ArrangementPreview({
  chart,
  hideSheetMusic,
}: {
  chart: Chart;
  hideSheetMusic?: boolean;
}) {
  const sections = isUntouchedLyricStart(chart) ? [] : resolvedSheetLines(chart.content.sections);
  if (sections.length)
    return (
      <MusicSummary hidden={hideSheetMusic}>
        <ChartTimeline
          sections={sections}
          songBpm={chart.content.bpm}
          meter={chart.content.meter}
          tempoUnit={chart.content.tempoUnit}
          source={chart.source}
          lyricCues={chart.content.lyricCues}
          compact
        />
      </MusicSummary>
    );
  const lines = chart.source.lines.length
    ? chart.source.lines.map((line) => line.text)
    : chart.source.raw.trim().split('\n').filter(Boolean);
  return lines.length ? (
    <div className="arrangement-lyrics-preview">
      <span>Lyrics only</span>
      <p>
        {lines.slice(0, 3).join('\n')}
        {lines.length > 3 ? '\n…' : ''}
      </p>
    </div>
  ) : (
    <p className="arrangement-empty">Empty chart · open to add sections</p>
  );
}
