import { useRef, useState } from 'react';
import {
  DYNAMICS,
  KIT,
  barMeter,
  beatLengths,
  comparePoint,
  conflicts,
  gridTicks,
  isCymbal,
  isSpan,
  nextCymbal,
  type DrumSheet,
  type Expression,
  type Point,
} from '@/lib/drums';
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
        holdHeight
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
