/**
 * Run `save` as the app goes to the background or its page goes away. A phone may close a
 * hidden tab without another word, so nothing that waits on a timer can be left waiting.
 * `first` is for page-level changes that feed the library, so its own save includes them.
 * It can run more than once for one departure (hidden, then gone): save only what is pending.
 */
export function onPageLeave(save: () => void, { first = false }: { first?: boolean } = {}) {
  const onHide = () => {
    if (document.visibilityState === 'hidden') save();
  };
  const options = { capture: first };
  // Both reach the window, where capturing listeners run before the others.
  window.addEventListener('visibilitychange', onHide, options);
  window.addEventListener('pagehide', save, options);
  return () => {
    window.removeEventListener('visibilitychange', onHide, options);
    window.removeEventListener('pagehide', save, options);
  };
}
