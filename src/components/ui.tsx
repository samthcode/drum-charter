'use client';

import Link from 'next/link';
import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import { ListMusic, LoaderCircle, X } from 'lucide-react';
import { durationLabel } from '@/lib/format';
import { setlistBadgeTone, setlistInitials } from '@/lib/setlist-badge';
import { useVisualViewport } from './use-visual-viewport';

export { durationLabel };

// Ref-counted body scroll lock so nested modals/drawers never clobber the saved scroll position.
let bodyLockCount = 0;
let savedScroll = { x: 0, y: 0 };
let savedBodyStyle: {
  overflow: string;
  position: string;
  top: string;
  left: string;
  width: string;
} | null = null;

function lockBodyScroll() {
  if (bodyLockCount === 0) {
    const style = document.body.style;
    savedScroll = { x: window.scrollX, y: window.scrollY };
    savedBodyStyle = {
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
      top: `${-savedScroll.y}px`,
      left: `${-savedScroll.x}px`,
      width: '100%',
    });
  }
  bodyLockCount++;
}

function unlockBodyScroll() {
  bodyLockCount = Math.max(0, bodyLockCount - 1);
  if (bodyLockCount === 0 && savedBodyStyle) {
    Object.assign(document.body.style, savedBodyStyle);
    savedBodyStyle = null;
    window.scrollTo({ left: savedScroll.x, top: savedScroll.y, behavior: 'instant' });
  }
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
export function Modal({
  title,
  children,
  onClose,
  open = true,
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
  open?: boolean;
  wide?: boolean;
  initialFocus?: string;
  className?: string;
  headerActions?: ReactNode;
  closeLabel?: string;
  ariaLabel?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const onCloseRef = useRef(onClose);
  const previousFocusRef = useRef<Element | null>(null);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useVisualViewport(ref);
  const titleId = useId();

  const requestClose = useCallback(() => {
    onCloseRef.current();
  }, []);

  useEffect(() => {
    if (!open) return;
    const d = ref.current;
    previousFocusRef.current = document.activeElement;
    lockBodyScroll();
    if (d && !d.open) d.showModal();
    if (initialFocus) d?.querySelector<HTMLElement>(initialFocus)?.focus({ preventScroll: true });
    return () => {
      const active = document.activeElement;
      const shouldRestore = !active || active === document.body || Boolean(d?.contains(active));
      if (d?.open) d.close();
      unlockBodyScroll();
      const prev = previousFocusRef.current;
      if (shouldRestore && prev instanceof HTMLElement && prev.isConnected)
        prev.focus({ preventScroll: true });
    };
  }, [open, initialFocus]);

  return (
    <dialog
      ref={ref}
      className={`modal ${wide ? 'modal-wide' : ''} ${className}`}
      inert={!open}
      aria-hidden={!open || undefined}
      aria-labelledby={ariaLabel ? undefined : titleId}
      aria-label={ariaLabel}
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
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
          requestClose();
      }}
    >
      <div className="modal-head">
        <h2 id={titleId}>{title}</h2>
        {headerActions}
        <IconButton label={closeLabel} onClick={requestClose}>
          <X size={18} aria-hidden="true" />
        </IconButton>
      </div>
      {children}
    </dialog>
  );
}
/** Bottom and side drawers share native modal focus, dismissal and one surface/motion style. */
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
