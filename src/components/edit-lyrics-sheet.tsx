'use client';

import { useId, useRef, useState } from 'react';
import { Check, Search } from 'lucide-react';
import { useDiscardGuard } from './discard-guard';
import { PillActionGroup, PillHeroButton, SUCCESS_CLOSE_MS, useSuccessFlash } from './pill-dock';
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
  onSave: (raw: string) => string | void;
  onFind?: () => void;
  onClose: () => void;
}) {
  const formId = useId();
  const sheetRef = useRef<PillSheetHandle>(null);
  const [draft, setDraft] = useState(initialRaw);
  const [error, setError] = useState('');
  const saveFlash = useSuccessFlash(0);
  const discard = useDiscardGuard({
    dirty: !saveFlash.succeeded && draft !== initialRaw,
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
          <PillActionGroup>
            {onFind && (
              <PillHeroButton
                kind="secondary"
                icon={<Search size={14} />}
                onClick={() =>
                  discard.guard(() => {
                    onClose();
                    onFind();
                  })
                }
              >
                Find lyrics
              </PillHeroButton>
            )}
            <PillHeroButton
              type="submit"
              form={formId}
              icon={<Check size={15} />}
              succeeded={saveFlash.succeeded}
              successLabel="Saved"
            >
              Save lyrics
            </PillHeroButton>
          </PillActionGroup>
        }
      >
        <form
          id={formId}
          onSubmit={(event) => {
            event.preventDefault();
            if (saveFlash.succeeded) return;
            const failure = onSave(draft);
            if (failure) {
              setError(failure);
              return;
            }
            setError('');
            saveFlash.trigger();
            sheetRef.current?.close({ bump: true, flashDelayMs: SUCCESS_CLOSE_MS });
          }}
        >
          <p className={styles.lyricsHint}>
            Leave a blank line between stanzas to make natural cut points easier to spot.
          </p>
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
          <textarea
            className={styles.lyricsTextarea}
            aria-label="Song lyrics"
            aria-invalid={error ? true : undefined}
            placeholder="Paste or type song lyrics here…"
            value={draft}
            maxLength={60_000}
            onChange={(event) => {
              setDraft(event.target.value);
              if (error) setError('');
            }}
          />
        </form>
      </PillSheet>
      {discard.prompt}
    </>
  );
}
