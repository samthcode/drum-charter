'use client';

import { useRouter } from 'next/navigation';
import { ChevronRight, RotateCcw } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { contentHash, type Chart, type Section, type Song } from '@/lib/model';
import {
  applyScriptLines,
  editScriptLines,
  scriptLineExceedsLimits,
  syncScriptLine,
  type ScriptLine,
} from '@/lib/quick-input';
import { sheetLines } from '@/lib/sheet';
import { hasAnalysisBaseline } from '@/lib/slicing-state';
import { ChartTimelinePreview } from './chart-timeline-reading';
import { Button } from './ui';
import { SongArt } from './song-art';
import { SetScript } from './set-script';
import { useVisualViewport } from './use-visual-viewport';
import styles from './quick-input.module.css';

type Change = (update: (chart: Chart) => void) => void;

export function QuickInput({ chart, song, change }: { chart: Chart; song: Song; change: Change }) {
  const router = useRouter();
  const page = useRef<HTMLDivElement>(null);
  const formId = useId();
  useVisualViewport(page);
  const [scriptDraft, setScript] = useState<ScriptLine[] | null>(null);
  const [pendingText, setPendingText] = useState<string | null>(null);
  const [reset, setReset] = useState<Section[] | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const visible = sheetLines(chart.content.sections);
  const sections = visible.filter((item) => !item.cue);
  const matchedBaseline = hasAnalysisBaseline(chart) ? chart.analysisBaseline!.sections : undefined;
  const canReset = Boolean(
    matchedBaseline?.length && contentHash(chart.content.sections) === contentHash(matchedBaseline),
  );
  const chartHref = `/charts/${chart.id}/edit`;
  const cutHref = `/charts/${chart.id}/cut?from=quick`;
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
  const oversizedLine = script.findIndex((line) => scriptLineExceedsLimits(line.text)) + 1;
  const canContinue =
    scriptSections.length > 0 && scriptSections.length <= chartLimit && !oversizedLine;

  function applyScript(): boolean {
    if (!scriptEdited) return true;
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
    return true;
  }

  function close() {
    if (applyScript()) router.replace(chartHref);
  }

  function openCutPage() {
    if (applyScript()) router.push(cutHref);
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
    requestAnimationFrame(() => {
      document.getElementById('script-heading')?.focus({ preventScroll: true });
    });
  }

  const nextActionLabel = chart.source.lines.length > 0 ? 'Cut & assign lyrics' : 'Open cut page';

  return (
    <div ref={page} className={styles.page} data-quick-input>
      <div className={styles.scroll}>
        <header className={styles.header}>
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
        <SetScript
          formId={formId}
          lines={script}
          count={scriptSections.length}
          canReview={canContinue}
          limit={chartLimit}
          oversizedLine={oversizedLine}
          onChange={(text) => {
            setPendingText(text);
            setAnnouncement('');
          }}
          onReview={openCutPage}
        />
        {!scriptEdited && Boolean(visible.length) && (
          <section className={styles.arrangement} aria-label="All sections">
            <h2>
              Arrangement <small>{sections.length}</small>
            </h2>
            <ChartTimelinePreview sections={visible} onOpenSection={() => openCutPage()} />
          </section>
        )}
      </div>
      <footer className={`gig-dock ${styles.footer}`}>
        <button type="submit" form={formId} className="gig-next" disabled={!canContinue}>
          <span>
            <strong>{nextActionLabel}</strong>
          </span>
          <ChevronRight size={20} aria-hidden="true" />
        </button>
      </footer>
    </div>
  );
}
