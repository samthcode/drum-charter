'use client';

import {
  useCallback,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import {
  MAX_TEXT_SIZE as MAX_SIZE,
  MIN_TEXT_SIZE as MIN_SIZE,
  clampTextSize,
  formatTextSizeValue,
  scrubSizeFromDelta,
  textSizeValueText,
} from '@/lib/text-size';

/**
 * Compact borderless `Aa` text-size scrub chip for the PillDock inset shelf.
 * Press and slide sideways to scrub across the full 14–30 typographic range,
 * or focus and use arrow keys / Home / End. One drag or held key = one undo step.
 */
export function TextSizeScrub({
  value,
  onChange,
  relative = false,
}: {
  value: number;
  onChange: (value: number, remember?: boolean) => void;
  /** Chart scale (percentage) rather than lyric size (pixels). */
  relative?: boolean;
}) {
  const [scrubbing, setScrubbing] = useState(false);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startValue: number;
    lastValue: number;
    rememberNext: boolean;
  } | null>(null);
  const keyRememberRef = useRef(true);

  const display = formatTextSizeValue(value, relative);
  // The name matches every other text-size slider; the value says which text it sizes.
  const ariaValueText = `${relative ? 'Chart' : 'Lyrics'}, ${textSizeValueText(value, relative)}`;
  const progress = ((clampTextSize(value) - MIN_SIZE) / (MAX_SIZE - MIN_SIZE)) * 100;

  const commit = useCallback(
    (next: number, remember: boolean) => {
      const clamped = clampTextSize(next);
      if (clamped !== value) {
        onChange(clamped, remember);
      }
    },
    [onChange, value],
  );

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary) return;
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus({ preventScroll: true });
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startValue: value,
      lastValue: value,
      rememberNext: true,
    };
    setScrubbing(true);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const next = scrubSizeFromDelta(drag.startValue, event.clientX - drag.startX);
    if (next !== drag.lastValue) {
      drag.lastValue = next;
      onChange(next, drag.rememberNext);
      drag.rememberNext = false;
    }
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
    setScrubbing(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!event.repeat) keyRememberRef.current = true;
    let next: number | null = null;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        next = value + 1;
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        next = value - 1;
        break;
      case 'PageUp':
        next = value + 2;
        break;
      case 'PageDown':
        next = value - 2;
        break;
      case 'Home':
        next = MIN_SIZE;
        break;
      case 'End':
        next = MAX_SIZE;
        break;
      default:
        return;
    }
    event.preventDefault();
    commit(next, keyRememberRef.current);
    keyRememberRef.current = false;
  };

  return (
    <div
      role="slider"
      tabIndex={0}
      className="shelf-size-scrub"
      data-scrubbing={scrubbing ? 'true' : undefined}
      aria-label="Text size"
      aria-valuemin={MIN_SIZE}
      aria-valuemax={MAX_SIZE}
      aria-valuenow={value}
      aria-valuetext={ariaValueText}
      title="Text size — drag sideways to adjust"
      style={{ '--scrub-progress': `${progress}%` } as CSSProperties}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={(event) => {
        if (event.target === event.currentTarget) endDrag(event);
      }}
      onKeyDown={onKeyDown}
    >
      <span className="shelf-size-glyph" aria-hidden="true">
        Aa
      </span>
      <span className="shelf-size-value" aria-hidden="true">
        {display}
      </span>
    </div>
  );
}
