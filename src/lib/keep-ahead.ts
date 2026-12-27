/** A hidden page's timers may only run once a second, and a phone can be later still. */
const HIDDEN = 3;

/**
 * Keep sound handed to Web Audio `ahead` seconds early, from now until the function this returns is
 * called. `pump` is told how far to go: a hidden page has to be given more, before it is slowed.
 * `changes` brings news that can make what was handed over wrong.
 */
export function keepAhead(
  pump: (ahead: number) => void,
  ahead: number,
  ms: number,
  changes?: (listener: () => void) => () => void,
): () => void {
  const run = () => pump(document.hidden ? Math.max(ahead, HIDDEN) : ahead);
  run();
  const timer = window.setInterval(run, ms);
  document.addEventListener('visibilitychange', run);
  const unsubscribe = changes?.(run);
  return () => {
    unsubscribe?.();
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', run);
  };
}
