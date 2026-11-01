import type { RenderDocument } from '@/lib/render';

export function ChartDocument({
  document: doc,
  transitionNote,
  monochrome = false,
}: {
  document: RenderDocument;
  transitionNote?: string;
  monochrome?: boolean;
}) {
  return (
    <article
      className={`chart-paper paper-${doc.profile.paper.toLowerCase()} density-${doc.profile.density} emphasis-${doc.profile.sectionStyle} title-${doc.profile.titleStyle} ${monochrome ? 'paper-monochrome' : ''}`}
      style={{ fontSize: `${doc.profile.fontSize}pt` }}
    >
      {transitionNote && <p className="setlist-transition">{transitionNote}</p>}
      <header className="paper-header">
        {doc.profile.showTitle && (
          <>
            <h1>{doc.title}</h1>
            <p className="paper-artist">{doc.artist}</p>
          </>
        )}
        <div className="paper-subtitle">{doc.subtitle}</div>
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
      {doc.sections.map((section) => (
        <section key={section.id} className={`paper-section role-${section.role}`}>
          <div className="section-heading">
            <h2>{section.title}</h2>
            <span className="paper-section-meta">
              <strong className="paper-count">{section.count}</strong>
              {section.musical && <span className="paper-musical">{` · ${section.musical}`}</span>}
            </span>
          </div>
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
      ))}
      <footer className="paper-footer">
        <span>DrumCharter · {doc.subtitle}</span>
        {doc.attribution && <span>{doc.attribution}</span>}
      </footer>
    </article>
  );
}
