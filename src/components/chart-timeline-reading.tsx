'use client';

import { useLayoutEffect, useRef, type Ref } from 'react';
import type { Section } from '@/lib/model';
import type { Preferences } from '@/lib/preferences';
import { cueLyrics } from '@/lib/lyric-links';
import {
  barText,
  isUncertainBars,
  noteText,
  sheetDisplayRole,
  sheetHighlight,
  sheetLabel,
} from '@/lib/sheet';
import { SectionLyrics } from './section-lyrics';
import { usePreferences } from './preferences';

let cachedMeasureContext: CanvasRenderingContext2D | null | undefined;
function getMeasureContext() {
  if (cachedMeasureContext === undefined && typeof document !== 'undefined')
    cachedMeasureContext = document.createElement('canvas').getContext('2d');
  return cachedMeasureContext ?? null;
}

export function timelineRowAttributes(
  section: Section,
  defaultHighlights: Preferences['defaultHighlights'] = 'chorus-bridge',
) {
  const highlight = sheetHighlight(section, defaultHighlights);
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
  hideUncertain = false,
  numbering = 'auto',
  onOpenLyrics,
}: {
  section: Section;
  sections: Section[];
  editing?: boolean;
  hideUncertain?: boolean;
  numbering?: Preferences['sectionNumbering'];
  onOpenLyrics?: (id: string) => void;
}) {
  const label = sheetLabel(section, sections, numbering);
  const showUncertain = !hideUncertain && isUncertainBars(section);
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
          <span
            className="timeline-bars"
            data-auto={!hideUncertain && section.barsAuto ? 'true' : undefined}
            data-uncertain={showUncertain ? 'true' : undefined}
            title={showUncertain ? 'Estimated bar count — check against the recording' : undefined}
          >
            {barText(section)}
            {showUncertain && (
              <span className="timeline-bars-uncertain" aria-label="uncertain">
                ?
              </span>
            )}
          </span>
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
  compact = true,
  showHead = false,
  paired = false,
  onCue,
}: {
  sections: Section[];
  onOpenSection?: (sectionId: string) => void;
  compact?: boolean;
  showHead?: boolean;
  paired?: boolean;
  onCue?: (sectionId: string, lineId: string) => void;
}) {
  const { prefs } = usePreferences();
  const listRef = useRef<HTMLOListElement>(null);

  useLayoutEffect(() => {
    if (compact) return;
    const timeline = listRef.current?.closest<HTMLElement>('.timeline');
    const labels = listRef.current?.querySelectorAll<HTMLElement>('.timeline-section');
    const canvas = getMeasureContext();
    if (!timeline || !canvas || !labels?.length) return;
    const style = getComputedStyle(labels[0]);
    canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    canvas.letterSpacing = style.letterSpacing;
    const width = Math.max(
      80,
      ...[...labels].map((label) => canvas.measureText(label.textContent ?? '').width),
    );
    timeline.style.setProperty('--section-width', `${Math.ceil(width) + 2}px`);
  }, [compact, paired, prefs.defaultChartScale, prefs.sectionNumbering, sections]);

  return (
    <div
      className={compact ? 'timeline arrangement-timeline' : 'timeline'}
      data-paired={!compact && paired ? true : undefined}
    >
      {showHead && (
        <div className="timeline-head-wrap">
          <div className="timeline-head">
            <span data-col="section">Section</span>
            <span data-col="bars">Bars</span>
            <span data-col="notes">Notes</span>
          </div>
          {paired && (
            <div className="timeline-lyrics-heading">
              <span>{onCue ? 'Lyrics · tap a line to pin a cue' : 'Lyrics'}</span>
            </div>
          )}
        </div>
      )}
      <div className="timeline-body">
        <span className="timeline-spine" aria-hidden="true" />
        <ol ref={listRef} className="timeline-rows" aria-label="Chart sections">
          {sections.map((section) => {
            const open = !section.cue && onOpenSection;
            const Row = open ? 'button' : 'div';
            return (
              <li
                key={section.id}
                className="timeline-row"
                {...timelineRowAttributes(section, prefs.defaultHighlights)}
              >
                <Row
                  className="timeline-chart-row"
                  {...(open && {
                    type: 'button' as const,
                    'aria-label': `Edit ${sheetLabel(section, sections, prefs.sectionNumbering) ?? 'Untitled section'}`,
                    onClick: () => open(section.id),
                  })}
                >
                  <span className="timeline-marker-slot" aria-hidden="true">
                    <span className="timeline-marker">
                      <TimelineNode section={section} />
                    </span>
                  </span>
                  <span className="timeline-main">
                    <TimelineReading
                      section={section}
                      sections={sections}
                      numbering={prefs.sectionNumbering}
                    />
                  </span>
                  <TimelineCueLyrics section={section} />
                </Row>
                {!compact && paired && !section.cue && (
                  <div className="timeline-linked-lyrics">
                    <SectionLyrics
                      section={section}
                      onCue={onCue ? (lineId) => onCue(section.id, lineId) : undefined}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
