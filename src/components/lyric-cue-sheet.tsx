'use client';

import { useId, useRef, useState } from 'react';
import { Check, Pencil, Plus, Trash2 } from 'lucide-react';
import { SheetAttachments, useHoldChart } from './sheet-music';
import { MUSIC_CUE_TEXT, type LyricCue } from '@/lib/model';
import { sheetsDraft, type SheetsDraft } from '@/lib/drums';
import { useDiscardGuard } from './discard-guard';
import { PillActionGroup, PillHeroButton, SUCCESS_CLOSE_MS, useSuccessFlash } from './pill-dock';
import { PillSheet, type PillSheetHandle } from './ui';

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
  line,
  placement,
  lineText,
  isLastLine = false,
  initial,
  meter,
  tempo,
  sectionLabel,
  onSave,
  onDelete,
  onClose,
}: {
  line: number;
  placement: LyricCue['placement'];
  lineText: string;
  isLastLine?: boolean;
  initial?: LyricCue;
  meter: string;
  tempo?: number;
  /** The section holding this line, when it has one. */
  sectionLabel?: string;
  onSave: (text: string, music: SheetsDraft, autoCueText: string | null) => void;
  onDelete?: (music: SheetsDraft, autoCueText: string | null) => void;
  onClose: () => void;
}) {
  const [editing] = useState(() => Boolean(initial));
  const [autoCueText, setAutoCueText] = useState<string | null>(null);
  const [music, setMusic] = useState(() => sheetsDraft(initial?.sheets));
  const { sheets } = music;
  const [written] = useState(
    initial?.text === MUSIC_CUE_TEXT && initial.sheets?.length ? '' : (initial?.text ?? ''),
  );
  const [text, setText] = useState(written);
  const sheetRef = useRef<PillSheetHandle>(null);
  const saveFlash = useSuccessFlash(0);
  const discard = useDiscardGuard({
    dirty:
      !saveFlash.succeeded &&
      (text.trim() !== written.trim() || JSON.stringify(sheets) !== JSON.stringify(music.original)),
    sheet: sheetRef,
    what: 'Your changes to this cue have not been saved.',
  });
  const id = useId();
  const inputId = `${id}-input`;
  useHoldChart();
  const formId = `${id}-form`;
  const trimmed = text.trim() || (sheets.length ? MUSIC_CUE_TEXT : '');

  const subtitle =
    placement === 'before'
      ? 'Before first line'
      : placement === 'end'
        ? `End of line · "${truncateLine(lineText)}"`
        : isLastLine
          ? `After last line · "${truncateLine(lineText)}"`
          : `Between lines · after "${truncateLine(lineText)}"`;

  return (
    <>
      <PillSheet
        sheetRef={sheetRef}
        title={editing ? 'Edit lyric cue' : 'Add lyric cue'}
        subtitle={subtitle}
        onBeforeDismiss={discard.onBeforeDismiss}
        onClose={onClose}
        closeLabel="Cancel"
        initialFocus={`#${CSS.escape(inputId)}`}
        className="lyric-cue-sheet"
        actions={
          <PillActionGroup>
            {(editing || autoCueText !== null) && onDelete && (
              <PillHeroButton
                kind="danger"
                icon={<Trash2 size={14} />}
                onClick={() => {
                  onDelete(music, autoCueText);
                  sheetRef.current?.close({ bump: false });
                }}
              >
                Delete
              </PillHeroButton>
            )}
            <PillHeroButton
              type="submit"
              form={formId}
              icon={editing ? <Check size={15} /> : <Plus size={15} />}
              succeeded={saveFlash.succeeded}
              successLabel={editing ? 'Saved' : 'Added'}
              disabled={!trimmed}
            >
              {editing ? 'Save cue' : 'Add cue'}
            </PillHeroButton>
          </PillActionGroup>
        }
      >
        <form
          id={formId}
          className="lyric-cue-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!trimmed || saveFlash.succeeded) return;
            // An untouched music-only caption is distinct from authored words
            // when a second tab has added a caption to this slot.
            onSave(
              text.trim() || (initial || autoCueText !== null ? trimmed : ''),
              music,
              autoCueText,
            );
            saveFlash.trigger();
            sheetRef.current?.close({ bump: true, flashDelayMs: SUCCESS_CLOSE_MS });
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
                sheets.length
                  ? MUSIC_CUE_TEXT
                  : placement === 'end'
                    ? 'e.g. Rim click on 4'
                    : 'e.g. 2-bar tom build'
              }
              onChange={(event) => setText(event.target.value)}
            />
          </label>
          <SheetAttachments
            draft={music}
            onChange={setMusic}
            meter={meter}
            tempo={tempo}
            label={sectionLabel ?? 'Cue'}
            target={{ kind: 'cue', line, placement, cueText: text }}
            onAutoCreatedCue={setAutoCueText}
          />
          <p className="field-hint">
            {placement === 'end'
              ? 'Shown directly beneath this line in lyrics view, and on the chart when this line is pinned.'
              : 'Shown as a beat divider in lyrics view, and on the chart when its line is pinned.'}
          </p>
        </form>
      </PillSheet>
      {discard.prompt}
    </>
  );
}
