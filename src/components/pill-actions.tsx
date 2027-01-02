'use client';

import { AppLink as Link } from './app-link';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { B2_SPRINGS, prefersReducedMotion, runSpring } from '@/lib/motion';

export type PillActionTone = 'primary' | 'secondary' | 'danger';

/** Duration (ms) a closing sheet holds the primary success tick circle before morphing away. */
export const SUCCESS_CLOSE_MS = 240;

/** Default duration (ms) a stay-open primary button holds its tick circle before morphing back. */
export const SUCCESS_HOLD_MS = 1400;

/**
 * Timed success state for a primary pill action (`PillHeroButton succeeded={succeeded}`).
 * Calling `trigger()` morphs the white pill into a 42 px tick circle, then springs it back.
 */
export function useSuccessFlash(holdMs = SUCCESS_HOLD_MS) {
  const [succeeded, setSucceeded] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reset = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    setSucceeded(false);
  }, []);

  const trigger = useCallback(
    (customHoldMs?: number) => {
      if (timer.current !== null) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      setSucceeded(true);
      const duration = customHoldMs ?? holdMs;
      if (duration > 0) {
        timer.current = setTimeout(() => {
          timer.current = null;
          setSucceeded(false);
        }, duration);
      }
    },
    [holdMs],
  );

  useEffect(() => reset, [reset]);

  return { succeeded, trigger, reset };
}

type GroupContextValue = {
  /** Signal from PillActionGroup that a layout-fit measurement is reading natural widths. */
  measuringRef: React.RefObject<boolean>;
};

const PillActionGroupContext = createContext<GroupContextValue | null>(null);

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (!ref) return;
  if (typeof ref === 'function') ref(value);
  else ref.current = value;
}

function isInMorphingDialog(el: HTMLElement): boolean {
  const dialog = el.closest('dialog.pill-sheet');
  if (!(dialog instanceof HTMLElement)) return false;
  return Boolean(dialog.dataset.morphing || dialog.dataset.closing);
}

/**
 * Springs a pill hero button's width when its label or `succeeded` state changes in place,
 * keeping its right concentric edge anchored so any cradled sibling glides in lockstep.
 */
function useHeroWidthSpring(
  elRef: React.RefObject<HTMLElement | null>,
  trackKey: string,
  succeeded: boolean,
) {
  const groupCtx = useContext(PillActionGroupContext);
  const prevWidthRef = useRef<number | null>(null);
  const prevKeyRef = useRef(trackKey);
  const prevSucceededRef = useRef(succeeded);
  const springRef = useRef<{ cancel: () => void } | null>(null);
  const velocityRef = useRef(0);

  useLayoutEffect(() => {
    const el = elRef.current;
    if (!el) return;

    const keyChanged = prevKeyRef.current !== trackKey;
    const succeededChanged = prevSucceededRef.current !== succeeded;
    prevKeyRef.current = trackKey;
    prevSucceededRef.current = succeeded;

    if (!keyChanged && !succeededChanged) {
      if (!springRef.current && !groupCtx?.measuringRef.current) {
        const w = el.getBoundingClientRect().width;
        if (w > 10) prevWidthRef.current = w;
      }
      return;
    }

    if (
      prefersReducedMotion() ||
      groupCtx?.measuringRef.current ||
      isInMorphingDialog(el) ||
      el.dataset.swapMorph === 'true'
    ) {
      springRef.current?.cancel();
      springRef.current = null;
      el.style.width = '';
      el.style.minWidth = '';
      const w = el.getBoundingClientRect().width;
      if (w > 10) prevWidthRef.current = w;
      return;
    }

    const from = springRef.current ? el.getBoundingClientRect().width : prevWidthRef.current;
    const startVel = springRef.current ? velocityRef.current : 0;
    springRef.current?.cancel();
    springRef.current = null;

    // Measure natural destination width with inline sizing cleared.
    el.style.width = '';
    el.style.minWidth = '';
    const target = el.getBoundingClientRect().width;
    prevWidthRef.current = target;

    if (from === null || target <= 10 || Math.abs(from - target) < 2) {
      return;
    }

    el.style.width = `${from.toFixed(2)}px`;
    el.style.minWidth = '0px';
    el.dataset.widthMorphing = 'true';

    springRef.current = runSpring({
      from,
      to: target,
      velocity: startVel,
      config: B2_SPRINGS.open,
      precision: 0.2,
      onUpdate: (value, vel) => {
        velocityRef.current = vel;
        el.style.width = `${Math.max(36, value).toFixed(2)}px`;
      },
      onComplete: () => {
        springRef.current = null;
        velocityRef.current = 0;
        el.style.width = '';
        el.style.minWidth = '';
        delete el.dataset.widthMorphing;
        const settled = el.getBoundingClientRect().width;
        if (settled > 10) prevWidthRef.current = settled;
      },
    });
  }, [elRef, trackKey, succeeded, groupCtx]);

  useEffect(
    () => () => {
      springRef.current?.cancel();
      springRef.current = null;
    },
    [],
  );
}

function SuccessTick() {
  return (
    <svg
      className="pill-hero-tick"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 13l4.5 4.5L19 7.5" pathLength={1} />
    </svg>
  );
}

function contentSignature(children: ReactNode): string {
  if (children === null || children === undefined || typeof children === 'boolean') return '';
  if (typeof children === 'string' || typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(contentSignature).join('|');
  return 'node';
}

export type PillHeroButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  kind?: PillActionTone;
  /** Optional icon that displays whenever the pill bar has space (always shown for iconOnly/squeeze). */
  icon?: ReactNode;
  iconOnly?: boolean;
  /** Collapse label to icon-only when the pill bar is tight on phones. */
  squeeze?: boolean;
  /** Morph the primary pill into a 42 px tick circle to confirm completion. */
  succeeded?: boolean;
  /** Accessible label announced while `succeeded` is true (e.g. "Copied", "Saved"). */
  successLabel?: string;
  ref?: Ref<HTMLButtonElement>;
};

/**
 * Concentric right-tucked pill CTA for PillDock and PillSheet bars.
 * Inside a PillActionGroup, leftmost siblings automatically carve a concentric concave
 * cradle around the rightmost pill; solo buttons keep the full 42 px pill geometry.
 */
export function PillHeroButton({
  children,
  kind = 'primary',
  icon,
  iconOnly = false,
  squeeze = false,
  succeeded = false,
  successLabel = 'Done',
  className = '',
  'aria-label': ariaLabel,
  ref,
  ...props
}: PillHeroButtonProps) {
  const internalRef = useRef<HTMLButtonElement>(null);
  const sig = `${kind}:${iconOnly ? 1 : 0}:${squeeze ? 1 : 0}:${Boolean(icon) ? 1 : 0}:${contentSignature(children)}`;
  useHeroWidthSpring(internalRef, sig, succeeded);

  const hasIcon = Boolean(icon);
  const effectiveAriaLabel = succeeded ? successLabel : ariaLabel;

  return (
    <button
      ref={(node) => {
        internalRef.current = node;
        assignRef(ref, node);
      }}
      type="button"
      data-tone={kind}
      data-has-icon={hasIcon || undefined}
      data-icon-only={iconOnly || undefined}
      data-squeeze={squeeze || undefined}
      data-succeeded={succeeded || undefined}
      aria-label={effectiveAriaLabel}
      className={`pill-hero pill-hero-${kind} ${iconOnly ? 'pill-hero-icon' : ''} ${squeeze ? 'pill-hero-squeeze' : ''} ${className}`}
      {...props}
    >
      <span className="pill-hero-body" aria-hidden={succeeded || undefined}>
        {icon && (
          <span className="pill-hero-glyph" aria-hidden="true">
            {icon}
          </span>
        )}
        {children !== null &&
          children !== undefined &&
          (iconOnly ? (
            children
          ) : (
            <span className={squeeze ? 'pill-hero-label pill-hero-words' : 'pill-hero-label'}>
              {children}
            </span>
          ))}
      </span>
      {succeeded && (
        <span className="pill-hero-success" aria-hidden="true">
          <SuccessTick />
        </span>
      )}
    </button>
  );
}

export type PillHeroLinkProps = {
  href: string;
  children?: ReactNode;
  kind?: PillActionTone;
  icon?: ReactNode;
  iconOnly?: boolean;
  squeeze?: boolean;
  className?: string;
  'aria-label'?: string;
  title?: string;
  onClick?: (event: ReactMouseEvent<HTMLAnchorElement>) => void;
};

export function PillHeroLink({
  href,
  children,
  kind = 'primary',
  icon,
  iconOnly = false,
  squeeze = false,
  className = '',
  'aria-label': ariaLabel,
  title,
  onClick,
}: PillHeroLinkProps) {
  const internalRef = useRef<HTMLAnchorElement>(null);
  const sig = `${kind}:${iconOnly ? 1 : 0}:${squeeze ? 1 : 0}:${Boolean(icon) ? 1 : 0}:${contentSignature(children)}`;
  useHeroWidthSpring(internalRef, sig, false);

  const hasIcon = Boolean(icon);

  return (
    <Link
      ref={internalRef}
      href={href}
      onClick={onClick}
      aria-label={ariaLabel}
      title={title}
      data-tone={kind}
      data-has-icon={hasIcon || undefined}
      data-icon-only={iconOnly || undefined}
      data-squeeze={squeeze || undefined}
      className={`pill-hero pill-hero-${kind} ${iconOnly ? 'pill-hero-icon' : ''} ${squeeze ? 'pill-hero-squeeze' : ''} ${className}`}
    >
      <span className="pill-hero-body">
        {icon && (
          <span className="pill-hero-glyph" aria-hidden="true">
            {icon}
          </span>
        )}
        {children !== null &&
          children !== undefined &&
          (iconOnly ? (
            children
          ) : (
            <span className={squeeze ? 'pill-hero-label pill-hero-words' : 'pill-hero-label'}>
              {children}
            </span>
          ))}
      </span>
    </Link>
  );
}

type FitTier = 'full' | 'squeezed' | 'primary-icon' | 'no-icons' | 'tight';

/**
 * Compute how much horizontal space is available in the enclosing pill rail for this
 * action group, reserving room for non-spacer siblings and a readable minimum for context text.
 */
function measureRailBudget(group: HTMLElement): number {
  const rail = group.parentElement;
  if (!rail) return Infinity;
  const railWidth = rail.clientWidth;
  if (railWidth <= 0) return Infinity;

  let reserved = 0;
  const railStyle = getComputedStyle(rail);
  const gap = parseFloat(railStyle.columnGap || railStyle.gap) || 0;
  let visibleSiblings = 0;

  for (const child of rail.children) {
    if (child === group || !(child instanceof HTMLElement)) continue;
    if (child.classList.contains('pill-spacer')) continue;
    const style = getComputedStyle(child);
    if (style.display === 'none' || style.position === 'absolute') continue;
    visibleSiblings++;
    const margins = (parseFloat(style.marginLeft) || 0) + (parseFloat(style.marginRight) || 0);
    if (
      child.classList.contains('pill-sheet-context') ||
      child.classList.contains('pill-mode-hint')
    ) {
      // Preserve a legible minimum for status context without forcing icons off unnecessarily.
      reserved += Math.min(child.scrollWidth + margins, 88);
    } else if (
      child.classList.contains('pill-search-form') ||
      child.classList.contains('pill-search-trigger')
    ) {
      reserved += 126;
    } else {
      reserved += child.getBoundingClientRect().width + margins;
    }
  }

  const groupStyle = getComputedStyle(group);
  const groupMargins =
    (parseFloat(groupStyle.marginLeft) || 0) + (parseFloat(groupStyle.marginRight) || 0);
  const gaps = visibleSiblings * gap;
  return Math.max(0, railWidth - reserved - groupMargins - gaps - 2);
}

/**
 * Connected Cradled Pill container for 1–3 pill actions.
 * - Rightmost action keeps the pure 42 px circular pill; left sibling carves a concentric
 *   3 px concave arc around it with balanced optical side spacing.
 * - Dynamically fits icons and squeeze labels to the real available width in the pill rail.
 * - Smoothly springs siblings emerging from or tucking behind the rightmost pill when the
 *   action set changes in place (e.g. Clear filters appearing, PDF ↔ Markdown, sheet pages).
 */
export function PillActionGroup({
  children,
  transitionKey,
  className = '',
  ariaLabel,
}: {
  children?: ReactNode;
  transitionKey?: string | number;
  className?: string;
  ariaLabel?: string;
}) {
  const groupRef = useRef<HTMLDivElement>(null);
  const measuringRef = useRef(false);
  const prevSnapshotsRef = useRef<
    { key: string; width: number; html: string; className: string }[]
  >([]);
  const activeSpringsRef = useRef<{ cancel: () => void }[]>([]);
  const ghostsRef = useRef<HTMLElement[]>([]);

  const clearAnimations = useCallback(() => {
    for (const s of activeSpringsRef.current) s.cancel();
    activeSpringsRef.current = [];
    for (const g of ghostsRef.current) g.remove();
    ghostsRef.current = [];
  }, []);

  const fitIcons = useCallback(() => {
    const group = groupRef.current;
    if (!group || isInMorphingDialog(group)) return;
    if (group.querySelector('[data-width-morphing="true"], [data-succeeded="true"]')) return;

    const budget = measureRailBudget(group);
    if (!Number.isFinite(budget) || budget <= 0) return;

    const hasSqueeze = Boolean(group.querySelector('[data-squeeze="true"]'));
    const tiers: FitTier[] = hasSqueeze
      ? ['full', 'squeezed', 'primary-icon', 'no-icons', 'tight']
      : ['full', 'primary-icon', 'no-icons', 'tight'];

    measuringRef.current = true;
    let chosen: FitTier = 'tight';
    for (const tier of tiers) {
      group.dataset.fit = tier;
      if (group.scrollWidth <= budget + 0.5) {
        chosen = tier;
        break;
      }
    }
    group.dataset.fit = chosen;
    measuringRef.current = false;
  }, []);

  useLayoutEffect(() => {
    fitIcons();
  });

  useEffect(() => {
    const group = groupRef.current;
    const rail = group?.parentElement;
    if (!group || !rail || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => fitIcons());
    observer.observe(rail);
    return () => observer.disconnect();
  }, [fitIcons]);

  // Animate siblings entering or leaving the cradled cluster in place.
  useLayoutEffect(() => {
    const group = groupRef.current;
    if (!group) return;

    const currentButtons = [
      ...group.querySelectorAll<HTMLElement>(':scope > .pill-hero:not([data-exit-ghost])'),
    ];
    const nextSnapshots = currentButtons.map((btn, idx) => ({
      key: `${btn.dataset.tone ?? 'primary'}:${idx}:${btn.getAttribute('aria-label') || btn.textContent?.trim() || ''}`,
      width: btn.getBoundingClientRect().width,
      html: btn.innerHTML,
      className: btn.className,
    }));

    const prev = prevSnapshotsRef.current;
    prevSnapshotsRef.current = nextSnapshots;

    if (
      !prev.length ||
      prefersReducedMotion() ||
      isInMorphingDialog(group) ||
      group.dataset.swapMorph === 'true'
    ) {
      return;
    }

    // 1) A cradled sibling entered on the left (count grew, e.g. 1 → 2 or 2 → 3).
    if (currentButtons.length > prev.length) {
      clearAnimations();
      const addedCount = currentButtons.length - prev.length;
      for (let i = 0; i < addedCount; i++) {
        const btn = currentButtons[i];
        const target = btn.getBoundingClientRect().width;
        if (target <= 8) continue;
        const computed = getComputedStyle(btn);
        const padL = parseFloat(computed.paddingLeft) || 0;
        const padR = parseFloat(computed.paddingRight) || 0;
        btn.style.width = '0px';
        btn.style.minWidth = '0px';
        btn.style.paddingLeft = '0px';
        btn.style.paddingRight = '0px';
        btn.style.opacity = '0';
        btn.style.overflow = 'hidden';
        btn.dataset.widthMorphing = 'true';

        const spring = runSpring({
          from: 0,
          to: target,
          config: B2_SPRINGS.open,
          precision: 0.25,
          onUpdate: (value) => {
            const clamped = Math.max(0, value);
            const ratio = Math.min(1, clamped / Math.max(1, target));
            btn.style.width = `${clamped.toFixed(2)}px`;
            btn.style.paddingLeft = `${(padL * ratio).toFixed(2)}px`;
            btn.style.paddingRight = `${(padR * ratio).toFixed(2)}px`;
            btn.style.opacity = `${Math.min(1, ratio * 1.35).toFixed(3)}`;
          },
          onComplete: () => {
            btn.style.width = '';
            btn.style.minWidth = '';
            btn.style.paddingLeft = '';
            btn.style.paddingRight = '';
            btn.style.opacity = '';
            btn.style.overflow = '';
            delete btn.dataset.widthMorphing;
            fitIcons();
          },
        });
        activeSpringsRef.current.push(spring);
      }
      return;
    }

    // 2) A cradled sibling departed from the left (count shrank, e.g. 2 → 1):
    //    insert an inert shrinking ghost tucked behind the remaining pill so it retracts cleanly.
    if (currentButtons.length < prev.length && currentButtons.length >= 1) {
      clearAnimations();
      const removed = prev.slice(0, prev.length - currentButtons.length);
      for (const item of removed) {
        if (item.width <= 8) continue;
        const ghost = document.createElement('span');
        ghost.className = `${item.className} pill-hero-exit-ghost`;
        ghost.dataset.exitGhost = 'true';
        ghost.setAttribute('aria-hidden', 'true');
        ghost.innerHTML = item.html;
        ghost.style.width = `${item.width.toFixed(2)}px`;
        ghost.style.minWidth = '0px';
        ghost.style.overflow = 'hidden';
        group.insertBefore(ghost, currentButtons[0]);
        ghostsRef.current.push(ghost);
        const ghostStyle = getComputedStyle(ghost);
        const padL = parseFloat(ghostStyle.paddingLeft) || 0;
        const padR = parseFloat(ghostStyle.paddingRight) || 0;

        const spring = runSpring({
          from: item.width,
          to: 0,
          config: B2_SPRINGS.close,
          precision: 0.4,
          onUpdate: (value) => {
            const clamped = Math.max(0, value);
            const ratio = Math.max(0, Math.min(1, clamped / Math.max(1, item.width)));
            ghost.style.width = `${clamped.toFixed(2)}px`;
            ghost.style.paddingLeft = `${(padL * ratio).toFixed(2)}px`;
            ghost.style.paddingRight = `${(padR * ratio).toFixed(2)}px`;
            ghost.style.opacity = `${ratio.toFixed(3)}`;
          },
          onComplete: () => {
            ghost.remove();
            ghostsRef.current = ghostsRef.current.filter((g) => g !== ghost);
            fitIcons();
          },
        });
        activeSpringsRef.current.push(spring);
      }
    }
  }, [children, transitionKey, clearAnimations, fitIcons]);

  useEffect(() => clearAnimations, [clearAnimations]);

  return (
    <PillActionGroupContext.Provider value={{ measuringRef }}>
      <div
        ref={groupRef}
        className={`pill-action-group ${className}`}
        role={ariaLabel ? 'group' : undefined}
        aria-label={ariaLabel}
      >
        {children}
      </div>
    </PillActionGroupContext.Provider>
  );
}
