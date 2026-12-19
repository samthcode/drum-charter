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
  Printer,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type { ActionMenuItem } from './action-menu';
import { AppLink } from './app-link';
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
  scoreRange,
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
import { useHoldPress } from './use-hold-press';
import { useWorkspace, useWorkspaceActions } from './workspace';
import styles from './sheet-music.module.css';

const MusicScale = createContext(1);
const DefaultMusicScale = createContext(DEFAULT_SHEET_MUSIC_SCALE);

type SpecimenConfig = { scale: number; musicScale: number; hidden?: boolean };
const SpecimenMusic = createContext<SpecimenConfig | null>(null);

type ScalingController = {
  activeId: string | null;
  start?: (sheet: DrumSheet) => void;
  select?: (sheet: DrumSheet) => void;
  setScale?: (sheet: DrumSheet, next: number | undefined) => void;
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
  libraryActions,
}: {
  sheet: DrumSheet;
  sourceMeter?: string;
  onClose: () => void;
  onEdit?: (sheet: DrumSheet) => void;
  onVisibility?: () => void;
  onScale?: () => void;
  libraryActions?: ActionMenuItem[];
}) {
  const description = useId();
  useHoldChart();
  const [editing, setEditing] = useState<number | null>(null);
  const transitioning = useRef(false);
  const firstBar = useRef(0);
  function editBar(index: number) {
    firstBar.current = index;
    transitioning.current = true;
    modal.current?.close({ swap: true });
  }
  const modal = useRef<PillSheetHandle>(null);
  if (editing !== null && onEdit)
    return (
      <DrumEditor
        initial={sheet}
        initialBar={editing}
        sourceMeter={sourceMeter}
        onSave={onEdit}
        onClose={onClose}
      />
    );
  return (
    <PillSheet
      className={libraryActions ? `${styles.preview} ${styles.libraryPreview}` : styles.preview}
      sheetRef={modal}
      title={scoreName(sheet)}
      subtitle={scoreMeta(sheet)}
      initialFocus=".pill-sheet-dismiss"
      onClose={() => {
        if (transitioning.current) flushSync(() => setEditing(firstBar.current));
        else onClose();
      }}
      actions={
        onEdit ? (
          <>
            {libraryActions && (
              <>
                <AppLink
                  href={`/sheet-music/${sheet.id}/export`}
                  className={styles.action}
                  aria-label="Print / Export"
                  title="Print / Export"
                >
                  <Printer size={17} aria-hidden="true" />
                  <span>Print / Export</span>
                </AppLink>
                {libraryActions.map(({ label, icon, onClick, destructive, opensSheet }) => (
                  <button
                    key={label}
                    type="button"
                    className={styles.action}
                    aria-label={label}
                    title={label}
                    data-destructive={destructive || undefined}
                    onClick={() =>
                      modal.current?.close({ swap: opensSheet, onAfterClose: onClick })
                    }
                  >
                    {icon}
                    <span>{label}</span>
                  </button>
                ))}
              </>
            )}
            {onScale && !sheet.hidden && (
              <button
                type="button"
                className={styles.action}
                aria-label={
                  sheet.scale !== undefined
                    ? `Size ${sheet.scale}% — scale inline sheet`
                    : 'Size — scale inline sheet'
                }
                onClick={() => modal.current?.close({ bump: false, onAfterClose: onScale })}
              >
                <SlidersHorizontal size={15} aria-hidden="true" />
                <span>Size</span>
                {sheet.scale !== undefined && (
                  <span className={styles.actionMeta}>{sheet.scale}%</span>
                )}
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
            <PillHeroButton onClick={() => editBar(0)}>
              <Pencil size={15} />
              Edit
            </PillHeroButton>
          </>
        ) : (
          <span className={styles.readOnly}>Tap the music to close</span>
        )
      }
    >
      {onEdit ? (
        <DrumScore sheet={sheet} large onBar={editBar} />
      ) : (
        <button
          type="button"
          aria-label="Close preview"
          aria-describedby={description}
          className={styles.full}
          onClick={() => modal.current?.close()}
        >
          <DrumScore sheet={sheet} large id={description} />
        </button>
      )}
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
  onScaleSheet?: (sheet: DrumSheet, nextScale: number | undefined) => void;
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
  const swallowClickRef = useRef(false);

  const isScalingMode = Boolean(scaling.activeId);
  const isActive = scaling.activeId === sheet.id && !sheet.hidden;
  const effectiveScale = sheet.scale ?? defaultMusicScale;
  const canScale = Boolean(scaling.start) && !sheet.hidden;

  const { handlers: holdHandlers } = useHoldPress({
    enabled: canScale && !isScalingMode,
    onTrigger: () => scaling.start?.(sheet),
    onContextTrigger: canScale
      ? () => (isScalingMode ? scaling.select?.(sheet) : scaling.start?.(sheet))
      : undefined,
  });

  function onHandlePointerDown(event: ReactPointerEvent<HTMLSpanElement>) {
    if (!isActive || !scaling.setScale || !event.isPrimary) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    const container = handle.closest<HTMLElement>('[role="img"]');
    if (!container) return;
    handle.setPointerCapture(event.pointerId);
    const rect = container.getBoundingClientRect();
    const startX = event.clientX;
    const startScale = effectiveScale;
    let lastValue = effectiveScale;

    const move = (ev: PointerEvent) => {
      if (!rect.width) return;
      const deltaPct = ((ev.clientX - startX) / rect.width) * 100;
      const clamped = clampSheetMusicScale(startScale + deltaPct);
      if (clamped !== lastValue) {
        lastValue = clamped;
        scaling.setScale?.(sheet, clamped === defaultMusicScale ? undefined : clamped);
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
      {...holdHandlers}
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
      <span className={styles.summary} data-specimen-music="">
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
  onScale: (next: number | undefined) => void;
  onCancel: () => void;
  onDone: () => void;
}) {
  const sliderId = useId();
  const sliderRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef(onCancel);
  const effective = sheet.scale ?? defaultScale;
  const fill =
    ((effective - SHEET_MUSIC_SCALE_MIN) / (SHEET_MUSIC_SCALE_MAX - SHEET_MUSIC_SCALE_MIN)) * 100;
  const name = scoreName(sheet);

  useEffect(() => {
    cancelRef.current = onCancel;
  }, [onCancel]);

  useEffect(() => {
    sliderRef.current?.focus({ preventScroll: true });
  }, [sheet.id]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('dialog[open]')) return;
      event.preventDefault();
      cancelRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <>
      <PillIconCell label="Cancel sheet scaling" divided={false} tight onClick={onCancel}>
        <X size={18} aria-hidden="true" />
      </PillIconCell>
      <div
        className={`${styles.dockSlider} sheet-scale-slider`}
        style={{ '--range-fill': `${fill}%` } as CSSProperties}
      >
        <div className={styles.dockSliderMeta}>
          <label htmlFor={sliderId}>{name}</label>
          <output htmlFor={sliderId}>{effective}%</output>
        </div>
        <input
          ref={sliderRef}
          id={sliderId}
          type="range"
          min={SHEET_MUSIC_SCALE_MIN}
          max={SHEET_MUSIC_SCALE_MAX}
          step={SHEET_MUSIC_SCALE_STEP}
          value={effective}
          aria-label={`Scale ${name}`}
          aria-valuetext={
            sheet.scale === undefined ? `${effective} percent, default` : `${effective} percent`
          }
          onChange={(event) => {
            const next = Number(event.target.value);
            onScale(next === defaultScale ? undefined : next);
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

function RangePicker({
  sheet,
  onPick,
  onBack,
}: {
  sheet: DrumSheet;
  onPick: (sheet: DrumSheet) => void;
  onBack: () => void;
}) {
  const modal = useRef<PillSheetHandle>(null);
  const total = sheet.bars.length;
  const [from, setFrom] = useState('1');
  const [to, setTo] = useState(String(total));
  const [anchor, setAnchor] = useState<number | null>(null);
  const start = Number(from),
    end = Number(to);
  const valid =
    Number.isInteger(start) && Number.isInteger(end) && start >= 1 && end >= start && end <= total;
  function select(index: number) {
    const n = index + 1;
    setFrom(String(Math.min(anchor ?? n, n)));
    setTo(String(Math.max(anchor ?? n, n)));
    setAnchor(anchor === null ? n : null);
  }
  return (
    <PillSheet
      title={scoreName(sheet)}
      subtitle={scoreMeta(sheet)}
      className={styles.preview}
      sheetRef={modal}
      closeLabel="Back to scores"
      initialFocus=".pill-sheet-dismiss"
      onClose={onBack}
      actions={
        <PillHeroButton
          disabled={!valid}
          onClick={() =>
            modal.current?.close({
              onAfterClose: () => onPick(musicCopy(scoreRange(sheet, start - 1, end))),
            })
          }
        >
          {!valid
            ? 'Insert range'
            : start === end
              ? `Insert bar ${start}`
              : `Insert bars ${start}–${end}`}
        </PillHeroButton>
      }
    >
      <div className={styles.range}>
        <label>
          From
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={total}
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              setAnchor(null);
            }}
          />
        </label>
        <label>
          To
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={total}
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setAnchor(null);
            }}
          />
        </label>
        <button
          type="button"
          className={styles.action}
          onClick={() => {
            setAnchor(null);
            setFrom('1');
            setTo(String(total));
          }}
        >
          All bars
        </button>
      </div>
      <p className="muted small" role="status">
        {!valid
          ? `Choose an ordered range from 1 to ${total}.`
          : anchor === null
            ? 'Tap the first and last bars, or enter their numbers.'
            : 'Tap the other end of the range or insert this bar.'}
      </p>
      <DrumScore
        sheet={sheet}
        large
        onBar={select}
        selection={valid ? [start - 1, end - 1] : [-1, -1]}
      />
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
  const [range, setRange] = useState<DrumSheet | null>(null);
  if (range) return <RangePicker sheet={range} onPick={onPick} onBack={() => setRange(null)} />;
  return (
    <PillSheet
      title="From Sheet Music"
      actions={<span className={styles.readOnly}>Choose a score or bar range</span>}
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
        <div key={s.id} className={styles.item}>
          <button
            type="button"
            className={styles.pick}
            aria-label={
              (s.bars.length > 4 ? 'Choose bars from ' : 'Insert ') + labels.label(s, index)
            }
            aria-describedby={labels.description(index)}
            onClick={() =>
              s.bars.length > 4
                ? setRange(s)
                : modal.current?.close({ onAfterClose: () => onPick(musicCopy(s)) })
            }
          >
            <span>
              <strong>{scoreName(s)}</strong> <small>{scoreMeta(s)}</small>
            </span>
            <DrumScore sheet={scoreRange(s, 0, 1)} id={labels.description(index)} />
          </button>
          {s.bars.length > 1 && s.bars.length <= 4 && (
            <button
              type="button"
              className={styles.action}
              onClick={() => setRange(s)}
              aria-label={'Choose bars from ' + labels.label(s, index)}
            >
              Choose bars
            </button>
          )}
        </div>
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
    setPicking(false);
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
    description?: string;
  } | null>(null);
  const modal = useRef<PillSheetHandle>(null);
  function warn(count: number, label: string, proceed: () => void, description?: string) {
    if (count || description) setWarning({ count, label, proceed, description });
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
      {warning.description && <p>{warning.description}</p>}
      {warning.count > 0 && (
        <p>
          This removes {pluralize(warning.count, 'sheet')} from the chart. Your scores stay in Sheet
          Music.
        </p>
      )}
    </PillSheet>
  );
  return { warn, confirmation };
}
