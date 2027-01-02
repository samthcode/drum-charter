'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { guardDraftNavigation } from '@/lib/navigation';
import { PillActionGroup, PillHeroButton } from './pill-dock';
import { PillSheet, type PillSheetHandle } from './ui';

/**
 * Asks before a sheet with typed text is dismissed, as the score editor does. Pass
 * `onBeforeDismiss` to that PillSheet and render `prompt` after it (outside its form): the ×,
 * Escape, the backdrop, a swipe down and the browser's Back all ask first while `dirty`.
 * Saving closes the sheet through its own handle, which never asks. `guard` protects other ways
 * out, such as a button that replaces the sheet.
 */
export function useDiscardGuard({
  dirty,
  sheet,
  what = 'What you typed here will be lost.',
}: {
  dirty: boolean;
  sheet: RefObject<PillSheetHandle | null>;
  /** One sentence saying what goes. */
  what?: string;
}): {
  onBeforeDismiss: () => boolean;
  guard: (leave: () => void) => void;
  prompt: ReactNode;
} {
  const [asking, setAsking] = useState(false);
  const leave = useRef<(() => void) | null>(null);
  const warning = useRef<PillSheetHandle>(null);

  useEffect(() => {
    if (!dirty) return;
    return guardDraftNavigation(() => {
      leave.current = null;
      setAsking(true);
    });
  }, [dirty]);

  const guard = useCallback(
    (next: () => void) => {
      if (!dirty) return next();
      leave.current = next;
      setAsking(true);
    },
    [dirty],
  );

  const onBeforeDismiss = useCallback(() => {
    if (!dirty) return true;
    leave.current = null;
    setAsking(true);
    return false;
  }, [dirty]);

  const prompt = asking && (
    <PillSheet
      sheetRef={warning}
      title="Discard changes?"
      subtitle={what}
      initialFocus=".pill-sheet-dismiss"
      closeLabel="Cancel"
      onClose={() => setAsking(false)}
      actions={
        <PillActionGroup>
          <PillHeroButton
            kind="danger"
            icon={<Trash2 size={14} />}
            onClick={() =>
              warning.current?.close({
                onAfterClose: () => (leave.current ? leave.current() : sheet.current?.close()),
              })
            }
          >
            Discard
          </PillHeroButton>
          <PillHeroButton icon={<Pencil size={14} />} onClick={() => warning.current?.close()}>
            Keep editing
          </PillHeroButton>
        </PillActionGroup>
      }
    >
      {null}
    </PillSheet>
  );

  return { onBeforeDismiss, guard, prompt };
}
