export const SEARCH_DEBOUNCE_MS = 250;
export const CATALOG_SEARCH_DEBOUNCE_MS = 450;

type Params = Record<string, string>;
type Subscriber = {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  cleanup: () => void;
};
type PendingSearch = {
  controller: AbortController;
  timer?: ReturnType<typeof setTimeout>;
  subscribers: Set<Subscriber>;
};

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    if (signal?.aborted) cancel();
    else signal?.addEventListener('abort', cancel, { once: true });
  });
}

async function request(params: Params, signal?: AbortSignal): Promise<unknown> {
  const started = Date.now();
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(`/api/music?${new URLSearchParams(params)}`, {
      signal,
      cache: 'no-store',
    }).catch((reason) => {
      if (signal?.aborted) throw reason;
      throw new Error(
        navigator.onLine === false
          ? 'You’re offline. Your own songs and setlists still work.'
          : 'Couldn’t reach the music service. Check your connection and try again.',
      );
    });
    const body = await response.json().catch(() => ({}));
    if (response.ok) return body.data;
    const retry = response.headers.get('Retry-After');
    const seconds = retry === null ? NaN : Number(retry);
    const requested = Number.isFinite(seconds)
      ? Math.max(0, seconds * 1000)
      : retry
        ? Math.max(0, Date.parse(retry) - Date.now())
        : NaN;
    const delay = Number.isFinite(requested) ? requested : 750 * 2 ** attempt;
    if (
      [429, 502, 503, 504].includes(response.status) &&
      attempt < 2 &&
      Date.now() - started + delay <= 30_000
    ) {
      await pause(delay, signal);
      continue;
    }
    throw new Error(
      `${body.error || 'The music provider is unavailable.'}${response.status === 429 && retry ? ` Retry after ${retry}${Number.isFinite(seconds) ? ' seconds' : ''}.` : ''}`,
    );
  }
}

/** Share debounced searches; catalog typing gets extra time between words. */
export function createMusicApi(delay?: number) {
  const pending = new Map<string, PendingSearch>();
  return function api<T>(params: Params, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (!['lyrics', 'search', 'preview-search'].includes(params.action))
      return request(params, signal) as Promise<T>;
    const key = new URLSearchParams(Object.entries(params).sort()).toString();
    let work = pending.get(key);
    if (!work) {
      const entry: PendingSearch = { controller: new AbortController(), subscribers: new Set() };
      pending.set(key, entry);
      work = entry;
      const settle = (value: unknown, failed: boolean) => {
        if (pending.get(key) === entry) pending.delete(key);
        for (const subscriber of entry.subscribers) {
          subscriber.cleanup();
          if (failed) subscriber.reject(value);
          else subscriber.resolve(structuredClone(value));
        }
        entry.subscribers.clear();
      };
      entry.timer = setTimeout(
        () => {
          void request(params, entry.controller.signal).then(
            (value) => settle(value, false),
            (reason) => settle(reason, true),
          );
        },
        delay ?? (params.action === 'search' ? CATALOG_SEARCH_DEBOUNCE_MS : SEARCH_DEBOUNCE_MS),
      );
    }
    const entry = work;
    return new Promise<T>((resolve, reject) => {
      const abort = () => {
        subscriber.cleanup();
        entry.subscribers.delete(subscriber);
        reject(signal?.reason);
        if (!entry.subscribers.size) {
          clearTimeout(entry.timer);
          entry.controller.abort();
          if (pending.get(key) === entry) pending.delete(key);
        }
      };
      const subscriber: Subscriber = {
        resolve: (value) => resolve(value as T),
        reject,
        cleanup: () => signal?.removeEventListener('abort', abort),
      };
      entry.subscribers.add(subscriber);
      signal?.addEventListener('abort', abort, { once: true });
    });
  };
}

export const api = createMusicApi();
