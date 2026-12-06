'use client';

import type { AnchorHTMLAttributes, MouseEvent, Ref } from 'react';
import { navigate, preloadRoute } from '@/lib/navigation';

export type AppLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  href: string;
  replace?: boolean;
  scroll?: boolean;
  prefetch?: boolean;
  ref?: Ref<HTMLAnchorElement>;
};

function isModifiedClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

function isInternalHref(href: string): boolean {
  if (!href || href.startsWith('#')) return false;
  if (href.startsWith('/') && !href.startsWith('//')) return true;
  if (typeof window === 'undefined') return false;
  try {
    return new URL(href, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * Semantic anchor that navigates instantaneously on the client via History API
 * (zero RSC round-trips) and warms destination code-split chunks on hover/focus/touch.
 */
export function AppLink({
  href,
  replace = false,
  scroll = true,
  prefetch = true,
  target,
  download,
  onClick,
  onPointerEnter,
  onFocus,
  onTouchStart,
  ref,
  ...rest
}: AppLinkProps) {
  function warm() {
    if (prefetch && isInternalHref(href)) preloadRoute(href);
  }

  return (
    <a
      ref={ref}
      href={href}
      target={target}
      download={download}
      onPointerEnter={(event) => {
        warm();
        onPointerEnter?.(event);
      }}
      onFocus={(event) => {
        warm();
        onFocus?.(event);
      }}
      onTouchStart={(event) => {
        warm();
        onTouchStart?.(event);
      }}
      onClick={(event) => {
        onClick?.(event);
        if (
          event.defaultPrevented ||
          isModifiedClick(event) ||
          (target && target !== '_self') ||
          download !== undefined ||
          !isInternalHref(href)
        ) {
          return;
        }
        event.preventDefault();
        navigate(href, { replace, scroll });
      }}
      {...rest}
    />
  );
}
