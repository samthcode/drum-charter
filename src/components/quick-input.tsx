'use client';

import { useRouter } from 'next/navigation';
import { ArrowLeft, ChevronLeft, ChevronRight, Pin, RotateCcw } from 'lucide-react';
import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { analyzeInWorker } from '@/lib/analyze-client';
import { toggleLyricCue } from '@/lib/lyric-links';
import {
  contentHash,
  setSectionCustomTitle,
  uid,
  type Chart,
  type LyricLine,
  type Section,
  type Song,
} from '@/lib/model';
import {
  applyScriptLines,
  editScriptLines,
  matchQuickLyrics,
  quickRoleLabel,
  scriptLineExceedsLimits,
  QUICK_ROLES,
  syncScriptLine,
  type ScriptLine,
} from '@/lib/quick-input';
import {
  applyBarText,
  applyCue,
  applyNoteText,
  applySheetRole,
  barText,
  blankSheetLine,
  noteText,
  sheetDisplayRole,
  sheetLabel,
  sheetLines,
} from '@/lib/sheet';
import { hasAnalysisBaseline } from '@/lib/slicing-state';
import { prefersReducedMotion } from '@/lib/motion';
import { ChartTimelinePreview } from './chart-timeline-reading';
import { Button } from './ui';
import { SongArt } from './song-art';
import { SetScript } from './set-script';
import { useVisualViewport } from './use-visual-viewport';
import styles from './quick-input.module.css';

const counts = ['4', '8', '12', '16', '24', '32'];

type Change = (update: (chart: Chart) => void) => void;

export function QuickInput({ chart, song, change }: { chart: Chart; song: Song; change: Change }) {
  const router = useRouter();
  const saveEntry = useRef<() => boolean>(null);
  const page = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const formId = useId();
  useVisualViewport(page);
  const [sectionId, setSectionId] = useState<string | null>(null);
  const [scriptDraft, setScript] = useState<ScriptLine[] | null>(null);
  const [pendingText, setPendingText] = useState<string | null>(null);
  const [reset, setReset] = useState<Section[] | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const visible = sheetLines(chart.content.sections);
  const sections = visible.filter((item) => !item.cue);
  const index = sections.findIndex((item) => item.id === sectionId);
  const section = sections[index];
  const matchedBaseline = hasAnalysisBaseline(chart) ? chart.analysisBaseline!.sections : undefined;
  const [analysis, setAnalysis] = useState<{ source: Chart['source']; sections: Section[] }>();
  const source = chart.source;
  const hasBaseline = Boolean(matchedBaseline);
  useEffect(() => {
    if (hasBaseline || !source.lines.length) return;
    const controller = new AbortController();
    void analyzeInWorker(source, controller.signal).then(
      (sections) => {
        if (!controller.signal.aborted) setAnalysis({ source, sections });
      },
      (reason) => {
        if (!controller.signal.aborted)
          setAnnouncement(reason instanceof Error ? reason.message : 'Lyric analysis unavailable.');
      },
    );
    return () => controller.abort();
  }, [hasBaseline, source]);
  const detected = matchedBaseline ?? (analysis?.source === source ? analysis.sections : []);
  const canReset = Boolean(
    matchedBaseline?.length && contentHash(chart.content.sections) === contentHash(matchedBaseline),
  );
  const chartHref = `/charts/${chart.id}/edit`;
  const chartLimit = 300 - (chart.content.sections.length - sections.length);
  const savedScript =
    scriptDraft ??
    sections.map((row) => ({
      text: syncScriptLine(row),
      sectionId: row.id,
    }));
  const scriptEdited = pendingText !== null;
  const script = scriptEdited ? editScriptLines(savedScript, pendingText) : savedScript;
  const scriptSections = script.filter((line) => line.text.trim());
  const oversizedLine = !section
    ? script.findIndex((line) => scriptLineExceedsLimits(line.text)) + 1
    : 0;

  const canReview =
    scriptSections.length > 0 && scriptSections.length <= chartLimit && !oversizedLine;

  function applyScript() {
    if (!scriptEdited) return scriptSections[0]?.sectionId;
    if (oversizedLine) {
      setAnnouncement(`Shorten line ${oversizedLine} to save the arrangement.`);
      return false;
    }
    if (scriptSections.length > chartLimit) {
      setAnnouncement(`This chart has room for ${chartLimit} script sections.`);
      return false;
    }
    const result = applyScriptLines(script, chart.content.sections);
    if (contentHash(result.rows) !== contentHash(chart.content.sections)) {
      change((current) => {
        current.content.sections = result.rows;
        current.reviewed = true;
        current.view = 'chart';
      });
      setReset(null);
    }
    setScript(result.lines);
    setPendingText(null);
    setAnnouncement('');
    return result.lines.find((line) => line.sectionId)?.sectionId;
  }

  function close() {
    const saved = section ? saveEntry.current?.() : applyScript();
    if (saved !== false) router.replace(chartHref);
  }

  function openSection(id: string) {
    setSectionId(id);
    scroll.current?.scrollTo(0, 0);
  }

  function showScript() {
    setSectionId(null);
    scroll.current?.scrollTo(0, 0);
    requestAnimationFrame(() => {
      document.getElementById('script-heading')?.focus({ preventScroll: true });
    });
  }

  const following = section ? visible[visible.indexOf(section) + 1] : undefined;
  const cue = following?.cue ? following : undefined;

  function saveSection(draft: Section, cueText: string) {
    const cueChanged = cueText !== (cue ? noteText(cue) : '');
    if (!cue && cueText && chart.content.sections.length >= 300) {
      setAnnouncement('The chart has reached its 300-row limit. Remove a row before adding a cue.');
      return false;
    }
    if (section === draft && !cueChanged) return true;

    const previousLine = script.find((line) => line.sectionId === draft.id);
    const text = syncScriptLine(draft, previousLine?.text);
    const next = { ...draft, scriptLine: text === syncScriptLine(draft, '') ? undefined : text };
    change((current) => {
      const rows = current.content.sections;
      const position = rows.findIndex((row) => row.id === draft.id);
      if (position < 0) return;
      rows[position] = next;
      if (cueChanged) {
        const cueIndex = cue ? rows.findIndex((row) => row.id === cue.id) : -1;
        if (cueText) {
          const cueRow = cue ? { ...cue } : blankSheetLine();
          applyCue(cueRow);
          applyNoteText(cueRow, cueText);
          rows.splice(cueIndex < 0 ? position + 1 : cueIndex, Number(cueIndex >= 0), cueRow);
        } else if (cueIndex >= 0) rows.splice(cueIndex, 1);
      }
      current.view = 'chart';
    });
    setScript(script.map((line) => (line.sectionId === draft.id ? { ...line, text } : line)));
    setReset(null);
    setAnnouncement('Section saved.');
    return true;
  }

  function startFresh() {
    setReset(structuredClone(chart.content.sections));
    change((current) => {
      current.content.sections = [];
      current.reviewed = true;
      current.view = 'chart';
    });
    setAnnouncement('Detected sections cleared. Lyrics are still available.');
    setScript([]);
    setPendingText(null);
    showScript();
  }

  return (
    <div ref={page} className={styles.page} data-quick-input>
      <div ref={scroll} className={styles.scroll}>
        <header className={styles.header} data-has-back={Boolean(section)}>
          {section && (
            <Button
              className={styles.scriptBack}
              title="Back to quick input script"
              onClick={() => {
                if (saveEntry.current?.()) showScript();
              }}
            >
              <ArrowLeft size={16} aria-hidden="true" /> Script
            </Button>
          )}
          <SongArt song={song} />
          <div>
            <p>Quick input</p>
            <h1>{song.title}</h1>
            {song.artist && <p>{song.artist}</p>}
          </div>
          <Button onClick={close} title="Save and return to chart">
            Done
          </Button>
        </header>
        {(canReset || reset) && (
          <div className={styles.reset}>
            <span>
              {canReset ? `${sections.length} detected sections` : 'Started a new arrangement'}
            </span>
            {canReset ? (
              <Button kind="ghost" onClick={startFresh}>
                Start from scratch
              </Button>
            ) : (
              <Button
                kind="ghost"
                onClick={() => {
                  const saved = reset!;
                  change((current) => {
                    current.content.sections = saved;
                  });
                  setReset(null);
                  setAnnouncement('Detected sections restored.');
                  setScript(null);
                  setPendingText(null);
                  showScript();
                }}
              >
                <RotateCcw size={14} aria-hidden="true" /> Restore detected sections
              </Button>
            )}
          </div>
        )}
        <p className={styles.status} role="status">
          {announcement}
        </p>
        {section ? (
          <SectionEntry
            key={section.id}
            saveRef={saveEntry}
            formId={formId}
            chart={chart}
            section={section}
            initialCue={cue ? noteText(cue) : ''}
            detected={detected}
            title={sheetLabel(section, sections) ?? 'Untitled section'}
            position={index + 1}
            sectionCount={sections.length}
            onSave={saveSection}
            onNext={() => {
              const next = sections[index + 1];
              if (next) openSection(next.id);
              else showScript();
            }}
          />
        ) : (
          <>
            <SetScript
              formId={formId}
              lines={script}
              count={scriptSections.length}
              canReview={canReview}
              limit={chartLimit}
              oversizedLine={oversizedLine}
              onChange={(text) => {
                setPendingText(text);
                setAnnouncement('');
              }}
              onReview={() => {
                const id = applyScript();
                if (id) openSection(id);
              }}
            />
            {!scriptEdited && Boolean(visible.length) && (
              <section className={styles.arrangement} aria-label="All sections">
                <h2>
                  Arrangement <small>{sections.length}</small>
                </h2>
                <ChartTimelinePreview sections={visible} onOpenSection={openSection} />
              </section>
            )}
          </>
        )}
      </div>
      <footer className={`gig-dock ${styles.footer}`}>
        {section && (
          <button
            type="button"
            className="gig-back"
            aria-label="Previous section"
            disabled={index === 0}
            onClick={() => {
              if (saveEntry.current?.()) openSection(sections[index - 1].id);
            }}
          >
            <ChevronLeft size={20} aria-hidden="true" />
          </button>
        )}
        <button type="submit" form={formId} className="gig-next" disabled={!section && !canReview}>
          <span>
            <strong>
              {section
                ? index === sections.length - 1
                  ? 'Save & return to script'
                  : 'Save & next'
                : 'Review sections'}
            </strong>
          </span>
          <ChevronRight size={20} aria-hidden="true" />
        </button>
      </footer>
    </div>
  );
}

function SectionEntry({
  chart,
  section,
  initialCue,
  detected,
  title,
  position,
  onSave,
  onNext,
  saveRef,
  formId,
  sectionCount,
}: {
  chart: Chart;
  section: Section;
  initialCue: string;
  detected: Section[];
  title: string;
  position: number;
  onSave: (draft: Section, cue: string) => boolean;
  onNext: () => void;
  saveRef: Ref<() => boolean>;
  formId: string;
  sectionCount: number;
}) {
  const [draft, setDraft] = useState(section);
  const [cue, setCue] = useState(initialCue);
  const [barField, setBarField] = useState<string | null>(null);
  const [custom, setCustom] = useState('');
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    reviewHeading.current?.focus({ preventScroll: true });
  }, []);
  const lyricRefs = useRef(new Map<string, HTMLLIElement>());
  const lyricList = useRef<HTMLUListElement>(null);
  const role = draft.role;
  const matched = matchQuickLyrics(section, role, chart.content.sections, detected);
  const matchedId = matched?.id;
  useEffect(() => {
    const list = lyricList.current;
    const line = matchedId ? lyricRefs.current.get(matchedId) : undefined;
    if (!list || !line) return;
    const offset = line.getBoundingClientRect().top - list.getBoundingClientRect().top;
    list.scrollTo({
      top: list.scrollTop + offset - (list.clientHeight - line.clientHeight) / 2,
      behavior: prefersReducedMotion() ? 'instant' : 'smooth',
    });
  }, [matchedId]);

  function update(edit: (item: Section) => void) {
    const next = structuredClone(draft);
    edit(next);
    setDraft(next);
  }

  function pin(line: LyricLine) {
    update((item) => {
      if (item.cueIds.includes(line.id)) {
        toggleLyricCue(item, line.id);
        if (!item.cueIds.length)
          item.lyricMode = section.lyricMode === 'selected' ? 'inherit' : section.lyricMode;
      } else if (
        item.cueIds.length < 800 &&
        (item.lines.length < 800 || item.lines.some((entry) => entry.id === line.id))
      ) {
        if (!item.lines.some((entry) => entry.id === line.id)) {
          item.lines.push(structuredClone(line));
          item.boundaryLocked = true;
        }
        toggleLyricCue(item, line.id);
        item.lyricMode = 'selected';
      }
    });
  }
  function appendCustom(item: Section) {
    const lines = custom
      .split('\n')
      .map((text) => text.trim())
      .filter(Boolean);
    for (const text of lines.slice(0, 800 - item.lines.length)) {
      const line = {
        id: uid(),
        text: text.slice(0, 5000),
        time: null,
        stanza: (item.lines.at(-1)?.stanza ?? 0) + 1,
      };
      item.lines.push(line);
      toggleLyricCue(item, line.id);
      item.boundaryLocked = true;
      item.lyricMode = 'selected';
    }
  }
  function addCustom() {
    if (!custom.trim()) return;
    update(appendCustom);
    setCustom('');
  }
  function commit() {
    let next = draft;
    if (custom.trim()) {
      next = structuredClone(draft);
      appendCustom(next);
    }
    return onSave(next, cue.trim());
  }

  function proceed(action: () => void) {
    if (commit()) action();
  }

  useImperativeHandle(saveRef, () => commit);

  const lyricLines = [
    ...new Map([...chart.source.lines, ...draft.lines].map((line) => [line.id, line])).values(),
  ];
  return (
    <form
      id={formId}
      className={styles.entry}
      onSubmit={(event) => {
        event.preventDefault();
        proceed(onNext);
      }}
      onKeyDown={(event) => {
        if (
          event.key === 'Enter' &&
          (event.metaKey || event.ctrlKey) &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          proceed(onNext);
        }
      }}
    >
      <div className={styles.entryHead} data-role={sheetDisplayRole(role)}>
        <div>
          <span>
            Section {position} of {sectionCount}
          </span>
          <h2 ref={reviewHeading} tabIndex={-1}>
            {title}
          </h2>
        </div>
      </div>
      <div className={styles.types}>
        <h3>Section type</h3>
        <div className={styles.options}>
          {QUICK_ROLES.map((type) => (
            <button
              type="button"
              key={type}
              data-role={sheetDisplayRole(type)}
              aria-pressed={role === type}
              onClick={() => {
                update((item) => applySheetRole(item, type));
              }}
            >
              {quickRoleLabel(type)}
            </button>
          ))}
        </div>
        {(role === 'custom' || draft.titleMode === 'custom') && (
          <input
            aria-label="Section name"
            placeholder="Name this section"
            value={draft.titleMode === 'custom' ? draft.name : ''}
            maxLength={300}
            onChange={(event) => update((item) => setSectionCustomTitle(item, event.target.value))}
          />
        )}
      </div>
      <div className={styles.bars}>
        <h3 id="quick-input-bars">Bars</h3>
        <div className={styles.barPicker} role="group" aria-labelledby="quick-input-bars">
          {counts.map((count) => (
            <button
              type="button"
              key={count}
              aria-pressed={barText(draft) === count}
              onClick={() => {
                setBarField(null);
                update((item) => applyBarText(item, count));
              }}
            >
              {count}
            </button>
          ))}
          <div className={styles.barCustom}>
            <input
              aria-label="Bar count or expression"
              placeholder="Other"
              value={barField ?? barText(draft)}
              maxLength={400}
              onChange={(event) => {
                const value = event.target.value;
                setBarField(value);
                update((item) => applyBarText(item, value));
              }}
            />
          </div>
        </div>
      </div>
      <div className={styles.annotations}>
        <label>
          Section notes
          <textarea
            rows={2}
            value={draft.notes}
            maxLength={10_000}
            placeholder="e.g. Play on the rim"
            onChange={(event) => {
              const value = event.target.value;
              update((item) => {
                item.notes = value;
              });
            }}
          />
        </label>
        <label>
          Cue after section
          <input
            value={cue}
            maxLength={400}
            placeholder="e.g. Watch for the cutoff"
            onChange={(event) => setCue(event.target.value)}
          />
        </label>
      </div>
      <section className={styles.lyrics} aria-label="Section lyrics">
        <div className={styles.rowTitle}>
          <h3>Lyrics</h3>
          <span>{draft.cueIds.length} pinned</span>
        </div>
        {lyricLines.length > 0 && (
          <ul ref={lyricList} aria-label="Available lyrics" tabIndex={0}>
            {lyricLines.map((line) => (
              <li
                key={line.id}
                data-match={line.id === matchedId}
                ref={(node) => {
                  if (node) lyricRefs.current.set(line.id, node);
                  else lyricRefs.current.delete(line.id);
                }}
              >
                <button
                  type="button"
                  aria-pressed={draft.cueIds.includes(line.id)}
                  onClick={() => pin(line)}
                >
                  <span>
                    {line.text}
                    {line.id === matchedId && <small>Best match</small>}
                  </span>
                  <Pin size={15} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <label>
          Custom lyrics
          <textarea
            rows={2}
            value={custom}
            placeholder="Write or paste lyric lines"
            maxLength={60_000}
            onChange={(event) => setCustom(event.target.value)}
          />
        </label>
        <Button onClick={addCustom} disabled={!custom.trim()}>
          <Pin size={14} aria-hidden="true" /> Pin custom lyrics
        </Button>
      </section>
    </form>
  );
}
