'use client';

import { useId, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { useAppRouter as useRouter } from '@/lib/navigation';
import { now, uid, type Setlist } from '@/lib/model-core';
import { useWorkspace } from './workspace';
import { useDiscardGuard } from './discard-guard';
import { Field, PillSheet, type PillSheetHandle } from './ui';
import { PillHeroButton } from './pill-dock';

/** The one setlist creation flow: name it, save it, then open its running order. */
export function NewSetlistSheet({ onClose }: { onClose: () => void }) {
  const { mutate } = useWorkspace();
  const router = useRouter();
  const [name, setName] = useState('');
  const formId = useId();
  const sheetRef = useRef<PillSheetHandle>(null);
  const discard = useDiscardGuard({
    dirty: Boolean(name.trim()),
    sheet: sheetRef,
    what: 'This setlist has not been created yet.',
  });

  function create() {
    if (!name.trim()) return;
    const setlist: Setlist = {
      id: uid(),
      name: name.trim(),
      notes: '',
      updatedAt: now(),
      entries: [],
    };
    mutate((lib) => lib.setlists.unshift(setlist));
    onClose();
    router.push(`/setlists/${setlist.id}`);
  }

  return (
    <>
      <PillSheet
        sheetRef={sheetRef}
        title="New setlist"
        subtitle="Give your next gig or rehearsal a running order."
        onClose={onClose}
        onBeforeDismiss={discard.onBeforeDismiss}
        closeLabel="Cancel"
        initialFocus="input"
        actions={
          <>
            <span className="pill-sheet-context">New setlist</span>
            <PillHeroButton
              type="submit"
              form={formId}
              icon={<Plus size={15} />}
              disabled={!name.trim()}
            >
              Create setlist
            </PillHeroButton>
          </>
        }
      >
        <form
          id={formId}
          onSubmit={(e) => {
            e.preventDefault();
            create();
          }}
        >
          <Field label="Setlist name">
            <input
              required
              maxLength={300}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Friday night"
            />
          </Field>
        </form>
      </PillSheet>
      {discard.prompt}
    </>
  );
}
