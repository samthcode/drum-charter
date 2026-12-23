import { useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import {
  DYNAMICS,
  KIT,
  barMeter,
  barsKey,
  beatLengths,
  canLink,
  comparePoint,
  conflicts,
  gridTicks,
  isCymbal,
  joinedBars,
  nextCymbal,
  passageAt,
  signAt,
  writeOut,
  signSize,
  type DrumSheet,
  type Expression,
  type Point,
  type BarSign,
} from '@/lib/drums';
import { PillSheet, type PillSheetHandle } from './ui';
import styles from './drum-editor.module.css';

type Change = (fn: (sheet: DrumSheet) => void) => void;

export function RepeatTools({
  sheet,
  bar,
  change,
  close,
}: {
  sheet: DrumSheet;
  bar: number;
  change: Change;
  close: () => void;
}) {
  const modal = useRef<PillSheetHandle>(null);
  const sign = signAt(sheet, bar);
  const linked = sign && sign.kind !== 'written';
  const passage = passageAt(sheet, bar);
  const [range, setRange] = useState(passage ?? { start: bar, end: bar, plays: 2 });
  const [replace, setReplace] = useState<BarSign>();
  const overlap = sheet.passages?.some(
    (p) => p !== passage && p.start <= range.end && p.end >= range.start,
  );
  // Playing a passage again would start or end in the middle of a polyrhythm that crosses it.
  const whole = joinedBars(sheet, range.start, range.end);
  const cuts = whole[0] < range.start || whole[1] > range.end;
  function save(fn: (draft: DrumSheet) => void) {
    change(fn);
    modal.current?.close();
  }
  function setSign(next?: BarSign) {
    save((draft) => {
      draft.signs = (sheet.signs ?? []).filter(
        (s) => s !== sign && (!next || s.bar >= bar + signSize(next) || s.bar < bar),
      );
      if (next) draft.signs.push(next);
    });
  }
  function link(s: BarSign) {
    const n = signSize(s);
    const existing = barsKey(sheet, bar, n);
    if (existing !== barsKey(sheet, bar - n, n) && /"drum"/.test(existing)) setReplace(s);
    else setSign(s);
  }
  function saveRange(remove = false) {
    save((draft) => {
      draft.passages = (sheet.passages ?? []).filter((p) => p !== passage);
      if (!remove) draft.passages.push(range);
    });
  }
  const options = sheet.bars.map((_, i) => (
    <option key={i} value={i}>
      {i + 1}
    </option>
  ));
  return (
    <PillSheet
      title="Repeats"
      subtitle={`Bar ${bar + 1} of ${sheet.bars.length}`}
      sheetRef={modal}
      closeLabel="Close repeats"
      onClose={close}
    >
      <div className={styles.directions}>
        {replace ? (
          <>
            <p>
              Replace {signSize(replace) === 2 ? 'both bars' : 'this bar'} with the preceding music?
              Future edits to the source will follow through.
            </p>
            <button type="button" onClick={() => setReplace(undefined)}>
              Cancel
            </button>
            <button type="button" className={styles.apply} onClick={() => setSign(replace)}>
              Replace and link
            </button>
          </>
        ) : (
          <>
            {linked ? (
              <>
                <p>
                  Following{' '}
                  {sign.kind === 'two' ? `bars ${sign.bar - 1}–${sign.bar}` : `bar ${sign.bar}`}.
                  Write out to edit independently.
                </p>
                <button type="button" onClick={() => save((draft) => writeOut(draft, sign))}>
                  Write out
                </button>
              </>
            ) : (
              <>
                {(['one', 'two'] as const).map((kind, i) => {
                  const disabled =
                    !canLink(sheet, bar, i + 1) ||
                    (i === 1 && signAt(sheet, bar + 1)?.kind === 'two');
                  return (
                    <button
                      key={kind}
                      type="button"
                      disabled={disabled}
                      onClick={() => link({ bar, kind })}
                    >
                      Repeat previous {i ? 'two bars' : 'bar'}
                    </button>
                  );
                })}
                <small>
                  Link adjacent music in the same metre and passage. Bars with volume marks,
                  hairpins or swells stay written out.
                </small>
                <button
                  type="button"
                  aria-pressed={sign?.kind === 'written'}
                  onClick={() => setSign(sign ? undefined : { bar, kind: 'written' })}
                >
                  Keep written in print
                </button>
              </>
            )}
            <h3>Repeat passage</h3>
            <div>
              <label>
                From bar
                <select
                  value={range.start}
                  onChange={(e) =>
                    setRange({
                      ...range,
                      start: +e.target.value,
                      end: Math.max(range.end, +e.target.value),
                    })
                  }
                >
                  {options}
                </select>
              </label>
              <label>
                To bar
                <select
                  value={range.end}
                  onChange={(e) =>
                    setRange({
                      ...range,
                      end: +e.target.value,
                      start: Math.min(range.start, +e.target.value),
                    })
                  }
                >
                  {options}
                </select>
              </label>
            </div>
            <div>
              <span>Total plays</span>
              <button
                type="button"
                aria-label="One fewer play"
                disabled={range.plays <= 2}
                onClick={() => setRange({ ...range, plays: range.plays - 1 })}
              >
                <Minus size={16} />
              </button>
              <input
                type="number"
                min={2}
                max={999}
                aria-label="Total plays"
                value={range.plays || ''}
                onChange={(e) => setRange({ ...range, plays: +e.target.value })}
              />
              <button
                type="button"
                aria-label="One more play"
                disabled={range.plays >= 999}
                onClick={() => setRange({ ...range, plays: range.plays + 1 })}
              >
                <Plus size={16} />
              </button>
            </div>
            {overlap && <small role="alert">Choose bars outside the other repeat passage.</small>}
            {!overlap && cuts && (
              <small role="alert">
                A rhythm joins bars {whole[0] + 1}–{whole[1] + 1}. Repeat them together.
              </small>
            )}
            {passage && (
              <button type="button" onClick={() => saveRange(true)}>
                Remove passage repeat
              </button>
            )}
            <button
              type="button"
              disabled={
                overlap ||
                cuts ||
                !Number.isInteger(range.plays) ||
                range.plays < 2 ||
                range.plays > 999
              }
              className={styles.apply}
              onClick={() => saveRange()}
            >
              {passage ? 'Update passage' : 'Repeat passage'}
            </button>
          </>
        )}
      </div>
    </PillSheet>
  );
}

export function PhraseTools({
  sheet,
  at,
  change,
  close,
}: {
  sheet: DrumSheet;
  at: Point;
  change: Change;
  close: () => void;
}) {
  const modal = useRef<PillSheetHandle>(null);
  const here = (sheet.expressions ?? []).filter((e) => !comparePoint(e.at, at));
  const hairpin = here.find((e) => e.kind === 'crescendo' || e.kind === 'diminuendo');
  const ticks = (bar: number, beat: number) =>
    gridTicks(sheet.bars[bar][beat], beatLengths(barMeter(sheet, bar))[beat]);
  const current = ticks(at.bar, at.beat);
  const nextTick = current.find((t) => t > at.tick);
  const firstEnd =
    nextTick !== undefined
      ? { ...at, tick: nextTick }
      : at.beat + 1 < sheet.bars[at.bar].length
        ? { ...at, beat: at.beat + 1, tick: 0 }
        : at.bar + 1 < sheet.bars.length
          ? { bar: at.bar + 1, beat: 0, tick: 0 }
          : at;
  const [end, setEnd] = useState(hairpin && hairpin.kind !== 'dynamic' ? hairpin.end : firstEnd);
  const [notice, setNotice] = useState('');
  function apply(next: Expression, remove?: Expression) {
    if (
      !remove &&
      sheet.expressions?.some(
        (e) => e !== hairpin && conflicts(next, e) && comparePoint(e.at, at) !== 0,
      )
    ) {
      setNotice('Choose an end before the next hairpin.');
      return;
    }
    change((draft) => {
      draft.expressions = (sheet.expressions ?? []).filter(
        (e) => e !== remove && !(!remove && conflicts(e, next)),
      );
      if (!remove) draft.expressions.push(next);
    });
    modal.current?.close();
  }
  const cymbals = sheet.bars[at.bar][at.beat].hits.filter(
    (h) => h.tick === at.tick && isCymbal(h.drum) && h.technique !== 'choke',
  );
  const options = (n: number) =>
    Array.from({ length: n }, (_, i) => (
      <option key={i} value={i}>
        {i + 1}
      </option>
    ));
  return (
    <PillSheet
      title="Phrase"
      subtitle={`Bar ${at.bar + 1} · Beat ${at.beat + 1} · Step ${current.indexOf(at.tick) + 1}`}
      sheetRef={modal}
      closeLabel="Close phrase"
      onClose={close}
    >
      <div className={styles.directions}>
        <h3>Volume</h3>
        <div>
          {DYNAMICS.map((value) => {
            const active = here.find((e) => e.kind === 'dynamic' && e.value === value);
            return (
              <button
                key={value}
                type="button"
                aria-pressed={!!active}
                onClick={() => apply({ kind: 'dynamic', value, at }, active)}
              >
                <i>{value}</i>
              </button>
            );
          })}
        </div>
        <h3>Hairpin ends at</h3>
        <div>
          <label>
            Bar
            <select
              value={end.bar}
              onChange={(e) => setEnd({ bar: +e.target.value, beat: 0, tick: 0 })}
            >
              {options(sheet.bars.length)}
            </select>
          </label>
          <label>
            Beat
            <select
              value={end.beat}
              onChange={(e) => setEnd({ ...end, beat: +e.target.value, tick: 0 })}
            >
              {options(sheet.bars[end.bar].length)}
            </select>
          </label>
          <label>
            Step
            <select value={end.tick} onChange={(e) => setEnd({ ...end, tick: +e.target.value })}>
              {ticks(end.bar, end.beat).map((t, i) => (
                <option key={t} value={t}>
                  {i + 1}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div>
          {(['crescendo', 'diminuendo'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              aria-pressed={hairpin?.kind === kind}
              disabled={comparePoint(at, end) >= 0}
              onClick={() => apply({ kind, at, end })}
            >
              {kind === 'crescendo' ? 'Crescendo' : 'Diminuendo'}
            </button>
          ))}
        </div>
        {hairpin && (
          <button type="button" onClick={() => apply(hairpin, hairpin)}>
            Remove hairpin
          </button>
        )}
        {comparePoint(at, end) >= 0 && <small>Choose a later step.</small>}
        <h3>Cymbal swell</h3>
        {cymbals.map(({ drum }) => {
          const to = nextCymbal(sheet, at, drum);
          const active = here.find((e) => e.kind === 'swell' && e.drum === drum);
          return (
            <button
              type="button"
              key={drum}
              disabled={!to}
              aria-pressed={!!active}
              onClick={() => to && apply({ kind: 'swell', drum, at, end: to }, active)}
            >
              {active ? 'Remove tie from' : 'Tie to next'} {KIT[drum].name}
            </button>
          );
        })}
        <small>Enter two hits on the same cymbal, then tie from the first hit.</small>
        {notice && <small role="alert">{notice}</small>}
      </div>
    </PillSheet>
  );
}
