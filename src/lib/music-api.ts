export const SEARCH_DEBOUNCE_MS = 250;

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

async function request(params: Params, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(`/api/music?${new URLSearchParams(params)}`, {
    signal,
    cache: 'no-store',
  });
  const body = await response.json();
  if (!response.ok)
    throw new Error(
      `${body.error || 'The music provider is unavailable.'}${response.status === 429 && response.headers.get('Retry-After') ? ` Retry after ${response.headers.get('Retry-After')} seconds.` : ''}`,
    );
  return body.data;
}

/** One delay for lyric, catalog and preview searches. Each caller cancels its obsolete query. */
export function createMusicApi(delay = SEARCH_DEBOUNCE_MS) {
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
      entry.timer = setTimeout(() => {
        void request(params, entry.controller.signal).then(
          (value) => settle(value, false),
          (reason) => settle(reason, true),
        );
      }, delay);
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
