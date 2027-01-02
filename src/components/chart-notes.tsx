'use client';

import { useId, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { useDiscardGuard } from './discard-guard';
import { PillHeroButton, SUCCESS_CLOSE_MS, useSuccessFlash } from './pill-dock';
import { PillSheet, type PillSheetHandle } from './ui';

/** Words about the whole song, above its first section on the chart, on stage and on paper. */
export function ChartNotes({ notes, onEdit }: { notes: string; onEdit?: () => void }) {
  if (!notes.trim()) return null;
  if (!onEdit) return <p className="chart-notes">{notes.trim()}</p>;
  return (
    <button
      type="button"
      className="chart-notes"
      aria-label={`Edit chart notes: ${notes.trim()}`}
      onClick={onEdit}
    >
      {notes.trim()}
    </button>
  );
}

export function ChartNotesSheet({
  notes,
  onSave,
  onClose,
}: {
  notes: string;
  onSave: (notes: string) => void;
  onClose: () => void;
}) {
  const formId = useId();
  const sheet = useRef<PillSheetHandle>(null);
  const saveFlash = useSuccessFlash(0);
  const [draft, setDraft] = useState(notes);
  const dirty = draft.trim() !== notes.trim();
  const discard = useDiscardGuard({
    dirty: !saveFlash.succeeded && dirty,
    sheet,
    what: 'Your changes to these notes have not been saved.',
  });
  function save() {
    if (saveFlash.succeeded) return;
    if (dirty) onSave(draft.trim());
    saveFlash.trigger();
    sheet.current?.close({ bump: true, flashDelayMs: SUCCESS_CLOSE_MS });
  }
  return (
    <>
      <PillSheet
        sheetRef={sheet}
        title="Chart notes"
        subtitle="Shown above the first section, in Gig mode and in print"
        onBeforeDismiss={discard.onBeforeDismiss}
        onClose={onClose}
        closeLabel="Cancel"
        initialFocus="textarea"
        actions={
          <PillHeroButton
            type="submit"
            form={formId}
            icon={<Check size={15} />}
            succeeded={saveFlash.succeeded}
            successLabel="Saved"
          >
            Save
          </PillHeroButton>
        }
      >
        <form
          id={formId}
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <textarea
            className="chart-notes-input"
            aria-label="Chart notes"
            rows={4}
            maxLength={10_000}
            placeholder="e.g. Brushes throughout. Watch for the false ending."
            value={draft}
            onFocus={(event) => {
              const end = event.currentTarget.value.length;
              event.currentTarget.setSelectionRange(end, end);
            }}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' &&
                (event.metaKey || event.ctrlKey) &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                save();
              }
            }}
          />
        </form>
      </PillSheet>
      {discard.prompt}
    </>
  );
}
