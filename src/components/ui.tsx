'use client';

import { AppLink as Link } from './app-link';
import {
  cloneElement,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type ButtonHTMLAttributes,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';
import { ChevronLeft, LoaderCircle, X } from 'lucide-react';
import { durationLabel } from '@/lib/format';
import {
  B2_SPRINGS,
  DUR_INSTANT,
  SHEET_LANDING,
  SHEET_SWAP,
  prefersReducedMotion,
  rubberBandUpward,
  runSpring,
  sheetOvershootCeiling,
  shouldCloseSheetOnSwipe,
  stepSpring,
} from '@/lib/motion';
import { focusInPlace, isTextEntryElement, useVisualViewport } from './use-visual-viewport';
import { setModalOpen, SHEET_DRAG } from '@/lib/modal-open';

export { durationLabel };

let lastInputWasKeyboard = false;
let lastPointer: { x: number; y: number; time: number } | null = null;
let inputTrackerInstalled = false;

function ensureInputModalityTracker() {
  if (inputTrackerInstalled || typeof window === 'undefined') return;
  inputTrackerInstalled = true;
  window.addEventListener(
    'keydown',
    (event) => {
      if (!event.metaKey && !event.ctrlKey && !event.altKey) lastInputWasKeyboard = true;
    },
    { capture: true, passive: true },
  );
  window.addEventListener(
    'pointerdown',
    (event) => {
      lastInputWasKeyboard = false;
      lastPointer = { x: event.clientX, y: event.clientY, time: event.timeStamp };
    },
    { capture: true, passive: true },
  );
}
// Installed on load, so a key press on any page counts before the first sheet or jump.
ensureInputModalityTracker();

/** Whether the last input was a key press rather than a tap or click. */
export function usedKeyboardLast(): boolean {
  return lastInputWasKeyboard;
}

// Ref-counted body scroll lock so nested modals/drawers never clobber the saved scroll position.
let bodyLockCount = 0;
let savedScroll = { x: 0, y: 0 };
let savedHtmlOverflow = '';
let savedBodyStyle: {
  overflow: string;
  position: string;
  top: string;
  left: string;
  width: string;
} | null = null;

let savedStickyLocks: HTMLElement[] = [];

/** Copies of closing sheets that still cover the dock. */
const copiesHidingDock = new Set<HTMLElement>();

/** The dock is hidden behind open sheets, and until the last one's copy lands on it. */
function syncModalOpen() {
  setModalOpen(bodyLockCount > 0 || copiesHidingDock.size > 0);
}

function lockBodyScroll() {
  if (bodyLockCount === 0) {
    const html = document.documentElement;
    const style = document.body.style;
    const stickyHeader = document.querySelector<HTMLElement>('.sheet-head');
    const stickyTopBefore = stickyHeader ? stickyHeader.getBoundingClientRect().top : null;
    const stickyNodes = [...document.querySelectorAll<HTMLElement>('[data-sticky-lock]')];
    const stickyTopsBefore = stickyNodes.map((node) => node.getBoundingClientRect().top);
    // With a keyboard up, iOS Safari scrolls past the page's end to keep the focused field
    // in view. The sheet takes focus and the keyboard leaves, so pinning that overscroll
    // would hold the page above the screen: lock where the page will settle instead.
    savedScroll = {
      x: Math.min(window.scrollX, Math.max(0, html.scrollWidth - html.clientWidth)),
      y: Math.min(window.scrollY, Math.max(0, html.scrollHeight - html.clientHeight)),
    };
    savedHtmlOverflow = html.style.overflow;
    savedBodyStyle = {
      overflow: style.overflow,
      position: style.position,
      top: style.top,
      left: style.left,
      width: style.width,
    };
    html.style.overflow = 'hidden';
    // Overflow alone still lets Safari scroll the page while revealing its keyboard.
    Object.assign(style, {
      overflow: 'hidden',
      position: 'fixed',
      top: `${-savedScroll.y}px`,
      left: `${-savedScroll.x}px`,
      width: '100%',
    });
    html.dataset.scrollLocked = 'true';
    html.style.setProperty('--scroll-lock-y', `${savedScroll.y}px`);
    if (stickyHeader && stickyTopBefore !== null) {
      const delta = Math.round(stickyTopBefore - stickyHeader.getBoundingClientRect().top);
      html.style.setProperty('--sheet-head-lock-y', `${Math.max(0, delta)}px`);
    }
    savedStickyLocks = stickyNodes;
    stickyNodes.forEach((node, index) => {
      const delta = Math.round(stickyTopsBefore[index] - node.getBoundingClientRect().top);
      if (delta > 0) node.style.setProperty('--sticky-lock-y', `${delta}px`);
    });
  }
  bodyLockCount++;
  syncModalOpen();
}

function unlockBodyScroll() {
  bodyLockCount = Math.max(0, bodyLockCount - 1);
  syncModalOpen();
  if (bodyLockCount === 0 && savedBodyStyle) {
    const html = document.documentElement;
    html.style.overflow = savedHtmlOverflow;
    html.style.removeProperty('--scroll-lock-y');
    html.style.removeProperty('--sheet-head-lock-y');
    for (const node of savedStickyLocks) {
      node.style.removeProperty('--sticky-lock-y');
    }
    savedStickyLocks = [];
    delete html.dataset.scrollLocked;
    Object.assign(document.body.style, savedBodyStyle);
    savedBodyStyle = null;
    window.scrollTo({ left: savedScroll.x, top: savedScroll.y, behavior: 'instant' });
  }
}

function verticalScrollers(target: EventTarget | null, boundary: HTMLElement): HTMLElement[] {
  const scrollers: HTMLElement[] = [];
  let node = target instanceof Element ? target : null;
  while (node) {
    if (node instanceof HTMLElement) {
      const { overflowY } = getComputedStyle(node);
      if (
        (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
        node.scrollHeight > node.clientHeight + 1
      ) {
        scrollers.push(node);
      }
    }
    if (node === boundary) break;
    node = node.parentElement;
  }
  return scrollers;
}

function hasHorizontalScroller(target: EventTarget | null, boundary: HTMLElement): boolean {
  let node = target instanceof Element ? target : null;
  while (node) {
    if (node instanceof HTMLElement) {
      if (node instanceof HTMLInputElement) return true;
      const { overflowX } = getComputedStyle(node);
      if (
        (overflowX === 'auto' || overflowX === 'scroll' || overflowX === 'overlay') &&
        node.scrollWidth > node.clientWidth + 1
      ) {
        return true;
      }
    }
    if (node === boundary) break;
    node = node.parentElement;
  }
  return false;
}

/** A metronome in Lucide's style (Lucide has none), for the click. */
export function MetronomeIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10 3h4l4.5 18h-13z" />
      <path d="M7 15h10" />
      <path d="m12 15 6-10" />
    </svg>
  );
}

export function Button({
  children,
  className = '',
  kind = 'secondary',
  ref,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  kind?: 'primary' | 'secondary' | 'ghost' | 'danger';
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button ref={ref} type="button" className={`button button-${kind} ${className}`} {...props}>
      {children}
    </button>
  );
}
export function IconButton({
  label,
  children,
  className = '',
  ref,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; ref?: Ref<HTMLButtonElement> }) {
  return (
    <button
      ref={ref}
      type="button"
      className={`icon-button ${className}`}
      aria-label={label}
      title={label}
      {...props}
    >
      {children}
    </button>
  );
}
export function PageHeader({
  title,
  subtitle,
  actions,
  className = '',
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={`setlists-heading ${className}`}>
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {actions && <div className="button-row">{actions}</div>}
    </header>
  );
}
export function SurfaceItem({
  href,
  title,
  meta,
  wideMeta,
  aside,
  chip,
  icon,
  onClick,
}: {
  href?: string;
  title: string;
  meta?: string;
  wideMeta?: string;
  aside?: ReactNode;
  chip?: ReactNode;
  icon?: ReactNode;
  onClick?: () => void;
}) {
  const body = (
    <>
      {icon}
      <span className="surface-copy">
        <strong>{title}</strong>
        {meta ? <small className="surface-sub">{meta}</small> : null}
        {wideMeta ? <small className="surface-wide">{wideMeta}</small> : null}
      </span>
      {aside ? <span className="surface-aside">{aside}</span> : null}
      {chip}
    </>
  );
  if (href)
    return (
      <Link href={href} className="surface-item">
        {body}
      </Link>
    );
  return (
    <button type="button" className="surface-item" onClick={onClick}>
      {body}
    </button>
  );
}
export function Field({
  label,
  children,
  hint,
  className = '',
  inputId,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
  className?: string;
  inputId?: string;
}) {
  const generatedId = useId();
  const control = isValidElement(children)
    ? (children as ReactElement<{ id?: string; 'aria-describedby'?: string }>)
    : null;
  const id = inputId ?? control?.props.id ?? generatedId;
  const directControl =
    control &&
    typeof control.type === 'string' &&
    ['input', 'select', 'textarea'].includes(control.type);
  return (
    <div className={`field ${className}`}>
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      {directControl
        ? cloneElement(control, {
            id,
            'aria-describedby': hint ? `${id}-hint` : control.props['aria-describedby'],
          })
        : children}
      {hint && (
        <span id={`${id}-hint`} className="field-hint">
          {hint}
        </span>
      )}
    </div>
  );
}
export type PillSheetCloseOptions = {
  /**
   * Another sheet opens in this one's place: skip the close morph and call `onClose` and
   * `onAfterClose` at once, so the next sheet morphs out of this one (R3·2). Any sheet
   * taken away while open does the same; this is for flows that would otherwise wait.
   * `'now'` suits a close that may or may not open another sheet: only one opened by these
   * callbacks takes over, and otherwise this one closes without holding for a late arrival.
   */
  swap?: boolean | 'now';
  /** Apply the B2 pill scale bump after the sheet finishes closing. Defaults to true. */
  bump?: boolean;
  /** Optional delay (ms) before starting the close morph (e.g. 140 ms "Saved" flash). */
  flashDelayMs?: number;
  /** Downward swipe release velocity in px/ms to feed into the close spring. */
  initialVelocityPxMs?: number;
  /** Optional callback invoked right after the sheet finishes closing. */
  onAfterClose?: () => void;
};

export type PillSheetHandle = {
  /** Play the animated close morph before invoking onClose (and optional onAfterClose). */
  close: (options?: PillSheetCloseOptions) => void;
};

const PillSheetCloseContext = createContext<((options?: PillSheetCloseOptions) => void) | null>(
  null,
);

/** Request an animated close on the nearest enclosing PillSheet. */
export function usePillSheetClose() {
  return useContext(PillSheetCloseContext);
}

/** Open sheets in top-layer order, the last on top (DOM order can differ). */
const openSheets: HTMLDialogElement[] = [];

/** How each open sheet takes back over from the copy of a sheet that closed on top of it. */
const sheetReturns = new WeakMap<HTMLDialogElement, (copy: SheetGhost) => void>();

/** The full-screen dialog that a sheet is part of, which hides any sheet open behind it. */
const screenOf = (sheet: Element) =>
  sheet.parentElement?.closest('dialog:not(.pill-sheet)') ?? null;

/** The sheet directly beneath this one, skipping any already closing. */
function sheetBelow(sheet: HTMLDialogElement): HTMLDialogElement | undefined {
  return openSheets
    .slice(0, Math.max(0, openSheets.indexOf(sheet)))
    .findLast((open) => !open.dataset.closing && screenOf(open) === screenOf(sheet));
}

/**
 * Only the top sheet shows. One opened over another morphs out of it and later back into
 * it, so the sheets beneath wait unseen, mounted with their drafts, focus and scroll. The
 * lowest one's backdrop dims the page for them all.
 */
function markStack() {
  for (const sheet of openSheets) {
    const stack = openSheets.filter((open) => screenOf(open) === screenOf(sheet));
    sheet.toggleAttribute('data-stacked', stack[0] !== sheet);
    sheet.toggleAttribute('data-covered', stack.at(-1) !== sheet);
  }
}

function untrackSheet(sheet: HTMLDialogElement) {
  const index = openSheets.indexOf(sheet);
  if (index >= 0) openSheets.splice(index, 1);
}

/** Set by a close that knows no other sheet will follow, so the pill need not wait for one. */
let closeOutright = false;
let settling = false;

/**
 * Once the commit that took a sheet away is over, and unless another sheet opened in its
 * place, morph it back into the sheet beneath. The microtask runs before the next paint.
 */
function settleStack() {
  if (settling) return;
  settling = true;
  queueMicrotask(() => {
    settling = false;
    const outright = closeOutright;
    closeOutright = false;
    const top = openSheets.at(-1);
    const uncovered = top?.hasAttribute('data-covered');
    markStack();
    if (top && uncovered) {
      const copy = takeLeftSheet()?.copy;
      if (copy && !top.dataset.closing) sheetReturns.get(top)?.(copy);
      else copy?.remove();
    } else if (outright && !top) {
      leftSheet?.wait.finish();
    }
  });
}

function centreX(rect: DOMRect) {
  return rect.left + rect.width / 2;
}

// Auto margins stop centring a sheet while it is wider than the column it is
// returning to. Carry its centre and width on the same spring across columns.
function centreSheet(el: HTMLElement, centre: number, width: number) {
  el.style.left = `${(centre - width / 2).toFixed(2)}px`;
  el.style.right = 'auto';
}

/** Where a sheet opens from and closes into: the resting bottom dock. */
function measurePillOrigin() {
  const dock = document.querySelector<HTMLElement>('.pill-dock-stage .pill-dock');
  const dockRect = dock ? dock.getBoundingClientRect() : null;
  const width = dockRect && dockRect.width > 40 ? Math.round(dockRect.width) : 0;
  return {
    height: 54,
    width,
    centre: dockRect && width ? centreX(dockRect) : null,
  };
}

type SheetHeightBounds = {
  /** Resting CSS max-height the sheet settles to when a spring lets go. */
  restingMax: number;
  /** Tallest height allowed during a spring overshoot without going offscreen. */
  overshootCeiling: number;
};

/**
 * The tallest a sheet can stand at rest and the tallest it may temporarily reach during
 * a spring overshoot while staying on-screen. The spring aims at `restingMax` so nothing
 * snaps when inline styles are released, while `max-height` is temporarily raised to
 * `overshootCeiling` so max-height sheets keep their natural bounce.
 */
function measureSheetHeightBounds(dialog: HTMLDialogElement): SheetHeightBounds {
  const prevMaxHeight = dialog.style.maxHeight;
  if (prevMaxHeight) dialog.style.maxHeight = '';
  const resting = parseFloat(getComputedStyle(dialog).maxHeight);
  let restingMax: number;
  if (Number.isFinite(resting) && resting > 0) {
    restingMax = Math.max(120, resting);
  } else {
    const viewport = window.visualViewport;
    const zoomed = viewport ? viewport.scale > 1.05 : false;
    const vpHeight =
      viewport && !zoomed
        ? viewport.height
        : Math.max(window.innerHeight, document.documentElement.clientHeight);
    const keyboardOpen = dialog.dataset.keyboard === 'true';
    const bottomMargin = keyboardOpen ? 16 : 34;
    restingMax = Math.max(120, Math.round(vpHeight - bottomMargin));
  }
  const rectBottom = dialog.getBoundingClientRect().bottom;
  if (prevMaxHeight) dialog.style.maxHeight = prevMaxHeight;
  const vpTop = parseFloat(dialog.style.getPropertyValue('--viewport-top')) || 0;
  const keyboardOpen = dialog.dataset.keyboard === 'true';
  const minTopGap = keyboardOpen ? 2 : 4;
  const ceiling = sheetOvershootCeiling({
    restingMax,
    rectBottom,
    viewportTop: vpTop,
    minTopGap,
  });
  return {
    restingMax,
    // When the keyboard contracts a sheet mid-open, cap overshoot near restingMax so it
    // never shoots into the top of the screen before settling back down.
    overshootCeiling: keyboardOpen ? Math.min(ceiling, restingMax + 12) : ceiling,
  };
}

// Read the full destination even if the keyboard is still covering part of it.
function naturalSheetHeight(dialog: HTMLElement) {
  // Uncapping the body briefly removes its scroll range, even on a read.
  const body = dialog.querySelector<HTMLElement>('.pill-sheet-body');
  const scroll = body?.scrollTop ?? 0;
  // During opening, a grid can wrap into extra rows at the pill's width.
  // Measure at the final CSS width so the height is right when it lands.
  const { height, maxHeight, width, maxWidth } = dialog.style;
  dialog.style.width = '';
  dialog.style.maxWidth = '';
  dialog.style.height = '';
  dialog.style.maxHeight = 'none';
  const natural = dialog.getBoundingClientRect().height;
  dialog.style.width = width;
  dialog.style.maxWidth = maxWidth;
  dialog.style.height = height;
  dialog.style.maxHeight = maxHeight;
  if (body && scroll) body.scrollTop = scroll;
  return natural;
}

// Spring the remaining distance from rest. CSS moves the destination and the
// bottom edge together even if the viewport changes after this frame's tick.
function springSheetHeight(natural: number, offset: number, minimum = 54) {
  return `max(${minimum.toFixed(2)}px, min(var(--sheet-height-limit), ${natural.toFixed(2)}px) + ${offset.toFixed(2)}px)`;
}

function sheetViewportKey(dialog: HTMLDialogElement): string {
  return `${dialog.style.getPropertyValue('--viewport-height')}|${dialog.style.getPropertyValue('--viewport-top')}|${dialog.style.getPropertyValue('--viewport-bottom')}|${dialog.style.bottom}|${dialog.dataset.keyboard ?? ''}|${window.innerHeight}`;
}

const pillReturnTimers = new WeakMap<HTMLElement, number>();
const pillBumpSprings = new WeakMap<HTMLElement, { cancel: () => void }>();

function setPillDockReturning(active: boolean, { bump = true }: { bump?: boolean } = {}) {
  // The dock stays hidden while a sheet is still open beneath the one that closed.
  if (openSheets.length) active = false;
  const stages = document.querySelectorAll<HTMLElement>('.pill-dock-stage');
  stages.forEach((stage) => {
    const prev = pillReturnTimers.get(stage);
    if (prev !== undefined) {
      window.clearTimeout(prev);
      pillReturnTimers.delete(stage);
    }
    const dock = stage.querySelector<HTMLElement>('.pill-dock');
    if (dock) {
      pillBumpSprings.get(dock)?.cancel();
      pillBumpSprings.delete(dock);
      dock.style.transform = '';
    }
    if (!active || prefersReducedMotion()) {
      delete stage.dataset.returning;
      return;
    }
    delete stage.dataset.returning;
    void stage.offsetWidth;
    stage.dataset.returning = 'true';
    if (bump && dock) {
      const spring = runSpring({
        from: B2_SPRINGS.pill.from,
        to: 1,
        config: B2_SPRINGS.pill,
        precision: 0.0005,
        onUpdate: (scale) => {
          dock.style.transform = `scale(${scale.toFixed(4)})`;
        },
        onComplete: () => {
          pillBumpSprings.delete(dock);
          dock.style.transform = '';
        },
      });
      pillBumpSprings.set(dock, spring);
    }
    const id = window.setTimeout(() => {
      pillReturnTimers.delete(stage);
      if (stage.dataset.returning === 'true') delete stage.dataset.returning;
    }, 280);
    pillReturnTimers.set(stage, id);
  });
}

function isOnBackdrop(e: MouseEvent<HTMLDialogElement>) {
  if (e.target !== e.currentTarget) return false;
  const rect = e.currentTarget.getBoundingClientRect();
  return (
    e.clientX < rect.left ||
    e.clientX > rect.right ||
    e.clientY < rect.top ||
    e.clientY > rect.bottom
  );
}

function lockMorphSections(body: HTMLElement | null) {
  if (!body) return;
  for (const el of body.querySelectorAll<HTMLElement>('[data-morph-lock]')) {
    if (el.dataset.morphLocked === 'true') continue;
    const h = el.getBoundingClientRect().height;
    el.dataset.morphLocked = 'true';
    el.style.flex = '0 0 auto';
    el.style.height = `${h.toFixed(2)}px`;
  }
}

function unlockMorphSections(body: HTMLElement | null) {
  if (!body) return;
  for (const el of body.querySelectorAll<HTMLElement>('[data-morph-lock]')) {
    delete el.dataset.morphLocked;
    el.style.flex = '';
    el.style.height = '';
  }
}

// Native <details> reveals existing rows by toggling open. Ignore other
// attributes, including our own per-frame style writes.
const sheetRowChanges: MutationObserverInit = {
  childList: true,
  subtree: true,
  attributeFilter: ['open'],
};

// A responsive attachment first learns its width after the dialog opens or
// changes page. Retarget the spring on reflow, without observing the spring itself.
function observeSheetFit(
  dialog: HTMLDialogElement,
  body: HTMLElement | null,
  onFit: (height: number) => void,
) {
  const responsive = dialog.querySelectorAll('[data-fit-on-open]');
  const opening = dialog.dataset.morphing === 'true';
  if (!body || (!opening && !responsive.length)) return;
  const measure = () => {
    if (!dialog.open || dialog.dataset.closing) return;
    const { flex } = body.style;
    const { scrollTop } = body;
    if (opening) unlockMorphSections(body);
    // WebKit can reuse the flex body's pre-layout height after a score wraps.
    // Measure its intrinsic size and let the live viewport bound the spring.
    body.style.flex = 'none';
    onFit(naturalSheetHeight(dialog));
    if (opening) lockMorphSections(body);
    body.style.flex = flex;
    body.scrollTop = scrollTop;
  };
  const observer = new ResizeObserver(measure);
  for (const element of responsive) observer.observe(element);
  // A result or validation row can arrive before the opening spring lands.
  const rows = opening ? new MutationObserver(measure) : null;
  rows?.observe(dialog, sheetRowChanges);
  return () => {
    observer.disconnect();
    rows?.disconnect();
  };
}

/**
 * Spring a pill sheet's surface (height, width and top corners) back down into the
 * resting pill on the B2 close spring, then call `onFinish` once.
 * `trackDock` re-measures the pill every frame, for a dock that is still arriving.
 */
function runPillCloseMorph(
  el: HTMLElement,
  body: HTMLElement | null,
  {
    velocity = 0,
    trackDock = false,
    raised = 0,
    onLanding,
    onFinish,
  }: {
    /** Initial height velocity in px/s (negative shrinks). */
    velocity?: number;
    trackDock?: boolean;
    /** How far above its resting place the surface starts, in px. */
    raised?: number;
    /** Called once, when the surface is about to meet the pill (`SHEET_LANDING.gap`). */
    onLanding?: () => void;
    onFinish: () => void;
  },
): { cancel: () => void } {
  const rect = el.getBoundingClientRect();
  const startHeight = Math.max(54, rect.height);
  const startWidth = rect.width;
  let origin = measurePillOrigin();
  const targetHeightOf = () => 54;
  const targetRadiusOf = () => 27;
  const targetWidthOf = () => (origin.width > 0 ? origin.width : startWidth);
  const animateWidth = trackDock || Math.abs(targetWidthOf() - startWidth) > 1;
  const computedRadius = parseFloat(getComputedStyle(el).borderTopLeftRadius);
  const startRadius = Number.isFinite(computedRadius)
    ? Math.max(20, Math.min(27, computedRadius))
    : 24;

  // The content fades on the surface's own clock, so a slow frame never leaves the sheet
  // standing tall and empty. The body and wash start from wherever a pull-down drag faded them.
  const actions = el.querySelector<HTMLElement>('.pill-sheet-actions');
  const footer = el.querySelector<HTMLElement>(':scope > .pill-sheet-footer');
  const wash = el.querySelector<HTMLElement>(':scope > .pill-sheet-wash');
  const bodyOpacity = body ? parseFloat(getComputedStyle(body).opacity) : 1;
  const washOpacity = wash ? parseFloat(getComputedStyle(wash).opacity) : 1;
  let faded = 0;
  const fadeContent = (dt: number) => {
    if (faded === 1) return;
    faded = Math.min(1, faded + (dt * 1000) / SHEET_LANDING.contentOut);
    const eased = faded * faded * (3 - 2 * faded);
    for (const part of [body, footer])
      if (part) part.style.opacity = `${(bodyOpacity * (1 - eased)).toFixed(3)}`;
    if (wash) wash.style.opacity = `${(washOpacity * (1 - eased)).toFixed(3)}`;
    if (!actions) return;
    actions.style.opacity = `${(1 - eased).toFixed(3)}`;
    actions.style.transform = `translateX(${(SHEET_LANDING.contentShift * eased).toFixed(2)}px)`;
  };

  lockMorphSections(body);
  el.dataset.closing = 'true';
  el.style.transform = '';
  el.style.height = `${startHeight}px`;
  if (animateWidth) el.style.width = `${startWidth}px`;
  el.style.borderRadius = `${startRadius}px ${startRadius}px var(--pill-radius) var(--pill-radius)`;

  let h = startHeight;
  let vh = velocity;
  let r = startRadius;
  const initialSpan = Math.max(1, startHeight - targetHeightOf());
  let vr = velocity < 0 ? ((targetRadiusOf() - startRadius) / initialSpan) * -velocity : 0;
  let w = startWidth;
  let vw = 0;
  let x = centreX(rect);
  let vx = 0;
  // An interrupted open may have left the copy positioned by its left edge.
  const slide = !!el.style.left || (origin.centre !== null && Math.abs(x - origin.centre) > 1);
  // Changing to the closing styles releases any fixed video inset immediately.
  if (slide) centreSheet(el, x, w);
  let up = raised > 1 ? raised : 0;
  let vUp = 0;
  const restBottom = parseFloat(getComputedStyle(el).bottom) || 0;
  const place = () => {
    el.style.bottom = `${(restBottom + up).toFixed(2)}px`;
  };
  if (up) place();
  // As in the open morph: the first frame paints the start, and a late one (the page was
  // busy taking the sheet away) slows the spring rather than making it leap.
  let lastTime = 0;
  let frame = 0;
  let finished = false;
  let landing = false;

  const stop = () => {
    finished = true;
    el.removeEventListener('animationiteration', checkClock);
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    clearTimeout(fallback);
  };
  const finish = () => {
    if (finished) return;
    stop();
    onFinish();
  };

  // A busy page can take longer than one clock cycle to reach the dock. Only
  // give up if frames stop, even when JS timers are frozen along with them.
  let lastCheckedTime = 0;
  const checkClock = (event: AnimationEvent) => {
    if (event.target !== el || event.animationName !== 'pill-close-clock') return;
    if (lastTime === lastCheckedTime) finish();
    lastCheckedTime = lastTime;
  };
  el.addEventListener('animationiteration', checkClock);
  let fallback = setTimeout(finish, 640);

  const tick = (now: number) => {
    if (finished) return;
    clearTimeout(fallback);
    fallback = setTimeout(finish, 640);
    const dt = lastTime ? Math.min((now - lastTime) / 1000, 1 / 30) : 0;
    lastTime = now;
    fadeContent(dt);
    // The returning dock bumps, so its size stops being a guide once it shows.
    if (trackDock && !landing) origin = measurePillOrigin();
    const targetHeight = targetHeightOf();
    const targetRadius = targetRadiusOf();

    const nextH = stepSpring(h, targetHeight, vh, B2_SPRINGS.close, dt, 0.35);
    let heightDone = nextH.done;
    if (nextH.value <= targetHeight && nextH.velocity <= 0) {
      // Once the closing surface reaches the resting pill, land instead of stalling
      // underground while the spring rebounds back up to targetHeight.
      h = targetHeight;
      vh = 0;
      heightDone = true;
    } else {
      h = nextH.value;
      vh = nextH.velocity;
    }

    const nextR = stepSpring(r, targetRadius, vr, B2_SPRINGS.close, dt, 0.08);
    let radiusDone = nextR.done;
    if (
      (targetRadius >= startRadius && nextR.value >= targetRadius && nextR.velocity >= 0) ||
      (targetRadius < startRadius && nextR.value <= targetRadius && nextR.velocity <= 0)
    ) {
      r = targetRadius;
      vr = 0;
      radiusDone = true;
    } else {
      r = nextR.value;
      vr = nextR.velocity;
    }

    let horizontalDone = true;
    if (animateWidth) {
      const nextW = stepSpring(w, targetWidthOf(), vw, B2_SPRINGS.close, dt, 0.35);
      w = nextW.value;
      vw = nextW.velocity;
      horizontalDone = nextW.done;
    }

    if (slide) {
      const next = stepSpring(x, origin.centre ?? x, vx, B2_SPRINGS.close, dt, 0.35);
      x = next.value;
      vx = next.velocity;
      centreSheet(el, x, w);
      horizontalDone &&= next.done;
    }

    if (up) {
      const nextUp = stepSpring(up, 0, vUp, B2_SPRINGS.close, dt, 0.35);
      up = nextUp.done ? 0 : Math.max(0, nextUp.value);
      vUp = nextUp.velocity;
      place();
    }

    if (heightDone && horizontalDone && Math.abs(r - targetRadius) <= 0.5) {
      r = targetRadius;
      radiusDone = true;
    }

    const clampedH = Math.max(targetHeight, h);
    const clampedR = Math.max(22, Math.min(27, r));
    el.style.height = `${clampedH.toFixed(2)}px`;
    if (animateWidth) el.style.width = `${Math.max(54, w).toFixed(2)}px`;
    el.style.borderRadius = `${clampedR.toFixed(2)}px ${clampedR.toFixed(2)}px var(--pill-radius) var(--pill-radius)`;

    if (
      !landing &&
      Math.max(
        h - targetHeight,
        up,
        slide ? Math.abs(x - (origin.centre ?? x)) : 0,
        animateWidth ? Math.abs(w - targetWidthOf()) : 0,
      ) <= SHEET_LANDING.gap
    ) {
      landing = true;
      onLanding?.();
    }

    if (heightDone && radiusDone && horizontalDone && !up) {
      finish();
      return;
    }
    frame = requestAnimationFrame(tick);
  };

  frame = requestAnimationFrame(tick);
  return { cancel: stop };
}

/** How a sheet asked to close: read from it by the copy that plays the close. */
type SheetExit = { velocity: number; bump: boolean };
const sheetExits = new WeakMap<HTMLDialogElement, SheetExit>();

/** A second tap this soon after the first, on the same spot, belongs to it. */
const DOUBLE_TAP = { ms: 300, px: 16 };

/**
 * What is beneath a sheet takes taps as soon as it starts closing. A double tap on Save or ×
 * must not reach whatever the dock, or the sheet it was over, shows there, so a repeat on the
 * same spot is dropped. A tap anywhere else ends that: the next one is meant, even where the
 * first was (Add in the next sheet). A sheet that turns to another page of its own is the same:
 * Save can be where Done was. Only a tap is ever a repeat: a key, a screen reader or the app
 * pressing something here means it, and Safari puts a key's click in the middle of the button.
 */
export function ignoreDoubleTap() {
  if (lastInputWasKeyboard || !lastPointer) return;
  // Timed from the tap itself: a sheet that flashes before it closes, or a busy page, must not
  // stretch this over a tap that was meant.
  const { x, y, time } = lastPointer;
  const from = performance.now();
  const drop = (event: PointerEvent) => {
    const apart = Math.hypot(event.clientX - x, event.clientY - y);
    // With no press of its own since, it is the first tap's own click, if it comes at once.
    const since = lastPointer!.time > time ? lastPointer!.time - time : event.timeStamp - from;
    if (
      lastInputWasKeyboard ||
      event.detail === 0 ||
      apart > DOUBLE_TAP.px ||
      since > DOUBLE_TAP.ms
    ) {
      document.removeEventListener('click', drop, true);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  document.addEventListener('click', drop, true);
}

type SheetGhost = {
  /** The dialog this copy was taken from. */
  source: HTMLDialogElement;
  ghost: HTMLElement;
  ghostBody: HTMLElement | null;
  backdrop: HTMLElement;
  /** Show the dock again beneath the copy, and let waiting notifications into it. */
  land: (returnToPill: { bump: boolean }) => void;
  /** Take the copy and its backdrop away. */
  remove: () => void;
};

/**
 * Clone part of a sheet as it looks now. A list only needs the rows in view: the others
 * keep their height but not their contents, so leaving a long one of scores stays quick.
 */
function cloneAsSeen(part: HTMLElement): HTMLElement {
  const copy = part.cloneNode(false) as HTMLElement;
  const view = part.getBoundingClientRect();
  for (const child of part.childNodes) {
    if (!(child instanceof HTMLElement)) {
      copy.append(child.cloneNode(true));
      continue;
    }
    const rect = child.getBoundingClientRect();
    const seen = rect.bottom >= view.top && rect.top <= view.bottom;
    const node = child.cloneNode(seen) as HTMLElement;
    if (!seen) {
      node.style.boxSizing = 'border-box';
      node.style.height = `${rect.height}px`;
      node.style.flex = 'none';
    }
    // A clone keeps typed text, but not which option a select shows.
    const selects = child.querySelectorAll('select');
    node.querySelectorAll('select').forEach((select, index) => {
      select.selectedIndex = selects[index].selectedIndex;
    });
    copy.append(node);
  }
  return copy;
}

/** Keep the position of each rail, including the score editor’s vertical bar list. */
function scrolledRails(part: HTMLElement, copy: HTMLElement) {
  return [...part.children].flatMap((child, index) => {
    const twins = copy.children[index].querySelectorAll('*');
    if (!twins.length) return [];
    return [...child.querySelectorAll('*')].flatMap(({ scrollLeft, scrollTop }, at) =>
      scrollLeft || scrollTop ? [{ twin: twins[at], scrollLeft, scrollTop }] : [],
    );
  });
}

/**
 * A static, inert copy of an open sheet, drawn where the sheet was, above the page and
 * with its own backdrop, so the sheet can leave the top layer without vanishing.
 */
function copySheet(dialog: HTMLDialogElement): SheetGhost | null {
  const body = dialog.querySelector<HTMLElement>(':scope > .pill-sheet-body');
  const rect = dialog.getBoundingClientRect();
  if (rect.height < 1 || rect.width < 1) return null;
  const wasClosing = Boolean(dialog.dataset.closing);

  const ghost = document.createElement('div');
  for (const { name, value } of [...dialog.attributes]) {
    if (name === 'id' || name === 'tabindex' || name.startsWith('aria-')) continue;
    if (['data-morphing', 'data-dragging', 'data-covered'].includes(name)) continue;
    if (name === 'data-closing' && !wasClosing) continue;
    ghost.setAttribute(name, value);
  }
  ghost.setAttribute('open', '');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  ghost.classList.add('pill-sheet-ghost');
  // Pin the copy where the sheet was drawn; the dialog's own rules position it by its
  // bottom edge, which a top-layer dialog and a fixed div share.
  ghost.style.height = `${rect.height}px`;
  const rails: ReturnType<typeof scrolledRails> = [];
  for (const child of dialog.children) {
    // A previous sheet still fading out would come back at full opacity in the copy.
    if (child.classList.contains('pill-sheet-swap-out')) continue;
    const copy = cloneAsSeen(child as HTMLElement);
    rails.push(...scrolledRails(child as HTMLElement, copy));
    copy.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
    // A closing sheet must not load a second copy of an embedded player.
    copy.querySelectorAll('iframe').forEach((frame) => frame.remove());
    ghost.append(copy);
  }
  const ghostBody = ghost.querySelector<HTMLElement>('.pill-sheet-body');

  const backdrop = document.createElement('div');
  backdrop.className = 'pill-sheet-ghost-backdrop';
  backdrop.setAttribute('aria-hidden', 'true');
  // A sheet let go part-way through a pull has already let some of the page through.
  backdrop.style.opacity = wasClosing
    ? '0'
    : dialog.style.getPropertyValue('--sheet-backdrop') || '1';

  // The pill tokens (width, radius, bottom inset) live on the persistent app shell.
  (screenOf(dialog) ?? document.querySelector('.app-shell') ?? document.body).append(
    backdrop,
    ghost,
  );
  if (ghostBody && body) ghostBody.scrollTop = body.scrollTop;
  for (const { twin, scrollLeft, scrollTop } of rails) twin.scrollTo(scrollLeft, scrollTop);
  // Fresh elements replay their entrance animations (the bar's actions sliding in, and
  // so on). Skip each to its end so the copy starts exactly as the sheet looked.
  for (const animation of ghost.getAnimations({ subtree: true })) {
    if (animation instanceof CSSAnimation && animation.animationName === 'pill-close-clock') {
      continue;
    }
    try {
      animation.finish();
    } catch {
      animation.cancel(); // An endless animation (a spinner) has no end to skip to.
    }
  }

  copiesHidingDock.add(ghost);
  syncModalOpen();
  const showDock = () => {
    copiesHidingDock.delete(ghost);
    syncModalOpen();
  };
  return {
    source: dialog,
    ghost,
    ghostBody,
    backdrop,
    land: (returnToPill) => {
      if (ghost.dataset.landing) return;
      ghost.dataset.landing = 'true';
      setPillDockReturning(true, returnToPill);
      showDock();
    },
    remove: () => {
      ghost.remove();
      backdrop.remove();
      showDock();
    },
  };
}

/**
 * Play the close morph on a sheet's copy, from where it stands into the pill. Just before
 * the two meet, the dock comes back beneath the copy, which fades away over it.
 */
function closeSheetCopy(copy: SheetGhost, onFinish?: () => void): { cancel: () => void } {
  const { ghost, ghostBody, backdrop } = copy;
  const exit = sheetExits.get(copy.source);
  sheetExits.delete(copy.source);
  const reduced = prefersReducedMotion();
  const fade = backdrop.animate([{ opacity: backdrop.style.opacity || 1 }, { opacity: 0 }], {
    duration: reduced ? DUR_INSTANT : 220,
    easing: 'ease',
    fill: 'forwards',
  });

  let out: Animation | null = null;
  let fallback: ReturnType<typeof setTimeout> | undefined;
  const land = () => {
    if (out) return;
    copy.land({ bump: exit?.bump !== false });
    const done = () => {
      clearTimeout(fallback);
      copy.remove();
      onFinish?.();
    };
    const duration = reduced ? DUR_INSTANT : SHEET_LANDING.fade;
    out = ghost.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration,
      easing: reduced ? 'ease' : SHEET_LANDING.ease,
      fill: 'forwards',
    });
    out.onfinish = done;
    fallback = setTimeout(done, duration + 80);
  };
  const cancel = () => {
    clearTimeout(fallback);
    if (out) out.onfinish = null;
    out?.cancel();
    fade.cancel();
  };

  if (reduced) {
    land();
    return { cancel };
  }

  const { bottom } = ghost.getBoundingClientRect();
  // Held up by a keyboard that is now leaving: come down to rest while closing. The copy
  // took the sheet's own measure of the space above it, which nothing updates any more.
  delete ghost.dataset.keyboard;
  ghost.style.removeProperty('--viewport-bottom');
  const morph = runPillCloseMorph(ghost, ghostBody, {
    velocity: exit?.velocity,
    trackDock: true,
    raised: ghost.getBoundingClientRect().bottom - bottom,
    onLanding: land,
    onFinish: land,
  });
  return {
    cancel: () => {
      morph.cancel();
      cancel();
    },
  };
}

/**
 * Finish closing a sheet whose page is being replaced. A copy of the dialog takes its
 * place above the incoming page and plays the same close morph into the new page's pill.
 */
function closeDetachedPillSheet(dialog: HTMLDialogElement) {
  const copy = copySheet(dialog);
  if (copy) closeSheetCopy(copy);
}

/**
 * A sheet that left while still open, waiting for the next sheet to morph out of it.
 * `closing` is set once nothing claimed it in time and it began closing into the pill.
 */
let leftSheet: {
  copy: SheetGhost;
  wait: Animation;
  closing: { cancel: () => void } | null;
} | null = null;

/**
 * Hold a sheet that was taken away while open (its owner showed another sheet instead)
 * as a copy for the next sheet to morph from. If none opens within the claim window, the
 * copy closes into the pill as an ordinary close would. The wait runs on the animation
 * clock, which keeps going where timers are paused.
 */
function leaveSheetForNext(dialog: HTMLDialogElement) {
  dropLeftSheet();
  const copy = copySheet(dialog);
  if (!copy) return;
  copy.ghost.dataset.left = 'true';
  const wait = copy.ghost.animate([{ opacity: 1 }, { opacity: 1 }], {
    duration: SHEET_SWAP.claimWindow,
  });
  const left = { copy, wait, closing: null as { cancel: () => void } | null };
  leftSheet = left;
  wait.onfinish = () => {
    if (leftSheet !== left) return;
    left.closing = closeSheetCopy(copy, () => {
      if (leftSheet === left) leftSheet = null;
    });
  };
}

/** Take the waiting copy, if any, so that it no longer closes by itself. */
function takeLeftSheet() {
  const left = leftSheet;
  if (!left) return null;
  leftSheet = null;
  left.wait.onfinish = null;
  left.wait.cancel();
  return left;
}

/** Close a waiting copy straight away (another copy replaces it). */
function dropLeftSheet() {
  const left = takeLeftSheet();
  if (left && !left.closing) closeSheetCopy(left.copy);
}

/** What had focus when each sheet opened, for a sheet above that closes along with it. */
const sheetOpeners = new WeakMap<Element, Element>();

/** Where a sheet that replaced another started, for an open that runs again at once. */
const swapStarts = new WeakMap<HTMLDialogElement, DOMRect>();

/**
 * The copy of the sheet the opening dialog replaces, if one is waiting. A dialog never
 * morphs from its own copy before that starts closing: it comes from its open running again
 * at once (React's development remount), so the copy just goes and `'again'` says to carry on.
 */
function claimLeftSheet(
  dialog: HTMLDialogElement,
): { copy: SheetGhost; closing: boolean } | 'again' | null {
  const left = takeLeftSheet();
  if (!left) return null;
  left.closing?.cancel();
  if (left.copy.source === dialog && !left.closing) {
    left.copy.remove();
    return 'again';
  }
  return { copy: left.copy, closing: Boolean(left.closing) };
}

/** Text of a sheet's visible title or subtitle, to tell whether it changed. */
function headText(root: ParentNode, selector: string): string | null {
  return root.querySelector(`.pill-sheet-head ${selector}`)?.textContent ?? null;
}

/**
 * Move a claimed copy's content into the dialog that replaces it and cross over: the old
 * body (pinned to the sheet's top edge) and actions (pinned to the bar) fade out while the
 * new ones fade in a moment later. A title or subtitle that reads the same is held still.
 * The cross-fade waits, on its first frame, for the returned function: the browser may be
 * busy laying out the new sheet, and a fade already running would be over once it paints.
 */
function swapSheetContent(
  dialog: HTMLDialogElement,
  body: HTMLElement | null,
  { copy, closing }: { copy: SheetGhost; closing: boolean },
): () => void {
  const reduced = prefersReducedMotion();
  const outDuration = reduced ? DUR_INSTANT : SHEET_SWAP.out;
  const inDelay = reduced ? 0 : SHEET_SWAP.inDelay;
  const inDuration = reduced ? DUR_INSTANT + 40 : SHEET_SWAP.in;
  const ghostRect = copy.ghost.getBoundingClientRect();
  const oldBody = copy.ghostBody;
  const oldFooter = copy.ghost.querySelector<HTMLElement>(':scope > .pill-sheet-footer');
  const oldBar = copy.ghost.querySelector<HTMLElement>('.pill-sheet-bar');
  const oldWash = copy.ghost.querySelector<HTMLElement>(':scope > .pill-sheet-wash');
  const held = (['h2', '.pill-sheet-subtitle'] as const).filter((selector) => {
    const before = oldBody ? headText(oldBody, selector) : null;
    return before !== null && before === (body ? headText(body, selector) : null);
  });

  // Each layer keeps the old sheet's classes, so its sheet-specific styles still apply.
  // The body rides the top edge and is clipped at the new bar's hairline; the actions
  // keep their width, anchored right, so they never reflow as the sheet narrows.
  const barHeight = dialog.querySelector<HTMLElement>('.pill-sheet-bar')?.offsetHeight ?? 54;
  const layer = (part: HTMLElement, edge: 'top' | 'footer' | 'bottom') => {
    const rect = part.getBoundingClientRect();
    const scrollTop = part.scrollTop;
    const rails = [...part.querySelectorAll('*')].flatMap((rail) =>
      rail.scrollLeft || rail.scrollTop
        ? [{ rail, left: rail.scrollLeft, top: rail.scrollTop }]
        : [],
    );
    const wrap = document.createElement('div');
    wrap.className = copy.ghost.className.replace('pill-sheet-ghost', 'pill-sheet-swap-out');
    wrap.setAttribute('aria-hidden', 'true');
    wrap.inert = true;
    // Sheet-specific size rules (the score preview's and editor's) must not crop the layer.
    wrap.style.maxWidth = 'none';
    wrap.style.height = 'auto';
    if (edge === 'top') {
      wrap.style.top = '0';
      wrap.style.bottom = `${barHeight}px`;
      // Sheets are centred, so centring the old width leaves its content where it stood.
      part.style.width = `${rect.width}px`;
      part.style.marginInline = `calc(50% - ${rect.width / 2}px)`;
    } else {
      // Clipped at the × divider, so outgoing actions never slide over the ×.
      wrap.style.left =
        edge === 'footer'
          ? '0'
          : `${dialog.querySelector<HTMLElement>('.pill-sheet-dismiss')?.offsetWidth ?? 54}px`;
      wrap.style.bottom = edge === 'footer' ? `${barHeight}px` : '0';
      wrap.style.height = `${rect.height}px`;
      part.style.position = 'absolute';
      part.style.right = '0';
      part.style.width = `${rect.width}px`;
    }
    part.style.height = `${rect.height}px`;
    part.style.flex = 'none';
    wrap.append(part);
    dialog.append(wrap);
    // Moving it put everything inside back to its start.
    part.scrollTop = scrollTop;
    for (const { rail, left, top } of rails) rail.scrollTo(left, top);
    return wrap;
  };
  const layers: HTMLElement[] = [];
  // A copy already closing has faded its content: only the new content needs to arrive.
  if (!closing && oldWash && ghostRect.height > 0) {
    oldWash.classList.add('pill-sheet-swap-out');
    oldWash.setAttribute('aria-hidden', 'true');
    oldWash.inert = true;
    dialog.prepend(oldWash);
    layers.push(oldWash);
  }
  if (!closing && oldBody && ghostRect.height > 0) {
    for (const selector of held) {
      const node = oldBody.querySelector<HTMLElement>(`.pill-sheet-head ${selector}`);
      if (node) node.style.visibility = 'hidden';
    }
    layers.push(layer(oldBody, 'top'));
  }
  if (!closing && oldFooter) layers.push(layer(oldFooter, 'footer'));
  // Fit any PillActionGroup in the incoming dialog before measuring targetHeroW so swaps
  // morph to the button's true resting width rather than an unfitted width.
  dialog.dispatchEvent(new CustomEvent('pillsheet:fit'));

  // Carry the rightmost pill CTA smoothly across sheet swaps when both share a tone:
  // hide the outgoing copy's hero so the incoming one springs cleanly from its old width,
  // cross-fade its label in place, and emerge any newly added cradled sibling out from behind it.
  const heroSelector =
    '.pill-action-group > .pill-hero:last-child, .pill-sheet-actions > .pill-hero:last-child';
  const oldHero = !closing && !reduced ? oldBar?.querySelector<HTMLElement>(heroSelector) : null;
  const newHero =
    !closing && !reduced
      ? dialog.querySelector<HTMLElement>(`:scope > .pill-sheet-bar ${heroSelector}`)
      : null;
  const carryHero = Boolean(
    oldHero && newHero && oldHero.dataset.tone && oldHero.dataset.tone === newHero.dataset.tone,
  );
  const oldHeroWidth = carryHero && oldHero ? oldHero.getBoundingClientRect().width : 0;
  const oldHadCradle = Boolean(
    oldBar?.querySelector('.pill-action-group > .pill-hero:has(+ .pill-hero:last-child)'),
  );
  const newGroup = dialog.querySelector<HTMLElement>(':scope > .pill-sheet-bar .pill-action-group');
  const newCradle = carryHero
    ? dialog.querySelector<HTMLElement>(
        ':scope > .pill-sheet-bar .pill-action-group > .pill-hero:has(+ .pill-hero:last-child)',
      )
    : null;
  const oldHeroBody =
    carryHero && oldHero
      ? ((oldHero.querySelector<HTMLElement>(':scope > .pill-hero-body')?.cloneNode(true) as
          HTMLElement | null | undefined) ?? null)
      : null;
  const newHeroBody =
    carryHero && newHero ? newHero.querySelector<HTMLElement>(':scope > .pill-hero-body') : null;
  const heroLabelChanged = Boolean(
    oldHeroBody && newHeroBody && oldHeroBody.innerHTML !== newHeroBody.innerHTML,
  );

  if (!closing && oldBar) {
    oldBar
      .querySelector<HTMLElement>('.pill-sheet-dismiss')
      ?.style.setProperty('visibility', 'hidden');
    if (carryHero && oldHero) oldHero.style.visibility = 'hidden';
    layers.push(layer(oldBar, 'bottom'));
  }
  copy.remove();

  const fades = layers.map((wrap) => {
    const fade = wrap.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: outDuration,
      easing: SHEET_SWAP.outEase,
      fill: 'forwards',
    });
    fade.onfinish = () => wrap.remove();
    return fade;
  });

  const incoming: Element[] = [];
  if (body) {
    for (const child of body.children) {
      if (child.classList.contains('pill-sheet-head') && held.length) {
        for (const part of child.children) {
          if (!held.some((selector) => part.matches(selector))) incoming.push(part);
        }
      } else {
        incoming.push(child);
      }
    }
  }
  incoming.push(
    ...dialog.querySelectorAll(':scope > .pill-sheet-wash, :scope > .pill-sheet-footer'),
  );
  const actionsEl = dialog.querySelector<HTMLElement>(
    ':scope > .pill-sheet-bar > .pill-sheet-actions',
  );
  let swapOutBody: HTMLElement | null = null;
  if (actionsEl) {
    if (carryHero && newHero) {
      for (const child of actionsEl.children) {
        if (child === newHero || child === newGroup) continue;
        incoming.push(child);
      }
      if (heroLabelChanged && oldHeroBody && newHeroBody && newHero.dataset.succeeded !== 'true') {
        const labelOutMs = Math.min(75, Math.round(outDuration * 0.45));
        const labelInDelay = Math.min(55, Math.round(labelOutMs * 0.7));
        swapOutBody = oldHeroBody;
        swapOutBody.className = 'pill-hero-swap-out';
        swapOutBody.setAttribute('aria-hidden', 'true');
        newHero.append(swapOutBody);
        const labelOut = swapOutBody.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: labelOutMs,
          easing: SHEET_SWAP.outEase,
          fill: 'forwards',
        });
        labelOut.onfinish = () => swapOutBody?.remove();
        fades.push(labelOut);
        // Animate the body's children rather than .pill-hero-body itself so a late
        // `data-succeeded="true"` CSS rule (`.pill-hero-body { opacity: 0 }`) always wins.
        const bodyParts = newHeroBody.children.length ? [...newHeroBody.children] : [newHeroBody];
        for (const part of bodyParts) {
          fades.push(
            part.animate([{ opacity: 0 }, { opacity: 1 }], {
              duration: inDuration,
              delay: labelInDelay,
              easing: SHEET_SWAP.inEase,
              fill: 'backwards',
            }),
          );
        }
      }
      if (newGroup) {
        for (const child of newGroup.children) {
          if (child === newHero) continue;
          if (child === newCradle && !oldHadCradle) continue;
          incoming.push(child);
        }
      }
    } else {
      incoming.push(actionsEl);
    }
  }
  for (const element of incoming) {
    fades.push(
      element.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: inDuration,
        delay: inDelay,
        easing: SHEET_SWAP.inEase,
        fill: 'backwards',
      }),
    );
  }
  // Pre-measure and lock starting widths synchronously BEFORE first paint so the incoming
  // pill never paints one frame at its final width before snapping back to oldHeroWidth.
  // When shrinking into a busy rail, offset the left margin by the excess width so
  // `justify-content: safe flex-end` never trips and the right edge stays pinned.
  const targetHeroW = carryHero && newHero ? newHero.getBoundingClientRect().width : 0;
  const morphHeroWidth = Boolean(
    carryHero && newHero && oldHeroWidth > 10 && Math.abs(targetHeroW - oldHeroWidth) >= 2,
  );
  const pinTarget = morphHeroWidth ? (newGroup ?? newHero) : null;
  const basePinMarginLeft = pinTarget ? parseFloat(getComputedStyle(pinTarget).marginLeft) || 0 : 0;
  const applyHeroWidth = (w: number) => {
    if (!newHero) return;
    const clamped = Math.max(36, w);
    newHero.style.width = `${clamped.toFixed(2)}px`;
    if (pinTarget) {
      const excess = targetHeroW - clamped;
      pinTarget.style.marginLeft =
        excess < -0.2 ? `${(basePinMarginLeft + excess).toFixed(2)}px` : '';
    }
  };
  const clearHeroMorph = () => {
    if (!newHero) return;
    newHero.style.width = '';
    newHero.style.minWidth = '';
    delete newHero.dataset.swapMorph;
    if (pinTarget) pinTarget.style.marginLeft = '';
  };
  if (morphHeroWidth && newHero) {
    newHero.dataset.swapMorph = 'true';
    newHero.style.minWidth = '0px';
    applyHeroWidth(oldHeroWidth);
  }
  const emergeCradle = Boolean(carryHero && newCradle && !oldHadCradle);
  let targetCradleW = 0;
  let cradlePadL = 0;
  let cradlePadR = 0;
  if (emergeCradle && newCradle) {
    targetCradleW = newCradle.getBoundingClientRect().width;
    if (targetCradleW > 10) {
      const cs = getComputedStyle(newCradle);
      cradlePadL = parseFloat(cs.paddingLeft) || 0;
      cradlePadR = parseFloat(cs.paddingRight) || 0;
      newCradle.dataset.swapMorph = 'true';
      newCradle.style.width = '0px';
      newCradle.style.minWidth = '0px';
      newCradle.style.paddingLeft = '0px';
      newCradle.style.paddingRight = '0px';
      newCradle.style.opacity = '0';
      newCradle.style.overflow = 'hidden';
    }
  }

  for (const fade of fades) fade.pause();
  const swapSprings: { cancel: () => void }[] = [];
  return () => {
    for (const fade of fades) fade.play();
    if (morphHeroWidth && newHero) {
      const heroSpring = runSpring({
        from: oldHeroWidth,
        to: targetHeroW,
        config: B2_SPRINGS.open,
        precision: 0.25,
        onUpdate: (v) => {
          if (newHero.dataset.succeeded === 'true') {
            heroSpring.cancel();
            if (pinTarget) pinTarget.style.marginLeft = '';
            delete newHero.dataset.swapMorph;
            return;
          }
          applyHeroWidth(v);
        },
        onComplete: () => {
          clearHeroMorph();
          dialog.dispatchEvent(new CustomEvent('pillsheet:fit'));
        },
      });
      swapSprings.push(heroSpring);
    }
    if (emergeCradle && newCradle && targetCradleW > 10) {
      swapSprings.push(
        runSpring({
          from: 0,
          to: targetCradleW,
          config: B2_SPRINGS.open,
          precision: 0.25,
          onUpdate: (v) => {
            const c = Math.max(0, v);
            const r = Math.min(1, c / Math.max(1, targetCradleW));
            newCradle.style.width = `${c.toFixed(2)}px`;
            newCradle.style.paddingLeft = `${(cradlePadL * r).toFixed(2)}px`;
            newCradle.style.paddingRight = `${(cradlePadR * r).toFixed(2)}px`;
            newCradle.style.opacity = `${Math.min(1, r * 1.35).toFixed(3)}`;
          },
          onComplete: () => {
            newCradle.style.width = '';
            newCradle.style.minWidth = '';
            newCradle.style.paddingLeft = '';
            newCradle.style.paddingRight = '';
            newCradle.style.opacity = '';
            newCradle.style.overflow = '';
            delete newCradle.dataset.swapMorph;
            dialog.dispatchEvent(new CustomEvent('pillsheet:fit'));
          },
        }),
      );
    }
    // Safety: a layer never outlives the cross-fade, whatever happens to the animation.
    setTimeout(() => {
      layers.forEach((wrap) => wrap.remove());
      swapOutBody?.remove();
      swapSprings.forEach((s) => s.cancel());
      if (morphHeroWidth && newHero && !newHero.dataset.widthMorphing) clearHeroMorph();
      else if (pinTarget) pinTarget.style.marginLeft = '';
      if (emergeCradle && newCradle) {
        newCradle.style.width = '';
        newCradle.style.minWidth = '';
        newCradle.style.paddingLeft = '';
        newCradle.style.paddingRight = '';
        newCradle.style.opacity = '';
        newCradle.style.overflow = '';
        delete newCradle.dataset.swapMorph;
      }
      if (dialog.open && !dialog.dataset.closing) {
        dialog.dispatchEvent(new CustomEvent('pillsheet:fit'));
      }
    }, outDuration + 480);
  };
}

// Decide once, before the keyboard glide. Anchor an already open sheet
// only if the heading, two fields and action bar will still have room.
function anchorSheetForKeyboard(sheet: HTMLElement, height: number) {
  sheet.style.removeProperty('--sheet-rest-top');
  sheet.style.removeProperty('--sheet-release-height');
  if (sheet.dataset.dragging || sheet.style.height) return;
  const { top } = sheet.getBoundingClientRect();
  if (top <= 20 || height - 8 - top < 340) return;
  sheet.style.setProperty('--sheet-rest-top', `${top}px`);

  return () => {
    // A rotation or taller keyboard may have already pushed the sheet
    // above its anchor. Start the release from the visible position.
    const visibleTop = Math.max(20, sheet.getBoundingClientRect().top);
    sheet.style.setProperty('--sheet-rest-top', `${Math.min(top, visibleTop)}px`);
    sheet.style.setProperty('--sheet-release-height', `${naturalSheetHeight(sheet)}px`);
  };
}

type HeightSpring = { cancel: () => void; velocity?: number };

function useDialogLifecycle({
  open,
  onBeforeDismiss,
  onClose,
  initialFocus,
  bodyRef,
  heightSpringRef,
}: {
  open: boolean;
  onBeforeDismiss?: () => boolean;
  onClose: () => void;
  initialFocus?: string;
  bodyRef: RefObject<HTMLDivElement | null>;
  heightSpringRef: RefObject<HeightSpring | null>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const onCloseRef = useRef(onClose);
  const dismissGuard = useRef(onBeforeDismiss);
  useEffect(() => {
    dismissGuard.current = onBeforeDismiss;
  }, [onBeforeDismiss]);
  const previousFocusRef = useRef<Element | null>(null);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeReleaseRef = useRef<(() => void) | null>(null);
  const stopOpenMorphRef = useRef<(() => void) | null>(null);
  const clearOpenMorphRef = useRef<(() => void) | null>(null);
  const stopHeightSpring = useCallback(() => {
    heightSpringRef.current?.cancel();
    heightSpringRef.current = null;
  }, [heightSpringRef]);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  const keyboardInteractions = useVisualViewport(ref, anchorSheetForKeyboard);

  const requestClose = useCallback(
    (options?: PillSheetCloseOptions) => {
      if (closingRef.current) return;
      const d = ref.current;

      // The owner takes the sheet away now, and a copy plays the close (see the open effect's
      // cleanup). A modal dialog makes the page inert for as long as it is open, so holding it
      // for its own animation would swallow the next tap.
      const leave = () => {
        closingRef.current = false;
        onCloseRef.current();
        options?.onAfterClose?.();
      };
      if (!d?.open) {
        leave();
        return;
      }
      if (options?.swap || d.hasAttribute('data-covered')) {
        if (options?.swap !== true) closeOutright = true;
        leave();
        return;
      }

      closingRef.current = true;
      // Release editing as the close starts, so the sheet can meet the resting dock.
      if (d.contains(document.activeElement) && isTextEntryElement(document.activeElement))
        d.focus({ preventScroll: true });
      stopHeightSpring();
      // Stop any running open spring without clearing inline height/radius/opacity so
      // closing from a pull-down drag, snap-back, or mid-open morph continues seamlessly.
      stopOpenMorphRef.current?.();

      const startClose = () => {
        closeTimerRef.current = null;
        if (d.open && !sheetBelow(d)) {
          closeOutright = true;
          sheetExits.set(d, {
            // Feed downward swipe velocity (px/ms) into the height-shrinking close spring (px/s).
            velocity: -Math.min(3200, Math.max(0, (options?.initialVelocityPxMs ?? 0) * 1000)),
            bump: options?.bump !== false,
          });
        }
        leave();
      };

      const flashDelay = prefersReducedMotion() ? 0 : (options?.flashDelayMs ?? 0);
      if (flashDelay > 0) {
        // Lock the sheet's controls immediately while the primary tick circle holds, so a
        // double-tap cannot hit a secondary/danger button sliding underneath as Save shrinks.
        d.dataset.flashing = 'true';
        ignoreDoubleTap();
        const block = (event: Event) => {
          event.preventDefault();
          event.stopImmediatePropagation();
        };
        const blockedEvents = ['pointerdown', 'pointerup', 'click', 'keydown', 'submit'] as const;
        for (const type of blockedEvents) d.addEventListener(type, block, true);
        const release = () => {
          delete d.dataset.flashing;
          for (const type of blockedEvents) d.removeEventListener(type, block, true);
        };
        closeReleaseRef.current = release;
        closeTimerRef.current = setTimeout(() => {
          release();
          closeReleaseRef.current = null;
          startClose();
        }, flashDelay);
      } else {
        startClose();
      }
    },
    [stopHeightSpring],
  );

  useEffect(() => {
    ensureInputModalityTracker();
  }, []);

  // Read only as the sheet opens. A later change (what was saved often decides it) must not
  // open the sheet again, which would also cancel a close already under way.
  const initialFocusRef = useRef(initialFocus);
  useLayoutEffect(() => {
    initialFocusRef.current = initialFocus;
  }, [initialFocus]);

  useLayoutEffect(() => {
    if (!open) return;
    const initialFocus = initialFocusRef.current;
    ensureInputModalityTracker();
    setPillDockReturning(false);
    closingRef.current = false;
    const d = ref.current;
    const body = bodyRef.current;
    // Measure the resting pill before showModal hides the dock.
    const origin = measurePillOrigin();
    previousFocusRef.current = document.activeElement;
    if (d && previousFocusRef.current) sheetOpeners.set(d, previousFocusRef.current);
    const openedPath = window.location.pathname;
    lockBodyScroll();
    if (d && !d.open) {
      // Otherwise showModal may focus the first field (e.g. the score name)
      // before we hand focus to the requested control, flashing the keyboard.
      d.autofocus = Boolean(initialFocus);
      d.showModal();
    }
    // Fit action groups & record resting hero widths once the dialog is laid out,
    // before swapSheetContent or morphOpen reads target geometry.
    d?.dispatchEvent(new CustomEvent('pillsheet:fit'));
    // Opening in place of a sheet that just left, or over one still open: morph out of it
    // instead of the pill. The cross-fade already running carries on if this open runs again
    // at once.
    let claimed = d ? claimLeftSheet(d) : null;
    if (d) {
      untrackSheet(d);
      openSheets.push(d);
      const below = sheetBelow(d);
      const copy = !claimed && below ? copySheet(below) : null;
      if (copy) claimed = { copy, closing: false };
      markStack();
    }
    let replacedRect: DOMRect | null = null;
    let startFade: (() => void) | null = null;
    if (d && claimed && claimed !== 'again') {
      replacedRect = claimed.copy.ghost.getBoundingClientRect();
      swapStarts.set(d, replacedRect);
      d.dataset.swap = 'true';
      startFade = swapSheetContent(d, body, claimed);
    } else if (d && claimed === 'again' && swapStarts.has(d)) {
      replacedRect = swapStarts.get(d) ?? null;
      swapStarts.delete(d);
    } else if (d) {
      swapStarts.delete(d);
      delete d.dataset.swap;
    }

    // Focus a text field right away, so iOS Safari begins raising the keyboard during the
    // open spring rather than after it finishes. Any other control inside the body waits for
    // the sheet to land (the dialog holds focus until then): iOS Safari scrolls a focused
    // control into view while the sheet is still growing, which jolted the spring.
    let landingFocus: HTMLElement | null = null;
    if (initialFocus) {
      const target =
        initialFocus === '.pill-sheet-dismiss' && !lastInputWasKeyboard
          ? null
          : (d?.querySelector<HTMLElement>(initialFocus) ?? null);
      if (target && isTextEntryElement(target)) {
        focusInPlace(target);
      } else if (target?.closest('.pill-sheet-body, .pill-sheet-footer')) {
        landingFocus = target;
        d?.focus({ preventScroll: true });
      } else if (target) {
        target.focus({ preventScroll: true });
      } else {
        d?.focus({ preventScroll: true });
      }
    }

    const releaseScroll = body && holdSheetOpening(body);

    let openFrame = 0;
    let stopFit: (() => void) | undefined;
    let openFallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let openNaturalHeight = 0;
    let slideOnly = false;
    const stopOpenMorph = (reason?: 'drag') => {
      slideOnly = reason === 'drag' && !!openFrame && !!d?.style.left;
      releaseScroll?.();
      stopFit?.();
      if (openFrame && !slideOnly) {
        cancelAnimationFrame(openFrame);
        openFrame = 0;
      }
      if (openFallbackTimer && !slideOnly) {
        clearTimeout(openFallbackTimer);
        openFallbackTimer = null;
      }
      if (d) delete d.dataset.morphing;
      startFade?.();
      startFade = null;
    };
    const clearHorizontal = () => {
      if (d) {
        d.style.width = '';
        d.style.maxWidth = '';
        d.style.left = '';
        d.style.right = '';
      }
      if (body) {
        body.style.width = '';
        body.style.alignSelf = '';
      }
    };
    const clearMorph = () => {
      stopOpenMorph();
      clearHorizontal();
      if (d) {
        d.style.transition = '';
        d.style.height = '';
        d.style.maxHeight = '';
        d.style.bottom = '';
        d.style.borderRadius = '';
      }
      if (body) {
        unlockMorphSections(body);
        body.style.transition = '';
        body.style.opacity = '';
        body.style.transform = '';
      }
    };
    stopOpenMorphRef.current = stopOpenMorph;
    clearOpenMorphRef.current = clearMorph;

    // The sheet has landed: hand focus to a control that waited for it, unless the person
    // has already moved on, and bring it into view if it sits below the fold (a running
    // order's current song) without moving a sheet whose control already shows.
    const land = () => {
      if (slideOnly) {
        stopOpenMorph();
        clearHorizontal();
        return;
      }
      clearMorph();
      const target = landingFocus;
      landingFocus = null;
      if (!d?.open || d.dataset.closing) return;
      d.dispatchEvent(new CustomEvent('pillsheet:landed'));
      if (target && document.activeElement === d) {
        // Safari rings what a tap led to as if a key had. The ring would look like a warning.
        if (!lastInputWasKeyboard) {
          const unmark = () => delete target.dataset.pointerFocus;
          target.dataset.pointerFocus = 'true';
          target.addEventListener('blur', unmark, { once: true });
          target.addEventListener('keydown', unmark, { once: true });
        }
        target.focus({ preventScroll: true });
        if (body?.contains(target)) revealLandedFocus(body, target);
      } else if (
        body &&
        isTextEntryElement(document.activeElement) &&
        body.contains(document.activeElement)
      ) {
        revealFocusedSheetField(body);
      }
    };

    const morphOpen = (replacedRect: DOMRect | null) => {
      if (!d) return;
      if (prefersReducedMotion()) {
        // A replacing sheet cross-fades its content instead of fading the whole sheet in.
        if (!replacedRect) d.dataset.morphing = 'reduced';
        startFade?.();
        startFade = null;
        openFallbackTimer = setTimeout(land, DUR_INSTANT);
      } else {
        const targetRect = d.getBoundingClientRect();
        let naturalHeight = targetRect.height;
        openNaturalHeight = naturalHeight;
        let bounds = measureSheetHeightBounds(d);
        let boundsKey = sheetViewportKey(d);
        const targetWidth = Math.round(targetRect.width);
        const startHeight = replacedRect ? replacedRect.height : origin.height;
        const startWidth = replacedRect
          ? replacedRect.width
          : origin.width > 0
            ? origin.width
            : targetWidth;
        const animateWidth = Math.abs(targetWidth - startWidth) > 1;
        const targetX = centreX(targetRect);
        let x = replacedRect ? centreX(replacedRect) : (origin.centre ?? targetX);
        let vx = 0;
        const slide = Math.abs(x - targetX) > 1;
        const heightChanged = Math.abs(naturalHeight - startHeight) > 4;
        // A sheet replaced while a keyboard still held it up starts from there too.
        const restBottom = parseFloat(getComputedStyle(d).bottom) || 0;
        let raised = replacedRect ? targetRect.bottom - replacedRect.bottom : 0;
        if (Math.abs(raised) < 1) raised = 0;

        // A replacing sheet always springs, however little its height changes.
        if (replacedRect || heightChanged || animateWidth || slide) {
          const startRadius = replacedRect ? 24 : 27;
          const targetRadius = 24;
          lockMorphSections(body);
          d.dataset.morphing = 'true';
          if (raised) d.style.bottom = `${restBottom + raised}px`;
          // Laid out once at its final width, and only revealed as the sheet reaches it.
          if (body && replacedRect && animateWidth) {
            body.style.width = `${body.getBoundingClientRect().width}px`;
            body.style.alignSelf = 'center';
          }
          d.style.height = `${startHeight}px`;
          d.style.maxHeight = 'var(--sheet-spring-height)';
          if (animateWidth) {
            d.style.width = `${startWidth}px`;
            d.style.maxWidth = 'none';
          }
          if (slide) centreSheet(d, x, startWidth);
          d.style.borderRadius = `${startRadius}px ${startRadius}px var(--pill-radius) var(--pill-radius)`;
          // Keep a focused field in layout coordinates as its window grows.
          // A replacing sheet already cross-fades its content in place.
          const liftBody = body && !replacedRect && !isTextEntryElement(document.activeElement);
          if (liftBody) {
            body.style.transform = 'translateY(10px) scale(0.984)';
          }

          let h = startHeight;
          let vh = 0;
          // A sheet replaced by one of nearly the same height would barely move, so the
          // spring aims past it first: its target starts SHEET_SWAP.minSwing away and glides
          // back on its own critically damped spring. The sheet chases it and settles with
          // the same bounce as a bigger change, without any jump in position or speed.
          let lift = 0;
          let vLift = 0;
          if (replacedRect) {
            const target = Math.min(naturalHeight, bounds.restingMax);
            const delta = target - startHeight;
            if (Math.abs(delta) < SHEET_SWAP.minSwing) {
              const roomToGrow = target + SHEET_SWAP.minSwing <= bounds.overshootCeiling;
              const direction = delta > 0.5 || (Math.abs(delta) <= 0.5 && roomToGrow) ? 1 : -1;
              lift = startHeight + direction * SHEET_SWAP.minSwing - target;
            }
          }
          let r = startRadius;
          let vr = 0;
          let w = startWidth;
          let vw = 0;
          let vRaised = 0;
          // The clock starts at the first frame, which paints the start exactly, and a frame
          // that arrives late (the page was busy committing the new sheet) advances the spring
          // by at most one frame and a bit, so a stall slows the morph rather than leaping.
          let lastTime = 0;

          stopFit = observeSheetFit(d, body, (height) => {
            naturalHeight = height;
            openNaturalHeight = height;
          });

          // Finish at once only if frames stop arriving (a hidden tab), never part-way
          // through a settle that is merely running slowly.
          const armFallback = (ms = 250) => {
            if (openFallbackTimer) clearTimeout(openFallbackTimer);
            openFallbackTimer = setTimeout(land, ms);
          };

          const tickOpen = (now: number) => {
            const dt = lastTime ? Math.min((now - lastTime) / 1000, 1 / 40) : 0;
            if (lastTime) {
              startFade?.();
              startFade = null;
            }
            lastTime = now;
            armFallback();

            let horizontalDone = true;
            if (animateWidth) {
              const nextW = stepSpring(w, targetWidth, vw, B2_SPRINGS.open, dt, 0.1);
              w = nextW.value;
              vw = nextW.velocity;
              horizontalDone = nextW.done;
            }

            if (slide) {
              const next = stepSpring(x, targetX, vx, B2_SPRINGS.open, dt, 0.1);
              x = next.value;
              vx = next.velocity;
              centreSheet(d, x, w);
              horizontalDone &&= next.done;
            }
            if (animateWidth) d.style.width = `${Math.max(54, w).toFixed(2)}px`;
            // A pull takes over the height, but the sides should finish moving
            // to their column without snapping to full width under the finger.
            if (slideOnly) {
              if (horizontalDone) land();
              else openFrame = requestAnimationFrame(tickOpen);
              return;
            }

            if (raised) {
              // The height's own spring, so the top edge travels straight to its place too.
              const nextRaised = stepSpring(raised, 0, vRaised, B2_SPRINGS.open, dt, 0.35);
              // Its own keyboard positions the sheet from here.
              raised = d.dataset.keyboard === 'true' ? 0 : nextRaised.value;
              vRaised = nextRaised.velocity;
              d.style.bottom = raised ? `${(restBottom + raised).toFixed(2)}px` : '';
            }

            // Refresh height bounds only when the viewport/keyboard state actually changes,
            // so a rising keyboard animates with the spring without extra layout reads.
            const nextKey = sheetViewportKey(d);
            if (nextKey !== boundsKey) {
              // If the keyboard retreats mid-open, keep the spring's remaining
              // distance from rest instead of chasing the receding bottom edge.
              const previousTarget = Math.min(naturalHeight, bounds.restingMax);
              bounds = measureSheetHeightBounds(d);
              h += Math.max(0, Math.min(naturalHeight, bounds.restingMax) - previousTarget);
              boundsKey = nextKey;
              if (h > bounds.overshootCeiling) {
                h = bounds.overshootCeiling;
                vh = Math.min(0, vh);
              }
            }

            const liveTargetH = Math.min(naturalHeight, bounds.restingMax);
            let liftDone = true;
            if (lift !== 0 || vLift !== 0) {
              const nextLift = stepSpring(lift, 0, vLift, SHEET_SWAP.swing, dt, 0.1);
              lift = nextLift.value;
              vLift = nextLift.velocity;
              liftDone = nextLift.done;
            }
            const nextH = stepSpring(h, liveTargetH + lift, vh, B2_SPRINGS.open, dt, 0.1);
            h = nextH.value;
            vh = nextH.velocity;

            const nextR = stepSpring(r, targetRadius, vr, B2_SPRINGS.openRadius, dt, 0.06);
            r = nextR.value;
            vr = nextR.velocity;

            const clampedH = Math.max(54, Math.min(bounds.overshootCeiling, h));
            // A later viewport callback can still add room in this frame.
            d.style.height = springSheetHeight(naturalHeight, clampedH - liveTargetH, clampedH);
            d.style.borderRadius = `${Math.max(20, Math.min(27, r)).toFixed(2)}px ${Math.max(20, Math.min(27, r)).toFixed(2)}px var(--pill-radius) var(--pill-radius)`;

            if (liftBody) {
              const span = Math.max(1, liveTargetH - startHeight);
              const progress = Math.max(0, Math.min(1.06, (clampedH - startHeight) / span));
              const ty = (1 - progress) * 10;
              const scale = 0.984 + progress * 0.016;
              body.style.transform = `translateY(${ty.toFixed(2)}px) scale(${scale.toFixed(4)})`;
            }

            if (nextH.done && nextR.done && horizontalDone && liftDone && !raised) {
              land();
              return;
            }
            openFrame = requestAnimationFrame(tickOpen);
          };

          openFrame = requestAnimationFrame(tickOpen);
          armFallback(560);
        } else {
          land();
        }
      }
    };
    morphOpen(replacedRect);
    if (d) {
      sheetReturns.set(d, (copy) => {
        stopHeightSpring();
        clearMorph();
        const from = copy.ghost.getBoundingClientRect();
        d.dataset.swap = 'true';
        startFade = swapSheetContent(d, body, { copy, closing: false });
        morphOpen(from);
      });
    }

    // Touch handling: scroll suppression + B2 swipe-down-to-close with flick momentum.
    let startX = 0;
    let startY = 0;
    let lastY = 0;
    let lastTime = 0;
    let velocityY = 0;
    let totalY = 0;
    let onBackdrop = false;
    let interactiveControl = false;
    let dragState: 'idle' | 'dragging' | 'blocked' = 'idle';
    let dragStartHeight = 0;
    let dragOriginHeight = 0;
    const onTouchStart = (event: TouchEvent) => {
      if (!d || event.touches.length !== 1 || closingRef.current) return;
      const touch = event.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      lastY = startY;
      lastTime = performance.now();
      velocityY = 0;
      totalY = 0;
      dragState = 'idle';
      const target = event.target;
      interactiveControl =
        (target instanceof Element &&
          target === document.activeElement &&
          isTextEntryElement(target)) ||
        (target instanceof HTMLInputElement && target.type === 'range') ||
        target instanceof HTMLSelectElement ||
        Boolean(
          target instanceof Element && target.closest('[role="slider"], [data-sheet-gesture]'),
        );
      if (target === d) {
        const rect = d.getBoundingClientRect();
        onBackdrop =
          startX < rect.left || startX > rect.right || startY < rect.top || startY > rect.bottom;
      } else {
        onBackdrop = false;
      }
    };

    const paintPull = (height: number, resting: number) => {
      if (!d) return;
      const progress = Math.max(0, Math.min(1, (resting - height) / Math.max(1, resting - 54)));
      const radius = (24 + progress * 3).toFixed(2);
      d.style.borderRadius = `${radius}px ${radius}px var(--pill-radius) var(--pill-radius)`;
      d.style.setProperty('--sheet-backdrop', (1 - progress).toFixed(3));
      if (body) body.style.opacity = `${(1 - progress * 0.75).toFixed(3)}`;
    };

    const onTouchMove = (event: TouchEvent) => {
      if (!d || event.touches.length !== 1 || interactiveControl || closingRef.current) return;
      const touch = event.touches[0];
      const now = performance.now();
      const deltaY = touch.clientY - lastY;
      const dtMs = Math.max(1, now - lastTime);
      lastY = touch.clientY;
      lastTime = now;

      if (onBackdrop) {
        if (event.cancelable) event.preventDefault();
        return;
      }

      const dx = touch.clientX - startX;
      totalY = touch.clientY - startY;
      const absX = Math.abs(dx);
      const absY = Math.abs(totalY);

      if (dragState === 'idle') {
        if (absX < 6 && absY < 6) return;
        if (absX > absY) {
          if (hasHorizontalScroller(event.target, d)) {
            dragState = 'blocked';
            return;
          }
          dragState = 'blocked';
          return;
        }
        const scrollers = verticalScrollers(event.target, d);
        if (scrollers.length) {
          const canScroll = scrollers.some((scroller) =>
            totalY > 0
              ? scroller.scrollTop > 0
              : scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1,
          );
          if (canScroll) {
            dragState = 'blocked';
            return;
          }
        }
        dragState = 'dragging';
        const wasSpringing = heightSpringRef.current !== null;
        const wasMorphing = Boolean(d.dataset.morphing);
        stopHeightSpring();
        stopOpenMorph('drag');
        const liveHeight = d.getBoundingClientRect().height;
        if (wasSpringing && d.style.height) {
          // The keyboard may have moved since the previous release.
          dragStartHeight = Math.max(
            liveHeight,
            Math.min(naturalSheetHeight(d), measureSheetHeightBounds(d).restingMax),
          );
          dragOriginHeight = liveHeight;
        } else if (wasMorphing) {
          const bounds = measureSheetHeightBounds(d);
          dragStartHeight =
            openNaturalHeight > 54
              ? Math.min(openNaturalHeight, bounds.restingMax)
              : bounds.restingMax;
          dragOriginHeight = liveHeight;
          d.style.maxHeight = '';
          if (!slideOnly) clearHorizontal();
          d.style.bottom = '';
          if (body) body.style.transform = '';
        } else {
          dragStartHeight = liveHeight;
          dragOriginHeight = liveHeight;
        }
        lockMorphSections(body);
        d.dataset.dragging = 'true';
        d.dispatchEvent(new Event(SHEET_DRAG));
      }

      if (dragState !== 'dragging') return;
      if (event.cancelable) event.preventDefault();

      // Exponential moving average for smooth flick velocity (px/ms).
      const instantVelocity = deltaY / dtMs;
      velocityY = velocityY * 0.6 + instantVelocity * 0.4;

      if (prefersReducedMotion()) return;

      const pulledHeight = dragOriginHeight - totalY;
      // Stretch the visible height for an upward pull too. Switching back to
      // auto height here would finish an interrupted collapse in one frame.
      const nextHeight =
        pulledHeight < dragStartHeight
          ? Math.max(54, pulledHeight)
          : dragStartHeight - rubberBandUpward(dragStartHeight - pulledHeight);
      d.style.maxHeight = 'var(--sheet-spring-height)';
      d.style.height = `${nextHeight.toFixed(1)}px`;
      if (body) body.style.transition = 'none';
      paintPull(nextHeight, dragStartHeight);
    };

    const onTouchEnd = (event: TouchEvent) => {
      if (!d || dragState !== 'dragging') {
        dragState = 'idle';
        return;
      }
      dragState = 'idle';
      delete d.dataset.dragging;

      const releaseVelocityY = performance.now() - lastTime > 100 ? 0 : velocityY;
      const pulledHeight = dragOriginHeight - totalY;
      // Unfinished expansion is not part of the user’s swipe.
      const released = event.type === 'touchend';
      if (
        released &&
        shouldCloseSheetOnSwipe({
          deltaY: totalY,
          velocityY: releaseVelocityY,
          sheetHeight: dragStartHeight,
        }) &&
        dismissGuard.current?.() !== false
      ) {
        requestClose({
          initialVelocityPxMs: Math.max(0, releaseVelocityY),
          bump: true,
        });
        return;
      }

      // Snap back on the B2 snap spring (no rubber-band/fling under reduced motion).
      if (prefersReducedMotion()) {
        unlockMorphSections(body);
        d.style.height = '';
        d.style.maxHeight = '';
        d.style.borderRadius = '';
        d.style.transform = '';
        d.style.removeProperty('--sheet-backdrop');
        if (body) {
          body.style.transition = '';
          body.style.opacity = '';
        }
        return;
      }

      const fromHeight = d.getBoundingClientRect().height;
      const natural = naturalSheetHeight(d);
      const snapTargetHeight = Math.min(natural, measureSheetHeightBounds(d).restingMax);
      heightSpringRef.current = runSpring({
        from: fromHeight,
        to: snapTargetHeight,
        velocity: pulledHeight < dragStartHeight ? -releaseVelocityY * 1000 : 0,
        config: B2_SPRINGS.snap,
        precision: 0.3,
        onUpdate: (value) => {
          d.style.height = springSheetHeight(natural, value - snapTargetHeight);
          paintPull(value, snapTargetHeight);
        },
        onComplete: () => {
          heightSpringRef.current = null;
          unlockMorphSections(body);
          d.style.transition = '';
          d.style.height = '';
          d.style.maxHeight = '';
          d.style.borderRadius = '';
          d.style.removeProperty('--sheet-backdrop');
          if (body) {
            body.style.transition = '';
            body.style.opacity = '';
          }
        },
      });
    };

    d?.addEventListener('touchstart', onTouchStart, { passive: true });
    d?.addEventListener('touchmove', onTouchMove, { passive: false });
    d?.addEventListener('touchend', onTouchEnd, { passive: true });
    d?.addEventListener('touchcancel', onTouchEnd, { passive: true });

    return () => {
      d?.removeEventListener('touchstart', onTouchStart);
      d?.removeEventListener('touchmove', onTouchMove);
      d?.removeEventListener('touchend', onTouchEnd);
      d?.removeEventListener('touchcancel', onTouchEnd);
      stopHeightSpring();
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      if (closeReleaseRef.current) {
        closeReleaseRef.current();
        closeReleaseRef.current = null;
      }
      const wasClosing = closingRef.current;
      closingRef.current = false;
      // Here, where every sheet leaves: alone, from over another, or for the next one.
      ignoreDoubleTap();
      const active = document.activeElement;
      const shouldRestore = !active || active === document.body || Boolean(d?.contains(active));
      if (d) untrackSheet(d);
      // Unseen beneath another sheet, which does the leaving for both.
      const covered = d?.hasAttribute('data-covered');
      // A route change took the sheet away while it was showing: let a detached copy
      // finish the close morph over the incoming page instead of vanishing.
      if (covered) d?.removeAttribute('data-covered');
      else if (d?.open && window.location.pathname !== openedPath) closeDetachedPillSheet(d);
      // Taken away while open on the same page: the next sheet, or the one beneath, morphs
      // out of a copy (or, if there is none, the copy closes into the pill).
      else if (d?.open && !wasClosing) leaveSheetForNext(d);
      settleStack();
      if (d?.open) d.close();
      if (d) {
        delete d.dataset.closing;
        delete d.dataset.dragging;
        d.style.transform = '';
        d.style.removeProperty('--sheet-backdrop');
      }
      clearMorph();
      stopOpenMorphRef.current = null;
      clearOpenMorphRef.current = null;
      unlockBodyScroll();
      let prev = previousFocusRef.current;
      // Closed together with the sheet beneath, as Discard does: go back to what opened that one.
      for (
        let below = prev?.closest('dialog');
        below && !below.open;
        below = prev?.closest('dialog')
      ) {
        prev = sheetOpeners.get(below) ?? null;
        sheetOpeners.delete(below);
      }
      if (shouldRestore && prev instanceof HTMLElement && prev.isConnected) {
        if (isTextEntryElement(prev)) focusInPlace(prev);
        else prev.focus({ preventScroll: true });
      }
    };
  }, [open, bodyRef, requestClose, stopHeightSpring, heightSpringRef]);

  function dismiss() {
    if (dismissGuard.current?.() !== false) requestClose();
  }
  const interruptHeight = useCallback(() => {
    const d = ref.current;
    if (!d || (!heightSpringRef.current && !d.dataset.morphing)) return;
    const height = d.getBoundingClientRect().height;
    const velocity = heightSpringRef.current?.velocity ?? 0;
    stopHeightSpring();
    clearOpenMorphRef.current?.();
    d.style.transform = '';
    d.style.removeProperty('--sheet-backdrop');
    return { height, velocity };
  }, [stopHeightSpring, heightSpringRef]);
  return { ref, requestClose, dismiss, interruptHeight, keyboardInteractions };
}

/** Centre a control that took focus as its sheet landed, only when none of it shows. */
function revealLandedFocus(container: HTMLElement, target: HTMLElement) {
  const box = container.getBoundingClientRect();
  const rect = target.getBoundingClientRect();
  if (rect.bottom > box.top && rect.top < box.bottom) return;
  container.scrollTop += rect.top + rect.height / 2 - (box.top + box.height / 2);
}

// Safari can scroll to the caret while a sheet is still pill-sized, even
// with preventScroll. A new sheet or page starts at the top, scrolled only
// as far as needed for its field. A returning sheet keeps its own position.
function holdSheetOpening(body: HTMLElement) {
  body.scrollTop = 0;
  const hold = () => {
    if (isTextEntryElement(document.activeElement)) revealFocusedSheetField(body, true);
    else body.scrollTop = 0;
  };
  body.addEventListener('scroll', hold);
  return () => body.removeEventListener('scroll', hold);
}

function revealFocusedSheetField(container: HTMLElement, opening = false) {
  const active = document.activeElement;
  if (
    !(active instanceof HTMLElement) ||
    !isTextEntryElement(active) ||
    !container.contains(active) ||
    // Scrolling the body can't move a field pinned above it.
    active.closest('[data-sheet-pinned]')
  )
    return;
  const box = container.getBoundingClientRect();
  const target = active.getBoundingClientRect();
  const dialog = container.closest('dialog')!;
  // Use the space the field will have at rest, never the sliver exposed by
  // the spring. As the keyboard rises, scroll only what it would cover.
  let height = box.height;
  if (dialog.style.maxHeight) {
    const style = getComputedStyle(dialog);
    const room = parseFloat(style.getPropertyValue('--sheet-spring-room')) || 0;
    height += parseFloat(style.maxHeight) - room - dialog.getBoundingClientRect().height;
  }
  // Allow the focus outline at either end, tapering the padding away
  // when the field and the body are almost exactly the same size.
  const pad = Math.min(12, Math.abs(height - target.height) / 2);
  const space = height - 2 * pad;
  if (space <= 0 || !target.height) return;
  const group = active.closest('.field, [data-field-group]')?.getBoundingClientRect();
  const top = group && target.bottom - group.top <= space ? group.top : target.top;
  const offset = container.scrollTop - box.top;
  const start = offset + top - pad;
  const end = offset + target.bottom - height + pad;
  const scroll = opening ? 0 : container.scrollTop;
  // Keep a short field inside the body, or the body inside a tall field.
  // Either way, leave a deliberate scroll alone while it still fits.
  const next = Math.min(Math.max(start, end), Math.max(Math.min(start, end), scroll));
  if (Math.abs(container.scrollTop - next) >= 0.5) container.scrollTop = next;
}

/**
 * Upward-morphing Living Pill sheet built on native <dialog>.
 * Top holds only content/identity; bottom 54px rail holds the universal bottom-left
 * dismiss button plus all sheet actions.
 */
export function PillSheet({
  title,
  subtitle,
  children,
  actions,
  onClose,
  onBeforeDismiss,
  open = true,
  size = 'compact',
  initialFocus,
  className = '',
  closeLabel = 'Close dialog',
  back = false,
  ariaLabel,
  hideTitle = false,
  headAction,
  footer,
  wash,
  morphKey,
  pageKey = morphKey,
  sheetRef,
}: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  onClose: () => void;
  /** Return false to intercept ×, Escape, backdrop or swipe. A deliberate sheetRef.close still commits. */
  onBeforeDismiss?: () => boolean;
  open?: boolean;
  size?: 'compact' | 'tall';
  initialFocus?: string;
  className?: string;
  closeLabel?: string;
  /** Whether closing goes back to the sheet under this one, with everything here already kept. */
  back?: boolean;
  ariaLabel?: string;
  hideTitle?: boolean;
  /** One quiet control at the end of the title's line, for the content as a whole. */
  headAction?: ReactNode;
  /** Controls that stay put above the bar while the content scrolls. */
  footer?: ReactNode;
  /** Optional subtle ambient background (e.g. CoverWash) painted behind body, footer, and bar. */
  wash?: ReactNode;
  /** Change this value to morph the sheet height smoothly on the B2 open spring. */
  morphKey?: string | number;
  /** Keep this stable during in-page resizes to preserve scroll and focus. */
  pageKey?: string | number;
  sheetRef?: Ref<PillSheetHandle>;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  // Focusing a field can lift the dialog above the pointer before release.
  // Only a press that also began on the backdrop should dismiss the sheet.
  const pressedBackdrop = useRef(false);
  // A drag, its return and a content change all drive the same height.
  // Each takes over from the last painted frame and cancels the previous spring.
  const heightSpringRef = useRef<HeightSpring | null>(null);
  const { ref, requestClose, dismiss, interruptHeight, keyboardInteractions } = useDialogLifecycle({
    open,
    onBeforeDismiss,
    onClose,
    initialFocus,
    bodyRef,
    heightSpringRef,
  });
  const stableHeightRef = useRef<number | null>(null);
  const prevMorphKeyRef = useRef(morphKey);
  const prevPageKeyRef = useRef(pageKey);
  useImperativeHandle(
    sheetRef,
    () => ({
      close: (options) => requestClose(options),
    }),
    [requestClose],
  );
  const titleId = useId();

  // Record each layout, including the last frame before a new row appears.
  useLayoutEffect(() => {
    const d = ref.current;
    if (!open || !d) return;
    const observer = new ResizeObserver(() => {
      if (d.open) stableHeightRef.current = d.getBoundingClientRect().height;
    });
    observer.observe(d);
    return () => observer.disconnect();
  }, [open, ref]);

  useLayoutEffect(() => {
    const changed = prevMorphKeyRef.current !== morphKey;
    const pageChanged = prevPageKeyRef.current !== pageKey;
    prevPageKeyRef.current = pageKey;
    prevMorphKeyRef.current = morphKey;
    const d = ref.current;
    const body = bodyRef.current;
    if (!open || !d || !body) return;

    const resize = (newPage: boolean) => {
      if (!d.open || d.dataset.closing || d.dataset.dragging || d.hasAttribute('data-covered'))
        return;
      const motion = interruptHeight();
      const from = motion?.height ?? stableHeightRef.current;
      if (newPage) ignoreDoubleTap();
      const release = newPage ? holdSheetOpening(body) : undefined;
      if (prefersReducedMotion()) {
        if (newPage)
          body.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: DUR_INSTANT + 40,
            easing: 'ease-out',
            fill: 'backwards',
          });
        release?.();
        return;
      }

      let natural = naturalSheetHeight(d);
      const syncRelease = () => {
        if (d.dataset.keyboard === 'true' && d.style.getPropertyValue('--sheet-release-height'))
          d.style.setProperty('--sheet-release-height', `${natural}px`);
      };
      syncRelease();
      // Apply only the distance left to travel to the live CSS height limit.
      const { restingMax } = measureSheetHeightBounds(d);
      const target = () => Math.min(restingMax, natural);
      if (from === null || Math.abs(from - target()) < 2) {
        stableHeightRef.current = d.getBoundingClientRect().height;
        release?.();
        return;
      }

      d.style.height = springSheetHeight(natural, from - target());
      d.style.maxHeight = 'var(--sheet-spring-height)';
      if (newPage)
        body.animate([{ opacity: 0.25 }, { opacity: 1 }], {
          duration: 160,
          easing: 'ease-out',
        });

      const stopFit = observeSheetFit(d, body, (height) => {
        natural = height;
      });
      const finish = () => {
        stopFit?.();
        release?.();
      };
      const spring = runSpring({
        from,
        to: target,
        velocity: motion?.velocity,
        config: B2_SPRINGS.open,
        precision: 0.1,
        onUpdate: (value, v) => {
          if (heightSpringRef.current) heightSpringRef.current.velocity = v;
          // Apply attachment reflow outside the ResizeObserver delivery.
          syncRelease();
          d.style.height = springSheetHeight(natural, value - target());
        },
        onComplete: () => {
          finish();
          heightSpringRef.current = null;
          d.style.height = '';
          d.style.maxHeight = '';
          stableHeightRef.current = d.getBoundingClientRect().height;
        },
      });
      heightSpringRef.current = {
        cancel: () => {
          spring.cancel();
          finish();
        },
      };
    };

    if (changed) resize(pageChanged);
    // Both the scrolling body and its sibling footer can gain or lose rows.
    // Check before paint without observing our own height writes.
    const rows = new MutationObserver(() => {
      if (d.dataset.morphing || d.dataset.dragging || d.dataset.closing || !d.open) return;
      if (
        !heightSpringRef.current &&
        !(d.dataset.keyboard === 'true' && d.style.getPropertyValue('--sheet-release-height')) &&
        d.getBoundingClientRect().height === stableHeightRef.current
      )
        return;
      resize(false);
    });
    rows.observe(d, sheetRowChanges);
    return () => rows.disconnect();
  }, [morphKey, pageKey, open, ref, heightSpringRef, interruptHeight]);

  // Keep focused inputs/textareas visible inside the sheet body when mobile keyboards shrink the viewport.
  useEffect(() => {
    if (!open) return;
    const container = bodyRef.current;
    if (!container) return;
    // Pulling a sheet down and letting it spring back resizes its body too.
    // A receding keyboard gives the field more room. Preserve a deliberate
    // scroll until focus changes or a smaller viewport needs a new reveal.
    const dialog = container.closest('dialog')!;
    const viewportHeight = () =>
      parseFloat(dialog.style.getPropertyValue('--viewport-height')) || innerHeight;
    let dragHeight = 0;
    const holdDrag = () => {
      dragHeight = viewportHeight();
    };
    const reveal = () => {
      dragHeight = 0;
      revealFocusedSheetField(container);
    };
    const observer = new ResizeObserver(() => {
      if (dialog.dataset.dragging || (dragHeight && viewportHeight() >= dragHeight)) return;
      reveal();
    });
    dialog.addEventListener(SHEET_DRAG, holdDrag);
    observer.observe(container);
    container.addEventListener('focusin', reveal);
    return () => {
      observer.disconnect();
      dialog.style.removeProperty('--sheet-rest-top');
      dialog.style.removeProperty('--sheet-release-height');
      dialog.removeEventListener(SHEET_DRAG, holdDrag);
      container.removeEventListener('focusin', reveal);
    };
  }, [open]);

  return (
    <PillSheetCloseContext.Provider value={requestClose}>
      <dialog
        ref={ref}
        tabIndex={-1}
        className={`modal pill-sheet ${size === 'tall' ? 'pill-sheet-tall' : ''} ${className}`}
        inert={!open}
        aria-hidden={!open || undefined}
        {...keyboardInteractions}
        aria-labelledby={ariaLabel ? undefined : titleId}
        aria-label={ariaLabel}
        onCancel={(event) => {
          event.stopPropagation();
          event.preventDefault();
          dismiss();
        }}
        onPointerDownCapture={(event) => {
          pressedBackdrop.current = event.isPrimary && isOnBackdrop(event);
        }}
        onPointerCancel={() => {
          pressedBackdrop.current = false;
        }}
        onClick={(event) => {
          const startedOutside = pressedBackdrop.current;
          pressedBackdrop.current = false;
          if (startedOutside && isOnBackdrop(event)) dismiss();
        }}
      >
        {wash && (
          <div className="pill-sheet-wash" aria-hidden="true">
            {wash}
          </div>
        )}
        <div ref={bodyRef} className="pill-sheet-body">
          {hideTitle ? (
            <h2 id={titleId} className="sr-only">
              {title}
            </h2>
          ) : (
            <div className="pill-sheet-head" data-action={headAction ? '' : undefined}>
              <h2 id={titleId}>{title}</h2>
              {subtitle && <p className="pill-sheet-subtitle">{subtitle}</p>}
              {headAction}
            </div>
          )}
          {children}
        </div>
        {footer && <div className="pill-sheet-footer">{footer}</div>}
        <div className="pill-sheet-bar">
          <button
            type="button"
            className="pill-anchor pill-vdiv pill-sheet-dismiss"
            aria-label={closeLabel}
            title={closeLabel}
            onClick={dismiss}
          >
            {back ? (
              <ChevronLeft size={19} aria-hidden="true" />
            ) : (
              <X size={18} aria-hidden="true" />
            )}
          </button>
          <div className="pill-sheet-actions">
            {actions ?? (
              <button type="button" className="pill-sheet-close-label" onClick={dismiss}>
                Close
              </button>
            )}
          </div>
        </div>
      </dialog>
    </PillSheetCloseContext.Provider>
  );
}
/** Shared on/off switch. Name it with `aria-labelledby` or `aria-label`. */
export function Switch({
  checked,
  onChange,
  disabled,
  ...rest
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="prefs-switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      {...rest}
    >
      <span className="prefs-switch-track" aria-hidden="true">
        <span className="prefs-switch-thumb" />
      </span>
    </button>
  );
}

export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon?: ReactNode;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      {icon && <div className="empty-icon">{icon}</div>}
      <h2>{title}</h2>
      <p>{children}</p>
      {action && <div className="button-row center">{action}</div>}
    </div>
  );
}
export function Busy({ children = 'Loading…' }: { children?: ReactNode }) {
  return (
    <span className="busy">
      <LoaderCircle size={16} className="spin" aria-hidden="true" />
      {children}
    </span>
  );
}
export const numeric = (value: string, max = 999, integer = false): number | null => {
  const n = Number(value);
  return value !== '' && Number.isFinite(n) && n > 0 && n <= max
    ? integer && !Number.isInteger(n)
      ? null
      : n
    : null;
};
export function ErrorMessage({ children }: { children: ReactNode }) {
  return children ? (
    <p className="error-text" role="alert">
      {children}
    </p>
  ) : null;
}
