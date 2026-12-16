'use client';

import { useEffect, useMemo } from 'react';
import { ChevronLeft, Printer } from 'lucide-react';
import { barMeter, scoreName, scoreMeta, type DrumSheet } from '@/lib/drums';
import { scoreLines } from '@/lib/drum-notation';
import { PAGE_SIZE_PX, printsWithOwnMargins } from '@/lib/export';
import { computeSystem, DrumSystem } from './drum-stave';
import { PillAnchorLink, PillCell, PillDock, PillHeroButton } from './pill-dock';
import { usePreferences } from './preferences';
import { useWorkspace } from './workspace';
import { EmptyState } from './ui';
import styles from './score-export.module.css';

/** Pack the same engraved systems for screen and paper. Working in page units
 * keeps the page breaks independent of phone width, zoom and font loading. */
function pagesFor(sheet: DrumSheet, paper: 'A4' | 'Letter') {
  const page = PAGE_SIZE_PX[paper];
  const width = page.width - 112;
  const systems = scoreLines(sheet, width).map((stave) => {
    const meter = barMeter(sheet, stave.ranges[0].bar);
    const layout = computeSystem(sheet.bars, meter, stave, false);
    const height = (width * layout.height) / (layout.width + 2);
    return { layout, stave, meter, height };
  });
  const pages: (typeof systems)[] = [[]];
  let free = page.height - 210;
  for (const system of systems) {
    const size = system.height + 30;
    if (size > free && pages.at(-1)!.length) {
      pages.push([]);
      free = page.height - 210;
    }
    pages.at(-1)!.push(system);
    free -= size;
  }
  return pages;
}
export function ScoreExport({ id }: { id: string }) {
  const { library } = useWorkspace();
  const {
    prefs: { printPaper },
    setPref,
  } = usePreferences();
  const sheet = library.sheetMusic?.find((s) => s.id === id);
  const pages = useMemo(() => (sheet ? pagesFor(sheet, printPaper) : []), [sheet, printPaper]);
  const size = PAGE_SIZE_PX[printPaper];
  const browserMargins =
    typeof navigator !== 'undefined' && printsWithOwnMargins(navigator.userAgent);
  const title = sheet ? scoreName(sheet) : 'Score unavailable';
  useEffect(() => {
    const before = document.title;
    document.title = title;
    return () => {
      document.title = before;
    };
  }, [title]);
  return (
    <div
      className={styles.export}
      data-paper-preview=""
      data-print-margins={browserMargins ? 'browser' : undefined}
    >
      <style>{`@page {size:${printPaper};margin:0}`}</style>
      {sheet ? (
        <>
          <header className="setlists-heading no-print">
            <div>
              <h1>Print / Export</h1>
              <p className="muted">
                {title} · {scoreMeta(sheet)}
              </p>
            </div>
          </header>
          {pages.map((systems, i) => (
            <section
              className={styles.paper}
              key={i}
              style={{ aspectRatio: size.width + '/' + size.height }}
              aria-label={`Page ${i + 1} of ${pages.length}`}
            >
              <header>
                <strong>{title}</strong>
                <span>Drums　·　{scoreMeta(sheet)}</span>
                <span>
                  {i + 1} / {pages.length}
                </span>
              </header>
              {systems.map(({ layout, stave, meter }, j) => (
                <div key={j} className={styles.line}>
                  {stave.ranges.map(({ bar, from }, index) => {
                    const part = layout.parts[index];
                    return (
                      <span
                        key={bar}
                        style={{
                          left: ((part.layouts[0].start - part.lead) / layout.width) * 100 + '%',
                        }}
                      >
                        {bar + 1}
                        {from ? ' …' : ''}
                      </span>
                    );
                  })}
                  <DrumSystem bars={sheet.bars} meter={meter} stave={stave} layout={layout} />
                </div>
              ))}
            </section>
          ))}
        </>
      ) : (
        <EmptyState title={title}>Check Recently deleted to restore this score.</EmptyState>
      )}
      <PillDock
        anchor={
          <PillAnchorLink href="/sheet-music" label="Back to Sheet Music">
            <ChevronLeft size={19} />
          </PillAnchorLink>
        }
        idle={
          <>
            <PillCell
              flex
              kicker="Paper"
              value={printPaper}
              onClick={() => setPref('printPaper', printPaper === 'A4' ? 'Letter' : 'A4')}
            />
            <PillHeroButton disabled={!sheet} onClick={() => window.print()}>
              <Printer size={16} /> Print / PDF
            </PillHeroButton>
          </>
        }
      />
    </div>
  );
}
