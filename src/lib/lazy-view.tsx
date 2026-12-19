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

  // `preload()` hands out one promise per load and never swaps it once settled: React
  // replays a suspended `use()` against the promise it saw first, and a different one on
  // the replay is the dev "suspended by an uncached promise" error. Settling marks that
  // promise `fulfilled` in place (React's thenable-tracking convention, which `use()`
  // checks first), so a loaded view still renders synchronously while calling `use()`
  // on every render (it must not be conditional).
  const settle = (promise: Promise<ComponentType<P>>, component: ComponentType<P>) => {
    Resolved = component;
    Object.assign(promise, { status: 'fulfilled', value: component });
  };

  const preload = (): Promise<ComponentType<P>> => {
    if (!pending) {
      const loading: Promise<ComponentType<P>> = loader().then(
        (component) => {
          if (!Resolved) settle(loading, component);
          return component;
        },
        (error) => {
          if (!Resolved) pending = null;
          throw error;
        },
      );
      pending = loading;
    }
    return pending;
  };

  const prime = (component: ComponentType<P>) => {
    if (Resolved) return;
    pending ??= Promise.resolve(component);
    settle(pending, component);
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
