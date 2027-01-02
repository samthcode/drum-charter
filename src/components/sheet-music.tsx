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
  type ComponentProps,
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
import { DrumEditor, type DrumEditorMode } from './drum-editor';
import { prefersReducedMotion } from '@/lib/motion';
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
  placeMusic,
  sameScore,
  samePlaysFrom,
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
  type PlaysFrom,
  type SheetsDraft,
} from '@/lib/drums';
import { chartPlaysText, defaultPlace, inPlayOrder } from '@/lib/score-placement';
import {
  insertChartScore,
  removeChartScore,
  removeLibraryScoreIfUnchanged,
  setChartPlacementPlaysFrom,
  updateChartPlacement,
  type ChartScoreTarget,
} from '@/lib/score-autosave';
import {
  reusePairs,
  reusePlaces,
  usesScore,
  type ReuseChoices,
  type ReusePlace,
  type ScoresBegan,
} from '@/lib/score-reuse';
import { pluralize } from '@/lib/format';
import type { Chart, Library, LyricCue, Section } from '@/lib/model-core';
import { guardDraftNavigation } from '@/lib/navigation';
import { onPageLeave } from '@/lib/page-leave';
import { forgetDeleted, moveToDeleted, restoreDeleted } from '@/lib/recently-deleted';
import { noteText, sheetLabel } from '@/lib/sheet';
import { uid } from '@/lib/uid';
import { useScoreLabels, useScoreList } from './score-list';
import { DrumKey, DrumScore } from './drum-stave';
import { AlsoUseIn, WhereUsed } from './score-uses';
import { PillHeroButton, PillIconCell } from './pill-dock';
import { playedTempo } from '@/lib/playback/chart-tempo';
import type { Tempo } from '@/lib/tempo-unit';
import { SectionBars } from './section-bars';
import { PlaysWith, PlayScoresSwitch, ScoreRow, useListOrder } from './score-places';
import { pickBars, ScoreMixer, ScorePlayerBar, usePlayerPanel } from './score-player';
import { InlineScorePlayhead, ScoreStage, type ChartPlayheadController } from './score-stage';
import { usePreferences } from './preferences';
import { ACTION_TOAST_DURATION, useToast } from './toast';
import { PillSheet, type PillSheetHandle } from './ui';
import { useHoldPress } from './use-hold-press';
import { saveScore } from './use-mix';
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
  recordUndo: (before: Chart) => void;
  dropUndo: (before: Chart) => void;
  showEditToast: (message: string, canUndo: boolean) => void;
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
  function recordUndo(before: Chart) {
    setPast((history) => [...history.slice(-29), before]);
    setFuture([]);
  }
  function dropUndo(before: Chart) {
    setPast((history) => (history.at(-1) === before ? history.slice(0, -1) : history));
  }
  function showEditToast(message: string, canUndo: boolean) {
    toastIdRef.current = showToast(
      message,
      canUndo ? { action: { label: 'Undo', onClick: () => undoRef.current(false) } } : undefined,
    );
  }
  return {
    chartId,
    title,
    recordUndo,
    dropUndo,
    showEditToast,
    updateLinked(sourceId, next) {
      const before = getLibrary().charts.find((c) => c.id === chartId);
      mutate((lib) => syncLinkedScore(lib, sourceId, next));
      // A placement added in an open form is not in the chart yet, so has nothing to undo.
      const placed = before && allSheets(before.content).some((s) => s.sourceId === sourceId);
      if (placed) recordUndo(before);
      showEditToast('Linked score updated', Boolean(placed));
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
  onPageLeaveSave?: (next: DrumSheet) => void;
  onCancel?: () => void;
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
  const finished = useRef(false);
  const onDone = () => {
    if (!finished.current) save.onCancel?.();
    onAsk(null);
  };
  const [step, setStep] = useState<'confirm' | 'edit'>('confirm');
  const latestSave = useRef(save);
  useEffect(() => {
    latestSave.current = save;
  });
  useEffect(() => {
    if (step !== 'confirm') return;
    const stopGuard = guardDraftNavigation(() => setStep('edit'), { warnUnload: false });
    const stopLeave = onPageLeave(
      () => {
        if (!finished.current) latestSave.current.onPageLeaveSave?.(latestSave.current.next);
      },
      { first: true },
    );
    return () => {
      stopGuard();
      stopLeave();
    };
  }, [step]);
  function finish(action: (next: DrumSheet) => void) {
    finished.current = true;
    modal.current?.close({ onAfterClose: () => action(save.next) });
  }
  if (step === 'edit')
    return (
      <DrumEditor
        initial={save.next}
        dirtyBaseline={save.original}
        mode="linked"
        sourceMeter={save.sourceMeter}
        chartId={save.chartId}
        tempo={save.tempo}
        onPageLeaveSave={save.onPageLeaveSave}
        onCancel={save.onCancel}
        onSave={(edited) => {
          // The editor has just closed, ending this prompt, so ask again with the new edit.
          if (sameScore(edited, save.original)) return;
          onAsk({ ...save, next: edited });
          setStep('confirm');
        }}
        onClose={onDone}
      />
    );
  return (
    <PillSheet
      key="confirm"
      sheetRef={modal}
      title={save.title}
      closeLabel="Keep editing"
      initialFocus=".pill-sheet-dismiss"
      onBeforeDismiss={() => {
        setStep('edit');
        return false;
      }}
      onClose={onDone}
      actions={
        <>
          <PillHeroButton kind="secondary" onClick={() => finish(save.onCopy)}>
            {save.copyLabel}
          </PillHeroButton>
          <PillHeroButton onClick={() => finish(save.onUpdate)}>{save.updateLabel}</PillHeroButton>
        </>
      }
    >
      <p className={styles.linkedMessage}>{save.message}</p>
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
  /** Whether edits reach other linked placements (prompts at the end instead of autosaving over them). */
  linkedEdit?: boolean;
  onEdit?: (sheet: DrumSheet) => void;
  onAutosave?: (sheet: DrumSheet) => void;
  onPageLeaveSave?: (sheet: DrumSheet) => void;
  onCancel?: () => void;
  onEditStart?: () => void;
  onVisibility?: () => void;
  onScale?: () => void;
  /** Present when this placement is linked to a score in Sheet Music. */
  onUnlink?: () => void;
  /** The other places that follow this score. */
  usedIn?: LinkedPlace[];
  libraryActions?: ActionMenuItem[];
};

/** A score to look at, play and edit. */
export function DrumPreview({
  sheet,
  sourceMeter,
  tempo,
  chartId,
  onClose,
  linkedEdit = false,
  onEdit,
  onAutosave,
  onPageLeaveSave,
  onCancel,
  onEditStart,
  onVisibility,
  onScale,
  onUnlink,
  usedIn = [],
  libraryActions,
}: DrumPreviewProps) {
  useHoldChart();
  const description = useId();
  const [editing, setEditing] = useState<{ bar: number; mode: 'edit' | 'linked' } | null>(null);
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
    if (picking) player.setRange(pickBars(player.range, bar, sheet));
    else if (player.active) player.seek(bar);
    else editBar(bar);
  }
  if (editing !== null && onEdit)
    return (
      <DrumEditor
        initial={sheet}
        initialBar={editing.bar}
        mode={editing.mode}
        sourceMeter={sourceMeter}
        tempo={tempo}
        chartId={chartId}
        onSave={onEdit}
        onAutosave={editing.mode === 'edit' ? onAutosave : undefined}
        onPageLeaveSave={editing.mode === 'linked' ? onPageLeaveSave : undefined}
        onCancel={editing.mode === 'linked' ? onCancel : undefined}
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
          if (transitioning.current) {
            onEditStart?.();
            flushSync(() =>
              setEditing({ bar: firstBar.current, mode: linkedEdit ? 'linked' : 'edit' }),
            );
          } else onClose();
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
  const { library, mutate, getLibrary } = useWorkspace();
  const { showToast } = useToast();
  const linkedTargets = useLinkedTargets();
  const { askLinked, linkedPrompt } = useLinkedSave();
  const editSessionRef = useRef<{
    original: DrumSheet;
    lastWritten: DrumSheet;
    undoBefore?: Chart;
    unlinkedCopyId?: string;
    conflictCopyId?: string;
    changed: boolean;
  } | null>(null);
  const shadowRef = useRef<{ copyId: string; lastWritten: DrumSheet } | null>(null);
  function startEditSession(original: DrumSheet) {
    editSessionRef.current = {
      original,
      lastWritten: original,
      changed: false,
    };
    shadowRef.current = null;
  }
  function saveShadowCopy(original: DrumSheet, next: DrumSheet) {
    const existing = shadowRef.current;
    const latestLib = getLibrary();
    const liveCopy = existing && latestLib.sheetMusic?.find((s) => s.id === existing.copyId);
    const copyId =
      existing && (!liveCopy || sameScore(liveCopy, existing.lastWritten))
        ? existing.copyId
        : uid();
    const expectedPlacement = existing ? existing.lastWritten : original;
    mutate((lib) => {
      saveScore(lib, next, copyId);
      const chart = lib.charts.find((c) => c.id === chartMusic.chartId);
      const live = chart && allSheets(chart.content).find((s) => s.id === original.id);
      if (live && sameScore(live, expectedPlacement)) {
        updateChartPlacement(lib, chartMusic.chartId, original.id, next, null);
      }
    });
    shadowRef.current = { copyId, lastWritten: next };
  }
  function clearShadowCopy(original: DrumSheet) {
    const shadow = shadowRef.current;
    shadowRef.current = null;
    if (!shadow) return;
    mutate((lib) => {
      removeLibraryScoreIfUnchanged(lib, shadow.copyId, shadow.lastWritten);
      const chart = lib.charts.find((c) => c.id === chartMusic.chartId);
      const live = chart && allSheets(chart.content).find((s) => s.id === original.id);
      if (live && sameScore(live, shadow.lastWritten)) {
        const liveSource = original.sourceId
          ? lib.sheetMusic?.find((s) => s.id === original.sourceId)
          : undefined;
        updateChartPlacement(
          lib,
          chartMusic.chartId,
          original.id,
          liveSource ?? original,
          original.sourceId ?? null,
        );
      }
    });
  }
  function autosaveEdit(next: DrumSheet, original: DrumSheet) {
    if (!onUpdate) return;
    const session =
      editSessionRef.current?.original.id === original.id
        ? editSessionRef.current
        : (editSessionRef.current = {
            original,
            lastWritten: original,
            changed: false,
          });
    if (sameScore(next, session.lastWritten)) return;
    const latestLib = getLibrary();
    const latestChart = latestLib.charts.find((c) => c.id === chartMusic.chartId);
    const currentScore =
      latestChart && allSheets(latestChart.content).find((s) => s.id === original.id);
    if (session.conflictCopyId) {
      const liveCopy = latestLib.sheetMusic?.find((s) => s.id === session.conflictCopyId);
      if (liveCopy && !sameScore(liveCopy, session.lastWritten)) session.conflictCopyId = uid();
      mutate((lib) => {
        saveScore(lib, next, session.conflictCopyId);
      });
      session.lastWritten = next;
      session.changed = true;
      return;
    }
    if (original.sourceId) {
      const liveLib = latestLib.sheetMusic?.find((s) => s.id === original.sourceId);
      const conflict =
        !currentScore ||
        currentScore.sourceId !== original.sourceId ||
        !sameScore(currentScore, session.lastWritten) ||
        (!!liveLib && !sameScore(liveLib, session.lastWritten));
      if (conflict) {
        const copyId = uid();
        session.conflictCopyId = copyId;
        mutate((lib) => {
          saveScore(lib, next, copyId);
        });
        session.lastWritten = next;
        session.changed = true;
        return;
      }
      if (!session.undoBefore && latestChart) {
        chartMusic.recordUndo(latestChart);
        session.undoBefore = latestChart;
      }
      mutate((lib) => {
        syncLinkedScore(lib, original.sourceId!, next);
      });
      session.lastWritten = next;
      session.changed = true;
      if (sameScore(next, original) && session.undoBefore) {
        chartMusic.dropUndo(session.undoBefore);
        session.undoBefore = undefined;
      }
      return;
    }
    if (!currentScore || !sameScore(currentScore, session.lastWritten)) {
      const copyId = uid();
      session.conflictCopyId = copyId;
      mutate((lib) => {
        saveScore(lib, next, copyId);
      });
      session.lastWritten = next;
      session.changed = true;
      return;
    }
    if (sameScore(next, original)) {
      const prevCopyId = session.unlinkedCopyId;
      const prevWritten = session.lastWritten;
      session.unlinkedCopyId = undefined;
      mutate((lib) => {
        updateChartPlacement(lib, chartMusic.chartId, original.id, original, null);
        if (prevCopyId) removeLibraryScoreIfUnchanged(lib, prevCopyId, prevWritten);
      });
      if (session.undoBefore) {
        chartMusic.dropUndo(session.undoBefore);
        session.undoBefore = undefined;
      }
      session.lastWritten = next;
      return;
    }
    if (!session.undoBefore && latestChart) {
      chartMusic.recordUndo(latestChart);
      session.undoBefore = latestChart;
    }
    if (session.unlinkedCopyId) {
      const liveCopy = latestLib.sheetMusic?.find((s) => s.id === session.unlinkedCopyId);
      if (liveCopy && !sameScore(liveCopy, session.lastWritten)) session.unlinkedCopyId = uid();
    }
    const copyId = (session.unlinkedCopyId ??= uid());
    mutate((lib) => {
      updateChartPlacement(lib, chartMusic.chartId, original.id, next, null);
      saveScore(lib, next, copyId);
    });
    session.lastWritten = next;
    session.changed = true;
  }
  function saveEdit(next: DrumSheet, original: DrumSheet) {
    if (!onUpdate) return;
    const targets = original.sourceId
      ? linkedTargets(original.sourceId, {
          chartId: chartMusic.chartId,
          placementId: original.id,
        })
      : { inLibrary: false, places: [] };
    if (original.sourceId && targets.places.length > 0) {
      if (sameScore(next, original)) {
        clearShadowCopy(original);
        return;
      }
      const saveCopy = (edited: DrumSheet) => {
        clearShadowCopy(original);
        const copy = unlinkedMusic(edited);
        onUpdate(copy, original);
        mutate((lib) => saveMusic(lib, copy));
      };
      const updateLinked = (edited: DrumSheet) => {
        clearShadowCopy(original);
        if (!onUpdate(edited, original, true)) mutate((lib) => saveMusic(lib, edited));
      };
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
        onPageLeaveSave: (edited) => saveShadowCopy(original, edited),
        onCancel: () => clearShadowCopy(original),
      });
      return;
    }
    autosaveEdit(next, original);
    const session = editSessionRef.current;
    editSessionRef.current = null;
    if (!session) return;
    if (session.conflictCopyId) {
      showToast('Chart changed. Saved a copy in Sheet Music.', { tone: 'notice' });
    } else if (session.changed && !sameScore(next, original)) {
      chartMusic.showEditToast(
        original.sourceId ? 'Linked score updated' : 'Score updated',
        Boolean(session.undoBefore),
      );
    }
  }
  const linked = !!sheet?.sourceId && library.sheetMusic?.some((s) => s.id === sheet.sourceId);
  const usedIn = sheet?.sourceId
    ? linkedTargets(sheet.sourceId, {
        chartId: chartMusic.chartId,
        placementId: sheet.id,
      }).places
    : undefined;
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
          linkedEdit={Boolean(sheet.sourceId && usedIn?.length)}
          onClose={() => open(null)}
          onEditStart={() => startEditSession(sheet)}
          onScale={onStartScaling ? () => onStartScaling(sheet) : undefined}
          onVisibility={
            onUpdate ? () => onUpdate({ ...sheet, hidden: !sheet.hidden }, sheet) : undefined
          }
          onUnlink={onUpdate && linked ? () => onUpdate(unlinkedMusic(sheet), sheet) : undefined}
          onEdit={onUpdate ? (next) => saveEdit(next, sheet) : undefined}
          onAutosave={onUpdate ? (next) => autosaveEdit(next, sheet) : undefined}
          onPageLeaveSave={onUpdate ? (next) => saveShadowCopy(sheet, next) : undefined}
          onCancel={onUpdate ? () => clearShadowCopy(sheet) : undefined}
          usedIn={usedIn}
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
  placement,
  onPick,
  onClose,
}: {
  sheets: DrumSheet[];
  placement?: {
    bar: number;
    loop: boolean;
    onLoop: (loop: boolean) => void;
    write: () => void;
    attached: DrumSheet[];
    place: (id: string) => void;
  };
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
      title={placement ? 'Add score at bar ' + placement.bar : 'From Sheet Music'}
      actions={
        placement ? (
          <PillHeroButton onClick={placement.write}>
            <Plus size={16} /> Write score
          </PillHeroButton>
        ) : (
          <span className={styles.readOnly}>Choose a score or bar range</span>
        )
      }
      subtitle={sheets.length ? INSERT_NOTE[linked ? 'linked' : 'copy'] : undefined}
      sheetRef={modal}
      initialFocus=".pill-sheet-dismiss"
      onClose={onClose}
    >
      {placement && (
        <>
          <div className={styles.linkChoice} role="group" aria-label="Play score">
            <button
              type="button"
              aria-pressed={!placement.loop}
              onClick={() => placement.onLoop(false)}
            >
              Once
            </button>
            <button
              type="button"
              aria-pressed={placement.loop}
              onClick={() => placement.onLoop(true)}
            >
              Loop
            </button>
          </div>
          {placement.attached.length > 0 && <strong>Already attached</strong>}
          {placement.attached.map((s) => (
            <button
              key={s.id}
              type="button"
              className={styles.pick}
              aria-label={'Place ' + scoreName(s)}
              onClick={() => modal.current?.close({ onAfterClose: () => placement.place(s.id) })}
            >
              <span>
                {scoreName(s)} <small>{scoreMeta(s)}</small>
              </span>
              <DrumScore sheet={openingBars(s)} />
            </button>
          ))}
          {sheets.length > 0 && <strong>Sheet Music</strong>}
        </>
      )}
      {sheets.length > 0 && (
        <>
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
        </>
      )}
    </PillSheet>
  );
}

export type PendingDiscard = {
  deletedId: string;
  placement: DrumSheet;
  target: ChartScoreTarget;
  label: string;
  defaulted?: boolean;
};

export type PendingDiscardController = {
  pending: PendingDiscard | null;
  restoredNotice: string | null;
  start: (item: PendingDiscard) => void;
  undo: (
    onRestored?: (
      placement: DrumSheet,
      target: ChartScoreTarget,
      inserted: boolean,
      cueText?: string,
      defaulted?: boolean,
      label?: string,
    ) => void,
    recordUndo?: (before: Chart) => void,
  ) => void;
  dismiss: () => void;
  /** Drop the inline strip without permanently deleting or handing off a toast (e.g. when a
   * higher-priority sheet action like deleting the section owns the closing toast). */
  defer: () => void;
  pause: () => void;
  resume: () => void;
  setCovered: (covered: boolean) => void;
  showRestored: (message: string) => void;
  /** Returns true the first time a given discard ID asks to scroll its strip into view. */
  claimScroll: (deletedId: string) => boolean;
};

const sameTarget = (a: ChartScoreTarget, b: ChartScoreTarget) =>
  a.chartId === b.chartId &&
  a.kind === b.kind &&
  (a.kind === 'section'
    ? b.kind === 'section' && a.sectionId === b.sectionId
    : b.kind === 'cue' && a.line === b.line && a.placement === b.placement);

const DISCARD_RESUME_MIN_MS = 1500;
const RESTORED_NOTICE_MS = 2800;

/**
 * Timed Undo controller for newly written scores discarded inside an open section or cue sheet.
 * Pausing on hover, focus, or when covered by another sheet matches PillDock toasts; closing the
 * host sheet hands any remaining undo time off to the global toast, and permanent deletion
 * (`forgetDeleted`) runs only on expiry.
 */
export function usePendingDiscard(hidden = false): PendingDiscardController {
  const { mutate, getLibrary } = useWorkspaceActions();
  const { showToast } = useToast();
  const chartMusic = useContext(ChartMusic);
  const [pending, setPending] = useState<PendingDiscard | null>(null);
  const [restoredNotice, setRestoredNotice] = useState<string | null>(null);
  const pendingRef = useRef<PendingDiscard | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedAtRef = useRef(0);
  const remainingRef = useRef(ACTION_TOAST_DURATION);
  const hoverPausedRef = useRef(false);
  const coveredRef = useRef(false);
  const hiddenRef = useRef(hidden);
  const lastScrolledIdRef = useRef<string | null>(null);
  const recordUndoRef = useRef(chartMusic?.recordUndo);

  const isPaused = () => hoverPausedRef.current || coveredRef.current || hiddenRef.current;

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const clearNoticeTimer = () => {
    if (noticeTimerRef.current) {
      clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
  };

  const finalize = () => {
    clearTimer();
    hoverPausedRef.current = false;
    const current = pendingRef.current;
    if (!current) return;
    pendingRef.current = null;
    setPending(null);
    mutate((lib) => forgetDeleted(lib, current.deletedId));
  };

  const defer = () => {
    clearTimer();
    hoverPausedRef.current = false;
    pendingRef.current = null;
    setPending(null);
  };

  const schedule = (delay: number) => {
    clearTimer();
    startedAtRef.current = Date.now();
    remainingRef.current = delay;
    timerRef.current = setTimeout(finalize, delay);
  };

  const pauseNow = () => {
    if (!timerRef.current) return;
    remainingRef.current = Math.max(0, remainingRef.current - (Date.now() - startedAtRef.current));
    clearTimer();
  };

  const resumeIfReady = () => {
    if (isPaused() || !pendingRef.current || timerRef.current) return;
    schedule(Math.max(remainingRef.current, DISCARD_RESUME_MIN_MS));
  };

  const start = (item: PendingDiscard) => {
    clearNoticeTimer();
    setRestoredNotice(null);
    // If an earlier discard was covered or hidden on another page, leave it safely in Recently
    // deleted instead of permanently deleting it unseen.
    const obscured = coveredRef.current || hiddenRef.current;
    if (obscured) {
      clearTimer();
      pendingRef.current = null;
    } else {
      finalize();
    }
    hoverPausedRef.current = false;
    pendingRef.current = item;
    setPending(item);
    if (obscured) remainingRef.current = ACTION_TOAST_DURATION;
    else schedule(ACTION_TOAST_DURATION);
  };

  const undo = (
    onRestored?: (
      placement: DrumSheet,
      target: ChartScoreTarget,
      inserted: boolean,
      cueText?: string,
      defaulted?: boolean,
      label?: string,
    ) => void,
    recordUndo?: (before: Chart) => void,
  ) => {
    clearTimer();
    hoverPausedRef.current = false;
    const current = pendingRef.current;
    if (!current) return;
    pendingRef.current = null;
    setPending(null);
    const beforeChart = getLibrary().charts.find((c) => c.id === current.target.chartId);
    let inserted = false;
    let createdCueText: string | undefined;
    mutate((lib) => {
      restoreDeleted(lib, current.deletedId);
      const res = insertChartScore(lib, current.target, current.placement);
      inserted = res.inserted;
      if (res.createdCue) createdCueText = res.cueText;
    });
    if (inserted && beforeChart) (recordUndo ?? recordUndoRef.current)?.(beforeChart);
    onRestored?.(
      current.placement,
      current.target,
      inserted,
      createdCueText,
      current.defaulted,
      current.label,
    );
  };

  const pause = () => {
    if (hoverPausedRef.current) return;
    hoverPausedRef.current = true;
    pauseNow();
  };

  const resume = () => {
    if (!hoverPausedRef.current) return;
    hoverPausedRef.current = false;
    resumeIfReady();
  };

  const setCovered = (covered: boolean) => {
    if (coveredRef.current === covered) return;
    coveredRef.current = covered;
    if (covered) pauseNow();
    else resumeIfReady();
  };

  const pauseControlRef = useRef({ pauseNow, resumeIfReady });
  useEffect(() => {
    recordUndoRef.current = chartMusic?.recordUndo;
    pauseControlRef.current = { pauseNow, resumeIfReady };
  });

  useEffect(() => {
    if (hiddenRef.current === hidden) return;
    hiddenRef.current = hidden;
    if (hidden) pauseControlRef.current.pauseNow();
    else pauseControlRef.current.resumeIfReady();
  }, [hidden]);

  const showRestored = (message: string) => {
    clearNoticeTimer();
    setRestoredNotice(message);
    noticeTimerRef.current = setTimeout(() => {
      noticeTimerRef.current = null;
      setRestoredNotice(null);
    }, RESTORED_NOTICE_MS);
  };

  const claimScroll = (deletedId: string) => {
    if (lastScrolledIdRef.current === deletedId) return false;
    lastScrolledIdRef.current = deletedId;
    return true;
  };

  useEffect(() => {
    return () => {
      clearTimer();
      clearNoticeTimer();
      const current = pendingRef.current;
      if (!current) return;
      pendingRef.current = null;
      const elapsed = isPaused() || !startedAtRef.current ? 0 : Date.now() - startedAtRef.current;
      const remaining = Math.max(DISCARD_RESUME_MIN_MS, remainingRef.current - elapsed);
      showToast('Score discarded', {
        duration: remaining,
        action: {
          label: 'Undo',
          onClick: () => {
            const beforeChart = getLibrary().charts.find((c) => c.id === current.target.chartId);
            let inserted = false;
            mutate((lib) => {
              restoreDeleted(lib, current.deletedId);
              const res = insertChartScore(lib, current.target, current.placement);
              inserted = res.inserted;
            });
            if (inserted) {
              if (beforeChart) recordUndoRef.current?.(beforeChart);
            } else {
              showToast('Score restored to Sheet Music', { tone: 'notice' });
            }
          },
        },
        onExpire: () => {
          mutate((lib) => forgetDeleted(lib, current.deletedId));
        },
      });
    };
  }, [getLibrary, mutate, showToast]);

  return {
    pending,
    restoredNotice,
    start,
    undo,
    dismiss: finalize,
    defer,
    pause,
    resume,
    setCovered,
    showRestored,
    claimScroll,
  };
}

type AttachmentTarget =
  | { kind: 'section'; sectionId: string }
  | { kind: 'cue'; line: number; placement: LyricCue['placement']; cueText?: string };

type PlacementRequest = {
  bar: number;
  meter: string;
  tempo?: number;
  onPlaced: (id: string) => void;
};
export type AddScoreAt = (request: PlacementRequest) => void;

/** Embedded in the parent form. New and edited scores autosave directly to the chart and Sheet Music. */
export function SheetAttachments({
  draft,
  onChange,
  start,
  label,
  target,
  discard: externalDiscard,
  onAutoCreatedCue,
  reuse,
  meters,
  timeline,
}: {
  timeline?: Omit<
    ComponentProps<typeof SectionBars>,
    'onAdd' | 'scoreActions' | 'music' | 'place' | 'start'
  >;
  draft: SheetsDraft;
  onChange: Dispatch<SetStateAction<SheetsDraft>>;
  start: Tempo;
  /** The section or cue being edited, as its open form names it. */
  label: string;
  /** Where in the chart a newly written score is inserted. */
  target: AttachmentTarget;
  /** Optional host-level discard controller so Undo stays visible across section steps. */
  discard?: PendingDiscardController;
  /** Called when autosave creates (with its saved caption) or removes a brand-new lyric cue. */
  onAutoCreatedCue?: (cueText: string | null) => void;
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
  const { sheets, original } = draft;
  const { meter } = start;
  const tempo = playedTempo(start);
  const activate = (id: string, bar: number) => {
    timeline?.setSelection(bar);
    timeline?.setPicked(id);
    timeline?.setTool('score');
  };
  const { library, mutate, getLibrary } = useWorkspace();
  const host = useContext(ChartMusic);
  if (!host) throw new Error('Chart music host missing');
  const { chartId, title, updateLinked, recordUndo, dropUndo } = host;
  const fullTarget: ChartScoreTarget = useMemo(() => ({ ...target, chartId }), [target, chartId]);
  const fullTargetRef = useRef(fullTarget);
  useEffect(() => {
    fullTargetRef.current = fullTarget;
  });
  const localDiscard = usePendingDiscard();
  const discard = externalDiscard ?? localDiscard;
  const discardRef = useRef(discard);
  useEffect(() => {
    discardRef.current = discard;
  });
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const discardNoticeRef = useRef<HTMLDivElement>(null);
  const discardHadFocusRef = useRef(false);
  const pendingDiscardId = discard.pending?.deletedId;
  useEffect(() => {
    if (!pendingDiscardId) return;
    const frame = requestAnimationFrame(() => {
      if (!discardRef.current.claimScroll(pendingDiscardId)) return;
      discardNoticeRef.current?.scrollIntoView({
        block: 'nearest',
        behavior: prefersReducedMotion() ? 'instant' : 'smooth',
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingDiscardId]);
  useEffect(() => {
    if (!discard.pending && discardHadFocusRef.current) {
      discardHadFocusRef.current = false;
      const add =
        addBtnRef.current ??
        container.current
          ?.closest('form')
          ?.querySelector<HTMLElement>('[data-tool="score"],[data-add-score]');
      add?.focus({ preventScroll: true });
    }
  }, [discard.pending]);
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
  const others = reuse?.sections;
  const openId = reuse?.open.id;
  const began = reuse?.began;
  const reused = useMemo(
    () => reusePairs(others ?? [], openId ?? '', sheets, began),
    [others, openId, sheets, began],
  );
  const { askLinked, linkedPrompt } = useLinkedSave();
  const [editing, setEditing] = useState<{ sheet: DrumSheet; mode: DrumEditorMode } | null>(null);
  /** The placement whose score another tab changed. A toast would sit behind the open form. */
  const [conflict, setConflict] = useState<string>();
  const [picking, setPicking] = useState(false);
  const [choosingMeter, setChoosingMeter] = useState(false);
  const coveredBySheet = Boolean(editing || picking || choosingMeter || linkedPrompt);
  useEffect(() => {
    discardRef.current.setCovered(coveredBySheet);
    return () => discardRef.current.setCovered(false);
  }, [coveredBySheet]);
  const latestSheetsRef = useRef(sheets);
  const latestOriginalRef = useRef(original);
  const latestMetersRef = useRef(meters);
  useEffect(() => {
    latestSheetsRef.current = sheets;
    latestOriginalRef.current = original;
    latestMetersRef.current = meters;
  });
  const newSessionRef = useRef<{
    placementId: string;
    sourceId: string;
    lastWritten: DrumSheet;
    placed: DrumSheet;
    createdCue: boolean;
    defaulted: boolean;
    undoBefore?: Chart;
    conflictCopyId?: string;
  } | null>(null);
  const editSessionRef = useRef<{
    original: DrumSheet;
    lastWritten: DrumSheet;
    storedInChart: boolean;
    storedSourceId?: string;
    chartBaseline?: DrumSheet;
    chartWritten?: DrumSheet;
    undoBefore?: Chart;
    unlinkedCopyId?: string;
    seededCopy?: boolean;
    conflict?: boolean;
  } | null>(null);
  /** Library copies created by "Make a copy" in this open form, so a follow-up edit reuses them. */
  const draftCopiesRef = useRef(new Map<string, { copyId: string; lastWritten: DrumSheet }>());
  const shadowRef = useRef<{
    copyId: string;
    lastWritten: DrumSheet;
    storedInChart: boolean;
  } | null>(null);
  const saved = library.sheetMusic ?? [];
  // The same picker and autosave session serve both the section and the bar inspector.
  const [at, setAt] = useState<PlacementRequest & { loop: boolean }>();
  const place = at && { bar: at.bar, loop: at.loop };
  const available = sheets.filter((s) => !s.playsFrom);
  const write = (signature: string) => {
    setPicking(false);
    if (signature && !supportedMeter(signature)) setChoosingMeter(true);
    else startNew(signature);
  };
  const add: AddScoreAt = (request) => {
    setAt({ ...request, loop: false });
    if (saved.length || available.length) setPicking(true);
    else write(request.meter);
  };
  if (at && !coveredBySheet) setAt(undefined);
  const songId = library.charts.find((c) => c.id === chartId)?.songId ?? '';
  const listed = useListOrder(sheets);
  const offStrip = (s: DrumSheet) => !timeline || !s.playsFrom || s.playsFrom.bar > timeline.count;
  const attached = listed.filter(offStrip);
  // Disable leaves a normal unplaced attachment on save. Until then the exact
  // start, loop length and mute setting are recoverable in one tap.
  const [disabled, setDisabled] = useState<Record<string, PlaysFrom>>({});
  function setPlacement(id: string, playsFrom?: PlaysFrom) {
    if (!playsFrom) {
      const old = sheets.find((sheet) => sheet.id === id)?.playsFrom;
      if (old) setDisabled((previous) => ({ ...previous, [id]: old }));
    }
    onChange((current) => ({
      ...current,
      sheets: current.sheets.map((s) => (s.id === id ? { ...s, playsFrom } : s)),
      defaulted: current.defaulted?.filter((key) => key !== id),
    }));
  }
  const labels = useScoreLabels(listed);
  /** One score is open at a time, and a score on its own starts that way. */
  const [opened, setOpened] = useState<string | null>(
    sheets.length === 1 && offStrip(sheets[0]) ? sheets[0].id : null,
  );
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
  function linkedTargetsFor(sheet: DrumSheet) {
    if (!sheet.sourceId) return { inLibrary: false, places: [] };
    const targets = linkedTargets(sheet.sourceId, { chartId, placementId: sheet.id });
    const stored = new Set(chartSheets().map((s) => s.id));
    const unsaved = latestSheetsRef.current.filter(
      (s) => s.sourceId === sheet.sourceId && s.id !== sheet.id && !stored.has(s.id),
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
    return targets;
  }
  function startNew(chosen: string) {
    const taken = [...(getLibrary().sheetMusic ?? []), ...chartSheets(), ...sheets];
    const name = uniqueGeneratedScoreName(generatedScoreName(title, label), taken.map(scoreName));
    newSessionRef.current = null;
    setEditing({ sheet: { ...newDrumSheet(chosen), name }, mode: 'new' });
  }
  function createEditSession(
    sheet: DrumSheet,
    storedList: readonly DrumSheet[],
  ): NonNullable<typeof editSessionRef.current> {
    const storedBefore = storedList.find((s) => s.id === sheet.id);
    const priorCopy = !sheet.sourceId ? draftCopiesRef.current.get(sheet.id) : undefined;
    const livePriorCopy =
      priorCopy && getLibrary().sheetMusic?.find((s) => s.id === priorCopy.copyId);
    const reuseCopy = Boolean(
      priorCopy &&
      livePriorCopy &&
      sameScore(livePriorCopy, priorCopy.lastWritten) &&
      sameScore(sheet, priorCopy.lastWritten),
    );
    return {
      original: sheet,
      lastWritten: sheet,
      storedInChart: Boolean(storedBefore),
      storedSourceId: storedBefore?.sourceId,
      chartBaseline: storedBefore,
      chartWritten: storedBefore,
      ...(reuseCopy && priorCopy ? { unlinkedCopyId: priorCopy.copyId, seededCopy: true } : {}),
    };
  }
  function openExisting(sheet: DrumSheet) {
    setConflict(undefined);
    const hasOtherLinked = Boolean(sheet.sourceId && linkedTargetsFor(sheet).places.length > 0);
    editSessionRef.current = createEditSession(sheet, original);
    shadowRef.current = null;
    setEditing({ sheet, mode: hasOtherLinked ? 'linked' : 'edit' });
  }
  function insert(sheet: DrumSheet) {
    setPicking(false);
    if (at) at.onPlaced(sheet.id);
    else reveal.current = sheet.id;
    setOpened(at ? null : sheet.id);
    onChange((current) => {
      const playsFrom = place ?? defaultPlace(sheet, current.sheets, meters);
      return {
        ...current,
        sheets: [...current.sheets, playsFrom ? { ...sheet, playsFrom } : sheet],
        ...(!place && playsFrom && { defaulted: [...(current.defaulted ?? []), sheet.id] }),
      };
    });
  }
  const replace = (next: DrumSheet) =>
    change((list) => list.map((s) => (s.id === next.id ? next : s)));
  const replaceBoth = (placementId: string, music: DrumSheet, sourceId: string | null) =>
    onChange((current) => {
      const clean = sourceId === null ? unlinkedMusic(music) : music;
      const follow = (s: DrumSheet) =>
        s.id === placementId ? placeMusic(s, clean, sourceId ?? undefined) : s;
      return {
        ...current,
        sheets: current.sheets.map(follow),
        original: current.original.map(follow),
      };
    });
  function reuseIn(sheet: DrumSheet, places: ReusePlace[], on: boolean) {
    reuse!.onChange((choices) => ({
      ...choices,
      [sheet.id]: {
        ...choices[sheet.id],
        ...Object.fromEntries(places.map(({ section }) => [section.id, on])),
      },
    }));
  }
  function autosaveNew(next: DrumSheet) {
    const session = newSessionRef.current;
    if (!session) {
      const placementId = editing?.sheet.id ?? next.id;
      const sourceId = uid();
      const playsFrom =
        place ?? defaultPlace(next, latestSheetsRef.current, latestMetersRef.current);
      const beforeChart = getLibrary().charts.find((c) => c.id === chartId);
      let placed: DrumSheet = playsFrom
        ? { ...linkedMusicCopy({ ...next, id: sourceId }, placementId), playsFrom }
        : linkedMusicCopy({ ...next, id: sourceId }, placementId);
      let createdCue = false;
      let createdCueText: string | undefined;
      mutate((lib) => {
        const score = saveScore(lib, next, sourceId);
        placed = playsFrom
          ? { ...linkedMusicCopy(score, placementId), playsFrom }
          : linkedMusicCopy(score, placementId);
        const res = insertChartScore(lib, fullTargetRef.current, placed);
        createdCue = res.createdCue;
        createdCueText = res.cueText;
      });
      if (beforeChart) recordUndo(beforeChart);
      if (createdCue && createdCueText !== undefined) onAutoCreatedCue?.(createdCueText);
      newSessionRef.current = {
        placementId,
        sourceId,
        lastWritten: next,
        placed,
        createdCue,
        defaulted: !place && Boolean(playsFrom),
        undoBefore: beforeChart,
      };
      onChange((current) => ({
        ...current,
        sheets: [...current.sheets, placed],
        original: [...current.original, placed],
        ...(!place && playsFrom && { defaulted: [...(current.defaulted ?? []), placementId] }),
      }));
      return;
    }
    const otherSheets = latestSheetsRef.current.filter((s) => s.id !== session.placementId);
    const nextPlaysFrom = place ?? defaultPlace(next, otherSheets, latestMetersRef.current);
    const placeChanged = !samePlaysFrom(session.placed.playsFrom, nextPlaysFrom);
    if (sameScore(next, session.lastWritten) && !placeChanged) return;
    if (session.conflictCopyId) {
      const liveCopy = getLibrary().sheetMusic?.find((s) => s.id === session.conflictCopyId);
      if (liveCopy && !sameScore(liveCopy, session.lastWritten)) session.conflictCopyId = uid();
      mutate((lib) => {
        saveScore(lib, next, session.conflictCopyId);
      });
      session.lastWritten = next;
      return;
    }
    const liveLib = getLibrary().sheetMusic?.find((s) => s.id === session.sourceId);
    if (liveLib && !sameScore(liveLib, session.lastWritten)) {
      const copyId = uid();
      session.conflictCopyId = copyId;
      mutate((lib) => {
        saveScore(lib, next, copyId);
      });
      session.lastWritten = next;
      setConflict(session.placementId);
      return;
    }
    mutate((lib) => {
      syncLinkedScore(lib, session.sourceId, next);
      if (placeChanged)
        setChartPlacementPlaysFrom(lib, chartId, session.placementId, nextPlaysFrom);
    });
    session.lastWritten = next;
    const updatedPlaced = placeMusic(session.placed, next, session.sourceId);
    if (nextPlaysFrom) updatedPlaced.playsFrom = nextPlaysFrom;
    else delete updatedPlaced.playsFrom;
    session.placed = updatedPlaced;
    session.defaulted = !place && Boolean(nextPlaysFrom);
    onChange((current) => {
      const synced = updateLinkedDraft(current, session.sourceId, next);
      if (!placeChanged) return synced;
      const setPlace = (list: DrumSheet[]) =>
        list.map((s) => {
          if (s.id !== session.placementId) return s;
          const copy = { ...s };
          if (nextPlaysFrom) copy.playsFrom = nextPlaysFrom;
          else delete copy.playsFrom;
          return copy;
        });
      const restDefaulted = (synced.defaulted ?? []).filter((id) => id !== session.placementId);
      return {
        sheets: setPlace(synced.sheets),
        original: setPlace(synced.original),
        ...(nextPlaysFrom
          ? { defaulted: [...restDefaulted, session.placementId] }
          : restDefaulted.length
            ? { defaulted: restDefaulted }
            : {}),
      };
    });
  }
  function finishNew(next: DrumSheet) {
    autosaveNew(next);
    const id = newSessionRef.current?.placementId ?? editing?.sheet.id;
    if (id && at) at.onPlaced(id);
    else if (id) reveal.current = id;
    if (id) setOpened(at ? null : id);
    newSessionRef.current = null;
  }
  function discardNew(emptyOnly: boolean) {
    const session = newSessionRef.current;
    newSessionRef.current = null;
    if (!session) return;
    const { placementId, sourceId, lastWritten, placed, createdCue, undoBefore, conflictCopyId } =
      session;
    const targetId = conflictCopyId ?? sourceId;
    if (undoBefore) dropUndo(undoBefore);
    onChange((current) => ({
      ...current,
      sheets: current.sheets.filter((s) => s.id !== placementId),
      original: current.original.filter((s) => s.id !== placementId),
      ...(current.defaulted && {
        defaulted: current.defaulted.filter((id) => id !== placementId),
      }),
    }));
    if (emptyOnly) {
      let removedCue = false;
      mutate((lib) => {
        const res = removeChartScore(lib, fullTargetRef.current, placementId, createdCue);
        removedCue = res.removedCue;
        removeLibraryScoreIfUnchanged(lib, targetId, lastWritten);
      });
      if (removedCue) onAutoCreatedCue?.(null);
      return;
    }
    let deletedId: string | undefined;
    let removedPlacement: DrumSheet | undefined;
    let removedCue = false;
    const targetSnap = fullTargetRef.current;
    mutate((lib) => {
      const res = removeChartScore(lib, targetSnap, placementId, createdCue);
      removedPlacement = res.removed;
      removedCue = res.removedCue;
      const live = lib.sheetMusic?.find((s) => s.id === targetId);
      if (live && sameScore(live, lastWritten)) {
        deletedId = moveToDeleted(lib, 'score', targetId);
      }
    });
    if (removedCue) onAutoCreatedCue?.(null);
    if (!deletedId) return;
    discard.start({
      deletedId,
      placement: removedPlacement ?? placed,
      target: targetSnap,
      label,
      defaulted: session.defaulted,
    });
  }
  function autosaveExisting(next: DrumSheet, originalSheet: DrumSheet) {
    const session =
      editSessionRef.current?.original.id === originalSheet.id
        ? editSessionRef.current
        : (editSessionRef.current = createEditSession(originalSheet, latestOriginalRef.current));
    if (sameScore(next, session.lastWritten)) return;
    const { sourceId } = originalSheet;
    const nextUnlinkedCopyId = () => {
      if (session.unlinkedCopyId) {
        const liveCopy = getLibrary().sheetMusic?.find((s) => s.id === session.unlinkedCopyId);
        if (liveCopy && !sameScore(liveCopy, session.lastWritten)) {
          session.unlinkedCopyId = uid();
          session.seededCopy = false;
        }
      }
      return (session.unlinkedCopyId ??= uid());
    };
    const saveDetached = (edited: DrumSheet) => {
      const copyId = nextUnlinkedCopyId();
      mutate((lib) => {
        saveScore(lib, edited, copyId);
      });
      replace(placeMusic(originalSheet, unlinkedMusic(edited), undefined));
      session.lastWritten = edited;
    };
    if (session.conflict) {
      saveDetached(next);
      return;
    }
    if (!sourceId) {
      const livePlacement = session.storedInChart
        ? chartSheets().find((s) => s.id === originalSheet.id)
        : undefined;
      const expectedPlacement = session.chartWritten ?? session.lastWritten;
      const placementConflict =
        session.storedInChart && (!livePlacement || !sameScore(livePlacement, expectedPlacement));
      if (sameScore(next, originalSheet)) {
        const prevCopyId = session.unlinkedCopyId;
        const prevWritten = session.lastWritten;
        const baseline = session.chartBaseline ?? originalSheet;
        if (!session.seededCopy) session.unlinkedCopyId = undefined;
        let relinkId: string | null = null;
        mutate((lib) => {
          if (session.storedInChart && !placementConflict) {
            const liveSource = session.storedSourceId
              ? lib.sheetMusic?.find((s) => s.id === session.storedSourceId)
              : undefined;
            relinkId =
              session.storedSourceId && liveSource && sameScore(liveSource, baseline)
                ? session.storedSourceId
                : null;
            updateChartPlacement(lib, chartId, originalSheet.id, baseline, relinkId);
          }
          if (prevCopyId) {
            if (session.seededCopy) {
              const liveCopy = lib.sheetMusic?.find((s) => s.id === prevCopyId);
              if (liveCopy && sameScore(liveCopy, prevWritten)) {
                saveScore(lib, originalSheet, prevCopyId);
                draftCopiesRef.current.set(originalSheet.id, {
                  copyId: prevCopyId,
                  lastWritten: originalSheet,
                });
              }
            } else {
              removeLibraryScoreIfUnchanged(lib, prevCopyId, prevWritten);
            }
          }
        });
        if (session.storedInChart && !placementConflict) {
          session.chartWritten = baseline;
          if (relinkId || !sameScore(baseline, originalSheet)) {
            const restoredSourceId = relinkId ?? undefined;
            onChange((current) => ({
              ...current,
              sheets: current.sheets.map((s) =>
                s.id === originalSheet.id
                  ? placeMusic(s, unlinkedMusic(originalSheet), undefined)
                  : s,
              ),
              original: current.original.map((s) =>
                s.id === originalSheet.id ? placeMusic(s, baseline, restoredSourceId) : s,
              ),
            }));
          } else {
            replaceBoth(originalSheet.id, originalSheet, null);
          }
        } else if (session.storedInChart && placementConflict && livePlacement) {
          replaceBoth(originalSheet.id, livePlacement, livePlacement.sourceId ?? null);
        } else {
          replace(placeMusic(originalSheet, unlinkedMusic(originalSheet), undefined));
        }
        if (!placementConflict && session.undoBefore) {
          dropUndo(session.undoBefore);
          session.undoBefore = undefined;
        }
        session.lastWritten = next;
        return;
      }
      const copyId = nextUnlinkedCopyId();
      if (session.storedInChart) {
        if (placementConflict) {
          session.conflict = true;
          saveDetached(next);
          setConflict(originalSheet.id);
          return;
        }
        const before = getLibrary().charts.find((c) => c.id === chartId);
        if (!session.undoBefore && before) {
          recordUndo(before);
          session.undoBefore = before;
        }
        mutate((lib) => {
          updateChartPlacement(lib, chartId, originalSheet.id, next, null);
          saveScore(lib, next, copyId);
        });
        session.chartWritten = next;
        draftCopiesRef.current.set(originalSheet.id, { copyId, lastWritten: next });
        replaceBoth(originalSheet.id, next, null);
      } else {
        mutate((lib) => {
          saveScore(lib, next, copyId);
        });
        draftCopiesRef.current.set(originalSheet.id, { copyId, lastWritten: next });
        replace(placeMusic(originalSheet, unlinkedMusic(next), undefined));
      }
      session.lastWritten = next;
      return;
    }
    const before = latestOriginalRef.current.find((s) => s.id === originalSheet.id);
    const livePlacement = chartSheets().find((s) => s.id === originalSheet.id);
    const liveLibrary = getLibrary().sheetMusic?.find((s) => s.id === sourceId);
    const placementChanged =
      before &&
      (!livePlacement ||
        livePlacement.sourceId !== before.sourceId ||
        !sameScore(livePlacement, session.lastWritten));
    if (placementChanged || (liveLibrary && !sameScore(liveLibrary, session.lastWritten))) {
      session.conflict = true;
      saveDetached(next);
      setConflict(originalSheet.id);
      return;
    }
    const beforeChart = getLibrary().charts.find((c) => c.id === chartId);
    if (!session.undoBefore && beforeChart && session.storedInChart) {
      recordUndo(beforeChart);
      session.undoBefore = beforeChart;
    }
    mutate((lib) => {
      syncLinkedScore(lib, sourceId, next);
    });
    onChange((current) => updateLinkedDraft(current, sourceId, next));
    session.lastWritten = next;
    if (sameScore(next, originalSheet) && session.undoBefore) {
      dropUndo(session.undoBefore);
      session.undoBefore = undefined;
    }
  }
  function saveShadowCopy(originalSheet: DrumSheet, next: DrumSheet) {
    const existingShadow = shadowRef.current;
    const latestLib = getLibrary();
    const liveCopy =
      existingShadow && latestLib.sheetMusic?.find((s) => s.id === existingShadow.copyId);
    const copyId =
      existingShadow && (!liveCopy || sameScore(liveCopy, existingShadow.lastWritten))
        ? existingShadow.copyId
        : uid();
    const storedInChart =
      existingShadow?.storedInChart ??
      latestOriginalRef.current.some((s) => s.id === originalSheet.id);
    const expectedPlacement = existingShadow ? existingShadow.lastWritten : originalSheet;
    mutate((lib) => {
      saveScore(lib, next, copyId);
      if (storedInChart) {
        const chart = lib.charts.find((c) => c.id === chartId);
        const live = chart && allSheets(chart.content).find((s) => s.id === originalSheet.id);
        if (live && sameScore(live, expectedPlacement)) {
          updateChartPlacement(lib, chartId, originalSheet.id, next, null);
        }
      }
    });
    shadowRef.current = { copyId, lastWritten: next, storedInChart };
  }
  function clearShadowCopy(originalSheet: DrumSheet) {
    const shadow = shadowRef.current;
    shadowRef.current = null;
    if (!shadow) return;
    mutate((lib) => {
      removeLibraryScoreIfUnchanged(lib, shadow.copyId, shadow.lastWritten);
      if (shadow.storedInChart) {
        const chart = lib.charts.find((c) => c.id === chartId);
        const live = chart && allSheets(chart.content).find((s) => s.id === originalSheet.id);
        if (live && sameScore(live, shadow.lastWritten)) {
          const liveSource = originalSheet.sourceId
            ? lib.sheetMusic?.find((s) => s.id === originalSheet.sourceId)
            : undefined;
          updateChartPlacement(
            lib,
            chartId,
            originalSheet.id,
            liveSource ?? originalSheet,
            originalSheet.sourceId ?? null,
          );
        }
      }
    });
  }
  function save(next: DrumSheet) {
    if (!editing) return;
    if (editing.mode === 'new') return finishNew(next);
    const originalSheet = editing.sheet;
    if (editing.mode === 'edit') {
      autosaveExisting(next, originalSheet);
      editSessionRef.current = null;
      return;
    }
    // editing.mode === 'linked'
    if (sameScore(next, originalSheet)) {
      clearShadowCopy(originalSheet);
      return;
    }
    const { sourceId } = originalSheet;
    const saveCopy = (edited: DrumSheet) => {
      clearShadowCopy(originalSheet);
      const copy = unlinkedMusic(edited);
      const copyId = uid();
      mutate((lib) => {
        saveScore(lib, copy, copyId);
      });
      draftCopiesRef.current.set(originalSheet.id, { copyId, lastWritten: copy });
      replace(copy);
    };
    if (!sourceId) return saveCopy(next);
    const updateAll = (edited: DrumSheet) => {
      clearShadowCopy(originalSheet);
      // Another tab may have changed, unlinked or removed the score since this form opened.
      const before = latestOriginalRef.current.find((s) => s.id === originalSheet.id);
      const livePlacement = chartSheets().find((s) => s.id === originalSheet.id);
      const liveLibrary = getLibrary().sheetMusic?.find((s) => s.id === sourceId);
      const placementChanged =
        before &&
        (!livePlacement ||
          livePlacement.sourceId !== before.sourceId ||
          !sameScore(livePlacement, originalSheet));
      if (placementChanged || (liveLibrary && !sameScore(liveLibrary, originalSheet))) {
        saveCopy(edited);
        setConflict(edited.id);
        return;
      }
      updateLinked(sourceId, edited);
      onChange((current) => updateLinkedDraft(current, sourceId, edited));
    };
    const targets = linkedTargetsFor(originalSheet);
    if (!targets.places.length) return updateAll(next);
    askLinked({
      ...CHART_LINK_PROMPT,
      original: originalSheet,
      next,
      message: linkedSaveMessage(targets, 'chart'),
      sourceMeter: meter,
      chartId,
      tempo,
      onCopy: saveCopy,
      onUpdate: updateAll,
      onPageLeaveSave: (edited) => saveShadowCopy(originalSheet, edited),
      onCancel: () => clearShadowCopy(originalSheet),
    });
  }
  function actions(sheet: DrumSheet) {
    const index = listed.indexOf(sheet);
    const onStrip = !offStrip(sheet);
    const visibility = onStrip
      ? sheet.hidden
        ? 'Show score inline'
        : 'Hide score inline'
      : sheet.hidden
        ? 'Show inline'
        : 'Hide this sheet';
    return (
      <div key={sheet.id} className={styles.scoreActions}>
        <button
          type="button"
          className={onStrip ? styles.editClip : styles.pick}
          data-attachment={sheet.id}
          aria-label={'Edit ' + labels.label(sheet, index)}
          aria-describedby={onStrip ? undefined : labels.description(index)}
          onClick={() => openExisting(sheet)}
        >
          {onStrip ? (
            <>
              <Pencil size={15} /> Edit score <span>{scoreMeta(sheet)}</span>
            </>
          ) : (
            <DrumScore sheet={sheet} musicScale={0.75} id={labels.description(index)} />
          )}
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
            aria-label={`${visibility} · ${index + 1} · ${scoreName(sheet)}`}
            onClick={() => replace({ ...sheet, hidden: !sheet.hidden })}
          >
            {sheet.hidden ? <Eye size={16} /> : <EyeOff size={16} />}
            {visibility}
          </button>
          <button
            type="button"
            className={styles.action}
            aria-label={'Remove ' + labels.label(sheet, index)}
            aria-describedby={onStrip ? undefined : labels.description(index)}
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
        {meters !== undefined && sheet.playsFrom && (onStrip || !timeline) && (
          <PlayScoresSwitch songId={songId} />
        )}
      </div>
    );
  }
  return (
    <div ref={container}>
      {timeline ? (
        <SectionBars
          {...timeline}
          start={start}
          music={draft}
          place={setPlacement}
          onAdd={add}
          scoreActions={actions}
        />
      ) : (
        <div className={styles.tools}>
          <button
            ref={addBtnRef}
            type="button"
            className={styles.action}
            onClick={() => write(meter)}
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
      )}
      {discard.pending ? (
        <div
          ref={discardNoticeRef}
          className={styles.discardNotice}
          role="status"
          onMouseEnter={discard.pause}
          onMouseLeave={discard.resume}
          onFocus={() => {
            discardHadFocusRef.current = true;
            discard.pause();
          }}
          onBlur={(event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
            discardHadFocusRef.current = false;
            discard.resume();
          }}
        >
          <span>
            {sameTarget(discard.pending.target, fullTarget)
              ? 'Score discarded'
              : `Score discarded from ${discard.pending.label}`}
          </span>
          <span className={styles.discardActions}>
            <button
              type="button"
              className={styles.discardUndo}
              onClick={() => {
                const restoringHere = sameTarget(discard.pending!.target, fullTargetRef.current);
                discardHadFocusRef.current = !restoringHere;
                discard.undo(
                  (restored, restoredTarget, inserted, cueText, wasDefaulted, restoredLabel) => {
                    if (!inserted) {
                      discardHadFocusRef.current = true;
                      discard.showRestored('Score restored to Sheet Music');
                      return;
                    }
                    if (!sameTarget(restoredTarget, fullTargetRef.current)) {
                      discard.showRestored(
                        restoredLabel ? `Score restored to ${restoredLabel}` : 'Score restored',
                      );
                      return;
                    }
                    if (cueText !== undefined) onAutoCreatedCue?.(cueText);
                    reveal.current = restored.id;
                    if (offStrip(restored)) setOpened(restored.id);
                    else activate(restored.id, restored.playsFrom!.bar);
                    onChange((current) => {
                      if (current.sheets.some((s) => s.id === restored.id)) return current;
                      return {
                        ...current,
                        sheets: [...current.sheets, restored],
                        original: [...current.original, restored],
                        ...(wasDefaulted && {
                          defaulted: [...(current.defaulted ?? []), restored.id],
                        }),
                      };
                    });
                  },
                  recordUndo,
                );
              }}
            >
              Undo
            </button>
            <button
              type="button"
              className={styles.discardDismiss}
              aria-label="Dismiss"
              onClick={() => {
                discardHadFocusRef.current = true;
                discard.dismiss();
              }}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </span>
        </div>
      ) : (
        discard.restoredNotice && (
          <div className={styles.discardNotice} role="status">
            <span>{discard.restoredNotice}</span>
          </div>
        )
      )}
      {timeline && attached.length > 0 && <div className={styles.offStrip}>Off timeline</div>}
      {attached.map((sheet) => (
        <ScoreRow
          key={sheet.id}
          sheet={sheet}
          sheets={sheets}
          meters={meters}
          meta={scoreMeta(sheet)}
          restore={
            timeline &&
            !sheet.playsFrom &&
            disabled[sheet.id] && (
              <button
                type="button"
                className={styles.action}
                aria-label={`Restore ${scoreName(sheet)} at bar ${disabled[sheet.id].bar}`}
                onClick={() => setPlacement(sheet.id, disabled[sheet.id])}
              >
                Restore
              </button>
            )
          }
          open={opened === sheet.id}
          onToggle={() => setOpened(opened === sheet.id ? null : sheet.id)}
        >
          {meters !== undefined && (
            <PlaysWith
              sheet={sheet}
              sheets={sheets}
              meters={meters}
              previous={disabled[sheet.id]}
              onChange={(playsFrom) => {
                if (timeline && playsFrom && playsFrom.bar <= timeline.count) {
                  setOpened(null);
                  activate(sheet.id, playsFrom.bar);
                }
                setPlacement(sheet.id, playsFrom);
              }}
            />
          )}
          {actions(sheet)}
        </ScoreRow>
      ))}
      {(editing || picking || choosingMeter || linkedPrompt) &&
        createPortal(
          <>
            {choosingMeter && (
              <ExampleMeter
                meter={at?.meter ?? meter}
                onClose={() => setChoosingMeter(false)}
                onPick={startNew}
              />
            )}
            {editing && (
              <DrumEditor
                initial={editing.sheet}
                mode={editing.mode}
                insert={editing.mode === 'new'}
                sourceMeter={at?.meter ?? meter}
                tempo={at ? at.tempo : tempo}
                chartId={chartId}
                onSave={save}
                onAutosave={
                  editing.mode === 'new'
                    ? autosaveNew
                    : editing.mode === 'edit'
                      ? (next) => autosaveExisting(next, editing.sheet)
                      : undefined
                }
                onPageLeaveSave={
                  editing.mode === 'linked'
                    ? (next) => saveShadowCopy(editing.sheet, next)
                    : undefined
                }
                onCancel={
                  editing.mode === 'linked' ? () => clearShadowCopy(editing.sheet) : undefined
                }
                onDiscard={editing.mode === 'new' ? discardNew : undefined}
                onClose={() => setEditing(null)}
              />
            )}
            {picking && (
              <MusicPicker
                sheets={saved}
                onPick={insert}
                onClose={() => setPicking(false)}
                placement={
                  at && {
                    bar: at.bar,
                    loop: at.loop,
                    onLoop: (loop) => setAt({ ...at, loop }),
                    write: () => write(at.meter),
                    attached: available,
                    place: (id) => {
                      at.onPlaced(id);
                      setPicking(false);
                      onChange((current) => ({
                        ...current,
                        sheets: current.sheets.map((s) =>
                          s.id === id ? { ...s, playsFrom: place } : s,
                        ),
                        defaulted: current.defaulted?.filter((key) => key !== id),
                      }));
                    },
                  }
                }
              />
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
