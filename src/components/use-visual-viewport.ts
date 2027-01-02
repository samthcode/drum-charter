'use client';

import { useEffect, useRef, type RefObject, type MouseEvent, type TouchEvent } from 'react';
import { DUR_FAST, DUR_MED, prefersReducedMotion } from '@/lib/motion';

const KEYBOARD_THRESHOLD = 80;
// Once a keyboard is present, even a suggestion row can move the action bar.
const KEYBOARD_STEP = 24;

const TEXT_INPUT_TYPES = new Set([
  '',
  'text',
  'search',
  'email',
  'url',
  'tel',
  'number',
  'password',
]);

/** Returns true when `el` is an element that summons a software keyboard on mobile. */
export function isTextEntryElement(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (el instanceof HTMLInputElement) {
    return !el.readOnly && !el.disabled && TEXT_INPUT_TYPES.has((el.type || 'text').toLowerCase());
  }
  return el instanceof HTMLElement && el.isContentEditable;
}

/**
 * Compute the safe bottom inset (in px) to keep a bottom-anchored fixed control sitting
 * above the keyboard without ever flying into the top edge of the visual viewport.
 */
export function computeKeyboardBottomInset({
  fixedBottom,
  viewportTop,
  viewportHeight,
  zoomed,
}: {
  fixedBottom: number;
  viewportTop: number;
  viewportHeight: number;
  zoomed: boolean;
}): number {
  if (zoomed) return 0;
  const rawBottom = Math.max(0, fixedBottom - (viewportTop + viewportHeight));
  // Never push a bottom-anchored pill higher than 120 px below the top of the visual viewport.
  const maxSafeBottom = Math.max(0, fixedBottom - viewportTop - 120);
  return Math.min(rawBottom, maxSafeBottom);
}

/** Only a substantial contraction with a focused editor is a keyboard. A hardware
 * keyboard, pinch zoom and Safari's collapsing toolbar must leave the dock at rest.
 * After blur WebKit can continue reporting the old keyboard height for several frames. */
export function readViewportFrame({
  layoutHeight,
  viewportHeight,
  viewportTop,
  zoomed,
  textFocused,
}: {
  layoutHeight: number;
  viewportHeight: number;
  viewportTop: number;
  zoomed: boolean;
  textFocused: boolean;
}) {
  const shrunk = layoutHeight - viewportHeight > KEYBOARD_THRESHOLD;
  const keyboardOpen = !zoomed && textFocused && shrunk;
  return {
    height: keyboardOpen ? viewportHeight : layoutHeight,
    top: keyboardOpen ? Math.max(0, viewportTop) : 0,
    keyboardOpen,
  };
}

/** Focus synchronously within the initiating gesture, before Safari tries to pan. */
export function focusInPlace(el: HTMLElement | null | undefined) {
  el?.focus({ preventScroll: true });
}

/** What a press on `target` works, if anything. A text field's label is left to the browser. */
function actionAt(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) return null;
  const action = target.closest(
    'button, a[href], [role="button"], [role="option"], input[type="checkbox"], label',
  );
  if (action instanceof HTMLLabelElement && !action.control?.matches('input[type="checkbox"]'))
    return null;
  return action;
}

/** A tap produces a compatibility mousedown before click. Letting it blur the
 * field can move the target before WebKit dispatches the click. Cancelling
 * pointerdown also suppresses the click in WebKit, so cancel only mousedown. */
function keepFieldFocused(event: MouseEvent<HTMLElement>) {
  const active = document.activeElement;
  const target = event.target;
  if (
    event.button !== 0 ||
    event.currentTarget.dataset.keyboard !== 'true' ||
    !isTextEntryElement(active) ||
    !event.currentTarget.contains(active) ||
    !(target instanceof Element) ||
    !event.currentTarget.contains(target) ||
    !actionAt(target)
  )
    return;
  event.preventDefault();
}

const LONG_PRESS_MS = 500;

type Tap = {
  target: Element;
  /** The field to focus, or else the action to press if the keyboard moves it. */
  field: HTMLElement | null;
  action: Element | null;
  /** `Fits.count` when the finger went down. */
  fits: number;
  time: number;
  x: number;
  y: number;
  id: number;
};

/** How often the element has been fitted to the viewport, and whether it is about to be again. */
type Fits = { count: number; pending: boolean };

/** Delegate at the dock or sheet. Leave scrolling, selection and subsequent
 * taps on a focused field to the browser. */
function useKeyboardInteractions(fits: RefObject<Fits>) {
  const tap = useRef<Tap | null>(null);
  const moved = (touch: React.Touch) => {
    const start = tap.current;
    return (
      !start ||
      start.id !== touch.identifier ||
      Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 10
    );
  };
  return {
    onMouseDownCapture: keepFieldFocused,
    onTouchStart(event: TouchEvent<HTMLElement>) {
      const touch = event.touches[0];
      const target = event.target;
      tap.current = null;
      if (
        event.touches.length !== 1 ||
        !(target instanceof Element) ||
        !event.currentTarget.contains(target)
      )
        return;
      const field = target instanceof HTMLElement && isTextEntryElement(target) ? target : null;
      const action = field ? null : actionAt(target);
      if (field ? document.activeElement === field : !action) return;
      tap.current = {
        target,
        field,
        action,
        fits: fits.current.count,
        time: event.timeStamp,
        x: touch.clientX,
        y: touch.clientY,
        id: touch.identifier,
      };
    },
    onTouchMove(event: TouchEvent<HTMLElement>) {
      if (event.touches.length !== 1 || moved(event.touches[0])) tap.current = null;
    },
    onTouchCancel() {
      tap.current = null;
    },
    onTouchEnd(event: TouchEvent<HTMLElement>) {
      const start = tap.current;
      const touch = event.changedTouches[0];
      const isTap = touch && !moved(touch);
      tap.current = null;
      if (
        !start ||
        !isTap ||
        event.touches.length ||
        !event.cancelable ||
        event.defaultPrevented ||
        event.target !== start.target ||
        !start.target.isConnected
      )
        return;
      if (start.field) {
        if (document.activeElement === start.field) return;
        event.preventDefault();
        focusInPlace(start.field);
        return;
      }
      // The browser looks for the click's target again after the finger lifts. If the keyboard has
      // moved the sheet, that is whatever slid under the finger: press what was tapped. A long
      // press has done its own work by now.
      if (!start.action || start.action.matches(':disabled')) return;
      if (event.timeStamp - start.time > LONG_PRESS_MS) return;
      if (fits.current.count === start.fits && !fits.current.pending) return;
      event.preventDefault();
      start.action.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          composed: true,
          view: window,
          detail: 1,
          clientX: touch.clientX,
          clientY: touch.clientY,
        }),
      );
    },
  };
}

let fixedBottomProbe: HTMLDivElement | null = null;

/**
 * Measure the true layout-viewport Y coordinate of `position: fixed; bottom: 0`.
 * On classic iOS Safari this equals the full layout height (behind the keyboard);
 * on iOS 26 Safari when WebKit shifts/shrinks the fixed container above the keyboard,
 * this probe reflects the actual fixed bottom so we never double-offset the pill.
 */
function measureFixedBottomCoordinate(fallbackHeight: number): number {
  if (typeof document === 'undefined' || !document.body) return fallbackHeight;
  if (!fixedBottomProbe || !fixedBottomProbe.isConnected) {
    fixedBottomProbe = document.createElement('div');
    fixedBottomProbe.setAttribute('aria-hidden', 'true');
    fixedBottomProbe.style.cssText =
      'position:fixed;left:0;bottom:0;width:0;height:0;pointer-events:none;visibility:hidden;contain:strict;';
    document.body.appendChild(fixedBottomProbe);
  }
  const y = fixedBottomProbe.getBoundingClientRect().top;
  return Number.isFinite(y) && y > 0 ? y : fallbackHeight;
}

type Viewport = { height: number; top: number; progress: number };

/** A single bounded motion for both edges. Expanding the sheet to full height
 * before its bottom descends sends the top (and the focused field) off screen. */
export function glideViewport(
  from: Viewport,
  to: Viewport,
  elapsed: number,
  duration = DUR_MED,
): Viewport {
  const remaining = Math.pow(1 - Math.min(1, Math.max(0, elapsed / duration)), 3);
  return {
    height: to.height + (from.height - to.height) * remaining,
    top: to.top + (from.top - to.top) * remaining,
    progress: to.progress + (from.progress - to.progress) * remaining,
  };
}

/** Hold a dismiss glide at the live fixed edge while iOS 26 Safari still pins `position: fixed`
 * above the departing keyboard, so releasing never jumps mid-curve. */
export function heldDismissViewport({
  layoutHeight,
  fixedBottom,
  viewportTop,
  originHeight,
}: {
  layoutHeight: number;
  fixedBottom: number;
  viewportTop: number;
  originHeight: number;
}): Viewport | null {
  if (layoutHeight - fixedBottom <= KEYBOARD_THRESHOLD) return null;
  const height = Math.max(120, fixedBottom - viewportTop);
  const span = Math.max(1, layoutHeight - originHeight);
  const progress = Math.max(0, Math.min(1, (layoutHeight - height) / span));
  return { height, top: viewportTop, progress };
}

export function useVisualViewport(
  ref: RefObject<HTMLElement | null>,
  onKeyboardOpen?: (element: HTMLElement, height: number) => (() => void) | undefined,
) {
  const fitsRef = useRef<Fits>({ count: 0, pending: false });
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;

    const fits = fitsRef.current;
    let frame = 0;
    let trackUntil = 0;
    let current: Viewport | null = null;
    let keyboard = false;
    let onKeyboardClose: (() => void) | undefined;
    let lastHeight = 0;
    let lastFrame = 0;
    let glide: {
      from: Viewport;
      start: number;
      duration: number;
      holdUntil: number;
      originHeight: number;
    } | null = null;

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(fit);
      fits.pending = true;
    };

    const fit = (now: number) => {
      frame = 0;
      fits.count += 1;
      fits.pending = false;
      const element = ref.current;
      if (!element) return;
      const zoomed = viewport.scale > 1.05;
      const layoutHeight = Math.max(innerHeight, document.documentElement.clientHeight);
      const active = document.activeElement;
      const textFocused = element.contains(active) && isTextEntryElement(active);
      const { height, top, keyboardOpen } = readViewportFrame({
        layoutHeight,
        viewportHeight: viewport.height,
        viewportTop: viewport.offsetTop,
        zoomed,
        textFocused,
      });

      // A keyboard can change size in one step even while open (e.g. an emoji
      // panel). Compare consecutive reports, not the distance left to glide,
      // or the animation restarts every frame. Follow small native steps directly.
      const switched = keyboardOpen !== keyboard;
      const step = Math.abs(height - lastHeight);
      const jumped = keyboardOpen && step > KEYBOARD_STEP;
      if (switched && keyboardOpen && !glide) onKeyboardClose = onKeyboardOpen?.(element, height);
      if (switched && !keyboardOpen) onKeyboardClose?.();
      if (switched || jumped) {
        // Rebase a suggestion row or panel change on the last painted frame.
        // Keep the original deadline where possible, leaving enough time for
        // a late resize. Repeated reports must still advance the animation.
        const continuing = !switched && glide && now - glide.start < glide.duration;
        const start = continuing ? lastFrame : now;
        const duration =
          continuing && glide ? Math.max(DUR_FAST, glide.start + glide.duration - start) : DUR_MED;
        glide =
          current && (jumped || glide || Math.abs(height - current.height) > KEYBOARD_THRESHOLD)
            ? {
                from: current,
                start,
                duration,
                holdUntil: !keyboardOpen ? now + 400 : 0,
                originHeight: current.height,
              }
            : null;
        keyboard = keyboardOpen;
      }
      lastHeight = height;
      lastFrame = now;
      if (glide && (zoomed || prefersReducedMotion() || now - glide.start >= glide.duration))
        glide = null;
      const target = { height, top, progress: keyboardOpen ? 1 : 0 };
      const raised = keyboardOpen || !!glide;
      // Re-read the fixed edge even during a glide. Safari may shift it a few
      // frames after reporting the new height. Never add that shift twice.
      const fixedBottom = raised ? measureFixedBottomCoordinate(layoutHeight) : layoutHeight;
      if (glide && !keyboardOpen && now < glide.holdUntil) {
        const held = heldDismissViewport({
          layoutHeight,
          fixedBottom,
          viewportTop: target.top,
          originHeight: glide.originHeight,
        });
        if (held) {
          glide.from = held;
          glide.start = now;
        }
      }
      current = glide
        ? glideViewport(glide.from, target, now - glide.start, glide.duration)
        : target;
      const bottom = raised
        ? computeKeyboardBottomInset({
            fixedBottom,
            viewportTop: current.top,
            viewportHeight: current.height,
            zoomed,
          })
        : 0;
      // Document flow always measures against layoutHeight even when iOS 26 Safari shifts
      // position: fixed (fixedBottom) up to the keyboard edge. Reserve the full scroll room
      // immediately on keyboard open so scroll-to-caret never clamps mid-glide, while still
      // shrinking smoothly alongside the gliding chrome on close.
      const scrollCurrent = raised
        ? computeKeyboardBottomInset({
            fixedBottom: layoutHeight,
            viewportTop: current.top,
            viewportHeight: current.height,
            zoomed,
          })
        : 0;
      const scrollTarget = keyboardOpen
        ? computeKeyboardBottomInset({
            fixedBottom: layoutHeight,
            viewportTop: target.top,
            viewportHeight: target.height,
            zoomed,
          })
        : 0;
      const bottomSpace = Math.max(scrollCurrent, scrollTarget);
      // If WebKit has already lifted fixed elements, the usable height can
      // contract ahead of the glide. Keep the heading inside that visible area.
      const available = Math.min(current.height, Math.max(120, fixedBottom - current.top));
      if (onKeyboardOpen) element.style.setProperty('--layout-height', `${layoutHeight}px`);
      element.style.setProperty('--viewport-height', `${available}px`);
      element.style.setProperty('--viewport-top', `${current.top}px`);
      element.style.setProperty('--viewport-bottom', `${bottom}px`);
      element.style.setProperty('--viewport-bottom-space', `${bottomSpace}px`);
      element.style.setProperty('--keyboard-progress', String(current.progress));
      element.dataset.keyboard = String(raised);
      element.dataset.shortViewport = String(available < 500);

      if (glide || (now < trackUntil && textFocused)) schedule();
    };

    // Resolve focus once per frame. A field-to-field hand-off (including a
    // null relatedTarget) must never start a dismissal between the two events.
    const track = () => {
      trackUntil = performance.now() + 480;
      schedule();
    };

    fit(performance.now());
    viewport.addEventListener('resize', track);
    viewport.addEventListener('scroll', track);
    window.addEventListener('resize', track);
    window.addEventListener('scroll', track, { passive: true });
    document.addEventListener('focusin', track);
    document.addEventListener('focusout', track);
    return () => {
      cancelAnimationFrame(frame);
      fits.pending = false;
      viewport.removeEventListener('resize', track);
      viewport.removeEventListener('scroll', track);
      window.removeEventListener('resize', track);
      window.removeEventListener('scroll', track);
      document.removeEventListener('focusin', track);
      document.removeEventListener('focusout', track);
    };
  }, [ref, onKeyboardOpen]);
  return useKeyboardInteractions(fitsRef);
}
