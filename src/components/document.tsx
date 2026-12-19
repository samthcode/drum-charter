import type { RenderDocument } from '@/lib/render';
import type { ExportLayout } from '@/lib/export';
import type { CSSProperties } from 'react';
import { chartFonts, defaultAppearance } from '@/lib/appearance-core';
import lookStyles from './document-look.module.css';

export function ChartDocument({
  document: doc,
  transitionNote,
  monochrome = false,
  layout = 'stand',
  columnBreaks,
}: {
  document: RenderDocument;
  transitionNote?: string;
  monochrome?: boolean;
  layout?: ExportLayout;
  /** Two columns only: where each column after the first begins (see `packColumns`). */
  columnBreaks?: number[];
}) {
  const columnPages =
    layout === 'columns' && columnBreaks ? pagedColumns(doc.sections, columnBreaks) : null;
  const look = doc.profile.appearance ?? defaultAppearance();
  const neutral = monochrome || look.colors === 'none';
  const customStyle = doc.profile.appearance
    ? {
        '--chart-font': chartFonts[look.font],
        '--chart-ink': neutral ? '#17212c' : look.ink,
        '--chart-accent': neutral ? '#777777' : look.accent,
        '--chart-tint': `${look.tint}%`,
        '--chart-heading-case': look.headingCase === 'uppercase' ? 'uppercase' : 'none',
        '--chart-title-scale': look.titleScale / 100,
        '--chart-heading-scale': look.headingScale / 100,
        '--chart-count-scale': look.countScale / 100,
        '--chart-lyric-scale': look.lyricScale / 100,
        '--chart-note-scale': look.noteScale / 100,
        '--chart-detail-scale': look.detailScale / 100,
        '--chart-padding': `${look.padding}px`,
        '--chart-gap': `${look.gap}px`,
        '--chart-line-height': look.lineHeight,
        '--chart-rule': `${look.ruleWidth}px`,
        '--chart-radius': `${look.radius}px`,
      }
    : {};
  return (
    <article
      className={`chart-paper paper-${doc.profile.paper.toLowerCase()} density-${doc.profile.density} emphasis-${doc.profile.sectionStyle} title-${doc.profile.titleStyle} ${neutral ? 'paper-monochrome' : ''} ${doc.profile.appearance ? lookStyles.customLook : ''}`}
      data-chart-colors={look.colors}
      data-chart-layout={look.layout}
      data-export-layout={layout}
      style={{ fontSize: `${doc.profile.fontSize}pt`, ...customStyle } as CSSProperties}
    >
      {transitionNote && <p className="setlist-transition">{transitionNote}</p>}
      <header className="paper-header">
        {doc.profile.showTitle && (
          <>
            <h1>{doc.title}</h1>
            {doc.artist && <p className="paper-artist">{doc.artist}</p>}
          </>
        )}
        {doc.subtitle && <div className="paper-subtitle">{doc.subtitle}</div>}
        {doc.profile.showMetadata && <p className="paper-metadata">{doc.metadata}</p>}
      </header>
      {doc.warnings.length > 0 && (
        <div className="paper-warnings">
          <strong>DRAFT / REVIEW</strong> {doc.warnings.join(' ')}
        </div>
      )}
      {doc.notes && <p className="paper-notes">{doc.notes}</p>}
      {doc.sections.length === 0 && (
        <p className="paper-empty">
          Your chart will appear here. Add sections or import lyrics to get started.
        </p>
      )}
      {columnPages ? (
        <div className="paper-sections paper-sections-paged">
          {columnPages.map((page, pageIndex) => (
            <div className="paper-column-page" key={pageIndex}>
              {page.map((column, columnIndex) => (
                <div className="paper-column" key={columnIndex}>
                  {column.map(renderSection)}
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : (
        <div className="paper-sections">{doc.sections.map(renderSection)}</div>
      )}
      {(look.showFooter || doc.attribution) && (
        <footer className="paper-footer">
          {look.showFooter && <span>DrumCharter{doc.subtitle ? ` · ${doc.subtitle}` : ''}</span>}
          {doc.attribution && <span>{doc.attribution}</span>}
        </footer>
      )}
    </article>
  );
}

type RenderSection = RenderDocument['sections'][number];

function renderSection(section: RenderSection) {
  return (
    <section key={section.id} className={`paper-section role-${section.role}`}>
      {(section.title || section.count || section.musical) && (
        <div className="section-heading">
          {section.title && <h2>{section.title}</h2>}
          {(section.count || section.musical) && (
            <span className="paper-section-meta">
              {section.count && <strong className="paper-count">{section.count}</strong>}
              {section.musical && (
                <span className="paper-musical">{`${section.count ? ' · ' : ''}${section.musical}`}</span>
              )}
            </span>
          )}
        </div>
      )}
      {section.vocalDelay && <p className="paper-small">Vocal entry: {section.vocalDelay}</p>}
      {section.pickup && <p className="paper-small">Pickup: {section.pickup}</p>}
      {section.lyrics.length > 0 && (
        <div className="paper-lyrics">
          {section.lyrics.map((line, i) => (
            <p key={i}>{line}</p>
          ))}
        </div>
      )}
      {section.notes && (
        <p className="paper-notes">
          <strong>Notes:</strong> {section.notes}
        </p>
      )}
      {section.changes.map((change, i) => (
        <p className="paper-change" key={i}>
          {change}
        </p>
      ))}
    </section>
  );
}

/**
 * Two columns laid out explicitly: `breaks` are the section indices where each column after
 * the first begins, and consecutive pairs of columns share a printed page.
 */
function pagedColumns(sections: RenderSection[], breaks: number[]) {
  const starts = [0, ...breaks];
  const columns = starts.map((start, i) => sections.slice(start, starts[i + 1] ?? sections.length));
  const pages: RenderSection[][][] = [];
  for (let i = 0; i < columns.length; i += 2) pages.push(columns.slice(i, i + 2));
  return pages;
}
