'use client';

import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type ReactElement,
  type ReactNode,
} from 'react';
import { X, LoaderCircle } from 'lucide-react';
import workspacePage from './workspace-page.module.css';

export function Button({
  children,
  className = '',
  kind = 'secondary',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  kind?: 'primary' | 'secondary' | 'ghost' | 'danger';
}) {
  return (
    <button type="button" className={`button button-${kind} ${className}`} {...props}>
      {children}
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
export function Modal({
  title,
  children,
  onClose,
  wide = false,
  initialFocus,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  initialFocus?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = `dialog-${title.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
  useEffect(() => {
    const d = ref.current;
    const previousFocus = document.activeElement;
    d?.showModal();
    if (initialFocus) d?.querySelector<HTMLElement>(initialFocus)?.focus();
    return () => {
      d?.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [initialFocus]);
  return (
    <dialog
      ref={ref}
      className={`modal ${workspacePage.studio} ${wide ? 'modal-wide' : ''}`}
      aria-labelledby={titleId}
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-head">
        <h2 id={titleId}>{title}</h2>
        <Button kind="ghost" onClick={onClose} aria-label="Close dialog">
          <X size={18} />
        </Button>
      </div>
      {children}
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
    <div className={`empty-state ${workspacePage.studio}`}>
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
      <LoaderCircle size={16} className="spin" />
      {children}
    </span>
  );
}
export const durationLabel = (seconds: number | null) =>
  seconds === null
    ? 'Duration unknown'
    : `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60)
        .toString()
        .padStart(2, '0')}`;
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
