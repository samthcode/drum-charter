/** Shared motion curves and durations matching workspace.css tokens. */
export const MOTION_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
export const MOTION_SPRING = 'cubic-bezier(0.22, 1.28, 0.36, 1)';
export const MOTION_EXIT = 'cubic-bezier(0.4, 0, 1, 1)';

export const DUR_INSTANT = 120;
export const DUR_FAST = 180;
export const DUR_MED = 240;
export const DUR_DOCK = 280;
export const DUR_SLOW = 320;
export const DUR_GIG = 360;

export function prefersReducedMotion(): boolean {
  if (typeof document !== 'undefined' && document.documentElement.dataset.motion === 'reduced') {
    return true;
  }
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}
