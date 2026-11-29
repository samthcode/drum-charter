'use client';

import Link from 'next/link';
import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import { X, LoaderCircle } from 'lucide-react';
import { useVisualViewport } from './use-visual-viewport';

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
export function Modal({
  title,
  children,
  onClose,
  wide = false,
  initialFocus,
  className = '',
  headerActions,
  closeLabel = 'Close dialog',
  ariaLabel,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  initialFocus?: string;
  className?: string;
  headerActions?: ReactNode;
  closeLabel?: string;
  ariaLabel?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useVisualViewport(ref);
  const titleId = `dialog-${title.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
  useEffect(() => {
    const d = ref.current;
    const previousFocus = document.activeElement;
    const { scrollX, scrollY } = window;
    const style = document.body.style;
    const previousStyle = {
      overflow: style.overflow,
      position: style.position,
      top: style.top,
      left: style.left,
      width: style.width,
    };
    // Overflow alone still lets Safari scroll the page while revealing its keyboard.
    Object.assign(style, {
      overflow: 'hidden',
      position: 'fixed',
      top: `${-scrollY}px`,
      left: `${-scrollX}px`,
      width: '100%',
    });
    d?.showModal();
    if (initialFocus) d?.querySelector<HTMLElement>(initialFocus)?.focus({ preventScroll: true });
    return () => {
      d?.close();
      Object.assign(style, previousStyle);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected)
        previousFocus.focus({ preventScroll: true });
      window.scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' });
    };
  }, [initialFocus, ref]);
  return (
    <dialog
      ref={ref}
      className={`modal ${wide ? 'modal-wide' : ''} ${className}`}
      aria-labelledby={ariaLabel ? undefined : titleId}
      aria-label={ariaLabel}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        const rect = e.currentTarget.getBoundingClientRect();
        if (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        )
          onClose();
      }}
    >
      <div className="modal-head">
        <h2 id={titleId}>{title}</h2>
        {headerActions}
        <IconButton label={closeLabel} onClick={onClose}>
          <X size={18} />
        </IconButton>
      </div>
      {children}
    </dialog>
  );
}
/** Bottom drawers share native modal focus, dismissal and one surface/motion style. */
export function Drawer({
  className = '',
  children,
  placement = 'bottom',
  ...props
}: Parameters<typeof Modal>[0] & { placement?: 'bottom' | 'side' }) {
  return (
    <Modal
      {...props}
      className={`shared-drawer ${placement === 'bottom' ? 'bottom-drawer' : 'navigation-drawer'} ${className}`}
    >
      {children}
    </Modal>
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
