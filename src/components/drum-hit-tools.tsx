import { hasGrace, isCymbal, isFoot, slot, strokeOf, type DrumHit } from '@/lib/drums';
import styles from './drum-editor.module.css';

export function HitTools({
  hit,
  hits,
  change,
}: {
  hit: DrumHit;
  hits: DrumHit[];
  change: (patch: Partial<DrumHit>) => void;
}) {
  const { drum, technique } = hit;
  const occupied = hits.some((h) => !isFoot(h.drum) && h !== hit && hasGrace(h));
  const stroke = strokeOf(hit);
  function toggleStroke(value: DrumHit['stroke']) {
    const next = stroke === value ? undefined : value;
    change({
      stroke: next,
      graceFrom: next && next !== 'buzz' ? hit.graceFrom : undefined,
      technique: next === 'buzz' ? undefined : technique,
    });
  }
  function option(value: NonNullable<DrumHit['technique']>, label: string) {
    return (
      <button
        type="button"
        aria-pressed={technique === value}
        onClick={() =>
          change({
            technique: technique === value ? undefined : value,
            ...(stroke === 'buzz' ? { stroke: undefined } : {}),
          })
        }
      >
        {label}
      </button>
    );
  }
  return (
    <div className={styles.hitTools} role="group" aria-label="Edit hit">
      {(['accent', 'ghost', 'marcato'] as const).map((mark) => (
        <button
          type="button"
          key={mark}
          aria-pressed={hit.mark === mark}
          onClick={() => change({ mark: hit.mark === mark ? undefined : mark })}
        >
          {mark[0].toUpperCase() + mark.slice(1)}
        </button>
      ))}
      {isFoot(drum) && stroke === 'flam' && (
        <button type="button" aria-pressed="true" onClick={() => toggleStroke('flam')}>
          Flam
        </button>
      )}
      {drum === 'pedal' && option('splash', 'Splash')}
      {!isFoot(drum) && (
        <>
          {(['flam', 'drag', 'buzz'] as const).map((s) =>
            s === 'buzz' && drum !== 'snare' ? null : (
              <button
                type="button"
                key={s}
                disabled={occupied && s !== 'buzz' && stroke !== s}
                aria-pressed={stroke === s}
                onClick={() => toggleStroke(s)}
              >
                {s[0].toUpperCase() + s.slice(1)}
              </button>
            ),
          )}
          {drum === 'snare' && (
            <>
              {option('cross-stick', 'Cross-stick')}
              {option('rimshot', 'Rimshot')}
            </>
          )}
          {slot(drum) === 'hat' && (
            <>
              {option('half-open', 'Half-open')}
              {option('bark', 'Bark')}
            </>
          )}
          {isCymbal(drum) && option('choke', 'Choke')}
          <div className={styles.sticking}>
            {(['L', 'R'] as const).map((hand) => (
              <button
                key={hand}
                type="button"
                aria-label={hand === 'R' ? 'Right hand' : 'Left hand'}
                aria-pressed={hand === hit.hand}
                onClick={() => change({ hand: hand === hit.hand ? undefined : hand })}
              >
                {hand}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
