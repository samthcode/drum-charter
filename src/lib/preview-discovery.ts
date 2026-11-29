import { PreviewMatchSchema, type Song } from './model';
import { api } from './music-api';
import type { PreviewCandidate } from './preview-matching';

export function previewParams(
  song: Song,
  title = song.title,
  artist = song.artist,
): Record<string, string> {
  return {
    action: 'preview-search',
    title,
    artist,
    album: song.album,
    version: song.version,
    ...(song.duration !== null ? { duration: String(song.duration) } : {}),
  };
}
export const previewKey = (song: Song) => JSON.stringify(previewParams(song));
export const canFindPreview = (song: Song) =>
  song.provider !== 'demo' && !!song.title.trim() && song.title !== 'Untitled song';
export type PreviewLookup = {
  status: 'idle' | 'loading' | 'ready' | 'error';
  matches: PreviewCandidate[];
  error: string;
};
export const idlePreview: PreviewLookup = { status: 'idle', matches: [], error: '' };
type Entry = {
  snapshot: PreviewLookup;
  controller: AbortController;
  promise: Promise<PreviewCandidate[]>;
};

/** Session-scoped recording metadata. Never requests media or stores temporary audio URLs. */
export function createPreviewDiscovery(request: typeof api = api) {
  const entries = new Map<string, Entry>();
  const listeners = new Set<() => void>();
  const publish = () => listeners.forEach((notify) => notify());
  return {
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    read(song: Song) {
      return entries.get(previewKey(song))?.snapshot ?? idlePreview;
    },
    ensure(song: Song, retry = false): Promise<PreviewCandidate[]> {
      if (!canFindPreview(song) || (song.previewMatch && !retry)) return Promise.resolve([]);
      const key = previewKey(song),
        existing = entries.get(key);
      if (existing && !retry) return existing.promise;
      existing?.controller.abort();
      const controller = new AbortController();
      const entry: Entry = {
        snapshot: { status: 'loading', matches: [], error: '' },
        controller,
        promise: Promise.resolve([]),
      };
      entries.set(key, entry);
      // Bound retained metadata, without evicting a lookup that is still in flight.
      if (entries.size > 64)
        for (const [oldKey, old] of entries) {
          if (oldKey !== key && old.snapshot.status !== 'loading') {
            entries.delete(oldKey);
            break;
          }
        }
      entry.promise = request<unknown>(previewParams(song), controller.signal)
        .then((data) => {
          const matches = (Array.isArray(data) ? data : []).flatMap((candidate) => {
            const parsed = PreviewMatchSchema.safeParse(candidate);
            return parsed.success
              ? [
                  {
                    ...parsed.data,
                    automatic: candidate.automatic !== false,
                    ...(typeof candidate.matchReason === 'string'
                      ? { matchReason: candidate.matchReason }
                      : {}),
                  },
                ]
              : [];
          });
          if (entries.get(key) === entry && !controller.signal.aborted) {
            entry.snapshot = { status: 'ready', matches, error: '' };
            publish();
          }
          return matches;
        })
        .catch((error) => {
          if (entries.get(key) === entry && !controller.signal.aborted) {
            entry.snapshot = {
              status: 'error',
              matches: [],
              error: error instanceof Error ? error.message : 'Previews unavailable.',
            };
            publish();
          }
          return [];
        });
      publish();
      return entry.promise;
    },
    dispose() {
      entries.forEach((entry) => entry.controller.abort());
      entries.clear();
    },
  };
}
