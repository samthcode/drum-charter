'use client';

import { useEffect, useRef, type RefObject } from 'react';

/** How long a touch rests on something that scrolls before a drag selects, and how far it may
 * stray. */
export const HOLD_MS = 220;
export const HOLD_SLOP = 8;

/**
 * Keeps the drags on an element for the element. `touch-action: none` stops them scrolling, but a
 * finger lifted while it still moves then counts as a flick, and Chromium drops the next tap,
 * wherever that is. Can be an element's `ref`. React's touch listeners are passive, so this
 * listens natively.
 */
export function claimTouches(element: HTMLElement | null, claimed = () => true) {
  const onTouchMove = (event: TouchEvent) => {
    if (event.cancelable && claimed()) event.preventDefault();
  };
  element?.addEventListener('touchmove', onTouchMove, { passive: false });
  return () => element?.removeEventListener('touchmove', onTouchMove);
}

/**
 * Keeps a touch drag that the element has claimed from turning into a page scroll.
 *
 * `touch-action: pan-y` lets the page still scroll from the element, but the browser decides the
 * direction itself, a little later than the element does: a drag that set off slightly
 * diagonally is taken as a scroll after the element has started following it, and the pointer is
 * cancelled one step in. Cancelling the touch moves once `claimed()` is true settles it in the
 * element's favour.
 */
export function useClaimTouch(ref: RefObject<HTMLElement | null>, claimed: () => boolean) {
  const claimedRef = useRef(claimed);
  useEffect(() => {
    claimedRef.current = claimed;
  });
  useEffect(() => claimTouches(ref.current, () => claimedRef.current()), [ref]);
}
