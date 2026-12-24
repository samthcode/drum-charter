import { Minus, Plus } from 'lucide-react';
import {
  endingEnd,
  isReturn,
  joinedBars,
  jumpText,
  jumpedInto,
  keptJumps,
  movePass,
  passesText,
  playOrder,
  signSize,
  validJumps,
  withOneMoreEnding,
  withPlays,
  withTwoEndings,
  type DrumSheet,
  type Jump,
  type Passage,
} from '@/lib/drums';
import { symbols } from './music-symbols';
import { Switch } from './ui';
import styles from './drum-marks.module.css';

/** More passes than this would not fit as buttons. */
const PASSES_MAX = 8;
const bars = (from: number, to: number) => (from === to ? `${from + 1}` : `${from + 1}–${to + 1}`);

/** The bars heard on each time through, such as `1–4, then 1–3, 5`. */
function heard(sheet: DrumSheet, passage: Passage) {
  const passes: [number, number][][] = [];
  for (const { bar, pass } of playOrder(
    { bars: sheet.bars.slice(0, passage.end + 1), passages: [passage] },
    passage.start,
  )) {
    const runs = (passes[pass - 1] ??= []);
    const run = runs.at(-1);
    if (run && run[1] === bar - 1) run[1] = bar;
    else runs.push([bar, bar]);
  }
  return passes.map((runs) => runs.map(([a, b]) => bars(a, b)).join(', ')).join(', then ');
}

/** The bars a rhythm joins across the start of an ending, which would cut it. */
export function cutByEnding(sheet: DrumSheet, passage: Passage): [number, number] | undefined {
  for (const { bar } of passage.endings ?? []) {
    const joined = joinedBars(sheet, bar, bar);
    if (joined[0] < bar) return joined;
  }
}

/** First, second and later endings for the passage being written. */
export function EndingTools({
  sheet,
  range,
  room,
  onChange,
}: {
  sheet: DrumSheet;
  range: Passage;
  /** The last bar the passage may reach. */
  room: number;
  onChange: (next: Passage) => void;
}) {
  const { endings } = range;
  const start = withTwoEndings(range, room);
  const more = withOneMoreEnding(range, room);
  return (
    <>
      <div className={styles.toggle}>
        <span id="passage-endings">Different endings</span>
        <Switch
          aria-labelledby="passage-endings"
          checked={!!endings}
          disabled={!endings && !start}
          onChange={(on) => onChange(on ? start! : { ...range, endings: undefined })}
        />
      </div>
      {!endings && !start && (
        <small>Endings need three bars: one to repeat, and one for each ending.</small>
      )}
      {endings?.map((ending, i) => (
        <div key={i} className={styles.ending} role="group" aria-label={`Ending ${i + 1}`}>
          <strong>{passesText(ending.passes)}</strong>
          <label>
            <span className="sr-only">Ending {i + 1} starts at bar</span>
            <select
              value={ending.bar}
              onChange={(e) =>
                onChange({
                  ...range,
                  endings: endings.map((x) => (x === ending ? { ...x, bar: +e.target.value } : x)),
                })
              }
            >
              {sheet.bars.map((_, bar) =>
                bar > (endings[i - 1]?.bar ?? range.start) &&
                bar < (endings[i + 1]?.bar ?? range.end + 1) ? (
                  <option key={bar} value={bar}>
                    {bar < endingEnd(range, i) ? 'Bars' : 'Bar'} {bars(bar, endingEnd(range, i))}
                  </option>
                ) : null,
              )}
            </select>
          </label>
          {range.plays > endings.length && range.plays <= PASSES_MAX && (
            <span className={styles.passes} role="group" aria-label="Played on">
              {Array.from({ length: range.plays }, (_, n) => {
                const pass = n + 1;
                const own = ending.passes.includes(pass);
                const moved = movePass(range, pass, i);
                return (
                  <button
                    key={pass}
                    type="button"
                    aria-label={`Time ${pass}`}
                    aria-pressed={own}
                    disabled={!own && !moved}
                    onClick={() => moved && onChange(moved)}
                  >
                    {pass}
                  </button>
                );
              })}
            </span>
          )}
        </div>
      ))}
      {endings && (
        <>
          {(range.plays > endings.length || endings.length > 2) && (
            <div className={styles.pairs}>
              <button type="button" disabled={!more} onClick={() => more && onChange(more)}>
                <Plus size={15} /> Ending
              </button>
              <button
                type="button"
                disabled={endings.length < 3}
                onClick={() =>
                  onChange({
                    ...range,
                    endings: [
                      ...endings.slice(0, -2),
                      {
                        bar: endings.at(-2)!.bar,
                        passes: [...endings.at(-2)!.passes, ...endings.at(-1)!.passes].sort(
                          (a, b) => a - b,
                        ),
                      },
                    ],
                  })
                }
              >
                <Minus size={15} /> Ending
              </button>
            </div>
          )}
          {range.plays <= PASSES_MAX && <small>Plays bars {heard(sheet, range)}.</small>}
        </>
      )}
    </>
  );
}

/** A passage with new bars or plays. Its endings stay where they fit, or are laid out again. */
export function resized(range: Passage, next: Partial<Passage>, room: number): Passage {
  const { endings } = range;
  const plain: Passage = { ...range, ...next };
  if (!endings) return plain;
  if (next.plays !== undefined)
    return Number.isInteger(next.plays) && next.plays > 1 && next.plays <= 999
      ? withPlays(plain, next.plays)
      : plain;
  if (endings[0].bar > plain.start && endings.at(-1)!.bar <= plain.end) return plain;
  const bare = { ...plain, endings: undefined };
  return withTwoEndings({ ...bare, end: Math.max(plain.start, plain.end - 1) }, room) ?? bare;
}

const SIGNS = ['segno', 'coda', 'to-coda', 'fine'] as const;
const RETURNS = (['da-capo', 'dal-segno'] as const).flatMap((kind) =>
  ([undefined, 'fine', 'coda'] as const).map((until) => ({ kind, until })),
);

/** The signs that send the player back, on and out. A score has one of each. */
export function JumpTools({
  sheet,
  bar,
  change,
}: {
  sheet: DrumSheet;
  bar: number;
  change: (fn: (draft: DrumSheet) => void) => void;
}) {
  const jumps = sheet.jumps ?? [];
  const back = jumps.find(isReturn);
  const others = (jump: Jump) =>
    jumps.filter((j) => (isReturn(jump) ? !isReturn(j) : j.kind !== jump.kind));
  const same = (jump: Jump) => jumps.some((j) => j.bar === bar && jumpText(j) === jumpText(jump));
  const after = (jump: Jump) => (same(jump) ? others(jump) : [...others(jump), jump]);
  const apply = (jump: Jump) =>
    change((draft) => {
      draft.jumps = keptJumps({ ...sheet, jumps: after(jump) });
    });
  const signs = SIGNS.map((kind): Jump => ({ kind, bar }));
  const losing = signs.filter(
    (jump) => back && !validJumps({ ...sheet, jumps: after(jump) }) && validJumps(sheet),
  );
  // A repeat sign cannot stand where a player jumps in, as they have not just played its music.
  const writesOut = sheet.signs?.some(
    (s) =>
      !jumpedInto(sheet, s.bar, signSize(s)) &&
      signs.some((jump) => jumpedInto({ jumps: after(jump) }, s.bar, signSize(s))),
  );
  const returns = RETURNS.map(({ kind, until }): Jump => ({
    kind,
    bar,
    ...(until ? { until } : {}),
  }));
  const fits = (jump: Jump) => same(jump) || validJumps({ ...sheet, jumps: after(jump) });
  return (
    <>
      <h3>Signs in bar {bar + 1}</h3>
      <div className={styles.pairs}>
        {signs.map((jump) => {
          const elsewhere = jumps.find((j) => j.kind === jump.kind && j.bar !== bar);
          return (
            <button
              key={jump.kind}
              type="button"
              aria-pressed={same(jump)}
              onClick={() => apply(jump)}
            >
              {(jump.kind === 'segno' || jump.kind === 'coda') && (
                <svg
                  width="18"
                  height="22"
                  viewBox="-16 -36 32 42"
                  fill="currentColor"
                  aria-hidden="true"
                  className={styles.sign}
                >
                  <path d={symbols[jump.kind]} />
                </svg>
              )}
              {jumpText(jump)}
              {elsewhere && <small>in bar {elsewhere.bar + 1}</small>}
            </button>
          );
        })}
      </div>
      <small>
        Segno and Coda stand at the start of the bar, To Coda and Fine at its end.
        {back && losing.length > 0
          ? ` Changing ${losing.map(jumpText).join(' or ')} here removes ${jumpText(back)} from bar ${back.bar + 1}.`
          : ''}
        {writesOut ? ' A Segno or Coda here writes out the repeat sign.' : ''}
      </small>
      <h3>After bar {bar + 1}, go back</h3>
      <div className={styles.returns}>
        {returns.map((jump) => (
          <button
            key={jumpText(jump)}
            type="button"
            aria-pressed={same(jump)}
            disabled={!fits(jump)}
            onClick={() => apply(jump)}
          >
            {jumpText(jump)}
          </button>
        ))}
      </div>
      {back && back.bar !== bar && (
        <small>
          {jumpText(back)} stands in bar {back.bar + 1}. A score goes back once, so a new one takes
          its place.
        </small>
      )}
      {returns.some((jump) => !fits(jump)) && (
        <small>
          D.S. needs a Segno by this bar, and al Fine a Fine. For al Coda, write To Coda by this bar
          and Coda after it.
        </small>
      )}
    </>
  );
}
