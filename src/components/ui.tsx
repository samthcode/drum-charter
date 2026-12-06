'use client';

import { AppLink as Link } from './app-link';
import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type ButtonHTMLAttributes,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';
import { ListMusic, LoaderCircle, X } from 'lucide-react';
import { durationLabel } from '@/lib/format';
import { prefersReducedMotion } from '@/lib/motion';
import { setlistBadgeTone, setlistInitials } from '@/lib/setlist-badge';
import { useVisualViewport } from './use-visual-viewport';

export { durationLabel };

let lastInputWasKeyboard = false;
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
    () => {
      lastInputWasKeyboard = false;
    },
    { capture: true, passive: true },
  );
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

function lockBodyScroll() {
  if (bodyLockCount === 0) {
    const html = document.documentElement;
    const style = document.body.style;
    const stickyHeader = document.querySelector<HTMLElement>('.sheet-head');
    const stickyTopBefore = stickyHeader ? stickyHeader.getBoundingClientRect().top : null;
    const stickyNodes = [...document.querySelectorAll<HTMLElement>('[data-sticky-lock]')];
    const stickyTopsBefore = stickyNodes.map((node) => node.getBoundingClientRect().top);
    savedScroll = { x: window.scrollX, y: window.scrollY };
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
}

function unlockBodyScroll() {
  bodyLockCount = Math.max(0, bodyLockCount - 1);
  if (bodyLockCount === 0 && savedBodyStyle) {
    const html = document.documentElement;
    html.style.overflow = savedHtmlOverflow;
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
export function ListBadge({
  name,
  size = 18,
  big = false,
}: {
  name?: string;
  size?: number;
  big?: boolean;
}) {
  const initials = name ? setlistInitials(name) : '';
  if (name && initials) {
    const tone = setlistBadgeTone(name);
    return (
      <span
        className={`surface-badge setlist-badge setlist-badge-${tone}${big ? ' big' : ''}`}
        aria-hidden="true"
      >
        <span className="setlist-badge-letters">{initials}</span>
        <span className="setlist-badge-bars">
          <span />
          <span />
        </span>
      </span>
    );
  }
  return (
    <span className={`surface-badge${big ? ' big' : ''}`} aria-hidden="true">
      <ListMusic size={size} aria-hidden="true" />
    </span>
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
function measureSearchStackHeight() {
  const results = document.querySelector<HTMLElement>('.pill-dock-stage .pill-results');
  if (!results) return null;
  const resultsRect = results.getBoundingClientRect();
  if (resultsRect.height < 8) return null;
  const dock = document.querySelector<HTMLElement>('.pill-dock-stage .pill-dock');
  const bottom = dock ? dock.getBoundingClientRect().bottom : resultsRect.bottom;
  const height = Math.round(bottom - resultsRect.top);
  return height > 62 ? Math.min(height, window.innerHeight - 24) : null;
}

const pillReturnTimers = new WeakMap<HTMLElement, number>();
const SHEET_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';

function setPillDockReturning(active: boolean) {
  const stages = document.querySelectorAll<HTMLElement>('.pill-dock-stage');
  stages.forEach((stage) => {
    const prev = pillReturnTimers.get(stage);
    if (prev !== undefined) {
      window.clearTimeout(prev);
      pillReturnTimers.delete(stage);
    }
    if (!active || prefersReducedMotion()) {
      delete stage.dataset.returning;
      return;
    }
    delete stage.dataset.returning;
    void stage.offsetWidth;
    stage.dataset.returning = 'true';
    const id = window.setTimeout(() => {
      pillReturnTimers.delete(stage);
      if (stage.dataset.returning === 'true') delete stage.dataset.returning;
    }, 280);
    pillReturnTimers.set(stage, id);
  });
}

function useDialogLifecycle({
  open,
  onClose,
  initialFocus,
  bodyRef,
}: {
  open: boolean;
  onClose: () => void;
  initialFocus?: string;
  bodyRef: RefObject<HTMLDivElement | null>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const onCloseRef = useRef(onClose);
  const previousFocusRef = useRef<Element | null>(null);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearOpenMorphRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useVisualViewport(ref);

  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    const d = ref.current;
    const body = bodyRef.current;
    if (!d || !d.open || prefersReducedMotion()) {
      onCloseRef.current();
      return;
    }

    closingRef.current = true;
    clearOpenMorphRef.current?.();
    const currentHeight = Math.round(d.getBoundingClientRect().height);
    const searchStackHeight = measureSearchStackHeight();
    const targetHeight = searchStackHeight ?? 54;
    const returningToSearch = searchStackHeight !== null;
    const heightDelta = Math.abs(currentHeight - targetHeight);

    d.dataset.closing = 'true';
    d.style.transition = 'none';
    d.style.height = `${currentHeight}px`;
    if (body) {
      body.style.transition = 'none';
    }
    void d.offsetHeight;

    const duration = heightDelta > 8 ? 240 : 170;
    d.style.transition = `height ${duration}ms ${SHEET_EASE}, border-radius ${duration}ms ${SHEET_EASE}, background-color 200ms ease`;
    d.style.height = `${targetHeight}px`;
    d.style.borderRadius = returningToSearch ? '22px 22px 27px 27px' : '27px';
    d.style.backgroundColor = returningToSearch ? 'var(--drawer-surface)' : 'var(--canvas)';
    if (body) {
      body.style.transition = `opacity 150ms ease, transform 220ms ${SHEET_EASE}`;
      body.style.opacity = '0';
      body.style.transform = 'translateY(6px) scale(0.985)';
    }

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      d.removeEventListener('transitionend', onEnd);
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      closingRef.current = false;
      // Close the native dialog BEFORE clearing collapsed styles so it never
      // flashes back to full height at the top before React unmounts it.
      if (d.open) d.close();
      setPillDockReturning(true);
      delete d.dataset.closing;
      delete d.dataset.morphing;
      d.style.transition = '';
      d.style.height = '';
      d.style.borderRadius = '';
      d.style.backgroundColor = '';
      if (body) {
        body.style.transition = '';
        body.style.opacity = '';
        body.style.transform = '';
      }
      onCloseRef.current();
    };
    const onEnd = (event: TransitionEvent) => {
      if (event.target === d && event.propertyName === 'height') finish();
    };
    if (heightDelta > 8) d.addEventListener('transitionend', onEnd);
    closeTimerRef.current = setTimeout(finish, duration + 24);
  }, [bodyRef]);

  useEffect(() => {
    ensureInputModalityTracker();
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    ensureInputModalityTracker();
    setPillDockReturning(false);
    closingRef.current = false;
    const d = ref.current;
    const body = bodyRef.current;
    // Measure any open search results stack before showModal hides the resting dock.
    const searchStackHeight = measureSearchStackHeight();
    previousFocusRef.current = document.activeElement;
    lockBodyScroll();
    if (d && !d.open) d.showModal();

    let cleanupTimer: ReturnType<typeof setTimeout> | null = null;
    const clearMorph = () => {
      if (cleanupTimer) {
        clearTimeout(cleanupTimer);
        cleanupTimer = null;
      }
      if (d) {
        delete d.dataset.morphing;
        d.style.transition = '';
        d.style.height = '';
        d.style.borderRadius = '';
        d.style.backgroundColor = '';
      }
      if (body) {
        body.style.transition = '';
        body.style.opacity = '';
        body.style.transform = '';
      }
    };
    clearOpenMorphRef.current = clearMorph;

    const onEnd = (event: TransitionEvent) => {
      if (event.target === d && event.propertyName === 'height') clearMorph();
    };

    if (d && !prefersReducedMotion()) {
      const fromSearch = searchStackHeight !== null;
      const startHeight = searchStackHeight ?? 54;
      const targetHeight = Math.round(d.getBoundingClientRect().height);
      const heightChanged = Math.abs(targetHeight - startHeight) > 8;
      if (heightChanged || fromSearch) {
        d.dataset.morphing = 'true';
        d.style.transition = 'none';
        d.style.height = `${startHeight}px`;
        d.style.borderRadius = fromSearch ? '22px 22px 27px 27px' : '27px';
        d.style.backgroundColor = fromSearch ? 'var(--drawer-surface)' : 'var(--canvas)';
        if (body) {
          body.style.transition = 'none';
          body.style.opacity = '0';
          body.style.transform = fromSearch
            ? 'translateY(8px) scale(0.985)'
            : 'translateY(6px) scale(0.985)';
        }
        // Flush initial geometry before starting the morph.
        void d.offsetHeight;
        d.style.transition = `height 340ms ${SHEET_EASE}, border-radius 340ms ${SHEET_EASE}, background-color 240ms ease`;
        d.style.height = `${targetHeight}px`;
        d.style.borderRadius = '';
        d.style.backgroundColor = '';
        if (body) {
          body.style.transition = `opacity 220ms ease 55ms, transform 320ms ${SHEET_EASE} 25ms`;
          body.style.opacity = '1';
          body.style.transform = 'translateY(0) scale(1)';
        }
        if (heightChanged) d.addEventListener('transitionend', onEnd);
        cleanupTimer = setTimeout(clearMorph, 380);
      }
    }

    if (initialFocus) {
      if (initialFocus === '.pill-sheet-dismiss' && !lastInputWasKeyboard) {
        d?.focus({ preventScroll: true });
      } else {
        d?.querySelector<HTMLElement>(initialFocus)?.focus({ preventScroll: true });
      }
    }

    let startX = 0;
    let startY = 0;
    let lastY = 0;
    let onBackdrop = false;
    let interactiveSlider = false;

    const onTouchStart = (event: TouchEvent) => {
      if (!d || event.touches.length !== 1) return;
      const touch = event.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      lastY = startY;
      const target = event.target;
      interactiveSlider =
        (target instanceof HTMLInputElement && target.type === 'range') ||
        Boolean(target instanceof Element && target.closest('[role="slider"]'));
      if (target === d) {
        const rect = d.getBoundingClientRect();
        onBackdrop =
          startX < rect.left || startX > rect.right || startY < rect.top || startY > rect.bottom;
      } else {
        onBackdrop = false;
      }
    };

    const onTouchMove = (event: TouchEvent) => {
      if (!d || event.touches.length !== 1 || interactiveSlider || !event.cancelable) return;
      const touch = event.touches[0];
      const deltaY = touch.clientY - lastY;
      lastY = touch.clientY;
      if (onBackdrop) {
        event.preventDefault();
        return;
      }
      const totalX = Math.abs(touch.clientX - startX);
      const totalY = Math.abs(touch.clientY - startY);
      if (totalX > totalY && hasHorizontalScroller(event.target, d)) return;
      const scrollers = verticalScrollers(event.target, d);
      if (!scrollers.length) {
        event.preventDefault();
        return;
      }
      if (deltaY === 0) return;
      const canScroll = scrollers.some((scroller) =>
        deltaY > 0
          ? scroller.scrollTop > 0
          : scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1,
      );
      if (!canScroll) event.preventDefault();
    };

    d?.addEventListener('touchstart', onTouchStart, { passive: true });
    d?.addEventListener('touchmove', onTouchMove, { passive: false });

    return () => {
      d?.removeEventListener('transitionend', onEnd);
      d?.removeEventListener('touchstart', onTouchStart);
      d?.removeEventListener('touchmove', onTouchMove);
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      closingRef.current = false;
      const active = document.activeElement;
      const shouldRestore = !active || active === document.body || Boolean(d?.contains(active));
      if (d?.open) d.close();
      if (d) delete d.dataset.closing;
      clearMorph();
      clearOpenMorphRef.current = null;
      unlockBodyScroll();
      const prev = previousFocusRef.current;
      if (shouldRestore && prev instanceof HTMLElement && prev.isConnected)
        prev.focus({ preventScroll: true });
    };
  }, [open, initialFocus, bodyRef]);

  const handleBackdropClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (e.target !== e.currentTarget) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    )
      requestClose();
  };

  return { ref, requestClose, handleBackdropClick };
}

/**
 * Upward-morphing Living Pill sheet built on native <dialog>.
 * Top holds only content/identity; bottom 54px rail holds the universal bottom-left
 * dismiss button plus all sheet actions.
 */
function revealFocusedSheetField(container: HTMLElement) {
  const active = document.activeElement;
  if (!(active instanceof HTMLTextAreaElement) && !(active instanceof HTMLInputElement)) return;
  if (active.type === 'range' || !container.contains(active) || !container.clientHeight) return;
  const field = active.closest<HTMLElement>('.field, [data-field-group]') ?? active;
  const containerRect = container.getBoundingClientRect();
  const targetRect = active.getBoundingClientRect();
  const fieldRect = field.getBoundingClientRect();
  const pad = 12;
  if (targetRect.bottom > containerRect.bottom - pad) {
    container.scrollTop += targetRect.bottom - (containerRect.bottom - pad);
  } else if (fieldRect.top < containerRect.top + pad) {
    container.scrollTop -= containerRect.top + pad - fieldRect.top;
  }
}

export function PillSheet({
  title,
  subtitle,
  children,
  actions,
  onClose,
  open = true,
  size = 'compact',
  initialFocus,
  className = '',
  closeLabel = 'Close dialog',
  ariaLabel,
  hideTitle = false,
}: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  onClose: () => void;
  open?: boolean;
  size?: 'compact' | 'tall';
  initialFocus?: string;
  className?: string;
  closeLabel?: string;
  ariaLabel?: string;
  hideTitle?: boolean;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const { ref, requestClose, handleBackdropClick } = useDialogLifecycle({
    open,
    onClose,
    initialFocus,
    bodyRef,
  });
  const titleId = useId();

  // Keep focused inputs/textareas visible inside the sheet body when mobile keyboards shrink the viewport.
  useEffect(() => {
    if (!open) return;
    const container = bodyRef.current;
    if (!container) return;
    const timers = new Set<number>();
    const reveal = () => revealFocusedSheetField(container);
    const scheduleReveal = () => {
      reveal();
      for (const delay of [80, 220, 400]) {
        const id = window.setTimeout(() => {
          timers.delete(id);
          reveal();
        }, delay);
        timers.add(id);
      }
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(container);
    container.addEventListener('focusin', scheduleReveal);
    window.visualViewport?.addEventListener('resize', reveal);
    return () => {
      observer.disconnect();
      container.removeEventListener('focusin', scheduleReveal);
      window.visualViewport?.removeEventListener('resize', reveal);
      for (const id of timers) clearTimeout(id);
      timers.clear();
    };
  }, [open]);

  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      className={`modal pill-sheet ${size === 'tall' ? 'pill-sheet-tall' : ''} ${className}`}
      inert={!open}
      aria-hidden={!open || undefined}
      aria-labelledby={ariaLabel ? undefined : titleId}
      aria-label={ariaLabel}
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
      onClick={handleBackdropClick}
    >
      <div ref={bodyRef} className="pill-sheet-body">
        {hideTitle ? (
          <h2 id={titleId} className="sr-only">
            {title}
          </h2>
        ) : (
          <div className="pill-sheet-head">
            <h2 id={titleId}>{title}</h2>
            {subtitle && <p className="pill-sheet-subtitle">{subtitle}</p>}
          </div>
        )}
        {children}
      </div>
      <div className="pill-sheet-bar">
        <button
          type="button"
          className="pill-anchor pill-vdiv pill-sheet-dismiss"
          aria-label={closeLabel}
          title={closeLabel}
          onClick={requestClose}
        >
          <X size={18} aria-hidden="true" />
        </button>
        <div className="pill-sheet-actions">
          {actions ?? (
            <button type="button" className="pill-sheet-close-label" onClick={requestClose}>
              Close
            </button>
          )}
        </div>
      </div>
    </dialog>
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
