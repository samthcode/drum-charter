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
  isSpan,
  joinedBars,
  nextCymbal,
  passageAt,
  signAt,
  writeOut,
  signSize,
  type DrumSheet,
  type Expression,
  type Passage,
  type Point,
  type BarSign,
} from '@/lib/drums';
import { EndingTools, JumpTools, cutByEnding, resized } from './drum-form-tools';
import {
  EndPicker,
  MarksInBar,
  TextMarks,
  TimeMarks,
  blockedBy,
  pageOf,
  tidyText,
  type MarkPage,
  type MarkProps,
} from './drum-marks';
import { PillChoiceStrip } from './pill-dock';
import { useDiscardGuard } from './discard-guard';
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
  const [page, setPage] = useState<'repeats' | 'jumps'>('repeats');
  const [range, setRange] = useState<Passage>(passage ?? { start: bar, end: bar, plays: 2 });
  const [replace, setReplace] = useState<BarSign>();
  const overlap = sheet.passages?.some(
    (p) => p !== passage && p.start <= range.end && p.end >= range.start,
  );
  // Playing a passage again would start or end in the middle of a polyrhythm that crosses it.
  const whole = joinedBars(sheet, range.start, range.end);
  const cuts = whole[0] < range.start || whole[1] > range.end;
  const cut = cutByEnding(sheet, range);
  const following = sheet.passages?.filter((p) => p !== passage && p.start > range.end) ?? [];
  const room = Math.min(sheet.bars.length, ...following.map((p) => p.start)) - 1;
  const resize = (next: Partial<Passage>) => setRange(resized(range, next, room));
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
      morphKey={replace ? 'replace' : page}
      actions={
        !replace && (
          <PillChoiceStrip
            ariaLabel="Repeats"
            value={page}
            options={[
              { value: 'repeats', label: 'Repeats' },
              { value: 'jumps', label: 'D.C. and D.S.' },
            ]}
            onSelect={setPage}
            showCheck={false}
          />
        )
      }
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
        ) : page === 'jumps' ? (
          <JumpTools sheet={sheet} bar={bar} change={save} />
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
                  hairpins or swells stay written out, and so does a bar with a Segno or Coda.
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
                    resize({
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
                    resize({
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
                onClick={() => resize({ plays: range.plays - 1 })}
              >
                <Minus size={16} />
              </button>
              <input
                type="number"
                min={2}
                max={999}
                aria-label="Total plays"
                value={range.plays || ''}
                onChange={(e) => resize({ plays: +e.target.value })}
              />
              <button
                type="button"
                aria-label="One more play"
                disabled={range.plays >= 999}
                onClick={() => resize({ plays: range.plays + 1 })}
              >
                <Plus size={16} />
              </button>
            </div>
            {!overlap && range.plays > 1 && range.plays <= 999 && (
              <EndingTools sheet={sheet} range={range} room={room} onChange={setRange} />
            )}
            {overlap && <small role="alert">Choose bars outside the other repeat passage.</small>}
            {!overlap && cuts && (
              <small role="alert">
                A rhythm joins bars {whole[0] + 1}–{whole[1] + 1}. Repeat them together.
              </small>
            )}
            {!overlap && !cuts && cut && (
              <small role="alert">
                A rhythm joins bars {cut[0] + 1}–{cut[1] + 1}. Keep them in one ending.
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
                !!cut ||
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

/** The page the Phrase sheet was last left on, so that the same mark is quick to write again. */
let lastPage: MarkPage = 'volume';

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
  const [page, setPage] = useState<MarkPage>(() =>
    !here.length || here.some((e) => pageOf(e) === lastPage) ? lastPage : pageOf(here[0]),
  );
  const [notice, setNotice] = useState('');
  const [typed, setTyped] = useState<string>();
  const unwritten = tidyText(typed ?? '');
  const discard = useDiscardGuard({
    dirty: !!unwritten && !here.some((e) => e.kind === 'text' && e.text === unwritten),
    sheet: modal,
  });
  const step = gridTicks(
    sheet.bars[at.bar][at.beat],
    beatLengths(barMeter(sheet, at.bar))[at.beat],
  ).indexOf(at.tick);
  function save(expressions: Expression[]) {
    change((draft) => {
      draft.expressions = expressions;
    });
    modal.current?.close();
  }
  const others = (gone?: Expression) => (sheet.expressions ?? []).filter((e) => e !== gone);
  const marks: MarkProps = {
    sheet,
    at,
    write(mark, instead) {
      const blocked = blockedBy(sheet, mark);
      if (blocked) setNotice(blocked);
      else save([...others(instead).filter((e) => !conflicts(e, mark)), mark]);
    },
    remove: (mark) => save(others(mark)),
  };
  return (
    <>
      <PillSheet
        title="Phrase"
        subtitle={`Bar ${at.bar + 1} · Beat ${at.beat + 1} · Step ${step + 1}`}
        sheetRef={modal}
        closeLabel="Close phrase"
        onBeforeDismiss={discard.onBeforeDismiss}
        onClose={close}
        morphKey={page}
        actions={
          <PillChoiceStrip
            ariaLabel="Marks"
            value={page}
            options={[
              { value: 'volume', label: 'Volume' },
              { value: 'time', label: 'Tempo' },
              { value: 'text', label: 'Text' },
            ]}
            onSelect={(next) => {
              setNotice('');
              setPage((lastPage = next));
            }}
            showCheck={false}
          />
        }
      >
        <div className={styles.directions}>
          {page === 'volume' && <VolumeMarks {...marks} />}
          {page === 'time' && <TimeMarks {...marks} />}
          {page === 'text' && <TextMarks {...marks} draft={typed} onDraft={setTyped} />}
          {notice && <small role="alert">{notice}</small>}
          <MarksInBar {...marks} page={page} />
        </div>
      </PillSheet>
      {discard.prompt}
    </>
  );
}

function VolumeMarks({ sheet, at, write, remove }: MarkProps) {
  const here = (sheet.expressions ?? []).filter((e) => !comparePoint(e.at, at));
  const hairpin = here.find((e) => e.kind === 'crescendo' || e.kind === 'diminuendo');
  const nextTick = gridTicks(
    sheet.bars[at.bar][at.beat],
    beatLengths(barMeter(sheet, at.bar))[at.beat],
  ).find((t) => t > at.tick);
  const firstEnd =
    nextTick !== undefined
      ? { ...at, tick: nextTick }
      : at.beat + 1 < sheet.bars[at.bar].length
        ? { ...at, beat: at.beat + 1, tick: 0 }
        : at.bar + 1 < sheet.bars.length
          ? { bar: at.bar + 1, beat: 0, tick: 0 }
          : at;
  const [end, setEnd] = useState(hairpin && isSpan(hairpin) ? hairpin.end : firstEnd);
  const cymbals = sheet.bars[at.bar][at.beat].hits.filter(
    (h) => h.tick === at.tick && isCymbal(h.drum) && h.technique !== 'choke',
  );
  return (
    <>
      <h3>Volume</h3>
      <div>
        {DYNAMICS.map((value) => {
          const active = here.find((e) => e.kind === 'dynamic' && e.value === value);
          return (
            <button
              key={value}
              type="button"
              aria-pressed={!!active}
              onClick={() => (active ? remove(active) : write({ kind: 'dynamic', value, at }))}
            >
              <i>{value}</i>
            </button>
          );
        })}
      </div>
      <h3>Hairpin ends at</h3>
      <EndPicker sheet={sheet} end={end} onChange={setEnd} />
      <div>
        {(['crescendo', 'diminuendo'] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            aria-pressed={hairpin?.kind === kind}
            disabled={comparePoint(at, end) >= 0}
            onClick={() => write({ kind, at, end })}
          >
            {kind === 'crescendo' ? 'Crescendo' : 'Diminuendo'}
          </button>
        ))}
      </div>
      {hairpin && (
        <button type="button" onClick={() => remove(hairpin)}>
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
            onClick={() => {
              if (active) remove(active);
              else if (to) write({ kind: 'swell', drum, at, end: to });
            }}
          >
            {active ? 'Remove tie from' : 'Tie to next'} {KIT[drum].name}
          </button>
        );
      })}
      <small>Enter two hits on the same cymbal, then tie from the first hit.</small>
    </>
  );
}
