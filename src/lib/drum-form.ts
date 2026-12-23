import type { DrumSheet } from './drums';

/** The bars an ending holds start at `bar` and run up to the next ending, or to the end of the
 * passage. They are played on these passes only, counted from 1. */
export type Ending = { bar: number; passes: number[] };
/** Bars played `plays` times in all. With endings, the bars before the first one are played every
 * time, and each pass then goes on to the ending that lists it. */
export type Passage = { start: number; end: number; plays: number; endings?: Ending[] };

export const JUMPS = ['segno', 'coda', 'to-coda', 'fine', 'da-capo', 'dal-segno'] as const;
/** A sign that sends the player elsewhere. `segno` and `coda` stand at the start of their bar, the
 * others at the end of theirs. A score has one of each at most, and one of the two returns. */
export type Jump = { bar: number } & (
  | { kind: 'segno' | 'coda' | 'to-coda' | 'fine' }
  /** Go back to the start or the segno, then play to the end, to Fine or to the coda. */
  | { kind: 'da-capo' | 'dal-segno'; until?: 'fine' | 'coda' }
);
export type Return = Extract<Jump, { until?: unknown }>;

export const isReturn = (jump: Jump): jump is Return =>
  jump.kind === 'da-capo' || jump.kind === 'dal-segno';

/** The last bar of an ending. */
export const endingEnd = (p: Passage, index: number) =>
  (p.endings?.[index + 1]?.bar ?? p.end + 1) - 1;
/** The ending a bar is in: its place in the list, or -1 in the bars before the endings. */
export const endingAt = (p: Passage, bar: number) =>
  p.endings?.findLastIndex((e) => e.bar <= bar) ?? -1;
/** Whether the music goes back to the start of the passage after this bar, on some pass. */
export function closesRepeat(p: Passage, bar: number) {
  const index = endingAt(p, bar);
  if (index < 0) return bar === p.end;
  return bar === endingEnd(p, index) && p.endings![index].passes.some((n) => n < p.plays);
}

/** Every pass has one ending. The last pass takes the last one, so the music can go on from it. */
export function validEndings({ start, end, plays, endings }: Passage) {
  if (!endings) return true;
  const passes = endings.flatMap((e) => e.passes);
  return (
    endings.length > 1 &&
    endings.every(
      (e, i) =>
        e.bar > (endings[i - 1]?.bar ?? start) &&
        e.bar <= end &&
        e.passes.length > 0 &&
        e.passes.every((n, j) => n > (e.passes[j - 1] ?? 0)),
    ) &&
    passes.length === plays &&
    new Set(passes).size === plays &&
    passes.every((n) => n <= plays) &&
    endings.at(-1)!.passes.includes(plays)
  );
}

/** The passage played this many times. Its last ending keeps the last pass, and passes that are new
 * go to the ending before it, as in `1, 2.` then `3.` */
export function withPlays(p: Passage, plays: number): Passage {
  const { endings, ...plain } = { ...p, plays };
  if (!endings) return plain;
  const rest = endings.slice(0, -1).map((e) => e.passes.filter((n) => n < plays));
  const last = endings.at(-1)!.passes;
  const final = [...last.slice(0, -1).filter((n) => n < plays), plays];
  const kept = new Set([...rest.flat(), ...final]);
  for (let n = 1; n < plays; n++) if (!kept.has(n)) rest.at(-1)!.push(n);
  const next = [...rest, final]
    .map((passes, i) => ({ bar: endings[i].bar, passes: passes.sort((a, b) => a - b) }))
    .filter((e) => e.passes.length);
  return next.length > 1 ? { ...plain, endings: next } : plain;
}
/** One bar for each of two endings at the close of the passage: every pass but the last, then the
 * last. The bars up to `room` are free for the passage to grow into: a repeat of bars 1 to 4 gets
 * its second ending in bar 5. Nothing where there is no room. */
export function withTwoEndings(p: Passage, room: number): Passage | undefined {
  const end = Math.min(Math.max(p.end + 1, p.start + 2), Math.max(room, p.end));
  if (end < p.start + 2) return;
  const early = Array.from({ length: p.plays - 1 }, (_, i) => i + 1);
  return {
    ...p,
    end,
    endings: [
      { bar: end - 1, passes: early },
      { bar: end, passes: [p.plays] },
    ],
  };
}
/** Split the last ending that several passes share, so that its last pass gets a bar of its own. */
export function withOneMoreEnding(p: Passage, room: number): Passage | undefined {
  const endings = p.endings ?? [];
  const at = endings.findLastIndex((e) => e.passes.length > 1);
  if (at < 0) return;
  const { bar, passes } = endings[at];
  const next = [
    ...endings.slice(0, at),
    { bar, passes: passes.slice(0, -1) },
    { bar: bar + 1, passes: passes.slice(-1) },
    ...endings.slice(at + 1).map((e) => ({ ...e, bar: e.bar + 1 })),
  ];
  const end = Math.max(p.end, next.at(-1)!.bar);
  return end > Math.max(room, p.end) ? undefined : { ...p, end, endings: next };
}
/** Give one pass to another ending. The last pass and an ending's only pass stay. */
export function movePass(p: Passage, pass: number, to: number): Passage | undefined {
  const from = p.endings?.findIndex((e) => e.passes.includes(pass)) ?? -1;
  if (from < 0 || from === to || pass === p.plays || p.endings![from].passes.length < 2) return;
  return {
    ...p,
    endings: p.endings!.map((e, i) =>
      i === from
        ? { ...e, passes: e.passes.filter((n) => n !== pass) }
        : i === to
          ? { ...e, passes: [...e.passes, pass].sort((a, b) => a - b) }
          : e,
    ),
  };
}

/** `1.`, `1, 2.` or `1–3.` */
export const passesText = (passes: number[]) =>
  passes
    .reduce<number[][]>((runs, n) => {
      const last = runs.at(-1);
      if (last && last.at(-1) === n - 1) last.push(n);
      else runs.push([n]);
      return runs;
    }, [])
    .flatMap((run) => (run.length > 2 ? `${run[0]}–${run.at(-1)}` : run.map(String)))
    .join(', ') + '.';

/** Whether every sign has what it points to. */
export function validJumps({ jumps = [], bars }: Pick<DrumSheet, 'jumps' | 'bars'>) {
  const bar = (kind: Jump['kind']) => jumps.find((j) => j.kind === kind)?.bar;
  if (
    jumps.some((j) => j.bar >= bars.length) ||
    new Set(jumps.map((j) => j.kind)).size !== jumps.length ||
    jumps.filter(isReturn).length > 1
  )
    return false;
  const back = jumps.find(isReturn);
  if (!back) return true;
  const from = back.kind === 'da-capo' ? 0 : bar('segno');
  if (from === undefined || from > back.bar) return false;
  const [fine, out, coda] = [bar('fine'), bar('to-coda'), bar('coda')];
  if (back.until === 'fine') return fine !== undefined && fine >= from && fine <= back.bar;
  if (back.until === 'coda')
    return (
      out !== undefined && coda !== undefined && out >= from && out <= back.bar && coda > back.bar
    );
  return true;
}
/** Leave out a return whose target has gone. */
export function keptJumps(sheet: Pick<DrumSheet, 'jumps' | 'bars'>) {
  return validJumps(sheet) ? sheet.jumps : sheet.jumps?.filter((j) => !isReturn(j));
}

/** Signs in words, as printed: `D.S. al Coda`. */
export const jumpText = (jump: Jump) =>
  isReturn(jump)
    ? (jump.kind === 'da-capo' ? 'D.C.' : 'D.S.') +
      (jump.until ? (jump.until === 'fine' ? ' al Fine' : ' al Coda') : '')
    : { segno: 'Segno', coda: 'Coda', 'to-coda': 'To Coda', fine: 'Fine' }[jump.kind];

/** One written bar in the order it is played. */
export type PlayedBar = {
  bar: number;
  /** Which time through its passage this is, from 1. */
  pass: number;
  /** After a D.C. or D.S., until the coda. */
  returned: boolean;
};
/** The bars of a score in playing order. Repeats and endings are followed, then any D.C. or D.S.
 * at the end of its last pass. The usual rule holds after a return: nothing repeats again, and
 * each passage goes straight to its last ending. The coda repeats as written. */
export function playOrder(
  sheet: Pick<DrumSheet, 'bars' | 'passages' | 'jumps'>,
  /** Start here, as if every passage before it had been played. */
  from = 0,
): PlayedBar[] {
  const bar = (kind: Jump['kind']) => sheet.jumps?.find((j) => j.kind === kind)?.bar;
  const back = sheet.jumps?.find(isReturn);
  const passageAt = (i: number) => sheet.passages?.find((p) => p.start <= i && i <= p.end);
  const order: PlayedBar[] = [];
  let at = from;
  let returned = false;
  let taken = false;
  const firstPass = (i: number) => {
    const p = passageAt(i);
    if (!p) return 1;
    if (returned) return p.plays;
    return p.endings?.[endingAt(p, i)]?.passes[0] ?? 1;
  };
  let pass = firstPass(at);
  while (at < sheet.bars.length) {
    order.push({ bar: at, pass, returned });
    const p = passageAt(at);
    const last = !p || pass === p.plays;
    if (returned && back?.until === 'fine' && at === bar('fine')) break;
    if (returned && back?.until === 'coda' && at === bar('to-coda')) {
      returned = false;
      at = bar('coda')!;
      pass = firstPass(at);
      continue;
    }
    if (back && at === back.bar && last && !taken) {
      returned = taken = true;
      at = back.kind === 'da-capo' ? 0 : bar('segno')!;
      pass = firstPass(at);
      continue;
    }
    if (p) {
      const ending = endingAt(p, at);
      if (p.endings && at === p.endings[0].bar - 1) {
        at = p.endings.find((e) => e.passes.includes(pass))!.bar;
        continue;
      }
      if (at === (ending < 0 ? p.end : endingEnd(p, ending))) {
        if (last) {
          at = p.end + 1;
          pass = firstPass(at);
        } else {
          at = p.start;
          pass++;
        }
        continue;
      }
      at++;
      continue;
    }
    at++;
    pass = firstPass(at);
  }
  return order;
}
