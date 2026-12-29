'use client';

import { useAppRouter as useRouter } from '@/lib/navigation';
import { ChevronRight, Plus, Scissors } from 'lucide-react';
import { useDeferredValue, useId, useMemo, useRef, useState } from 'react';
import type { Chart, Song } from '@/lib/model';
import { newChartForSong } from '@/lib/chart-names';
import { newSong } from '@/lib/model-core';
import { pluralize } from '@/lib/format';
import { addScript, parseScript, scriptBars, scriptTooLong, type Script } from '@/lib/quick-input';
import { leaveAdded } from '@/lib/just-added';
import { noteText, sheetLabel, sheetLines } from '@/lib/sheet';
import { setSongMeter, songTempo } from '@/lib/song-tempo';
import { tempoText } from '@/lib/tempo-unit';
import { ChartTimeline } from './chart-timeline';
import { usePreferences } from './preferences';
import { useWorkspace } from './workspace';
import { useOpenChart } from './use-open-chart';
import { Button, PillSheet } from './ui';
import { PillHeroButton } from './pill-dock';
import { SongArt } from './song-art';
import { SetScript, type TimingScopeBadge } from './set-script';
import { useVisualViewport } from './use-visual-viewport';
import styles from './quick-input.module.css';

type Change = (update: (chart: Chart) => void) => void;

const CHART_LIMIT = 300;

function readInitialDraftParams() {
  if (typeof window === 'undefined') return { title: '', artist: '' };
  const params = new URLSearchParams(window.location.search);
  return {
    title: (params.get('title') ?? '').slice(0, 300),
    artist: (params.get('artist') ?? '').slice(0, 300),
  };
}

function buildTimingScopes(
  script: Script,
  addedSections: Chart['content']['sections'],
  allSections: Chart['content']['sections'],
  adding: boolean,
  sectionNumbering: 'auto' | 'always' | 'never',
  meter: string,
): TimingScopeBadge[] {
  const scopes: TimingScopeBadge[] = [];
  if (!adding && script.song.bpm != null) {
    scopes.push({
      label: 'Song tempo',
      value: tempoText({
        bpm: script.song.bpm,
        unit: script.song.unit ?? 'quarter',
        meter: script.song.meter ?? meter,
      }),
    });
  }
  if (!adding && script.song.meter) {
    scopes.push({ label: 'Song metre', value: script.song.meter });
  }
  script.entries.forEach((entry, index) => {
    const section = addedSections[index];
    const name =
      (section && sheetLabel(section, allSections, sectionNumbering)) ||
      entry.title ||
      `Section ${index + 1}`;
    if (entry.from.bpm != null) {
      scopes.push({
        label: `From ${name}`,
        value: tempoText({
          bpm: entry.from.bpm,
          unit: entry.from.unit ?? 'quarter',
          meter: entry.from.meter ?? meter,
        }),
      });
    }
    if (entry.from.meter) {
      scopes.push({ label: `From ${name}`, value: entry.from.meter });
    }
    if (entry.own.bpm != null) {
      scopes.push({
        label: `${name} only`,
        value: tempoText({
          bpm: entry.own.bpm,
          unit: entry.own.unit ?? 'quarter',
          meter: entry.own.meter ?? meter,
        }),
      });
    }
    if (entry.own.meter) {
      scopes.push({ label: `${name} only`, value: entry.own.meter });
    }
  });
  return scopes;
}

/**
 * One-Step Quick Input for a brand-new chart (`/charts/new/quick`):
 * inline editable title/artist + script together, creating the chart only on commit so cancelling
 * never leaves empty ghost songs in the library.
 */
export function NewQuickInput() {
  const router = useRouter();
  const { library } = useWorkspace();
  const { prefs } = usePreferences();
  const { createFromScript } = useOpenChart();
  const [initial] = useState(readInitialDraftParams);
  const [title, setTitle] = useState(initial.title);
  const [artist, setArtist] = useState(initial.artist);

  const draft = useMemo(() => {
    const song = newSong(title.trim() || 'Untitled song', artist.trim());
    const chart = newChartForSong(
      song.id,
      [],
      undefined,
      library.looks?.defaultProfile ?? undefined,
    );
    setSongMeter(chart.content, prefs.defaultMeter);
    return { song, chart };
  }, [title, artist, library.looks?.defaultProfile, prefs.defaultMeter]);

  return (
    <QuickInput
      chart={draft.chart}
      song={draft.song}
      draft={{
        title,
        artist,
        onTitleChange: setTitle,
        onArtistChange: setArtist,
        onCancel: () => {
          if (typeof window !== 'undefined' && window.history.length > 1) router.back();
          else router.replace('/');
        },
        onCommit: (script, destination) => createFromScript(title, artist, script, destination),
      }}
    />
  );
}

/**
 * A chart typed as a list. It only ever adds: a lyric-free fresh chart commits straight to the
 * chart (with Arrange in Cut optional), a chart with lyrics goes on to Cut to place words, and
 * an existing chart keeps every section it has.
 */
export function QuickInput({
  chart,
  song,
  change,
  draft,
}: {
  chart: Chart;
  song: Song;
  change?: Change;
  draft?: {
    title: string;
    artist: string;
    onTitleChange: (value: string) => void;
    onArtistChange: (value: string) => void;
    onCancel: () => void;
    onCommit: (script: Script, destination: 'edit' | 'cut') => void;
  };
}) {
  const router = useRouter();
  const { prefs } = usePreferences();
  const page = useRef<HTMLDivElement>(null);
  const formId = useId();
  const keyboardInteractions = useVisualViewport(page);
  const [text, setText] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const rows = sheetLines(chart.content.sections);
  // Decided once, so the page does not change its mind as its own sections arrive.
  const [adding] = useState(!draft && rows.length > 0);
  const [after, setAfter] = useState<string | null>(() => rows.at(-1)?.id ?? null);

  const chartHref = `/charts/${chart.id}/edit`;
  const hasLyrics = chart.source.lines.length > 0;
  const script = useMemo(() => parseScript(text), [text]);
  const shown = useDeferredValue(script);
  const preview = useMemo(() => {
    if (!shown.entries.length) return null;
    const next: Chart = {
      ...chart,
      content: { ...chart.content, sections: structuredClone(chart.content.sections) },
    };
    const ids = addScript(next, shown, adding ? after : undefined);
    const added = next.content.sections.filter((section) => ids.includes(section.id));
    return { ids, added, content: next.content };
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

  const scopes = useMemo(
    () =>
      preview
        ? buildTimingScopes(
            shown,
            preview.added,
            sheetLines(preview.content.sections),
            adding,
            prefs.sectionNumbering,
            preview.content.meter,
          )
        : [],
    [preview, shown, adding, prefs.sectionNumbering],
  );

  function commit(destination: 'edit' | 'cut') {
    if (!canContinue) {
      setAnnouncement(notice ?? '');
      return;
    }
    if (draft) {
      draft.onCommit(script, destination);
      return;
    }
    if (!change) return;
    let ids: string[] = [];
    change((current) => {
      ids = addScript(current, script, adding ? after : undefined);
      current.reviewed = true;
      current.view = 'chart';
    });
    if (!adding && destination === 'cut') {
      router.replace(`/charts/${chart.id}/cut?from=quick`);
      return;
    }
    if (adding) leaveAdded(chart.id, ids);
    router.replace(chartHref);
  }

  const primaryDestination: 'edit' | 'cut' = !adding && hasLyrics ? 'cut' : 'edit';
  const showCutOption = !adding && !hasLyrics;

  const nextActionLabel = adding
    ? count
      ? `Add ${pluralize(count, 'section')}`
      : 'Add sections'
    : hasLyrics
      ? 'Cut & assign lyrics'
      : 'Create chart';

  function handleDismiss() {
    if (draft) {
      if (text.trim()) {
        setConfirmDiscard(true);
        return;
      }
      draft.onCancel();
      return;
    }
    router.replace(chartHref);
  }

  return (
    <div ref={page} {...keyboardInteractions} className={styles.page} data-quick-input>
      <div className={styles.scroll}>
        <header className={draft ? styles.draftHeader : styles.header}>
          {!draft && <SongArt song={song} />}
          {draft ? (
            <div className={styles.draftMeta}>
              <h1 className={styles.draftKicker}>Quick input</h1>
              <input
                type="text"
                className={styles.draftTitle}
                aria-label="Song title"
                placeholder="Untitled song"
                maxLength={300}
                value={draft.title}
                onChange={(event) => draft.onTitleChange(event.target.value)}
              />
              <input
                type="text"
                className={styles.draftArtist}
                aria-label="Artist (optional)"
                placeholder="Artist (optional)"
                maxLength={300}
                value={draft.artist}
                onChange={(event) => draft.onArtistChange(event.target.value)}
              />
            </div>
          ) : (
            <div>
              <p>{adding ? 'Quick input · adds to this chart' : 'Quick input'}</p>
              <h1>{song.title}</h1>
              {song.artist && <p>{song.artist}</p>}
            </div>
          )}
          <Button
            onClick={handleDismiss}
            title={draft ? 'Cancel quick input' : adding ? 'Back to the chart' : 'Skip quick input'}
          >
            {draft || adding ? 'Cancel' : 'Skip'}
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
          scopes={scopes}
          notice={notice}
          canReview={canContinue}
          onChange={(nextText) => {
            setText(nextText);
            setAnnouncement('');
          }}
          onReview={() => commit(primaryDestination)}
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
        {showCutOption && (
          <button
            type="button"
            className={styles.cutOption}
            disabled={!canContinue}
            onClick={() => commit('cut')}
          >
            <Scissors size={15} aria-hidden="true" />
            <span>Arrange in Cut</span>
          </button>
        )}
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
      {confirmDiscard && draft && (
        <PillSheet
          title="Discard this script?"
          subtitle="This chart has not been created yet."
          onClose={() => setConfirmDiscard(false)}
          closeLabel="Keep writing"
          actions={
            <>
              <span className="pill-sheet-context">Unsaved script</span>
              <PillHeroButton
                kind="danger"
                onClick={() => {
                  setConfirmDiscard(false);
                  draft.onCancel();
                }}
              >
                Discard
              </PillHeroButton>
            </>
          }
        >
          <p className="muted small">
            Leaving now discards the sections you typed without adding an empty song to your
            library.
          </p>
        </PillSheet>
      )}
    </div>
  );
}
