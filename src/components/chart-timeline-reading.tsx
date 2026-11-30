import type { Ref } from 'react';
import type { Section } from '@/lib/model';
import { cueLyrics } from '@/lib/lyric-links';
import { barText, noteText, sheetDisplayRole, sheetHighlight, sheetLabel } from '@/lib/sheet';

export function timelineRowAttributes(section: Section) {
  const highlight = sheetHighlight(section);
  return {
    'data-role': section.cue ? undefined : sheetDisplayRole(section.role),
    'data-cue': section.cue || undefined,
    'data-highlight': highlight === 'none' ? section.highlight : highlight,
  };
}

export function TimelineNode({ section, ref }: { section: Section; ref?: Ref<HTMLSpanElement> }) {
  return (
    <span
      ref={ref}
      className="timeline-node"
      data-kind={
        section.cue ? 'cue' : sheetDisplayRole(section.role) === 'chorus' ? 'chorus' : 'section'
      }
    />
  );
}

export function TimelineReading({
  section,
  sections,
  editing = false,
  onOpenLyrics,
}: {
  section: Section;
  sections: Section[];
  editing?: boolean;
  onOpenLyrics?: (id: string) => void;
}) {
  const label = sheetLabel(section, sections);
  return (
    <span className="timeline-reading" inert={editing} aria-hidden={editing || undefined}>
      {section.cue ? (
        <span className="timeline-cue">{noteText(section) || 'Cue'}</span>
      ) : (
        <>
          {onOpenLyrics ? (
            <button
              type="button"
              className="timeline-section timeline-section-link"
              aria-label={`Read ${label ?? 'Section'} lyrics`}
              onClick={() => onOpenLyrics(section.id)}
            >
              {label ?? 'Section'}
            </button>
          ) : (
            <span className="timeline-section">{label}</span>
          )}
          <span className="timeline-bars">{barText(section)}</span>
          <span className="timeline-notes">{noteText(section)}</span>
        </>
      )}
    </span>
  );
}

export function TimelineCueLyrics({ section }: { section: Section }) {
  const text = cueLyrics(section)
    .map((line) => line.text)
    .join(' · ');
  return text ? <span className="timeline-cue-lyric">{text}</span> : null;
}

/** The same reading geometry without editor fields, IDs or marker controls. */
export function ChartTimelinePreview({
  sections,
  onOpenSection,
}: {
  sections: Section[];
  onOpenSection?: (sectionId: string) => void;
}) {
  return (
    <div className="timeline arrangement-timeline">
      <div className="timeline-body">
        <span className="timeline-spine" aria-hidden="true" />
        <ol className="timeline-rows" aria-label="Chart sections">
          {sections.map((section) => {
            const open = !section.cue && onOpenSection;
            const Row = open ? 'button' : 'div';
            return (
              <li key={section.id} className="timeline-row" {...timelineRowAttributes(section)}>
                <Row
                  className="timeline-chart-row"
                  {...(open && {
                    type: 'button' as const,
                    'aria-label': `Edit ${sheetLabel(section, sections) ?? 'Untitled section'}`,
                    onClick: () => open(section.id),
                  })}
                >
                  <span className="timeline-marker-slot" aria-hidden="true">
                    <span className="timeline-marker">
                      <TimelineNode section={section} />
                    </span>
                  </span>
                  <span className="timeline-main">
                    <TimelineReading section={section} sections={sections} />
                  </span>
                  <TimelineCueLyrics section={section} />
                </Row>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
