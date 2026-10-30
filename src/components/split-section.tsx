'use client';

import { useState } from 'react';
import { Scissors } from 'lucide-react';
import { type Section } from '@/lib/model';
import { type SplitCounts } from '@/lib/sectioning';
import { Button, ErrorMessage, Field, Modal, numeric } from './ui';

export function SplitSectionDialog({
  section,
  afterLine,
  onSplit,
  onClose,
  onChooseLine,
  insertPassage = false,
}: {
  section: Section;
  afterLine: number;
  onSplit: (counts: SplitCounts) => void;
  onClose: () => void;
  onChooseLine?: (afterLine: number) => void;
  insertPassage?: boolean;
}) {
  const [first, setFirst] = useState(''),
    [second, setSecond] = useState('');
  const [error, setError] = useState('');
  const firstBars = numeric(first, 9999, true),
    secondBars = numeric(second, 9999, true);
  const changedTotal =
    section.bars !== null &&
    firstBars !== null &&
    secondBars !== null &&
    firstBars + secondBars !== section.bars;
  return (
    <Modal
      title={insertPassage ? 'Insert lyric-free section' : 'Split section'}
      onClose={onClose}
      initialFocus="[data-split-first-bars]"
    >
      <p>
        {insertPassage ? 'Insert a lyric-free section in ' : 'Split '}
        <strong>{section.name}</strong> after line {afterLine + 1}.
      </p>
      {insertPassage && (
        <p className="muted small">
          This splits the lyrics into two sections. Choose the new section’s type and bar count
          after inserting it.
        </p>
      )}
      <p className="muted small">
        Enter the bar count for each part, or leave it blank if unknown. Counts are never estimated
        from the number of lyric lines.
      </p>
      {section.bars !== null && (
        <p className="callout">
          Original section: {section.bars} bars. The original count and change annotations are kept
          in the first section notes for review.
        </p>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          try {
            onSplit({ firstBars, secondBars });
          } catch (cause) {
            setError(
              cause instanceof Error
                ? cause.message
                : 'The section could not be split. Your chart is unchanged.',
            );
          }
        }}
      >
        {onChooseLine && (
          <Field label="Split after line">
            <select
              value={afterLine}
              onChange={(event) => onChooseLine(Number(event.target.value))}
            >
              {section.lines.slice(0, -1).map((line, index) => (
                <option key={line.id} value={index}>
                  Line {index + 1}: {line.text.slice(0, 100)}
                </option>
              ))}
            </select>
          </Field>
        )}
        <div className="field-grid">
          <Field label="First section bars" hint={`Lines 1–${afterLine + 1}`}>
            <input
              data-split-first-bars
              type="number"
              min={1}
              max={9999}
              step={1}
              placeholder="Unknown"
              value={first}
              onChange={(event) => setFirst(event.target.value)}
            />
          </Field>
          <Field
            label="Second section bars"
            hint={`Lines ${afterLine + 2}–${section.lines.length}`}
          >
            <input
              type="number"
              min={1}
              max={9999}
              step={1}
              placeholder="Unknown"
              value={second}
              onChange={(event) => setSecond(event.target.value)}
            />
          </Field>
        </div>
        {changedTotal && (
          <p className="warning-text">
            The new counts total {firstBars! + secondBars!} bars, not the previous {section.bars}.
            You can still split if these are your corrected counts.
          </p>
        )}
        <ErrorMessage>{error}</ErrorMessage>
        <div className="button-row end">
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" type="submit">
            <Scissors size={15} />
            {insertPassage ? 'Insert section' : 'Split section'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
