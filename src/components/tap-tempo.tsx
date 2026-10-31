'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Hand, RotateCcw } from 'lucide-react';
import { type ChartContent, type PreviewMatch, type Song } from '@/lib/model';
import { emptyTapTempo, recordTempoTap } from '@/lib/tap-tempo';
import { SongPreview } from './audio';
import { Button, Modal } from './ui';
import { SelectField } from './select';
import { beatUnitOptions } from './music-options';

type TempoProps = {
  beatUnit: ChartContent['beatUnit'];
  song: Song;
  onChoosePreview: (match: PreviewMatch | null) => void;
  onApply: (bpm: number, unit: ChartContent['beatUnit']) => void;
};

function useTapTempo() {
  const [tempo, setTempo] = useState(emptyTapTempo);
  return {
    ...tempo,
    tap: () => {
      const time = performance.now();
      setTempo((previous) => recordTempoTap(previous, time));
    },
    reset: () => setTempo(emptyTapTempo()),
  };
}

export function TapTempoControls(props: TempoProps) {
  const [expanded, setExpanded] = useState(false);
  const [portalTarget, setPortalTarget] = useState<Element | null>(null);
  return (
    <div className="tempo-inline" role="group" aria-label="Tap tempo">
      <Button
        className="tempo-inline-tap"
        title="Tap BPM with song preview"
        aria-haspopup="dialog"
        onClick={(event) => {
          setPortalTarget(event.currentTarget.closest('.editor-page') ?? document.body);
          setExpanded(true);
        }}
      >
        <Hand size={15} />
        Tap BPM
      </Button>
      {expanded &&
        portalTarget &&
        createPortal(
          <div className="no-print">
            <TapTempoDialog
              {...props}
              onClose={() => setExpanded(false)}
              onApply={(value, unit) => {
                props.onApply(value, unit);
                setExpanded(false);
              }}
            />
          </div>,
          portalTarget,
        )}
    </div>
  );
}

function TapTempoDialog({
  beatUnit,
  song,
  onChoosePreview,
  onApply,
  onClose,
}: TempoProps & { onClose: () => void }) {
  const { taps, bpm, tap, reset } = useTapTempo();
  const [unit, setUnit] = useState(beatUnit);
  return (
    <Modal title="Tap tempo" onClose={onClose} initialFocus="[data-tempo-tap]">
      <p className="muted small">Tap at least four beats. Keep tapping for a steadier estimate.</p>
      <div className="tempo-preview">
        <h3>Listen and tap along</h3>
        <SongPreview song={song} onChoose={onChoosePreview} />
      </div>
      <details className="tempo-beat-unit">
        <summary>Beat unit{unit !== 'quarter' && ` · ${unit.replace('-', ' ')}`}</summary>
        <SelectField
          label="Each tap represents"
          value={unit}
          options={beatUnitOptions}
          onChange={(value) => setUnit(value as ChartContent['beatUnit'])}
        />
      </details>
      <div className="tempo-workspace">
        <Button
          kind="primary"
          className="tempo-tap-pad"
          data-tempo-tap
          aria-describedby="tempo-keyboard-hint"
          onKeyDown={(event) => {
            if (event.repeat && (event.key === ' ' || event.key === 'Enter'))
              event.preventDefault();
          }}
          onClick={tap}
        >
          <Hand size={24} />
          Tap the beat
        </Button>
        <div className="tempo-measurement">
          <span className="tempo-measurement-label">Suggested tempo</span>
          <p className="tempo-readout" role="status" aria-atomic="true">
            {bpm === null
              ? taps.length < 4
                ? 'Waiting for four taps'
                : 'Keep tapping steadily'
              : `${bpm} BPM`}
          </p>
          <span className="small muted">{taps.length} recent taps</span>
        </div>
      </div>
      <p className="muted small tempo-keyboard-hint" id="tempo-keyboard-hint">
        Click, tap, or press Space while the tap button is focused.
      </p>

      <div className="button-row between tempo-dialog-actions">
        <Button onClick={reset} disabled={!taps.length}>
          <RotateCcw size={15} />
          Reset taps
        </Button>
        <div className="button-row">
          <Button onClick={onClose}>Cancel</Button>
          <Button
            kind="primary"
            disabled={bpm === null}
            onClick={() => {
              if (bpm !== null) onApply(bpm, unit);
            }}
          >
            Apply to chart
          </Button>
        </div>
      </div>
    </Modal>
  );
}
