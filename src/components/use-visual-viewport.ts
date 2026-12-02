'use client';

import { useEffect, type RefObject } from 'react';

/** Fixed controls follow the visible viewport when Safari pans above its keyboard. */
export function useVisualViewport(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const viewport = window.visualViewport;
    const element = ref.current;
    if (!viewport || !element) return;
    let frame = 0;
    const fit = () => {
      frame = 0;
      // Pinch zoom is handled by the browser, rather than treated as a keyboard.
      const zoomed = viewport.scale > 1.05;
      const layoutHeight = Math.max(innerHeight, document.documentElement.clientHeight);
      const height = zoomed ? layoutHeight : viewport.height;
      const top = zoomed ? 0 : Math.max(0, viewport.offsetTop);
      const bottom = Math.max(0, layoutHeight - height - top);
      element.style.setProperty('--viewport-height', `${height}px`);
      element.style.setProperty('--viewport-top', `${top}px`);
      element.style.setProperty('--viewport-bottom', `${bottom}px`);
      // A fully panned keyboard can leave zero bottom inset.
      element.dataset.keyboard = String(layoutHeight - height > 80);
      element.dataset.shortViewport = String(height < 500);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(fit);
    };
    const settleTimers = new Set<number>();
    const scheduleSettle = () => {
      schedule();
      for (const delay of [120, 350]) {
        const id = window.setTimeout(() => {
          settleTimers.delete(id);
          schedule();
        }, delay);
        settleTimers.add(id);
      }
    };
    fit();
    viewport.addEventListener('resize', schedule);
    viewport.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, { passive: true });
    element.addEventListener('focusin', scheduleSettle);
    element.addEventListener('focusout', scheduleSettle);
    return () => {
      cancelAnimationFrame(frame);
      for (const id of settleTimers) clearTimeout(id);
      settleTimers.clear();
      viewport.removeEventListener('resize', schedule);
      viewport.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule);
      element.removeEventListener('focusin', scheduleSettle);
      element.removeEventListener('focusout', scheduleSettle);
    };
  }, [ref]);
}
