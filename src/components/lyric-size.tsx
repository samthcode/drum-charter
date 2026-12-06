'use client';

import { createPortal } from 'react-dom';
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react';
import { Type } from 'lucide-react';
import { usePopup } from './use-popup';
import { LyricSizeSlider } from './lyric-size-slider';

export { LyricSizeSlider };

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
