'use client';

import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import type { SectionChange } from '@/lib/model-core';
import { Plus } from 'lucide-react';
import { scoreName, type DrumSheet } from '@/lib/drums';
import { barBpm, type SectionBar } from '@/lib/section-bars';
import { shownTempo, tempoWords, tempoUnitText, tempoText } from '@/lib/tempo-unit';
import styles from './section-bars.module.css';

const tones = [
  'var(--role-chorus)',
  'var(--role-verse)',
  'var(--role-bridge)',
  'var(--cue-between-ink)',
];
export type Handle = {
  index: number;
  value: number;
  target?: boolean;
  position?: number;
  sensitivity?: number;
  label: string;
  set: (bpm: number) => void;
};

export function BarStrip({
  bars,
  total,
  shortest,
  heard,
  sheets,
  changes,
  selected,
  onSelect,
  handles,
  tool,
}: {
  bars: SectionBar[];
  total: number;
  shortest: number;
  heard: (DrumSheet | null)[];
  sheets: DrumSheet[];
  changes: SectionChange[];
  selected: number;
  onSelect: (index: number, score?: boolean) => void;
  handles?: Handle[];
  tool: string | null;
}) {
  const tape = useRef<HTMLDivElement>(null);
  const windowRef = useRef<HTMLSpanElement>(null);
  const pan = useRef<{ x: number; left: number } | null>(null);
  const [view, setView] = useState({ left: 0, width: 300 });
  // Give the shortest bar a whole touch target, preserving one scale across every bar.
  const scale = Math.max(view.width / total, 45 / shortest, (58 * bars.length) / total);
  const width = total * scale;
  const percent = (n: number) => (n / total) * 100 + '%';
  const pos = (i: number) => bars[i]?.left ?? total;
  const colour = (i: number) =>
    ({
      '--tone': heard[i] ? tones[sheets.indexOf(heard[i]!) % tones.length] : 'var(--micro-label)',
    }) as CSSProperties;
  const [drag, setDrag] = useState<{
    x: number;
    y: number;
    start: number;
    range: number;
    low: number;
    index: number;
  } | null>(null);
  const released = useRef(false);
  const bpms = bars.flatMap((b) => [b.bpm, b.endBpm]).filter(Boolean);
  const low = drag?.low ?? Math.min(...bpms) - 10;
  const range = drag?.range ?? Math.max(...bpms) + 10 - low;
  const y = (n: number) => Math.max(33, Math.min(104, 104 - ((n - low) * 71) / range));

  function track() {
    const el = tape.current!;
    const left = el.scrollLeft;
    const size = el.clientWidth;
    const win = windowRef.current!;
    win.style.left = (100 * left) / el.scrollWidth + '%';
    win.style.width = (100 * size) / el.scrollWidth + '%';
    el.toggleAttribute('data-left', left > 1);
    el.toggleAttribute('data-right', left + size < el.scrollWidth - 1);
    setView((prev) => (prev.left === left && prev.width === size ? prev : { left, width: size }));
  }
  useLayoutEffect(() => {
    const el = tape.current!;
    const observer = new ResizeObserver(track);
    observer.observe(el);
    observer.observe(el.firstElementChild!);
    return () => observer.disconnect();
  }, []);
  const left = pos(selected) * scale;
  const right = pos(selected + 1) * scale;
  const from = handles?.length === 2 ? pos(handles[0].index) * scale : undefined;
  const target = handles?.find((h) => h.target)?.index;
  const to = target === undefined ? undefined : pos(target) * scale;
  const previous = useRef<{ target?: number; selected: number }>({ selected });
  const dragLeft =
    drag && handles?.[drag.index] ? pos(handles[drag.index].index) * scale : undefined;
  useLayoutEffect(() => {
    const el = tape.current!;
    // Opening an inspector tool should always reveal the bar it will edit.
    const margin = tool === 'tempo' ? 24 : tool ? 14 : 0;
    const revealTarget =
      target !== previous.current.target || previous.current.selected === selected;
    previous.current = { target, selected };
    // A tempo edit changes every x position. Keep the grabbed point under the pointer.
    if (drag && dragLeft !== undefined) {
      el.scrollLeft = dragLeft - drag.x;
      released.current = true;
      return;
    }
    if (released.current) {
      released.current = false;
      return;
    }
    if (from !== undefined && to !== undefined && to - from + 44 <= el.clientWidth) {
      if (from - 22 < el.scrollLeft || to + 22 > el.scrollLeft + el.clientWidth)
        el.scrollLeft = (from + to - el.clientWidth) / 2;
    } else if (to !== undefined && revealTarget) {
      // A long ramp may have only one visible handle. Show the one just added
      // or moved, rather than inviting a drag on the starting tempo.
      if (to < el.scrollLeft + 24 || to > el.scrollLeft + el.clientWidth - 24)
        el.scrollLeft = to - el.clientWidth + 36;
    } else if (left < el.scrollLeft + margin || right > el.scrollLeft + el.clientWidth - margin)
      el.scrollLeft = left - Math.max(margin, (el.clientWidth - (right - left)) / 2);
    track();
  }, [left, right, from, to, target, selected, drag, dragLeft, tool]);
  function scrub(event: PointerEvent<HTMLDivElement>) {
    const box = windowRef.current!.parentElement!.getBoundingClientRect();
    const el = tape.current!;
    el.scrollLeft = ((event.clientX - box.left) / box.width) * width - el.clientWidth / 2;
    track();
  }
  // Keep both the readout and the add button visible in bars wider than the viewport.
  function labelOffset(b: SectionBar) {
    const overflow = Math.max(0, (b.width * scale - view.width) / 2);
    const offset = view.left + view.width / 2 - (b.left + b.width / 2) * scale;
    return Math.min(overflow, Math.max(-overflow, offset)) + 'px';
  }
  const labels = [];
  for (let cursor = 0; cursor < bars.length;) {
    const i = cursor;
    const sheet = heard[i];
    let end = i + 1;
    while (sheet && end < bars.length && heard[end] === sheet) end++;
    if (pos(end) * scale >= view.left - 100 && pos(i) * scale <= view.left + view.width + 100) {
      const name = sheet ? scoreName(sheet) : 'Add score';
      labels.push(
        <div
          className={styles.span}
          key={i}
          style={{ ...colour(i), left: percent(pos(i)), width: percent(pos(end) - pos(i)) }}
          data-empty={!sheet || undefined}
        >
          <button
            type="button"
            title={name}
            aria-label={name + ' at bar ' + (i + 1)}
            onClick={() => onSelect(i, true)}
          >
            {sheet ? (
              name
            ) : (
              <Plus size={16} style={{ transform: `translateX(${labelOffset(bars[i])})` }} />
            )}
          </button>
        </div>,
      );
    }
    cursor = end;
  }
  // Inset the curve endpoints to the centres of their 44px touch targets.
  const curveX = (i: number) => Math.max(22, Math.min(width - 22, pos(i) * scale));
  const start = bars[0].bpm,
    end = bars.at(-1)!.endBpm;
  return (
    <>
      <div
        className={styles.overview}
        aria-hidden="true"
        data-sheet-gesture=""
        onPointerDown={(e) => {
          if (e.button === 0) {
            e.currentTarget.setPointerCapture(e.pointerId);
            scrub(e);
          }
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) scrub(e);
        }}
      >
        <span>1</span>
        <div className={styles.map}>
          {bars.map((b, i) => (
            <i key={i} style={{ ...colour(i), width: percent(b.width) }} />
          ))}
          <span ref={windowRef} />
        </div>
        <span>{bars.length}</span>
      </div>
      <div
        data-bar-strip=""
        className={styles.tape}
        role="group"
        aria-label="Section bars"
        ref={tape}
        onScroll={track}
        data-sheet-gesture=""
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse' && e.button === 0)
            pan.current = { x: e.clientX, left: e.currentTarget.scrollLeft };
        }}
        onPointerMove={(e) => {
          if (!pan.current || !e.buttons) return;
          const dx = pan.current.x - e.clientX;
          if (Math.abs(dx) > 4) e.currentTarget.setPointerCapture(e.pointerId);
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            e.currentTarget.scrollLeft = pan.current.left + dx;
        }}
        onPointerUp={() => (pan.current = null)}
        onPointerCancel={() => (pan.current = null)}
        onKeyDown={(e) => {
          if ((e.target as Element).closest('[role=slider]')) return;
          const next = (
            {
              ArrowRight: selected + 1,
              ArrowLeft: selected - 1,
              Home: 0,
              End: bars.length - 1,
            } as Record<string, number>
          )[e.key];
          if (next === undefined) return;
          e.preventDefault();
          onSelect(Math.max(0, Math.min(next, bars.length - 1)));
          const el = e.currentTarget;
          requestAnimationFrame(() =>
            el
              .querySelector<HTMLButtonElement>('[aria-pressed="true"]')
              ?.focus({ preventScroll: true }),
          );
        }}
      >
        <div className={styles.track} style={{ width }} data-tempo={!!handles || undefined}>
          {labels}
          {bars.map((b, i) => {
            if (
              i !== selected &&
              (pos(i + 1) * scale < view.left - 150 ||
                pos(i) * scale > view.left + view.width + 150)
            )
              return null;
            const shown = shownTempo(b);
            const speed = barBpm(shown.bpm);
            const unit = tempoUnitText(b.meter, shown.unit);
            const note = changes.find((c) => c.bar === i + 1)?.note;
            return (
              <button
                key={i}
                type="button"
                className={styles.bar}
                style={
                  {
                    ...colour(i),
                    left: percent(b.left),
                    width: percent(b.width),
                    '--label-x': labelOffset(b),
                  } as CSSProperties
                }
                aria-label={[
                  'Bar ' + (i + 1),
                  b.meter,
                  b.bpm ? tempoWords({ ...b, bpm: barBpm(b.bpm) }) : 'Tempo unset',
                  heard[i] ? scoreName(heard[i]!) : 'No score',
                  note,
                ]
                  .filter(Boolean)
                  .join(', ')}
                aria-pressed={selected === i}
                tabIndex={selected === i ? 0 : -1}
                data-filled={!!heard[i] || undefined}
                onClick={() => onSelect(i)}
              >
                <span className={styles.ticks}>
                  {Array.from({ length: b.beats }, (_, k) => (
                    <i key={k} />
                  ))}
                </span>
                <strong>{i + 1}</strong>
                {!handles && (
                  <>
                    <span data-change={b.meter !== bars[i - 1]?.meter || undefined}>{b.meter}</span>
                    <span className={styles.speed}>
                      {speed
                        ? unit === 'BPM'
                          ? speed
                          : tempoText({ ...b, bpm: barBpm(b.bpm) })
                        : '—'}
                    </span>
                    <small title={note}>{note}</small>
                  </>
                )}
              </button>
            );
          })}
          {handles && bpms.length > 0 && (
            <>
              <svg
                role="img"
                aria-label={`Tempo contour from ${barBpm(start)} to ${barBpm(end)} BPM`}
                className={styles.curve}
                viewBox={`0 0 ${width} 120`}
                preserveAspectRatio="none"
              >
                <title>
                  {barBpm(start)} to {barBpm(end)} BPM
                </title>
                <path
                  d={bars
                    .map((b, i) =>
                      !b.bpm
                        ? ''
                        : `${bars[i - 1]?.bpm ? 'L' : 'M'}${curveX(i)} ${y(b.bpm)} L${curveX(i + 1)} ${y(b.endBpm)}`,
                    )
                    .join(' ')}
                />
              </svg>
              {handles.map((handle, i) => (
                <button
                  type="button"
                  key={i}
                  className={styles.handle}
                  role="slider"
                  aria-label={handle.label}
                  aria-valuemin={0.01}
                  aria-valuemax={999}
                  aria-valuenow={handle.value}
                  aria-orientation="vertical"
                  style={{
                    left: curveX(handle.index),
                    top: 44 + y(handle.position ?? handle.value),
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    if (e.button !== 0) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDrag({
                      x: pos(handle.index) * scale - tape.current!.scrollLeft,
                      y: e.clientY,
                      start: handle.value,
                      range,
                      low,
                      index: i,
                    });
                  }}
                  onPointerMove={(e) => {
                    if (drag?.index === i && e.currentTarget.hasPointerCapture(e.pointerId)) {
                      const next = Math.round(
                        drag.start +
                          ((drag.y - e.clientY) * drag.range * (handle.sensitivity ?? 1)) / 71,
                      );
                      if (next !== handle.value) handle.set(Math.max(0.01, Math.min(999, next)));
                    }
                  }}
                  onPointerUp={() => setDrag(null)}
                  onPointerCancel={() => setDrag(null)}
                  onLostPointerCapture={() => setDrag(null)}
                  onKeyDown={(e) => {
                    if (e.key === 'Home' || e.key === 'End') {
                      e.preventDefault();
                      handle.set(e.key === 'Home' ? 0.01 : 999);
                      return;
                    }
                    const delta = (
                      { ArrowUp: 1, ArrowDown: -1, ArrowRight: 1, ArrowLeft: -1 } as Record<
                        string,
                        number
                      >
                    )[e.key];
                    if (!delta) return;
                    e.preventDefault();
                    e.stopPropagation();
                    handle.set(Math.max(0.01, Math.min(999, handle.value + delta)));
                  }}
                />
              ))}
            </>
          )}
        </div>
      </div>
    </>
  );
}
