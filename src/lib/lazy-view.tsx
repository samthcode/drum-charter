'use client';

import { use, type ComponentType } from 'react';

export type LazyViewComponent<P extends object> = ComponentType<P> & {
  preload: () => Promise<ComponentType<P>>;
  prime: (component: ComponentType<P>) => void;
  isLoaded: () => boolean;
};

/**
 * Code-split client component wrapper with synchronous fast-path once preloaded or primed.
 * Uses React 19's `use()` when still loading and always renders `<Component {...props} />`
 * directly, so transitioning from suspended -> resolved never changes the rendered element
 * type or remounts child state on a later parent re-render.
 */
export function lazyView<P extends object>(
  loader: () => Promise<ComponentType<P>>,
): LazyViewComponent<P> {
  let Resolved: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;

  const preload = (): Promise<ComponentType<P>> => {
    if (Resolved) return Promise.resolve(Resolved);
    if (!pending) {
      pending = loader().then(
        (component) => {
          Resolved = component;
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
  };

  function LazyView(props: P) {
    const Component = Resolved ?? use(preload());
    return <Component {...props} />;
  }

  LazyView.preload = preload;
  LazyView.prime = prime;
  LazyView.isLoaded = () => Resolved !== null;
  return LazyView;
}
