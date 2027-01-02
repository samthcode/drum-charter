'use client';

import { AppLink as Link } from './app-link';
import {
  useCallback,
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowLeftRight, ArrowUp, Check, ChevronLeft } from 'lucide-react';
import type { CollectionSort } from '@/lib/collection-sort';
import { B2_SPRINGS, MOTION_EASE, prefersReducedMotion, runSpring } from '@/lib/motion';
import { getLastRouteDirection } from '@/lib/route-transition';
import { ShelfToastContent, useToastViewport } from './toast';
import { useVisualViewport } from './use-visual-viewport';
import { useModalOpen } from '@/lib/modal-open';

export const PillPortalContext = createContext<HTMLElement | null>(null);

export type PillPanelDef = {
  id: string;
  content: ReactNode;
};

let hasMountedPill = false;
let lastPillWidth: number | null = null;

/**
 * Universal 54px Gig-Native bottom pill dock with Shape-shifter horizontal panels,
 * active-mode replacement bar, optional auto-hiding contextual shelf, and
 * iOS Safari visual-viewport tracking.
 */
export function PillDock({
  className = '',
  style,
  shelf,
  shelfHidden = false,
  indicator,
  above,
  anchor,
  activePanel = 'idle',
  onClosePanel,
  onOutsideDismiss,
  backLabel = 'Back',
  idle,
  panels = [],
  modeBar,
  compact = false,
  focused = false,
  onEscape,
  dockRef,
}: {
  className?: string;
  style?: CSSProperties;
  shelf?: ReactNode;
  shelfHidden?: boolean;
  indicator?: ReactNode;
  above?: ReactNode;
  anchor?: ReactNode;
  activePanel?: string;
  onClosePanel?: () => void;
  onOutsideDismiss?: () => void;
  backLabel?: string;
  idle?: ReactNode;
  panels?: PillPanelDef[];
  modeBar?: ReactNode;
  compact?: boolean;
  focused?: boolean;
  onEscape?: () => void;
  dockRef?: RefObject<HTMLDivElement | null>;
}) {
  const internalRef = useRef<HTMLDivElement>(null);
  const stageRef = dockRef ?? internalRef;
  const windowRef = useRef<HTMLDivElement>(null);
  const shelfRef = useRef<HTMLDivElement>(null);
  const shelfSpringRef = useRef<{ cancel: () => void } | null>(null);
  const shelfVelocityRef = useRef(0);
  const prevShelfHeightRef = useRef<number | null>(null);
  const keyboardInteractions = useVisualViewport(stageRef);

  const {
    toast,
    closing: toastClosing,
    registerShelfHost,
    dismissToast,
    pauseTimer,
    resumeTimer,
  } = useToastViewport();
  useEffect(() => registerShelfHost(), [registerShelfHost]);

  const keyboard = useRef(false);
  const openerRef = useRef<HTMLElement | null>(null);
  const prevPanel = useRef(activePanel);
  const prevMode = useRef(Boolean(modeBar));
  const modeReturnTimer = useRef<number | null>(null);
  const panelOpen = !modeBar && activePanel !== 'idle';

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const isRouteTransition = hasMountedPill;
    hasMountedPill = true;

    let routeTimer: number | null = null;
    let widthTimer: number | null = null;

    // A detached sheet still morphs into this dock and reveals its controls on landing.
    // A late route entrance would mask that return, then restart it when its timer ends.
    if (
      isRouteTransition &&
      !prefersReducedMotion() &&
      !document.querySelector('dialog[open], .pill-sheet-ghost')
    ) {
      const targetWidth = Math.round(stage.getBoundingClientRect().width);
      if (lastPillWidth !== null && Math.abs(targetWidth - lastPillWidth) > 8) {
        const startWidth = lastPillWidth;
        stage.style.transition = 'none';
        stage.style.width = `${startWidth}px`;
        void stage.offsetWidth;
        stage.style.transition = '';
        stage.style.width = `${targetWidth}px`;
        widthTimer = window.setTimeout(() => {
          widthTimer = null;
          stage.style.width = '';
        }, 360);
      }
      const routeDir = getLastRouteDirection();
      if (routeDir !== 'none') {
        stage.dataset.routeEntering = routeDir;
        routeTimer = window.setTimeout(() => {
          routeTimer = null;
          if (stage.dataset.routeEntering === routeDir) delete stage.dataset.routeEntering;
        }, 280);
      }
    }

    return () => {
      if (routeTimer !== null) window.clearTimeout(routeTimer);
      if (widthTimer !== null) window.clearTimeout(widthTimer);
      stage.style.width = '';
      stage.style.transition = '';
      delete stage.dataset.routeEntering;
      const rect = stage.getBoundingClientRect();
      if (rect.width > 40) lastPillWidth = Math.round(rect.width);
    };
  }, [stageRef]);

  useEffect(() => {
    const hasMode = Boolean(modeBar);
    const stage = stageRef.current;
    if (prevMode.current && !hasMode && stage && !prefersReducedMotion()) {
      if (modeReturnTimer.current !== null) window.clearTimeout(modeReturnTimer.current);
      delete stage.dataset.modeReturning;
      void stage.offsetWidth;
      stage.dataset.modeReturning = 'true';
      modeReturnTimer.current = window.setTimeout(() => {
        modeReturnTimer.current = null;
        if (stage.dataset.modeReturning === 'true') delete stage.dataset.modeReturning;
      }, 260);
    } else if (hasMode && stage) {
      if (modeReturnTimer.current !== null) {
        window.clearTimeout(modeReturnTimer.current);
        modeReturnTimer.current = null;
      }
      delete stage.dataset.modeReturning;
    }
    prevMode.current = hasMode;
  }, [modeBar, stageRef]);

  useEffect(
    () => () => {
      if (modeReturnTimer.current !== null) window.clearTimeout(modeReturnTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (windowRef.current && windowRef.current.scrollLeft !== 0) {
      windowRef.current.scrollLeft = 0;
    }
    if (prevPanel.current === 'idle' && activePanel !== 'idle') {
      const active = document.activeElement;
      if (active instanceof HTMLElement && stageRef.current?.contains(active)) {
        openerRef.current = active;
      }
      const panelId = activePanel;
      requestAnimationFrame(() => {
        if (windowRef.current && windowRef.current.scrollLeft !== 0) {
          windowRef.current.scrollLeft = 0;
        }
        const stage = stageRef.current;
        if (!stage) return;
        const panel = stage.querySelector<HTMLElement>(`[data-panel-id="${panelId}"]`);
        if (!panel) return;
        if (document.activeElement && panel.contains(document.activeElement)) return;
        const target =
          panel.querySelector<HTMLElement>('button[aria-pressed="true"]:not(:disabled)') ??
          panel.querySelector<HTMLElement>(
            'input:not(:disabled), button:not(:disabled), a[href]',
          ) ??
          stage.querySelector<HTMLElement>('.pill-anchor');
        target?.focus({ preventScroll: true });
      });
    } else if (prevPanel.current !== 'idle' && activePanel === 'idle') {
      if (keyboard.current && openerRef.current?.isConnected) {
        const target = openerRef.current;
        requestAnimationFrame(() => target.focus({ preventScroll: true }));
      }
      openerRef.current = null;
    }
    prevPanel.current = activePanel;
  }, [activePanel, stageRef]);

  const closePanelRef = useRef(onClosePanel);
  const outsideDismissRef = useRef(onOutsideDismiss);
  const outsidePressRef = useRef<{
    id: number;
    x: number;
    y: number;
    blank: boolean;
    moved: boolean;
  } | null>(null);
  const suppressPointerClickRef = useRef(false);
  const suppressTimerRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    closePanelRef.current = onClosePanel;
    outsideDismissRef.current = onOutsideDismiss;
  }, [onClosePanel, onOutsideDismiss]);

  useEffect(() => {
    if (!panelOpen) return;
    // Collapsing a panel on touch-down can interrupt WebKit's click on the page.
    // Dismiss in capture-phase click so interactive targets activate on the first tap
    // (even when they stop propagation), fall back to a non-moved pointer-up on blank
    // non-interactive space where iOS Safari may not emit a synthetic click, and ignore
    // the browser's trailing click after a moved drag so scrolling/selecting text never
    // collapses the panel.
    const INTERACTIVE =
      'button, a, input, select, textarea, label, summary, [role="button"], [role="option"], [role="menuitem"], [role="tab"], [role="switch"], [role="slider"], [tabindex]';
    const isOutside = (target: EventTarget | null): target is Element =>
      target instanceof Element &&
      !target.closest('.pill-dock-stage') &&
      !target.closest('dialog[open]');
    const outsideHandler = () => outsideDismissRef.current ?? closePanelRef.current;
    const clearSuppress = () => {
      suppressPointerClickRef.current = false;
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current);
        suppressTimerRef.current = null;
      }
    };
    const armSuppressClick = () => {
      clearSuppress();
      suppressPointerClickRef.current = true;
      suppressTimerRef.current = window.setTimeout(() => {
        suppressPointerClickRef.current = false;
        suppressTimerRef.current = null;
      }, 0);
    };
    const onPointerDown = (event: PointerEvent) => {
      clearSuppress();
      if (!event.isPrimary || !isOutside(event.target)) {
        outsidePressRef.current = null;
        return;
      }
      outsidePressRef.current = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        blank: !event.target.closest(INTERACTIVE),
        moved: false,
      };
    };
    const onPointerMove = (event: PointerEvent) => {
      const press = outsidePressRef.current;
      if (!press || press.id !== event.pointerId || press.moved) return;
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) >= 10) {
        press.moved = true;
      }
    };
    const onPointerUp = (event: PointerEvent) => {
      const start = outsidePressRef.current;
      outsidePressRef.current = null;
      if (!start || start.id !== event.pointerId) return;
      const moved =
        start.moved || Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 10;
      if (moved) {
        armSuppressClick();
        return;
      }
      const handler = outsideHandler();
      if (!handler || !start.blank) return;
      if (!isOutside(event.target) || event.target.closest(INTERACTIVE)) return;
      armSuppressClick();
      keyboard.current = false;
      handler();
    };
    const onPointerCancel = () => {
      outsidePressRef.current = null;
    };
    const dismiss = (event: MouseEvent) => {
      outsidePressRef.current = null;
      if (suppressPointerClickRef.current && event.detail !== 0) {
        clearSuppress();
        return;
      }
      clearSuppress();
      const handler = outsideHandler();
      if (!handler || !isOutside(event.target)) return;
      keyboard.current = false;
      handler();
    };
    const escape = (event: KeyboardEvent) => {
      const handler = closePanelRef.current;
      if (!handler) return;
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      if (document.querySelector('dialog[open]')) return;
      keyboard.current = true;
      event.preventDefault();
      handler();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointermove', onPointerMove, true);
    document.addEventListener('pointerup', onPointerUp, true);
    document.addEventListener('pointercancel', onPointerCancel, true);
    document.addEventListener('click', dismiss, true);
    document.addEventListener('keydown', escape);
    return () => {
      outsidePressRef.current = null;
      clearSuppress();
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('pointermove', onPointerMove, true);
      document.removeEventListener('pointerup', onPointerUp, true);
      document.removeEventListener('pointercancel', onPointerCancel, true);
      document.removeEventListener('click', dismiss, true);
      document.removeEventListener('keydown', escape);
    };
  }, [panelOpen]);

  const hideIdleShelf = !shelf || shelfHidden;
  // Hold a notification back while a sheet hides the dock, so its spring is seen.
  const modalOpen = useModalOpen();
  const showToastInShelf = Boolean(toast && !toastClosing && !modalOpen);
  // Its timer waits too, so a toast raised from inside a sheet is not spent unseen.
  const toastId = toast?.id;
  useEffect(() => {
    if (toastId === undefined) return;
    if (modalOpen) pauseTimer();
    else resumeTimer();
  }, [modalOpen, toastId, pauseTimer, resumeTimer]);
  const shelfVisible = !hideIdleShelf || showToastInShelf;
  const shelfKey = `${showToastInShelf ? `toast:${toast!.id}` : 'quiet'}|${hideIdleShelf ? 'hidden' : 'idle'}`;
  const portalTarget = useContext(PillPortalContext);

  // B2 spring height morph for the inset shelf (hidden <-> idle <-> toast, and any
  // content change such as a status appearing). The shelf stays mounted so the first
  // toast on a shelfless page grows from zero.
  const hasIdleShelf = Boolean(shelf);
  const shelfVisibleRef = useRef(shelfVisible);
  const morphShelf = useCallback(() => {
    const el = shelfRef.current;
    if (!el) return;
    const visible = shelfVisibleRef.current;

    // Sample before touching inline styles: mid-spring the inline height and velocity are
    // the live ones, so a retarget continues smoothly instead of restarting from rest.
    const liveHeight = shelfSpringRef.current ? el.getBoundingClientRect().height : null;
    const liveVelocity = shelfSpringRef.current ? shelfVelocityRef.current : 0;
    shelfSpringRef.current?.cancel();
    shelfSpringRef.current = null;

    const settle = () => {
      el.style.height = visible ? '' : '0px';
      el.style.overflow = visible ? '' : 'hidden';
    };

    // Natural height of the committed content, including the shelf's top border.
    el.style.height = '';
    const targetHeight = visible ? el.getBoundingClientRect().height : 0;
    const fromHeight = liveHeight ?? prevShelfHeightRef.current;
    prevShelfHeightRef.current = targetHeight;

    if (fromHeight === null || prefersReducedMotion() || Math.abs(fromHeight - targetHeight) < 1) {
      settle();
      return;
    }

    el.style.overflow = 'hidden';
    el.style.height = `${fromHeight}px`;
    shelfSpringRef.current = runSpring({
      from: fromHeight,
      to: targetHeight,
      velocity: liveVelocity,
      config: targetHeight > fromHeight ? B2_SPRINGS.open : B2_SPRINGS.close,
      precision: 0.25,
      onUpdate: (value, velocity) => {
        shelfVelocityRef.current = velocity;
        el.style.height = `${Math.max(0, value).toFixed(2)}px`;
      },
      onComplete: () => {
        shelfSpringRef.current = null;
        settle();
      },
    });
  }, []);

  useLayoutEffect(() => {
    shelfVisibleRef.current = shelfVisible;
    morphShelf();
  }, [shelfKey, shelfVisible, morphShelf]);

  // Content resizes without a state change (a status line appearing, a toast wrapping)
  // spring too. ResizeObserver runs before paint, so the old height is never shown.
  useEffect(() => {
    const el = shelfRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => morphShelf());
    for (const child of el.children) observer.observe(child);
    return () => observer.disconnect();
  }, [morphShelf, hasIdleShelf]);

  useEffect(
    () => () => {
      shelfSpringRef.current?.cancel();
      shelfSpringRef.current = null;
    },
    [],
  );

  const dockTree = (
    <div
      ref={stageRef}
      {...keyboardInteractions}
      style={style}
      className={`pill-dock-stage ${className}`}
      data-focused={focused || undefined}
      data-compact={compact || undefined}
      data-panel-open={panelOpen || undefined}
      onPointerDownCapture={() => {
        keyboard.current = false;
      }}
      onKeyDownCapture={() => {
        keyboard.current = true;
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.defaultPrevented)
          return;
        if (document.querySelector('dialog[open]')) return;
        if (panelOpen && onClosePanel) {
          event.stopPropagation();
          onClosePanel();
        } else if (onEscape) {
          event.stopPropagation();
          onEscape();
        }
      }}
    >
      {above}
      {indicator}
      <div className="pill-backdrop" aria-hidden="true" />
      <div
        ref={shelfRef}
        className="pill-shelf"
        data-hidden={!shelfVisible || undefined}
        data-toast={showToastInShelf ? 'true' : undefined}
      >
        {/* Notifications stack above the idle row so its controls stay usable. The
            live region stays mounted so each new toast is announced. */}
        <div
          className="pill-shelf-live"
          role="status"
          aria-live="polite"
          data-closing={toast && toastClosing ? 'true' : undefined}
        >
          {toast && (showToastInShelf || toastClosing) && (
            <ShelfToastContent
              toast={toast}
              closing={toastClosing}
              dismissToast={dismissToast}
              pauseTimer={pauseTimer}
              resumeTimer={resumeTimer}
            />
          )}
        </div>
        {shelf && (
          <div
            className="pill-shelf-inner"
            hidden={hideIdleShelf && showToastInShelf}
            inert={hideIdleShelf}
            aria-hidden={hideIdleShelf || undefined}
          >
            {shelf}
          </div>
        )}
      </div>
      <div className="pill-dock" data-compact={compact || undefined} data-mode={Boolean(modeBar)}>
        {modeBar ? (
          <div className="pill-mode-bar">{modeBar}</div>
        ) : (
          <>
            {panelOpen ? (
              <button
                type="button"
                className="pill-anchor pill-anchor-back pill-vdiv"
                aria-label={backLabel}
                onClick={onClosePanel}
              >
                <ChevronLeft size={20} aria-hidden="true" />
              </button>
            ) : (
              anchor
            )}
            <div
              ref={windowRef}
              className="pill-window"
              onScroll={(event) => {
                if (event.currentTarget.scrollLeft !== 0) event.currentTarget.scrollLeft = 0;
              }}
            >
              <div
                className="pill-panel pill-panel-idle"
                data-state={panelOpen ? 'left' : 'active'}
                inert={panelOpen}
                aria-hidden={panelOpen}
              >
                {idle}
              </div>
              {panels.map((panel) => {
                const active = activePanel === panel.id;
                return (
                  <div
                    key={panel.id}
                    className="pill-panel"
                    data-panel-id={panel.id}
                    data-state={active ? 'active' : 'right'}
                    inert={!active}
                    aria-hidden={!active}
                  >
                    {panel.content}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );

  return portalTarget ? createPortal(dockTree, portalTarget) : dockTree;
}

export function PillAnchorButton({
  label,
  children,
  divided = true,
  className = '',
  ref,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  divided?: boolean;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={ref}
      type="button"
      className={`pill-anchor ${divided ? 'pill-vdiv' : ''} ${className}`}
      aria-label={label}
      title={label}
      {...props}
    >
      {children}
    </button>
  );
}

export function PillAnchorLink({
  href,
  label,
  children,
  divided = true,
  className = '',
  onClick,
}: {
  href: string;
  label: string;
  children: ReactNode;
  divided?: boolean;
  className?: string;
  onClick?: (event: ReactMouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <Link
      href={href}
      onClick={onClick}
      className={`pill-anchor ${divided ? 'pill-vdiv' : ''} ${className}`}
      aria-label={label}
      title={label}
    >
      {children}
    </Link>
  );
}

/** Gig-style two-line micro-label + value cell inside PillDock. */
export function PillCell({
  kicker,
  kickerBadge,
  value,
  icon,
  srHint,
  divided = true,
  flex = false,
  className = '',
  ref,
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'value'> & {
  kicker: string;
  kickerBadge?: ReactNode;
  value: ReactNode;
  icon?: ReactNode;
  srHint?: string;
  divided?: boolean;
  flex?: boolean;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={ref}
      type="button"
      className={`pill-cell ${divided ? 'pill-vdiv' : ''} ${flex ? 'pill-flex' : ''} ${className}`}
      {...props}
    >
      <small>
        <span>{kicker}</span>
        {kickerBadge}
      </small>
      <strong>
        <span>{value}</span>
        {icon}
      </strong>
      {srHint && <span className="sr-only"> {srHint}</span>}
    </button>
  );
}

/**
 * Single-button Chart/Lyrics view toggle for the single-song pill.
 * Keeps PillCell's clean text rhythm at rest while animating a sliding
 * selection-plate sweep and directional label/icon morph on view change,
 * announcing the destination ("Show lyrics" / "Show chart").
 */
export function PillViewToggle({
  view,
  disabled = false,
  compact = false,
  divided = true,
  flex = false,
  className = '',
  onToggle,
}: {
  view: 'chart' | 'lyrics';
  disabled?: boolean;
  compact?: boolean;
  divided?: boolean;
  flex?: boolean;
  className?: string;
  onToggle: () => void;
}) {
  const prevViewRef = useRef(view);
  const plateRef = useRef<HTMLSpanElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  const iconRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const prev = prevViewRef.current;
    prevViewRef.current = view;
    if (prev === view || prefersReducedMotion()) return;
    const dir = view === 'lyrics' ? 1 : -1;
    const animations = [
      plateRef.current?.animate(
        [
          { opacity: 0.9, transform: `translateX(${dir * -16}%)` },
          { opacity: 1, transform: 'translateX(0)' },
          { opacity: 0, transform: `translateX(${dir * 10}%)` },
        ],
        { duration: 300, easing: MOTION_EASE },
      ),
      labelRef.current?.animate(
        [
          { opacity: 0, transform: `translateX(${dir * 8}px)` },
          { opacity: 1, transform: 'translateX(0)' },
        ],
        { duration: 220, easing: MOTION_EASE },
      ),
      iconRef.current?.animate(
        [
          { transform: `translateX(${dir * -4}px) scale(0.88)` },
          { transform: 'translateX(0) scale(1)' },
        ],
        { duration: 220, easing: MOTION_EASE },
      ),
    ];
    return () => {
      for (const anim of animations) anim?.cancel();
    };
  }, [view]);

  const nextView = view === 'chart' ? 'lyrics' : 'chart';
  const label = nextView === 'lyrics' ? 'Show lyrics' : 'Show chart';
  const unavailableLabel = nextView === 'lyrics' ? 'Lyrics unavailable' : 'Chart unavailable';
  return (
    <button
      type="button"
      className={`pill-cell pill-view-toggle ${divided ? 'pill-vdiv' : ''} ${flex ? 'pill-flex' : ''} ${compact ? 'pill-view-toggle-compact' : ''} ${className}`}
      data-view={view}
      title={disabled ? unavailableLabel : label}
      disabled={disabled}
      onClick={onToggle}
    >
      <span ref={plateRef} className="pill-view-toggle-plate" aria-hidden="true" />
      {compact ? <span className="sr-only">Show </span> : <small>Show </small>}
      <strong>
        <span ref={labelRef} className="pill-view-toggle-label">
          {nextView}
        </span>
        <span ref={iconRef} className="pill-view-toggle-icon" aria-hidden="true">
          <ArrowLeftRight size={13} />
        </span>
      </strong>
    </button>
  );
}

/** Compact icon button slot inside PillDock. */
export function PillIconCell({
  label,
  children,
  divided = true,
  tight = false,
  active = false,
  className = '',
  ref,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  divided?: boolean;
  tight?: boolean;
  active?: boolean;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={ref}
      type="button"
      className={`pill-icon-cell ${divided ? 'pill-vdiv' : ''} ${tight ? 'pill-tight' : ''} ${className}`}
      data-active={active || undefined}
      aria-label={label}
      title={label}
      {...props}
    >
      {children}
    </button>
  );
}

/** High-contrast inset CTA button inside PillDock or PillSheet bottom bar. */
export function PillHeroButton({
  children,
  kind = 'primary',
  iconOnly = false,
  className = '',
  ref,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  kind?: 'primary' | 'accent' | 'danger' | 'secondary';
  iconOnly?: boolean;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={ref}
      type="button"
      className={`pill-hero pill-hero-${kind} ${iconOnly ? 'pill-hero-icon' : ''} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function PillHeroLink({
  href,
  children,
  kind = 'primary',
  className = '',
}: {
  href: string;
  children: ReactNode;
  kind?: 'primary' | 'accent' | 'secondary';
  className?: string;
}) {
  return (
    <Link href={href} className={`pill-hero pill-hero-${kind} ${className}`}>
      {children}
    </Link>
  );
}

export type PillChoiceOption<T extends string> = {
  value: T;
  label: string;
  ariaLabel?: string;
  icon?: ReactNode;
  disabled?: boolean;
};

/**
 * Shape-shifter horizontal segmented chooser with moving selection plate,
 * arrow-key navigation, and brief confirmation delay support.
 */
export function PillChoiceStrip<T extends string>({
  options,
  value,
  onSelect,
  ariaLabel,
  showCheck = true,
  className = '',
}: {
  options: readonly PillChoiceOption<T>[];
  value: T;
  onSelect: (value: T) => void;
  ariaLabel: string;
  showCheck?: boolean;
  className?: string;
}) {
  const activeIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  return (
    <div
      className={`pill-choice-strip ${className}`}
      role="group"
      aria-label={ariaLabel}
      style={
        {
          '--choice-index': activeIndex,
          '--choice-count': options.length,
        } as CSSProperties
      }
      onKeyDown={(event) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const buttons = [
          ...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
        ];
        if (!buttons.length) return;
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? buttons.length - 1
              : (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      }}
    >
      <span className="pill-choice-plate" aria-hidden="true" />
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            disabled={option.disabled}
            aria-pressed={selected}
            aria-label={option.ariaLabel}
            onClick={() => onSelect(option.value)}
          >
            <span>{option.label}</span>
            {option.icon ?? (showCheck && selected && <Check size={14} aria-hidden="true" />)}
          </button>
        );
      })}
    </div>
  );
}

export function sortShortLabel(order: CollectionSort, originalLabel = 'Order') {
  if (order === 'original') return originalLabel;
  if (order === 'name-asc') return 'Name A–Z';
  if (order === 'name-desc') return 'Name Z–A';
  if (order === 'edited-desc') return 'Edited';
  return 'Oldest';
}

export function sortLongLabel(order: CollectionSort, originalLabel = 'Creation order') {
  if (order === 'original') return originalLabel;
  if (order === 'name-asc') return 'Name A–Z';
  if (order === 'name-desc') return 'Name Z–A';
  if (order === 'edited-desc') return 'Recently edited';
  return 'Oldest edited';
}

/**
 * Inline Shape-shifter Sort chooser supporting all CollectionSort values:
 * clicking an already-selected Name or Edited cell flips its direction.
 */
export function PillSortStrip({
  noun,
  value,
  onChange,
  onDone,
  originalLabel,
}: {
  noun: string;
  value: CollectionSort;
  onChange: (value: CollectionSort) => void;
  onDone?: () => void;
  originalLabel?: string;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const activeGroup: 'original' | 'name' | 'edited' =
    value === 'original' ? 'original' : value.startsWith('name') ? 'name' : 'edited';

  const options: PillChoiceOption<'original' | 'name' | 'edited'>[] = [
    ...(originalLabel
      ? [
          {
            value: 'original' as const,
            label: 'Order',
            ariaLabel: originalLabel,
          },
        ]
      : []),
    {
      value: 'name',
      label: 'Name',
      ariaLabel: value === 'name-asc' ? 'Name Z–A' : 'Name A–Z',
      icon:
        activeGroup === 'name' ? (
          value === 'name-asc' ? (
            <ArrowUp size={13} aria-hidden="true" />
          ) : (
            <ArrowDown size={13} aria-hidden="true" />
          )
        ) : undefined,
    },
    {
      value: 'edited',
      label: 'Edited',
      ariaLabel: value === 'edited-desc' ? 'Oldest edited' : 'Recently edited',
      icon:
        activeGroup === 'edited' ? (
          value === 'edited-desc' ? (
            <ArrowDown size={13} aria-hidden="true" />
          ) : (
            <ArrowUp size={13} aria-hidden="true" />
          )
        ) : undefined,
    },
  ];

  return (
    <PillChoiceStrip
      ariaLabel={`Sort ${noun}`}
      value={activeGroup}
      options={options}
      showCheck={false}
      onSelect={(group) => {
        if (timer.current) clearTimeout(timer.current);
        let next: CollectionSort;
        if (group === 'original') next = 'original';
        else if (group === 'name') next = value === 'name-asc' ? 'name-desc' : 'name-asc';
        else next = value === 'edited-desc' ? 'edited-asc' : 'edited-desc';
        onChange(next);
        if (onDone) {
          if (prefersReducedMotion()) onDone();
          else timer.current = setTimeout(onDone, 160);
        }
      }}
    />
  );
}
