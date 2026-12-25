import { filesOf, soundUrl, type KitChoice } from './kits';

/** Sounds are kept apart from the app shell. Installing the app never waits for them, and a new
 * build of the app does not throw them away. */
const CACHE = 'drumcharter-sounds';

const open = async (): Promise<Cache | undefined> =>
  // Missing outside a secure page, and refused by some private windows.
  typeof caches === 'undefined' ? undefined : caches.open(CACHE).catch(() => undefined);

/** Fetch a sound file, or read the copy saved the first time it was used. */
async function fetchSound(file: string): Promise<Response> {
  const url = soundUrl(file);
  const cache = await open();
  const saved = await cache?.match(url).catch(() => undefined);
  if (saved) return saved;
  const response = await fetch(url);
  // A host's fallback page can answer 200 for a missing file.
  if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/'))
    throw new Error(`Sound ${file} did not load (${response.status})`);
  if (cache) {
    const copy = response.clone();
    void (async () => {
      await cache.put(url, copy);
      // Drop any older version of the same file.
      const path = url.split('?')[0];
      for (const key of await cache.keys(path, { ignoreSearch: true }))
        if (!key.url.endsWith(url)) await cache.delete(key);
    })().catch(() => {});
  }
  return response;
}
export const readSound = async (file: string) => (await fetchSound(file)).arrayBuffer();

/** Which files are saved on this device. */
export async function savedSounds(): Promise<Set<string>> {
  const cache = await open();
  const keys = (await cache?.keys().catch(() => [])) ?? [];
  return new Set(keys.map((key) => new URL(key.url).pathname + new URL(key.url).search));
}
export const isSaved = (choice: KitChoice, saved: ReadonlySet<string>) =>
  filesOf(choice).every((file) => saved.has(soundUrl(file)));

/** Download everything a kit needs, so it works with no signal later. */
export async function saveKit(choice: KitChoice) {
  // A few at a time, and one failure does not stop the rest.
  const files = filesOf(choice);
  const results: PromiseSettledResult<unknown>[] = [];
  for (let i = 0; i < files.length; i += 3)
    results.push(
      ...(await Promise.allSettled(
        files.slice(i, i + 3).map(async (file) => (await fetchSound(file)).arrayBuffer()),
      )),
    );
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
}
