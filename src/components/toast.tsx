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
import { Check, X } from 'lucide-react';
import { DUR_FAST, prefersReducedMotion } from '@/lib/motion';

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
};

type ToastItem = {
  id: number;
  message: string;
  action?: ToastAction;
  dismissible: boolean;
};

type ToastContextValue = {
  showToast: (message: string, options?: ToastOptions) => number;
  dismissToast: (id?: number) => void;
};

type ToastViewportContextValue = {
  toast: ToastItem | null;
  closing: boolean;
  dismissToast: (id?: number) => void;
  pauseTimer: () => void;
  resumeTimer: () => void;
};

const DEFAULT_TOAST_DURATION = 2800;
const ACTION_TOAST_DURATION = 8000;
const RESUME_MIN_DURATION = 1500;

const ToastContext = createContext<ToastContextValue>({
  showToast: () => 0,
  dismissToast: () => {},
});

const ToastViewportContext = createContext<ToastViewportContextValue>({
  toast: null,
  closing: false,
  dismissToast: () => {},
  pauseTimer: () => {},
  resumeTimer: () => {},
});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastItem | null>(null);
  const [closing, setClosing] = useState(false);
  const nextIdRef = useRef(1);
  const activeIdRef = useRef<number | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedAtRef = useRef<number>(0);
  const remainingRef = useRef<number>(0);
  const pausedRef = useRef(false);

  const clearTimers = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (clearTimer.current) clearTimeout(clearTimer.current);
    hideTimer.current = null;
    clearTimer.current = null;
  }, []);

  const beginDismiss = useCallback(() => {
    clearTimers();
    if (prefersReducedMotion()) {
      activeIdRef.current = null;
      setToast(null);
      setClosing(false);
      return;
    }
    setClosing(true);
    clearTimer.current = setTimeout(() => {
      activeIdRef.current = null;
      setToast(null);
      setClosing(false);
    }, DUR_FAST);
  }, [clearTimers]);

  const scheduleHide = useCallback(
    (delay: number) => {
      clearTimers();
      startedAtRef.current = Date.now();
      remainingRef.current = delay;
      hideTimer.current = setTimeout(() => {
        beginDismiss();
      }, delay);
    },
    [beginDismiss, clearTimers],
  );

  const dismissToast = useCallback(
    (id?: number) => {
      if (activeIdRef.current === null) return;
      if (id !== undefined && activeIdRef.current !== id) return;
      pausedRef.current = false;
      beginDismiss();
    },
    [beginDismiss],
  );

  const showToast = useCallback(
    (text: string, options?: ToastOptions): number => {
      const trimmed = text.trim();
      if (!trimmed) return 0;
      const id = nextIdRef.current++;
      activeIdRef.current = id;
      pausedRef.current = false;
      setClosing(false);
      setToast({
        id,
        message: trimmed,
        action: options?.action,
        dismissible: options?.dismissible ?? true,
      });
      const duration =
        options?.duration ?? (options?.action ? ACTION_TOAST_DURATION : DEFAULT_TOAST_DURATION);
      scheduleHide(duration);
      return id;
    },
    [scheduleHide],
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
        value={{ toast, closing, dismissToast, pauseTimer, resumeTimer }}
      >
        {children}
      </ToastViewportContext.Provider>
    </ToastContext.Provider>
  );
}

/** Mounted inside `.app-shell` so `.toast-pill` inherits `--dock-bottom` / `--dock-zone` tokens. */
export function ToastViewport() {
  const { toast, closing, dismissToast, pauseTimer, resumeTimer } =
    useContext(ToastViewportContext);

  const handleBlur = useCallback(
    (event: FocusEvent<HTMLDivElement>) => {
      if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
      resumeTimer();
    },
    [resumeTimer],
  );

  if (!toast) return null;

  return (
    <div
      className="toast-pill no-print"
      role="status"
      aria-live="polite"
      data-closing={closing ? 'true' : undefined}
      data-has-action={toast.action ? 'true' : undefined}
      onMouseEnter={pauseTimer}
      onMouseLeave={resumeTimer}
      onFocus={pauseTimer}
      onBlur={handleBlur}
    >
      <Check size={14} className="toast-icon" aria-hidden="true" />
      <span className="toast-message">{toast.message}</span>
      {toast.action && (
        <>
          <span className="toast-sep" aria-hidden="true">
            ·
          </span>
          <button
            type="button"
            className="toast-action"
            onClick={() => {
              const action = toast.action;
              dismissToast(toast.id);
              action?.onClick();
            }}
          >
            {toast.action.label}
          </button>
        </>
      )}
      {toast.dismissible && (
        <button
          type="button"
          className="toast-dismiss"
          aria-label="Dismiss notification"
          onClick={() => dismissToast(toast.id)}
        >
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
