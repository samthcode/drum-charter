'use client';

import { useCallback, useState } from 'react';
import { autoUpdate, flip, offset, shift, size, useFloating } from '@floating-ui/react-dom';

/** Follow a field while its timeline row animates into selection. */
export const trackPopup: typeof autoUpdate = (reference, floating, update, options) =>
  autoUpdate(reference, floating, update, { ...options, animationFrame: true });

/** Keep selectors and action menus in the workspace theme and inside the viewport. */
export function usePopup(minWidth = 0, placement: 'bottom-start' | 'bottom-end' = 'bottom-start') {
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const { refs, floatingStyles } = useFloating({
    placement,
    strategy: 'fixed',
    whileElementsMounted: trackPopup,
    middleware: [
      offset(3),
      flip({ padding: 8 }),
      shift({ padding: 8 }),
      size({
        padding: 8,
        apply({ rects, availableHeight, availableWidth, elements }) {
          Object.assign(elements.floating.style, {
            width: `${Math.max(0, Math.min(Math.max(rects.reference.width, minWidth), availableWidth))}px`,
            maxHeight: `${Math.max(0, availableHeight)}px`,
          });
        },
      }),
    ],
  });
  const setReference = refs.setReference;
  const attachTrigger = useCallback(
    (node: HTMLButtonElement | null) => {
      setReference(node);
      if (node)
        setContainer(
          node.closest('dialog') ??
            node.closest<HTMLElement>('[data-select-scope]') ??
            document.body,
        );
    },
    [setReference],
  );
  return { container, attachTrigger, refs, floatingStyles };
}
