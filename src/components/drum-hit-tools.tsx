import { hasGrace, isFoot, type DrumHit } from '@/lib/drums';
import { BRUSHES, hasBrush, suitsDrum, type BrushChoice } from '@/lib/drum-brush';
import styles from './drum-editor.module.css';

/** The strokes and techniques of the note in Focus. Its mark and hand are in the row above. */
const TOOLS = BRUSHES.filter(({ brush }) => brush.stroke || brush.technique);

export function HitTools({
  hit,
  hits,
  onPick,
}: {
  hit: DrumHit;
  hits: DrumHit[];
  onPick: (choice: BrushChoice) => void;
}) {
  // Only one hand can play graces into the same moment.
  const occupied = hits.some((h) => !isFoot(h.drum) && h !== hit && hasGrace(h));
  return (
    <div className={styles.hitTools} role="group" aria-label="Edit hit">
      {TOOLS.map((choice) => {
        const { name, brush } = choice;
        const on = hasBrush(hit, brush);
        // An old flam on a foot can still come off, but no new one goes on.
        if (!on && (!suitsDrum(hit.drum, brush) || (isFoot(hit.drum) && brush.stroke))) return;
        return (
          <button
            type="button"
            key={name}
            aria-pressed={on}
            disabled={occupied && !on && !!brush.stroke && brush.stroke !== 'buzz'}
            onClick={() => onPick(choice)}
          >
            {name}
          </button>
        );
      })}
    </div>
  );
}
