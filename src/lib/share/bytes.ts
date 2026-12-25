/** Text to and from the compact, URL-safe characters after a share link's `#`. */

/** Far past any link the app makes, and far short of what would hold up the page. */
const MAX_PACKED_CHARACTERS = 16_000;
/** A small link can unpack to gigabytes. Real ones come to a few tens of kilobytes. */
const MAX_UNPACKED_BYTES = 512 * 1024;

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  if (!/^[\w-]*$/.test(text)) throw new Error('Not base64url.');
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function through(
  bytes: Uint8Array<ArrayBuffer>,
  transform: CompressionStream | DecompressionStream,
  limit = Infinity,
): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([bytes]).stream().pipeThrough(transform).getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > limit) {
      await reader.cancel().catch(() => undefined);
      throw new Error('Unpacks to too much.');
    }
    chunks.push(value);
  }
  const all = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  return all;
}

export async function packText(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  return toBase64Url(await through(bytes, new CompressionStream('deflate-raw')));
}

/** Rejects anything cut short, altered or unreasonably large. */
export async function unpackText(packed: string): Promise<string> {
  if (packed.length > MAX_PACKED_CHARACTERS) throw new Error('Too long for a share link.');
  const bytes = await through(
    fromBase64Url(packed),
    new DecompressionStream('deflate-raw'),
    MAX_UNPACKED_BYTES,
  );
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
