'use client';

import { useAppRouter as useRouter } from '@/lib/navigation';
import { ChevronRight } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { Chart, Song } from '@/lib/model';
import { createSectionsFromScript, scriptLineExceedsLimits } from '@/lib/quick-input';
import { sheetLines } from '@/lib/sheet';
import { Button } from './ui';
import { SongArt } from './song-art';
import { SetScript } from './set-script';
import { useVisualViewport } from './use-visual-viewport';
import styles from './quick-input.module.css';

type Change = (update: (chart: Chart) => void) => void;

/**
 * Create-only quick script entry for brand new songs, handing off created sections
 * straight to the Cut page (#34). Never links to or edits an existing chart's sections.
 */
export function QuickInput({ chart, song, change }: { chart: Chart; song: Song; change: Change }) {
  const router = useRouter();
  const page = useRef<HTMLDivElement>(null);
  const formId = useId();
  const keyboardInteractions = useVisualViewport(page);
  const [text, setText] = useState('');
  const [announcement, setAnnouncement] = useState('');

  const chartHref = `/charts/${chart.id}/edit`;
  const cutHref = `/charts/${chart.id}/cut?from=quick`;
  const [alreadyHasChart] = useState(
    () => sheetLines(chart.content.sections).length > 0 || chart.reviewed,
  );

  // Quick input is create-only: if this chart already had sections when opened, redirect to the chart.
  useEffect(() => {
    if (alreadyHasChart) {
      router.replace(chartHref);
    }
  }, [alreadyHasChart, chartHref, router]);

  if (alreadyHasChart) return null;

  const lines = text.split('\n').map((lineText) => ({ text: lineText }));
  const nonEmptyLines = lines.filter((line) => line.text.trim());
  const oversizedLine = lines.findIndex((line) => scriptLineExceedsLimits(line.text)) + 1;
  const chartLimit = 300;
  const canContinue =
    nonEmptyLines.length > 0 && nonEmptyLines.length <= chartLimit && !oversizedLine;

  function openCutPage() {
    if (oversizedLine) {
      setAnnouncement(`Shorten line ${oversizedLine} to continue.`);
      return;
    }
    if (nonEmptyLines.length > chartLimit) {
      setAnnouncement(`A chart has room for ${chartLimit} sections.`);
      return;
    }
    const created = createSectionsFromScript(text);
    if (!created.length) return;
    change((current) => {
      current.content.sections = created;
      current.reviewed = true;
      current.view = 'chart';
    });
    router.replace(cutHref);
  }

  const nextActionLabel = chart.source.lines.length > 0 ? 'Cut & assign lyrics' : 'Open cut page';

  return (
    <div ref={page} {...keyboardInteractions} className={styles.page} data-quick-input>
      <div className={styles.scroll}>
        <header className={styles.header}>
          <SongArt song={song} />
          <div>
            <p>Quick input</p>
            <h1>{song.title}</h1>
            {song.artist && <p>{song.artist}</p>}
          </div>
          <Button onClick={() => router.replace(chartHref)} title="Skip quick input">
            Skip
          </Button>
        </header>
        <p className={styles.status} role="status">
          {announcement}
        </p>
        <SetScript
          formId={formId}
          lines={lines}
          count={nonEmptyLines.length}
          canReview={canContinue}
          limit={chartLimit}
          oversizedLine={oversizedLine}
          onChange={(nextText) => {
            setText(nextText);
            setAnnouncement('');
          }}
          onReview={openCutPage}
        />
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
