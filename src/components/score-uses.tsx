'use client';

import { useId, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { LinkedPlace } from '@/lib/drums';
import { usesBySong, type ReusePlace } from '@/lib/score-reuse';
import { AppLink } from './app-link';
import { ExpandToggle } from './expand-toggle';
import styles from './score-uses.module.css';

/** Give a score to the chart's other sections. Those of the open section's type come first. */
export function AlsoUseIn({
  name,
  same,
  others,
  isUsed,
  onChange,
}: {
  name: string;
  same: ReusePlace[];
  others: ReusePlace[];
  isUsed: (place: ReusePlace) => boolean;
  onChange: (places: ReusePlace[], on: boolean) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const used = () => new Set(others.filter(isUsed).map((p) => p.section.id));
  // Sections that already have the score always show, so none uses it out of sight. They are
  // only settled as the list opens or closes, so none goes from under a finger.
  const [kept, setKept] = useState(used);
  if (!same.length && !others.length) return null;
  const all = same.every(isUsed);
  const few = others.filter(({ section }) => kept.has(section.id));
  const shown = [...same, ...(open ? others : few)];
  function toggle() {
    setKept(used());
    setOpen(!open);
  }
  return (
    <div className={styles.reuse} role="group" aria-labelledby={id}>
      <div className={styles.heading}>
        <span id={id} className={styles.label}>
          Also use<span className="sr-only"> {name}</span> in
        </span>
        {(open || few.length < others.length) && (
          <ExpandToggle
            label={same.length ? 'Other sections' : 'Choose sections'}
            open={open}
            onToggle={toggle}
          />
        )}
      </div>
      {shown.length > 0 && (
        <div className={styles.chips}>
          {same.length > 1 && (
            <button
              type="button"
              className={styles.chip}
              aria-pressed={all}
              aria-label={`All ${same.length} others of this type`}
              onClick={() => onChange(same, !all)}
            >
              All
            </button>
          )}
          {shown.map((place) => (
            <button
              key={place.section.id}
              type="button"
              className={styles.chip}
              aria-pressed={isUsed(place)}
              onClick={() => onChange([place], !isUsed(place))}
            >
              {place.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Every chart following this score, with the sections that hold it. */
export function WhereUsed({ places, title }: { places: LinkedPlace[]; title: string }) {
  const id = useId();
  if (!places.length) return null;
  return (
    <section className={styles.uses} aria-labelledby={id}>
      <h3 id={id} className={styles.label}>
        {title}
      </h3>
      <ul>
        {usesBySong(places).map(({ chartId, song, labels, sameChart }) => (
          <li key={chartId}>
            {sameChart ? (
              <span className={styles.use}>
                <strong>This chart</strong>
                <span>{labels.join(', ')}</span>
              </span>
            ) : (
              <AppLink href={`/charts/${chartId}/edit`} className={styles.use}>
                <strong>{song}</strong>
                <span>{labels.join(', ')}</span>
                <ChevronRight size={15} aria-hidden="true" />
              </AppLink>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
