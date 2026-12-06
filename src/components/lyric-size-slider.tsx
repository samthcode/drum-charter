'use client';

import { useId, useRef, type CSSProperties } from 'react';
import { Type } from 'lucide-react';

export function LyricSizeSlider({
  value,
  onChange,
  compact = false,
  relative = false,
}: {
  value: number;
  onChange: (value: number, remember?: boolean) => void;
  compact?: boolean;
  relative?: boolean;
}) {
  const id = useId();
  const startHistory = useRef(true);
  const display = relative ? `${Math.round((value / 18) * 100)}%` : `${value}px`;
  return (
    <div
      className={`lyric-size-slider ${compact ? 'lyric-size-inline' : ''}`}
      style={{ '--range-fill': `${((value - 14) / 16) * 100}%` } as CSSProperties}
    >
      <div>
        <label htmlFor={id}>
          {compact ? (
            <>
              <Type size={12} aria-hidden="true" />
              <span className="sr-only">Text size</span>
            </>
          ) : (
            'Text size'
          )}
        </label>
        <output htmlFor={id}>{display}</output>
      </div>
      <input
        id={id}
        type="range"
        min={14}
        max={30}
        step={1}
        value={value}
        aria-valuetext={relative ? `${Math.round((value / 18) * 100)} percent` : `${value} pixels`}
        onPointerDown={() => {
          startHistory.current = true;
        }}
        onKeyDown={(event) => {
          if (!event.repeat) startHistory.current = true;
        }}
        onChange={(event) => {
          onChange(Number(event.target.value), startHistory.current);
          startHistory.current = false;
        }}
      />
    </div>
  );
}
