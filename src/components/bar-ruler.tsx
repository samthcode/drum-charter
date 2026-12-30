'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';
import type { Range } from '@/lib/drum-clipboard';
import type { BarUnit } from '@/lib/score-rests';
import { HOLD_MS, HOLD_SLOP, claimTouches } from './use-claim-touch';
import styles from './bar-ruler.module.css';

/** How many bars a number stands for, by the room each bar has. */
const every = (room: number) => [1, 2, 4, 8, 16, 32, 64].find((n) => n * room >= 22) ?? 128;
const name = ({ start, end, rest }: BarUnit) =>
  rest ? `Bars ${start + 1}–${end + 1}, ${rest.bars}-bar rest` : `Bar ${start + 1}`;

/** Every bar of the score in one row, with a line under those on show. A tap selects a bar, and a
 * drag slides through the score. From a bar that is selected or held, a drag selects a run. */
export function BarRuler({
  windowRef,
  units,
  bar,
  selected,
  playing,
  onSelect,
  onGo,
  onExtend,
  onScrub,
  children,
}: {
  /** Takes the part on show as `--from` and `--to`, from 0 to 1, without rendering. */
  windowRef: Ref<HTMLDivElement>;
  units: readonly BarUnit[];
  /** The bar being written in. */
  bar: number;
  selected?: Range;
  playing?: number;
  /** Select a bar, or put it down again. */
  onSelect: (bar: number) => void;
  onGo: (bar: number) => void;
  onExtend: (from: number, to: number) => void;
  onScrub: (unit: number) => void;
  children: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => claimTouches(row.current), []);
  const [room, setRoom] = useState(40);
  useLayoutEffect(() => {
    const el = row.current!;
    const measure = () => {
      if (!el.closest('[data-closing="true"]') && el.clientWidth) setRoom(el.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const step = every(room / units.length);
  const [scrub, setScrub] = useState<number>();
  const press = useRef<{
    id: number;
    x: number;
    from: number;
    to: number;
    moved: boolean;
    extends: boolean;
    timer: number;
  }>(null);
  const hold: RefObject<(unit: number) => void> = useRef(() => undefined);
  useEffect(() => {
    hold.current = (unit) => {
      const held = press.current;
      if (!held || held.moved || !units[unit]) return;
      held.extends = held.moved = true;
      onExtend(units[unit].start, units[unit].end);
    };
  });
  useEffect(() => () => clearTimeout(press.current?.timer), []);
  const inside = ({ start, end }: BarUnit, range?: Range) =>
    !!range && end >= range[0] && start <= range[1];
  const under = (x: number) => {
    const box = row.current!.getBoundingClientRect();
    const share = (x - box.left) / box.width;
    return Math.max(0, Math.min(units.length - 1, Math.floor(share * units.length)));
  };
  function release() {
    clearTimeout(press.current?.timer);
    press.current = null;
    setScrub(undefined);
  }
  const current = Math.max(
    0,
    units.findIndex((u) => bar >= u.start && bar <= u.end),
  );
  return (
    <div className={styles.ruler}>
      <div
        ref={row}
        className={styles.bars}
        role="group"
        aria-label="Bars"
        data-dense={step > 1 || undefined}
        data-sheet-gesture="bars"
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0 || press.current) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          const from = under(event.clientX);
          press.current = {
            id: event.pointerId,
            x: event.clientX,
            from,
            to: from,
            moved: false,
            extends: inside(units[from], selected),
            timer: window.setTimeout(() => hold.current(from), HOLD_MS * 2),
          };
        }}
        onPointerMove={(event) => {
          const held = press.current;
          if (held?.id !== event.pointerId) return;
          // Undo can take away the bar it began on.
          if (!units[held.from]) return release();
          if (!held.moved && Math.abs(event.clientX - held.x) < HOLD_SLOP) return;
          clearTimeout(held.timer);
          const to = under(event.clientX);
          if (held.moved && to === held.to) return;
          held.moved = true;
          held.to = to;
          if (!held.extends) {
            setScrub(to);
            onScrub(to);
          } else {
            const [a, b] = [units[held.from], units[to]];
            onExtend(to < held.from ? a.end : a.start, to < held.from ? b.start : b.end);
          }
        }}
        onPointerUp={(event) => {
          const held = press.current;
          if (held?.id !== event.pointerId) return;
          release();
          if (held.moved || !units[held.from]) return;
          if (event.shiftKey) onExtend(bar, units[held.from].start);
          else onSelect(units[held.from].start);
        }}
        onPointerCancel={(event) => press.current?.id === event.pointerId && release()}
        onContextMenu={(event) => press.current && event.preventDefault()}
      >
        {units.map((unit, i) => (
          <button
            key={unit.start}
            type="button"
            aria-label={name(unit)}
            aria-pressed={selected ? inside(unit, selected) : i === current}
            tabIndex={i === current ? 0 : -1}
            data-selected={inside(unit, selected) || undefined}
            data-rest={unit.rest && ''}
            data-playing={
              playing !== undefined && playing >= unit.start && playing <= unit.end ? '' : undefined
            }
            data-numbered={i % step === 0 || undefined}
            onClick={(event) => !event.detail && onSelect(unit.start)}
            onKeyDown={(event) => {
              const lead = selected && (selected[0] === bar ? selected[1] : selected[0]);
              const at =
                event.shiftKey && lead !== undefined
                  ? units.findIndex((u) => lead >= u.start && lead <= u.end)
                  : i;
              const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: units.length - 1 }[
                event.key
              ];
              if (to === undefined) return;
              event.preventDefault();
              if (!units[to]) return;
              if (event.shiftKey) onExtend(bar, units[to].start);
              else {
                (event.currentTarget.parentElement!.children[to] as HTMLElement).focus({
                  preventScroll: true,
                });
                onGo(units[to].start);
              }
            }}
          >
            {i % step === 0 && <span>{unit.start + 1}</span>}
          </button>
        ))}
        <span ref={windowRef} className={styles.window} aria-hidden="true" />
        {scrub !== undefined && units[scrub] && (
          <b
            className={styles.loupe}
            style={{
              left: `clamp(24px, ${((scrub + 0.5) / units.length) * 100}%, 100% - 24px)`,
            }}
          >
            {name(units[scrub])}
          </b>
        )}
      </div>
      {children}
    </div>
  );
}
