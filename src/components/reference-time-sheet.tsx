'use client';

import { useId, useRef, useState } from 'react';
import { Clock } from 'lucide-react';
import { MAX_OFFSET, parseSyncTime, preciseTime } from '@/lib/reference-media/sync';
import { useDiscardGuard } from './discard-guard';
import { PillHeroButton } from './pill-dock';
import { Field, PillSheet, type PillSheetHandle } from './ui';
import { focusInPlace } from './use-visual-viewport';
import styles from './reference-media.module.css';

/** Edit the sync draft without saving it or replacing the player behind the sheet. */
export function ReferenceTimeSheet({
  initial,
  duration,
  onSeek,
  onClose,
}: {
  initial: number;
  duration: number;
  onSeek: (seconds: number) => void;
  onClose: () => void;
}) {
  const form = useId();
  const sheet = useRef<PillSheetHandle>(null);
  const input = useRef<HTMLInputElement>(null);
  const original = preciseTime(initial, 3);
  const [draft, setDraft] = useState(original);
  const discard = useDiscardGuard({ dirty: draft !== original, sheet });
  const seconds = parseSyncTime(draft);
  const limit = Math.min(duration || Infinity, MAX_OFFSET);
  const outside = seconds !== null && seconds > limit;
  const invalid = seconds === null || outside;
  return (
    <>
      <PillSheet
        title="Enter time"
        sheetRef={sheet}
        initialFocus="input"
        closeLabel="Cancel"
        onClose={onClose}
        onBeforeDismiss={discard.onBeforeDismiss}
        actions={
          <PillHeroButton type="submit" form={form} icon={<Clock size={14} />} disabled={invalid}>
            Go to time
          </PillHeroButton>
        }
      >
        <form
          id={form}
          onSubmit={(event) => {
            event.preventDefault();
            if (invalid) return;
            onSeek(seconds);
            sheet.current?.close();
          }}
        >
          <Field
            label="Time in the recording"
            inputId={`${form}-time`}
            hint={
              outside
                ? `Choose a time up to ${preciseTime(limit, 3)}.`
                : 'Use 1:23.456 or 83.456 seconds.'
            }
          >
            <div className={styles.row}>
              <input
                ref={input}
                id={`${form}-time`}
                aria-describedby={`${form}-time-hint`}
                className={styles.timeInput}
                value={draft}
                autoComplete="off"
                inputMode="decimal"
                enterKeyHint="go"
                aria-invalid={invalid}
                onFocus={(event) => {
                  if (draft === original) event.currentTarget.select();
                }}
                onChange={(event) => setDraft(event.target.value)}
              />
              {/* Decimal phone keyboards have no colon. */}
              <button
                type="button"
                className={styles.separatorKey}
                aria-label="Insert minutes separator"
                disabled={!/^\d+$/.test(draft)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setDraft(`${draft}:`);
                  focusInPlace(input.current);
                }}
              >
                :
              </button>
            </div>
          </Field>
        </form>
      </PillSheet>
      {discard.prompt}
    </>
  );
}
