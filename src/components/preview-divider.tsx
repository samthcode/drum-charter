'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import styles from './editor-desk.module.css';

const preferenceKey = 'drumcharter-preview-width';

function readPreviewWidth() {
  try {
    const value = Number(localStorage.getItem(preferenceKey));
    if (Number.isFinite(value) && value > 0 && value < 100) return value;
  } catch {}
  return 50;
}

export function PreviewDivider() {
  const divider = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; percent: number; width: number } | null>(null);
  const [preferredPercent, setPreferredPercent] = useState(readPreviewWidth);
  const [width, setWidth] = useState(1440);
  const [dragging, setDragging] = useState(false);
  const helpId = useId();
  const min = (360 / width) * 100;
  const max = ((width - 560) / width) * 100;
  const previewPercent = Math.min(max, Math.max(min, preferredPercent));
  const resize = (percent: number) => setPreferredPercent(Math.min(max, Math.max(min, percent)));

  useEffect(() => {
    if (dragging) return;
    try {
      localStorage.setItem(preferenceKey, String(preferredPercent));
    } catch {}
  }, [preferredPercent, dragging]);

  useEffect(() => {
    const container = divider.current!.parentElement!;
    const observer = new ResizeObserver(() => {
      const nextWidth = container.clientWidth;
      if (nextWidth < 1200) return;
      setWidth(nextWidth);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const container = divider.current!.parentElement!;
    container.style.setProperty('--editor-width', `${100 - previewPercent}%`);
    return () => {
      container.style.removeProperty('--editor-width');
    };
  }, [previewPercent]);

  return (
    <div
      ref={divider}
      className={`${styles.previewDivider} no-print`}
      role="separator"
      tabIndex={0}
      aria-label="Resize live preview"
      aria-orientation="vertical"
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(max)}
      aria-valuenow={Math.round(previewPercent)}
      aria-valuetext={`${Math.round(previewPercent)}% preview width`}
      aria-describedby={helpId}
      data-dragging={dragging || undefined}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, percent: previewPercent, width };
        setDragging(true);
      }}
      onPointerMove={(event) => {
        if (!drag.current) return;
        resize(
          drag.current.percent + ((drag.current.x - event.clientX) / drag.current.width) * 100,
        );
      }}
      onPointerUp={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onLostPointerCapture={() => {
        drag.current = null;
        setDragging(false);
      }}
      onDoubleClick={() => resize(50)}
      onKeyDown={(event) => {
        const next = {
          ArrowLeft: previewPercent + 2,
          ArrowRight: previewPercent - 2,
          Home: min,
          End: max,
          Enter: 50,
        }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        resize(next);
      }}
    >
      <span id={helpId} className="sr-only">
        Drag or use Left and Right arrows to resize. Double-click or press Enter to reset.
      </span>
    </div>
  );
}
