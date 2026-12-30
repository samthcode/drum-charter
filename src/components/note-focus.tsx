'use client';

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { graceSources, hasGrace, KIT, type Drum, type DrumHit } from '@/lib/drums';
import type { BrushChoice } from '@/lib/drum-brush';
import {
  FOCUS_REACH_ABOVE,
  focusGraceShift,
  focusHitCells,
  layoutBeatPad,
  PAD_SPACES,
} from '@/lib/beat-pad-layout';
import { HitTools } from './drum-hit-tools';
import { NoteHead, PadNote } from './pad-note';
import { drumFamily } from './score-glyphs';
import { claimTouches } from './use-claim-touch';
import styles from './note-focus.module.css';

/** The space over the top line, as `layoutBeatPad` has it. */
const ABOVE = 1.75;
const TAP = 6;

/** One note, large enough to edit, with the others that sound with it. Its graces drag to the drum
 * they are played on. */
export function NoteFocus({
  hit,
  hits,
  first,
  last,
  children,
  onChoose,
  onStep,
  onGrace,
  onPick,
  onDone,
}: {
  hit: DrumHit;
  /** Every note at that moment. */
  hits: DrumHit[];
  first: boolean;
  last: boolean;
  /** A word on what to do here. */
  children?: ReactNode;
  onChoose: (hit: DrumHit) => void;
  onStep: (by: -1 | 1) => void;
  onGrace: (hit: DrumHit, drum: Drum) => void;
  onPick: (choice: BrushChoice) => void;
  onDone: () => void;
}) {
  const pad = useRef<HTMLDivElement>(null);
  useEffect(() => claimTouches(pad.current), []);
  const done = useRef<HTMLButtonElement>(null);
  const [{ width, height }, setSize] = useState({ width: 200, height: 180 });
  useLayoutEffect(() => {
    const el = pad.current!;
    const measure = () => {
      if (el.closest('[data-closing="true"]') || !el.clientWidth || !el.clientHeight) return;
      setSize({ width: el.clientWidth, height: el.clientHeight });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => done.current?.focus({ preventScroll: true }), []);
  const space = height / PAD_SPACES;
  const y = (at: number) => (at + ABOVE) * space;
  const layouts = useMemo(
    () => [...layoutBeatPad(hits, 1, width, height, true).values()],
    [hits, width, height],
  );
  const shift = focusGraceShift(layouts, width);
  const drag = useRef<{ id: number; hit: DrumHit; x: number; y: number }>(null);
  const [to, setTo] = useState<{ hit: DrumHit; drum: Drum }>();
  const sources = (h: DrumHit) => [...new Set<Drum>([h.drum, ...graceSources])];
  function under(event: PointerEvent<HTMLElement>, h: DrumHit) {
    const own = sources(h);
    const chip = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>('[data-drum]')?.dataset.drum as Drum | undefined;
    if (chip) return own.includes(chip) ? chip : undefined;
    const box = event.currentTarget.getBoundingClientRect();
    const { clientX, clientY } = event;
    if (clientX < box.left || clientX > box.right || clientY < box.top || clientY > box.bottom)
      return;
    const at = (clientY - box.top) / space - ABOVE;
    const away = (d: Drum) => Math.abs(KIT[d].y - at);
    const nearest = own.reduce((best, d) => (away(d) < away(best) ? d : best));
    return away(nearest) <= 0.52 ? nearest : undefined;
  }
  function drop() {
    drag.current = null;
    setTo(undefined);
  }
  return (
    <div className={styles.focus} role="group" aria-label="Edit note">
      <div className={styles.head}>
        <button type="button" aria-label="Previous hit" disabled={first} onClick={() => onStep(-1)}>
          <ChevronLeft size={18} />
        </button>
        <strong aria-live="polite">{KIT[hit.drum].name}</strong>
        <button type="button" aria-label="Next hit" disabled={last} onClick={() => onStep(1)}>
          <ChevronRight size={18} />
        </button>
        <span>{children}</span>
        <button ref={done} type="button" aria-label="Finish focus" onClick={onDone}>
          <Check size={19} />
        </button>
      </div>
      <div
        ref={pad}
        className={styles.pad}
        aria-hidden="true"
        data-sheet-gesture="pad"
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          const grace = (event.target as Element).closest<SVGElement>('[data-grace]');
          const own = hits.find((h) => h.drum === grace?.dataset.grace);
          if (!own) return;
          // WebKit otherwise selects the words that the drag passes over.
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, hit: own, x: event.clientX, y: event.clientY };
        }}
        onPointerMove={(event) => {
          const held = drag.current;
          if (held?.id !== event.pointerId) return;
          const far = Math.hypot(event.clientX - held.x, event.clientY - held.y) >= TAP;
          const drum = far ? under(event, held.hit) : undefined;
          if (drum !== to?.drum) setTo(drum && { hit: held.hit, drum });
        }}
        onPointerUp={(event) => {
          const held = drag.current;
          if (held?.id !== event.pointerId) return;
          const far = Math.hypot(event.clientX - held.x, event.clientY - held.y) >= TAP;
          const drum = under(event, held.hit);
          drop();
          if (!far) onChoose(held.hit);
          else if (drum) onGrace(held.hit, drum);
        }}
        onPointerCancel={(event) => drag.current?.id === event.pointerId && drop()}
      >
        {[0, 1, 2, 3, 4].map((line) => (
          <i key={line} style={{ top: y(line) }} />
        ))}
        {/* Behind the notes, so a grace keeps its own handle. Each target handles its own click, or
          a browser would move a tap near the edge to the closest button. */}
        <svg
          style={{ top: -FOCUS_REACH_ABOVE }}
          width={width}
          height={height + FOCUS_REACH_ABOVE}
          viewBox={`0 ${-FOCUS_REACH_ABOVE} ${width} ${height + FOCUS_REACH_ABOVE}`}
        >
          {focusHitCells(layouts, width, height, shift).map(({ hit: h, points }) => (
            <polygon
              key={h.drum}
              data-target={h.drum}
              onClick={() => onChoose(h)}
              points={points.map((p) => `${p.x},${p.y}`).join(' ')}
            />
          ))}
        </svg>
        {layouts.map((note) => (
          <PadNote
            key={note.hit.drum}
            note={note}
            x={width / 2 + shift}
            y={y}
            space={space}
            focus={note.hit === hit}
            graceTo={to?.hit === note.hit ? to.drum : undefined}
          />
        ))}
        {to && <b>{KIT[to.drum].name}</b>}
      </div>
      <div className={styles.side}>
        <HitTools hit={hit} hits={hits} onPick={onPick} />
        {hasGrace(hit) && (
          <div className={styles.graces} role="group" aria-label="Grace drum">
            {sources(hit).map((drum) => (
              <button
                key={drum}
                type="button"
                data-drum={drum}
                data-fam={drumFamily(drum)}
                aria-label={`Grace on ${KIT[drum].name}`}
                title={`Grace on ${KIT[drum].name}`}
                aria-pressed={drum === (hit.graceFrom ?? hit.drum)}
                onClick={() => onGrace(hit, drum)}
              >
                <NoteHead drum={drum} width={20} className={styles.chip} />
                {KIT[drum].name}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
