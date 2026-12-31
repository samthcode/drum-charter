import { DUR_FAST, DUR_MED, MOTION_EASE } from './motion';

/** A still copy of what a sheet shows, held where it is on screen, to fade out over its next view. */
export function holdView(sheet: HTMLElement | null): HTMLElement | null {
  if (!sheet) return null;
  const { top, left, width } = sheet.getBoundingClientRect();
  const copy = sheet.cloneNode(true) as HTMLElement;
  copy.inert = true;
  copy.setAttribute('aria-hidden', 'true');
  copy.style.cssText = `position: fixed; box-sizing: border-box; top: ${top}px; left: ${left}px; width: ${width}px; max-width: none; margin: 0; pointer-events: none;`;
  return copy;
}

/**
 * Fade a sheet's new view in over its old one, so the page is never blank between them. `shift`
 * is how far the new view travels to its place. Returns a clean-up that ends it at once.
 */
export function fadeViews(sheet: HTMLElement, held: HTMLElement | null, shift: number) {
  const frame = (opacity: number, x: number) => ({ opacity, transform: `translateX(${x}px)` });
  const incoming = sheet.animate([frame(0, shift), frame(1, 0)], {
    duration: DUR_MED,
    easing: MOTION_EASE,
  });
  if (held) {
    sheet.after(held);
    held
      .animate([frame(1, 0), frame(0, -shift)], {
        duration: DUR_FAST,
        easing: MOTION_EASE,
        fill: 'forwards',
      })
      .finished.then(
        () => held.remove(),
        () => {},
      );
  }
  return () => {
    incoming.cancel();
    held?.remove();
  };
}
