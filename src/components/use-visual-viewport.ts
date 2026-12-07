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
      const height = zoomed ? layoutHeight : viewport.height;
      const top = zoomed ? 0 : Math.max(0, viewport.offsetTop);
      const fixedBottom = zoomed ? layoutHeight : measureFixedBottomCoordinate(layoutHeight);
      const computedBottom = computeKeyboardBottomInset({
        fixedBottom,
        viewportTop: top,
        viewportHeight: height,
        zoomed,
      });

      const keyboardPhysicallyOpen = !zoomed && layoutHeight - height > 80;

      // While dismissing the keyboard after focusout, iOS Safari keeps visualViewport.height
      // frozen at its keyboard-open height for ~300–450 ms. Ignore that stale reading so the
      // pill glides smoothly down with the keyboard instead of hanging in mid-screen.
      if (dismissingUntil > 0) {
        if (!keyboardPhysicallyOpen || now >= dismissingUntil) {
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
          frame = requestAnimationFrame(fit);
          return;
        }
      }

      // Guard against the 1–2 frame iOS Safari spike when opening the keyboard where
      // visualViewport.height shrinks before offsetTop / fixedBottom catches up.
      if (
        !zoomed &&
        lastBottom <= 0 &&
        computedBottom > 120 &&
        top === 0 &&
        pendingOpenFrames < 2 &&
        isTextEntryElement(document.activeElement)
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
      element.dataset.keyboard = String(keyboardPhysicallyOpen);
      element.dataset.shortViewport = String(height < 500);

      if (lastBottom >= 0) {
        const deltaBottom = Math.abs(bottom - lastBottom);
        const deltaHeight = Math.abs(height - lastHeight);
        if (deltaBottom > 0.5 || deltaHeight > 0.5) {
          if (!moving) {
            moving = true;
            moveStartBottom = lastBottom;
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
            const shouldLand = !zoomed && maxMoved > 24;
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
