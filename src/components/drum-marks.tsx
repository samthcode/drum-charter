import { useState } from 'react';
import { ArrowDown, ArrowUp, Minus, Plus, X } from 'lucide-react';
import {
  FEELS,
  TEMPO_RANGE,
  TEMPO_UNITS,
  TEXT_MAX,
  TEXT_PATTERN,
  barMeter,
  beatLengths,
  capitalise,
  comparePoint,
  conflicts,
  expressionText,
  feelAt,
  gridTicks,
  isPhrase,
  isSpan,
  signatureOf,
  type DrumSheet,
  type Expression,
  type Feel,
  type Point,
  type TempoUnit,
} from '@/lib/drums';
import { symbols } from './music-symbols';
import styles from './drum-marks.module.css';

/** The marks written at one step, sorted by the page of the Phrase sheet that edits them. */
export type MarkPage = 'volume' | 'time' | 'text';
export const pageOf = (e: Expression): MarkPage =>
  isPhrase(e) ? 'volume' : e.kind === 'text' ? 'text' : 'time';

/** What the pages of the Phrase sheet share: where a mark goes, and how to write or remove one. */
export type MarkProps = {
  sheet: DrumSheet;
  at: Point;
  /** Writes a mark over any that it replaces at the same step, and over `instead`. */
  write: (mark: Expression, instead?: Expression) => void;
  remove: (mark: Expression) => void;
};

/** Why a mark can't be written, if another that starts elsewhere is in its way. */
export function blockedBy(sheet: DrumSheet, mark: Expression): string | undefined {
  const other = sheet.expressions?.find(
    (e) => conflicts(mark, e) && comparePoint(e.at, mark.at) !== 0,
  );
  if (!other) return;
  if (isPhrase(mark)) return 'Choose an end before the next hairpin.';
  return isSpan(mark)
    ? `Another tempo mark in bar ${other.at.bar + 1} is in the way. Choose another end.`
    : `The ${expressionText(other)} from bar ${other.at.bar + 1} runs through this step.`;
}

const steps = (sheet: DrumSheet, bar: number, beat: number) =>
  gridTicks(sheet.bars[bar][beat], beatLengths(barMeter(sheet, bar))[beat]);

export function EndPicker({
  sheet,
  end,
  onChange,
}: {
  sheet: DrumSheet;
  end: Point;
  onChange: (end: Point) => void;
}) {
  const options = (n: number) =>
    Array.from({ length: n }, (_, i) => (
      <option key={i} value={i}>
        {i + 1}
      </option>
    ));
  return (
    <div>
      <label>
        Bar
        <select
          value={end.bar}
          onChange={(e) => onChange({ bar: +e.target.value, beat: 0, tick: 0 })}
        >
          {options(sheet.bars.length)}
        </select>
      </label>
      <label>
        Beat
        <select
          value={end.beat}
          onChange={(e) => onChange({ ...end, beat: +e.target.value, tick: 0 })}
        >
          {options(sheet.bars[end.bar].length)}
        </select>
      </label>
      <label>
        Step
        <select value={end.tick} onChange={(e) => onChange({ ...end, tick: +e.target.value })}>
          {steps(sheet, end.bar, end.beat).map((t, i) => (
            <option key={t} value={t}>
              {i + 1}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

const FEEL_LABELS: Record<Feel, string> = {
  straight: 'Straight',
  'swing-8': 'Swing 8ths',
  'swing-16': 'Swing 16ths',
  shuffle: 'Shuffle',
};
const UNIT_LABELS: Record<TempoUnit, string> = {
  eighth: 'Eighth note',
  quarter: 'Quarter note',
  'dotted-quarter': 'Dotted quarter note',
  half: 'Half note',
};
function UnitGlyph({ unit }: { unit: TempoUnit }) {
  const dotted = unit === 'dotted-quarter';
  const note = unit === 'eighth' ? 'note8' : unit === 'half' ? 'noteHalf' : 'noteQuarter';
  return (
    <svg
      width="24"
      height="32"
      viewBox="-17 -38 36 48"
      fill="currentColor"
      aria-hidden="true"
      className={styles.unit}
    >
      <path d={symbols[note]} />
      {dotted && <path d={symbols.noteDot} transform="translate(14 0)" />}
    </svg>
  );
}

/** The last place a feel or tempo was written before a step, or at it. */
const latest = <K extends Expression['kind']>(sheet: DrumSheet, at: Point, kind: K) =>
  (sheet.expressions ?? [])
    .filter(
      (e): e is Extract<Expression, { kind: K }> => e.kind === kind && comparePoint(e.at, at) <= 0,
    )
    .sort((a, b) => comparePoint(a.at, b.at))
    .at(-1);

export function TimeMarks({ sheet, at, write, remove }: MarkProps) {
  const here = (sheet.expressions ?? []).filter((e) => !comparePoint(e.at, at));
  const start = { bar: at.bar, beat: 0, tick: 0 };
  const feel = sheet.expressions?.find((e) => e.kind === 'feel' && e.at.bar === at.bar);
  const inForce = latest(sheet, start, 'feel');
  const tempo = here.find((e) => e.kind === 'tempo');
  const last = tempo ?? latest(sheet, at, 'tempo');
  const [unit, setUnit] = useState<TempoUnit>(
    last?.unit ??
      (beatLengths(barMeter(sheet, at.bar))[0] === 72 &&
      signatureOf(barMeter(sheet, at.bar)).endsWith('/8')
        ? 'dotted-quarter'
        : 'quarter'),
  );
  const [bpm, setBpm] = useState(last?.bpm ?? 100);
  const good = Number.isInteger(bpm) && bpm >= TEMPO_RANGE[0] && bpm <= TEMPO_RANGE[1];
  const back = here.find((e) => e.kind === 'a-tempo');
  const change = here.find((e) => e.kind === 'rit' || e.kind === 'accel');
  const next =
    at.bar + 1 < sheet.bars.length
      ? { bar: at.bar + 1, beat: 0, tick: 0 }
      : {
          bar: at.bar,
          beat: sheet.bars[at.bar].length - 1,
          tick: steps(sheet, at.bar, sheet.bars[at.bar].length - 1).at(-1)!,
        };
  const [end, setEnd] = useState(change && isSpan(change) ? change.end : next);
  const fermata = here.find((e) => e.kind === 'fermata');
  const nudge = (by: number) =>
    setBpm(Math.min(TEMPO_RANGE[1], Math.max(TEMPO_RANGE[0], (bpm || 100) + by)));
  return (
    <>
      <h3>Feel from bar {at.bar + 1}</h3>
      <div>
        {FEELS.map((value) => {
          const on = feel?.kind === 'feel' && feel.value === value;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={on}
              onClick={() => (on ? remove(feel) : write({ kind: 'feel', at: start, value }))}
            >
              {FEEL_LABELS[value]}
            </button>
          );
        })}
      </div>
      <small>
        {inForce && inForce.at.bar < at.bar && !feel
          ? `${FEEL_LABELS[feelAt(sheet, at.bar)]} since bar ${inForce.at.bar + 1}. `
          : ''}
        The notes stay written straight, with the feel marked above them.
      </small>
      <h3>Tempo from this step</h3>
      <div role="group" aria-label="Beat">
        {(Object.keys(TEMPO_UNITS) as TempoUnit[]).map((value) => (
          <button
            key={value}
            type="button"
            aria-label={UNIT_LABELS[value]}
            title={UNIT_LABELS[value]}
            aria-pressed={unit === value}
            onClick={() => setUnit(value)}
          >
            <UnitGlyph unit={value} />
          </button>
        ))}
      </div>
      <div>
        <button type="button" aria-label="Slower" onClick={() => nudge(-1)}>
          <Minus size={16} />
        </button>
        <input
          type="number"
          inputMode="numeric"
          min={TEMPO_RANGE[0]}
          max={TEMPO_RANGE[1]}
          aria-label="Beats per minute"
          value={bpm || ''}
          onChange={(e) => setBpm(+e.target.value)}
        />
        <button type="button" aria-label="Faster" onClick={() => nudge(1)}>
          <Plus size={16} />
        </button>
      </div>
      {!good && (
        <small role="alert">
          Choose a tempo from {TEMPO_RANGE[0]} to {TEMPO_RANGE[1]}.
        </small>
      )}
      <div>
        <button
          type="button"
          disabled={!good || (tempo?.bpm === bpm && tempo.unit === unit)}
          onClick={() => write({ kind: 'tempo', at, bpm, unit })}
        >
          {tempo ? 'Update tempo' : 'Write tempo'}
        </button>
        {tempo && (
          <button type="button" onClick={() => remove(tempo)}>
            Remove tempo
          </button>
        )}
        <button
          type="button"
          aria-pressed={!!back}
          onClick={() => (back ? remove(back) : write({ kind: 'a-tempo', at }))}
        >
          <i>a tempo</i>
        </button>
      </div>
      <h3>Slow down or speed up until</h3>
      <EndPicker sheet={sheet} end={end} onChange={setEnd} />
      <div>
        {(['rit', 'accel'] as const).map((kind) => {
          const same = change?.kind === kind;
          return (
            <button
              key={kind}
              type="button"
              aria-pressed={same}
              disabled={comparePoint(at, end) >= 0}
              onClick={() => write({ kind, at, end })}
            >
              <i>{kind}.</i>
            </button>
          );
        })}
        {change && (
          <button type="button" onClick={() => remove(change)}>
            Remove {change.kind}.
          </button>
        )}
      </div>
      {comparePoint(at, end) >= 0 && <small>Choose a later step.</small>}
      <h3>Hold</h3>
      <button
        type="button"
        aria-pressed={!!fermata}
        onClick={() => (fermata ? remove(fermata) : write({ kind: 'fermata', at }))}
      >
        <svg
          width="24"
          height="16"
          viewBox="-14 -16 28 18"
          fill="currentColor"
          aria-hidden="true"
          className={styles.sign}
        >
          <path d={symbols.fermata} />
        </svg>
        Fermata
      </button>
    </>
  );
}

const QUICK_TEXT = ['Fill', 'Half-time', 'Double-time', 'Stop'];
/** Text as a score keeps it: one line, with accents joined to their letters. */
export const tidyText = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim();

export function TextMarks({
  sheet,
  at,
  write,
  remove,
  draft,
  onDraft,
}: MarkProps & {
  /** Text typed and not yet written, kept by the sheet so that it can ask before losing it. */
  draft: string | undefined;
  onDraft: (next: string | undefined) => void;
}) {
  const texts = (sheet.expressions ?? []).filter(
    (e) => e.kind === 'text' && !comparePoint(e.at, at),
  ) as Extract<Expression, { kind: 'text' }>[];
  const [below, setBelow] = useState(!!texts[0]?.below);
  const own = texts.find((e) => !!e.below === below);
  const other = texts.find((e) => !!e.below !== below);
  const typed = draft ?? own?.text ?? '';
  const text = tidyText(typed);
  const odd = !!text && !TEXT_PATTERN.test(text);
  const save = (value: string) =>
    write({ kind: 'text', at, text: value, ...(below ? { below: true } : {}) });
  return (
    <>
      <h3>Text at this step</h3>
      <div role="group" aria-label="Place" className={styles.pairs}>
        {[false, true].map((side) => (
          <button
            key={String(side)}
            type="button"
            aria-pressed={below === side}
            onClick={() => {
              setBelow(side);
              if (own && draft === own.text) onDraft(undefined);
            }}
          >
            {side ? <ArrowDown size={15} /> : <ArrowUp size={15} />}
            {side ? 'Below stave' : 'Above stave'}
          </button>
        ))}
      </div>
      <div className={styles.pairs}>
        {QUICK_TEXT.map((quick) => {
          const on = own?.text === quick;
          return (
            <button
              key={quick}
              type="button"
              aria-pressed={on}
              onClick={() => (on ? remove(own) : save(quick))}
            >
              {quick}
            </button>
          );
        })}
      </div>
      <form
        className={styles.words}
        onSubmit={(e) => {
          e.preventDefault();
          if (text && !odd && text !== own?.text) save(text);
        }}
      >
        <input
          type="text"
          autoComplete="off"
          enterKeyHint="done"
          aria-label="Your own text"
          placeholder="Your own text"
          maxLength={TEXT_MAX}
          value={typed}
          onChange={(e) => onDraft(e.target.value)}
        />
        <button type="submit" disabled={!text || odd || text === own?.text}>
          {own ? 'Update text' : 'Write text'}
        </button>
      </form>
      {odd && (
        <small role="alert">
          The score’s lettering has no sign for part of that. Use letters, numbers and punctuation.
        </small>
      )}
      {own && (
        <div>
          {!other && (
            <button
              type="button"
              onClick={() => {
                const { below: from, ...rest } = own;
                write(from ? rest : { ...rest, below: true }, own);
              }}
            >
              Move {below ? 'above' : 'below'}
            </button>
          )}
          <button type="button" onClick={() => remove(own)}>
            Remove text
          </button>
        </div>
      )}
    </>
  );
}

/** Every mark of one page that starts in this bar, to find and remove one that another step holds. */
export function MarksInBar({
  sheet,
  at,
  page,
  remove,
}: Pick<MarkProps, 'sheet' | 'at' | 'remove'> & { page: MarkPage }) {
  const marks = (sheet.expressions ?? [])
    .filter((e) => e.at.bar === at.bar && comparePoint(e.at, at) !== 0 && pageOf(e) === page)
    // The feel has buttons of its own on every step of its bar.
    .filter((e) => e.kind !== 'feel')
    .sort((a, b) => comparePoint(a.at, b.at));
  if (!marks.length) return;
  return (
    <>
      <h3>Elsewhere in bar {at.bar + 1}</h3>
      <ul className={styles.marks}>
        {marks.map((e, i) => {
          const name = capitalise(expressionText(e));
          const place = `Beat ${e.at.beat + 1} · Step ${steps(sheet, e.at.bar, e.at.beat).indexOf(e.at.tick) + 1}`;
          return (
            <li key={i}>
              <span>{name}</span>
              <small>{place}</small>
              <button
                type="button"
                aria-label={`Remove ${name}, ${place.toLowerCase().replace(' ·', ',')}`}
                onClick={() => remove(e)}
              >
                <X size={15} />
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
