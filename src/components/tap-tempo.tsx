'use client';

import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Hand, Maximize2, RotateCcw } from 'lucide-react';
import { type ChartContent, type PreviewMatch, type Song } from '@/lib/model';
import { emptyTapTempo, recordTempoTap } from '@/lib/tap-tempo';
import { SongPreview } from './audio';
import { Button, Field, Modal } from './ui';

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
  const { taps, bpm, tap, reset } = useTapTempo();
  const [expanded, setExpanded] = useState(false);
  const controlsRef = useRef<HTMLDivElement>(null);
  function resetQuick() {
    reset();
    controlsRef.current?.querySelector<HTMLButtonElement>('.tempo-inline-tap')?.focus();
  }
  return (
    <div className="tempo-inline" role="group" aria-label="Quick tap tempo" ref={controlsRef}>
      <div className="tempo-inline-buttons">
        <Button
          className="tempo-inline-tap"
          title="Tap at least four beats to detect BPM using the selected beat unit"
          onKeyDown={(event) => {
            if (event.repeat && (event.key === ' ' || event.key === 'Enter'))
              event.preventDefault();
          }}
          onClick={tap}
        >
          <Hand size={15} />
          Tap BPM
        </Button>
        <Button
          kind="ghost"
          className="tempo-expand"
          aria-label="Open tap tempo dialog"
          title="Open tap tempo with song preview"
          aria-haspopup="dialog"
          onClick={() => setExpanded(true)}
        >
          <Maximize2 size={13} />
        </Button>
      </div>
      {taps.length > 0 && (
        <div className="tempo-inline-result">
          <span className="tempo-inline-readout" role="status" aria-atomic="true">
            {bpm === null
              ? taps.length < 4
                ? `${taps.length}/4 taps`
                : 'Keep tapping'
              : `${bpm} BPM`}
          </span>
          <div className="tempo-inline-actions">
            {bpm !== null && (
              <Button
                kind="ghost"
                aria-label={`Apply ${bpm} BPM to chart`}
                onClick={() => {
                  props.onApply(bpm, props.beatUnit);
                  resetQuick();
                }}
              >
                Apply
              </Button>
            )}
            <Button kind="ghost" aria-label="Reset quick taps" onClick={resetQuick}>
              Reset
            </Button>
          </div>
        </div>
      )}
      {expanded &&
        createPortal(
          <div className="no-print">
            <TapTempoDialog
              {...props}
              onClose={() => setExpanded(false)}
              onApply={(value, unit) => {
                props.onApply(value, unit);
                reset();
                setExpanded(false);
              }}
            />
          </div>,
          document.body,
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
      <p className="muted small">
        Tap four beats to start, then keep going for a steadier estimate over 8–16 beats. The
        readout is smoothed to whole BPM. Reset when switching tempo; a pause longer than three
        seconds starts a fresh measurement on your next tap.
      </p>
      <div className="tempo-preview">
        <h3>Listen and tap along</h3>
        <SongPreview song={song} onChoose={onChoosePreview} />
      </div>
      <Field label="Each tap represents">
        <select
          value={unit}
          onChange={(event) => setUnit(event.target.value as ChartContent['beatUnit'])}
        >
          <option value="quarter">Quarter note</option>
          <option value="dotted-quarter">Dotted quarter</option>
          <option value="eighth">Eighth note</option>
          <option value="half">Half note</option>
        </select>
      </Field>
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
          <span className="tempo-measurement-label">YOUR ESTIMATE</span>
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
      <p className="muted small">
        Applying changes the chart default tempo. Section overrides, saved versions, and prepared
        setlists stay unchanged.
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
