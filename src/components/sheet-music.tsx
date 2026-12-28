'use client';

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import {
  Eye,
  EyeOff,
  Library as LibraryIcon,
  Link2,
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
import { PlayFullScreen } from './play-full-screen';
import {
  allSheets,
  clampSheetMusicScale,
  cueLabel,
  DEFAULT_SHEET_MUSIC_SCALE,
  describeLinkedTargets,
  describeScore,
  generatedScoreName,
  linkedMusicCopy,
  linkedSaveMessage,
  METRES,
  musicCopy,
  newDrumSheet,
  sameScore,
  saveMusic,
  scoreMeta,
  excerpt,
  openingBars,
  joinedBars,
  scoreName,
  SHEET_MUSIC_SCALE_MAX,
  SHEET_MUSIC_SCALE_MIN,
  SHEET_MUSIC_SCALE_STEP,
  supportedMeter,
  syncLinkedScore,
  uniqueGeneratedScoreName,
  unlinkedMusic,
  updateLinkedDraft,
  type DrumSheet,
  type LinkedPlace,
  type SheetsDraft,
} from '@/lib/drums';
import { chartPlaysText, defaultPlace, inPlayOrder } from '@/lib/score-placement';
import {
  reusePairs,
  reusePlaces,
  usesScore,
  type ReuseChoices,
  type ReusePlace,
  type ScoresBegan,
} from '@/lib/score-reuse';
import { pluralize } from '@/lib/format';
import type { Library, LyricCue, Section } from '@/lib/model-core';
import { guardDraftNavigation } from '@/lib/navigation';
import { noteText, sheetLabel } from '@/lib/sheet';
import { uid } from '@/lib/uid';
import { KeepScore } from './keep-score';
import { KeptScoreFirst, useSaveToSheetMusic } from './kept-scores';
import { useScoreLabels, useScoreList } from './score-list';
import { DrumKey, DrumScore } from './drum-stave';
import { AlsoUseIn, WhereUsed } from './score-uses';
import { PillHeroButton, PillIconCell } from './pill-dock';
import { PlaysWith, PlayScoresSwitch, ScoreRow, useListOrder } from './score-places';
import { pickBars, ScoreMixer, ScorePlayerBar, usePlayerPanel } from './score-player';
import { InlineScorePlayhead, ScoreStage, type ChartPlayheadController } from './score-stage';
import { usePreferences } from './preferences';
import { useToast } from './toast';
import { PillSheet, type PillSheetHandle } from './ui';
import { useHoldPress } from './use-hold-press';
import { useScorePlayer } from './use-score-player';
import { useWorkspace, useWorkspaceActions, type useChartHistory } from './workspace';
import styles from './sheet-music.module.css';

const MusicScale = createContext(1);
const DefaultMusicScale = createContext(DEFAULT_SHEET_MUSIC_SCALE);
const ChartPlayhead = createContext<ChartPlayheadController | null>(null);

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
export function useHoldChart() {
  const hold = useContext(HoldChart);
  const { getLibrary } = useWorkspaceActions();
  useLayoutEffect(() => {
    if (!hold) return;
    hold(getLibrary());
    return () => hold(null);
  }, [hold, getLibrary]);
}

/** The chart whose music is open. Its section and cue forms name new scores after the song,
 * and linked edits join its undo history. */
type ChartMusicHost = {
  chartId: string;
  title: string;
  updateLinked: (sourceId: string, next: DrumSheet) => void;
};
export const ChartMusic = createContext<ChartMusicHost | null>(null);

export function useChartMusic(
  chartId: string,
  title: string,
  { setPast, setFuture }: Pick<ReturnType<typeof useChartHistory>, 'setPast' | 'setFuture'>,
  undoRef: RefObject<(redo?: boolean) => void>,
  toastIdRef: RefObject<number | null>,
): ChartMusicHost {
  const { getLibrary, mutate } = useWorkspaceActions();
  const { showToast } = useToast();
  return {
    chartId,
    title,
    updateLinked(sourceId, next) {
      const before = getLibrary().charts.find((c) => c.id === chartId);
      mutate((lib) => syncLinkedScore(lib, sourceId, next));
      // A placement added in an open form is not in the chart yet, so has nothing to undo.
      const placed = before && allSheets(before.content).some((s) => s.sourceId === sourceId);
      if (placed) {
        setPast((history) => [...history.slice(-29), before]);
        setFuture([]);
      }
      toastIdRef.current = showToast(
        'Linked score updated',
        placed ? { action: { label: 'Undo', onClick: () => undoRef.current(false) } } : undefined,
      );
    },
  };
}

/** Find what else a linked edit changes, labelled as the charts show it. */
export function useLinkedTargets() {
  const { getLibrary } = useWorkspaceActions();
  const { prefs } = usePreferences();
  return (sourceId: string, exclude?: { chartId?: string; placementId?: string }) =>
    describeLinkedTargets(
      getLibrary(),
      sourceId,
      (section, sections) =>
        section.cue
          ? cueLabel(noteText(section))
          : (sheetLabel(section, sections, prefs.sectionNumbering) ?? 'Section'),
      exclude,
    );
}

type LinkedSave = {
  original: DrumSheet;
  next: DrumSheet;
  title: string;
  message: string;
  copyLabel: string;
  updateLabel: string;
  sourceMeter?: string;
  /** The chart it is in, if it is in one. */
  chartId?: string;
  tempo?: number;
  onCopy: (next: DrumSheet) => void;
  onUpdate: (next: DrumSheet) => void;
};

/** Ask before an edit reaches other placements. The question takes the editor's place, and
 * backing out returns to it with the edit intact. */
export function useLinkedSave() {
  const [save, askLinked] = useState<LinkedSave | null>(null);
  return {
    askLinked,
    linkedPrompt: save && <LinkedSavePrompt save={save} onAsk={askLinked} />,
  };
}

function LinkedSavePrompt({
  save,
  onAsk,
}: {
  save: LinkedSave;
  onAsk: (save: LinkedSave | null) => void;
}) {
  const modal = useRef<PillSheetHandle>(null);
  const onDone = () => onAsk(null);
  const [step, setStep] = useState<'confirm' | 'edit' | 'discard'>('confirm');
  const [keepId] = useState(uid);
  useEffect(() => {
    if (step !== 'edit') return guardDraftNavigation(() => setStep('discard'));
  }, [step]);
  function finish(action?: (next: DrumSheet) => void) {
    modal.current?.close({ onAfterClose: () => action?.(save.next) });
  }
  if (step === 'edit')
    return (
      <DrumEditor
        initial={save.next}
        dirtyBaseline={save.original}
        draftOf={save.original}
        draftId={keepId}
        sourceMeter={save.sourceMeter}
        chartId={save.chartId}
        tempo={save.tempo}
        onSave={(edited) => {
          // The editor has just closed, ending this prompt, so ask again with the new edit.
          if (sameScore(edited, save.original)) return;
          onAsk({ ...save, next: edited });
          setStep('confirm');
        }}
        onClose={onDone}
      />
    );
  const confirming = step === 'confirm';
  return (
    <PillSheet
      key={step}
      sheetRef={modal}
      title={confirming ? save.title : 'Discard changes?'}
      subtitle={confirming ? undefined : 'Your unsaved edits to this score will be lost.'}
      closeLabel={confirming ? 'Keep editing' : 'Cancel'}
      initialFocus=".pill-sheet-dismiss"
      onBeforeDismiss={() => {
        setStep('edit');
        return false;
      }}
      onClose={onDone}
      actions={
        confirming ? (
          <>
            <PillHeroButton kind="secondary" onClick={() => finish(save.onCopy)}>
              {save.copyLabel}
            </PillHeroButton>
            <PillHeroButton onClick={() => finish(save.onUpdate)}>
              {save.updateLabel}
            </PillHeroButton>
          </>
        ) : (
          <>
            <button
              type="button"
              className="pill-sheet-close-label"
              onClick={() => setStep('edit')}
            >
              Keep editing
            </button>
            <PillHeroButton onClick={() => finish()}>Discard</PillHeroButton>
          </>
        )
      }
    >
      {confirming && <p className={styles.linkedMessage}>{save.message}</p>}
      <KeepScore id={keepId} sheet={save.next} original={save.original} />
    </PillSheet>
  );
}

const CHART_LINK_PROMPT = {
  title: 'Update linked score?',
  copyLabel: 'Make a copy',
  updateLabel: 'Update linked',
};

function LinkedNote({ sheet, onUnlink }: { sheet: DrumSheet; onUnlink: () => void }) {
  return (
    <div className={styles.linked}>
      <Link2 size={14} aria-hidden="true" />
      <span>
        Linked<span className={styles.linkedTo}> to Sheet Music</span>
      </span>
      <button
        type="button"
        className={styles.action}
        aria-label={`Make a copy · ${scoreName(sheet)}`}
        onClick={onUnlink}
      >
        Make a copy
      </button>
    </div>
  );
}

const OpenMusic = createContext<((sheet: DrumSheet) => void) | null | undefined>(undefined);

type DrumPreviewProps = {
  sheet: DrumSheet;
  sourceMeter?: string;
  /** The chart's tempo here, in quarter notes a minute. */
  tempo?: number;
  /** The chart it is in, if it is in one. */
  chartId?: string;
  onClose: () => void;
  onEdit?: (sheet: DrumSheet) => void;
  onVisibility?: () => void;
  onScale?: () => void;
  /** Present when this placement is linked to a score in Sheet Music. */
  onUnlink?: () => void;
  /** The other places that follow this score. */
  usedIn?: LinkedPlace[];
  libraryActions?: ActionMenuItem[];
};

/** A score to look at, play and edit, once anything left unsaved in it has been dealt with. */
export function DrumPreview(props: DrumPreviewProps) {
  const { sheet, sourceMeter, tempo, chartId, onClose, onEdit } = props;
  useHoldChart();
  const saveToSheetMusic = useSaveToSheetMusic();
  return (
    <KeptScoreFirst sheet={sheet} when={!!onEdit}>
      {(restored, outdated) =>
        restored && onEdit ? (
          <DrumEditor
            {...restored}
            draftOf={outdated ? undefined : sheet}
            sourceMeter={sourceMeter}
            tempo={tempo}
            chartId={chartId}
            onSave={outdated ? saveToSheetMusic : onEdit}
            onClose={onClose}
          />
        ) : (
          <ScorePreview {...props} />
        )
      }
    </KeptScoreFirst>
  );
}

function ScorePreview({
  sheet,
  sourceMeter,
  tempo,
  chartId,
  onClose,
  onEdit,
  onVisibility,
  onScale,
  onUnlink,
  usedIn = [],
  libraryActions,
}: DrumPreviewProps) {
  const description = useId();
  const [editing, setEditing] = useState<number | null>(null);
  const transitioning = useRef(false);
  const firstBar = useRef(0);
  function editBar(index: number) {
    player.stop();
    firstBar.current = index;
    transitioning.current = true;
    modal.current?.close({ swap: true });
  }
  const modal = useRef<PillSheetHandle>(null);
  const player = useScorePlayer({ owner: `preview:${sheet.id}`, sheet, chartId, tempo });
  const { panel, setPanel } = usePlayerPanel();
  // With the loop panel open the music chooses bars. While it plays, a bar is somewhere to go.
  const picking = panel === 'loop' && !!player.range;
  const barsAct = picking || player.active || !!onEdit;
  function onBar(bar: number) {
    if (picking) player.setRange(pickBars(player.range, bar));
    else if (player.active) player.seek(bar);
    else editBar(bar);
  }
  if (editing !== null && onEdit)
    return (
      <DrumEditor
        initial={sheet}
        initialBar={editing}
        draftOf={sheet}
        sourceMeter={sourceMeter}
        tempo={tempo}
        chartId={chartId}
        onSave={onEdit}
        onClose={onClose}
      />
    );
  return (
    <>
      <PillSheet
        className={libraryActions ? `${styles.preview} ${styles.libraryPreview}` : styles.preview}
        sheetRef={modal}
        title={scoreName(sheet)}
        subtitle={scoreMeta(sheet)}
        headAction={
          <PlayFullScreen
            sheet={sheet}
            tempo={tempo}
            chartId={chartId}
            player={player}
            className={styles.fullScreen}
          />
        }
        initialFocus="[data-play]"
        footer={<ScorePlayerBar player={player} sheet={sheet} panel={panel} onPanel={setPanel} />}
        morphKey={panel === 'mix' ? 'null' : `${panel}${picking}`}
        pageKey="score"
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
            <span className={styles.readOnly}>
              {barsAct ? 'Tap a bar to play from it' : 'Tap the music to close'}
            </span>
          )
        }
      >
        {onUnlink && (
          <LinkedNote
            sheet={sheet}
            onUnlink={() => modal.current?.close({ onAfterClose: onUnlink })}
          />
        )}
        <ScoreStage
          sheet={sheet}
          moving={player.running}
          shown={player.active}
          position={player.position}
        >
          {barsAct ? (
            <DrumScore
              sheet={sheet}
              large
              onBar={onBar}
              barAction={picking ? 'Loop' : player.active ? 'Play from' : undefined}
              selection={player.range ? [...player.range] : undefined}
            />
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
        </ScoreStage>
        <WhereUsed places={usedIn} title={libraryActions ? 'Used in' : 'Also used in'} />
        <DrumKey />
      </PillSheet>
      {panel === 'mix' && (
        <ScoreMixer player={player} sheet={sheet} onClose={() => setPanel(null)} />
      )}
    </>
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

/** Keep the chart in place while a linked edit is being confirmed. */
function HoldChartOpen({ children }: { children: ReactNode }) {
  useHoldChart();
  return children;
}

/** One preview shared across chart rows, the section reader and lyric cues. */
export function MusicReader({
  chartMusic,
  scale,
  defaultMusicScale = DEFAULT_SHEET_MUSIC_SCALE,
  hidden,
  standby = false,
  meterForSheet,
  tempoForSheet,
  onUpdate,
  scalingId = null,
  onStartScaling,
  onSelectScaling,
  onScaleSheet,
  playhead = null,
  children,
}: {
  chartMusic: ChartMusicHost;
  hidden?: boolean;
  /** A gig song that is not on stage: its open score closes, and stops playing. */
  standby?: boolean;
  scale: number;
  defaultMusicScale?: number;
  meterForSheet: (id: string) => string;
  /** The tempo where a score sits, in quarter notes a minute, if the chart has one. */
  tempoForSheet?: (id: string) => number | undefined;
  /** Returns false when the placement changed elsewhere and was left alone. */
  onUpdate?: (sheet: DrumSheet, original: DrumSheet, linked?: boolean) => boolean;
  scalingId?: string | null;
  onStartScaling?: (sheet: DrumSheet) => void;
  onSelectScaling?: (sheet: DrumSheet) => void;
  onScaleSheet?: (sheet: DrumSheet, nextScale: number | undefined) => void;
  playhead?: ChartPlayheadController | null;
  children: ReactNode;
}) {
  const [sheet, open] = useState<DrumSheet | null>(null);
  if (standby && sheet) open(null);
  const { library, mutate } = useWorkspace();
  const linkedTargets = useLinkedTargets();
  const { askLinked, linkedPrompt } = useLinkedSave();
  function saveEdit(next: DrumSheet, original: DrumSheet) {
    if (!onUpdate || sameScore(next, original)) return;
    const saveCopy = (edited: DrumSheet) => {
      const copy = unlinkedMusic(edited);
      onUpdate(copy, original);
      mutate((lib) => saveMusic(lib, copy));
    };
    const updateLinked = (edited: DrumSheet) => {
      if (!onUpdate(edited, original, true)) mutate((lib) => saveMusic(lib, edited));
    };
    if (!original.sourceId) return saveCopy(next);
    const targets = linkedTargets(original.sourceId, {
      chartId: chartMusic.chartId,
      placementId: original.id,
    });
    if (!targets.places.length) return updateLinked(next);
    askLinked({
      ...CHART_LINK_PROMPT,
      original,
      next,
      message: linkedSaveMessage(targets, 'chart'),
      sourceMeter: meterForSheet(original.id),
      chartId: chartMusic.chartId,
      tempo: tempoForSheet?.(original.id),
      onCopy: saveCopy,
      onUpdate: updateLinked,
    });
  }
  const linked = !!sheet?.sourceId && library.sheetMusic?.some((s) => s.id === sheet.sourceId);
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
            <ChartPlayhead value={playhead}>
              <ChartMusic value={chartMusic}>{children}</ChartMusic>
            </ChartPlayhead>
          </MusicScaling>
        </DefaultMusicScale>
      </MusicScale>
      {sheet && (
        <DrumPreview
          sheet={sheet}
          sourceMeter={meterForSheet(sheet.id)}
          tempo={tempoForSheet?.(sheet.id)}
          chartId={chartMusic.chartId}
          onClose={() => open(null)}
          onScale={onStartScaling ? () => onStartScaling(sheet) : undefined}
          onVisibility={
            onUpdate ? () => onUpdate({ ...sheet, hidden: !sheet.hidden }, sheet) : undefined
          }
          onUnlink={onUpdate && linked ? () => onUpdate(unlinkedMusic(sheet), sheet) : undefined}
          onEdit={onUpdate ? (next) => saveEdit(next, sheet) : undefined}
          usedIn={
            sheet.sourceId
              ? linkedTargets(sheet.sourceId, {
                  chartId: chartMusic.chartId,
                  placementId: sheet.id,
                }).places
              : undefined
          }
        />
      )}
      {linkedPrompt && <HoldChartOpen>{linkedPrompt}</HoldChartOpen>}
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
  plays,
  ariaLabel,
  descriptionId,
  scale,
  defaultMusicScale,
  onOpen,
  scaling,
  playhead,
}: {
  sheet: DrumSheet;
  /** Which bars it plays in, where that needs saying. */
  plays?: string;
  ariaLabel: string;
  descriptionId: string;
  scale: number;
  defaultMusicScale: number;
  onOpen: (sheet: DrumSheet) => void;
  scaling: ScalingController;
  playhead: ChartPlayheadController | null;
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
          {scoreName(sheet)} · {plays ?? pluralize(sheet.bars.length, 'bar')}
        </span>
      </span>
      {plays && !sheet.hidden && <span className={styles.when}>{plays}</span>}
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
            isActive || (playhead?.active && sheet.playsFrom) ? (
              <>
                {playhead?.active && sheet.playsFrom && (
                  <InlineScorePlayhead
                    sheet={sheet}
                    scale={scale}
                    musicScale={effectiveScale / 100}
                    controller={playhead}
                  />
                )}
                {isActive && (
                  <span
                    className={styles.resizeHandle}
                    data-scale-handle="true"
                    aria-hidden="true"
                    onPointerDown={onHandlePointerDown}
                  />
                )}
              </>
            ) : undefined
          }
        />
      )}
    </button>
  );
}

export function InlineMusic({
  sheets: placed,
  bars,
  owner,
}: {
  sheets?: DrumSheet[];
  /** The section's length, or null if it is unknown. Left out for a cue, which takes no time, so
   * it says nothing of when its scores play. */
  bars?: number | null;
  owner: string;
}) {
  const sheets = bars === undefined ? placed : inPlayOrder(placed);
  const specimen = useContext(SpecimenMusic);
  const open = useContext(OpenMusic);
  const scale = useContext(MusicScale);
  const defaultMusicScale = useContext(DefaultMusicScale);
  const scaling = useContext(MusicScaling);
  const playhead = useContext(ChartPlayhead);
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
      {sheets.map((sheet, index) => {
        const plays = bars === undefined ? undefined : chartPlaysText(sheet, sheets, bars);
        return (
          <InlineScoreButton
            key={sheet.id}
            sheet={sheet}
            plays={plays}
            ariaLabel={
              'Preview ' +
              labels.label(sheet, index, '· ' + pluralize(sheet.bars.length, 'bar')) +
              (plays ? ` · plays ${plays[0].toLowerCase()}${plays.slice(1)}` : '') +
              ' · ' +
              owner
            }
            descriptionId={labels.description(index)}
            scale={scale}
            defaultMusicScale={defaultMusicScale}
            onOpen={open}
            scaling={scaling}
            playhead={bars === undefined ? null : playhead}
          />
        );
      })}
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

const INSERT_NOTE = {
  linked: 'Changes stay linked to Sheet Music.',
  copy: 'Inserts an independent copy.',
  excerpt: 'Part of a score is inserted as an independent copy.',
};

function RangePicker({
  sheet,
  linked,
  onPick,
  onBack,
}: {
  sheet: DrumSheet;
  linked: boolean;
  onPick: (sheet: DrumSheet) => void;
  onBack: () => void;
}) {
  const modal = useRef<PillSheetHandle>(null);
  const total = sheet.bars.length;
  const [from, setFrom] = useState('1');
  const [to, setTo] = useState(String(total));
  const [anchor, setAnchor] = useState<number | null>(null);
  const first = Number(from),
    last = Number(to);
  const valid =
    Number.isInteger(first) &&
    Number.isInteger(last) &&
    first >= 1 &&
    last >= first &&
    last <= total;
  // Bars that share a polyrhythm are inserted together.
  const [start, end] = valid
    ? joinedBars(sheet, first - 1, last - 1).map((i) => i + 1)
    : [first, last];
  const whole = start === 1 && end === total;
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
              onAfterClose: () =>
                onPick(
                  whole && linked
                    ? linkedMusicCopy(sheet)
                    : musicCopy(excerpt(sheet, start - 1, end)),
                ),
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
        {(start < first || end > last) && ' Bars that share a rhythm stay together.'}
        {valid && ' ' + INSERT_NOTE[!whole ? 'excerpt' : linked ? 'linked' : 'copy']}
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
  const [linked, setLinked] = useState(true);
  if (range)
    return (
      <RangePicker sheet={range} linked={linked} onPick={onPick} onBack={() => setRange(null)} />
    );
  return (
    <PillSheet
      title="From Sheet Music"
      actions={<span className={styles.readOnly}>Choose a score or bar range</span>}
      subtitle={INSERT_NOTE[linked ? 'linked' : 'copy']}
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
      <div className={styles.linkChoice} role="group" aria-label="When inserting a score">
        <button type="button" aria-pressed={linked} onClick={() => setLinked(true)}>
          Keep linked
        </button>
        <button type="button" aria-pressed={!linked} onClick={() => setLinked(false)}>
          Make a copy
        </button>
      </div>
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
                : modal.current?.close({
                    onAfterClose: () => onPick(linked ? linkedMusicCopy(s) : musicCopy(s)),
                  })
            }
          >
            <span>
              <strong>{scoreName(s)}</strong> <small>{scoreMeta(s)}</small>
            </span>
            <DrumScore sheet={openingBars(s)} id={labels.description(index)} />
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
  draft: { sheets, original },
  onChange,
  meter,
  tempo,
  label,
  reuse,
  meters,
}: {
  draft: SheetsDraft;
  onChange: Dispatch<SetStateAction<SheetsDraft>>;
  meter: string;
  /** The tempo a new score plays at here, in quarter notes a minute. */
  tempo?: number;
  /** The section or cue being edited, as its open form names it. */
  label: string;
  /** The chart's other sections, and which of them the form will give each score to. */
  reuse?: {
    sections: readonly Section[];
    open: Section;
    choices: ReuseChoices;
    began: ScoresBegan;
    onChange: Dispatch<SetStateAction<ReuseChoices>>;
  };
  /** The metre of each bar of the section, or null while its length is unknown. Left out for a
   * cue, which takes no time in Play, so its scores have no place to play. */
  meters?: readonly string[] | null;
}) {
  const { library, mutate, getLibrary } = useWorkspace();
  const host = useContext(ChartMusic);
  if (!host) throw new Error('Chart music host missing');
  const { chartId, title, updateLinked } = host;
  const linkedTargets = useLinkedTargets();
  const {
    prefs: { sectionNumbering },
  } = usePreferences();
  // Without numbers, sections of a type would all share one name.
  const numbering = sectionNumbering === 'never' ? 'auto' : sectionNumbering;
  const reusable =
    reuse &&
    reusePlaces(reuse.sections, reuse.open, (section) =>
      sheetLabel(section, reuse.sections, numbering),
    );
  const reused = useMemo(
    () => reusePairs(reuse?.sections ?? [], reuse?.open.id ?? '', sheets, reuse?.began),
    [reuse?.sections, reuse?.open.id, sheets, reuse?.began],
  );
  const { askLinked, linkedPrompt } = useLinkedSave();
  const [editing, setEditing] = useState<DrumSheet | null>(null);
  /** The placement whose score another tab changed. A toast would sit behind the open form. */
  const [conflict, setConflict] = useState<string>();
  const [picking, setPicking] = useState(false);
  const [choosingMeter, setChoosingMeter] = useState(false);
  const saved = library.sheetMusic ?? [];
  const songId = library.charts.find((c) => c.id === chartId)?.songId ?? '';
  const listed = useListOrder(sheets);
  const labels = useScoreLabels(listed);
  /** One score is open at a time, and a score on its own starts that way. */
  const [opened, setOpened] = useState<string | null>(sheets.length === 1 ? sheets[0].id : null);
  const container = useRef<HTMLDivElement>(null);
  const reveal = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!reveal.current || editing || picking) return;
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
      const { bottom } = button.getBoundingClientRect();
      // From the score's own heading down, so where it plays is in view too.
      const { top } = (button.closest('[data-open]') ?? button).getBoundingClientRect();
      if (bottom > viewport.bottom || top < viewport.top) body.scrollTop += top - viewport.top - 8;
    });
    return () => cancelAnimationFrame(frame);
  }, [editing, picking, sheets]);
  /** Placements in the stored chart, including any this form has yet to save over. */
  const chartSheets = () => {
    const chart = getLibrary().charts.find((c) => c.id === chartId);
    return chart ? allSheets(chart.content) : [];
  };
  const change = (fn: (list: DrumSheet[]) => DrumSheet[]) =>
    onChange((current) => ({ ...current, sheets: fn(current.sheets) }));
  function startNew(chosen: string) {
    const taken = [...(getLibrary().sheetMusic ?? []), ...chartSheets(), ...sheets];
    const name = uniqueGeneratedScoreName(generatedScoreName(title, label), taken.map(scoreName));
    setEditing({ ...newDrumSheet(chosen), name });
  }
  function insert(sheet: DrumSheet) {
    setPicking(false);
    reveal.current = sheet.id;
    setOpened(sheet.id);
    onChange((current) => {
      const playsFrom = defaultPlace(sheet, current.sheets, meters);
      return {
        ...current,
        sheets: [...current.sheets, playsFrom ? { ...sheet, playsFrom } : sheet],
        ...(playsFrom && { defaulted: [...(current.defaulted ?? []), sheet.id] }),
      };
    });
  }
  const replace = (next: DrumSheet) =>
    change((list) => list.map((s) => (s.id === next.id ? next : s)));
  function reuseIn(sheet: DrumSheet, places: ReusePlace[], on: boolean) {
    reuse!.onChange((choices) => ({
      ...choices,
      [sheet.id]: {
        ...choices[sheet.id],
        ...Object.fromEntries(places.map(({ section }) => [section.id, on])),
      },
    }));
  }
  const existing = editing && sheets.some((s) => s.id === editing.id);
  function saveNew(next: DrumSheet) {
    let score = next;
    mutate((lib) => {
      score = saveMusic(lib, next);
    });
    insert(linkedMusicCopy(score, next.id));
  }
  function save(next: DrumSheet) {
    if (!existing) return saveNew(next);
    if (sameScore(next, editing)) return;
    const { sourceId } = editing;
    const saveCopy = (edited: DrumSheet) => {
      const copy = unlinkedMusic(edited);
      mutate((lib) => saveMusic(lib, copy));
      replace(copy);
    };
    if (!sourceId) return saveCopy(next);
    const updateAll = (edited: DrumSheet) => {
      // Another tab may have changed, unlinked or removed the score since this form opened.
      const before = original.find((s) => s.id === editing.id);
      const livePlacement = chartSheets().find((s) => s.id === editing.id);
      const liveLibrary = getLibrary().sheetMusic?.find((s) => s.id === sourceId);
      const placementChanged =
        before &&
        (!livePlacement ||
          livePlacement.sourceId !== before.sourceId ||
          !sameScore(livePlacement, editing));
      if (placementChanged || (liveLibrary && !sameScore(liveLibrary, editing))) {
        saveCopy(edited);
        setConflict(edited.id);
        return;
      }
      updateLinked(sourceId, edited);
      onChange((current) => updateLinkedDraft(current, sourceId, edited));
    };
    const targets = linkedTargets(sourceId, { chartId, placementId: next.id });
    // syncLinkedScore immediately updates every still-stored placement (including siblings
    // unlinked or removed only in this unsaved draft), plus any newly added draft placements.
    const stored = new Set(chartSheets().map((s) => s.id));
    const unsaved = sheets.filter(
      (s) => s.sourceId === sourceId && s.id !== next.id && !stored.has(s.id),
    );
    targets.places.unshift(
      ...unsaved.map((s) => ({
        chartId,
        placementId: s.id,
        song: title.trim() || 'Untitled song',
        label,
        sameChart: true,
      })),
    );
    if (!targets.places.length) return updateAll(next);
    askLinked({
      ...CHART_LINK_PROMPT,
      original: editing,
      next,
      message: linkedSaveMessage(targets, 'chart'),
      sourceMeter: meter,
      chartId,
      tempo,
      onCopy: saveCopy,
      onUpdate: updateAll,
    });
  }
  return (
    <div className={styles.attachments} ref={container}>
      <div className={styles.tools}>
        <button
          type="button"
          className={styles.action}
          onClick={() => {
            if (meter && !supportedMeter(meter)) setChoosingMeter(true);
            else startNew(meter);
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
      {listed.map((sheet, index) => (
        <ScoreRow
          key={sheet.id}
          sheet={sheet}
          sheets={sheets}
          meters={meters}
          meta={scoreMeta(sheet)}
          open={opened === sheet.id}
          onToggle={() => setOpened(opened === sheet.id ? null : sheet.id)}
        >
          {meters !== undefined && (
            <PlaysWith
              sheet={sheet}
              sheets={sheets}
              meters={meters}
              onChange={(playsFrom) =>
                onChange((current) => ({
                  ...current,
                  sheets: current.sheets.map((s) => (s.id === sheet.id ? { ...s, playsFrom } : s)),
                  ...(current.defaulted?.includes(sheet.id) && {
                    defaulted: current.defaulted.filter((id) => id !== sheet.id),
                  }),
                }))
              }
            />
          )}
          {meters !== undefined && sheet.playsFrom && <PlayScoresSwitch songId={songId} />}
          <button
            type="button"
            className={styles.pick}
            data-attachment={sheet.id}
            aria-label={'Edit ' + labels.label(sheet, index)}
            aria-describedby={labels.description(index)}
            onClick={() => {
              setConflict(undefined);
              setEditing(sheet);
            }}
          >
            <DrumScore sheet={sheet} musicScale={0.75} id={labels.description(index)} />
          </button>
          {sheet.sourceId && saved.some((s) => s.id === sheet.sourceId) && (
            <LinkedNote
              sheet={sheet}
              onUnlink={() => {
                reveal.current = sheet.id;
                replace(unlinkedMusic(sheet));
              }}
            />
          )}
          <div className={styles.about}>
            <button
              type="button"
              className={styles.action}
              aria-label={`${sheet.hidden ? 'Show inline' : 'Hide this sheet'} · ${index + 1} · ${scoreName(sheet)}`}
              onClick={() => replace({ ...sheet, hidden: !sheet.hidden })}
            >
              {sheet.hidden ? <Eye size={16} /> : <EyeOff size={16} />}
              {sheet.hidden ? 'Show inline' : 'Hide this sheet'}
            </button>
            <button
              type="button"
              className={styles.action}
              aria-label={'Remove ' + labels.label(sheet, index)}
              aria-describedby={labels.description(index)}
              onClick={() => change((list) => list.filter((s) => s.id !== sheet.id))}
            >
              <Trash2 size={15} />
              Remove
            </button>
          </div>
          {conflict === sheet.id && (
            <p className={styles.conflict} role="status">
              Score changed elsewhere. Saved a copy.
            </p>
          )}
          {reuse && reusable && (
            <AlsoUseIn
              name={scoreName(sheet)}
              {...reusable}
              isUsed={({ section }) => usesScore(reused, section, sheet, reuse.choices)}
              onChange={(places, on) => reuseIn(sheet, places, on)}
            />
          )}
        </ScoreRow>
      ))}
      {(editing || picking || choosingMeter || linkedPrompt) &&
        createPortal(
          <>
            {choosingMeter && (
              <ExampleMeter
                meter={meter}
                onClose={() => setChoosingMeter(false)}
                onPick={startNew}
              />
            )}
            {editing && (
              <KeptScoreFirst sheet={editing} when={!!existing}>
                {(restored, outdated) => (
                  <DrumEditor
                    initial={editing}
                    {...restored}
                    draftOf={existing && !outdated ? editing : undefined}
                    insert={!existing || outdated}
                    sourceMeter={meter}
                    tempo={tempo}
                    chartId={chartId}
                    onSave={outdated ? saveNew : save}
                    onClose={() => setEditing(null)}
                  />
                )}
              </KeptScoreFirst>
            )}
            {picking && (
              <MusicPicker sheets={saved} onPick={insert} onClose={() => setPicking(false)} />
            )}
            {linkedPrompt}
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
