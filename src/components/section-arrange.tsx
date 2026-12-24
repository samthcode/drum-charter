'use client';

import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Copy,
  Merge,
  Minus,
  Plus,
  Split,
  Trash2,
} from 'lucide-react';
import { canMerge, canMoveSection, linesBefore, mergeTarget } from '@/lib/arrange';
import { sectionBars } from '@/lib/bar-count';
import type { Chart, Section } from '@/lib/model-core';
import { prefersReducedMotion } from '@/lib/motion';
import { sectionLyricLines } from '@/lib/bar-detection';
import { noteText, sheetLabel, sheetLines } from '@/lib/sheet';
import type { ArrangeAction } from './use-arrange';
import styles from './section-arrange.module.css';

/** Moving where a sung section starts, one lyric line at a time. */
export type HeadingMove = {
  up: boolean;
  down: boolean;
  onMove: (direction: 'up' | 'down') => void;
};

/** The section sheet's Arrange page: where a section sits, and copies, halves and joins of it. */
export function SectionArrange({
  section,
  sections,
  chart,
  duration,
  numbering,
  heading,
  onAction,
}: {
  section: Section;
  sections: readonly Section[];
  /** The sections as they stand, for finding which words a split would take. */
  chart?: Pick<Chart, 'content' | 'source'>;
  duration?: number | null;
  numbering: 'auto' | 'always' | 'never';
  heading?: HeadingMove;
  onAction: (action: ArrangeAction) => void;
}) {
  const rows = sheetLines(sections);
  const at = rows.findIndex((row) => row.id === section.id);
  const name = (row: Section) =>
    row.cue
      ? `the cue “${noteText(row) || 'Cue'}”`
      : (sheetLabel(row, rows, numbering) ?? 'Section');
  const move = canMoveSection(sections, section.id);
  const next = mergeTarget(sections, section.id);
  const bars = section.cue ? null : sectionBars(section);
  const [first, setFirst] = useState<number | null>(null);
  const [splitting, setSplitting] = useState(false);
  // On a short sheet the choice opens below the fold.
  const splitter = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!splitting) return;
    splitter.current?.scrollIntoView({
      block: 'nearest',
      behavior: prefersReducedMotion() ? 'instant' : 'smooth',
    });
  }, [splitting]);
  const half = Math.min(Math.max(1, first ?? Math.round((bars ?? 2) / 2)), (bars ?? 2) - 1);
  const words = chart && sectionLyricLines(section, chart.source).filter((l) => l.text.trim());
  const from =
    splitting && chart && bars && words?.length
      ? sectionLyricLines(section, chart.source)
          .slice(linesBefore(chart as Chart, section.id, half, duration))
          .find((line) => line.text.trim())
      : undefined;
  const full = sections.length >= 300;

  return (
    <div className={styles.arrange}>
      <div className={styles.place}>
        <p aria-live="polite">
          <strong>
            {at + 1} of {rows.length}
          </strong>
          <span>
            {[
              rows[at - 1] && `after ${name(rows[at - 1])}`,
              rows[at + 1] && `before ${name(rows[at + 1])}`,
            ]
              .filter(Boolean)
              .join(', ')}
          </span>
        </p>
        <button
          type="button"
          aria-label="Move up"
          disabled={!move.up}
          onClick={() => onAction({ type: 'move', direction: 'up' })}
        >
          <ArrowUp size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Move down"
          disabled={!move.down}
          onClick={() => onAction({ type: 'move', direction: 'down' })}
        >
          <ArrowDown size={18} aria-hidden="true" />
        </button>
      </div>
      {heading && (heading.up || heading.down) && (
        <div className={styles.place}>
          <p>
            <strong>First lyric line</strong>
            <span>{words?.[0]?.text ?? 'No lyrics yet'}</span>
          </p>
          <button
            type="button"
            aria-label="Start one lyric line earlier"
            disabled={!heading.up}
            onClick={() => heading.onMove('up')}
          >
            <Minus size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Start one lyric line later"
            disabled={!heading.down}
            onClick={() => heading.onMove('down')}
          >
            <Plus size={18} aria-hidden="true" />
          </button>
        </div>
      )}
      <div className="pill-sheet-list">
        <button
          type="button"
          className="pill-sheet-item"
          disabled={full}
          onClick={() => onAction({ type: 'add', position: 'above' })}
        >
          <ArrowUpToLine size={15} aria-hidden="true" />
          <span>Add section before</span>
        </button>
        <button
          type="button"
          className="pill-sheet-item"
          disabled={full}
          onClick={() => onAction({ type: 'add', position: 'below' })}
        >
          <ArrowDownToLine size={15} aria-hidden="true" />
          <span>Add section after</span>
        </button>
        <button
          type="button"
          className="pill-sheet-item"
          disabled={full}
          onClick={() => onAction({ type: 'duplicate' })}
        >
          <Copy size={15} aria-hidden="true" />
          <span>Duplicate</span>
          {!!words?.length && <span className="pill-sheet-item-value">Without lyrics</span>}
        </button>
        {!section.cue && (
          <>
            <button
              type="button"
              className="pill-sheet-item"
              disabled={full || !bars || bars < 2}
              aria-expanded={splitting}
              onClick={() => setSplitting((open) => !open)}
            >
              <Split size={15} aria-hidden="true" />
              <span>Split in two</span>
              <span className="pill-sheet-item-value">
                {bars && bars > 1 ? `${half} + ${bars - half} bars` : bars ? '1 bar' : 'Needs bars'}
              </span>
            </button>
            {splitting && !!bars && bars > 1 && (
              <div ref={splitter} className={styles.split}>
                <div className={styles.place}>
                  <p aria-live="polite">
                    <strong>
                      {half} + {bars - half} bars
                    </strong>
                    <span>{from ? `from “${from.text}”` : 'The second part has no lyrics'}</span>
                  </p>
                  <button
                    type="button"
                    aria-label="Split one bar earlier"
                    disabled={half <= 1}
                    onClick={() => setFirst(half - 1)}
                  >
                    <Minus size={18} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label="Split one bar later"
                    disabled={half >= bars - 1}
                    onClick={() => setFirst(half + 1)}
                  >
                    <Plus size={18} aria-hidden="true" />
                  </button>
                </div>
                <button
                  type="button"
                  className={styles.confirm}
                  onClick={() => onAction({ type: 'split', bars: half })}
                >
                  Split after bar {half}
                </button>
              </div>
            )}
            <button
              type="button"
              className="pill-sheet-item"
              disabled={!next || !canMerge(section, next)}
              onClick={() => onAction({ type: 'merge' })}
            >
              <Merge size={15} aria-hidden="true" />
              <span>Merge with next</span>
              {next && (
                <span className="pill-sheet-item-value">
                  {canMerge(section, next) ? name(next) : 'Too long to join'}
                </span>
              )}
            </button>
          </>
        )}
        <button
          type="button"
          className="pill-sheet-item destructive"
          onClick={() => onAction({ type: 'delete' })}
        >
          <Trash2 size={15} aria-hidden="true" />
          <span>{section.cue ? 'Delete cue' : 'Delete section'}</span>
          {!!words?.length && <span className="pill-sheet-item-value">Lyrics are kept</span>}
        </button>
      </div>
    </div>
  );
}
