'use client';

import { useId, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { useDiscardGuard } from './discard-guard';
import { PillHeroButton } from './pill-dock';
import { PillSheet, type PillSheetHandle } from './ui';
import styles from './cut-page.module.css';

/** Shared whole-song lyrics editor inside a PillSheet, preserving cuts & cues via fuzzy line remapping. */
export function EditLyricsSheet({
  initialRaw,
  subtitle = 'Cuts and pinned cues remap automatically',
  onSave,
  onFind,
  onClose,
}: {
  initialRaw: string;
  subtitle?: string;
  onSave: (raw: string) => void;
  onFind?: () => void;
  onClose: () => void;
}) {
  const formId = useId();
  const sheetRef = useRef<PillSheetHandle>(null);
  const [draft, setDraft] = useState(initialRaw);
  const discard = useDiscardGuard({
    dirty: draft !== initialRaw,
    sheet: sheetRef,
    what: 'Your changes to the lyrics have not been saved.',
  });

  return (
    <>
      <PillSheet
        sheetRef={sheetRef}
        title="Edit lyrics"
        subtitle={subtitle}
        size="tall"
        onBeforeDismiss={discard.onBeforeDismiss}
        onClose={onClose}
        closeLabel="Cancel"
        initialFocus="textarea"
        actions={
          <>
            {onFind && (
              <button
                type="button"
                className="pill-cell pill-vdiv"
                onClick={() =>
                  discard.guard(() => {
                    onClose();
                    onFind();
                  })
                }
              >
                <small aria-hidden="true">Source</small>
                <strong>
                  <Search size={12} aria-hidden="true" />
                  <span>Find lyrics</span>
                </strong>
              </button>
            )}
            <PillHeroButton type="submit" form={formId}>
              Save lyrics
            </PillHeroButton>
          </>
        }
      >
        <form
          id={formId}
          onSubmit={(event) => {
            event.preventDefault();
            onSave(draft);
            sheetRef.current?.close({ bump: true });
          }}
        >
          <p className={styles.lyricsHint}>
            Leave a blank line between stanzas to make natural cut points easier to spot.
          </p>
          <textarea
            className={styles.lyricsTextarea}
            aria-label="Song lyrics"
            placeholder="Paste or type song lyrics here…"
            value={draft}
            maxLength={60_000}
            onChange={(event) => setDraft(event.target.value)}
          />
        </form>
      </PillSheet>
      {discard.prompt}
    </>
  );
}
