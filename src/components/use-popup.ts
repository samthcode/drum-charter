'use client';

import { useCallback, useEffect, useState } from 'react';
import { autoUpdate, flip, offset, shift, size, useFloating } from '@floating-ui/react-dom';
import { SHEET_DRAG } from '@/lib/modal-open';

/** Follow a field while its timeline row animates into selection. */
export const trackPopup: typeof autoUpdate = (reference, floating, update, options) =>
  autoUpdate(reference, floating, update, { ...options, animationFrame: true });

/** Room enough to scroll a list in, even where that means leaving a short sheet. */
const MIN_HEIGHT = 280;

/** Keep selectors and action menus in the workspace theme, inside the viewport and, across, inside
 * the sheet they open from. */
export function usePopup(
  minWidth = 0,
  placement: 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end' | 'top' = 'bottom-start',
  options?: { trackAnimation?: boolean; offsetPx?: number },
) {
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const trackAnimation = options?.trackAnimation ?? false;
  const offsetPx = options?.offsetPx ?? 3;
  const boundary = container instanceof HTMLDialogElement ? container : undefined;
  const { refs, floatingStyles } = useFloating({
    placement,
    strategy: 'fixed',
    // Place with top/left, not a transform, so the open and close scale shrinks towards the
    // popup's own corner rather than a point far above it, which made it lurch upwards.
    transform: false,
    whileElementsMounted: trackAnimation ? trackPopup : autoUpdate,
    middleware: [
      offset(offsetPx),
      flip({ padding: 8 }),
      shift({ padding: 8, boundary }),
      size({
        padding: 8,
        boundary,
        apply({ rects, placement, availableHeight, availableWidth, elements }) {
          const { top, bottom } = elements.reference.getBoundingClientRect();
          const viewport = window.visualViewport;
          // Always clamp against the live visual viewport (including under pinch-zoom) so a
          // popup's MIN_HEIGHT preference never extends past the visible screen edges.
          const vpTop = viewport ? Math.max(0, viewport.offsetTop) : 0;
          const vpBottom = viewport
            ? Math.min(window.innerHeight, viewport.offsetTop + viewport.height)
            : window.innerHeight;
          const onScreen = Math.max(
            0,
            (placement.startsWith('top') ? top - vpTop : vpBottom - bottom) - offsetPx - 8,
          );
          const height = Math.min(
            onScreen,
            Math.max(availableHeight, Math.min(MIN_HEIGHT, onScreen)),
          );
          Object.assign(elements.floating.style, {
            width: `${Math.max(0, Math.min(Math.max(rects.reference.width, minWidth), availableWidth))}px`,
            maxHeight: `${Math.max(0, height)}px`,
          });
        },
      }),
    ],
  });
  const setReference = refs.setReference;
  const attachTrigger = useCallback(
    (node: HTMLElement | null) => {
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
  // A sheet swiped away would leave its menu behind, so the menu closes as the swipe begins.
  const { floating } = refs;
  useEffect(() => {
    const close = () =>
      floating.current?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    container?.addEventListener(SHEET_DRAG, close);
    return () => container?.removeEventListener(SHEET_DRAG, close);
  }, [container, floating]);
  return { container, attachTrigger, refs, floatingStyles };
}
