'use client';

import { useId, useRef, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import type { LyricCue } from '@/lib/model';
import { PillHeroButton } from './pill-dock';
import { Button, PillSheet, type PillSheetHandle } from './ui';

/** Option C end-of-line cue: tightly coupled amber footnote with subtle └ elbow directly under its line. */
export function LyricCueEndNote({
  text,
  editable = false,
  ariaLabel,
  onClick,
}: {
  text: string;
  editable?: boolean;
  ariaLabel?: string;
  onClick?: () => void;
}) {
  if (editable && onClick) {
    return (
      <button
        type="button"
        className="lyric-cue-end lyric-cue-interactive"
        aria-label={ariaLabel ?? `Edit cue: ${text}`}
        onClick={onClick}
      >
        <span className="lyric-cue-elbow" aria-hidden="true">
          └
        </span>
        <span className="lyric-cue-text">{text}</span>
        <Pencil size={12} className="lyric-cue-edit-icon" aria-hidden="true" />
      </button>
    );
  }
  return (
    <div className="lyric-cue-end" data-lyric-cue="end">
      <span className="lyric-cue-elbow" aria-hidden="true">
        └
      </span>
      <span className="lyric-cue-text">{text}</span>
    </div>
  );
}

/** Option C between-line cue: rose-crimson diamond beat rule sitting cleanly in the gap between lines. */
export function LyricCueBetweenRule({
  text,
  editable = false,
  ariaLabel,
  onClick,
}: {
  text: string;
  editable?: boolean;
  ariaLabel?: string;
  onClick?: () => void;
}) {
  const inner = (
    <>
      <span className="lyric-cue-rule-left" aria-hidden="true" />
      <span className="lyric-cue-between-label">
        <span className="lyric-cue-diamond" aria-hidden="true" />
        <span className="lyric-cue-text">{text}</span>
        {editable && <Pencil size={12} className="lyric-cue-edit-icon" aria-hidden="true" />}
      </span>
      <span className="lyric-cue-rule-right" aria-hidden="true" />
    </>
  );

  if (editable && onClick) {
    return (
      <button
        type="button"
        className="lyric-cue-between lyric-cue-interactive"
        aria-label={ariaLabel ?? `Edit between-line cue: ${text}`}
        onClick={onClick}
      >
        {inner}
      </button>
    );
  }
  return (
    <div className="lyric-cue-between" data-lyric-cue="between">
      {inner}
    </div>
  );
}

function truncateLine(text: string, max = 48): string {
  const clean = text.trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

/** Shared PillSheet for creating, editing, or deleting a written lyric cue. */
export function LyricCueSheet({
  placement,
  lineText,
  isLastLine = false,
  initialText = '',
  editing = false,
  onSave,
  onDelete,
  onClose,
}: {
  placement: LyricCue['placement'];
  lineText: string;
  isLastLine?: boolean;
  initialText?: string;
  editing?: boolean;
  onSave: (text: string) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(initialText);
  const sheetRef = useRef<PillSheetHandle>(null);
  const id = useId();
  const inputId = `${id}-input`;
  const formId = `${id}-form`;
  const trimmed = text.trim();

  const subtitle =
    placement === 'before'
      ? 'Before first line'
      : placement === 'end'
        ? `End of line · "${truncateLine(lineText)}"`
        : isLastLine
          ? `After last line · "${truncateLine(lineText)}"`
          : `Between lines · after "${truncateLine(lineText)}"`;

  return (
    <PillSheet
      sheetRef={sheetRef}
      title={editing ? 'Edit lyric cue' : 'Add lyric cue'}
      subtitle={subtitle}
      onClose={onClose}
      closeLabel="Cancel"
      initialFocus={`#${CSS.escape(inputId)}`}
      className="lyric-cue-sheet"
      actions={
        <>
          {editing && onDelete && (
            <Button
              kind="ghost"
              className="lyric-cue-delete-btn"
              onClick={() => {
                onDelete();
                sheetRef.current?.close({ bump: false });
              }}
            >
              <Trash2 size={15} aria-hidden="true" />
              Delete
            </Button>
          )}
          <PillHeroButton type="submit" form={formId} disabled={!trimmed}>
            {editing ? 'Save cue' : 'Add cue'}
          </PillHeroButton>
        </>
      }
    >
      <form
        id={formId}
        className="lyric-cue-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!trimmed) return;
          onSave(trimmed);
          sheetRef.current?.close({ bump: true });
        }}
      >
        <label className="field" htmlFor={inputId}>
          <span>Cue note</span>
          <input
            id={inputId}
            type="text"
            className="lyric-cue-input"
            value={text}
            maxLength={300}
            placeholder={
              placement === 'end'
                ? 'e.g. Rim click on 4, crash on 1…'
                : 'e.g. 2-bar tom build, full band stop…'
            }
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        <p className="field-hint">
          {placement === 'end'
            ? 'Shown directly beneath this line in lyrics view, and on the chart when this line is pinned.'
            : 'Shown as a beat divider in lyrics view, and on the chart when its line is pinned.'}
        </p>
      </form>
    </PillSheet>
  );
}
