'use client';

import { useEffect, useRef, useState } from 'react';
import type { ScorePlayer } from './use-score-player';
import styles from './score-player.module.css';

type Readout = { bar: number; pass: number; count?: number };
const START: Readout = { bar: 0, pass: 1 };

/** The bar, and the number being counted in. It only re-renders when one of them changes. */
export function usePlayReadout(player: ScorePlayer): Readout {
  const [readout, setReadout] = useState(START);
  const { active, running, position, moved } = player;
  const read = useRef(position);
  useEffect(() => {
    read.current = position;
  });
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const tick = () => {
      const at = read.current();
      if (at)
        setReadout((before) =>
          before.bar === at.bar && before.pass === at.pass && before.count === at.count
            ? before
            : { bar: at.bar, pass: at.pass, count: at.count },
        );
      if (running) frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [active, running, moved]);
  return active ? readout : START;
}

/** A hairline that fills as the score plays. */
export function PlayProgress({ player }: { player: ScorePlayer }) {
  const line = useRef<HTMLSpanElement>(null);
  const { active, running, position, moved } = player;
  const read = useRef(position);
  useEffect(() => {
    read.current = position;
  });
  useEffect(() => {
    const element = line.current;
    if (!element) return;
    let frame = 0;
    const tick = () => {
      const at = active ? read.current() : null;
      element.style.transform = `scaleX(${at && at.count === undefined ? at.progress : 0})`;
      if (running) frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [active, running, moved]);
  return <span ref={line} className={styles.progress} aria-hidden="true" />;
}
