import {
  computeSectionSpans,
  hasValidLyricTiming,
  sectionLyricLines,
  snapBarCount,
} from '@/lib/bar-detection';
import { pluralize } from '@/lib/format';
import type { Chart, LyricLine } from '@/lib/model-core';
import { barLength, barsInSeconds, sectionTimings, type Tempo } from '@/lib/section-tempo';
import { sheetLabel, vocalEntryLabel, vocalOffset } from '@/lib/sheet';
import { isUntouchedLyricStart } from '@/lib/slicing-state';
import { timingOptions } from '@/lib/song-tempo';
import { tempoText, writtenBeatSeconds } from '@/lib/tempo-unit';
import { usePreferences } from './preferences';
import { PillSheet } from './ui';
import styles from './timing-inspector.module.css';

function tempoLine(tempo: Tempo) {
  const { bpm, meter } = tempo;
  return [
    bpm ? tempoText(tempo) : 'No BPM',
    meter || '4 beats assumed',
    bpm ? `${barLength(tempo).toFixed(2)} s/bar` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

function LineTimes({ lines, summary = 'Line timings' }: { lines: LyricLine[]; summary?: string }) {
  return (
    <details>
      <summary>{summary}</summary>
      <table>
        <thead>
          <tr>
            <th>Lyric line</th>
            <th>Start (s)</th>
            <th>To next (s)</th>
          </tr>
        </thead>
        <tbody>
          {lines.map(({ id, text, time }, i) => {
            const next = lines[i + 1]?.time;
            return (
              <tr key={id}>
                <th scope="row">
                  {i + 1}. {text}
                </th>
                <td>{time?.toFixed(2) ?? '—'}</td>
                <td>{time != null && next != null ? (next - time).toFixed(2) : '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </details>
  );
}

export function TimingInspector({
  chart,
  duration,
  onClose,
}: {
  chart: Chart;
  duration: number | null;
  onClose: () => void;
}) {
  const { prefs } = usePreferences();
  const {
    source,
    content: { bpm, meter, tempoUnit, sections },
  } = chart;
  const timed = source.lines.filter((line) => line.time != null).length;
  const visible = isUntouchedLyricStart(chart)
    ? []
    : sections.filter((s) => !s.candidate && !s.cue);
  const spans = computeSectionSpans(sections, source, timingOptions(chart.content, duration));
  const timings = sectionTimings(sections, bpm, meter, tempoUnit);

  return (
    <PillSheet
      title="Timing inspector"
      subtitle={tempoLine({ bpm: bpm ?? 0, meter, unit: tempoUnit })}
      size="tall"
      onClose={onClose}
    >
      <div className={styles.inspector}>
        <p>
          {source.lines.length
            ? `${timed} of ${pluralize(source.lines.length, 'lyric line')} timed`
            : 'No lyrics'}
        </p>
        {!hasValidLyricTiming(source) && (
          <p>Bar estimates need complete, ordered lyric timestamps.</p>
        )}
        {timed > 0 && <LineTimes lines={source.lines} />}
        {!visible.length && <p>No chart sections.</p>}
        {visible.map((section, index) => {
          const { id, bars, barsAuto, provenance } = section;
          const { runs } = timings.get(id)!;
          const span = spans.get(id);
          const seconds = span && span.end - span.start;
          const raw = seconds && runs[0].bpm ? barsInSeconds(runs, seconds) : null;
          const snap = raw == null ? null : snapBarCount(raw);
          const lines = sectionLyricLines(section, source).filter((line) => line.text.trim());
          const first = lines[0],
            last = lines.at(-1);
          const offset = vocalOffset(section);
          return (
            <section key={id}>
              <h3>
                {index + 1}. {sheetLabel(section, sections, prefs.sectionNumbering) || section.name}
              </h3>
              {runs.map((run) => (
                <p key={run.offset}>
                  {runs.length > 1 && `Bar ${run.offset + 1} · `}
                  {tempoLine(run)}
                </p>
              ))}
              <dl>
                <dt>Timed span</dt>
                <dd>
                  {span
                    ? `${span.start.toFixed(2)}–${span.end.toFixed(2)} s (${seconds!.toFixed(2)} s)`
                    : 'Unavailable'}
                </dd>
                {raw != null && (
                  <>
                    <dt>Raw → snapped bars</dt>
                    <dd>
                      {raw.toFixed(2)} → {snap?.bars ?? '—'}
                    </dd>
                  </>
                )}
                {snap && (
                  <>
                    <dt>Lyric timing fit</dt>
                    <dd>
                      {snap.confident ? 'Confident' : 'Uncertain'} · {snap.errorBars.toFixed(3)} bar
                      error
                    </dd>
                  </>
                )}
                <dt>Saved bars</dt>
                <dd>
                  {section.expression ||
                    (bars == null ? 'Unset' : `${bars} · ${barsAuto ? 'automatic' : 'manual'}`)}
                  {barsAuto &&
                    bars != null &&
                    section.barsConfident != null &&
                    (section.barsConfident ? ' · confident' : ' · uncertain')}
                </dd>
                {first?.time != null && (
                  <>
                    <dt>First lyric</dt>
                    <dd>
                      {first.time.toFixed(2)} s · {first.text}
                    </dd>
                  </>
                )}
                {last?.time != null && last !== first && (
                  <>
                    <dt>Last lyric</dt>
                    <dd>
                      {last.time.toFixed(2)} s · {last.text}
                    </dd>
                  </>
                )}
                {span && first?.time != null && runs[0].bpm > 0 && (
                  <>
                    <dt>Downbeat vs first lyric</dt>
                    <dd>
                      {(span.start - first.time).toFixed(2)} s ·{' '}
                      {((span.start - first.time) / writtenBeatSeconds(runs[0])).toFixed(2)} beats
                    </dd>
                  </>
                )}
                {offset !== undefined && (
                  <>
                    <dt>Vocal entry set by you</dt>
                    <dd>{vocalEntryLabel(offset, runs[0].meter, runs[0].unit)}</dd>
                  </>
                )}
                <dt>Section source</dt>
                <dd>{provenance.replaceAll('-', ' ')}</dd>
                {provenance !== 'manual' && (
                  <>
                    <dt>Detection confidence</dt>
                    <dd>{section.confidence}</dd>
                    <dt>Boundary confidence</dt>
                    <dd>{section.boundaryConfidence}</dd>
                  </>
                )}
              </dl>
              {lines.some((line) => line.time != null) && (
                <LineTimes lines={lines} summary="Section lyric timings" />
              )}
              {provenance !== 'manual' && section.evidence && <p>{section.evidence}</p>}
            </section>
          );
        })}
      </div>
    </PillSheet>
  );
}
