'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Check } from 'lucide-react';
import { DUR_FAST, prefersReducedMotion } from '@/lib/motion';

type ToastContextValue = {
  showToast: (message: string) => void;
};

const ToastContext = createContext<ToastContextValue>({ showToast: () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (clearTimer.current) clearTimeout(clearTimer.current);
    hideTimer.current = null;
    clearTimer.current = null;
  }, []);

  const showToast = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      clearTimers();
      setClosing(false);
      setMessage(trimmed);
      hideTimer.current = setTimeout(() => {
        if (prefersReducedMotion()) {
          setMessage(null);
          return;
        }
        setClosing(true);
        clearTimer.current = setTimeout(() => {
          setMessage(null);
          setClosing(false);
        }, DUR_FAST);
      }, 2800);
    },
    [clearTimers],
  );

  useEffect(() => clearTimers, [clearTimers]);

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {message && (
        <div
          className="toast-pill no-print"
          role="status"
          aria-live="polite"
          data-closing={closing ? 'true' : undefined}
        >
          <Check size={14} aria-hidden="true" />
          <span>{message}</span>
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
