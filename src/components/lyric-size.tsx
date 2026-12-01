'use client';

import { useId, useRef, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react';
import { Type } from 'lucide-react';
import { usePopup } from './use-popup';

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

/** One compact, keyboard-accessible control wherever lyrics or focused charts are read/edited. */
export function LyricSizeControl({
  value,
  onChange,
  relative = false,
  label,
  placement = 'bottom-end',
}: {
  value: number;
  onChange: (value: number, remember?: boolean) => void;
  relative?: boolean;
  label?: string;
  placement?: 'bottom-end' | 'top-end' | 'top';
}) {
  const controlLabel = label ?? (relative ? 'Chart text size' : 'Lyric text size');
  const upward = placement.startsWith('top');
  const {
    container,
    attachTrigger,
    refs: { setFloating },
    floatingStyles,
  } = usePopup(232, placement, { offsetPx: upward ? 10 : 3 });
  return (
    <Popover className="lyric-size-control">
      {({ open }) => (
        <>
          <PopoverButton
            ref={attachTrigger}
            className="icon-button"
            aria-label={controlLabel}
            title={controlLabel}
          >
            <Type size={17} aria-hidden="true" />
          </PopoverButton>
          {container &&
            createPortal(
              <PopoverPanel
                transition
                inert={!open}
                aria-hidden={!open}
                ref={setFloating}
                style={floatingStyles}
                className="lyric-size-popover"
                data-placement={upward ? 'top' : 'bottom'}
                focus
              >
                <LyricSizeSlider value={value} onChange={onChange} relative={relative} />
              </PopoverPanel>,
              container,
            )}
        </>
      )}
    </Popover>
  );
}
