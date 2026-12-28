/**
 * Run `save` as the app goes to the background or its page goes away. A phone may close a
 * hidden tab without another word, so nothing that waits on a timer can be left waiting.
 * `first` is for page-level changes that feed the library, so its own save includes them.
 * It can run more than once for one departure (hidden, then gone): save only what is pending.
 * Once `gone`, only work that finishes before returning is certain to be done.
 */
const firstCallbacks = new Set<(gone: boolean) => void>();
const laterCallbacks = new Set<(gone: boolean) => void>();
let listening = false;

function runAll(gone: boolean) {
  for (const cb of [...firstCallbacks, ...laterCallbacks]) {
    try {
      cb(gone);
    } catch (error) {
      queueMicrotask(() => {
        throw error;
      });
    }
  }
}

function ensureListening() {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') runAll(false);
  });
  window.addEventListener('pagehide', () => runAll(true));
}

export function onPageLeave(
  save: (gone: boolean) => void,
  { first = false }: { first?: boolean } = {},
) {
  ensureListening();
  const bucket = first ? firstCallbacks : laterCallbacks;
  bucket.add(save);
  return () => {
    bucket.delete(save);
  };
}
