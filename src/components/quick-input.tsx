'use client';

import { useAppRouter as useRouter } from '@/lib/navigation';
import { ChevronRight, Plus } from 'lucide-react';
import { useDeferredValue, useId, useMemo, useRef, useState } from 'react';
import type { Chart, Song } from '@/lib/model';
import { pluralize } from '@/lib/format';
import { addScript, parseScript, scriptBars, scriptTooLong } from '@/lib/quick-input';
import { leaveAdded } from '@/lib/just-added';
import { noteText, sheetLabel, sheetLines } from '@/lib/sheet';
import { songTempo } from '@/lib/song-tempo';
import { tempoText } from '@/lib/tempo-unit';
import { ChartTimeline } from './chart-timeline';
import { usePreferences } from './preferences';
import { Button } from './ui';
import { SongArt } from './song-art';
import { SetScript } from './set-script';
import { useVisualViewport } from './use-visual-viewport';
import styles from './quick-input.module.css';

type Change = (update: (chart: Chart) => void) => void;

const CHART_LIMIT = 300;

/**
 * A chart typed as a list. It only ever adds: a new chart goes on to the Cut page to place its
 * lyrics, and an existing one keeps every section it has. The preview is the chart as it would
 * be, so what was understood is plain before anything is added.
 */
export function QuickInput({ chart, song, change }: { chart: Chart; song: Song; change: Change }) {
  const router = useRouter();
  const { prefs } = usePreferences();
  const page = useRef<HTMLDivElement>(null);
  const formId = useId();
  const keyboardInteractions = useVisualViewport(page);
  const [text, setText] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const rows = sheetLines(chart.content.sections);
  // Decided once, so the page does not change its mind as its own sections arrive.
  const [adding] = useState(rows.length > 0);
  const [after, setAfter] = useState<string | null>(() => rows.at(-1)?.id ?? null);

  const chartHref = `/charts/${chart.id}/edit`;
  const script = useMemo(() => parseScript(text), [text]);
  const shown = useDeferredValue(script);
  const preview = useMemo(() => {
    if (!shown.entries.length) return null;
    const draft: Chart = {
      ...chart,
      content: { ...chart.content, sections: structuredClone(chart.content.sections) },
    };
    const ids = addScript(draft, shown, adding ? after : undefined);
    const added = draft.content.sections.filter((section) => ids.includes(section.id));
    return { ids, added, content: draft.content };
  }, [shown, chart, adding, after]);

  const count = script.entries.length;
  const room = CHART_LIMIT - chart.content.sections.length;
  const tooLong = scriptTooLong(script) + 1;
  const notice = tooLong
    ? `Shorten section ${tooLong}.`
    : count > room
      ? `Room for ${pluralize(room, 'more section')}.`
      : undefined;
  const canContinue = count > 0 && !notice;
  const bars = preview && scriptBars(preview.added);
  const summary = !count
    ? ''
    : [
        pluralize(count, 'section'),
        bars && pluralize(bars, 'bar'),
        preview && preview.content.bpm && !adding && tempoText(songTempo(preview.content)),
        preview && !adding && preview.content.meter,
      ]
        .filter(Boolean)
        .join(' · ');

  function apply() {
    if (!canContinue) {
      setAnnouncement(notice ?? '');
      return;
    }
    let ids: string[] = [];
    change((current) => {
      ids = addScript(current, script, adding ? after : undefined);
      current.reviewed = true;
      current.view = 'chart';
    });
    if (!adding) {
      router.replace(`/charts/${chart.id}/cut?from=quick`);
      return;
    }
    leaveAdded(chart.id, ids);
    router.replace(chartHref);
  }

  const nextActionLabel = adding
    ? count
      ? `Add ${pluralize(count, 'section')}`
      : 'Add sections'
    : chart.source.lines.length > 0
      ? 'Cut & assign lyrics'
      : 'Open cut page';

  return (
    <div ref={page} {...keyboardInteractions} className={styles.page} data-quick-input>
      <div className={styles.scroll}>
        <header className={styles.header}>
          <SongArt song={song} />
          <div>
            <p>{adding ? 'Quick input · adds to this chart' : 'Quick input'}</p>
            <h1>{song.title}</h1>
            {song.artist && <p>{song.artist}</p>}
          </div>
          <Button
            onClick={() => router.replace(chartHref)}
            title={adding ? 'Back to the chart' : 'Skip quick input'}
          >
            {adding ? 'Cancel' : 'Skip'}
          </Button>
        </header>
        <p className={styles.status} role="status">
          {announcement}
        </p>
        {adding && (
          <label className={styles.place}>
            <span>Add after</span>
            <select value={after ?? ''} onChange={(event) => setAfter(event.target.value || null)}>
              <option value="">The start</option>
              {rows.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.cue
                    ? `Cue: ${noteText(row) || 'Cue'}`
                    : (sheetLabel(row, rows, prefs.sectionNumbering) ?? 'Section')}
                </option>
              ))}
            </select>
          </label>
        )}
        <SetScript
          formId={formId}
          text={text}
          script={script}
          summary={summary}
          notice={notice}
          canReview={canContinue}
          onChange={(nextText) => {
            setText(nextText);
            setAnnouncement('');
          }}
          onReview={apply}
        />
        {preview && (
          <section className={styles.preview} aria-label="Preview">
            <ChartTimeline
              compact
              sections={sheetLines(preview.content.sections)}
              only={preview.ids}
              songBpm={preview.content.bpm}
              meter={preview.content.meter}
              tempoUnit={preview.content.tempoUnit}
            />
          </section>
        )}
      </div>
      <footer className={`gig-dock ${styles.footer}`}>
        <button type="submit" form={formId} className="gig-next" disabled={!canContinue}>
          <span>
            <strong>{nextActionLabel}</strong>
          </span>
          {adding ? (
            <Plus size={18} aria-hidden="true" />
          ) : (
            <ChevronRight size={20} aria-hidden="true" />
          )}
        </button>
      </footer>
    </div>
  );
}
