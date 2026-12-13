'use client';

import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from 'react';
import {
  ChevronDown,
  Copy,
  Eraser,
  LockKeyhole,
  PanelBottom,
  PanelRight,
  Plus,
  Redo2,
  Repeat2,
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
  isFoot,
  toggleHit,
  type Drum,
  type DrumBeat,
  type DrumHit,
  type DrumSheet,
} from '@/lib/drums';
import { beatPadAccentTransform, beatPadHitKey, layoutBeatPad } from '@/lib/beat-pad-layout';
import { guardDraftNavigation } from '@/lib/navigation';
import { PillHeroButton } from './pill-dock';
import { PillSheet, type PillSheetHandle } from './ui';
import { computeBarLayout, DrumBar } from './drum-stave';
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
const ROW_CYMBALS: readonly Drum[] = ['crash', 'hat', 'open', 'ride', 'pedal'];
const ROW_SHELLS: readonly Drum[] = ['high', 'mid', 'snare', 'floor', 'kick'];
/** Pitch-ordered 2×5 legend for side-kit mode, paired top-to-bottom along the stave lines. */
const SIDE_KIT_DRUMS: readonly Drum[] = [
  'crash',
  'hat',
  'open',
  'ride',
  'high',
  'mid',
  'snare',
  'floor',
  'kick',
  'pedal',
];
const KIT_MODE_KEY = 'drumcharter:drum-editor-kit:v1';
const LANDSCAPE_QUERY = '(min-width: 600px) and (max-height: 520px)';
const LANE_ANCHORS: readonly { label: string; y: number; drums: readonly Drum[] }[] = [
  { label: 'HH', y: -0.5, drums: ['hat', 'open'] },
  { label: 'HT', y: 0.5, drums: ['high'] },
  { label: 'SN', y: 1.5, drums: ['snare'] },
  { label: 'FT', y: 2.5, drums: ['floor'] },
  { label: 'KK', y: 3.5, drums: ['kick'] },
  { label: 'HP', y: 4.5, drums: ['pedal'] },
];

const FUNDAMENTAL: ReadonlySet<Drum> = new Set(['hat', 'snare', 'kick']);
const RIBBON_VIEWBOX_HEIGHT = 44;

function drumFamily(drum: Drum): 'cymbal' | 'snare' | 'shell' | 'foot' {
  if (drum === 'snare') return 'snare';
  if (isFoot(drum)) return 'foot';
  return KIT[drum].head === 'black' ? 'shell' : 'cymbal';
}

function count(beat: number, i: number, n: number, compound: boolean) {
  return !i ? String(beat + 1) : compound && n === 3 ? ['&', 'a'][i - 1] : COUNTS[n][i - 1];
}

function RhythmGlyph({ division, compound }: { division: number; compound: boolean }) {
  // Compound beats (72 ticks): 3 = 1/8, 6 = 1/16, 2 = Duplet.
  const kind = compound
    ? division === 3
      ? 'eighth'
      : division === 6
        ? 'sixteenth'
        : 't2'
    : division === 1
      ? 'quarter'
      : division === 2
        ? 'eighth'
        : division === 4
          ? 'sixteenth'
          : division === 3
            ? 't3'
            : 't6';

  if (kind === 'quarter') {
    return (
      <svg width="14" height="18" viewBox="-8 -24 18 32" fill="currentColor" aria-hidden="true">
        <line x1="4.8" y1="0" x2="4.8" y2="-20" stroke="currentColor" strokeWidth="1.6" />
        <path d={symbols.black} transform="scale(.82)" />
      </svg>
    );
  }
  if (kind === 'eighth') {
    return (
      <svg width="19" height="18" viewBox="-8 -24 28 32" fill="currentColor" aria-hidden="true">
        <line x1="4.5" y1="0" x2="4.5" y2="-19" stroke="currentColor" strokeWidth="1.5" />
        <line x1="15.5" y1="0" x2="15.5" y2="-19" stroke="currentColor" strokeWidth="1.5" />
        <line x1="3.75" y1="-19" x2="16.25" y2="-19" stroke="currentColor" strokeWidth="3.2" />
        <path d={symbols.black} transform="scale(.76)" />
        <path d={symbols.black} transform="translate(11 0) scale(.76)" />
      </svg>
    );
  }
  if (kind === 'sixteenth') {
    return (
      <svg width="21" height="18" viewBox="-8 -24 30 32" fill="currentColor" aria-hidden="true">
        <line x1="4.2" y1="0" x2="4.2" y2="-19" stroke="currentColor" strokeWidth="1.5" />
        <line x1="15.2" y1="0" x2="15.2" y2="-19" stroke="currentColor" strokeWidth="1.5" />
        <line x1="3.45" y1="-19" x2="15.95" y2="-19" stroke="currentColor" strokeWidth="2.8" />
        <line x1="3.45" y1="-14.5" x2="15.95" y2="-14.5" stroke="currentColor" strokeWidth="2.8" />
        <path d={symbols.black} transform="scale(.72)" />
        <path d={symbols.black} transform="translate(11 0) scale(.72)" />
      </svg>
    );
  }
  return (
    <svg width="14" height="16" viewBox="-8 -17 16 19" fill="currentColor" aria-hidden="true">
      <path d={symbols[kind]} />
    </svg>
  );
}

function MarkGlyph({ mark }: { mark: (typeof MARKS)[number] }) {
  if (mark === 'accent') {
    return (
      <svg width="14" height="14" viewBox="-9 -10 18 14" fill="currentColor" aria-hidden="true">
        <path d={symbols.accent} />
      </svg>
    );
  }
  if (mark === 'ghost') {
    return (
      <svg width="17" height="14" viewBox="-12 -8 24 16" fill="currentColor" aria-hidden="true">
        <path
          d="M-7 -6Q-11 0 -7 6M7 -6Q11 0 7 6"
          stroke="currentColor"
          strokeWidth="1.6"
          fill="none"
        />
        <path d={symbols.black} transform="scale(.62)" />
      </svg>
    );
  }
  return (
    <svg width="17" height="15" viewBox="-12 -14 24 22" fill="currentColor" aria-hidden="true">
      <g transform="translate(-5 2) scale(.45)">
        <path d={symbols.black} />
        <line x1="5" y1="0" x2="5" y2="-22" stroke="currentColor" strokeWidth="2.4" />
        <line x1="-2" y1="-7" x2="11" y2="-17" stroke="currentColor" strokeWidth="2" />
      </g>
      <path d={symbols.black} transform="translate(5 3) scale(.68)" />
    </svg>
  );
}

/** Small family-tinted SMuFL notehead glyph used on the Lock tool and side-kit legend. */
function MiniNotehead({ drum }: { drum: Drum }) {
  return (
    <svg
      className={styles.miniHead}
      width="13"
      height="13"
      viewBox="-10 -9 20 18"
      aria-hidden="true"
    >
      {drum === 'crash' && (
        <line
          x1="-9"
          y1="0"
          x2="9"
          y2="0"
          stroke="currentColor"
          strokeOpacity="0.8"
          strokeWidth="1.5"
        />
      )}
      <path d={symbols[KIT[drum].head]} fill="currentColor" />
    </svg>
  );
}

type Position = { step: number; drum: Drum };
/** Enlarged beat for direct touch entry, paired with stave-lane anchors, fused counts and side controls. */
function BeatPad({
  beat,
  index,
  length,
  step,
  locked,
  empty,
  activeDrums,
  onStep,
  onHit,
  rail,
}: {
  beat: DrumBeat;
  index: number;
  length: number;
  step: number;
  locked?: Drum;
  empty: boolean;
  activeDrums: ReadonlySet<Drum>;
  onStep: (step: number) => void;
  onHit: (p: Position) => void;
  rail: ReactNode;
}) {
  const [hover, setHover] = useState<Position | null>(null);
  const pointer = useRef<number | null>(null);
  const padRef = useRef<HTMLDivElement>(null);
  const [padSize, setPadSize] = useState({ width: 280, height: 185 });
  useLayoutEffect(() => {
    const el = padRef.current;
    if (!el) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      if (el.closest('[data-closing="true"]')) return;
      if (el.closest('[data-morphing="true"]')) {
        frame = requestAnimationFrame(measure);
        return;
      }
      const width = el.clientWidth;
      const height = el.clientHeight;
      if (width > 0 && height > 0) {
        setPadSize((prev) =>
          Math.abs(prev.width - width) < 0.5 && Math.abs(prev.height - height) < 0.5
            ? prev
            : { width, height },
        );
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      return () => cancelAnimationFrame(frame);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);
  function cancelPointer(e: PointerEvent<HTMLDivElement>) {
    if (pointer.current !== e.pointerId) return;
    pointer.current = null;
    setHover(null);
  }
  const n = beat.division;
  const unit = length / n;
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
  const hitLayouts = useMemo(
    () => layoutBeatPad(beat.hits, n, padSize.width, padSize.height),
    [beat.hits, n, padSize.width, padSize.height],
  );
  function headPosition({ tick, drum }: DrumHit) {
    const centre = cx((tick * n) / length);
    const layout = hitLayouts.get(beatPadHitKey(tick, drum));
    const dx = layout?.dx ?? 0;
    const left =
      dx === 0 ? centre : `calc(${centre} ${dx > 0 ? '+' : '-'} ${Math.abs(dx).toFixed(2)}px)`;
    return {
      accent: beatPadAccentTransform(layout?.accent ?? 'above'),
      style: {
        left,
        top: cy(drum),
        width: layout ? `${layout.width.toFixed(2)}px` : undefined,
      },
    };
  }
  return (
    <div className={styles.padGrid}>
      <div className={styles.lanes} aria-hidden="true">
        {LANE_ANCHORS.map((lane) => {
          const lit = hover
            ? lane.drums.includes(hover.drum)
            : lane.drums.some((d) => activeDrums.has(d));
          return (
            <span
              key={lane.label}
              className={styles.laneTag}
              data-lit={lit || undefined}
              style={{ top: ((lane.y + 1.75) / 7) * 100 + '%' }}
            >
              {lane.label}
            </span>
          );
        })}
      </div>
      <div className={styles.padCol}>
        <div
          ref={padRef}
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
          {empty && !hover && <span className={styles.padPlaceholder}>Tap stave or kit</span>}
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
          {Array.from({ length: n }, (_, i) => {
            const hasHits = beat.hits.some((h) => h.tick === i * unit);
            const lit = (hover?.step ?? step) === i;
            return (
              <button
                type="button"
                key={i}
                aria-label={`Beat ${index + 1} step ${i + 1} · ${count(index, i, n, length === 72)}`}
                aria-pressed={step === i}
                data-lit={lit || undefined}
                onClick={() => (locked ? onHit({ step: i, drum: locked }) : onStep(i))}
              >
                <span>{count(index, i, n, length === 72)}</span>
                {hasHits && <span className={styles.stepPip} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      </div>
      {rail}
    </div>
  );
}

/** Shared-stave ribbon row: five borderless instruments arranged along one continuous 5-line stave. */
function RibbonRow({
  drums,
  locked,
  selectedDrum,
  activeDrums,
  onPick,
}: {
  drums: readonly Drum[];
  locked: boolean;
  selectedDrum: Drum;
  activeDrums: ReadonlySet<Drum>;
  onPick: (drum: Drum) => void;
}) {
  return (
    <div className={styles.ribbon}>
      <span className={styles.ribbonLines} aria-hidden="true">
        {[0, 1, 2, 3, 4].map((line) => (
          <span key={line} style={{ top: ((12 + line * 6) / RIBBON_VIEWBOX_HEIGHT) * 100 + '%' }} />
        ))}
      </span>
      {drums.map((d) => {
        const pressed = locked ? d === selectedDrum : activeDrums.has(d);
        const py = 12 + KIT[d].y * 6;
        return (
          <button
            type="button"
            key={d}
            className={styles.kitDrum}
            data-fam={drumFamily(d)}
            data-fundamental={FUNDAMENTAL.has(d) || undefined}
            aria-pressed={pressed}
            onClick={() => onPick(d)}
          >
            <span className={styles.noteStage} aria-hidden="true">
              <svg className={styles.ribbonNote} viewBox={`-18 0 36 ${RIBBON_VIEWBOX_HEIGHT}`}>
                {d === 'crash' && (
                  <line
                    x1="-10"
                    y1={py}
                    x2="10"
                    y2={py}
                    stroke="currentColor"
                    strokeOpacity="0.75"
                    strokeWidth="1.3"
                  />
                )}
                <path
                  className={styles.ribbonNotePath}
                  transform={`translate(0 ${py}) scale(.86)`}
                  fill="currentColor"
                  d={symbols[KIT[d].head]}
                />
              </svg>
            </span>
            <span className={styles.drumName}>{KIT[d].name}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Side-docked 2×5 pitch-ordered drum kit beside BeatPad. */
function SideKit({
  locked,
  selectedDrum,
  activeDrums,
  onPick,
}: {
  locked: boolean;
  selectedDrum: Drum;
  activeDrums: ReadonlySet<Drum>;
  onPick: (drum: Drum) => void;
}) {
  return (
    <div className={styles.sideKit} role="group" aria-label="Drum kit">
      {SIDE_KIT_DRUMS.map((d) => {
        const pressed = locked ? d === selectedDrum : activeDrums.has(d);
        return (
          <button
            type="button"
            key={d}
            className={styles.sideDrum}
            data-fam={drumFamily(d)}
            data-fundamental={FUNDAMENTAL.has(d) || undefined}
            aria-pressed={pressed}
            onClick={() => onPick(d)}
          >
            <span className={styles.sideHead} aria-hidden="true">
              <MiniNotehead drum={d} />
            </span>
            <span className={styles.drumName}>{KIT[d].name}</span>
          </button>
        );
      })}
    </div>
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
  // DrumEditor only mounts client-side inside an opened dialog, so lazy browser reads are hydration-safe.
  const [kitSide, setKitSide] = useState(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem(KIT_MODE_KEY) === 'side';
    } catch {
      return false;
    }
  });
  const [landscape, setLandscape] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(LANDSCAPE_QUERY).matches : false,
  );
  const selectedGrid = useRef<HTMLButtonElement>(null);
  const undoBtn = useRef<HTMLButtonElement>(null);
  const redoBtn = useRef<HTMLButtonElement>(null);
  const lockBtn = useRef<HTMLButtonElement>(null);
  const clearBtn = useRef<HTMLButtonElement>(null);
  const kitToggleBtn = useRef<HTMLButtonElement>(null);
  const barTabs = useRef<(HTMLButtonElement | null)[]>([]);
  const beatBtns = useRef<(HTMLButtonElement | null)[]>([]);
  const focusFrame = useRef<number | null>(null);
  const controls = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const mq = window.matchMedia(LANDSCAPE_QUERY);
    const update = () => {
      const root = controls.current;
      const activeEl =
        document.activeElement instanceof HTMLElement && root?.contains(document.activeElement)
          ? document.activeElement
          : null;
      const prevLabel = activeEl?.getAttribute('aria-label') ?? null;
      const prevText = activeEl?.textContent?.trim() ?? '';
      setLandscape(mq.matches);
      if (activeEl) {
        if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
        focusFrame.current = requestAnimationFrame(() => {
          focusFrame.current = null;
          if (activeEl.isConnected) return;
          const buttons = [
            ...(controls.current?.querySelectorAll<HTMLButtonElement>('button') ?? []),
          ];
          const match = buttons.find(
            (b) =>
              !b.disabled &&
              (prevLabel
                ? b.getAttribute('aria-label') === prevLabel
                : Boolean(prevText) && b.textContent?.trim() === prevText),
          );
          const fallbackTarget =
            clearBtn.current && !clearBtn.current.disabled
              ? clearBtn.current
              : selectedGrid.current;
          const target = match ?? fallbackTarget;
          if (target?.isConnected && !target.closest('[data-closing]')) {
            target.focus({ preventScroll: true });
          }
        });
      }
    };
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  const sideMode = kitSide && !landscape;
  function toggleKitSide() {
    const next = !kitSide;
    setKitSide(next);
    try {
      window.localStorage.setItem(KIT_MODE_KEY, next ? 'side' : 'bottom');
    } catch {
      // Ignore storage failures in private browsing.
    }
  }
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
  const activeDrums = new Set(active.map((h) => h.drum));
  const barLayout = useMemo(() => computeBarLayout(bar, sheet.meter), [bar, sheet.meter]);
  const group = sheet.meter === '5/8' ? '2+3' : sheet.meter === '7/8' ? '2+2+3' : '';
  const gridName = (n: number) =>
    length === 72 ? (n === 2 ? 'Duplet' : n === 3 ? '1/8' : '1/16') : GRIDS[n];

  useEffect(() => {
    if (confirmDiscard && focusFrame.current !== null) {
      cancelAnimationFrame(focusFrame.current);
      focusFrame.current = null;
    }
  }, [confirmDiscard]);
  useEffect(
    () => () => {
      if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
    },
    [],
  );

  function focusSoon(target: () => HTMLElement | null | undefined) {
    if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
    focusFrame.current = requestAnimationFrame(() => {
      focusFrame.current = null;
      const el = target();
      if (el?.isConnected && !el.closest('[data-closing]')) el.focus({ preventScroll: true });
    });
  }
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
  function undo(redo = false, moveFocus = false) {
    const source = redo ? future : past;
    const previous = source.at(-1);
    if (!previous) return;
    const willEmpty = source.length === 1;
    setPast(redo ? [...past, draft] : past.slice(0, -1));
    setFuture(redo ? future.slice(0, -1) : [...future, draft]);
    select(previous);
    if (moveFocus && willEmpty) {
      focusSoon(() => (redo ? undoBtn.current : redoBtn.current));
    }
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
    const targetBar = barIndex + 1;
    const willMax = sheet.bars.length + 1 === MAX_BARS;
    edit((next) => {
      next.sheet.bars.splice(++next.bar, 0, copy ? structuredClone(bar) : emptyBar(sheet.meter));
      next.beat = next.step = 0;
    });
    if (willMax) focusSoon(() => barTabs.current[targetBar]);
  }
  function removeBar() {
    const targetBar = Math.min(barIndex, sheet.bars.length - 2);
    const willSingle = sheet.bars.length - 1 === 1;
    edit((next) => {
      next.sheet.bars.splice(barIndex, 1);
      next.bar = Math.min(next.bar, next.sheet.bars.length - 1);
      next.beat = next.step = 0;
    });
    if (willSingle) focusSoon(() => barTabs.current[targetBar]);
  }
  function repeat() {
    const to = beatIndex + 1;
    if (lengths[to] !== length) return;
    const willDisable = lengths[to + 1] !== length;
    edit((next) => {
      next.sheet.bars[barIndex][to] = structuredClone(beat);
      next.beat = to;
      next.step = 0;
    });
    if (willDisable) focusSoon(() => beatBtns.current[to]);
  }
  function pickKitDrum(d: Drum) {
    if (locked) {
      setNotice('');
      setDrum(d);
    } else hit({ step, drum: d });
  }

  const fallback = `${sheet.bars.length}-bar ${sheet.meter} groove`;
  const statusTone = notice ? 'alert' : locked ? 'locked' : undefined;
  const statusText =
    notice ||
    (locked
      ? `${KIT[drum].name} locked · tap counts`
      : sourceMeter && sheet.meter !== sourceMeter
        ? `Chart in ${sourceMeter} · example in ${sheet.meter}`
        : group
          ? `Grouped ${group}`
          : '');
  const barEmpty = bar.every((b) => !b.hits.length);
  const clearBeatBtn = (
    <button
      ref={clearBtn}
      type="button"
      className={styles.railBtn}
      aria-label="Clear beat"
      title="Clear beat"
      disabled={!beat.hits.length}
      onClick={() => {
        edit((_, b) => {
          b.hits = [];
        });
        focusSoon(() => selectedGrid.current);
      }}
    >
      <Eraser size={15} />
    </button>
  );
  const kitDockToggleBtn = (
    <button
      ref={kitToggleBtn}
      type="button"
      className={`${styles.railBtn} ${styles.dockToggle}`}
      aria-label="Kit beside stave"
      title={sideMode ? 'Move kit below stave' : 'Move kit beside stave'}
      aria-pressed={sideMode}
      onClick={() => {
        toggleKitSide();
        focusSoon(() => kitToggleBtn.current);
      }}
    >
      {sideMode ? <PanelBottom size={15} /> : <PanelRight size={15} />}
    </button>
  );
  const repeatBeatBtn = (
    <button
      type="button"
      className={`${styles.railBtn} ${styles.repeatBtn}`}
      aria-label="Repeat beat"
      title="Repeat beat"
      disabled={!beat.hits.length || lengths[beatIndex + 1] !== length}
      onClick={repeat}
    >
      <Repeat2 size={15} />
    </button>
  );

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
              ref={undoBtn}
              type="button"
              className={styles.tool}
              aria-label="Undo hit or change"
              disabled={!past.length}
              onClick={() => undo(false, true)}
            >
              <Undo2 size={17} />
            </button>
            <button
              ref={redoBtn}
              type="button"
              className={styles.tool}
              aria-label="Redo hit or change"
              disabled={!future.length}
              onClick={() => undo(true, true)}
            >
              <Redo2 size={17} />
            </button>
            <span className={styles.space} />
            {moreBelow && (
              <button
                type="button"
                className={styles.tool}
                aria-label="Show remaining drum controls"
                onClick={() => {
                  const scroller = controls.current?.closest<HTMLElement>('.pill-sheet-body');
                  scroller?.scrollTo({ top: scroller.scrollHeight });
                  focusSoon(() =>
                    controls.current?.querySelector<HTMLElement>(
                      '[role="group"][aria-label="Drum kit"] button',
                    ),
                  );
                }}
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
        <div className={styles.body} ref={controls} data-kit-side={sideMode || undefined}>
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
                const changed = lengths.findIndex((len, i) => len !== sizes[i]);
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

          <div className={styles.barStrip} data-count={sheet.bars.length}>
            <div className={styles.barTabs} role="group" aria-label="Bars">
              {sheet.bars.map((_, i) => (
                <button
                  ref={(el) => {
                    barTabs.current[i] = el;
                  }}
                  type="button"
                  key={i}
                  className={styles.barTab}
                  aria-pressed={barIndex === i}
                  onClick={() => select({ bar: i, beat: 0, step: 0 })}
                >
                  Bar {i + 1}
                </button>
              ))}
              <button
                type="button"
                className={styles.barIcon}
                aria-label="Add bar"
                title="Add bar"
                disabled={sheet.bars.length === MAX_BARS}
                onClick={() => addBar(false)}
              >
                <Plus size={16} />
              </button>
            </div>
            <div className={styles.barOps}>
              <button
                type="button"
                className={styles.fillChip}
                data-fam={drumFamily(drum)}
                onClick={fill}
                aria-label={`Fill bar · ${KIT[drum].name}`}
                title={`Fill bar with ${KIT[drum].name}`}
              >
                <span className={styles.famDot} aria-hidden="true" />
                <span>Fill</span>
              </button>
              <button
                type="button"
                className={styles.barIcon}
                aria-label="Duplicate bar"
                title="Duplicate bar"
                disabled={sheet.bars.length === MAX_BARS}
                onClick={() => addBar(true)}
              >
                <Copy size={15} />
              </button>
              <button
                type="button"
                className={styles.barIcon}
                aria-label="Remove bar"
                title="Remove bar"
                disabled={sheet.bars.length === 1}
                onClick={removeBar}
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>

          <div className={styles.preview}>
            <span className="sr-only" aria-live="polite">
              Bar {barIndex + 1}, beat {beatIndex + 1}, {describeBeat(beat, length)}
            </span>
            <div
              className={styles.scoreStage}
              style={
                {
                  '--stave-ar': barLayout.viewBoxWidth / barLayout.viewBoxHeight,
                } as CSSProperties
              }
            >
              <DrumBar
                bar={bar}
                meter={sheet.meter}
                layout={barLayout}
                active={beatIndex}
                selectBeat={(i) => select({ beat: i, step: 0 })}
              />
              <div className={styles.beats} role="group" aria-label="Select beat">
                {bar.map((item, i) => {
                  const box = barLayout.boxes[i];
                  return (
                    <button
                      ref={(el) => {
                        beatBtns.current[i] = el;
                      }}
                      type="button"
                      key={i}
                      style={{
                        left: `${(box.left / barLayout.viewBoxWidth) * 100}%`,
                        width: `${(box.width / barLayout.viewBoxWidth) * 100}%`,
                      }}
                      aria-label={`Beat ${i + 1}`}
                      aria-pressed={beatIndex === i}
                      onClick={() => select({ beat: i, step: 0 })}
                    >
                      <span>{i + 1}</span>
                      {item.hits.length > 0 && (
                        <span className={styles.beatDot} aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className={styles.toolbar}>
            <div className={styles.rhythm} role="group" aria-label="Subdivision">
              {divisions(length).map((n) => {
                const label = gridName(n);
                return (
                  <button
                    key={n}
                    type="button"
                    aria-label={label}
                    title={label}
                    aria-pressed={beat.division === n}
                    ref={beat.division === n ? selectedGrid : undefined}
                    onClick={() => grid(n)}
                  >
                    <RhythmGlyph division={n} compound={length === 72} />
                  </button>
                );
              })}
            </div>
            <span className={styles.vdiv} aria-hidden="true" />
            <div className={styles.marks} role="group" aria-label="Articulation for new hits">
              {MARKS.map((m) => {
                const label = m[0].toUpperCase() + m.slice(1);
                return (
                  <button
                    type="button"
                    key={m}
                    aria-label={label}
                    title={label}
                    aria-pressed={mark === m}
                    onClick={() => {
                      setNotice('');
                      setMark(mark === m ? undefined : m);
                    }}
                  >
                    <MarkGlyph mark={m} />
                  </button>
                );
              })}
              <span className={styles.vdivSmall} aria-hidden="true" />
              <button
                ref={lockBtn}
                type="button"
                className={styles.lockTool}
                data-fam={drumFamily(drum)}
                aria-pressed={locked}
                aria-label={`Lock instrument · ${KIT[drum].name}`}
                title={locked ? `Unlock ${KIT[drum].name}` : `Lock ${KIT[drum].name} to tap counts`}
                onClick={() => {
                  setNotice('');
                  setLocked(!locked);
                }}
              >
                {locked ? <LockKeyhole size={13} /> : <Unlock size={13} />}
                <span className={styles.lockHead} aria-hidden="true">
                  <MiniNotehead drum={drum} />
                </span>
              </button>
            </div>
          </div>

          <div className={styles.padZone}>
            <div
              role="status"
              className={styles.statusChip}
              data-tone={statusTone}
              data-empty={!statusText || undefined}
            >
              {statusText}
            </div>
            <BeatPad
              beat={beat}
              index={beatIndex}
              length={length}
              step={step}
              locked={locked ? drum : undefined}
              empty={barEmpty && !statusText}
              activeDrums={activeDrums}
              onStep={(nextStep) => select({ step: nextStep })}
              onHit={hit}
              rail={
                sideMode ? (
                  <div className={styles.sideCol}>
                    <SideKit
                      locked={locked}
                      selectedDrum={drum}
                      activeDrums={activeDrums}
                      onPick={pickKitDrum}
                    />
                    <div className={styles.sideActions}>
                      {clearBeatBtn}
                      {kitDockToggleBtn}
                      {repeatBeatBtn}
                    </div>
                  </div>
                ) : (
                  <div className={styles.padRail}>
                    {clearBeatBtn}
                    {!landscape && kitDockToggleBtn}
                    {repeatBeatBtn}
                  </div>
                )
              }
            />
          </div>

          {!sideMode && (
            <div className={styles.kit} role="group" aria-label="Drum kit">
              <RibbonRow
                drums={ROW_CYMBALS}
                locked={locked}
                selectedDrum={drum}
                activeDrums={activeDrums}
                onPick={pickKitDrum}
              />
              <RibbonRow
                drums={ROW_SHELLS}
                locked={locked}
                selectedDrum={drum}
                activeDrums={activeDrums}
                onPick={pickKitDrum}
              />
            </div>
          )}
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
