'use client';

import { useId, useRef, type CSSProperties } from 'react';
import { formatTextSizeValue, textSizeValueText } from '@/lib/text-size';

export function LyricSizeSlider({
  value,
  onChange,
  relative = false,
}: {
  value: number;
  onChange: (value: number, remember?: boolean) => void;
  relative?: boolean;
}) {
  const id = useId();
  const startHistory = useRef(true);
  const display = formatTextSizeValue(value, relative);
  return (
    <div
      className="lyric-size-slider"
      style={{ '--range-fill': `${((value - 14) / 16) * 100}%` } as CSSProperties}
    >
      <div>
        <label htmlFor={id}>Text size</label>
        <output htmlFor={id}>{display}</output>
      </div>
      <input
        id={id}
        type="range"
        min={14}
        max={30}
        step={1}
        value={value}
        aria-valuetext={textSizeValueText(value, relative)}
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
