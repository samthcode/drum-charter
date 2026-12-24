/** Time signatures a score can use, simple metres first. */
export const METRES = [
  '2/4',
  '3/4',
  '4/4',
  '5/4',
  '6/4',
  '7/4',
  '8/4',
  '3/8',
  '5/8',
  '6/8',
  '7/8',
  '8/8',
  '9/8',
  '10/8',
  '11/8',
  '12/8',
  '15/8',
] as const;
export type Signature = (typeof METRES)[number];
/** A signature, and how its beats are grouped where that is not the usual way: `7/8` counts
 * 2+2+3, and `7/8 3+2+2` starts with the long beat. Two metres are the same only when both parts
 * are. Show one to people with `meterText`. */
export type DrumMeter = Signature | `${Signature} ${string}`;

/** Every way to fill `total` with twos and threes. */
function orders(total: number): string[] {
  if (total === 2 || total === 3) return [String(total)];
  return [3, 2].flatMap((n) =>
    total - n < 2 ? [] : orders(total - n).map((rest) => `${n}+${rest}`),
  );
}
const EIGHTHS: Partial<Record<Signature, string>> = {
  '5/8': '2+3',
  '7/8': '2+2+3',
  '8/8': '3+3+2',
  '9/8': '3+3+3',
  '10/8': '3+3+2+2',
  '11/8': '3+3+3+2',
  '12/8': '3+3+3+3',
};
/** Signatures in quarters keep their beats whatever the grouping. It says where the click leans
 * and which silent beats may share a rest. */
const QUARTERS: Partial<Record<Signature, string[]>> = {
  '5/4': ['3+2', '2+3'],
  '7/4': ['4+3', '3+4', '2+2+3', '2+3+2', '3+2+2'],
};
/** The groupings a signature offers, the usual one first. Signatures in quarters start with an
 * empty one, for beats that lean no particular way. */
export function groupings(signature: Signature): string[] {
  const usual = EIGHTHS[signature];
  if (!usual) return QUARTERS[signature] ? ['', ...QUARTERS[signature]] : [];
  return [usual, ...orders(parseInt(signature)).filter((g) => g !== usual)];
}

/** The time signature alone. */
export const signatureOf = (meter: DrumMeter) => meter.split(' ')[0] as Signature;
/** The grouping, even when it is the usual one. */
export const groupingOf = (meter: DrumMeter) =>
  meter.split(' ')[1] ?? groupings(signatureOf(meter))[0] ?? '';
export const isMeter = (value: unknown): value is DrumMeter => {
  if (typeof value !== 'string') return false;
  const [signature, grouping, ...rest] = value.split(' ');
  return (
    METRES.includes(signature as Signature) &&
    !rest.length &&
    (grouping === undefined ||
      groupings(signature as Signature)
        .slice(1)
        .includes(grouping))
  );
};
/** A metre with this grouping. The usual one is left out, so equal metres are equal strings. */
export const grouped = (signature: Signature, grouping: string): DrumMeter =>
  groupings(signature).indexOf(grouping) > 0 ? `${signature} ${grouping}` : signature;
/** `7/8`, or `7/8 (3+2+2)` when the grouping is not the usual one. */
export const meterText = (meter: DrumMeter) => meter.replace(/ (.+)/, ' ($1)');
export const supportedMeter = (meter: string) => METRES.find((m) => m === meter);

// Beat-local offsets in ticks. 48 per quarter represents all our grids exactly.
export function beatLengths(meter: DrumMeter): number[] {
  const signature = signatureOf(meter);
  const n = parseInt(signature);
  if (signature.endsWith('/4')) return Array(n).fill(48);
  const grouping = groupingOf(meter);
  return grouping ? grouping.split('+').map((g) => +g * 24) : Array(n / 3).fill(72);
}
/** How many beats each group of a bar holds. The first beat of a group is stressed. */
export function beatGroups(meter: DrumMeter): number[] {
  const beats = beatLengths(meter).length;
  if (!signatureOf(meter).endsWith('/4')) return Array(beats).fill(1);
  return groupingOf(meter) ? groupingOf(meter).split('+').map(Number) : [beats];
}
