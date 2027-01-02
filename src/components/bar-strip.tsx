'use client';

import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type PointerEvent,
} from 'react';
import type { SectionChange } from '@/lib/model-core';
import { MIN_BAR_WIDTH, scoreLanes, ScoreClip } from './bar-scores';
import { scoreName, type DrumSheet, type PlaysFrom } from '@/lib/drums';
import { barChange, barTempoReading, type SectionBar } from '@/lib/section-bars';
import { tempoWords, tempoUnitText, tempoText } from '@/lib/tempo-unit';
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
  position: number;
  sensitivity: number;
  max: number;
  label: string;
  set: (bpm: number) => void;
};

export function BarStrip({
  bars,
  total,
  shortest,
  heard,
  meters,
  sheets,
  changes,
  selected,
  selectedScore,
  onPoint,
  onPlace,
  onToggle,
  onSelect,
  handles,
  revealTarget,
  tool,
}: {
  bars: SectionBar[];
  total: number;
  shortest: number;
  heard: (DrumSheet | null)[];
  sheets: DrumSheet[];
  meters: string[];
  changes: SectionChange[];
  selected: number;
  selectedScore?: string;
  onPoint: (bar: number) => void;
  onToggle: (sheet: DrumSheet, action: 'mute' | 'disable') => void;
  onPlace: (id: string, place: PlaysFrom, index: number) => void;
  onSelect: (index: number, id?: string) => void;
  handles?: Handle[];
  revealTarget: number;
  tool: string | null;
}) {
  const tape = useRef<HTMLDivElement>(null);
  const windowRef = useRef<HTMLSpanElement>(null);
  const pan = useRef<{ x: number; left: number } | null>(null);
  const [view, setView] = useState({ left: 0, width: 300 });
  const scale = Math.max(view.width / total, MIN_BAR_WIDTH / shortest, (70 * bars.length) / total);
  const width = total * scale;
  const clips = useMemo(() => scoreLanes(sheets, bars.length), [sheets, bars.length]);
  const lanes = clips.reduce((n, c) => Math.max(n, c.lane + 1), 0);
  const x = (i: number) => pos(i) * scale;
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
    index: number;
  } | null>(null);
  const released = useRef(false);
  const bpms = bars.flatMap((b) => [b.bpm, b.endBpm]).filter(Boolean);
  // Keep the same scale through a drag and release. Leave room above and below
  // the curve, expanding only the edge approached by the moving handle.
  const min = Math.min(...bpms);
  const max = Math.max(...bpms);
  const [axis, setAxis] = useState<{ min: number; max: number } | null>(null);
  if (!handles && axis) setAxis(null);
  const bounds = axis ?? { min, max };
  const pad = Math.max(24, bounds.max - bounds.min);
  // Ease out towards the edge instead of stopping the dot at a hard limit.
  function extend(distance: number) {
    const beyond = Math.max(0, distance - pad / 2);
    return (beyond * beyond) / (beyond + pad / 2);
  }
  const low = bounds.min - pad - extend(bounds.min - min);
  const high = bounds.max + pad + extend(max - bounds.max);
  const range = high - low;
  const y = (n: number) => 104 - ((n - low) * 71) / range;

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
  // Inset the curve endpoints to the centres of their 44px touch targets.
  const curveX = (i: number) => Math.max(22, Math.min(width - 22, pos(i) * scale));
  // Ease the fade away as a selected edge crosses the viewport. Keep the full
  // dot visible even when the other end of a ramp is several bars away.
  function fadeLimit(edge: number, boundary: number) {
    let limit = Math.min(Math.abs(boundary - edge), edge, width - edge);
    for (const handle of handles ?? [])
      limit = Math.min(limit, Math.abs(curveX(handle.index) - edge) - 22);
    return Math.max(0, limit) + 'px';
  }
  const target = handles?.find((h) => h.target)?.index;
  const to = target === undefined ? undefined : curveX(target);
  // Guard the dot outside the selected bar as well as the bar itself.
  const visibleLeft = handles?.some((h) => h.index === selected) ? curveX(selected) - 22 : left;
  const visibleRight = target === selected + 1 ? curveX(target) + 22 : right;
  const previous = useRef({
    revealTarget,
    selected: -1,
    tool,
    to,
    viewport: view.width,
    left,
    right,
  });
  const dragLeft =
    drag && handles?.[drag.index] ? pos(handles[drag.index].index) * scale : undefined;
  useLayoutEffect(() => {
    const el = tape.current!;
    const prior = previous.current;
    const reveal = prior.revealTarget !== revealTarget;
    const navigate =
      prior.viewport !== view.width ||
      prior.selected !== selected ||
      prior.tool !== tool ||
      (prior.to !== undefined && to === undefined);
    previous.current = { revealTarget, selected, tool, to, viewport: el.clientWidth, left, right };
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
    // A shorter bar can rescale the entire strip. Keep a visible selection
    // anchored through that edit without pulling a distant ramp target back.
    const rescaled =
      !navigate &&
      (left !== prior.left || right !== prior.right) &&
      prior.left < view.left + view.width &&
      prior.right > view.left &&
      (tool === 'meter' || right < el.scrollLeft || left > el.scrollLeft + el.clientWidth);
    if (reveal && to !== undefined) {
      if (to < el.scrollLeft + 22) el.scrollLeft = to - 36;
      else if (to > el.scrollLeft + el.clientWidth - 22) el.scrollLeft = to - el.clientWidth + 36;
    } else if (navigate || rescaled) {
      if (rescaled) el.scrollLeft = view.left + left - prior.left;
      if (visibleLeft < el.scrollLeft - 0.5 || right - left > el.clientWidth)
        el.scrollLeft = left - 22;
      else if (visibleRight > el.scrollLeft + el.clientWidth + 0.5)
        el.scrollLeft = Math.min(left, right - el.clientWidth + 22);
    }
    track();
  }, [
    left,
    right,
    visibleLeft,
    visibleRight,
    view.left,
    view.width,
    to,
    revealTarget,
    selected,
    drag,
    dragLeft,
    tool,
  ]);
  function scrub(event: PointerEvent<HTMLDivElement>) {
    const box = windowRef.current!.parentElement!.getBoundingClientRect();
    const el = tape.current!;
    el.scrollLeft = ((event.clientX - box.left) / box.width) * width - el.clientWidth / 2;
    track();
  }
  // Keep the bar number and properties visible in bars wider than the viewport.
  function labelOffset(b: SectionBar) {
    const overflow = Math.max(0, (b.width * scale - view.width) / 2);
    const offset = view.left + view.width / 2 - (b.left + b.width / 2) * scale;
    return Math.min(overflow, Math.max(-overflow, offset));
  }
  const properties: ReactNode[] = [];
  const hasNotes = changes.some((c) => c.note && c.bar <= bars.length);
  const last = bars.at(-1)!;
  const start = barTempoReading(bars[0]);
  const end = barTempoReading({ ...last, bpm: last.endBpm });
  const contour =
    tempoUnitText(start.meter, start.unit) === 'BPM' && tempoUnitText(end.meter, end.unit) === 'BPM'
      ? start.bpm + ' to ' + end.bpm + ' BPM'
      : tempoWords(start) + ' to ' + tempoWords(end);
  return (
    <>
      <div
        className={styles.overview}
        data-bar-overview=""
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
        style={
          {
            '--selected-left': fadeLimit(view.left, left),
            '--lanes': lanes,
            '--selected-right': fadeLimit(view.left + view.width, right),
          } as CSSProperties
        }
        role="group"
        aria-label="Section bars"
        ref={tape}
        onScroll={track}
        data-sheet-gesture=""
        onPointerDownCapture={() => (pan.current = null)}
        onPointerDown={(e) => {
          if (
            e.pointerType === 'mouse' &&
            e.button === 0 &&
            !(e.target as Element).closest('[data-score-clip]')
          )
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
          if ((e.target as Element).closest('[role=slider], [data-score-clip]')) return;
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
          {bars.map((b, i) => {
            if (
              bars.length > 32 &&
              i !== selected &&
              (pos(i + 1) * scale < view.left - 150 ||
                pos(i) * scale > view.left + view.width + 150)
            )
              return null;
            const shown = barTempoReading(b);
            const speed = shown.bpm;
            const unit = tempoUnitText(b.meter, shown.unit);
            const note = barChange(changes, i + 1, 'note')?.note;
            const cell = {
              left: percent(b.left),
              width: percent(b.width),
              '--label-x': labelOffset(b) + 'px',
            } as CSSProperties;
            properties.push(
              <div key={i} className={styles.values} style={cell} aria-hidden="true">
                <span data-change={b.meter !== bars[i - 1]?.meter || undefined}>{b.meter}</span>
                <span className={styles.speed}>
                  {speed ? (unit === 'BPM' ? speed : tempoText(shown)) : '—'}
                </span>
                {note && <small title={note}>{note}</small>}
              </div>,
            );
            return (
              <button
                key={i}
                type="button"
                className={styles.bar}
                style={{ ...cell, ...colour(i) }}
                aria-label={[
                  'Bar ' + (i + 1),
                  b.meter,
                  b.bpm ? tempoWords(shown) : 'Tempo unset',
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
              </button>
            );
          })}
          <div className={styles.plot}>
            {handles && bpms.length > 0 && (
              <>
                <svg
                  role="img"
                  aria-label={'Tempo contour from ' + contour}
                  className={styles.curve}
                  viewBox={`0 0 ${width} 128`}
                  preserveAspectRatio="none"
                >
                  <title>{contour}</title>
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
                <button
                  type="button"
                  className={styles.addPoint}
                  aria-label="Add tempo point at a bar boundary"
                  onClick={(event) => {
                    if (!event.detail) return onPoint(selected + 1);
                    const box = event.currentTarget.getBoundingClientRect();
                    const at = event.clientX - box.left;
                    let i = 0;
                    while (i < bars.length - 1 && at > curveX(i + 1)) i++;
                    const fraction = Math.max(
                      0,
                      Math.min(1, (at - curveX(i)) / (curveX(i + 1) - curveX(i))),
                    );
                    const bar = bars[i];
                    const line = y(bar.bpm) + fraction * (y(bar.endBpm) - y(bar.bpm));
                    if (!bar.bpm || Math.abs(event.clientY - box.top - line) > 18) {
                      onSelect(i);
                      return;
                    }
                    onPoint(Math.min(bars.length, i + 1 + Math.round(fraction)));
                  }}
                />
                {handles.map((handle, i) => (
                  <button
                    type="button"
                    key={i}
                    className={styles.handle}
                    role="slider"
                    aria-label={handle.label}
                    aria-valuemin={0.01}
                    aria-valuemax={handle.max}
                    aria-valuenow={handle.value}
                    aria-orientation="vertical"
                    style={{
                      left: curveX(handle.index),
                      top: y(handle.position),
                    }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      if (e.button !== 0) return;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      setAxis(bounds);
                      setDrag({
                        x: pos(handle.index) * scale - tape.current!.scrollLeft,
                        y: e.clientY,
                        start: handle.value,
                        range,
                        index: i,
                      });
                    }}
                    onPointerMove={(e) => {
                      if (drag?.index === i && e.currentTarget.hasPointerCapture(e.pointerId)) {
                        const next = Math.round(
                          drag.start +
                            ((drag.y - e.clientY) * drag.range * handle.sensitivity) / 71,
                        );
                        if (next !== handle.value)
                          handle.set(Math.max(0.01, Math.min(handle.max, next)));
                      }
                    }}
                    onPointerUp={() => setDrag(null)}
                    onPointerCancel={() => setDrag(null)}
                    onLostPointerCapture={() => setDrag(null)}
                    onKeyDown={(e) => {
                      if (e.key === 'Home' || e.key === 'End') {
                        e.preventDefault();
                        handle.set(e.key === 'Home' ? 0.01 : handle.max);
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
                      handle.set(Math.max(0.01, Math.min(handle.max, handle.value + delta)));
                    }}
                  >
                    <span aria-hidden="true">{handle.value}</span>
                  </button>
                ))}
              </>
            )}
          </div>
          <div className={styles.properties} data-notes={hasNotes || tool === 'note' || undefined}>
            {properties}
          </div>
          <div className={styles.lanes}>
            {clips.map((clip) => (
              <ScoreClip
                key={clip.sheet.id}
                clip={clip}
                selected={clip.sheet.id === selectedScore}
                x={x}
                view={view}
                heard={heard}
                meters={meters}
                tone={tones[clip.colour % tones.length]}
                onPlace={onPlace}
                onToggle={onToggle}
                onSelect={onSelect}
              />
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
