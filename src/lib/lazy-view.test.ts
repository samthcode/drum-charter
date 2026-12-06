import { describe, expect, it, vi } from 'vitest';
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

  it('renders the resolved component directly with stable element type once loaded', async () => {
    const Dummy = ({ label }: { label: string }) => label;
    const View = lazyView(() => Promise.resolve(Dummy));

    await View.preload();
    const el1 = (View as (props: { label: string }) => { type: unknown; props: { label: string } })(
      { label: 'a' },
    );
    const el2 = (View as (props: { label: string }) => { type: unknown; props: { label: string } })(
      { label: 'b' },
    );
    expect(el1.type).toBe(Dummy);
    expect(el2.type).toBe(Dummy);
    expect(el1.props.label).toBe('a');
    expect(el2.props.label).toBe('b');
  });
});
