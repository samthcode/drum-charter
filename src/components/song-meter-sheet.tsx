'use client';

import { useId, useRef, useState } from 'react';
import type { ChartContent } from '@/lib/model-core';
import { setSongMeter, songTempo } from '@/lib/song-tempo';
import { tempoText } from '@/lib/tempo-unit';
import { useDiscardGuard } from './discard-guard';
import { PillHeroButton } from './pill-dock';
import { MeterPicker } from './section-meter';
import { PillSheet, type PillSheetHandle } from './ui';
import styles from './tempo-controls.module.css';

/** The song's own time signature. A section that differs sets its own, under Timing. */
export function SongMeterSheet({
  content,
  onSave,
  onClose,
}: {
  content: ChartContent;
  onSave: (meter: string) => void;
  onClose: () => void;
}) {
  const formId = useId();
  const sheet = useRef<PillSheetHandle>(null);
  const [meter, setMeter] = useState(content.meter);
  const discard = useDiscardGuard({
    dirty: meter !== content.meter,
    sheet,
    what: 'The new time signature has not been saved.',
  });
  const after = { ...content, sections: [] };
  setSongMeter(after, meter);
  const [from, to] = [content, after].map((item) => tempoText(songTempo(item)));
  return (
    <>
      <PillSheet
        sheetRef={sheet}
        title="Time signature"
        onBeforeDismiss={discard.onBeforeDismiss}
        onClose={onClose}
        closeLabel="Cancel"
        initialFocus='[aria-pressed="true"], input'
        actions={
          <>
            <span className="pill-sheet-context">{meter || 'Unset'}</span>
            <PillHeroButton type="submit" form={formId}>
              Save
            </PillHeroButton>
          </>
        }
      >
        <form
          id={formId}
          className={styles.timing}
          onSubmit={(event) => {
            event.preventDefault();
            onSave(meter);
            sheet.current?.close({ bump: true });
          }}
        >
          <MeterPicker value={meter} onChange={setMeter} />
          <p className={styles.hint}>
            {content.bpm && from !== to
              ? `The tempo reads ${to}.`
              : 'For one section only, use Timing in that section.'}
          </p>
        </form>
      </PillSheet>
      {discard.prompt}
    </>
  );
}
