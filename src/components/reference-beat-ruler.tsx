'use client';

import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Role } from '@/lib/model-core';
import type { BeatRuler } from '@/lib/reference-media/ruler';
import { clamp } from '@/lib/reference-media/sync';
import styles from './reference-media.module.css';

const PITCH = 40;

/** A whole-chart seek strip and a tape that slides under the needle. Both count the same pulses. */
export function ReferenceBeatRuler({
  ruler,
  roles,
  index,
  onPick,
}: {
  ruler: BeatRuler;
  roles: ReadonlyMap<string, Role>;
  index: number;
  onPick: (index: number) => void;
}) {
  const { length, sections, at } = ruler;
  const { section, beat } = at(index);
  const current = sections.indexOf(section);
  const tape = useRef<HTMLDivElement>(null);
  const [radius, setRadius] = useState(10);
  const [drag, setDrag] = useState<number | null>(null);
  const press = useRef<{
    id: number;
    x: number;
    start: number;
    moved: boolean;
    bar?: number;
  } | null>(null);
  useLayoutEffect(() => {
    const element = tape.current!;
    element.focus({ preventScroll: true });
    const observer = new ResizeObserver(() =>
      setRadius(Math.ceil(element.clientWidth / (2 * PITCH)) + 1),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const pick = (value: number) => onPick(at(value).index);
  const jump = (part: number) => pick(sections[clamp(part, 0, sections.length - 1)].start);
  function overview(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    pick(((event.clientX - box.left) / box.width) * length);
  }
  function move(event: PointerEvent<HTMLDivElement>, release = false) {
    const held = press.current;
    if (!held || held.id !== event.pointerId) return;
    const by = held.x - event.clientX;
    if (Math.abs(by) > 4) held.moved = true;
    if (held.moved) {
      const position = clamp(held.start + by / PITCH, 0, length - 1);
      pick(position);
      setDrag(position);
    } else if (release) {
      const box = event.currentTarget.getBoundingClientRect();
      pick(held.bar ?? held.start + (event.clientX - box.left - box.width / 2) / PITCH);
    }
    if (release) {
      press.current = null;
      setDrag(null);
    }
  }
  const first = Math.max(0, index - radius);
  const last = Math.min(length, index + radius + 1);
  const left = (n: number) => `calc(50% + ${(n - (drag ?? index)) * PITCH}px)`;
  return (
    <div className={styles.ruler}>
      <div className={styles.chapter}>
        <button
          type="button"
          aria-label="Previous section"
          disabled={!current}
          onClick={() => jump(current - 1)}
        >
          <ChevronLeft size={20} />
        </button>
        <strong className={styles.tone} data-role={roles.get(section.id)}>
          {section.label}
        </strong>
        <button
          type="button"
          aria-label="Next section"
          disabled={current === sections.length - 1}
          onClick={() => jump(current + 1)}
        >
          <ChevronRight size={20} />
        </button>
      </div>
      <div
        className={styles.overview}
        aria-hidden="true"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          overview(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) overview(event);
        }}
      >
        <div className={styles.track}>
          {sections.map((part) => (
            <span
              key={part.id}
              className={`${styles.block} ${styles.tone}`}
              data-role={roles.get(part.id)}
              data-dim={part !== section || undefined}
              style={{
                left: `${(100 * part.start) / length}%`,
                width: `${(100 * (part.end - part.start)) / length}%`,
              }}
            />
          ))}
          <i style={{ left: `${(100 * index) / length}%` }} />
        </div>
      </div>
      <div
        ref={tape}
        className={styles.rulerTape}
        data-dragging={drag !== null || undefined}
        role="slider"
        tabIndex={0}
        aria-label="Chart beat"
        aria-valuemin={1}
        aria-valuemax={length}
        aria-valuenow={index + 1}
        aria-valuetext={`${section.label}, bar ${beat.bar}, beat ${beat.beat}`}
        onKeyDown={(event) => {
          if (event.altKey || event.metaKey || event.ctrlKey) return;
          switch (event.key) {
            case 'ArrowRight':
            case 'ArrowUp':
              pick(index + 1);
              break;
            case 'ArrowLeft':
            case 'ArrowDown':
              pick(index - 1);
              break;
            case 'Home':
              pick(0);
              break;
            case 'End':
              pick(length - 1);
              break;
            case 'PageUp':
              if (current < sections.length - 1) jump(current + 1);
              break;
            case 'PageDown':
              jump(current - 1);
              break;
            default:
              return;
          }
          event.preventDefault();
        }}
        onPointerDown={(event) => {
          if (event.button !== 0 || press.current) return;
          event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          const bar = (event.target as HTMLElement).closest<HTMLElement>('[data-bar]')?.dataset.bar;
          press.current = {
            id: event.pointerId,
            x: event.clientX,
            start: index,
            moved: false,
            bar: bar === undefined ? undefined : Number(bar),
          };
        }}
        onPointerMove={(event) => move(event)}
        onPointerUp={(event) => move(event, true)}
        onLostPointerCapture={(event) => {
          if (press.current?.id !== event.pointerId) return;
          press.current = null;
          setDrag(null);
        }}
      >
        {Array.from({ length: last - first }, (_, i) => {
          const point = at(first + i);
          const down = point.beat.beat === 1;
          return (
            <span
              key={point.index}
              className={`${styles.pulse} ${styles.tone}`}
              aria-hidden="true"
              data-role={roles.get(point.section.id)}
              data-down={down || undefined}
              data-start={point.index === point.section.start || undefined}
              data-selected={point.index === index || undefined}
              style={{ left: left(point.index), width: PITCH }}
            >
              {down && (
                <b data-bar={point.index}>
                  {at(point.index + 1).beat.beat === 1 ? point.beat.bar : `Bar ${point.beat.bar}`}
                </b>
              )}
              <i />
              <em>{point.beat.beat}</em>
            </span>
          );
        })}
        <span className={styles.pin} aria-hidden="true" />
      </div>
      <div className={styles.count}>
        <button
          type="button"
          aria-label="Previous beat"
          disabled={index === 0}
          onClick={() => pick(index - 1)}
        >
          <ChevronLeft size={18} />
        </button>
        <strong>
          Bar {beat.bar} <span>·</span> Beat {beat.beat}
        </strong>
        <button
          type="button"
          aria-label="Next beat"
          disabled={index === length - 1}
          onClick={() => pick(index + 1)}
        >
          <ChevronRight size={18} />
        </button>
      </div>
      <p className={styles.hint}>
        {section.estimated
          ? 'This section has an estimated bar count.'
          : 'Drag the chart or tap a beat to line it up.'}
      </p>
    </div>
  );
}
