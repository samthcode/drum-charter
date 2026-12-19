import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { lazyView } from './lazy-view';

describe('lazyView preloadable wrapper', () => {
  it('deduplicates concurrent preload calls and flips isLoaded synchronously once resolved', async () => {
    const Dummy = () => null;
    const loader = vi.fn().mockResolvedValue(Dummy);
    const View = lazyView(loader);

    expect(View.isLoaded()).toBe(false);
    const [a, b] = await Promise.all([View.preload(), View.preload()]);
    expect(a).toBe(Dummy);
    expect(b).toBe(Dummy);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(View.isLoaded()).toBe(true);
  });

  it('hands out the same promise before and after it settles, so a suspended use() replays cleanly', async () => {
    const Dummy = () => null;
    const View = lazyView(() => Promise.resolve(Dummy));
    const loading = View.preload();
    await loading;
    expect(View.preload()).toBe(loading);
    expect(loading).toMatchObject({ status: 'fulfilled', value: Dummy });

    const Primed = lazyView(() => new Promise<typeof Dummy>(() => {}));
    const inFlight = Primed.preload();
    Primed.prime(Dummy);
    expect(Primed.preload()).toBe(inFlight);
    expect(inFlight).toMatchObject({ status: 'fulfilled', value: Dummy });
  });

  it('allows synchronous priming from per-route entry points without invoking the lazy loader', async () => {
    const Dummy = () => null;
    const loader = vi.fn().mockResolvedValue(Dummy);
    const View = lazyView(loader);

    View.prime(Dummy);
    expect(View.isLoaded()).toBe(true);
    expect(await View.preload()).toBe(Dummy);
    expect(loader).not.toHaveBeenCalled();
  });

  it('recovers if an initial preload rejects so a subsequent attempt can succeed', async () => {
    const Dummy = () => null;
    const loader = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(Dummy);
    const View = lazyView(loader);

    await expect(View.preload()).rejects.toThrow('offline');
    expect(View.isLoaded()).toBe(false);
    expect(await View.preload()).toBe(Dummy);
    expect(View.isLoaded()).toBe(true);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('renders a loaded view synchronously, including after prime()', async () => {
    const Dummy = ({ label }: { label: string }) => label;
    const View = lazyView(() => Promise.resolve(Dummy));
    await View.preload();
    expect(renderToStaticMarkup(createElement(View, { label: 'a' }))).toBe('a');
    expect(renderToStaticMarkup(createElement(View, { label: 'b' }))).toBe('b');

    const Primed = lazyView<{ label: string }>(() => new Promise(() => {}));
    Primed.prime(Dummy);
    expect(renderToStaticMarkup(createElement(Primed, { label: 'c' }))).toBe('c');
  });
});
