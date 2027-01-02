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
  /** Notify PillActionGroup to re-verify fit after a child width spring settles. */
  onWidthSettled: () => void;
};

const PillActionGroupContext = createContext<GroupContextValue | null>(null);

function joinClasses(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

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

  const recordWidth = useCallback(() => {
    const el = elRef.current;
    if (
      !el ||
      springRef.current ||
      groupCtx?.measuringRef.current ||
      isInMorphingDialog(el) ||
      el.dataset.swapMorph === 'true' ||
      el.dataset.succeeded === 'true'
    ) {
      return;
    }
    const w = el.getBoundingClientRect().width;
    if (w > 10) prevWidthRef.current = w;
  }, [elRef, groupCtx]);

  useLayoutEffect(() => {
    const el = elRef.current;
    if (!el) return;

    const keyChanged = prevKeyRef.current !== trackKey;
    const succeededChanged = prevSucceededRef.current !== succeeded;
    prevKeyRef.current = trackKey;
    prevSucceededRef.current = succeeded;

    if (!keyChanged && !succeededChanged) {
      recordWidth();
      return;
    }

    if (
      prefersReducedMotion() ||
      groupCtx?.measuringRef.current ||
      (!succeededChanged && (isInMorphingDialog(el) || el.dataset.swapMorph === 'true'))
    ) {
      springRef.current?.cancel();
      springRef.current = null;
      el.style.width = '';
      el.style.minWidth = '';
      delete el.dataset.widthMorphing;
      const w = el.getBoundingClientRect().width;
      if (w > 10) prevWidthRef.current = w;
      return;
    }

    const from =
      springRef.current || el.dataset.swapMorph === 'true'
        ? el.getBoundingClientRect().width
        : prevWidthRef.current;
    if (el.dataset.swapMorph === 'true') delete el.dataset.swapMorph;
    const startVel = springRef.current ? velocityRef.current : 0;
    springRef.current?.cancel();
    springRef.current = null;

    // Measure natural destination width with inline sizing cleared.
    el.style.width = '';
    el.style.minWidth = '';
    delete el.dataset.widthMorphing;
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
        groupCtx?.onWidthSettled();
      },
    });
  }, [elRef, trackKey, succeeded, groupCtx, recordWidth]);

  // Keep resting width fresh when a solo or grouped button first becomes visible (dialog open/land)
  // or resizes with the viewport, so the very first tick-circle morph always springs cleanly.
  // Registered in useLayoutEffect so it is attached before parent PillSheet dispatches pillsheet:fit.
  useLayoutEffect(() => {
    const el = elRef.current;
    if (!el) return;
    const dialog = el.closest('dialog.pill-sheet');
    const onDialogReady = () => recordWidth();
    dialog?.addEventListener('pillsheet:fit', onDialogReady);
    dialog?.addEventListener('pillsheet:landed', onDialogReady);
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => recordWidth()) : null;
    observer?.observe(el);
    return () => {
      dialog?.removeEventListener('pillsheet:fit', onDialogReady);
      dialog?.removeEventListener('pillsheet:landed', onDialogReady);
      observer?.disconnect();
    };
  }, [elRef, recordWidth]);

  useEffect(
    () => () => {
      const el = elRef.current;
      springRef.current?.cancel();
      springRef.current = null;
      if (el) {
        el.style.width = '';
        el.style.minWidth = '';
        delete el.dataset.widthMorphing;
      }
    },
    [elRef],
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
      className={joinClasses(
        'pill-hero',
        `pill-hero-${kind}`,
        iconOnly && 'pill-hero-icon',
        squeeze && 'pill-hero-squeeze',
        className,
      )}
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
      className={joinClasses(
        'pill-hero',
        `pill-hero-${kind}`,
        iconOnly && 'pill-hero-icon',
        squeeze && 'pill-hero-squeeze',
        className,
      )}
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

/** Measure intrinsic content width of a flex-grow sibling without letting flex: 1 inflate it. */
function measureFlexIntrinsicWidth(el: HTMLElement): number {
  const prevFlex = el.style.flex;
  const prevWidth = el.style.width;
  const prevMinWidth = el.style.minWidth;
  el.style.flex = '0 0 auto';
  el.style.width = 'max-content';
  el.style.minWidth = '0px';
  const width = el.getBoundingClientRect().width;
  el.style.flex = prevFlex;
  el.style.width = prevWidth;
  el.style.minWidth = prevMinWidth;
  return width;
}

/**
 * Compute how much horizontal space is available in the enclosing pill rail for this
 * action group, reserving room for non-spacer siblings and intrinsic widths for flex-grow cells.
 * Returns `null` when the rail is hidden/unmeasured (e.g. a closed dialog).
 */
function measureRailBudget(group: HTMLElement): number | null {
  const rail = group.parentElement;
  if (!rail) return null;
  const railWidth = rail.clientWidth;
  if (railWidth <= 0) return null;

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
      child.classList.contains('pill-search-form') ||
      child.classList.contains('pill-search-trigger')
    ) {
      reserved += 126 + margins;
    } else if (parseFloat(style.flexGrow) > 0) {
      const intrinsic = Math.ceil(measureFlexIntrinsicWidth(child));
      if (
        child.classList.contains('pill-sheet-context') ||
        child.classList.contains('pill-mode-hint')
      ) {
        // Reserve full intrinsic context text (plus a little slack) up to a sensible cap so
        // short counters like "Song 2 of 2" stay untruncated while long strings still ellipsis.
        reserved += Math.min(intrinsic + margins + 4, 112);
      } else {
        // Flex-grow cells (e.g. Songs "Select all", Recently deleted count) yield leftover space.
        reserved += Math.min(intrinsic + margins + 2, 136);
      }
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
    { sig: string; width: number; settledWidth: number; html: string; className: string }[]
  >([]);
  const activeSpringsRef = useRef<{ cancel: () => void }[]>([]);
  const ghostsRef = useRef<HTMLElement[]>([]);

  const clearAnimations = useCallback(() => {
    for (const s of activeSpringsRef.current) s.cancel();
    activeSpringsRef.current = [];
    for (const g of ghostsRef.current) g.remove();
    ghostsRef.current = [];
  }, []);

  const registerSpring = useCallback((cancelSpring: () => void, cleanup: () => void) => {
    let cleaned = false;
    const finish = () => {
      if (cleaned) return;
      cleaned = true;
      cleanup();
    };
    const handle = {
      cancel: () => {
        cancelSpring();
        finish();
      },
    };
    const wrappedFinish = () => {
      activeSpringsRef.current = activeSpringsRef.current.filter((item) => item !== handle);
      finish();
    };
    activeSpringsRef.current.push(handle);
    return { handle, finish: wrappedFinish };
  }, []);

  const springButtonWidth = useCallback(
    (btn: HTMLElement, from: number, to: number, fadeInGlyph = false, onSettled?: () => void) => {
      if (from <= 10 || to <= 10 || Math.abs(from - to) < 2) return;
      const glyph = fadeInGlyph
        ? btn.querySelector<HTMLElement>(':scope > .pill-hero-body > .pill-hero-glyph')
        : null;
      const body = glyph ? glyph.parentElement : null;
      const glyphW = glyph ? glyph.getBoundingClientRect().width : 0;
      const bodyGap = body
        ? parseFloat(getComputedStyle(body).columnGap || getComputedStyle(body).gap) || 0
        : 0;
      btn.style.width = `${from.toFixed(2)}px`;
      btn.style.minWidth = '0px';
      btn.dataset.widthMorphing = 'true';
      if (glyph && glyphW > 0) {
        glyph.style.width = '0px';
        glyph.style.marginRight = `${(-bodyGap).toFixed(2)}px`;
        glyph.style.overflow = 'hidden';
        glyph.style.opacity = '0';
        glyph.style.transform = 'scale(0.65)';
      }
      const span = to - from;
      let finishRef: (() => void) | null = null;
      const cleanup = () => {
        btn.style.width = '';
        btn.style.minWidth = '';
        delete btn.dataset.widthMorphing;
        if (glyph) {
          glyph.style.width = '';
          glyph.style.marginRight = '';
          glyph.style.overflow = '';
          glyph.style.opacity = '';
          glyph.style.transform = '';
        }
      };
      const spring = runSpring({
        from,
        to,
        config: B2_SPRINGS.open,
        precision: 0.25,
        onUpdate: (v) => {
          btn.style.width = `${Math.max(36, v).toFixed(2)}px`;
          if (glyph && glyphW > 0 && span > 0) {
            const p = Math.max(0, Math.min(1, (v - from) / span));
            const op = Math.max(0, Math.min(1, (p - 0.15) / 0.85));
            glyph.style.width = `${(glyphW * p).toFixed(2)}px`;
            glyph.style.marginRight = `${(-bodyGap * (1 - p)).toFixed(2)}px`;
            glyph.style.opacity = op.toFixed(3);
            glyph.style.transform = `scale(${(0.65 + 0.35 * p).toFixed(3)})`;
          }
        },
        onComplete: () => {
          finishRef?.();
          onSettled?.();
        },
      });
      finishRef = registerSpring(spring.cancel, cleanup).finish;
    },
    [registerSpring],
  );

  const fitIcons = useCallback(
    (animateChange = false) => {
      const group = groupRef.current;
      if (!group || isInMorphingDialog(group) || ghostsRef.current.length > 0) return;
      if (
        group.querySelector(
          '[data-width-morphing="true"], [data-succeeded="true"], [data-swap-morph="true"]',
        )
      ) {
        return;
      }

      const budget = measureRailBudget(group);
      if (budget === null) return;

      const prevFit = group.dataset.fit as FitTier | undefined;
      const buttons = [
        ...group.querySelectorAll<HTMLElement>(':scope > .pill-hero:not([data-exit-ghost])'),
      ];
      const glyphVisible = (btn: HTMLElement) => {
        const g = btn.querySelector<HTMLElement>(':scope > .pill-hero-body > .pill-hero-glyph');
        return Boolean(g && getComputedStyle(g).display !== 'none');
      };
      const shouldAnimate = animateChange && Boolean(prevFit) && !prefersReducedMotion();
      const beforeWidths = shouldAnimate
        ? new Map(buttons.map((b) => [b, b.getBoundingClientRect().width]))
        : null;
      const beforeGlyphs = shouldAnimate ? new Map(buttons.map((b) => [b, glyphVisible(b)])) : null;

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

      if (beforeWidths && prevFit !== chosen) {
        for (const btn of buttons) {
          const from = beforeWidths.get(btn) ?? 0;
          const to = btn.getBoundingClientRect().width;
          const appeared = !beforeGlyphs?.get(btn) && glyphVisible(btn);
          springButtonWidth(btn, from, to, appeared);
        }
      }
    },
    [springButtonWidth],
  );

  // Coordinate sibling enter/exit transitions with dynamic fit tiers so buttons never snap
  // on a single frame when a sibling appears or retracts.
  useLayoutEffect(() => {
    const group = groupRef.current;
    if (!group) return;

    const currentButtons = [
      ...group.querySelectorAll<HTMLElement>(':scope > .pill-hero:not([data-exit-ghost])'),
    ];
    const sigOf = (btn: HTMLElement) =>
      `${btn.dataset.tone ?? 'primary'}:${btn.getAttribute('aria-label') || btn.textContent?.trim() || ''}`;
    const prev = prevSnapshotsRef.current;

    const canAnimate =
      prev.length > 0 &&
      !prefersReducedMotion() &&
      !isInMorphingDialog(group) &&
      group.dataset.swapMorph !== 'true';

    // 1) A cradled sibling entered on the left (count grew, e.g. 1 → 2 or 2 → 3):
    //    capture any live retracting ghost width & surviving hero width before cancelling,
    //    settle the final fit tier, then spring both in lockstep from their live sizes.
    if (canAnimate && currentButtons.length > prev.length) {
      const activeGhostWidths = ghostsRef.current.map((g) => g.getBoundingClientRect().width);
      const prevLast = prev[prev.length - 1];
      const nextLast = currentButtons[currentButtons.length - 1];
      const liveLastWidth = nextLast.getBoundingClientRect().width || prevLast?.width || 0;

      clearAnimations();
      fitIcons(false);

      const addedCount = currentButtons.length - prev.length;
      const nextLastWidth = nextLast.getBoundingClientRect().width;

      const nextSnaps = currentButtons.map((btn) => {
        const w = btn.getBoundingClientRect().width;
        return {
          sig: sigOf(btn),
          width: w,
          settledWidth: w,
          html: btn.innerHTML,
          className: btn.className,
        };
      });
      prevSnapshotsRef.current = nextSnaps;

      if (prevLast && sigOf(nextLast) === prevLast.sig && !nextLast.dataset.widthMorphing) {
        springButtonWidth(nextLast, liveLastWidth, nextLastWidth);
      }

      for (let i = 0; i < addedCount; i++) {
        const btn = currentButtons[i];
        const snap = nextSnaps[i];
        const target = btn.getBoundingClientRect().width;
        if (target <= 8) continue;
        const startW = Math.max(0, Math.min(target, activeGhostWidths[i] ?? 0));
        const startRatio = startW / Math.max(1, target);
        const computed = getComputedStyle(btn);
        const padL = parseFloat(computed.paddingLeft) || 0;
        const padR = parseFloat(computed.paddingRight) || 0;
        btn.style.width = `${startW.toFixed(2)}px`;
        btn.style.minWidth = '0px';
        btn.style.paddingLeft = `${(padL * startRatio).toFixed(2)}px`;
        btn.style.paddingRight = `${(padR * startRatio).toFixed(2)}px`;
        btn.style.opacity = `${Math.min(1, startRatio * 1.35).toFixed(3)}`;
        btn.style.overflow = 'hidden';
        btn.dataset.widthMorphing = 'true';
        snap.width = startW;

        let finishRef: (() => void) | null = null;
        const cleanup = () => {
          btn.style.width = '';
          btn.style.minWidth = '';
          btn.style.paddingLeft = '';
          btn.style.paddingRight = '';
          btn.style.opacity = '';
          btn.style.overflow = '';
          delete btn.dataset.widthMorphing;
        };
        const spring = runSpring({
          from: startW,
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
            snap.width = clamped;
          },
          onComplete: () => {
            finishRef?.();
            snap.width = btn.getBoundingClientRect().width;
            fitIcons(true);
          },
        });
        finishRef = registerSpring(spring.cancel, cleanup).finish;
      }
      return;
    }

    // 2) A cradled sibling departed from the left (count shrank, e.g. 2 → 1):
    //    capture the surviving pill's live width before cancelling any in-flight spring,
    //    hold the current fit tier while the exit ghost retracts behind the surviving pill,
    //    fading its label out faster than its width so text never slices mid-retract,
    //    then let `fitIcons(true)` spring the surviving pill smoothly into any freed space.
    if (canAnimate && currentButtons.length < prev.length && currentButtons.length >= 1) {
      const prevLast = prev[prev.length - 1];
      const nextLast = currentButtons[currentButtons.length - 1];
      const liveLastWidth = nextLast.getBoundingClientRect().width;

      clearAnimations();

      const settledLastWidth = nextLast.getBoundingClientRect().width;
      prevSnapshotsRef.current = currentButtons.map((btn) => {
        const w = btn.getBoundingClientRect().width;
        return {
          sig: sigOf(btn),
          width: w,
          settledWidth: w,
          html: btn.innerHTML,
          className: btn.className,
        };
      });
      if (
        prevLast &&
        sigOf(nextLast) === prevLast.sig &&
        !nextLast.dataset.widthMorphing &&
        Math.abs(liveLastWidth - settledLastWidth) >= 2
      ) {
        springButtonWidth(nextLast, liveLastWidth, settledLastWidth, false, () => {
          if (!ghostsRef.current.length) fitIcons(true);
        });
      }
      const removed = prev.slice(0, prev.length - currentButtons.length);
      for (const item of removed) {
        if (item.width <= 8) continue;
        const fullWidth = Math.max(1, item.settledWidth || item.width);
        const startRatio = Math.max(0, Math.min(1, item.width / fullWidth));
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
        const ghostBody = ghost.querySelector<HTMLElement>(':scope > .pill-hero-body');

        const applyGhostFrame = (w: number) => {
          const ratio = Math.max(0, Math.min(1, w / fullWidth));
          ghost.style.width = `${w.toFixed(2)}px`;
          ghost.style.paddingLeft = `${(padL * ratio).toFixed(2)}px`;
          ghost.style.paddingRight = `${(padR * ratio).toFixed(2)}px`;
          ghost.style.opacity = `${Math.min(1, ratio * 1.15).toFixed(3)}`;
          if (ghostBody) {
            // Fade the label out cleanly before the capsule gets too narrow for its text.
            ghostBody.style.opacity = Math.max(0, (ratio - 0.55) / 0.45).toFixed(3);
          }
        };
        // Initialise frame 0 from the live fraction so an interrupted enter never flashes to 100%.
        if (startRatio < 1) applyGhostFrame(item.width);

        let finishRef: (() => void) | null = null;
        const cleanup = () => {
          ghost.remove();
          ghostsRef.current = ghostsRef.current.filter((g) => g !== ghost);
        };
        const spring = runSpring({
          from: item.width,
          to: 0,
          config: B2_SPRINGS.close,
          precision: 0.4,
          onUpdate: (value) => applyGhostFrame(Math.max(0, value)),
          onComplete: () => {
            finishRef?.();
            fitIcons(true);
            const settled = [
              ...group.querySelectorAll<HTMLElement>(':scope > .pill-hero:not([data-exit-ghost])'),
            ];
            prevSnapshotsRef.current = settled.map((btn) => {
              const w = btn.getBoundingClientRect().width;
              return {
                sig: sigOf(btn),
                width: w,
                settledWidth: w,
                html: btn.innerHTML,
                className: btn.className,
              };
            });
          },
        });
        finishRef = registerSpring(spring.cancel, cleanup).finish;
      }
      if (!ghostsRef.current.length) fitIcons(true);
      return;
    }

    // 3) Resting render / mount / same-count update: let active springs keep running
    //    when an unrelated parent re-render kept the exact same button signatures.
    const sameSignatures =
      prev.length === currentButtons.length &&
      currentButtons.every((btn, idx) => sigOf(btn) === prev[idx]?.sig);
    if (
      canAnimate &&
      sameSignatures &&
      (activeSpringsRef.current.length > 0 || ghostsRef.current.length > 0)
    ) {
      return;
    }
    clearAnimations();
    fitIcons(false);
    prevSnapshotsRef.current = currentButtons.map((btn) => {
      const w = btn.getBoundingClientRect().width;
      return {
        sig: sigOf(btn),
        width: w,
        settledWidth: w,
        html: btn.innerHTML,
        className: btn.className,
      };
    });
  }, [children, transitionKey, clearAnimations, fitIcons, registerSpring, springButtonWidth]);

  // Registered in useLayoutEffect so parent PillSheet's synchronous pillsheet:fit event is caught
  // right after showModal() and before morphOpen() measures target dialog geometry.
  useLayoutEffect(() => {
    const group = groupRef.current;
    const rail = group?.parentElement;
    if (!group || !rail) return;
    const dialog = group.closest('dialog.pill-sheet');
    const onDialogFit = () => {
      fitIcons(false);
      const currentButtons = [
        ...group.querySelectorAll<HTMLElement>(':scope > .pill-hero:not([data-exit-ghost])'),
      ];
      prevSnapshotsRef.current = currentButtons.map((btn) => {
        const w = btn.getBoundingClientRect().width;
        return {
          sig: `${btn.dataset.tone ?? 'primary'}:${btn.getAttribute('aria-label') || btn.textContent?.trim() || ''}`,
          width: w,
          settledWidth: w,
          html: btn.innerHTML,
          className: btn.className,
        };
      });
    };
    dialog?.addEventListener('pillsheet:fit', onDialogFit);
    dialog?.addEventListener('pillsheet:landed', onDialogFit);
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => fitIcons(false)) : null;
    observer?.observe(rail);
    return () => {
      dialog?.removeEventListener('pillsheet:fit', onDialogFit);
      dialog?.removeEventListener('pillsheet:landed', onDialogFit);
      observer?.disconnect();
    };
  }, [fitIcons]);

  useEffect(() => clearAnimations, [clearAnimations]);

  const onWidthSettled = useCallback(() => fitIcons(true), [fitIcons]);

  return (
    <PillActionGroupContext.Provider value={{ measuringRef, onWidthSettled }}>
      <div
        ref={groupRef}
        className={joinClasses('pill-action-group', className)}
        role={ariaLabel ? 'group' : undefined}
        aria-label={ariaLabel}
      >
        {children}
      </div>
    </PillActionGroupContext.Provider>
  );
}
