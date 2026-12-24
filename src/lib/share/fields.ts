/*
 * Records as small as JSON allows, for share links: short keys, and nothing at all for a property
 * at its usual value. Each kind of record names every one of its properties, so a property added
 * to the model does not compile until somebody decides whether links carry it.
 */

export type Field<V> = {
  /** The property's name in a link. Never reuse or change one: people keep links. */
  key: string;
  /** The value that is left out. */
  usual: V;
  write: (value: V) => unknown;
  /** Undefined for nonsense, which the schemas then refuse where the property is needed. */
  read: (sent: unknown) => V | undefined;
};
/** A property that never travels, with what the other end puts there. */
export type Unsent<V> = { unsent: () => V };
export type Fields<T> = { [K in keyof Required<T>]: Field<T[K]> | Unsent<T[K]> };

export type Sent = Record<string, unknown>;

const isRecord = (value: unknown): value is Sent =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function write<T extends object>(fields: Fields<T>, value: T): Sent {
  const sent: Sent = {};
  for (const name of Object.keys(fields) as (keyof T)[]) {
    const field = fields[name];
    if ('unsent' in field || same(value[name], field.usual)) continue;
    sent[field.key] = field.write(value[name]);
  }
  return sent;
}

export function read<T extends object>(fields: Fields<T>, sent: unknown): T {
  if (!isRecord(sent)) throw new Error('Damaged share link.');
  const value: Partial<T> = {};
  for (const name of Object.keys(fields) as (keyof T)[]) {
    const field = fields[name];
    const next =
      'unsent' in field
        ? field.unsent()
        : Object.hasOwn(sent, field.key)
          ? field.read(sent[field.key])
          : structuredClone(field.usual);
    if (next !== undefined) value[name] = next as T[keyof T];
  }
  return value as T;
}

export const unsent = <V>(make: () => V): Unsent<V> => ({ unsent: make });

/** Sent as it is. The schemas check it at the other end. */
export const plain = <V>(key: string, usual: NoInfer<V>): Field<V> => ({
  key,
  usual,
  write: (value) => value,
  read: (sent) => sent as V,
});

export const flag = <V extends boolean | undefined>(key: string, usual: NoInfer<V>): Field<V> => ({
  key,
  usual,
  write: (value) => (value ? 1 : 0),
  read: (sent) => (sent === 1 ? true : sent === 0 ? false : undefined) as V | undefined,
});

/** One of a few words, as the code given for it. The codes are part of every link: only add. */
export const oneOf = <V extends string | undefined>(
  key: string,
  usual: NoInfer<V>,
  codes: Record<Exclude<NoInfer<V>, undefined>, string>,
): Field<V> => ({
  key,
  usual,
  write: (value) => codes[value as Exclude<V, undefined>],
  read: (sent) =>
    (Object.keys(codes) as Exclude<V, undefined>[]).find((value) => codes[value] === sent),
});

export const list = <T extends object, V extends T[] | undefined>(
  key: string,
  usual: NoInfer<V>,
  fields: () => Fields<T>,
  max: number,
): Field<V> => ({
  key,
  usual,
  write: (value) => value!.map((item) => write(fields(), item)),
  read: (sent) => readList(sent, (item) => read(fields(), item), max) as V,
});

export function readList<T>(
  sent: unknown,
  item: (value: unknown, index: number) => T,
  max: number,
): T[] {
  if (!Array.isArray(sent) || sent.length > max) throw new Error('Damaged share link.');
  return sent.map(item);
}
