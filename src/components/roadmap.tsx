'use client';

import { ArrowDown, ArrowUp, Check, SlidersHorizontal } from 'lucide-react';
import { useId } from 'react';
import { type Chart, type Section } from '@/lib/model';
import { Button, numeric } from './ui';
import { visibleLyrics } from '@/lib/render';

function musicalSummary(section: Section) {
  return [
    section.bpm !== null ? `${section.bpm} BPM` : '',
    section.meter,
    section.pickup,
    ...section.changes.map(
      (event) =>
        `Bar ${event.bar}: ${[event.bpm !== null ? `${event.bpm} BPM` : '', event.meter, event.note].filter(Boolean).join(' · ') || 'change'}`,
    ),
  ]
    .filter(Boolean)
    .join(' · ');
}

export function Roadmap({
  sections,
  profile,
  selected,
  change,
  onSelect,
  inspectorRef,
}: {
  sections: Section[];
  profile: Chart['content']['profile'];
  selected: string | undefined;
  change: (fn: (chart: Chart) => void) => void;
  onSelect: (id: string) => void;
  inspectorRef?: (node: HTMLDivElement | null) => void;
}) {
  const barHelpId = useId();
  function update(id: string, fn: (section: Section) => void) {
    change((chart) => {
      const section = chart.content.sections.find((item) => item.id === id);
      if (section) fn(section);
    });
  }
  function move(id: string, offset: number) {
    change((chart) => {
      const index = chart.content.sections.findIndex((item) => item.id === id);
      let target = index + offset;
      while (
        target >= 0 &&
        target < chart.content.sections.length &&
        chart.content.sections[target].candidate
      )
        target += offset;
      if (index >= 0 && target >= 0 && target < chart.content.sections.length)
        [chart.content.sections[index], chart.content.sections[target]] = [
          chart.content.sections[target],
          chart.content.sections[index],
        ];
    });
  }
  return (
    <>
      <p id={barHelpId} className="sr-only">
        Tap or focus to edit. Leave blank if the bar count is unknown.
      </p>
      <div className="roadmap-columns" aria-hidden="true">
        <span>Section</span>
        <span>Bars</span>
        <span>Cues & changes</span>
        <span>Performance notes</span>
        <span>Actions</span>
      </div>
      <ol className="arrangement-list" aria-label="Song roadmap">
        {sections.map((section, index) => {
          const cues = visibleLyrics(section, profile).join(' / ');
          const summary = musicalSummary(section);
          return (
            <li
              key={section.id}
              data-section-id={section.id}
              className={`roadmap-row role-${section.role} ${selected === section.id ? 'selected' : ''} ${section.candidate ? 'is-candidate' : ''}`}
            >
              <button
                className={`arrangement-item role-${section.role} ${selected === section.id ? 'active' : ''}`}
                aria-current={selected === section.id ? 'true' : undefined}
                aria-expanded={selected === section.id}
                aria-controls={
                  selected === section.id ? `section-inspector-${section.id}` : undefined
                }
                title={selected === section.id ? 'Close section details' : 'Edit section details'}
                onClick={() => onSelect(section.id)}
              >
                <span className="arrangement-number">{String(index + 1).padStart(2, '0')}</span>
                <span className={`section-dot ${section.role}`} />
                <span className="arrangement-content">
                  <strong>{section.name}</strong>
                  {section.candidate ? (
                    <small className="arrangement-candidate">Unconfirmed · not exported</small>
                  ) : (
                    <small className="arrangement-count sr-only">
                      {section.bars === null ? 'Bars unknown' : `${section.bars} bars`}
                    </small>
                  )}
                </span>
              </button>
              <div className="roadmap-bar-cell">
                <input
                  className="roadmap-bars"
                  aria-label={`Bars for ${section.name}, section ${index + 1}`}
                  type="number"
                  min={1}
                  max={9999}
                  step={1}
                  placeholder="?"
                  value={section.bars ?? ''}
                  title={section.bars === null ? 'Bars unknown' : `${section.bars} bars`}
                  aria-describedby={barHelpId}
                  onFocus={(event) => event.currentTarget.select()}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur();
                  }}
                  onChange={(event) =>
                    update(section.id, (s) => {
                      s.bars = numeric(event.target.value, 9999, true);
                    })
                  }
                />
                <span className="roadmap-bar-unit" aria-hidden="true">
                  bars
                </span>
              </div>
              <button
                className={`roadmap-cues ${!summary && !cues ? 'empty-cues' : ''}`}
                onClick={() => onSelect(section.id)}
                title={`Cues and changes for ${section.name}. Toggle section details.`}
                aria-expanded={selected === section.id}
                aria-controls={
                  selected === section.id ? `section-inspector-${section.id}` : undefined
                }
              >
                {summary && (
                  <span className="roadmap-changes" title={summary}>
                    {summary}
                  </span>
                )}
                <span className="roadmap-lyric" title={cues}>
                  {cues || (summary ? '' : '—')}
                </span>
              </button>
              <input
                className="roadmap-notes"
                aria-label={`Notes for ${section.name}, section ${index + 1}`}
                maxLength={10000}
                placeholder="Add a note…"
                value={section.notes}
                onChange={(event) =>
                  update(section.id, (s) => {
                    s.notes = event.target.value;
                  })
                }
              />
              <div className="roadmap-actions">
                {section.candidate ? (
                  <Button
                    kind="ghost"
                    aria-label={`Confirm ${section.name}`}
                    title="Confirm section for export"
                    onClick={() =>
                      update(section.id, (s) => {
                        s.candidate = false;
                        s.locked = true;
                      })
                    }
                  >
                    <Check size={15} />
                  </Button>
                ) : (
                  <>
                    <Button
                      kind="ghost"
                      aria-label={`Move ${section.name} up`}
                      title="Move section up"
                      disabled={index === 0}
                      onClick={() => move(section.id, -1)}
                    >
                      <ArrowUp size={14} />
                    </Button>
                    <Button
                      kind="ghost"
                      aria-label={`Move ${section.name} down`}
                      title="Move section down"
                      disabled={index === sections.length - 1}
                      onClick={() => move(section.id, 1)}
                    >
                      <ArrowDown size={14} />
                    </Button>
                  </>
                )}
                <Button
                  kind="ghost"
                  aria-label={`Details for ${section.name}`}
                  aria-expanded={selected === section.id}
                  aria-controls={
                    selected === section.id ? `section-inspector-${section.id}` : undefined
                  }
                  title={selected === section.id ? 'Close section details' : 'Edit section details'}
                  onClick={() => onSelect(section.id)}
                >
                  <SlidersHorizontal size={14} />
                </Button>
              </div>
              {selected === section.id && inspectorRef && (
                <div className="inline-inspector-slot" ref={inspectorRef} />
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}
