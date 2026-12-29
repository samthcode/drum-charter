'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from 'react';
import { Check, Info, X } from 'lucide-react';
import { DUR_FAST, DUR_INSTANT, prefersReducedMotion } from '@/lib/motion';

export type ToastAction = {
  label: string;
  onClick: () => void;
};

export type ToastOptions = {
  action?: ToastAction;
  /** Milliseconds before auto-dismissal. Defaults to 2800ms (8000ms when an action is present). */
  duration?: number;
  /** Allow dismissing the toast early. Defaults to true for all toasts. */
  dismissible?: boolean;
  /** `notice` explains why something didn't happen, with an info mark instead of a tick. */
  tone?: 'done' | 'notice';
  /** Called once when the toast expires, is dismissed, or is replaced without its action running. */
  onExpire?: () => void;
};

export type ToastItem = {
  id: number;
  message: string;
  action?: ToastAction;
  dismissible: boolean;
  tone: 'done' | 'notice';
};

type ToastContextValue = {
  showToast: (message: string, options?: ToastOptions) => number;
  dismissToast: (id?: number, acted?: boolean) => void;
};

type ToastViewportContextValue = {
  toast: ToastItem | null;
  closing: boolean;
  hasShelfHost: boolean;
  registerShelfHost: () => () => void;
  dismissToast: (id?: number, acted?: boolean) => void;
  pauseTimer: () => void;
  resumeTimer: () => void;
};

const DEFAULT_TOAST_DURATION = 2800;
export const ACTION_TOAST_DURATION = 8000;
const RESUME_MIN_DURATION = 1500;

const ToastContext = createContext<ToastContextValue>({
  showToast: () => 0,
  dismissToast: () => {},
});

const ToastViewportContext = createContext<ToastViewportContextValue>({
  toast: null,
  closing: false,
  hasShelfHost: false,
  registerShelfHost: () => () => {},
  dismissToast: () => {},
  pauseTimer: () => {},
  resumeTimer: () => {},
});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastItem | null>(null);
  const [closing, setClosing] = useState(false);
  const [shelfHostCount, setShelfHostCount] = useState(0);
  const nextIdRef = useRef(1);
  const activeIdRef = useRef<number | null>(null);
  const expireRef = useRef<(() => void) | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedAtRef = useRef<number>(0);
  const remainingRef = useRef<number>(0);
  const pausedRef = useRef(false);

  const fireExpire = useCallback(() => {
    const fn = expireRef.current;
    expireRef.current = null;
    fn?.();
  }, []);

  const registerShelfHost = useCallback(() => {
    setShelfHostCount((count) => count + 1);
    return () => {
      setShelfHostCount((count) => Math.max(0, count - 1));
    };
  }, []);

  const clearTimers = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (clearTimer.current) clearTimeout(clearTimer.current);
    hideTimer.current = null;
    clearTimer.current = null;
  }, []);

  const beginDismiss = useCallback(
    (acted = false) => {
      clearTimers();
      if (acted) expireRef.current = null;
      else fireExpire();
      // Reduced motion still gets a short cross-fade out rather than a hard cut.
      setClosing(true);
      clearTimer.current = setTimeout(
        () => {
          activeIdRef.current = null;
          setToast(null);
          setClosing(false);
        },
        prefersReducedMotion() ? DUR_INSTANT : DUR_FAST,
      );
    },
    [clearTimers, fireExpire],
  );

  const scheduleHide = useCallback(
    (delay: number) => {
      clearTimers();
      startedAtRef.current = Date.now();
      remainingRef.current = delay;
      hideTimer.current = setTimeout(() => {
        beginDismiss(false);
      }, delay);
    },
    [beginDismiss, clearTimers],
  );

  const dismissToast = useCallback(
    (id?: number, acted = false) => {
      if (activeIdRef.current === null) return;
      if (id !== undefined && activeIdRef.current !== id) return;
      pausedRef.current = false;
      beginDismiss(acted);
    },
    [beginDismiss],
  );

  const showToast = useCallback(
    (text: string, options?: ToastOptions): number => {
      const trimmed = text.trim();
      if (!trimmed) return 0;
      // Never permanently expire an Undo toast that was replaced while hidden behind an open sheet.
      if (pausedRef.current) expireRef.current = null;
      else fireExpire();
      const id = nextIdRef.current++;
      activeIdRef.current = id;
      expireRef.current = options?.onExpire ?? null;
      pausedRef.current = false;
      setClosing(false);
      setToast({
        id,
        message: trimmed,
        action: options?.action,
        dismissible: options?.dismissible ?? true,
        tone: options?.tone ?? 'done',
      });
      const duration =
        options?.duration ?? (options?.action ? ACTION_TOAST_DURATION : DEFAULT_TOAST_DURATION);
      scheduleHide(duration);
      return id;
    },
    [fireExpire, scheduleHide],
  );

  const pauseTimer = useCallback(() => {
    if (pausedRef.current || !hideTimer.current) return;
    pausedRef.current = true;
    const elapsed = Date.now() - startedAtRef.current;
    remainingRef.current = Math.max(0, remainingRef.current - elapsed);
    clearTimeout(hideTimer.current);
    hideTimer.current = null;
  }, []);

  const resumeTimer = useCallback(() => {
    if (!pausedRef.current || activeIdRef.current === null || closing) return;
    pausedRef.current = false;
    scheduleHide(Math.max(remainingRef.current, RESUME_MIN_DURATION));
  }, [closing, scheduleHide]);

  useEffect(() => clearTimers, [clearTimers]);

  return (
    <ToastContext.Provider value={{ showToast, dismissToast }}>
      <ToastViewportContext.Provider
        value={{
          toast,
          closing,
          hasShelfHost: shelfHostCount > 0,
          registerShelfHost,
          dismissToast,
          pauseTimer,
          resumeTimer,
        }}
      >
        {children}
      </ToastViewportContext.Provider>
    </ToastContext.Provider>
  );
}

export function useToastViewport() {
  return useContext(ToastViewportContext);
}

type ToastBodyProps = {
  toast: ToastItem;
  closing: boolean;
  dismissToast: (id?: number, acted?: boolean) => void;
  pauseTimer: () => void;
  resumeTimer: () => void;
};

/**
 * One toast body for both hosts. `shelf` renders inside PillDock's inset shelf
 * with borderless, colour-led controls; `floating` is the fallback pill for
 * pages without a mounted PillDock.
 */
function ToastBody({
  variant,
  toast,
  closing,
  dismissToast,
  pauseTimer,
  resumeTimer,
}: ToastBodyProps & { variant: 'shelf' | 'floating' }) {
  const handleBlur = useCallback(
    (event: FocusEvent<HTMLDivElement>) => {
      if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
      resumeTimer();
    },
    [resumeTimer],
  );
  // Where keyboard focus was before it entered the toast, so closing the toast hands it back.
  const cameFrom = useRef<HTMLElement | null>(null);
  const handleFocus = useCallback(
    (event: FocusEvent<HTMLDivElement>) => {
      const from = event.relatedTarget;
      if (from instanceof HTMLElement && !event.currentTarget.contains(from)) {
        cameFrom.current = from;
      }
      pauseTimer();
    },
    [pauseTimer],
  );
  const bodyRef = useRef<HTMLDivElement>(null);
  // A second Enter while it fades must not undo another edit.
  const answered = useRef<number | null>(null);
  const close = (after?: () => void) => {
    if (answered.current === toast.id) return;
    answered.current = toast.id;
    const toastElement = bodyRef.current;
    dismissToast(toast.id, Boolean(after));
    after?.();
    // Unless the action moved focus on purpose, return it instead of dropping it on the page.
    requestAnimationFrame(() => {
      const active = document.activeElement;
      const lost = !active || active === document.body || toastElement?.contains(active);
      if (lost && cameFrom.current?.isConnected) cameFrom.current.focus({ preventScroll: true });
    });
  };
  const cls = variant === 'shelf' ? 'pill-shelf-toast' : 'toast';
  const iconSize = variant === 'shelf' ? 13 : 14;

  return (
    <div
      ref={bodyRef}
      className={variant === 'shelf' ? cls : 'toast-pill'}
      data-closing={closing ? 'true' : undefined}
      data-has-action={toast.action ? 'true' : undefined}
      onMouseEnter={pauseTimer}
      onMouseLeave={resumeTimer}
      onFocus={handleFocus}
      onBlur={handleBlur}
    >
      {toast.tone === 'notice' ? (
        <Info size={iconSize} className={`${cls}-icon`} aria-hidden="true" />
      ) : (
        <Check size={iconSize} className={`${cls}-icon`} aria-hidden="true" />
      )}
      <span className={`${cls}-message`}>{toast.message}</span>
      {(toast.action || toast.dismissible) && (
        // The action and dismiss stay together when a narrow shelf wraps the message.
        <span className={`${cls}-end`}>
          {toast.action && (
            <>
              <span className={`${cls}-sep`} aria-hidden="true">
                ·
              </span>
              <button
                type="button"
                className={`${cls}-action`}
                onClick={() => close(toast.action?.onClick)}
              >
                {toast.action.label}
              </button>
            </>
          )}
          {toast.dismissible && (
            <button
              type="button"
              className={`${cls}-dismiss`}
              aria-label="Dismiss notification"
              onClick={() => close()}
            >
              <X size={iconSize} aria-hidden="true" />
            </button>
          )}
        </span>
      )}
    </div>
  );
}

/** Toast content rendered inside PillDock's inset shelf. */
export function ShelfToastContent(props: ToastBodyProps) {
  return <ToastBody variant="shelf" {...props} />;
}

/**
 * Fallback floating toast viewport for pages without a mounted PillDock host.
 * Whenever a PillDock is present, toasts render inside its inset shelf instead.
 */
export function ToastViewport() {
  const { toast, closing, hasShelfHost, dismissToast, pauseTimer, resumeTimer } =
    useContext(ToastViewportContext);
  if (hasShelfHost) return null;
  // The live region stays mounted so each new toast is announced.
  return (
    <div className="toast-live" role="status" aria-live="polite">
      {toast && (
        <ToastBody
          variant="floating"
          toast={toast}
          closing={closing}
          dismissToast={dismissToast}
          pauseTimer={pauseTimer}
          resumeTimer={resumeTimer}
        />
      )}
    </div>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
