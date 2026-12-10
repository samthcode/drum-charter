'use client';

import { use, type ComponentType } from 'react';

export type LazyViewComponent<P extends object> = ComponentType<P> & {
  preload: () => Promise<ComponentType<P>>;
  prime: (component: ComponentType<P>) => void;
  isLoaded: () => boolean;
};

/**
 * Code-split client component wrapper with synchronous fast-path once preloaded or primed.
 * Always calls React 19's `use()` (it suspends only while loading) and renders `<Component {...props} />`
 * directly, so transitioning from suspended -> resolved never changes the rendered element
 * type or remounts child state on a later parent re-render.
 */
export function lazyView<P extends object>(
  loader: () => Promise<ComponentType<P>>,
): LazyViewComponent<P> {
  let Resolved: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;

  // A promise React's `use()` already reads as fulfilled, so a loaded view renders
  // synchronously while still calling `use()` on every render (it must not be conditional).
  // `status`/`value` follow React's thenable-tracking convention that `use()` checks first.
  const settled = (component: ComponentType<P>) =>
    Object.assign(Promise.resolve(component), { status: 'fulfilled', value: component });

  const preload = (): Promise<ComponentType<P>> => {
    if (!pending) {
      pending = loader().then(
        (component) => {
          Resolved = component;
          pending = settled(component);
          return component;
        },
        (error) => {
          pending = null;
          throw error;
        },
      );
    }
    return pending;
  };

  const prime = (component: ComponentType<P>) => {
    Resolved = component;
    pending = settled(component);
  };

  function LazyView(props: P) {
    const Component = use(preload());
    return <Component {...props} />;
  }

  LazyView.preload = preload;
  LazyView.prime = prime;
  LazyView.isLoaded = () => Resolved !== null;
  return LazyView;
}
