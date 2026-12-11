'use client';

import { useEffect, type RefObject } from 'react';
import { B2_SPRINGS, prefersReducedMotion, runSpring } from '@/lib/motion';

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

/**
 * Read one frame of the visual viewport for bottom-anchored fixed controls.
 *
 * Only a focused text field can raise a software keyboard, so without one the bottom inset
 * is pinned to 0: viewport changes then come from Safari's toolbar collapsing or expanding
 * during scroll, and fixed controls stay on the bottom edge rather than chasing transient
 * measurements. (A field focused without a keyboard, such as an iPad hardware keyboard or
 * programmatic focus, still measures normally, which can let the pill drift slightly.)
 */
export function readViewportFrame({
  layoutHeight,
  viewportHeight,
  viewportTop,
  fixedBottom,
  zoomed,
  textFocused,
}: {
  layoutHeight: number;
  viewportHeight: number;
  viewportTop: number;
  fixedBottom: number;
  zoomed: boolean;
  textFocused: boolean;
}) {
  const height = zoomed ? layoutHeight : viewportHeight;
  const top = zoomed ? 0 : Math.max(0, viewportTop);
  const keyboardPossible = !zoomed && textFocused;
  const bottom = keyboardPossible
    ? computeKeyboardBottomInset({
        fixedBottom,
        viewportTop: top,
        viewportHeight: height,
        zoomed: false,
      })
    : 0;
  // Raw measurement, kept for the dismiss guard: iOS holds the keyboard-open height after blur.
  const viewportShrunk = !zoomed && layoutHeight - height > 80;
  return {
    height,
    top,
    bottom,
    viewportShrunk,
    keyboardPossible,
    keyboardOpen: keyboardPossible && viewportShrunk,
  };
}

/**
 * A frame counts as movement when the bottom inset changes, or when the height changes while
 * a keyboard can be up. Height alone also changes with Safari's toolbar, which must not move
 * or land the pill.
 */
export function isViewportMove({
  deltaBottom,
  deltaHeight,
  keyboardPossible,
}: {
  deltaBottom: number;
  deltaHeight: number;
  keyboardPossible: boolean;
}): boolean {
  return deltaBottom > 0.5 || (keyboardPossible && deltaHeight > 0.5);
}

/**
 * Decide whether a finished viewport move should settle with the B2 land spring.
 * Only the keyboard opening or closing lands; Safari's toolbar collapsing or expanding
 * while scrolling also resizes the visual viewport, but the pill must stay still then.
 */
export function shouldLandAfterViewportMove({
  zoomed,
  maxMoved,
  keyboardBefore,
  keyboardAfter,
}: {
  zoomed: boolean;
  maxMoved: number;
  keyboardBefore: boolean;
  keyboardAfter: boolean;
}): boolean {
  return !zoomed && keyboardBefore !== keyboardAfter && maxMoved > 24;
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

/**
 * Fixed controls follow the visible viewport frame-by-frame when Safari pans or
 * animates its keyboard, glide down immediately on `focusout` instead of hanging
 * behind iOS Safari's delayed `visualViewport.resize`, and settle with the B2 land spring.
 */
export function useVisualViewport(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;

    let frame = 0;
    let trackUntil = 0;
    let dismissingUntil = 0;
    let dismissSettleTimer: number | null = null;
    let lastBottom = -1;
    let lastHeight = -1;
    let moveStartBottom = -1;
    let moveStartKeyboard = false;
    let lastKeyboard = false;
    let maxMoved = 0;
    let stableFrames = 0;
    let moving = false;
    let pendingOpenFrames = 0;
    let landSpring: { cancel: () => void } | null = null;
    let boundElement: HTMLElement | null = null;

    const getElement = () => ref.current;

    const clearLandSpring = () => {
      if (landSpring) {
        landSpring.cancel();
        landSpring = null;
      }
      getElement()?.style.removeProperty('--viewport-land-y');
    };

    const clearDismissState = () => {
      dismissingUntil = 0;
      if (dismissSettleTimer !== null) {
        window.clearTimeout(dismissSettleTimer);
        dismissSettleTimer = null;
      }
      const el = getElement() ?? boundElement;
      if (el) delete el.dataset.keyboardDismissing;
    };

    const triggerLandSpring = () => {
      clearLandSpring();
      const el = getElement();
      if (!el || prefersReducedMotion()) return;
      if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return;
      landSpring = runSpring({
        from: 0,
        to: 0,
        velocity: B2_SPRINGS.land.v,
        config: B2_SPRINGS.land,
        precision: 0.08,
        onUpdate: (value) => {
          const target = getElement();
          if (target) {
            target.style.setProperty('--viewport-land-y', `${(-value).toFixed(2)}px`);
          }
        },
        onComplete: () => {
          landSpring = null;
          getElement()?.style.removeProperty('--viewport-land-y');
        },
      });
    };

    const fit = (now: number) => {
      frame = 0;
      const element = getElement();
      if (!element) return;

      // Pinch zoom is handled by the browser, rather than treated as a keyboard.
      const zoomed = viewport.scale > 1.05;
      const layoutHeight = Math.max(innerHeight, document.documentElement.clientHeight);
      // Focus that moves from the field to a search result or a control inside this same
      // dock/sheet keeps the raised keyboard's inset, matching the focusout handling below.
      const active = document.activeElement;
      const keyboardHeld =
        lastKeyboard &&
        active !== null &&
        active !== element &&
        (Boolean(active.closest('.pill-results')) || element.contains(active));
      const {
        height,
        top,
        bottom: computedBottom,
        viewportShrunk,
        keyboardPossible,
        keyboardOpen,
      } = readViewportFrame({
        layoutHeight,
        viewportHeight: viewport.height,
        viewportTop: viewport.offsetTop,
        fixedBottom: zoomed ? layoutHeight : measureFixedBottomCoordinate(layoutHeight),
        zoomed,
        textFocused: isTextEntryElement(active) || keyboardHeld,
      });

      // While dismissing the keyboard after focusout, iOS Safari keeps visualViewport.height
      // frozen at its keyboard-open height for ~300–450 ms. Ignore that stale reading so the
      // pill glides smoothly down with the keyboard instead of hanging in mid-screen.
      if (dismissingUntil > 0) {
        // Use the raw measurement: focus has already left the field, but the stale height has not.
        if (!viewportShrunk || now >= dismissingUntil) {
          dismissingUntil = 0;
        } else {
          element.style.setProperty('--viewport-height', `${layoutHeight}px`);
          element.style.setProperty('--viewport-top', '0px');
          element.style.setProperty('--viewport-bottom', '0px');
          element.dataset.keyboard = 'false';
          element.dataset.shortViewport = String(layoutHeight < 500);
          delete element.dataset.keyboardMoving;
          lastBottom = 0;
          lastHeight = layoutHeight;
          lastKeyboard = false;
          frame = requestAnimationFrame(fit);
          return;
        }
      }

      // Guard against the 1–2 frame iOS Safari spike when opening the keyboard where
      // visualViewport.height shrinks before offsetTop / fixedBottom catches up.
      if (
        keyboardPossible &&
        lastBottom <= 0 &&
        computedBottom > 120 &&
        top === 0 &&
        pendingOpenFrames < 2
      ) {
        pendingOpenFrames++;
        trackUntil = Math.max(trackUntil, now + 180);
        frame = requestAnimationFrame(fit);
        return;
      }
      pendingOpenFrames = 0;

      const bottom = computedBottom;

      element.style.setProperty('--viewport-height', `${height}px`);
      element.style.setProperty('--viewport-top', `${top}px`);
      element.style.setProperty('--viewport-bottom', `${bottom}px`);
      element.dataset.keyboard = String(keyboardOpen);
      element.dataset.shortViewport = String(height < 500);

      if (lastBottom >= 0) {
        if (
          isViewportMove({
            deltaBottom: Math.abs(bottom - lastBottom),
            deltaHeight: Math.abs(height - lastHeight),
            keyboardPossible,
          })
        ) {
          if (!moving) {
            moving = true;
            moveStartBottom = lastBottom;
            moveStartKeyboard = lastKeyboard;
            maxMoved = 0;
            clearLandSpring();
          }
          maxMoved = Math.max(maxMoved, Math.abs(bottom - moveStartBottom));
          stableFrames = 0;
          // Extend active RAF tracking while the keyboard is still animating.
          trackUntil = Math.max(trackUntil, now + 180);
        } else if (moving) {
          stableFrames++;
          if (stableFrames >= 2) {
            const shouldLand = shouldLandAfterViewportMove({
              zoomed,
              maxMoved,
              keyboardBefore: moveStartKeyboard,
              keyboardAfter: keyboardOpen,
            });
            moving = false;
            maxMoved = 0;
            stableFrames = 0;
            delete element.dataset.keyboardMoving;
            if (shouldLand) triggerLandSpring();
          }
        }
      }

      if (moving) {
        element.dataset.keyboardMoving = 'true';
      } else {
        delete element.dataset.keyboardMoving;
      }

      lastBottom = bottom;
      lastHeight = height;
      lastKeyboard = keyboardOpen;

      if (now < trackUntil || moving) {
        frame = requestAnimationFrame(fit);
      }
    };

    const track = (durationMs = 220) => {
      trackUntil = Math.max(trackUntil, performance.now() + durationMs);
      if (!frame) frame = requestAnimationFrame(fit);
    };

    const onViewportChange = () => track(220);

    const beginDismissGlide = () => {
      const currentEl = getElement();
      if (!currentEl) return;
      const active = document.activeElement;
      if (isTextEntryElement(active)) {
        track(240);
        return;
      }
      const wasRaised = currentEl.dataset.keyboard === 'true' || lastBottom > 8;
      if (!wasRaised) {
        track(240);
        return;
      }
      clearLandSpring();
      moving = false;
      maxMoved = 0;
      stableFrames = 0;
      pendingOpenFrames = 0;
      dismissingUntil = performance.now() + 480;
      delete currentEl.dataset.keyboardMoving;
      currentEl.dataset.keyboardDismissing = 'true';
      currentEl.dataset.keyboard = 'false';
      currentEl.style.setProperty('--viewport-bottom', '0px');
      const layoutHeight = Math.max(innerHeight, document.documentElement.clientHeight);
      currentEl.style.setProperty('--viewport-height', `${layoutHeight}px`);
      currentEl.style.setProperty('--viewport-top', '0px');
      lastBottom = 0;
      lastHeight = layoutHeight;
      lastKeyboard = false;

      if (dismissSettleTimer !== null) window.clearTimeout(dismissSettleTimer);
      const settleDelay = prefersReducedMotion() ? 20 : 270;
      dismissSettleTimer = window.setTimeout(() => {
        dismissSettleTimer = null;
        const target = getElement();
        if (target) delete target.dataset.keyboardDismissing;
        triggerLandSpring();
      }, settleDelay);
      track(500);
    };

    const onFocusIn = (event: FocusEvent) => {
      if (isTextEntryElement(event.target instanceof Element ? event.target : null)) {
        clearDismissState();
        pendingOpenFrames = 0;
      }
      track(420);
    };

    const onFocusOut = (event: FocusEvent) => {
      const currentEl = getElement();
      const related = event.relatedTarget instanceof Element ? event.relatedTarget : null;
      // Keep the dock/sheet steady when focus moves to another text input, a search result,
      // or an interactive control inside the same dock/sheet (e.g., checkboxes/buttons on desktop).
      if (
        related &&
        (isTextEntryElement(related) ||
          Boolean(related.closest('.pill-results')) ||
          (currentEl?.contains(related) && related !== currentEl))
      ) {
        track(240);
        return;
      }

      queueMicrotask(() => {
        const el = getElement();
        const active = document.activeElement;
        if (
          isTextEntryElement(active) ||
          Boolean(active?.closest('.pill-results')) ||
          (el && active && el.contains(active) && active !== el)
        ) {
          track(240);
          return;
        }
        beginDismissGlide();
      });
    };

    boundElement = getElement();
    fit(performance.now());
    viewport.addEventListener('resize', onViewportChange);
    viewport.addEventListener('scroll', onViewportChange);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, { passive: true });
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);

    return () => {
      if (frame) cancelAnimationFrame(frame);
      clearLandSpring();
      clearDismissState();
      const el = getElement() ?? boundElement;
      if (el) delete el.dataset.keyboardMoving;
      viewport.removeEventListener('resize', onViewportChange);
      viewport.removeEventListener('scroll', onViewportChange);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, [ref]);
}
