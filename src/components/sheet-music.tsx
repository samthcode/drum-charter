'use client';

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import {
  Eye,
  EyeOff,
  Library as LibraryIcon,
  Music2,
  Pencil,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { DrumEditor } from './drum-editor';
import {
  clampSheetMusicScale,
  DEFAULT_SHEET_MUSIC_SCALE,
  describeScore,
  METRES,
  musicCopy,
  newDrumSheet,
  saveMusic,
  scoreMeta,
  scoreName,
  SHEET_MUSIC_SCALE_MAX,
  SHEET_MUSIC_SCALE_MIN,
  SHEET_MUSIC_SCALE_STEP,
  supportedMeter,
  type DrumSheet,
} from '@/lib/drums';
import { pluralize } from '@/lib/format';
import type { Library, LyricCue } from '@/lib/model-core';
import { useScoreLabels, useScoreList } from './score-list';
import { DrumKey, DrumScore } from './drum-stave';
import { PillHeroButton, PillIconCell } from './pill-dock';
import { PillSheet, type PillSheetHandle } from './ui';
import { useWorkspace, useWorkspaceActions } from './workspace';
import styles from './sheet-music.module.css';

const HOLD_MS = 450;
const HOLD_SLOP_PX = 10;

const MusicScale = createContext(1);
const DefaultMusicScale = createContext(DEFAULT_SHEET_MUSIC_SCALE);

type SpecimenConfig = { scale: number; musicScale: number; hidden?: boolean };
const SpecimenMusic = createContext<SpecimenConfig | null>(null);

type ScalingController = {
  activeId: string | null;
  start?: (sheet: DrumSheet) => void;
  select?: (sheet: DrumSheet) => void;
  setScale?: (sheet: DrumSheet, next: number | undefined, remember?: boolean) => void;
};
const MusicScaling = createContext<ScalingController>({ activeId: null });

// Keep the host chart mounted through an external view change or deletion.
// Only the reader is held. All saves still target the latest workspace.
export const HoldChart = createContext<((library: Library | null) => void) | null>(null);
function useHoldChart() {
  const hold = useContext(HoldChart);
  const { getLibrary } = useWorkspaceActions();
  useLayoutEffect(() => {
    if (!hold) return;
    hold(getLibrary());
    return () => hold(null);
  }, [hold, getLibrary]);
}
const OpenMusic = createContext<((sheet: DrumSheet) => void) | null | undefined>(undefined);

export function DrumPreview({
  sheet,
  sourceMeter,
  onClose,
  onEdit,
  onVisibility,
  onScale,
  onDelete,
}: {
  sheet: DrumSheet;
  sourceMeter?: string;
  onClose: () => void;
  onEdit?: (sheet: DrumSheet) => void;
  onVisibility?: () => void;
  onScale?: () => void;
  onDelete?: () => void;
}) {
  const description = useId();
  useHoldChart();
  const [editing, setEditing] = useState(false);
  const transitioning = useRef(false);
  const modal = useRef<PillSheetHandle>(null);
  if (editing && onEdit)
    return (
      <DrumEditor
        initial={sheet}
        sourceMeter={sourceMeter}
        onSave={onEdit}
        onClose={onClose}
        fromPreview
      />
    );
  return (
    <PillSheet
      className={styles.preview}
      sheetRef={modal}
      title={scoreName(sheet)}
      subtitle={scoreMeta(sheet)}
      initialFocus=".pill-sheet-dismiss"
      onClose={() => {
        if (transitioning.current) flushSync(() => setEditing(true));
        else onClose();
      }}
      actions={
        onEdit ? (
          <>
            {onDelete && (
              <button
                type="button"
                className={styles.action}
                onClick={() => modal.current?.close({ onAfterClose: onDelete })}
              >
                <Trash2 size={15} /> Delete
              </button>
            )}
            {onScale && !sheet.hidden && (
              <button
                type="button"
                className={styles.action}
                aria-label={
                  sheet.scale !== undefined
                    ? `Scale inline sheet (${sheet.scale}%)`
                    : 'Scale inline sheet'
                }
                onClick={() => modal.current?.close({ bump: false, onAfterClose: onScale })}
              >
                <SlidersHorizontal size={15} aria-hidden="true" />
                {sheet.scale !== undefined ? `${sheet.scale}%` : 'Size'}
              </button>
            )}
            {onVisibility && (
              <button
                type="button"
                className={styles.action}
                onClick={() => modal.current?.close({ onAfterClose: onVisibility })}
              >
                {sheet.hidden ? <Eye size={16} /> : <EyeOff size={16} />}
                {sheet.hidden ? 'Show inline' : 'Hide this sheet'}
              </button>
            )}
            <PillHeroButton
              onClick={() => {
                transitioning.current = true;
                modal.current?.close({ bump: false, handoff: true });
              }}
            >
              <Pencil size={15} />
              Edit
            </PillHeroButton>
          </>
        ) : (
          <span className={styles.readOnly}>Tap the music to close</span>
        )
      }
    >
      <button
        type="button"
        aria-label="Close preview"
        aria-describedby={description}
        className={styles.full}
        onClick={() => modal.current?.close()}
      >
        <DrumScore sheet={sheet} large id={description} />
      </button>
      <DrumKey />
    </PillSheet>
  );
}

/** Static previews show a count, without nesting buttons inside arrangement links. */
export function MusicSummary({ hidden, children }: { hidden?: boolean; children: ReactNode }) {
  return <OpenMusic value={hidden ? null : undefined}>{children}</OpenMusic>;
}

/** Static stave preview for SettingsSpecimen: renders scaled staves without interactive buttons. */
export function MusicSpecimen({
  scale,
  musicScale,
  hidden,
  children,
}: {
  scale: number;
  musicScale: number;
  hidden?: boolean;
  children: ReactNode;
}) {
  return <SpecimenMusic value={{ scale, musicScale, hidden }}>{children}</SpecimenMusic>;
}

/** One preview shared across chart rows, the section reader and lyric cues. */
export function MusicReader({
  scale,
  defaultMusicScale = DEFAULT_SHEET_MUSIC_SCALE,
  hidden,
  meterForSheet,
  onUpdate,
  scalingId = null,
  onStartScaling,
  onSelectScaling,
  onScaleSheet,
  children,
}: {
  hidden?: boolean;
  scale: number;
  defaultMusicScale?: number;
  meterForSheet: (id: string) => string;
  onUpdate?: (sheet: DrumSheet, original: DrumSheet) => void;
  scalingId?: string | null;
  onStartScaling?: (sheet: DrumSheet) => void;
  onSelectScaling?: (sheet: DrumSheet) => void;
  onScaleSheet?: (sheet: DrumSheet, nextScale: number | undefined, remember?: boolean) => void;
  children: ReactNode;
}) {
  const [sheet, open] = useState<DrumSheet | null>(null);
  const { mutate } = useWorkspace();
  return (
    <OpenMusic value={hidden ? null : open}>
      <MusicScale value={scale}>
        <DefaultMusicScale value={defaultMusicScale}>
          <MusicScaling
            value={{
              activeId: scalingId,
              start: onStartScaling,
              select: onSelectScaling,
              setScale: onScaleSheet,
            }}
          >
            {children}
          </MusicScaling>
        </DefaultMusicScale>
      </MusicScale>
      {sheet && (
        <DrumPreview
          sheet={sheet}
          sourceMeter={meterForSheet(sheet.id)}
          onClose={() => open(null)}
          onScale={onStartScaling ? () => onStartScaling(sheet) : undefined}
          onVisibility={
            onUpdate ? () => onUpdate({ ...sheet, hidden: !sheet.hidden }, sheet) : undefined
          }
          onEdit={
            onUpdate
              ? (next) => {
                  if (JSON.stringify(next) === JSON.stringify(sheet)) return;
                  onUpdate(next, sheet);
                  mutate((lib) => saveMusic(lib, next));
                }
              : undefined
          }
        />
      )}
    </OpenMusic>
  );
}

export function CueMusic({ cue }: { cue?: LyricCue }) {
  if (!cue?.sheets?.length) return null;
  const position =
    cue.placement === 'end' ? 'End of' : cue.placement === 'before' ? 'Before' : 'After';
  return <InlineMusic sheets={cue.sheets} owner={`${position} lyric line ${cue.line + 1}`} />;
}

function InlineScoreButton({
  sheet,
  ariaLabel,
  descriptionId,
  scale,
  defaultMusicScale,
  onOpen,
  scaling,
}: {
  sheet: DrumSheet;
  ariaLabel: string;
  descriptionId: string;
  scale: number;
  defaultMusicScale: number;
  onOpen: (sheet: DrumSheet) => void;
  scaling: ScalingController;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const holdRef = useRef<{ timer: number; x: number; y: number } | null>(null);
  const swallowClickRef = useRef(false);
  const releaseGuard = useRef<(() => void) | null>(null);

  const isScalingMode = Boolean(scaling.activeId);
  const isActive = scaling.activeId === sheet.id && !sheet.hidden;
  const effectiveScale = sheet.scale ?? defaultMusicScale;
  const canScale = Boolean(scaling.start) && !sheet.hidden;

  function cancelHold() {
    if (holdRef.current) window.clearTimeout(holdRef.current.timer);
    holdRef.current = null;
  }

  useEffect(
    () => () => {
      cancelHold();
      releaseGuard.current?.();
    },
    [],
  );

  function guardRelease() {
    releaseGuard.current?.();
    let timer = 0;
    const swallow = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      remove();
    };
    const noSelect = (event: Event) => event.preventDefault();
    const afterRelease = () => {
      window.getSelection()?.removeAllRanges();
      window.clearTimeout(timer);
      timer = window.setTimeout(remove, 400);
    };
    const cap = window.setTimeout(() => remove(), 5000);
    function remove() {
      window.clearTimeout(timer);
      window.clearTimeout(cap);
      window.removeEventListener('touchend', afterRelease, true);
      document.removeEventListener('selectstart', noSelect, true);
      window.removeEventListener('click', swallow, true);
      window.removeEventListener('pointerup', afterRelease, true);
      window.removeEventListener('pointercancel', afterRelease, true);
      if (releaseGuard.current === remove) releaseGuard.current = null;
    }
    document.addEventListener('selectstart', noSelect, true);
    window.addEventListener('click', swallow, true);
    window.addEventListener('pointerup', afterRelease, true);
    window.addEventListener('pointercancel', afterRelease, true);
    window.addEventListener('touchend', afterRelease, true);
    releaseGuard.current = remove;
  }

  function onPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!canScale || isScalingMode || !event.isPrimary) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    cancelHold();
    const x = event.clientX;
    const y = event.clientY;
    const timer = window.setTimeout(() => {
      holdRef.current = null;
      guardRelease();
      scaling.start?.(sheet);
    }, HOLD_MS);
    holdRef.current = { timer, x, y };
  }

  function onPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!holdRef.current) return;
    if (
      Math.hypot(event.clientX - holdRef.current.x, event.clientY - holdRef.current.y) >
      HOLD_SLOP_PX
    ) {
      cancelHold();
    }
  }

  function onContextMenu(event: ReactMouseEvent<HTMLButtonElement>) {
    if (!canScale) return;
    event.preventDefault();
    cancelHold();
    scaling.start?.(sheet);
  }

  function onHandlePointerDown(event: ReactPointerEvent<HTMLSpanElement>) {
    if (!isActive || !scaling.setScale || !event.isPrimary) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    const column = buttonRef.current;
    if (!column) return;
    handle.setPointerCapture(event.pointerId);
    const rect = column.getBoundingClientRect();
    let firstMove = true;
    let lastValue = effectiveScale;

    const move = (ev: PointerEvent) => {
      if (!rect.width) return;
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      const clamped = clampSheetMusicScale(pct);
      if (clamped !== lastValue) {
        lastValue = clamped;
        scaling.setScale?.(sheet, clamped === defaultMusicScale ? undefined : clamped, firstMove);
        firstMove = false;
      }
    };
    const stop = () => {
      swallowClickRef.current = true;
      window.setTimeout(() => {
        swallowClickRef.current = false;
      }, 250);
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  }

  return (
    <button
      ref={buttonRef}
      type="button"
      className={styles.score}
      data-sheet-id={sheet.id}
      data-scaling-mode={isScalingMode && !sheet.hidden ? 'true' : undefined}
      data-scaling-active={isActive ? 'true' : undefined}
      aria-label={
        isScalingMode && !sheet.hidden ? `Select ${scoreName(sheet)} to scale` : ariaLabel
      }
      aria-pressed={isScalingMode && !sheet.hidden ? isActive : undefined}
      aria-describedby={descriptionId}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={cancelHold}
      onPointerCancel={cancelHold}
      onContextMenu={onContextMenu}
      onClick={() => {
        if (swallowClickRef.current) {
          swallowClickRef.current = false;
          return;
        }
        if (isScalingMode && !sheet.hidden) {
          scaling.select?.(sheet);
          return;
        }
        onOpen(sheet);
      }}
    >
      <span className={styles.collapsed} data-hidden={!!sheet.hidden}>
        <Music2 size={14} />
        <span>
          {scoreName(sheet)} · {pluralize(sheet.bars.length, 'bar')}
        </span>
      </span>
      {sheet.hidden ? (
        <span hidden id={descriptionId}>
          {describeScore(sheet)}
        </span>
      ) : (
        <DrumScore
          sheet={sheet}
          scale={scale}
          musicScale={effectiveScale / 100}
          id={descriptionId}
          frameClassName={isActive ? styles.scalingFrame : undefined}
          frameOverlay={
            isActive ? (
              <span
                className={styles.resizeHandle}
                data-scale-handle="true"
                aria-hidden="true"
                onPointerDown={onHandlePointerDown}
              />
            ) : undefined
          }
        />
      )}
    </button>
  );
}

export function InlineMusic({ sheets, owner }: { sheets?: DrumSheet[]; owner: string }) {
  const specimen = useContext(SpecimenMusic);
  const open = useContext(OpenMusic);
  const scale = useContext(MusicScale);
  const defaultMusicScale = useContext(DefaultMusicScale);
  const scaling = useContext(MusicScaling);
  const labels = useScoreLabels(sheets ?? []);
  if (!sheets?.length) return null;
  if (specimen) {
    if (specimen.hidden) return null;
    const visible = sheets.filter((sheet) => !sheet.hidden);
    if (!visible.length) return null;
    return (
      <span className={styles.inline} data-specimen-music="">
        {visible.map((sheet, index) => (
          <span key={sheet.id} className={styles.specimenScore}>
            <DrumScore
              sheet={sheet}
              scale={specimen.scale}
              musicScale={specimen.musicScale}
              id={labels.description(index)}
            />
          </span>
        ))}
      </span>
    );
  }
  if (open === null) return null;
  if (!open)
    return (
      <span className={styles.summary}>
        <Music2 size={13} aria-hidden="true" />
        {pluralize(sheets.length, 'sheet')}
      </span>
    );
  return (
    <span className={styles.inline}>
      {sheets.map((sheet, index) => (
        <InlineScoreButton
          key={sheet.id}
          sheet={sheet}
          ariaLabel={
            'Preview ' +
            labels.label(sheet, index, '· ' + pluralize(sheet.bars.length, 'bar')) +
            ' · ' +
            owner
          }
          descriptionId={labels.description(index)}
          scale={scale}
          defaultMusicScale={defaultMusicScale}
          onOpen={open}
          scaling={scaling}
        />
      ))}
    </span>
  );
}

/** Active PillDock mode bar for live in-place sheet music scaling (R1·P2). */
export function SheetScaleBar({
  sheet,
  defaultScale,
  onScale,
  onCancel,
  onDone,
}: {
  sheet: DrumSheet;
  defaultScale: number;
  onScale: (next: number | undefined, remember?: boolean) => void;
  onCancel: () => void;
  onDone: () => void;
}) {
  const sliderId = useId();
  const sliderRef = useRef<HTMLInputElement>(null);
  const startHistory = useRef(true);
  const effective = sheet.scale ?? defaultScale;
  const fill =
    ((effective - SHEET_MUSIC_SCALE_MIN) / (SHEET_MUSIC_SCALE_MAX - SHEET_MUSIC_SCALE_MIN)) * 100;

  useEffect(() => {
    sliderRef.current?.focus({ preventScroll: true });
  }, [sheet.id]);

  return (
    <>
      <PillIconCell label="Cancel sheet scaling" divided={false} tight onClick={onCancel}>
        <X size={18} aria-hidden="true" />
      </PillIconCell>
      <div className={styles.dockSlider} style={{ '--range-fill': `${fill}%` } as CSSProperties}>
        <div className={styles.dockSliderMeta}>
          <label htmlFor={sliderId}>{scoreName(sheet)}</label>
          <output htmlFor={sliderId}>
            {sheet.scale === undefined ? `${effective}%` : `${effective}%`}
          </output>
        </div>
        <input
          ref={sliderRef}
          id={sliderId}
          type="range"
          min={SHEET_MUSIC_SCALE_MIN}
          max={SHEET_MUSIC_SCALE_MAX}
          step={SHEET_MUSIC_SCALE_STEP}
          value={effective}
          aria-valuetext={
            sheet.scale === undefined ? `${effective} percent, default` : `${effective} percent`
          }
          onPointerDown={() => {
            startHistory.current = true;
          }}
          onKeyDown={(event) => {
            if (!event.repeat) startHistory.current = true;
          }}
          onChange={(event) => {
            const next = Number(event.target.value);
            onScale(next === defaultScale ? undefined : next, startHistory.current);
            startHistory.current = false;
          }}
        />
      </div>
      <PillHeroButton onClick={onDone}>Done</PillHeroButton>
    </>
  );
}

/** Inset shelf strip above PillDock while scaling inline sheet music. */
export function SheetScaleShelf({
  sheet,
  defaultScale,
  multipleSheets,
  onReset,
}: {
  sheet: DrumSheet;
  defaultScale: number;
  multipleSheets: boolean;
  onReset: () => void;
}) {
  const customised = sheet.scale !== undefined;
  return (
    <div className={styles.scaleShelf}>
      <span className={styles.scaleShelfHint}>
        {multipleSheets ? 'Tap another sheet' : 'Drag edge or slide'}
      </span>
      {customised ? (
        <button type="button" className={styles.resetChip} onClick={onReset}>
          Default ({defaultScale}%)
        </button>
      ) : (
        <span className={styles.defaultTag}>Default</span>
      )}
    </div>
  );
}

function ExampleMeter({
  meter,
  onClose,
  onPick,
}: {
  meter: string;
  onClose: () => void;
  onPick: (meter: string) => void;
}) {
  const modal = useRef<PillSheetHandle>(null);
  return (
    <PillSheet
      title="Choose a time signature"
      subtitle={`The chart’s ${meter} isn’t available for drum scores. Choose a metre for this example only.`}
      initialFocus=".pill-sheet-dismiss"
      sheetRef={modal}
      onClose={onClose}
      actions={<span className={styles.readOnly}>The chart stays in {meter}</span>}
    >
      {METRES.map((choice) => (
        <button
          key={choice}
          type="button"
          className={styles.pick}
          onClick={() => modal.current?.close({ onAfterClose: () => onPick(choice) })}
        >
          {choice}
        </button>
      ))}
    </PillSheet>
  );
}

function MusicPicker({
  sheets,
  onPick,
  onClose,
}: {
  sheets: DrumSheet[];
  onPick: (sheet: DrumSheet) => void;
  onClose: () => void;
}) {
  const modal = useRef<PillSheetHandle>(null);
  const [query, setQuery] = useState('');
  const { visible: matches, more } = useScoreList(sheets, query);
  const labels = useScoreLabels(sheets);
  return (
    <PillSheet
      title="From Sheet Music"
      actions={<span className={styles.readOnly}>Tap a score to insert a copy</span>}
      subtitle="The original stays in Sheet Music."
      sheetRef={modal}
      initialFocus=".pill-sheet-dismiss"
      onClose={onClose}
    >
      <input
        aria-label="Search sheet music"
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search by name or metre"
      />
      {matches.map((s, index) => (
        <button
          type="button"
          className={styles.pick}
          key={s.id}
          aria-label={'Insert ' + labels.label(s, index)}
          aria-describedby={labels.description(index)}
          onClick={() => modal.current?.close({ onAfterClose: () => onPick(musicCopy(s)) })}
        >
          <span>
            <strong>{scoreName(s)}</strong> <small>{scoreMeta(s)}</small>
          </span>
          <DrumScore sheet={s} id={labels.description(index)} />
        </button>
      ))}
      {more}
      {!matches.length && <p className="muted">No matching scores</p>}
    </PillSheet>
  );
}

/** Embedded in the parent form. Music is saved independently on Insert, the placement on Save. */
export function SheetAttachments({
  sheets,
  onChange,
  meter,
}: {
  sheets: DrumSheet[];
  onChange: (next: DrumSheet[]) => void;
  meter: string;
}) {
  const { library, mutate } = useWorkspace();
  useHoldChart();
  const [draft, setDraft] = useState<DrumSheet | null>(null);
  const [picking, setPicking] = useState(false);
  const [choosingMeter, setChoosingMeter] = useState(false);
  const saved = library.sheetMusic ?? [];
  const labels = useScoreLabels(sheets);
  const container = useRef<HTMLDivElement>(null);
  const reveal = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!reveal.current || draft || picking) return;
    const button = container.current?.querySelector<HTMLButtonElement>(
      `[data-attachment="${reveal.current}"]`,
    );
    reveal.current = null;
    if (!button) return;
    button.focus({ preventScroll: true });
    // Wait for the thumbnail to wrap at its measured width. Only the form
    // should scroll, leaving the underlying chart in its reading position.
    const frame = requestAnimationFrame(() => {
      const body = button.closest<HTMLElement>('.pill-sheet-body');
      if (!body) return;
      const viewport = body.getBoundingClientRect();
      const item = button.getBoundingClientRect();
      if (item.bottom > viewport.bottom || item.top < viewport.top) {
        body.scrollTop += item.top - viewport.top - 8;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [draft, picking, sheets]);
  function insert(sheet: DrumSheet) {
    reveal.current = sheet.id;
    onChange([...sheets, sheet]);
  }
  const existing = draft && sheets.some((s) => s.id === draft.id);
  function save(next: DrumSheet) {
    if (!existing || JSON.stringify(next) !== JSON.stringify(draft))
      mutate((lib) => saveMusic(lib, next));
    if (existing) onChange(sheets.map((s) => (s.id === next.id ? next : s)));
    else insert(next);
  }
  return (
    <div className={styles.attachments} ref={container}>
      <div className={styles.tools}>
        <button
          type="button"
          className={styles.action}
          onClick={() => {
            if (meter && !supportedMeter(meter)) setChoosingMeter(true);
            else setDraft(newDrumSheet(meter));
          }}
        >
          <Plus size={15} />
          Add sheet music
        </button>
        {saved.length > 0 && (
          <button type="button" className={styles.action} onClick={() => setPicking(true)}>
            <LibraryIcon size={14} />
            From Sheet Music
          </button>
        )}
      </div>
      {sheets.map((sheet, index) => (
        <div key={sheet.id} className={styles.item}>
          <button
            type="button"
            className={styles.pick}
            data-attachment={sheet.id}
            aria-label={'Edit ' + labels.label(sheet, index)}
            aria-describedby={labels.description(index)}
            onClick={() => setDraft(sheet)}
          >
            <span>
              <strong>{scoreName(sheet)}</strong> <small>{scoreMeta(sheet)}</small>
            </span>
            <DrumScore sheet={sheet} id={labels.description(index)} />
          </button>
          <button
            type="button"
            className={styles.action}
            aria-label={`${sheet.hidden ? 'Show inline' : 'Hide this sheet'} · ${index + 1} · ${scoreName(sheet)}`}
            onClick={() =>
              onChange(sheets.map((s) => (s === sheet ? { ...s, hidden: !s.hidden } : s)))
            }
          >
            {sheet.hidden ? <Eye size={16} /> : <EyeOff size={16} />}
          </button>
          <button
            type="button"
            className={styles.action}
            aria-label={'Remove ' + labels.label(sheet, index)}
            aria-describedby={labels.description(index)}
            onClick={() => onChange(sheets.filter((s) => s !== sheet))}
          >
            <Trash2 size={15} />
          </button>
        </div>
      ))}
      {(draft || picking || choosingMeter) &&
        createPortal(
          <>
            {choosingMeter && (
              <ExampleMeter
                meter={meter}
                onClose={() => setChoosingMeter(false)}
                onPick={(selected) => setDraft(newDrumSheet(selected))}
              />
            )}
            {draft && (
              <DrumEditor
                initial={draft}
                insert={!existing}
                sourceMeter={meter}
                onSave={save}
                onClose={() => setDraft(null)}
              />
            )}
            {picking && (
              <MusicPicker sheets={saved} onPick={insert} onClose={() => setPicking(false)} />
            )}
          </>,
          document.querySelector('.app-shell') ?? document.body,
        )}
    </div>
  );
}

/** Clearing a chart removes placements. The independent scores stay in Sheet Music. */
export function useMusicWarning() {
  const [warning, setWarning] = useState<{
    count: number;
    label: string;
    proceed: () => void;
  } | null>(null);
  const modal = useRef<PillSheetHandle>(null);
  function warn(count: number, label: string, proceed: () => void) {
    if (count) setWarning({ count, label, proceed });
    else proceed();
  }
  const confirmation = warning && (
    <PillSheet
      sheetRef={modal}
      title={warning.label + '?'}
      initialFocus=".pill-sheet-dismiss"
      closeLabel="Cancel"
      onClose={() => setWarning(null)}
      actions={
        <PillHeroButton onClick={() => modal.current?.close({ onAfterClose: warning.proceed })}>
          {warning.label}
        </PillHeroButton>
      }
    >
      <p>
        This removes {pluralize(warning.count, 'sheet')} from the chart. Your scores stay in Sheet
        Music.
      </p>
    </PillSheet>
  );
  return { warn, confirmation };
}
