import { ArrowLeftRight, Check, ChevronLeft, ChevronRight, Eraser } from 'lucide-react';
import { STICKINGS, type Hand } from '@/lib/sticking';
import styles from './score-entry.module.css';

/** Hands for the notes already written: a pattern at once, or L and R from note to note. */
export function StickingTools({
  hand,
  scope,
  first,
  last,
  empty,
  onPattern,
  onHand,
  onStep,
  onSwap,
  onClear,
  onDone,
}: {
  /** The hand on the current stroke. */
  hand?: Hand;
  /** What a pattern covers: "bar 2" or "beats 1–3". */
  scope: string;
  first: boolean;
  last: boolean;
  /** Whether there is nothing here for the hands. */
  empty: boolean;
  onPattern: (pattern: (typeof STICKINGS)[number]) => void;
  onHand: (hand: Hand) => void;
  onStep: (by: -1 | 1) => void;
  onSwap: () => void;
  onClear: () => void;
  onDone: () => void;
}) {
  return (
    <div className={styles.stickingTools} role="group" aria-label="Sticking">
      <div className={styles.patterns} role="group" aria-label={`Sticking patterns for ${scope}`}>
        {STICKINGS.map((pattern) => (
          <button
            type="button"
            key={pattern.name}
            aria-label={`${pattern.name} over ${scope}`}
            title={pattern.name}
            disabled={empty}
            onClick={() => onPattern(pattern)}
          >
            {pattern.hands.length > 6
              ? `${pattern.hands.slice(0, pattern.hands.length / 2)}…`
              : pattern.hands}
          </button>
        ))}
      </div>
      <div className={styles.hands}>
        <button
          type="button"
          aria-label="Previous note"
          disabled={first}
          onClick={() => onStep(-1)}
        >
          <ChevronLeft size={18} />
        </button>
        {(['L', 'R'] as const).map((h) => (
          <button
            type="button"
            key={h}
            className={styles.hand}
            aria-label={
              h === 'L' ? 'Left hand, then the next note' : 'Right hand, then the next note'
            }
            aria-pressed={hand === h}
            disabled={empty}
            onClick={() => onHand(h)}
          >
            {h}
          </button>
        ))}
        <button type="button" aria-label="Next note" disabled={last} onClick={() => onStep(1)}>
          <ChevronRight size={18} />
        </button>
        <button
          type="button"
          aria-label={`Swap hands in ${scope}`}
          title="Swap hands"
          disabled={empty}
          onClick={onSwap}
        >
          <ArrowLeftRight size={16} />
        </button>
        <button
          type="button"
          aria-label={`Clear sticking in ${scope}`}
          title="Clear sticking"
          disabled={empty}
          onClick={onClear}
        >
          <Eraser size={16} />
        </button>
        <button
          type="button"
          className={styles.finish}
          aria-label="Finish sticking"
          onClick={onDone}
        >
          <Check size={18} />
        </button>
      </div>
    </div>
  );
}
