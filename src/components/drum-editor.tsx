'use client';

import { useEffect, useEffectEvent, useRef, useState, type PointerEvent } from 'react';
import {
  ChevronLeft,
  ChevronDown,
  ChevronRight,
  Copy,
  Eraser,
  LockKeyhole,
  Plus,
  Redo2,
  Trash2,
  Undo2,
  Unlock,
} from 'lucide-react';
import {
  DRUMS,
  KIT,
  MARKS,
  MAX_BARS,
  METRES,
  beatLengths,
  divisions,
  describeBeat,
  emptyBar,
  fitsGrid,
  toggleHit,
  type Drum,
  type DrumBeat,
  type DrumHit,
  type DrumSheet,
} from '@/lib/drums';
import { guardDraftNavigation } from '@/lib/navigation';
import { PillHeroButton } from './pill-dock';
import { PillSheet, type PillSheetHandle } from './ui';
import { DrumBar } from './drum-stave';
import { symbols } from './music-symbols';
import styles from './drum-editor.module.css';

const GRIDS: Record<number, string> = {
  1: '1/4',
  2: '1/8',
  4: '1/16',
  3: 'Triplets',
  6: '6-tuplet',
};
const COUNTS: Record<number, string[]> = {
  1: [],
  2: ['&'],
  3: ['trip', 'let'],
  4: ['e', '&', 'a'],
  6: ['la', 'li', '&', 'la', 'li'],
};
function count(beat: number, i: number, n: number, compound: boolean) {
  return !i ? String(beat + 1) : compound && n === 3 ? ['&', 'a'][i - 1] : COUNTS[n][i - 1];
}

type Position = { step: number; drum: Drum };
/** Enlarged beat for direct touch entry. The named kit below provides the same actions. */
function BeatPad({
  beat,
  index,
  length,
  step,
  locked,
  onStep,
  onHit,
}: {
  beat: DrumBeat;
  index: number;
  length: number;
  step: number;
  locked?: Drum;
  onStep: (step: number) => void;
  onHit: (p: Position) => void;
}) {
  const [hover, setHover] = useState<Position | null>(null);
  const pointer = useRef<number | null>(null);
  function cancelPointer(e: PointerEvent<HTMLDivElement>) {
    if (pointer.current !== e.pointerId) return;
    pointer.current = null;
    setHover(null);
  }
  const n = beat.division;
  function position(e: PointerEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    if (x < 0 || x >= 1 || y < 0 || y >= 1) return null;
    const distance = (d: Drum) => Math.abs(KIT[d].y - (y * 7 - 1.75));
    const drum = locked ?? DRUMS.reduce((best, d) => (distance(d) < distance(best) ? d : best));
    return { step: Math.floor(x * n), drum };
  }
  const cx = (i: number) => ((i + 0.5) / n) * 100 + '%';
  const cy = (d: Drum) => ((KIT[d].y + 1.75) / 7) * 100 + '%';
  function headPosition({ tick, drum, mark }: DrumHit) {
    const centre = cx((tick * n) / length);
    const adjacent = beat.hits.some(
      (h) => h.tick === tick && h.drum !== drum && Math.abs(KIT[h.drum].y - KIT[drum].y) <= 1,
    );
    const column = beat.hits.filter((h) => h.tick === tick && KIT[h.drum].y < KIT[drum].y).length;
    const beside = mark === 'accent' && column > 0;
    const accent = beside
      ? `translate(${column % 2 ? 14 : -14} 3) scale(.58)`
      : 'translate(0 -8) scale(.8)';
    if (!adjacent)
      return {
        accent,
        style: { left: centre, top: cy(drum), width: beside ? `min(27px, ${50 / n}%)` : undefined },
      };
    const tight = beat.hits.some(
      (h) => h.tick === tick && (h.mark === 'accent' || h.mark === 'flam'),
    );
    return {
      accent,
      style: {
        left: `calc(${centre} ${column % 2 ? '+' : '-'} min(12px, ${(tight ? 17 : 24) / n}%))`,
        top: cy(drum),
        width: `min(21px, ${(tight ? 31 : 42) / n}%)`,
      },
    };
  }
  return (
    <>
      <div
        className={styles.pad}
        data-sheet-gesture=""
        aria-hidden="true"
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0 || pointer.current !== null) return;
          pointer.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          setHover(position(e));
        }}
        onPointerMove={(e) => {
          if (pointer.current === e.pointerId) setHover(position(e));
        }}
        onPointerCancel={cancelPointer}
        onLostPointerCapture={cancelPointer}
        onPointerUp={(e) => {
          if (pointer.current !== e.pointerId) return;
          const target = position(e);
          cancelPointer(e);
          if (target) onHit(target);
        }}
      >
        <span
          className={styles.cursor}
          style={{ width: 100 / n + '%', left: ((hover?.step ?? step) * 100) / n + '%' }}
        />
        {[0, 1, 2, 3, 4].map((y) => (
          <span key={y} className={styles.staff} style={{ top: ((y + 1.75) / 7) * 100 + '%' }} />
        ))}
        {Array.from({ length: n }, (_, i) => (
          <span key={i} className={styles.guide} style={{ left: cx(i) }} />
        ))}
        {beat.hits.map((hit) => {
          const { tick, drum, mark } = hit;
          const { style, accent } = headPosition(hit);
          return (
            <svg key={tick + drum} className={styles.head} style={style} viewBox="-11 -8 22 16">
              {drum === 'crash' && <path d="M-10 0h20" stroke="currentColor" />}
              {mark === 'ghost' && (
                <path
                  d="M-8 -7Q-13 0 -8 7M8 -7Q13 0 8 7"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  fill="none"
                />
              )}
              {mark === 'accent' && <path d={symbols.accent} transform={accent} />}
              {mark === 'flam' && (
                <g transform="translate(-10 0) scale(.48)">
                  <path d={symbols.black} />
                  <path d="M6 0V-27M-2 -8L12 -20" stroke="currentColor" strokeWidth="2" />
                  <path d={symbols.up8} transform="translate(5 -27)" />
                </g>
              )}
              <path d={symbols[KIT[drum].head]} />
            </svg>
          );
        })}
        {hover && (
          <>
            <svg
              className={styles.aim}
              style={{ top: cy(hover.drum), left: cx(hover.step) }}
              viewBox="-11 -8 22 16"
            >
              <path d={symbols[KIT[hover.drum].head]} />
            </svg>
            <span className={styles.loupe}>
              {KIT[hover.drum].name} · {index + 1}
              {hover.step ? ' ' + count(index, hover.step, n, length === 72) : ''}
            </span>
          </>
        )}
      </div>
      <div className={styles.steps} role="group" aria-label="Count">
        {Array.from({ length: n }, (_, i) => (
          <button
            type="button"
            key={i}
            aria-label={`Beat ${index + 1} step ${i + 1} · ${count(index, i, n, length === 72)}`}
            aria-pressed={step === i}
            onClick={() => (locked ? onHit({ step: i, drum: locked }) : onStep(i))}
          >
            {count(index, i, n, length === 72)}
          </button>
        ))}
      </div>
    </>
  );
}

type Draft = { sheet: DrumSheet; bar: number; beat: number; step: number };
export function DrumEditor({
  initial,
  onSave,
  onClose,
  insert = false,
  fromPreview = false,
  sourceMeter,
}: {
  initial: DrumSheet;
  onSave: (sheet: DrumSheet) => void;
  onClose: () => void;
  insert?: boolean;
  fromPreview?: boolean;
  sourceMeter?: string;
}) {
  const modal = useRef<PillSheetHandle>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const warning = useRef<PillSheetHandle>(null);
  const [draft, setDraft] = useState<Draft>({ sheet: initial, bar: 0, beat: 0, step: 0 });
  const [past, setPast] = useState<Draft[]>([]);
  const [future, setFuture] = useState<Draft[]>([]);
  const [name, setName] = useState(initial.name ?? '');
  const [drum, setDrum] = useState<Drum>('hat');
  const [locked, setLocked] = useState(false);
  const [mark, setMark] = useState<DrumHit['mark']>();
  const [notice, setNotice] = useState('');
  const selectedGrid = useRef<HTMLButtonElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  useEffect(() => {
    const body = controls.current;
    const scroller = body?.closest<HTMLElement>('.pill-sheet-body');
    if (!body || !scroller) return;
    const measure = () =>
      setMoreBelow(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 12);
    const resize = new ResizeObserver(measure);
    resize.observe(scroller);
    resize.observe(body);
    scroller.addEventListener('scroll', measure);
    return () => {
      resize.disconnect();
      scroller.removeEventListener('scroll', measure);
    };
  }, []);
  const { sheet, bar: barIndex, beat: beatIndex, step } = draft;
  const lengths = beatLengths(sheet.meter);
  const length = lengths[beatIndex];
  const bar = sheet.bars[barIndex];
  const beat = bar[beatIndex];
  const hasNotes = sheet.bars.some((b) => b.some((t) => t.hits.length));
  const dirty =
    name.trim() !== (initial.name ?? '') || JSON.stringify(initial) !== JSON.stringify(sheet);
  useEffect(() => {
    if (dirty) return guardDraftNavigation(() => setConfirmDiscard(true));
  }, [dirty]);
  const unit = length / beat.division;
  const active = beat.hits.filter((h) => h.tick === step * unit);
  const group = sheet.meter === '5/8' ? '2+3' : sheet.meter === '7/8' ? '2+2+3' : '';
  const gridName = (n: number) =>
    length === 72 ? (n === 2 ? 'Duplet' : n === 3 ? '1/8' : '1/16') : GRIDS[n];

  function select(part: Partial<Draft>) {
    setNotice('');
    setDraft({ ...draft, ...part });
  }
  function edit(fn: (next: Draft, current: DrumBeat) => void) {
    const next = structuredClone(draft);
    fn(next, next.sheet.bars[barIndex][beatIndex]);
    if (JSON.stringify(next.sheet) !== JSON.stringify(draft.sheet)) {
      setPast([...past.slice(-79), draft]);
      setFuture([]);
    }
    select(next);
  }
  function undo(redo = false) {
    const source = redo ? future : past;
    const previous = source.at(-1);
    if (!previous) return;
    setPast(redo ? [...past, draft] : past.slice(0, -1));
    setFuture(redo ? future.slice(0, -1) : [...future, draft]);
    select(previous);
  }
  // Repeat and the bar actions can disable themselves, returning focus to the
  // document. Keep shortcuts here so they cannot undo a surrounding chart edit.
  const handleHistory = useEffectEvent((event: KeyboardEvent) => {
    if (
      confirmDiscard ||
      event.defaultPrevented ||
      event.altKey ||
      !(event.metaKey || event.ctrlKey)
    )
      return;
    if (
      event.target instanceof Element &&
      event.target.closest('input, textarea, [contenteditable]')
    )
      return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && !(event.ctrlKey && key === 'y')) return;
    event.preventDefault();
    undo(event.shiftKey || key === 'y');
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => handleHistory(event);
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  function hit(p: Position) {
    setDrum(p.drum);
    edit((next, current) => {
      next.step = p.step;
      toggleHit(current, { tick: p.step * unit, drum: p.drum, mark });
    });
  }
  function grid(n: number) {
    if (!fitsGrid(beat.hits, length, n)) {
      setNotice('Some hits fall between those steps. Move them or clear this beat first.');
      selectedGrid.current?.focus({ preventScroll: true });
      return;
    }
    edit((next, current) => {
      // Choose the starting grid for empty beats as well. Occupied neighbours never change.
      next.sheet.bars[barIndex].forEach((item, i) => {
        if (item === current || (!item.hits.length && lengths[i] === length)) item.division = n;
      });
      next.step = 0;
    });
  }
  function fill() {
    edit((next) => {
      for (const [i, b] of next.sheet.bars[barIndex].entries()) {
        for (let j = 0; j < b.division; j++) {
          const tick = (j * lengths[i]) / b.division;
          if (!b.hits.some((h) => h.tick === tick && KIT[h.drum].y === KIT[drum].y))
            toggleHit(b, { tick, drum, mark });
        }
      }
    });
  }
  function addBar(copy: boolean) {
    edit((next) => {
      next.sheet.bars.splice(++next.bar, 0, copy ? structuredClone(bar) : emptyBar(sheet.meter));
      next.beat = next.step = 0;
    });
  }
  function repeat() {
    const to = beatIndex + 1;
    if (lengths[to] !== length) return;
    edit((next) => {
      next.sheet.bars[barIndex][to] = structuredClone(beat);
      next.beat = to;
      next.step = 0;
    });
  }
  const fallback = `${sheet.bars.length}-bar ${sheet.meter} groove`;
  return (
    <>
      <PillSheet
        title="Write sheet music"
        onBeforeDismiss={() => {
          if (!dirty) return true;
          setConfirmDiscard(true);
          return false;
        }}
        hideTitle
        closeLabel="Cancel sheet music"
        className={fromPreview ? `${styles.editor} ${styles.fromPreview}` : styles.editor}
        sheetRef={modal}
        initialFocus=".pill-sheet-dismiss"
        onClose={onClose}
        actions={
          <>
            <button
              type="button"
              className={styles.tool}
              aria-label="Undo hit or change"
              disabled={!past.length}
              onClick={() => undo()}
            >
              <Undo2 size={17} />
            </button>
            <button
              type="button"
              className={styles.tool}
              aria-label="Redo hit or change"
              disabled={!future.length}
              onClick={() => undo(true)}
            >
              <Redo2 size={17} />
            </button>
            <span className={styles.space} />
            {moreBelow && (
              <button
                type="button"
                className={styles.tool}
                aria-label="Show remaining drum controls"
                onClick={() => controls.current?.scrollIntoView({ block: 'end' })}
              >
                <ChevronDown size={17} />
              </button>
            )}
            <PillHeroButton
              className={insert ? styles.insert : undefined}
              disabled={!hasNotes}
              onClick={() => {
                modal.current?.close({
                  bump: true,
                  onAfterClose: () => onSave({ ...sheet, name: name.trim() || fallback }),
                });
              }}
            >
              {insert ? (
                <>
                  <span>Insert</span>
                  <small>+ Save to Sheet Music</small>
                </>
              ) : (
                'Save'
              )}
            </PillHeroButton>
          </>
        }
      >
        <div className={styles.body} ref={controls}>
          <div className={styles.top}>
            <input
              type="text"
              autoComplete="off"
              aria-label="Sheet name"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  e.currentTarget.blur();
                }
              }}
              maxLength={80}
              placeholder="Name this score"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <select
              value={sheet.meter}
              aria-label="Sheet time signature"
              onChange={(e) => {
                const meter = METRES.find((m) => m === e.target.value);
                if (!meter) return;
                const sizes = beatLengths(meter);
                // After the first changed group, even an equally long beat can
                // start later (e.g. the second group of 5/8 versus 6/8).
                const changed = lengths.findIndex((length, i) => length !== sizes[i]);
                if (
                  changed >= 0 &&
                  sheet.bars.some((b) => b.slice(changed).some((v) => v.hits.length))
                ) {
                  setNotice(
                    'That metre would move or remove hits. Clear the affected beats first.',
                  );
                  return;
                }
                edit((next) => {
                  next.sheet.meter = meter;
                  next.sheet.bars = next.sheet.bars.map((b) =>
                    emptyBar(meter).map((blank, i) => (sizes[i] === lengths[i] ? b[i] : blank)),
                  );
                  next.beat = next.step = 0;
                });
              }}
            >
              {METRES.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </div>
          <div className={styles.row}>
            <button
              type="button"
              className={styles.tool}
              aria-label="Previous bar"
              disabled={!barIndex}
              onClick={() => select({ bar: barIndex - 1, beat: 0, step: 0 })}
            >
              <ChevronLeft size={17} />
            </button>
            <strong>
              Bar {barIndex + 1} / {sheet.bars.length}
            </strong>
            <button
              type="button"
              className={styles.tool}
              aria-label="Next bar"
              disabled={barIndex === sheet.bars.length - 1}
              onClick={() => select({ bar: barIndex + 1, beat: 0, step: 0 })}
            >
              <ChevronRight size={17} />
            </button>
            <span className={styles.space} />
            <button
              type="button"
              className={styles.tool}
              aria-label="Remove bar"
              disabled={sheet.bars.length === 1}
              onClick={() =>
                edit((next) => {
                  next.sheet.bars.splice(barIndex, 1);
                  next.bar = Math.min(next.bar, next.sheet.bars.length - 1);
                  next.beat = next.step = 0;
                })
              }
            >
              <Trash2 size={15} />
            </button>
            <button
              type="button"
              className={styles.tool}
              aria-label="Duplicate bar"
              disabled={sheet.bars.length === MAX_BARS}
              onClick={() => addBar(true)}
            >
              <Copy size={16} />
            </button>
            <button
              type="button"
              className={styles.tool}
              aria-label="Add bar"
              disabled={sheet.bars.length === MAX_BARS}
              onClick={() => addBar(false)}
            >
              <Plus size={19} />
            </button>
          </div>
          <div className={styles.preview}>
            <span className="sr-only" aria-live="polite">
              Bar {barIndex + 1}, beat {beatIndex + 1}, {describeBeat(beat, length)}
            </span>
            <DrumBar
              bar={bar}
              meter={sheet.meter}
              active={beatIndex}
              selectBeat={(i) => select({ beat: i, step: 0 })}
            />
          </div>
          <div className={styles.beats} role="group" aria-label="Select beat">
            {bar.map((item, i) => (
              <button
                type="button"
                key={i}
                aria-label={`Beat ${i + 1}`}
                aria-pressed={beatIndex === i}
                onClick={() => select({ beat: i, step: 0 })}
              >
                {beatIndex === i && <span>Beat </span>}
                {i + 1}
              </button>
            ))}
          </div>
          <div className={styles.grid} role="group" aria-label="Subdivision">
            {divisions(length).map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={beat.division === n}
                ref={beat.division === n ? selectedGrid : undefined}
                onClick={() => grid(n)}
              >
                {gridName(n)}
              </button>
            ))}
          </div>
          <div role="status" className={styles.hint} data-alert={!!notice}>
            {notice ||
              (locked
                ? `${KIT[drum].name} locked · tap counts to place`
                : sourceMeter && sheet.meter !== sourceMeter
                  ? `Chart in ${sourceMeter} · example in ${sheet.meter}`
                  : group
                    ? `Grouped ${group} · tap the stave or kit`
                    : 'Tap the stave or pick a count and drum')}
          </div>
          <BeatPad
            beat={beat}
            index={beatIndex}
            length={length}
            step={step}
            locked={locked ? drum : undefined}
            onStep={(step) => select({ step })}
            onHit={hit}
          />
          <div className={styles.kit} role="group" aria-label="Drum kit">
            {DRUMS.map((d) => (
              <button
                type="button"
                key={d}
                aria-pressed={locked ? d === drum : active.some((h) => h.drum === d)}
                onClick={() => {
                  if (locked) setDrum(d);
                  else hit({ step, drum: d });
                }}
              >
                <svg viewBox="-10 -8 20 16" width="18" height="14" aria-hidden="true">
                  <path fill="currentColor" d={symbols[KIT[d].head]} />
                </svg>
                {KIT[d].name}
              </button>
            ))}
          </div>
          <div
            className={`${styles.grid} ${styles.marks}`}
            role="group"
            aria-label="Articulation for new hits"
          >
            {MARKS.map((m) => (
              <button
                type="button"
                key={m}
                aria-pressed={mark === m}
                onClick={() => setMark(mark === m ? undefined : m)}
              >
                {m[0].toUpperCase() + m.slice(1)}
              </button>
            ))}
            <button
              type="button"
              aria-label="Clear beat"
              disabled={!beat.hits.length}
              onClick={() =>
                edit((_, b) => {
                  b.hits = [];
                })
              }
            >
              <Eraser size={14} /> Clear
            </button>
          </div>
          <div className={styles.actions}>
            <button
              type="button"
              aria-pressed={locked}
              aria-label={`Lock instrument · ${KIT[drum].name}`}
              onClick={() => setLocked(!locked)}
            >
              {locked ? <LockKeyhole size={14} /> : <Unlock size={14} />} {KIT[drum].name}
            </button>
            <button type="button" onClick={fill} aria-label={`Fill bar · ${KIT[drum].name}`}>
              Fill bar
            </button>
            <button
              type="button"
              disabled={!beat.hits.length || lengths[beatIndex + 1] !== length}
              onClick={repeat}
            >
              Repeat beat
            </button>
          </div>
        </div>
      </PillSheet>
      {confirmDiscard && (
        <PillSheet
          sheetRef={warning}
          title="Discard changes?"
          subtitle="Your unsaved edits to this score will be lost."
          initialFocus=".pill-sheet-dismiss"
          closeLabel="Cancel"
          onClose={() => setConfirmDiscard(false)}
          actions={
            <>
              <button
                type="button"
                className="pill-sheet-close-label"
                onClick={() => warning.current?.close()}
              >
                Keep editing
              </button>
              <PillHeroButton
                onClick={() =>
                  warning.current?.close({ onAfterClose: () => modal.current?.close() })
                }
              >
                Discard
              </PillHeroButton>
            </>
          }
        >
          {null}
        </PillSheet>
      )}
    </>
  );
}
