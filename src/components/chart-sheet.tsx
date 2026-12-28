'use client';

import { AppLink as Link } from './app-link';
import { preloadRoute, replaceUrl, useAppRouter as useRouter } from '@/lib/navigation';
import {
  Suspense,
  useEffect,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type RefObject,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import {
  Activity,
  ArrowLeftRight,
  AudioWaveform,
  Check,
  ChevronLeft,
  FileText,
  Gauge,
  ListChecks,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Music2,
  NotebookPen,
  Pause,
  Pencil,
  PinOff,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  ScanText,
  Scissors,
  Search,
  SlidersVertical,
  Sun,
  TextCursorInput,
  Type,
  Undo2,
  X,
} from 'lucide-react';
import { Fragment, isValidElement } from 'react';
import { LyricCueBetweenRule, LyricCueEndNote, LyricCueSheet } from './lyric-cue-sheet';
import {
  ChartMusic,
  CueMusic,
  HoldChart,
  MusicReader,
  SheetScaleBar,
  SheetScaleShelf,
  useChartMusic,
  useMusicWarning,
} from './sheet-music';
import {
  allSheets,
  mapSheets,
  placeMusic,
  reconcileSheets,
  sameScore,
  unlinkedMusic,
  visibleChartSheets,
  type DrumSheet,
  type SheetsDraft,
} from '@/lib/drums';
import { SectionLyricsReader } from './section-lyrics';
import { lazyView } from '@/lib/lazy-view';
import { analyzeInWorker } from '@/lib/analyze-client';
import {
  contentHash,
  contentSheetIds,
  lostSheetIds,
  duplicateChart,
  restoreChartSnapshot,
  sourceAnalysisKey,
  type Section,
  type Chart,
  type LyricCue,
  type LyricSource,
  type Library,
  type Song,
} from '@/lib/model-core';
import { plainLyrics } from '@/lib/lyrics';
import { scorePlaces, silencedNote } from '@/lib/score-moves';
import { linkReused } from '@/lib/score-reuse';
import { attachLyricTiming, parseLyrics } from '@/lib/sectioning';
import { hasAnalysisBaseline, isUntouchedLyricStart } from '@/lib/slicing-state';
import { wakeContext } from '@/lib/audio-session';
import { downloadProjectBackup } from '@/lib/backup';
import { artistLabel, bpmLabel, pluralize, removedCueMessage } from '@/lib/format';
import { prefersReducedMotion } from '@/lib/motion';
import { fadeViews, holdView } from '@/lib/view-fade';
import {
  applySectionEditDraft,
  followedEditSummary,
  redetectWithEdits,
  chartHasLyrics,
  chartRowPaddingPx,
  confirmAllUncertainBars,
  preferredView,
  resolvedSheetLines,
  sectionDoubt,
  sectionsToCheck,
  sheetLabel,
  showAutoDetect,
  type SectionEditDraft,
} from '@/lib/sheet';
import {
  countInBeatLabel,
  countInBeats,
  setClickLevel,
  startClickLoop,
  type ClickOptions,
} from '@/lib/count-in';
import { takeAdded } from '@/lib/just-added';
import { buildLyricTimeline, buildSectionTimeline, isFollowSection } from '@/lib/play-follow';
import { scoreTempo } from '@/lib/playback/chart-tempo';
import { usePlayFollow } from './use-play-follow';
import { usePlayClick, type PlayCount } from './use-play-click';
import { usePlayGrooves } from './use-play-grooves';
import { useChartPlayhead } from './use-chart-playhead';
import type { ChartPlayheadController } from './score-stage';
import { useChartMixer } from './use-chart-mixer';
import { PlayTransport } from './play-transport';
import { useArrange, type Arrange } from './use-arrange';
import { ChartNotes, ChartNotesSheet } from './chart-notes';
import { useWakeLock } from '@/lib/wake-lock';
import { useChartHistory, useWorkspace } from './workspace';
import { usePreferences } from './preferences';
import { useToast } from './toast';
import { useBackupCheck } from './use-backup-check';
import { chartDisplayNames, chartsForSong, songHubHref } from '@/lib/chart-names';
import { applyTimingReview, type TimingReview } from '@/lib/timing-review';
import { useTimingReview } from './use-timing-review';
import { TempoLoading, TimingPrompt, type TimingController } from './timing-prompt';
import { useSheetAudio } from './sheet-audio';
import { useAudioActions } from './audio';
import {
  adjustSectionBoundary,
  applyTapSplit,
  boundaryAdjustRefusal,
  canApplyTapSplit,
  planTapSplit,
} from '@/lib/reference-media/tap-split';
import { keepBeats } from '@/lib/reference-media/anchor';
import { useReferenceMedia, type MovedStart } from './use-reference-media';
import type { StageSplitControls } from './reference-media';
import { ReferenceRestore, RestoringStage } from './reference-restore';
import { analyzeChartTempoSuggestion, applyAutoTimingToChart } from '@/lib/bar-detection';
import { sectionStart } from '@/lib/section-tempo';
import {
  applyTempoReading,
  setSongBpm,
  setSongMeter,
  songTempo,
  type TempoReading,
} from '@/lib/song-tempo';
import { clickSeconds, tempoText, tempoWords, type Tempo, type TempoUnit } from '@/lib/tempo-unit';
import { TextSizeScrub } from './text-size-scrub';
import { PillMenuButton } from './shell';
import { ChartNotFound } from './not-found';
import { SongArt } from './song-art';
import { ListenCover } from './listen-on';
import { FIND_SONG } from '@/lib/new-chart-events';
import { PillSearchBar, usePillSearch } from './song-search';
import { Button, ErrorMessage, IconButton, MetronomeIcon } from './ui';
import {
  PillCell,
  PillChoiceStrip,
  PillDock,
  PillHeroButton,
  PillIconCell,
  PillViewToggle,
} from './pill-dock';
import {
  availableSongViews,
  gigHref,
  gigSongView,
  isEdgeSwipeStart,
  resolveSetlistEntry,
  resolveSetlistEntryView,
  setChartGigPinnedView,
  setSetlistEntryLastView,
  setSetlistEntryPinnedView,
  standaloneGigHref,
  swipeDirection,
} from '@/lib/setlists';
import type { GigContext } from './gig';
import { GigDockSlot } from './gig-pager';
import { ChartTimeline } from './chart-timeline';

import {
  CutPageLazy as CutPage,
  GigDockLazy as GigDock,
  QuickInputLazy as QuickInput,
} from './chart-subviews';
const ShareSheet = lazyView(() => import('./share-sheet').then((m) => m.ShareSheet));
const ReferenceStage = lazyView(() => import('./reference-media').then((m) => m.ReferenceStage));
const ReferenceMediaSheet = lazyView(() =>
  import('./reference-media-sheet').then((m) => m.ReferenceMediaSheet),
);
const ChartMixerSheet = lazyView(() =>
  import('./chart-mixer-sheet').then((m) => m.ChartMixerSheet),
);
const ChartActionsSheet = lazyView(() =>
  import('./chart-actions').then((m) => m.ChartActionsSheet),
);
const TimingInspector = lazyView(() => import('./timing-inspector').then((m) => m.TimingInspector));
const EditLyricsSheet = lazyView(() =>
  import('./edit-lyrics-sheet').then((m) => m.EditLyricsSheet),
);
const SectionLyricEditor = lazyView(() =>
  import('./section-lyric-editor').then((m) => m.SectionLyricEditor),
);
const SourceImport = lazyView(() => import('./source-import').then((m) => m.SourceImport));
const DeleteItemDialog = lazyView(() => import('./delete-item').then((m) => m.DeleteItemDialog));
const LyricSizeControl = lazyView(() => import('./lyric-size').then((m) => m.LyricSizeControl));
import {
  applyDetectionOnOpen,
  applyFoundLyrics,
  applyRedetectedSections,
  applySectionLyricsCopy,
  canonicalCueSlot,
  normalizeLyricCues,
  remapLyricsAndCues,
  removeLyricCue,
  shouldOfferCutPrompt,
  toggleChartPinnedLine,
  unpinAllLyrics,
  upsertLyricCue,
} from '@/lib/cut';
import { focusInPlace } from './use-visual-viewport';

/** Warm the More sheet and the sheets it morphs into, so its first open isn't a chunk fetch. */
function preloadMoreSheets() {
  // A failed warm-up is harmless: lazyView retries on the real open.
  for (const view of [
    ChartActionsSheet,
    DeleteItemDialog,
    EditLyricsSheet,
    ReferenceMediaSheet,
    ShareSheet,
    SourceImport,
  ]) {
    view.preload().catch(() => {});
  }
}

const WIDE_READER = '(min-width: 1100px)';
function subscribeWidth(notify: () => void) {
  const media = window.matchMedia(WIDE_READER);
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
}
const wideReader = () => window.matchMedia(WIDE_READER).matches;
const narrowReader = () => false;
/** The longest Play waits for the click's audio to start before counting in without it. */
const CLICK_WAKE_LIMIT_MS = 600;
type ReaderView = 'chart' | 'lyrics' | 'both';

type EditorProps = {
  id: string;
  gig?: GigContext;
  quick?: boolean;
  cut?: boolean;
  snapshot?: { chart: Chart; song: Song };
};

/** Charts already told this session that no tempo was found. */
const tempoNoticeShown = new Set<string>();
export function EditorView(props: EditorProps) {
  const { library } = useWorkspace();
  const [held, hold] = useState<Library | null>(null);
  return (
    <HoldChart value={hold}>
      <ChartReader {...props} library={held ?? library} held={!!held} />
    </HoldChart>
  );
}

/** Undo's snapshots of edits that moved nothing under a recording. They outlive the page, as Undo does. */
const tapeHistory = new WeakMap<Chart, Partial<MovedStart>>();

function ChartReader({
  id,
  gig,
  snapshot,
  quick = false,
  cut = false,
  library,
  held,
}: EditorProps & { library: Library; held: boolean }) {
  const { mutate, editChart, getLibrary } = useWorkspace();
  const { prefs } = usePreferences();
  const { showToast, dismissToast } = useToast();
  const { reportBackup } = useBackupCheck();
  const recalcToastIdRef = useRef<number | null>(null);
  /** The edit being made on a recording's waveform, and the snapshot that undoes it. */
  const tapeRef = useRef<{ snapshot?: Chart } | null>(null);
  /** Where scores played before the open tempo sheet's first edit, which it says as it closes. */
  const placesRef = useRef<ReturnType<typeof scorePlaces> | null>(null);
  /** What the last change kept from playing, for the one toast that follows it. */
  const silencedRef = useRef('');
  const withSilenced = (message: string) =>
    [message, silencedRef.current].filter(Boolean).join('. ');
  const clearRecalcToast = useCallback(() => {
    if (recalcToastIdRef.current !== null) {
      dismissToast(recalcToastIdRef.current);
      recalcToastIdRef.current = null;
    }
  }, [dismissToast]);
  useEffect(() => clearRecalcToast, [clearRecalcToast]);
  const router = useRouter();
  const audioActions = useAudioActions();
  const [dockMode, setDockMode] = useState<'idle' | 'search' | 'audio' | 'view'>('idle');
  const [audioDetails, setAudioDetails] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [moreMounted, setMoreMounted] = useState(false);
  // Fetch the More sheet once the chart is idle; hover/touch on its button covers Save-Data.
  const warmMore = !gig;
  useEffect(() => {
    if (!warmMore) return;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } })
      .connection;
    if (connection?.saveData) return;
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(preloadMoreSheets, { timeout: 2000 });
      return () => window.cancelIdleCallback(handle);
    }
    const handle = window.setTimeout(preloadMoreSheets, 500);
    return () => window.clearTimeout(handle);
  }, [warmMore]);
  const chart = snapshot?.chart ?? library.charts.find((item) => item.id === id);
  const song = snapshot?.song ?? library.songs.find((item) => item.id === chart?.songId);
  const [gigLocalView, setGigLocalView] = useState<'chart' | 'lyrics' | undefined>(
    gig?.requestedView,
  );
  const view = chart
    ? gig
      ? gig.entry
        ? resolveSetlistEntryView(chart, gig.entry, gigLocalView ?? gig.requestedView)
        : gigSongView(chart, gigLocalView ?? gig.requestedView, {
            defaultView: prefs.defaultView,
          })
      : preferredView(chart, { defaultView: prefs.defaultView })
    : 'chart';
  const scrollRef = useRef<HTMLDivElement>(null);
  const previousView = useRef<ReaderView>(view);
  const leavingView = useRef<HTMLElement | null>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const suppressSwipeClick = useRef(false);
  const wide = useSyncExternalStore(subscribeWidth, wideReader, narrowReader);
  const [manualCombined, setManualCombined] = useState<boolean | null>(null);
  const combined = manualCombined ?? prefs.wideLayout === 'both';
  const [localFocused, setLocalFocused] = useState(false);
  const [focusSizeOpen, setFocusSizeOpen] = useState(false);
  const focusSizeButtonRef = useRef<HTMLButtonElement>(null);
  const readingToolsRef = useRef<HTMLDivElement>(null);
  const focused = gig?.focused ?? localFocused;
  const onGigFocus = gig?.onFocus;
  const setFocused = useCallback(
    (value: boolean) => {
      if (!value) setFocusSizeOpen(false);
      if (onGigFocus) onGigFocus(value);
      else setLocalFocused(value);
    },
    [onGigFocus],
  );
  const [activeSection, setActiveSection] = useState<string | null>('song');
  const history = useChartHistory(id, clearRecalcToast);
  const { past, setPast, future, setFuture } = history;
  const { warn, confirmation } = useMusicWarning();
  const [sourceOpen, setSourceOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [lyricsEditOpen, setLyricsEditOpen] = useState(false);
  const [editingLyricsCues, setEditingLyricsCues] = useState(false);
  const [scalingSheetId, setScalingSheetId] = useState<string | null>(null);
  const scaleSessionRef = useRef<{
    initial: Map<string, number | undefined>;
    changedIds: Set<string>;
    snapshot: Chart | null;
  } | null>(null);
  const [cueDraftTarget, setCueDraftTarget] = useState<{
    line: number;
    placement: LyricCue['placement'];
  } | null>(null);
  const [lyricEditingId, setLyricEditingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [cutPromptDismissed, setCutPromptDismissed] = useState(false);
  const [barsPromptDismissed, setBarsPromptDismissed] = useState(false);
  const [checking, setChecking] = useState<string[] | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const [error, setError] = useState('');
  // The click on its own (Click in the Audio ribbon and Preview & tempo, the gig BPM chip,
  // the pedal): a steady beat until stopped. `clickBeat` is the beat it last counted.
  const [clicking, setClicking] = useState(false);
  const [clickBeat, setClickBeat] = useState<number | null>(null);
  // Play's count-in as last started, at the tempo and meter of the song's first bar; its
  // click (and the click under the song) is timed from the follow clock.
  const [playCount, setPlayCount] = useState<PlayCount | null>(null);
  const [beatPulse, setBeatPulse] = useState<null | 'downbeat' | 'beat'>(null);
  const beatPulseTimerRef = useRef<number | null>(null);
  const [snapshotLyricSize, setSnapshotLyricSize] = useState<number | null>(null);
  const [snapshotChartSize, setSnapshotChartSize] = useState<number | null>(null);
  const audioRef = useRef<AudioContext | null>(null);
  /** The same, for what must start again when a phone needs a new one. */
  const [audioContext, setAudioContext] = useState<AudioContext | null>(null);
  // Set while Play waits for the click's audio to start; cleared to drop that wait.
  const playWaitingRef = useRef(false);
  useEffect(
    () => () => {
      playWaitingRef.current = false;
    },
    [],
  );
  const autoDetectedKeyRef = useRef<string | null>(null);

  const clearBeatPulse = useCallback(() => {
    if (beatPulseTimerRef.current !== null) {
      window.clearTimeout(beatPulseTimerRef.current);
      beatPulseTimerRef.current = null;
    }
    setBeatPulse(null);
  }, []);
  const triggerBeatPulse = useCallback((isDownbeat: boolean) => {
    if (beatPulseTimerRef.current !== null) {
      window.clearTimeout(beatPulseTimerRef.current);
    }
    setBeatPulse(isDownbeat ? 'downbeat' : 'beat');
    beatPulseTimerRef.current = window.setTimeout(() => {
      beatPulseTimerRef.current = null;
      setBeatPulse(null);
    }, 150);
  }, []);
  const stopClick = useCallback(() => {
    setClicking(false);
    setClickBeat(null);
    clearBeatPulse();
  }, [clearBeatPulse]);
  useEffect(() => clearBeatPulse, [clearBeatPulse]);

  const sheetAwake = useWakeLock(Boolean(chart) && !gig && prefs.keepAwake === 'sheets');
  const wakeLocked = gig?.awake ?? sheetAwake;

  // Applies timing the recording gave a chart with none of its own, as one undoable edit.
  const autoTimingRef = useRef<(review: TimingReview) => boolean>(() => false);
  const autoTiming = useCallback((review: TimingReview) => autoTimingRef.current(review), []);
  const timing = useTimingReview(
    gig || snapshot ? undefined : chart,
    song,
    quick,
    held,
    autoTiming,
  );
  // A layout effect, so the timing hook's own effects always find the current callback.
  useLayoutEffect(() => {
    autoTimingRef.current = (review) => {
      const duration = song?.duration ?? null;
      let applied = false;
      change((current) => {
        applied = applyTimingReview(current, review, duration, true);
      });
      if (applied)
        showToast(withSilenced('Added timing from the recording'), {
          action: { label: 'Undo', onClick: () => undoRef.current(false) },
        });
      return applied;
    };
  });
  const arrange = useArrange({
    change,
    duration: song?.duration,
    onUndo: () => undoRef.current(false),
    undoToastRef: recalcToastIdRef,
  });
  useEffect(() => {
    if (quick || gig || snapshot) return;
    const ids = takeAdded(id);
    if (!ids.length) return;
    recalcToastIdRef.current = showToast(`Added ${pluralize(ids.length, 'section')}`, {
      action: { label: 'Undo', onClick: () => undoRef.current(false) },
    });
    document
      .querySelector(`[data-section-id="${CSS.escape(ids[0])}"]`)
      ?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [quick, gig, snapshot, id, showToast]);
  const tempoToast = useRef<number | null>(null);
  const dismissTempoToast = useCallback(() => {
    if (tempoToast.current !== null) dismissToast(tempoToast.current);
    tempoToast.current = null;
  }, [dismissToast]);
  // When every tempo source comes back empty, say so once a session and offer the
  // quickest way in. Without sections there are no counts to estimate.
  const unavailableId =
    timing.tempoUnavailable && chart?.content.sections.length ? chart.id : undefined;
  useEffect(() => {
    if (!unavailableId || tempoNoticeShown.has(unavailableId)) return;
    tempoNoticeShown.add(unavailableId);
    tempoToast.current = showToast('Couldn’t find this song’s tempo', {
      tone: 'notice',
      duration: 8000,
      action: { label: 'Tap tempo', onClick: () => setAudioDetails(true) },
    });
  }, [unavailableId, showToast]);
  // A saved tempo or leaving the chart answers it; so does pressing Play.
  useEffect(() => dismissTempoToast, [unavailableId, dismissTempoToast]);

  const sourceKey = chart ? sourceAnalysisKey(chart.source) : '';
  // Only Automatically detects on its own; Ask leaves it to the Auto-detect chip.
  const canDetect = Boolean(
    prefs.autoDetectLyrics === 'auto' &&
    !gig &&
    !quick &&
    !cut &&
    chart &&
    chart.view !== 'lyrics' &&
    !hasAnalysisBaseline(chart) &&
    chart.source.lines.length > 0 &&
    (chart.content.sections.length === 0 || isUntouchedLyricStart(chart)) &&
    !chart.workspace,
  );

  useEffect(() => {
    if (!canDetect || !chart) return;
    const key = sourceKey;
    if (autoDetectedKeyRef.current === key) return;
    const abort = new AbortController();
    analyzeInWorker(chart.source, abort.signal)
      .then((detected) => {
        if (abort.signal.aborted) return;
        autoDetectedKeyRef.current = key;
        const sections = detected.filter((section) => !section.candidate);
        editChart(chart.id, (current) => {
          if (!applyDetectionOnOpen(current, sections, key)) return;
          if (current.content.bpm != null) {
            applyAutoTimingToChart(current, {
              duration: song?.duration ?? null,
              allowTempoAdjustment: current.content.bpmAuto === true,
            });
          }
        });
      })
      .catch((reason) => {
        if (!abort.signal.aborted)
          setError(reason instanceof Error ? reason.message : 'Analysis failed.');
      });
    return () => abort.abort();
  }, [canDetect, chart, editChart, song?.duration, sourceKey]);

  const pending = chart ? isUntouchedLyricStart(chart) : false;
  const chartSections = chart?.content.sections;
  const writtenCues = useMemo(
    () => normalizeLyricCues(chart?.content.lyricCues, chart?.source.lines.length ?? 0),
    [chart?.content.lyricCues, chart?.source.lines.length],
  );
  const lines = useMemo(
    () => (chartSections && !pending ? resolvedSheetLines(chartSections) : []),
    [chartSections, pending],
  );
  const lyricSections = lines.filter((section) => !section.cue);
  const hasLinkedLyrics = lyricSections.some((section) => section.lines.length > 0);
  const hasPinnedLyrics =
    !!chart?.content.pinnedLines?.length || lyricSections.some((s) => s.cueIds.length > 0);
  const paired = !gig && wide && combined && hasLinkedLyrics && view === 'chart';
  const readerView: ReaderView = paired ? 'both' : view;

  const standby = Boolean(gig?.standby);
  useClick({
    bpm: clicking && !standby ? (chart?.content.bpm ?? null) : null,
    audioRef,
    sound: prefs.clickSound,
    accentBeatOne: prefs.accentBeatOne,
    meter: chart?.content.meter,
    unit: chart?.content.tempoUnit,
    onBeat: (isDownbeat, label) => {
      triggerBeatPulse(isDownbeat);
      setClickBeat(label);
    },
  });

  const chartBpm = chart?.content.bpm ?? null;
  const chartMeter = chart?.content.meter;
  const chartUnit = chart?.content.tempoUnit;
  const chartSource = chart?.source;
  const songDuration = song?.duration ?? null;
  /** A chart as it plays: this one, or what an edit has just made of it. */
  const timelineOf = useCallback(
    (source: Chart['source'], rows: readonly Section[], tempo: Partial<Tempo>) =>
      rows.length
        ? buildSectionTimeline(rows, {
            bpm: tempo.bpm ?? null,
            meter: tempo.meter,
            unit: tempo.unit,
            source,
            duration: songDuration,
            labelOf: (section) => sheetLabel(section, rows, prefs.sectionNumbering) ?? section.name,
          })
        : buildLyricTimeline(source, songDuration),
    [prefs.sectionNumbering, songDuration],
  );
  const playsAs = ({ source, content }: Chart) =>
    timelineOf(source, resolvedSheetLines(content.sections), {
      bpm: content.bpm ?? undefined,
      meter: content.meter,
      unit: content.tempoUnit,
    });
  const asPlayed = (from: Chart) => ({ timeline: playsAs(from), beats: from.heardBeats });
  const followTimeline = useMemo(
    () =>
      chartSource
        ? timelineOf(chartSource, lines, {
            bpm: chartBpm ?? undefined,
            meter: chartMeter,
            unit: chartUnit,
          })
        : null,
    [chartBpm, chartMeter, chartUnit, chartSource, lines, timelineOf],
  );
  // Play is offered for any chart with sections (pointing to Tempo when there is no BPM) and
  // for lyrics-only songs whose lyrics carry timestamps.
  const playAvailable = lines.some(isFollowSection) || followTimeline !== null;
  const reference = useReferenceMedia({
    audioRef,
    song,
    timeline: followTimeline,
    heardBeats: chart?.heardBeats,
    enabled: !gig?.shared && !snapshot && !quick && Boolean(chart),
    remember: !gig,
    standby,
    onStart: (source) => {
      playWaitingRef.current = false;
      stopClick();
      audioActions.stop(song?.id);
      if (source === 'audio' || grooves.wanted) wakeClickAudio(true);
      else if (chartBpm && mixer.clicks) wakeClickAudio();
    },
  });
  const { session: referenceSession, clock: referenceClock } = reference;
  const pauseReference = referenceSession?.player.pause;
  const mixer = useChartMixer({
    songId: song?.id ?? '',
    sections: lines,
    reference,
    audioRef,
  });
  const [mixing, setMixing] = useState(false);
  // A recording has its own way in, so the click under it needs no count.
  const referenceTempo = useMemo(
    () => songTempo({ bpm: chartBpm, meter: chartMeter ?? '', tempoUnit: chartUnit }),
    [chartBpm, chartMeter, chartUnit],
  );
  const referenceCount = useMemo<PlayCount>(
    () => ({ ...referenceTempo, length: 'none' }),
    [referenceTempo],
  );
  const sectionRoles = useMemo(
    () => new Map(lines.map((section) => [section.id, section.role])),
    [lines],
  );
  /**
   * Make an edit that moves nothing under the recording, such as any on its own waveform. It stays
   * where it is through the edit's Undo as well. An edit may put bar 1 in it itself.
   */
  function editOnTape(edit: () => number | null | void) {
    const tape: { snapshot?: Chart } = {};
    tapeRef.current = tape;
    const start = edit() ?? null;
    tapeRef.current = null;
    if (tape.snapshot)
      tapeHistory.set(tape.snapshot, start === null ? {} : reference.putStart(start));
  }
  /** Merging or splitting only gives the same bars other names, wherever it is done from. */
  const arrangeSection: Arrange = (sectionId, action) => {
    let done: ReturnType<Arrange> = { next: null, note: '' };
    const run = () => {
      done = arrange(sectionId, action);
    };
    if (action.type === 'merge' || action.type === 'split') editOnTape(run);
    else run();
    return done;
  };
  const stageSplit: StageSplitControls | undefined =
    chart && !gig && !snapshot && !quick
      ? {
          chart,
          canUndo: past.length > 0,
          onUndo: () => undoRef.current(false),
          onTapSplit(mediaTime) {
            const offset = reference.audio?.offset ?? 0;
            const duration =
              referenceSession?.player.get().duration ||
              reference.audio?.duration ||
              songDuration ||
              0;
            const plan = planTapSplit({
              chart,
              mediaTime,
              offset,
              duration,
              timeline: followTimeline,
              tempo: referenceTempo,
              analysis: reference.audio?.analysis ?? null,
            });
            if (plan.kind === 'no-tempo' || plan.kind === 'too-close') {
              showToast(plan.reason, { tone: 'notice' });
              return { ok: false, leftId: null, message: plan.reason };
            }
            if (!canApplyTapSplit(chart, plan)) {
              const reason =
                chart.content.sections.length >= 300
                  ? 'This chart has reached the 300-section limit.'
                  : 'Couldn’t split this section here.';
              showToast(reason, { tone: 'notice' });
              return { ok: false, leftId: null, message: reason };
            }
            let outcome: ReturnType<typeof applyTapSplit> = {
              ok: false,
              leftId: null,
              rightId: null,
              message: '',
              adoptedOffset: null,
            };
            editOnTape(() => {
              change((current) => {
                outcome = applyTapSplit(current, plan, songDuration);
              });
              return outcome.ok ? outcome.adoptedOffset : null;
            });
            if (outcome.ok) {
              recalcToastIdRef.current = showToast(outcome.message, {
                action: { label: 'Undo', onClick: () => undoRef.current(false) },
              });
            } else if (outcome.message) {
              showToast(outcome.message, { tone: 'notice' });
            }
            return {
              ok: outcome.ok,
              leftId: outcome.leftId,
              snappedTime: plan.snappedTime,
              message: outcome.message,
            };
          },
          onAdjustBoundary(leftSectionId, deltaBars) {
            const refusal = boundaryAdjustRefusal(chart, leftSectionId, deltaBars);
            if (refusal !== null) {
              if (refusal) showToast(refusal, { tone: 'notice' });
              return { ok: false, message: refusal };
            }
            let outcome = {
              ok: false,
              leftBars: null as number | null,
              rightBars: null as number | null,
              message: '',
            };
            editOnTape(() => {
              change((current) => {
                outcome = adjustSectionBoundary(current, leftSectionId, deltaBars);
              });
            });
            if (outcome.ok && outcome.message) {
              recalcToastIdRef.current = showToast(outcome.message, {
                action: { label: 'Undo', onClick: () => undoRef.current(false) },
              });
            } else if (outcome.message) {
              showToast(outcome.message, { tone: 'notice' });
            }
            return { ok: outcome.ok, message: outcome.message };
          },
          onMergeSection(leftSectionId) {
            arrangeSection(leftSectionId, { type: 'merge' });
          },
        }
      : undefined;
  const playheadRef = useRef<HTMLSpanElement>(null);
  const keepInViewRef = useRef<ChartPlayheadController['activeBox'] | null>(null);
  const follow = usePlayFollow({
    media: referenceClock,
    timeline: followTimeline,
    rootRef: scrollRef,
    playheadRef,
    // Without a main source the lyrics view assembles section copies; their lines don't
    // match the timeline's, so only section rows can be followed.
    lineAnchors: Boolean(chartSource?.lines.length),
    keepInView: keepInViewRef,
  });
  usePlayClick({
    status: follow.status,
    run: follow.run,
    elapsed: follow.elapsed,
    timeline: followTimeline,
    // Without a BPM (a lyric-timed song whose tempo was cleared) there is no beat to click.
    count: chartBpm ? (referenceClock ? referenceCount : playCount) : null,
    through: mixer.clicks,
    context: audioContext,
    sound: prefs.clickSound,
    accentBeatOne: prefs.accentBeatOne,
    onBeat: triggerBeatPulse,
    media: referenceClock,
  });
  const grooves = usePlayGrooves({
    // Two songs are here while a gig turns the page. Only the one on stage sounds.
    status: standby ? 'idle' : follow.status,
    run: follow.run,
    elapsed: follow.elapsed,
    timeline: followTimeline,
    sections: lines,
    context: audioContext,
    mix: mixer.mix,
    muted: mixer.muted,
    solo: mixer.solo,
    media: referenceClock,
  });
  const scorePlayhead = useChartPlayhead({
    status: standby ? 'idle' : follow.status,
    elapsed: follow.elapsed,
    timeline: followTimeline,
    sections: lines,
    media: referenceClock,
  });
  useLayoutEffect(() => {
    keepInViewRef.current = scorePlayhead?.activeBox ?? null;
  }, [scorePlayhead]);

  // A song on its way out of the gig stage stops with it. Before paint, so its follow never
  // scrolls the page under the next song.
  const pauseFollow = follow.pause;
  useLayoutEffect(() => {
    if (!standby) return;
    playWaitingRef.current = false;
    pauseFollow();
  }, [standby, pauseFollow]);

  // Cross-fade between Chart, Lyrics, and Both, over a still of the view being left.
  useLayoutEffect(() => {
    const prev = previousView.current;
    previousView.current = readerView;
    const sheet = scrollRef.current;
    const held = leavingView.current;
    leavingView.current = null;
    if (prev === readerView || !sheet) return;
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (prefersReducedMotion()) return;
    const beside = prev === 'both' || readerView === 'both';
    return fadeViews(sheet, held, beside ? 0 : readerView === 'lyrics' ? 12 : -12);
  }, [readerView]);

  useEffect(
    () => () => {
      void audioRef.current?.close();
    },
    [],
  );

  // Escape in Focus mode closes open popovers/menus/dialogs and the inline size slider first.
  useEffect(() => {
    if (!focused || standby) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : null;
      if (
        target?.closest('dialog, [role="menu"], [role="listbox"], .lyric-size-popover') ||
        document.querySelector('dialog[open], .lyric-size-popover:not([aria-hidden="true"])')
      )
        return;
      if (focusSizeOpen) {
        event.preventDefault();
        setFocusSizeOpen(false);
        requestAnimationFrame(() => focusSizeButtonRef.current?.focus({ preventScroll: true }));
        return;
      }
      setFocused(false);
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLButtonElement>('[aria-label="Focus view"]')
          ?.focus({ preventScroll: true });
      });
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [focused, focusSizeOpen, setFocused, standby]);

  useEffect(() => {
    if (!focused || !focusSizeOpen) return;
    // The gig dock takes its new shelf a moment after this renders.
    const frame = requestAnimationFrame(() =>
      readingToolsRef.current
        ?.querySelector<HTMLElement>('[role="slider"], input[type="range"]')
        ?.focus({ preventScroll: true }),
    );
    const dismiss = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) return;
      if (
        event.target.closest('.sheet-reading-tools') ||
        focusSizeButtonRef.current?.contains(event.target)
      )
        return;
      setFocusSizeOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', dismiss);
    };
  }, [focused, focusSizeOpen]);

  useEffect(() => {
    if (!editingLyricsCues) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('dialog[open]')) return;
      event.preventDefault();
      setEditingLyricsCues(false);
      setCueDraftTarget(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingLyricsCues]);

  const undoRef = useRef<(redo?: boolean) => void>(() => {});
  const chartMusic = useChartMusic(
    id,
    song?.title ?? '',
    { setPast, setFuture },
    undoRef,
    recalcToastIdRef,
  );
  const navigateGigRef = useRef<(direction: -1 | 1) => void>(() => {});
  const toggleCountRef = useRef<() => void>(() => {});
  const toggleGigViewRef = useRef<() => void>(() => {});
  const hasBpmRef = useRef(false);
  const hasSetlistGig = Boolean(gig?.setlist);

  // Session undo/redo (Cmd/Ctrl+Z), Bluetooth foot-pedal bindings, and setlist Gig arrow-key navigation.
  useEffect(() => {
    if (standby) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('input, textarea, select, [contenteditable], dialog')) return;
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !gig && !snapshot) {
        const key = event.key.toLowerCase();
        if (key === 'z') {
          event.preventDefault();
          undoRef.current(event.shiftKey);
        } else if (key === 'y' && event.ctrlKey) {
          event.preventDefault();
          undoRef.current(true);
        }
        return;
      }
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        document.querySelector('dialog[open]') ||
        target?.closest('[role="menu"], [role="listbox"]')
      )
        return;
      const onControl = Boolean(target?.closest('button, a'));
      const takesArrows = Boolean(
        target?.closest('[role="tab"], [role="slider"], [role="menuitem"]'),
      );
      const isActivationKey = event.code === 'Space' || event.code === 'Enter';
      const isArrowKey =
        event.code === 'ArrowLeft' ||
        event.code === 'ArrowRight' ||
        event.code === 'ArrowUp' ||
        event.code === 'ArrowDown';
      // The dock keeps focus from song to song, and arrow keys mean nothing to its buttons.
      const allowKey =
        !(isActivationKey && onControl) && !((isActivationKey || isArrowKey) && takesArrows);

      if (gig && allowKey) {
        if (hasSetlistGig && prefs.pedalNext && event.code === prefs.pedalNext) {
          event.preventDefault();
          navigateGigRef.current(1);
          return;
        }
        if (hasSetlistGig && prefs.pedalPrev && event.code === prefs.pedalPrev) {
          event.preventDefault();
          navigateGigRef.current(-1);
          return;
        }
        if (prefs.pedalToggleView && event.code === prefs.pedalToggleView) {
          event.preventDefault();
          toggleGigViewRef.current();
          return;
        }
      }
      if (allowKey && prefs.pedalCountIn && event.code === prefs.pedalCountIn) {
        if (hasBpmRef.current) {
          event.preventDefault();
          toggleCountRef.current();
          return;
        }
      }
      if (hasSetlistGig && !event.shiftKey && !takesArrows) {
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          navigateGigRef.current(-1);
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          navigateGigRef.current(1);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    gig,
    hasSetlistGig,
    prefs.pedalCountIn,
    prefs.pedalNext,
    prefs.pedalPrev,
    prefs.pedalToggleView,
    snapshot,
    standby,
  ]);

  if (!chart || !song) return <ChartNotFound />;
  const setlistGig =
    gig?.setlist && gig.entry && gig.index !== undefined
      ? { setlist: gig.setlist, entry: gig.entry, index: gig.index }
      : null;
  const nextEntry = setlistGig ? setlistGig.setlist.entries[setlistGig.index + 1] : undefined;
  const nextResolved = nextEntry ? resolveSetlistEntry(library, nextEntry) : undefined;
  const nextSong = nextResolved?.song;
  const nextTempo = nextResolved && bpmLabel(nextResolved.chart.content, '');
  function navigateGig(direction: -1 | 1) {
    const target = setlistGig?.setlist.entries[setlistGig.index + direction];
    if (target) gig?.onJump?.(target.id);
  }
  navigateGigRef.current = navigateGig;
  const detectChip = prefs.autoDetectLyrics !== 'manual' && showAutoDetect(chart);
  // Ask offers Auto-detect in the lyrics too: a song with no sections has no chart view to offer it in.
  const detectInLyrics =
    prefs.autoDetectLyrics === 'chip' &&
    !gig &&
    !snapshot &&
    chart.source.lines.length > 0 &&
    !hasAnalysisBaseline(chart) &&
    !chart.content.sections.some((section) => !section.candidate);
  const selectedLyricSection =
    activeSection === 'song'
      ? undefined
      : (lyricSections.find((section) => section.id === activeSection) ??
        lyricSections.find((section) => section.lines.length > 0));
  const lyricSize =
    gig?.lyricSize ?? snapshotLyricSize ?? chart.content.lyricSize ?? prefs.defaultLyricSize;
  const chartSize =
    gig?.chartSize ?? snapshotChartSize ?? chart.content.chartSize ?? prefs.defaultChartScale;
  function changeChartSize(value: number, remember = true) {
    if (gig) gig.onChartSize(value);
    else if (snapshot) setSnapshotChartSize(value);
    else
      change((current) => {
        current.content.chartSize = value;
      }, remember);
  }
  function changeLyricSize(value: number, remember = true) {
    if (gig) gig.onLyricSize(value);
    else if (snapshot) setSnapshotLyricSize(value);
    else
      change((current) => {
        current.content.lyricSize = value;
      }, remember);
  }
  const pairedSizeControl = paired ? (
    <div className="reader-size-tools" data-visible={paired} inert={!paired} aria-hidden={!paired}>
      <div>
        <Suspense fallback={null}>
          <LyricSizeControl value={lyricSize} onChange={changeLyricSize} />
        </Suspense>
      </div>
    </div>
  ) : null;
  // A whole-song reader remains available for charts whose only lyrics are local copies.
  const wholeSongSource =
    chart.source.lines.length || chart.source.raw.trim()
      ? chart.source
      : {
          ...chart.source,
          raw: lyricSections
            .map((section) => section.lines.map((line) => line.text).join('\n'))
            .filter(Boolean)
            .join('\n\n'),
          lines: lyricSections.flatMap((section, stanza) =>
            section.lines.map((line) => ({ ...line, stanza })),
          ),
        };
  function toggleFocus() {
    setFocusSizeOpen(false);
    if (!focused) {
      stopClick();
      audioActions.stop(song!.id);
      setDockMode('idle');
      setEditingLyricsCues(false);
      setCueDraftTarget(null);
    }
    setFocused(!focused);
  }
  const lyricEditingSection = chart.content.sections.find(
    (section) => section.id === lyricEditingId,
  );
  const readingSection = view === 'lyrics' && !paired ? selectedLyricSection : undefined;
  const canEditLyricsCues =
    !gig &&
    !snapshot &&
    view === 'lyrics' &&
    !paired &&
    !readingSection &&
    chart.source.lines.length > 0;
  const lyricsCueEditActive = editingLyricsCues && canEditLyricsCues && !focused;
  const showDockSize = view !== 'chart' || Boolean(readingSection) || lines.length > 0;
  const dockSizeIsChart = view === 'chart' && !readingSection;
  const focusSizeVisible = focused && showDockSize && focusSizeOpen;
  const canEnterStandaloneGig =
    !gig &&
    !snapshot &&
    (lines.length > 0 || wholeSongSource.lines.length > 0 || Boolean(wholeSongSource.raw.trim()));
  const showAwakeInNormalShelf = !gig && !focused && wakeLocked;
  const readingToolsVisible =
    (!focused &&
      (Boolean(gig) ||
        showDockSize ||
        canEnterStandaloneGig ||
        showAwakeInNormalShelf ||
        playAvailable)) ||
    focusSizeVisible ||
    (follow.status !== 'idle' && !lyricsCueEditActive);
  const dockSizeLabel = dockSizeIsChart ? 'Chart text size' : 'Lyric text size';
  const dockSizeControl = showDockSize ? (
    <button
      ref={focusSizeButtonRef}
      type="button"
      className="icon-button"
      aria-label={dockSizeLabel}
      title={dockSizeLabel}
      aria-expanded={focusSizeVisible}
      onClick={() => setFocusSizeOpen((open) => !open)}
    >
      <Type size={17} aria-hidden="true" />
    </button>
  ) : null;
  function saveSectionLyrics(copy: Pick<Section, 'lines' | 'cueIds'>) {
    if (gig || snapshot || !lyricEditingId) return;
    change((current) => {
      const previous = current.content.sections.find(
        (section) => section.id === lyricEditingId,
      )?.lines;
      applySectionLyricsCopy(current, lyricEditingId, copy);
      if (JSON.stringify(previous) !== JSON.stringify(copy.lines))
        applyAutoTimingToChart(current, { duration: song?.duration, spotGaps: false });
    });
  }
  function pinCue(sectionId: string, lineId: string) {
    if (gig || snapshot) return;
    change((current) => {
      toggleChartPinnedLine(current, sectionId, lineId);
    });
  }
  function openSectionLyrics(sectionId: string) {
    chooseView('lyrics', sectionId);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function change(
    fn: (chart: Chart) => void,
    remember = true,
    options?: { fromScaling?: boolean; onlySectionChanges?: boolean },
  ): { captured: Chart | null; notice: string } {
    if (gig || snapshot) return { captured: null, notice: '' };
    let notice = '';
    if (!options?.fromScaling && scalingSheetId) {
      scaleSessionRef.current = null;
      setScalingSheetId(null);
    }
    clearRecalcToast();
    let captured: Chart | null = null;
    editChart(id, (current) => {
      const played = reference.linedUp.length ? asPlayed(current) : null;
      if (played) keepBeats(current, reference.linedUp, played, played.timeline, false);
      const previous = remember ? structuredClone(current) : null;
      const before = contentHash(current.content.sections);
      const places = scorePlaces(current.content.sections);
      fn(current);
      if (played)
        keepBeats(current, reference.linedUp, played, playsAs(current), Boolean(tapeRef.current));
      silencedRef.current = silencedNote(places, current.content.sections);
      if (before !== contentHash(current.content.sections)) current.reviewed = true;
      else if (options?.onlySectionChanges) return;
      if (previous) {
        captured = previous;
        if (tapeRef.current) tapeRef.current.snapshot = previous;
        setPast((history) => [...history.slice(-29), previous]);
      }
      setFuture([]);
      notice = announceRemovedMusic(previous, current, silencedRef.current);
    });
    return { captured, notice };
  }

  function startScaling(target: DrumSheet) {
    if (gig || snapshot || !chart) return;
    if (follow.status !== 'idle') follow.pause();
    setFocused(false);
    setEditingLyricsCues(false);
    setCueDraftTarget(null);
    setDockMode('idle');
    scaleSessionRef.current = {
      initial: new Map(allSheets(chart.content).map((s) => [s.id, s.scale])),
      changedIds: new Set(),
      snapshot: null,
    };
    setScalingSheetId(target.id);
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`[data-sheet-id="${CSS.escape(target.id)}"]`)
        ?.scrollIntoView({
          block: 'nearest',
          behavior: prefersReducedMotion() ? 'instant' : 'smooth',
        });
    });
  }

  function selectScaling(target: DrumSheet) {
    if (gig || snapshot) return;
    setScalingSheetId(target.id);
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`[data-sheet-id="${CSS.escape(target.id)}"]`)
        ?.scrollIntoView({
          block: 'nearest',
          behavior: prefersReducedMotion() ? 'instant' : 'smooth',
        });
    });
  }

  function scaleSheet(target: DrumSheet, nextScale: number | undefined) {
    if (gig || snapshot) return;
    const session = scaleSessionRef.current;
    const remember = session ? session.snapshot === null : true;
    const { captured } = change(
      (current) => {
        const sheet = allSheets(current.content).find((s) => s.id === target.id);
        if (!sheet) return;
        if (nextScale === undefined) delete sheet.scale;
        else sheet.scale = nextScale;
      },
      remember,
      { fromScaling: true },
    );
    if (session) {
      session.changedIds.add(target.id);
      if (remember && captured) session.snapshot = captured;
    }
  }

  function finishScaling(restoreFocus = false) {
    const lastId = scalingSheetId;
    scaleSessionRef.current = null;
    setScalingSheetId(null);
    if (restoreFocus && lastId) {
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLElement>(`[data-sheet-id="${CSS.escape(lastId)}"]`)
          ?.focus({ preventScroll: true });
      });
    }
  }

  function cancelScaling() {
    const session = scaleSessionRef.current;
    const lastId = scalingSheetId;
    scaleSessionRef.current = null;
    setScalingSheetId(null);
    if (session && session.changedIds.size > 0) {
      editChart(id, (current) => {
        for (const sheet of allSheets(current.content)) {
          if (!session.changedIds.has(sheet.id)) continue;
          const prev = session.initial.get(sheet.id);
          if (prev === undefined) delete sheet.scale;
          else sheet.scale = prev;
        }
      });
      if (session.snapshot) {
        const targetSnapshot = session.snapshot;
        setPast((history) => (history.at(-1) === targetSnapshot ? history.slice(0, -1) : history));
      }
    }
    if (lastId) {
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLElement>(`[data-sheet-id="${CSS.escape(lastId)}"]`)
          ?.focus({ preventScroll: true });
      });
    }
  }

  function announceRemovedMusic(before: Chart | null, after: Chart, silenced = '') {
    const count = before ? lostSheetIds(before.content, after.content).length : 0;
    const said = [count && `${pluralize(count, 'sheet')} removed from chart`, silenced]
      .filter(Boolean)
      .join('. ');
    if (!said) return '';
    recalcToastIdRef.current = showToast(said, {
      action: { label: 'Undo', onClick: () => undoRef.current(false) },
    });
    return said;
  }

  function holdPlaces() {
    if (audioDetails && chart) placesRef.current ??= scorePlaces(chart.content.sections);
  }
  /** A toast would run out behind the tempo sheet, so what its edits came to is said after it. */
  function closeTempo() {
    setAudioDetails(false);
    const said = placesRef.current && silencedNote(placesRef.current, chart!.content.sections);
    placesRef.current = null;
    if (said)
      recalcToastIdRef.current = showToast(said, {
        action: { label: 'Undo', onClick: () => undoRef.current(false) },
      });
  }

  function acceptTiming(review: TimingReview) {
    const duration = song?.duration ?? null;
    let applied = false;
    change((current) => {
      applied = applyTimingReview(current, review, duration);
    });
    if (applied) {
      stopClick();
      setAudioDetails(false);
      placesRef.current = null;
      showToast(withSilenced('Timing updated'), {
        action: { label: 'Undo', onClick: () => undoRef.current(false) },
      });
    } else showToast('Chart changed. Review timing again.', { tone: 'notice' });
  }

  function saveSectionEdit(sectionId: string, draft: SectionEditDraft) {
    if (gig || snapshot) return;
    const linked = linkReused(draft, chart?.content.sections ?? [], sectionId, mutate);
    scaleSessionRef.current = null;
    setScalingSheetId(null);
    let followed: string | null = null;
    let conflicts: string[] = [];
    clearRecalcToast();
    editChart(id, (current) => {
      const result = applySectionEditDraft(current, sectionId, linked, {
        original: chart?.content.sections.find((s) => s.id === sectionId),
        duration: song?.duration,
      });
      followed = followedEditSummary(current, sectionId, result);
      conflicts = result.conflicts ?? [];
      if (!followed && result.snapshots[0]) announceRemovedMusic(result.snapshots[0], current);
      if (result.snapshots.length > 0) {
        setPast((history) => [...history, ...result.snapshots].slice(-30));
        setFuture([]);
      }
    });
    if (conflicts.length) {
      showToast('Kept changes from another tab · ' + conflicts.join(', '), {
        tone: 'notice',
        duration: 6500,
      });
      return;
    }
    if (followed) {
      recalcToastIdRef.current = showToast(followed, {
        action: {
          label: 'Undo',
          onClick: () => undoRef.current(false),
        },
      });
    }
  }

  function undo(redo = false) {
    if (gig || snapshot) return;
    scaleSessionRef.current = null;
    setScalingSheetId(null);
    const source = redo ? future : past;
    const previous = source.at(-1);
    if (!previous) return;
    clearRecalcToast();
    const pushed = structuredClone(chart!);
    const played = asPlayed(pushed);
    keepBeats(pushed, reference.linedUp, played, played.timeline, false);
    const onTape = tapeHistory.get(previous);
    if (onTape) {
      const { from, to } = onTape;
      tapeHistory.set(pushed, onTape);
      if (from && to) reference.moveStart(redo ? { from, to } : { from: to, to: from });
    }
    if (redo) {
      setFuture((history) => history.slice(0, -1));
      setPast((history) => [...history, pushed]);
    } else {
      setPast((history) => history.slice(0, -1));
      setFuture((history) => [...history, pushed]);
    }
    mutate((lib) => {
      restoreChartSnapshot(lib, previous);
      const restored = lib.charts.find((item) => item.id === id);
      if (!restored || !reference.linedUp.length) return;
      // A snapshot names every beat known when it was taken. One set since has its name from here.
      restored.heardBeats = { ...pushed.heardBeats, ...restored.heardBeats };
      const moved = !onTape || Boolean(onTape.to);
      keepBeats(restored, reference.linedUp, played, playsAs(restored), !moved);
    });
  }
  undoRef.current = undo;

  function endCheck() {
    setChecking(null);
    const current = getLibrary().charts.find((item) => item.id === id);
    if (current && !sectionsToCheck(current.content.sections).length)
      showToast('Every section checked');
  }

  function saveLyrics(raw: string) {
    if (gig || snapshot) return;
    if (raw === plainLyrics(chart!.source.raw)) {
      return;
    }
    try {
      const plain = parseLyrics(raw, chart!.source.provider);
      plain.raw = plainLyrics(raw);
      const parsed =
        !plain.timing && chart!.source.timing
          ? attachLyricTiming(plain, chart!.source.timing.raw, chart!.source.timing.duration)
          : plain;
      parsed.timing ??= chart!.source.timing ? structuredClone(chart!.source.timing) : undefined;
      let droppedCues: LyricCue[] = [];
      change((current) => {
        droppedCues = remapLyricsAndCues(current, parsed).droppedCues;
      });
      setError('');
      announceDroppedCues(droppedCues);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Those lyrics could not be saved.');
    }
  }

  function chooseView(next: 'chart' | 'lyrics', sectionId = 'song') {
    if (next !== view && !prefersReducedMotion()) leavingView.current = holdView(scrollRef.current);
    setFocusSizeOpen(false);
    setActiveSection(sectionId);
    setManualCombined(false);
    setEditingLyricsCues(false);
    setCueDraftTarget(null);
    scaleSessionRef.current = null;
    setScalingSheetId(null);
    // In Gig View, never mutate chart data; setlist entries record their own lastView.
    if (gig) {
      setGigLocalView(next);
      if (gig.shared) return;
      if (setlistGig && setlistGig.entry.lastView !== next) {
        mutate((lib) => {
          setSetlistEntryLastView(lib, setlistGig.setlist.id, setlistGig.entry.id, next);
        });
      }
      const nextUrl = setlistGig
        ? gigHref(
            setlistGig.setlist.id,
            setlistGig.entry.id,
            next,
            focused,
            gig.lyricSize,
            gig.chartSize,
          )
        : standaloneGigHref(chart!.id, next, focused, gig.lyricSize, gig.chartSize);
      replaceUrl(nextUrl, { scroll: false });
      return;
    }
    if (snapshot) return;
    editChart(id, (current) => {
      current.view = next;
    });
  }

  /**
   * Says which written cues went (`removedCueMessage`). A new arrangement's notice has no Undo:
   * the original is untouched, and the notice outlives this editor.
   */
  function announceDroppedCues(
    droppedCues: readonly LyricCue[],
    reason: 'lines' | 'sections' | 'copy' = 'lines',
  ) {
    if (!droppedCues.length) return;
    const message = removedCueMessage(droppedCues, reason);
    if (reason === 'copy') {
      showToast(message);
      return;
    }
    recalcToastIdRef.current = showToast(message, {
      action: { label: 'Undo', onClick: () => undoRef.current(false) },
    });
  }

  async function imported(
    source: LyricSource,
    asCopy: boolean,
    instrumental: boolean,
    signal?: AbortSignal,
  ) {
    // New lyrics replace a sectioned chart's sections, which no longer fit the words (the sheet
    // warns as much). An unsectioned chart is sectioned only under Find sections: Automatically.
    // An instrumental with no words or headings has nothing to detect, so it never empties a chart.
    const detect =
      (source.lines.length > 0 || source.markers.length > 0) &&
      (chart!.content.sections.length > 0 ||
        (chart!.view !== 'lyrics' && prefs.autoDetectLyrics === 'auto'));
    const sections = detect
      ? (await analyzeInWorker(source, signal)).filter((section) => !section.candidate)
      : null;
    if (signal?.aborted) return;
    const replaces = Boolean(sections) && chart!.content.sections.length > 0;
    setSourceOpen(false);
    const found = (target: Chart) => {
      const { droppedCues } = applyFoundLyrics(target, source, sections);
      if (sections && target.content.bpm != null) {
        applyAutoTimingToChart(target, {
          duration: song!.duration,
          allowTempoAdjustment: target.content.bpmAuto === true,
        });
      }
      return droppedCues;
    };
    if (asCopy) {
      const copy = duplicateChart(chart!, `${chart!.content.name} · lyrics`);
      const droppedCues = found(copy);
      copy.originalSource = structuredClone(copy.source);
      // A new arrangement opens on its chart when it has sections, otherwise on its words.
      copy.view = availableSongViews(copy).chart ? 'chart' : 'lyrics';
      mutate((lib) => {
        lib.charts.unshift(copy);
        if (instrumental) {
          const stored = lib.songs.find((item) => item.id === song!.id);
          if (stored) stored.instrumental = true;
        }
      });
      // The original is untouched, so there is nothing here to undo.
      announceDroppedCues(droppedCues, 'copy');
      router.push(`/charts/${copy.id}/edit`);
      return;
    }
    let droppedCues: LyricCue[] = [];
    change((current) => {
      droppedCues = found(current);
    });
    // Only a sectioned chart's cues go with its sections; a first detection moves them as an edit.
    announceDroppedCues(droppedCues, replaces ? 'sections' : 'lines');
    if (instrumental)
      mutate((lib) => {
        const stored = lib.songs.find((item) => item.id === song!.id);
        if (stored) stored.instrumental = true;
      });
  }

  function refreshEstimates() {
    if (!chart) return;
    const { captured: changed } = change(
      (current) => {
        redetectWithEdits(current, song?.duration);
      },
      true,
      { onlySectionChanges: true },
    );
    if (!changed) {
      showToast('No changes to section labels or bar estimates');
      return;
    }
    showToast(withSilenced('Updated estimates · kept your edits'), {
      action: { label: 'Undo', onClick: () => undoRef.current(false) },
    });
  }

  function unpinAll() {
    change((current) => unpinAllLyrics(current));
    showToast('Unpinned all lyrics', {
      action: { label: 'Undo', onClick: () => undoRef.current(false) },
    });
  }

  /**
   * Detects sections from the lyrics. `first` is the Auto-detect chip's first detection, which
   * keeps cues written on the lyrics; Rebuild from current lyrics starts over. `showChart` then turns to the
   * new chart.
   */
  async function redetect({ first = false, showChart = false } = {}) {
    if (!chart!.source.lines.length) {
      setSourceOpen(true);
      return;
    }
    const key = sourceAnalysisKey(chart!.source);
    const before = JSON.stringify(chart!.content);
    try {
      const sections = (await analyzeInWorker(chart!.source)).filter(
        (section) => !section.candidate,
      );
      const latest = getLibrary().charts.find((item) => item.id === id);
      if (
        !latest ||
        sourceAnalysisKey(latest.source) !== key ||
        JSON.stringify(latest.content) !== before
      ) {
        showToast('Chart changed. Try detecting again.', { tone: 'notice' });
        return;
      }
      change((current) => {
        applyRedetectedSections(current, sections, key, { keepCues: first });
        if (showChart) current.view = 'chart';
        if (current.content.bpm != null) {
          applyAutoTimingToChart(current, {
            duration: song!.duration,
            allowTempoAdjustment: current.content.bpmAuto === true,
          });
        }
      });
      if (!first && !contentSheetIds(chart!.content).length)
        showToast('Sections rebuilt from current lyrics', {
          action: { label: 'Undo', onClick: () => undoRef.current(false) },
        });
      setError('');
      // The lyrics chip goes with the lyrics view, so hand focus to the new chart's first row.
      if (showChart)
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (document.activeElement && document.activeElement !== document.body) return;
            document
              .querySelector<HTMLElement>('.timeline-row button')
              ?.focus({ preventScroll: true });
          }),
        );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Analysis failed.');
    }
  }

  /**
   * Create or wake the click's audio context inside the tap that needs it (iOS). Returns
   * a promise while the context is still starting, which a fresh one on a phone can take
   * a moment to do.
   */
  function wakeClickAudio(needed = prefs.clickSound !== 'silent'): Promise<unknown> | null {
    if (!needed) return null;
    const audio = wakeContext(audioRef.current);
    if (!audio) return null;
    audioRef.current = audio;
    setAudioContext(audio);
    setClickLevel(audio, mixer.clickLevel);
    if (audio.state === 'running') return null;
    return audio.resume().catch(() => undefined);
  }
  /** Start or stop the click on its own; once started it runs until stopped. */
  function toggleClick() {
    // The tempo sheet can commit the first BPM in this same tap. Each entry
    // point checks its own current tempo before starting the click.
    if (clicking) {
      stopClick();
      return;
    }
    audioActions.stop(song!.id);
    pauseReference?.();
    // Woken here, inside the tap, never in a state update React may run later (iOS).
    wakeClickAudio();
    setClicking(true);
  }
  function changeBpm(value: number | null, remember = true) {
    change((current) => {
      const first = current.content.bpm === null;
      setSongBpm(current.content, value);
      current.content.bpmAuto = false;
      if (value) {
        applyAutoTimingToChart(current, {
          duration: song!.duration,
          allowTempoAdjustment: false,
          // Only a first tempo can find sections: ½× and 2× promise counts, not new rows.
          spotGaps: first,
        });
      }
    }, remember);
  }
  function pressCountInPedal() {
    if (!chart!.content.bpm && !referenceClock) return;
    // While Play is on, the count-in pedal works the transport instead of clicking over the
    // song: it pauses (or cancels the count-in), resumes, or follows again when scrolled away.
    if (follow.status !== 'idle' && follow.status !== 'ended') {
      if (follow.status === 'paused') startPlay();
      else if (follow.status === 'playing' && !follow.following) resumeFollow();
      else pausePlay();
      return;
    }
    // With a recording out, the pedal is its Play and Pause.
    if (referenceClock) startPlay();
    else toggleClick();
  }
  function startPlay() {
    dismissTempoToast();
    if (referenceClock) {
      if (readingSection) setActiveSection('song');
      follow.play();
      return;
    }
    if (!followTimeline) {
      if (chart!.content.bpm) return;
      showToast('No BPM', {
        tone: 'notice',
        action:
          gig || snapshot
            ? undefined
            : { label: 'Set tempo', onClick: () => setAudioDetails(true) },
      });
      return;
    }
    // A single section's lyrics can't be followed; play over the whole song.
    if (readingSection) setActiveSection('song');
    // Play takes over from the click on its own.
    if (clicking) stopClick();
    const bpm = chart!.content.bpm;
    const length = prefs.countInLength;
    const paused = follow.status === 'paused';
    const begin = () => {
      if (paused || !bpm) {
        follow.play();
        return;
      }
      // The count-in preference at the first bar's tempo, then the timer starts on beat one.
      const tempo = followTimeline.startTempo ?? songTempo(chart!.content);
      setPlayCount({ ...tempo, length });
      follow.play(
        length === 'none'
          ? undefined
          : {
              beats: countInBeats(length, tempo.meter, tempo.unit),
              beatSeconds: clickSeconds(tempo),
              labelOf: (index) => countInBeatLabel(length, index, tempo.meter, tempo.unit),
            },
      );
    };
    // Silent still counts in: the shelf counts and the screen edges flash.
    if (bpm && (length !== 'none' || mixer.clicks || grooves.wanted)) {
      audioActions.stop(song!.id);
      const waking = wakeClickAudio(grooves.wanted || undefined);
      if (waking) {
        // The clock starts once the click can sound, so the first beat is never lost to the
        // audio waking up. A context that never starts leaves the flash to keep time.
        if (playWaitingRef.current) return;
        playWaitingRef.current = true;
        const go = () => {
          if (!playWaitingRef.current) return;
          playWaitingRef.current = false;
          begin();
        };
        void waking.then(go);
        window.setTimeout(go, CLICK_WAKE_LIMIT_MS);
        return;
      }
    }
    begin();
  }
  function resumeFollow() {
    // Following needs the whole song on the page, not one section's lyrics.
    if (readingSection) setActiveSection('song');
    follow.resume();
  }
  function pausePlay() {
    // Play's click stops with the timer.
    follow.pause();
  }
  const transportActive = follow.status !== 'idle';
  const transport = (playAvailable || referenceClock) && (
    <PlayTransport
      key="play"
      follow={follow}
      timeline={followTimeline}
      tempo={bpmLabel(chart.content, '')}
      showBpm={Boolean(gig)}
      recording={referenceClock !== null}
      onPlay={startPlay}
      onPause={pausePlay}
      onStop={follow.stop}
      onResume={resumeFollow}
      onFromHere={() => {
        if (readingSection) setActiveSection('song');
        if (!referenceClock && (mixer.clicks || grooves.wanted))
          wakeClickAudio(grooves.wanted || undefined);
        follow.fromHere();
      }}
    />
  );
  const mixerButton = transport && (
    <button
      key="mixer"
      type="button"
      className="shelf-mixer"
      data-on={mixer.label ? true : undefined}
      aria-haspopup="dialog"
      aria-label={mixer.label ? `Mixer, ${mixer.label.long}` : 'Mixer'}
      title="Mixer"
      onClick={() => setMixing(true)}
    >
      <SlidersVertical size={14} aria-hidden="true" />
    </button>
  );
  hasBpmRef.current = Boolean(chart.content.bpm) || referenceClock !== null;
  toggleCountRef.current = pressCountInPedal;
  toggleGigViewRef.current = () => {
    if (!gig) return;
    const avail = availableSongViews(chart);
    if (!avail.chart || !avail.lyrics) return;
    const nextView: 'chart' | 'lyrics' = view === 'chart' ? 'lyrics' : 'chart';
    chooseView(nextView);
  };

  const reserved = reference.restoring ?? referenceSession?.from;
  const placeholder = reserved && <RestoringStage source={reserved} />;
  const stage = referenceSession ? (
    <Suspense fallback={placeholder}>
      <ReferenceStage
        key={referenceSession.source}
        session={referenceSession}
        media={reference}
        title={`${song.title} on YouTube`}
        songLength={songDuration}
        timeline={followTimeline}
        roles={sectionRoles}
        tempo={referenceTempo}
        standby={standby}
        split={stageSplit}
      />
    </Suspense>
  ) : (
    placeholder
  );
  const restore = !reference.restoring &&
    (!referenceSession || referenceSession.leaving) &&
    (reference.saved || (!gig && reference.enabled)) && <ReferenceRestore media={reference} />;
  const mediaSheet = reference.sheetOpen && !gig?.standby && !gig?.shared && !snapshot && (
    <Suspense fallback={null}>
      <ReferenceMediaSheet
        media={reference}
        song={song}
        chart={chart}
        timeline={followTimeline}
        readOnly={Boolean(gig)}
        onUnsilence={mixer.unsilence}
        onUseBpm={
          gig
            ? undefined
            : (bpm) => {
                changeBpm(bpm);
                reference.tell(
                  withSilenced(`Tempo set to ${bpmLabel({ ...chart.content, bpm }, '')}`),
                  () => undoRef.current(false),
                );
              }
        }
        onUseMeter={
          gig
            ? undefined
            : (meter) => {
                change((current) => {
                  setSongMeter(current.content, meter);
                  if (current.content.bpm != null) {
                    applyAutoTimingToChart(current, {
                      duration: song.duration,
                      allowTempoAdjustment: false,
                    });
                  }
                });
                reference.tell(withSilenced(`Metre set to ${meter}`), () => undoRef.current(false));
              }
        }
      />
    </Suspense>
  );

  if (cut)
    return (
      <Suspense fallback={null}>
        <CutPage
          chart={chart}
          song={song}
          timing={timing}
          stage={stage}
          restore={restore}
          editor={{
            history,
            change: (edit) =>
              change((current) => {
                edit(current);
                current.reviewed = true;
              }).notice,
            arrange: arrangeSection,
            undo,
            recalcToastIdRef,
            clearRecalcToast,
          }}
        />
        {mediaSheet}
      </Suspense>
    );
  if (quick)
    return (
      <Suspense fallback={null}>
        <QuickInput chart={chart} song={song} change={change} />
      </Suspense>
    );
  const cutHref = `/charts/${id}/cut`;
  const standalonePlayHref = standaloneGigHref(id, undefined, prefs.gigStartFocus);
  const offerCutPrompt =
    !gig && !snapshot && !detectChip && !cutPromptDismissed && shouldOfferCutPrompt(chart);
  const toCheck = gig || snapshot ? [] : sectionsToCheck(lines);
  // Sections added by hand are known about; the prompt is for what the app guessed.
  const offerCheck = toCheck.some((section) => section.provenance !== 'manual');
  const startCheck = () => setChecking(toCheck.map((section) => section.id));
  // The menu and prompts below the title hold still while the song plays or something else is asked.
  const quiet = !!gig || !!snapshot || focused || transportActive || !!timing.review;
  const uncertainBarCount = toCheck.filter((s) => sectionDoubt(s) === 'bars').length;
  const cueDraft =
    cueDraftTarget &&
    writtenCues.find((item) => {
      const slot = canonicalCueSlot(item.line, item.placement);
      const target = canonicalCueSlot(cueDraftTarget.line, cueDraftTarget.placement);
      return slot.line === target.line && slot.placement === target.placement;
    });
  function commitCue(music: SheetsDraft, text?: string) {
    if (!cueDraftTarget || !chart) return;
    const latest = getLibrary().charts.find((c) => c.id === id);
    const anchor = chart.source.lines[cueDraftTarget.line]?.id;
    const line = latest?.source.lines.findIndex((l) => l.id === anchor) ?? -1;
    const slot = canonicalCueSlot(line, cueDraftTarget.placement);
    const currentCue =
      latest &&
      normalizeLyricCues(latest.content.lyricCues, latest.source.lines.length).find(
        (item) => item.line === slot.line && item.placement === slot.placement,
      );
    // A linked edit made in the form is already in the chart, so it is not another tab's change.
    const original = cueDraft && {
      ...cueDraft,
      ...(cueDraft.sheets && { sheets: music.original }),
    };
    if (
      line < 0 ||
      (original && !currentCue) ||
      (text === undefined && JSON.stringify(currentCue) !== JSON.stringify(original))
    ) {
      showToast('Cue changed elsewhere. Chart left unchanged.', { tone: 'notice' });
      return;
    }
    const captionConflict =
      currentCue &&
      currentCue.text !== original?.text &&
      text &&
      text !== original?.text &&
      text !== currentCue.text;
    change((current) => {
      if (text === undefined) return removeLyricCue(current, line, cueDraftTarget.placement);
      upsertLyricCue(current, {
        line,
        placement: cueDraftTarget.placement,
        text:
          (!text || text === original?.text || captionConflict) && currentCue
            ? currentCue.text
            : text,
        sheets: reconcileSheets(music.original, music.sheets, currentCue?.sheets),
      });
    });
    if (captionConflict)
      showToast('Kept the cue caption from another tab', { tone: 'notice', duration: 6500 });
  }
  const sectionAtLine = (index: number | undefined) => {
    const lineId = index === undefined ? undefined : chart.source.lines[index]?.id;
    return lineId
      ? lines.find((section) => section.lines.some((line) => line.id === lineId))
      : undefined;
  };
  const meterAtLine = (index: number | undefined) => {
    const owner = sectionAtLine(index);
    return owner
      ? sectionStart(lines, owner.id, songTempo(chart.content)).meter
      : chart.content.meter || '4/4';
  };
  const cueSection = sectionAtLine(cueDraftTarget?.line);
  // Why the Bars column is empty, or which of its counts are guesses, with the way to fix it.
  const needsTempo =
    !chart.content.bpm &&
    !timing.loadingTempo &&
    toCheck.some((section) => sectionDoubt(section) === 'missing');
  const barsPrompt = needsTempo ? (
    <button type="button" className="detect-chip" onClick={() => setAudioDetails(true)}>
      <Gauge size={14} aria-hidden="true" />
      <span>Tap the tempo to estimate bars</span>
    </button>
  ) : offerCheck && chart.content.bpm ? (
    <button type="button" className="detect-chip" onClick={startCheck}>
      <ListChecks size={14} aria-hidden="true" />
      <span>Check {pluralize(toCheck.length, 'section')}</span>
    </button>
  ) : null;
  const offerBarsPrompt =
    barsPrompt && !gig && !snapshot && !detectChip && !offerCutPrompt && !barsPromptDismissed;
  const menuGroups = [
    {
      label: 'Chart',
      items: [
        ...(canEnterStandaloneGig
          ? [
              {
                label: 'Gig mode',
                icon: <Play size={15} aria-hidden="true" />,
                value: 'Read-only',
                placement: 'tile' as const,
                onClick: () => router.push(standalonePlayHref),
              },
            ]
          : []),
        ...(song.hideSheetMusic ||
        library.charts.some((c) => c.songId === song.id && allSheets(c.content).length)
          ? [
              {
                label: song.hideSheetMusic ? 'Show sheet music' : 'Hide sheet music',
                icon: <Music2 size={15} aria-hidden="true" />,
                placement: 'primary' as const,
                onClick: () => {
                  const setHidden = (hidden: boolean) => {
                    mutate((lib) => {
                      const stored = lib.songs.find((s) => s.id === song.id);
                      if (stored) stored.hideSheetMusic = hidden;
                    });
                  };
                  const hidden = !song.hideSheetMusic;
                  setHidden(hidden);
                  showToast(hidden ? 'Sheet music hidden' : 'Sheet music shown', {
                    action: { label: 'Undo', onClick: () => setHidden(!hidden) },
                  });
                },
              },
            ]
          : []),
        ...(toCheck.length > 0
          ? [
              {
                label: 'Check sections',
                icon: <ListChecks size={15} aria-hidden="true" />,
                value: toCheck.length,
                placement: 'primary' as const,
                onClick: () => {
                  if (view !== 'chart' && !paired) chooseView('chart');
                  startCheck();
                },
              },
            ]
          : []),
        ...(gig || snapshot
          ? []
          : [
              {
                label: 'Reference audio & video',
                icon: <AudioWaveform size={15} aria-hidden="true" />,
                value: reference.saved ? undefined : 'Add',
                placement: 'primary' as const,
                onClick: reference.openSheet,
              },
              {
                label: 'Chart notes',
                icon: <NotebookPen size={15} aria-hidden="true" />,
                value: chart.content.notes.trim() ? undefined : 'Add',
                onClick: () => setNotesOpen(true),
              },
              {
                label: 'Quick input',
                icon: <TextCursorInput size={15} aria-hidden="true" />,
                value: 'Add sections',
                onClick: () => router.push(`/charts/${id}/quick`),
              },
            ]),
        ...(uncertainBarCount > 0
          ? [
              {
                label: 'Confirm estimated bars',
                icon: <Check size={15} aria-hidden="true" />,
                value: uncertainBarCount,
                placement: 'primary' as const,
                onClick: () => {
                  change((current) => {
                    confirmAllUncertainBars(current.content.sections);
                  });
                  showToast(
                    uncertainBarCount === 1
                      ? 'Confirmed 1 bar count'
                      : `Confirmed ${uncertainBarCount} bar counts`,
                  );
                },
              },
            ]
          : []),
      ],
    },
    {
      label: 'History',
      items: [
        ...(past.length
          ? [
              {
                label: 'Undo',
                icon: <Undo2 size={15} aria-hidden="true" />,
                placement: 'primary' as const,
                onClick: () => undo(),
              },
            ]
          : []),
        ...(future.length
          ? [
              {
                label: 'Redo',
                icon: <Redo2 size={15} aria-hidden="true" />,
                placement: 'primary' as const,
                onClick: () => undo(true),
              },
            ]
          : []),
      ],
    },
    {
      label: 'Lyrics',
      items: [
        {
          label: 'Edit lyrics',
          icon: <FileText size={15} aria-hidden="true" />,
          value: chart.source.lines.length
            ? pluralize(chart.source.lines.length, 'line')
            : 'Add lyrics',
          placement: 'tile' as const,
          onClick: () => setLyricsEditOpen(true),
        },
        {
          label: 'Find lyrics',
          icon: <Search size={15} aria-hidden="true" />,
          onClick: () => setSourceOpen(true),
        },
        ...(hasPinnedLyrics && !gig && !snapshot
          ? [
              {
                label: 'Unpin all lyrics',
                icon: <PinOff size={15} aria-hidden="true" />,
                onClick: unpinAll,
              },
            ]
          : []),
        ...(prefs.timingInspector && !gig && !snapshot
          ? [
              {
                label: 'Timing inspector',
                icon: <Activity size={15} aria-hidden="true" />,
                onClick: () => setInspectorOpen(true),
              },
            ]
          : []),
        ...(chart.content.sections.some((s) => !s.candidate) && !isUntouchedLyricStart(chart)
          ? [
              {
                label: 'Re-detect with edits',
                icon: <ScanText size={15} aria-hidden="true" />,
                onClick: refreshEstimates,
              },
              ...(chart.source.lines.length
                ? [
                    {
                      label: 'Rebuild from current lyrics',
                      destructive: true,
                      icon: <RotateCcw size={15} aria-hidden="true" />,
                      onClick: () =>
                        warn(
                          contentSheetIds(chart.content).length,
                          'Rebuild sections',
                          () => void redetect(),
                          'Keeps your current whole-song lyrics, including edits. Rebuilding replaces cuts, section lyrics, section tempos, counts and notes, pins the first lyric of each new section, and clears other pins and cues.',
                        ),
                    },
                  ]
                : []),
            ]
          : chart.source.lines.length
            ? [
                {
                  label: 'Detect from lyrics',
                  icon: <ScanText size={15} aria-hidden="true" />,
                  onClick: () => void redetect({ first: true, showChart: true }),
                },
              ]
            : []),
      ],
    },
  ];

  const songCharts = chartsForSong(library.charts, song.id);
  const arrangementName =
    songCharts.length > 1 ? chartDisplayNames(library.charts).get(chart.id) : null;
  const availableViews = availableSongViews(chart);
  const singleViewSwipe =
    !gig && !paired && !lyricsCueEditActive && availableViews.chart && availableViews.lyrics;
  const visibleSheets = visibleChartSheets({
    content: chart.content,
    sourceLines: chart.source.lines,
    sections: lines,
    cues: writtenCues,
    readingSectionId: activeSection && activeSection !== 'song' ? activeSection : null,
    view,
    paired,
    showPinnedCues: prefs.showPinnedCues,
    hideSheetMusic: song.hideSheetMusic,
  });
  const scalingSheet =
    !gig && !snapshot && scalingSheetId
      ? (visibleSheets.find((s) => s.id === scalingSheetId) ?? null)
      : null;

  return (
    <div
      className="sheet-page"
      data-view={view}
      data-gig={Boolean(gig)}
      data-paired={paired}
      data-focused={focused}
      data-focus-size={focusSizeVisible}
      data-reading-roomy={chartSize > 24}
      data-density={prefs.chartDensity}
      data-gig-columns={
        (gig && prefs.chartDensity === 'compact' && view === 'chart' && !paired) || undefined
      }
      data-view-swipe={singleViewSwipe || undefined}
      style={
        {
          '--lyric-size': `${lyricSize}px`,
          '--reading-scale': chartSize / 18,
          '--row-pad': `${chartRowPaddingPx(chartSize, prefs.chartDensity)}px`,
        } as CSSProperties
      }
    >
      {(prefs.visualBeatFlash || prefs.clickSound === 'silent') && (
        <div className="beat-flash-edge" data-beat={beatPulse ?? undefined} aria-hidden="true" />
      )}
      {stage}
      <header className="sheet-head" inert={focused} aria-hidden={focused}>
        <div className="sheet-identity">
          {gig ? (
            <SongArt song={song} big />
          ) : (
            <ListenCover song={song} bpm={chart.content.bpm} meter={chart.content.meter} />
          )}
          <div className="sheet-heading">
            {!gig && !snapshot ? (
              <h1>
                <Link
                  className="sheet-title sheet-song-link"
                  href={songHubHref(song.id, chart.id)}
                  title="Browse arrangements"
                >
                  {song.title}
                </Link>
              </h1>
            ) : (
              <h1 className="sheet-title" title={song.title}>
                {song.title}
              </h1>
            )}
            <p className="sheet-meta" title={song.artist}>
              <span>
                {artistLabel(song.artist)}
                {arrangementName ? ` · ${arrangementName}` : ''}
              </span>
            </p>
          </div>
        </div>
        {setlistGig ? (
          <div className="gig-crumb">
            <Link href={gig!.exitHref} title={setlistGig.setlist.name}>
              <ChevronLeft size={15} aria-hidden="true" />
              <span>{setlistGig.setlist.name}</span>
            </Link>
            <span>
              {setlistGig.index + 1} / {setlistGig.setlist.entries.length}
            </span>
          </div>
        ) : gig ? (
          <div className="gig-crumb">
            {!gig.shared && (
              <Link href={gig.exitHref} title="Exit gig mode">
                <ChevronLeft size={15} aria-hidden="true" />
                <span>Exit gig</span>
              </Link>
            )}
            <span>{gig.shared ? 'Shared chart' : 'Gig mode'}</span>
          </div>
        ) : (
          (timing.loadingTempo || chart.content.bpm || chart.content.meter) && (
            <span className="sheet-status-meta">
              {timing.loadingTempo && (
                <>
                  <TempoLoading />{' '}
                </>
              )}
              {[bpmLabel(chart.content, ''), chart.content.meter].filter(Boolean).join(' · ')}
            </span>
          )
        )}
        {restore}
        <span className="sr-only" role="status">
          {timing.loadingTempo ? 'Estimating tempo' : ''}
        </span>
      </header>
      {focused && <h1 className="sr-only">{song.title}</h1>}
      {!focused && gig?.shared?.status}
      {gig?.archived && (
        <p className="gig-archive" role="status">
          Saved copy · original arrangement unavailable
        </p>
      )}
      {gig?.entry?.note && <p className="gig-entry-note">{gig.entry.note}</p>}
      {error && (
        <div className="sheet-error-banner">
          <ErrorMessage>{error}</ErrorMessage>
          <IconButton label="Dismiss error" onClick={() => setError('')}>
            <X size={16} aria-hidden="true" />
          </IconButton>
        </div>
      )}
      <MusicReader
        chartMusic={chartMusic}
        scale={(view === 'lyrics' ? lyricSize : chartSize) / 18}
        defaultMusicScale={prefs.defaultSheetMusicScale}
        hidden={song.hideSheetMusic}
        standby={standby}
        scalingId={scalingSheet?.id ?? null}
        onStartScaling={gig || snapshot ? undefined : startScaling}
        onSelectScaling={gig || snapshot ? undefined : selectScaling}
        onScaleSheet={gig || snapshot ? undefined : scaleSheet}
        playhead={scorePlayhead}
        meterForSheet={(id) => {
          const owner = lines.find((section) => section.sheets?.some((s) => s.id === id));
          if (owner) return sectionStart(lines, owner.id, songTempo(chart.content)).meter;
          const cue = writtenCues.find((cue) => cue.sheets?.some((s) => s.id === id));
          return meterAtLine(cue?.line);
        }}
        tempoForSheet={(id) => {
          const has = ({ sheets }: { sheets?: { id: string }[] }) =>
            sheets?.some((s) => s.id === id);
          const owner = lines.find(has) ?? sectionAtLine(writtenCues.find(has)?.line);
          return scoreTempo(chart.content, lines, owner?.id);
        }}
        onUpdate={
          gig || snapshot
            ? undefined
            : (next, original, linked) => {
                const latestLib = getLibrary();
                const latest = latestLib.charts.find((c) => c.id === id);
                const currentScore =
                  latest && allSheets(latest.content).find((s) => s.id === next.id);
                const visibilityChanged = !!original.hidden !== !!next.hidden;
                const unlinking =
                  !!original.sourceId && !next.sourceId && sameScore(next, original);
                const musicChanged = !visibilityChanged && !unlinking;
                const linkedTarget =
                  linked && original.sourceId
                    ? latestLib.sheetMusic?.find((s) => s.id === original.sourceId)
                    : undefined;
                const linkedConflict =
                  linked &&
                  !!original.sourceId &&
                  (currentScore?.sourceId !== original.sourceId ||
                    (!!linkedTarget && !sameScore(linkedTarget, original)));
                if (
                  !currentScore ||
                  (musicChanged && !sameScore(currentScore, original)) ||
                  linkedConflict
                ) {
                  showToast(
                    !musicChanged
                      ? 'Sheet removed in another tab'
                      : 'Chart changed. Saved a copy in Sheet Music.',
                    { tone: 'notice' },
                  );
                  return false;
                }
                if (visibilityChanged && !!currentScore.hidden === !!next.hidden) return true;
                if (linked && original.sourceId) {
                  chartMusic.updateLinked(original.sourceId, next);
                  return true;
                }
                change((current) =>
                  mapSheets(current.content, (sheet) => {
                    if (sheet.id !== next.id) return sheet;
                    if (visibilityChanged) return { ...sheet, hidden: next.hidden };
                    return unlinking ? unlinkedMusic(sheet) : placeMusic(sheet, next);
                  }),
                );
                if (!musicChanged)
                  recalcToastIdRef.current = showToast(
                    unlinking
                      ? 'Sheet is now its own copy'
                      : next.hidden
                        ? 'Sheet hidden'
                        : 'Sheet shown',
                    { action: { label: 'Undo', onClick: () => undoRef.current(false) } },
                  );
                return true;
              }
        }
      >
        <div
          ref={scrollRef}
          className="sheet-scroll"
          onClickCapture={(event) => {
            if (!suppressSwipeClick.current) return;
            suppressSwipeClick.current = false;
            event.preventDefault();
            event.stopPropagation();
          }}
          onPointerDown={(event) => {
            suppressSwipeClick.current = false;
            if (!event.isPrimary || event.pointerType === 'mouse') return;
            if (document.querySelector('dialog[open]')) return;
            const target = event.target as Element;
            // Ignore screen-edge swipes so the browser's back/forward navigation stays intact.
            if (isEdgeSwipeStart(event.clientX, window.innerWidth)) return;
            if (!singleViewSwipe || scalingSheet) return;
            if (
              target.closest(
                'a,input,textarea,select,[contenteditable],[role="slider"],button:not(.timeline-edit-cell)',
              )
            )
              return;
            swipe.current = { x: event.clientX, y: event.clientY };
          }}
          onPointerMove={(event) => {
            if (
              swipe.current &&
              Math.abs(event.clientY - swipe.current.y) > 12 &&
              Math.abs(event.clientY - swipe.current.y) > Math.abs(event.clientX - swipe.current.x)
            )
              swipe.current = null;
          }}
          onPointerCancel={() => {
            swipe.current = null;
          }}
          onPointerUp={(event) => {
            const start = swipe.current;
            swipe.current = null;
            if (!start) return;
            if (!singleViewSwipe || scalingSheet) return;
            const direction = swipeDirection(event.clientX - start.x, event.clientY - start.y, {
              startX: start.x,
              viewportWidth: window.innerWidth,
            });
            if (direction === 1 && view === 'chart' && availableViews.lyrics) {
              suppressSwipeClick.current = true;
              chooseView('lyrics');
            } else if (direction === -1 && view === 'lyrics' && availableViews.chart) {
              suppressSwipeClick.current = true;
              chooseView('chart');
            }
          }}
        >
          {!focused &&
            !readingSection &&
            !lyricsCueEditActive &&
            !scalingSheet &&
            !transportActive && (
              <TimingPrompt chart={chart} timing={timing} onApply={acceptTiming} />
            )}
          {readingSection ? (
            <SectionLyricsReader
              section={readingSection}
              sections={lyricSections}
              source={chart.source}
              lyricCues={writtenCues}
              onSection={(sectionId) => {
                setActiveSection(sectionId);
                window.scrollTo({ top: 0, behavior: 'instant' });
              }}
              onCue={gig || snapshot ? undefined : (lineId) => pinCue(readingSection.id, lineId)}
              onEditLyrics={
                gig || snapshot ? undefined : () => setLyricEditingId(readingSection.id)
              }
              onWholeSong={
                wholeSongSource.lines.length || wholeSongSource.raw.trim()
                  ? () => setActiveSection('song')
                  : undefined
              }
            />
          ) : view === 'lyrics' && !paired ? (
            <LyricsSheet
              saved={plainLyrics(wholeSongSource.raw)}
              lines={wholeSongSource.lines}
              lyricCues={writtenCues}
              attribution={chart.source.attribution}
              canEdit={canEditLyricsCues && !focused}
              onDetect={
                detectInLyrics && !focused
                  ? () => void redetect({ first: true, showChart: true })
                  : undefined
              }
              editing={lyricsCueEditActive}
              onToggleEdit={() => {
                setDockMode('idle');
                setCueDraftTarget(null);
                // Editing hides the transport, so the song stops moving under the cue targets.
                if (
                  !editingLyricsCues &&
                  (follow.status === 'playing' || follow.status === 'countin')
                )
                  pausePlay();
                setEditingLyricsCues((on) => !on);
              }}
              onEditCue={
                lyricsCueEditActive
                  ? (line, placement) => setCueDraftTarget({ line, placement })
                  : undefined
              }
              onAdd={gig || snapshot ? undefined : () => setLyricsEditOpen(true)}
              onFind={gig || snapshot ? undefined : () => setSourceOpen(true)}
            />
          ) : (
            <>
              {detectChip && !gig && chart.source.lines.length > 0 && (
                <button
                  type="button"
                  className="detect-chip"
                  onClick={() => void redetect({ first: true })}
                >
                  Auto-detect from lyrics
                </button>
              )}
              {offerCutPrompt && (
                <SheetPrompt
                  label="Restructure sections"
                  away={focused}
                  dismissLabel="Dismiss cut suggestion"
                  onDismiss={() => setCutPromptDismissed(true)}
                >
                  <Link href={cutHref} className="detect-chip">
                    <Scissors size={14} aria-hidden="true" />
                    <span>Cut lyrics into sections</span>
                  </Link>
                </SheetPrompt>
              )}
              {offerBarsPrompt && (
                <SheetPrompt
                  label="Bar counts"
                  away={quiet}
                  dismissLabel="Dismiss bar count suggestion"
                  onDismiss={() => setBarsPromptDismissed(true)}
                >
                  {barsPrompt}
                </SheetPrompt>
              )}
              <ChartNotes
                notes={chart.content.notes}
                onEdit={gig || snapshot ? undefined : () => setNotesOpen(true)}
              />
              <ChartTimeline
                sections={lines}
                songBpm={chart.content.bpm}
                duration={song.duration}
                meter={chart.content.meter}
                tempoUnit={chart.content.tempoUnit}
                source={chart.source}
                lyricCues={writtenCues}
                editable={!gig && !snapshot}
                gig={Boolean(gig)}
                chartSize={chartSize}
                onChange={change}
                onSaveSection={saveSectionEdit}
                arrange={arrangeSection}
                checking={checking}
                onCheckEnd={endCheck}
                paired={paired}
                lyricControls={paired ? pairedSizeControl : undefined}
                playheadRef={followTimeline ? playheadRef : undefined}
                onEditLyrics={gig || snapshot ? undefined : setLyricEditingId}
                onOpenLyrics={hasLinkedLyrics ? openSectionLyrics : undefined}
                onCue={gig || snapshot ? undefined : pinCue}
                onQuickInput={
                  gig || snapshot ? undefined : () => router.push(`/charts/${id}/quick`)
                }
                onAddLyrics={
                  gig || snapshot || chartHasLyrics(chart) ? undefined : () => setSourceOpen(true)
                }
              />
            </>
          )}
        </div>
      </MusicReader>
      {gig ? (
        <GigDockSlot idle={standby}>
          <Suspense fallback={null}>
            <GigDock
              setlist={setlistGig?.setlist}
              currentEntryId={setlistGig?.entry.id}
              exitHref={gig.exitHref}
              focused={focused}
              onFocus={toggleFocus}
              sizeControl={dockSizeControl}
              shelf={
                <ReadingShelf
                  toolsRef={readingToolsRef}
                  controls={[
                    playAvailable || referenceClock !== null
                      ? (!focused || transportActive) && transport
                      : !focused && (
                          <ClickChip
                            key="count"
                            tempo={songTempo(chart.content)}
                            playing={clicking}
                            onToggle={toggleClick}
                          />
                        ),
                    showDockSize && !transportActive && (
                      <TextSizeScrub
                        key="size"
                        value={dockSizeIsChart ? chartSize : lyricSize}
                        onChange={dockSizeIsChart ? changeChartSize : changeLyricSize}
                        relative={dockSizeIsChart}
                      />
                    ),
                    (!focused || transportActive) && mixerButton,
                  ]}
                  statuses={[
                    !focused && !transportActive && wakeLocked && <ScreenAwakeStatus key="awake" />,
                    !focused &&
                      !transportActive &&
                      setlistGig &&
                      prefs.gigShowUpNext &&
                      nextSong &&
                      nextTempo && (
                        <span key="next" className="shelf-status gig-up-next-peek">
                          <span>Next</span>
                          <strong>
                            {nextTempo.replace(/ BPM$/, '')}
                            {nextTempo.endsWith(' BPM') && (
                              <span className="shelf-bpm-unit"> BPM</span>
                            )}
                          </strong>
                        </span>
                      ),
                  ]}
                />
              }
              shelfHidden={!readingToolsVisible}
              view={view}
              pinnedView={setlistGig ? setlistGig.entry.pinnedView : chart.gigPinnedView}
              available={availableViews}
              previous={setlistGig ? setlistGig.index > 0 : false}
              next={Boolean(nextEntry)}
              nextTitle={nextSong?.title}
              showUpNext={prefs.gigShowUpNext}
              onView={(next) => {
                chooseView(next);
                // From one section's lyrics to the whole song, which starts at its top.
                if (next === view) window.scrollTo({ top: 0, behavior: 'instant' });
              }}
              save={gig.shared?.save}
              onPinView={
                gig.shared
                  ? undefined
                  : setlistGig
                    ? (nextPin) => {
                        mutate((lib) => {
                          setSetlistEntryPinnedView(
                            lib,
                            setlistGig.setlist.id,
                            setlistGig.entry.id,
                            nextPin,
                          );
                        });
                        showToast(
                          nextPin ? `Pinned ${nextPin} for this setlist` : 'View pin cleared',
                        );
                      }
                    : !snapshot
                      ? (nextPin) => {
                          mutate((lib) => {
                            setChartGigPinnedView(lib, chart.id, nextPin);
                          });
                          showToast(
                            nextPin ? `Pinned ${nextPin} for gig mode` : 'View pin cleared',
                          );
                        }
                      : undefined
              }
              onPrevious={() => navigateGig(-1)}
              onNext={() => navigateGig(1)}
              onJump={gig.onJump}
            />
          </Suspense>
        </GigDockSlot>
      ) : (
        <SheetDock
          chart={chart}
          song={song}
          mode={dockMode}
          onMode={setDockMode}
          cutProminent={offerCutPrompt}
          onOpenCut={() => {
            setDockMode('idle');
            router.push(cutHref);
          }}
          onOpenMore={() => {
            setDockMode('idle');
            // Sheets the More sheet morphs into must be ready to take over from it.
            preloadMoreSheets();
            setMoreMounted(true);
            setMoreOpen(true);
          }}
          editingCues={lyricsCueEditActive}
          scalingBar={
            scalingSheet ? (
              <SheetScaleBar
                sheet={scalingSheet}
                defaultScale={prefs.defaultSheetMusicScale}
                onScale={(next) => scaleSheet(scalingSheet, next)}
                onCancel={cancelScaling}
                onDone={() => finishScaling(true)}
              />
            ) : undefined
          }
          canUndo={past.length > 0}
          canRedo={future.length > 0}
          onUndo={() => undo(false)}
          onRedo={() => undo(true)}
          onEditLyrics={() => setLyricsEditOpen(true)}
          onDoneEditingCues={() => {
            setEditingLyricsCues(false);
            setCueDraftTarget(null);
          }}
          sizeControl={dockSizeControl}
          shelf={
            scalingSheet ? (
              <SheetScaleShelf
                sheet={scalingSheet}
                defaultScale={prefs.defaultSheetMusicScale}
                multipleSheets={visibleSheets.length > 1}
                onReset={() => scaleSheet(scalingSheet, undefined)}
              />
            ) : showDockSize || canEnterStandaloneGig || showAwakeInNormalShelf || transport ? (
              <ReadingShelf
                toolsRef={readingToolsRef}
                controls={[
                  !focused && !lyricsCueEditActive && !transportActive && canEnterStandaloneGig && (
                    <Link
                      key="gig"
                      href={standalonePlayHref}
                      className="gig-enter-trigger"
                      aria-label="Gig mode"
                      title="Open read-only gig mode"
                    >
                      <span>Gig</span>
                    </Link>
                  ),
                  !lyricsCueEditActive && (!focused || transportActive) && transport,
                  showDockSize && !transportActive && (
                    <TextSizeScrub
                      key="size"
                      value={dockSizeIsChart ? chartSize : lyricSize}
                      onChange={dockSizeIsChart ? changeChartSize : changeLyricSize}
                      relative={dockSizeIsChart}
                    />
                  ),
                  !lyricsCueEditActive && (!focused || transportActive) && mixerButton,
                ]}
                statuses={[
                  showAwakeInNormalShelf && !transportActive && <ScreenAwakeStatus key="awake" />,
                ]}
              />
            ) : undefined
          }
          shelfHidden={scalingSheet ? false : !readingToolsVisible}
          audioDetails={audioDetails}
          onOpenAudioDetails={() => setAudioDetails(true)}
          onCloseAudioDetails={closeTempo}
          clicking={clicking}
          clickBeat={clickBeat}
          timing={timing}
          onApplyReview={acceptTiming}
          onBpm={(value, remember = true) => {
            holdPlaces();
            changeBpm(value, remember);
            if (!value) stopClick();
          }}
          onReading={(reading) => {
            holdPlaces();
            change((current) => {
              applyTempoReading(current.content, reading);
              // The same speed in another unit leaves every count alone.
              if (!reading.sameSpeed)
                applyAutoTimingToChart(current, { duration: song.duration, spotGaps: false });
            });
          }}
          onPreviewStart={stopClick}
          onOpenReference={reference.openSheet}
          onToggleClick={toggleClick}
          onStopClick={stopClick}
          view={readerView}
          showBoth={wide && hasLinkedLyrics}
          onView={(next) => {
            if (next === 'both') {
              chooseView('chart');
              setManualCombined(true);
            } else chooseView(next);
          }}
          focused={focused}
          onFocus={toggleFocus}
        />
      )}
      {!gig && (moreOpen || moreMounted) && (
        <Suspense fallback={null}>
          <ChartActionsSheet
            open={moreOpen}
            onClose={() => setMoreOpen(false)}
            chart={chart}
            songTitle={song.title}
            onPreviewOpen={() => setAudioDetails(true)}
            onLyricSizeChange={changeLyricSize}
            onMeterChange={(value) =>
              change((current) => {
                setSongMeter(current.content, value);
                if (current.content.bpm != null) {
                  applyAutoTimingToChart(current, {
                    duration: song.duration,
                    allowTempoAdjustment: false,
                  });
                }
              })
            }
            onShare={() => setSharing(true)}
            onDownload={() => {
              void reportBackup(
                downloadProjectBackup(library, song.title, { chartIds: [id] }),
                'Project backup downloaded',
              );
            }}
            onDelete={() => setDeleting(true)}
            groups={menuGroups}
          />
        </Suspense>
      )}
      {mixing && !standby && (
        <Suspense fallback={null}>
          <ChartMixerSheet
            mixer={mixer}
            grooves={grooves}
            song={song.title}
            playing={follow.status === 'playing' || follow.status === 'countin'}
            onPlay={
              referenceClock || followTimeline
                ? follow.status === 'playing' || follow.status === 'countin'
                  ? pausePlay
                  : startPlay
                : undefined
            }
            onWake={() => {
              wakeClickAudio(true);
            }}
            onClose={() => setMixing(false)}
          />
        </Suspense>
      )}
      {mediaSheet}
      {sharing && (
        <Suspense fallback={null}>
          <ShareSheet target={{ kind: 'chart', id }} onClose={() => setSharing(false)} />
        </Suspense>
      )}
      {inspectorOpen && prefs.timingInspector && !gig && !snapshot && (
        <Suspense fallback={null}>
          <TimingInspector
            chart={chart}
            duration={songDuration}
            onClose={() => setInspectorOpen(false)}
          />
        </Suspense>
      )}
      {lyricsEditOpen && !gig && !snapshot && (
        <Suspense fallback={null}>
          <EditLyricsSheet
            initialRaw={
              plainLyrics(chart.source.raw) ||
              chart.source.lines.map((line) => line.text).join('\n')
            }
            subtitle={
              lines.length > 0 || chart.content.lyricCues?.length
                ? 'Cuts, pins, and lyric cues remap automatically'
                : 'Whole song lyrics · paste or type below'
            }
            onSave={saveLyrics}
            onFind={() => setSourceOpen(true)}
            onClose={() => setLyricsEditOpen(false)}
          />
        </Suspense>
      )}
      {cueDraftTarget && !gig && !snapshot && chart.source.lines[cueDraftTarget.line] && (
        <ChartMusic value={chartMusic}>
          <LyricCueSheet
            key={`${cueDraftTarget.line}:${cueDraftTarget.placement}`}
            placement={cueDraftTarget.placement}
            lineText={chart.source.lines[cueDraftTarget.line].text}
            isLastLine={cueDraftTarget.line === chart.source.lines.length - 1}
            initial={cueDraft || undefined}
            meter={meterAtLine(cueDraftTarget.line)}
            tempo={scoreTempo(chart.content, lines, sectionAtLine(cueDraftTarget.line)?.id)}
            sectionLabel={
              cueSection && (sheetLabel(cueSection, lines, prefs.sectionNumbering) ?? 'Section')
            }
            onSave={(text, music) => commitCue(music, text)}
            onDelete={commitCue}
            onClose={() => setCueDraftTarget(null)}
          />
        </ChartMusic>
      )}
      {notesOpen && !gig && !snapshot && (
        <ChartNotesSheet
          notes={chart.content.notes}
          onSave={(notes) =>
            change((current) => {
              current.content.notes = notes;
            })
          }
          onClose={() => setNotesOpen(false)}
        />
      )}
      {lyricEditingSection && !gig && !snapshot && (
        <Suspense fallback={null}>
          <SectionLyricEditor
            key={`${chart.id}:${lyricEditingSection.id}`}
            section={lyricEditingSection}
            source={chart.source}
            sizeControl={
              <Suspense fallback={null}>
                <LyricSizeControl value={lyricSize} onChange={changeLyricSize} placement="top" />
              </Suspense>
            }
            label={
              sheetLabel(lyricEditingSection, lines, prefs.sectionNumbering) ??
              lyricEditingSection.name
            }
            onSave={saveSectionLyrics}
            onClose={() => setLyricEditingId(null)}
          />
        </Suspense>
      )}
      {confirmation}
      {sourceOpen && (
        <Suspense fallback={null}>
          <SourceImport
            chart={chart}
            sizeControl={
              <Suspense fallback={null}>
                <LyricSizeControl value={lyricSize} onChange={changeLyricSize} placement="top" />
              </Suspense>
            }
            song={song}
            onClose={() => setSourceOpen(false)}
            onImport={imported}
          />
        </Suspense>
      )}
      {deleting && (
        <Suspense fallback={null}>
          <DeleteItemDialog
            target={{ kind: 'chart', id }}
            onClose={() => setDeleting(false)}
            onDeleted={(undo) => {
              showToast('Moved to Recently deleted', { action: { label: 'Undo', onClick: undo } });
              router.push(songCharts.length > 1 ? songHubHref(song.id) : '/');
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

function ClickChip({
  tempo,
  playing,
  onToggle,
}: {
  /** The song's tempo; a BPM of 0 is unset. */
  tempo: Tempo;
  playing: boolean;
  onToggle: () => void;
}) {
  const { bpm } = tempo;
  return (
    <div
      className="bpm-float"
      data-playing={playing}
      style={bpm ? ({ '--beat': `${clickSeconds(tempo)}s` } as CSSProperties) : undefined}
    >
      {bpm ? (
        <button
          type="button"
          className="bpm-trigger"
          aria-pressed={playing}
          aria-label={`${playing ? 'Stop' : 'Start'} click, ${tempoWords(tempo)}`}
          onClick={onToggle}
        >
          {playing ? <Pause size={12} aria-hidden="true" /> : <MetronomeIcon size={13} />}
          <span>{tempoText(tempo)}</span>
        </button>
      ) : (
        <span aria-label="BPM not set">— BPM</span>
      )}
    </div>
  );
}

/** The click on its own: a steady beat while `bpm` is set. */
function useClick({
  bpm,
  audioRef,
  sound,
  accentBeatOne,
  meter,
  unit,
  onBeat,
}: {
  bpm: number | null;
  audioRef: RefObject<AudioContext | null>;
  sound: ClickOptions['sound'];
  accentBeatOne: boolean;
  meter: string | undefined;
  unit: TempoUnit | undefined;
  onBeat: (isDownbeat: boolean, label: number) => void;
}) {
  const onBeatRef = useRef(onBeat);
  useEffect(() => {
    onBeatRef.current = onBeat;
  });

  useEffect(() => {
    if (!bpm) return;
    let cancelled = false;
    let stopLoop: (() => void) | null = null;
    const context = sound === 'silent' ? null : audioRef.current;

    const start = () => {
      if (cancelled) return;
      stopLoop = startClickLoop({
        // A context the browser won't start leaves the flash to keep time.
        audio: context?.state === 'running' ? context : null,
        bpm,
        options: { sound, accentBeatOne, countIn: 'none', meter, unit },
        onBeat: (_beatInBar, isDownbeat, label) => onBeatRef.current(isDownbeat, label),
      });
    };

    if (context) {
      void context.resume().then(start, start);
    } else {
      start();
    }

    return () => {
      cancelled = true;
      stopLoop?.();
    };
  }, [accentBeatOne, audioRef, bpm, meter, unit, sound]);
}

/** A suggestion above the chart. It folds away, rather than vanishing, while the chart is read. */
function SheetPrompt({
  label,
  away,
  dismissLabel,
  onDismiss,
  children,
}: {
  label: string;
  away: boolean;
  dismissLabel: string;
  onDismiss: () => void;
  children: ReactNode;
}) {
  return (
    <div className="sheet-prompt fold" data-away={away}>
      <div>
        <div className="cut-prompt-row" role="region" aria-label={label}>
          {children}
          <button
            type="button"
            className="cut-prompt-dismiss"
            aria-label={dismissLabel}
            onClick={onDismiss}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}

function SheetDock({
  chart,
  song,
  mode,
  onMode,
  cutProminent,
  onOpenCut,
  onOpenMore,
  editingCues = false,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onEditLyrics,
  onDoneEditingCues,
  view,
  onView,
  showBoth,
  focused,
  onFocus,
  sizeControl,
  shelf,
  shelfHidden,
  audioDetails,
  timing,
  onOpenAudioDetails,
  onCloseAudioDetails,
  clicking,
  clickBeat,
  onBpm,
  onReading,
  onApplyReview,
  onPreviewStart,
  onOpenReference,
  onToggleClick,
  onStopClick,
  scalingBar,
}: {
  chart: Chart;
  song: Song;
  mode: 'idle' | 'search' | 'audio' | 'view';
  onMode: (mode: 'idle' | 'search' | 'audio' | 'view') => void;
  cutProminent: boolean;
  onOpenCut: () => void;
  onOpenMore: () => void;
  editingCues?: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onEditLyrics?: () => void;
  onDoneEditingCues?: () => void;
  view: ReaderView;
  onView: (view: ReaderView) => void;
  showBoth: boolean;
  focused: boolean;
  onFocus: () => void;
  sizeControl?: ReactNode;
  shelf?: ReactNode;
  shelfHidden?: boolean;
  audioDetails: boolean;
  timing: TimingController;
  onOpenAudioDetails: () => void;
  onCloseAudioDetails: () => void;
  clicking: boolean;
  clickBeat: number | null;
  onBpm: (value: number | null, remember?: boolean) => void;
  onReading: (reading: TempoReading) => void;
  onApplyReview: (review: TimingReview) => void;
  onPreviewStart: () => void;
  onOpenReference: () => void;
  onToggleClick: () => void;
  onStopClick: () => void;
  scalingBar?: ReactNode;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const search = usePillSearch({
    active: !focused && mode === 'search',
    onNavigate: () => onMode('idle'),
  });
  const tempoSuggestion = useMemo(
    () => analyzeChartTempoSuggestion(chart, song.duration),
    [chart, song.duration],
  );
  const audio = useSheetAudio({
    chart,
    timing,
    onApplyReview,
    song,
    bpm: chart.content.bpm,
    tempoSuggestion,
    active: !focused && mode === 'audio',
    detailsOpen: audioDetails,
    clicking,
    clickBeat,
    onDetails: onOpenAudioDetails,
    onCloseDetails: onCloseAudioDetails,
    onBpm,
    onReading,
    onPreviewStart,
    onOpenReference,
    onToggleClick,
    onStopClick,
  });

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const openSearch = useCallback(() => {
    flushSync(() => {
      if (focused) onFocus();
      onMode('search');
    });
    focusInPlace(searchInputRef.current);
  }, [focused, onFocus, onMode]);

  const closeSearch = useCallback(() => {
    search.clear();
    searchInputRef.current?.blur();
    onMode('idle');
  }, [search, onMode]);

  useEffect(() => {
    window.addEventListener(FIND_SONG, openSearch);
    return () => window.removeEventListener(FIND_SONG, openSearch);
  }, [openSearch]);

  const available = availableSongViews(chart);
  const canSwitch = available.chart && available.lyrics;
  const effectiveMode = !showBoth && mode === 'view' ? 'idle' : mode;
  const viewOptions = [
    { value: 'chart' as const, label: 'Chart', disabled: !available.chart },
    { value: 'lyrics' as const, label: 'Lyrics', disabled: !available.lyrics },
    ...(showBoth ? [{ value: 'both' as const, label: 'Both' }] : []),
  ];

  function chooseView(next: ReaderView) {
    if (timer.current) clearTimeout(timer.current);
    onView(next);
    if (!focused) {
      if (prefersReducedMotion()) onMode('idle');
      else timer.current = setTimeout(() => onMode('idle'), next === view ? 70 : 150);
    }
  }

  const singleView: 'chart' | 'lyrics' = view === 'lyrics' ? 'lyrics' : 'chart';
  const nextSingleView: 'chart' | 'lyrics' = singleView === 'chart' ? 'lyrics' : 'chart';
  const viewLabel = view === 'chart' ? 'Chart' : view === 'lyrics' ? 'Lyrics' : 'Both';
  const tempoSpinner = timing.loadingTempo ? <TempoLoading /> : null;
  const showPageDots =
    !editingCues && !scalingBar && view !== 'both' && canSwitch && effectiveMode === 'idle';

  const modeBar = scalingBar ? (
    scalingBar
  ) : focused ? (
    <>
      {showBoth ? (
        <div className="pill-focus-choices">
          <PillChoiceStrip
            ariaLabel="Song view"
            value={view}
            options={viewOptions}
            showCheck={false}
            onSelect={chooseView}
          />
        </div>
      ) : (
        <PillViewToggle
          view={singleView}
          compact
          flex
          divided
          disabled={!available[nextSingleView]}
          onToggle={() => onView(nextSingleView)}
        />
      )}
      {sizeControl && <div className="pill-focus-size pill-vdiv">{sizeControl}</div>}
      <PillIconCell
        label="Exit focus view"
        data-focus-toggle
        divided={false}
        aria-pressed={true}
        onClick={() => {
          onMode('idle');
          onFocus();
        }}
      >
        <Minimize2 size={17} aria-hidden="true" />
      </PillIconCell>
    </>
  ) : editingCues ? (
    <>
      <PillIconCell label="Undo" divided={false} tight disabled={!canUndo} onClick={onUndo}>
        <Undo2 size={17} aria-hidden="true" />
      </PillIconCell>
      <PillIconCell label="Redo" tight disabled={!canRedo} onClick={onRedo}>
        <Redo2 size={17} aria-hidden="true" />
      </PillIconCell>
      <PillCell
        kicker="Lyrics"
        value="Edit text"
        flex
        divided={false}
        srHint="— Edit song lyrics text"
        onClick={onEditLyrics}
      />
      <PillHeroButton onClick={onDoneEditingCues}>Done</PillHeroButton>
    </>
  ) : undefined;

  const focusedWidth = (showBoth ? 214 : 104) + (sizeControl ? 42 : 0) + 42;

  return (
    <>
      <PillDock
        className="pill-chart-dock"
        style={{ '--pill-focused-width': `${focusedWidth}px` } as CSSProperties}
        compact={focused}
        focused={focused}
        above={search.results}
        shelf={shelf}
        shelfHidden={shelfHidden}
        indicator={
          showPageDots ? (
            <div className="sheet-page-dots" data-view={singleView} aria-hidden="true">
              <span className="sheet-page-dot" data-active={singleView === 'chart' || undefined} />
              <span className="sheet-page-dot" data-active={singleView === 'lyrics' || undefined} />
            </div>
          ) : undefined
        }
        anchor={<PillMenuButton />}
        activePanel={effectiveMode}
        onClosePanel={() => (effectiveMode === 'search' ? closeSearch() : onMode('idle'))}
        backLabel={
          effectiveMode === 'search'
            ? 'Close search'
            : effectiveMode === 'audio'
              ? 'Close preview and tap tempo'
              : 'Close view switcher'
        }
        modeBar={modeBar}
        idle={
          <>
            <PillIconCell label="Search songs" divided tight onClick={openSearch}>
              <Search size={17} aria-hidden="true" />
            </PillIconCell>
            <PillCell
              kicker="Audio"
              kickerBadge={chart.content.bpm ? tempoSpinner : null}
              value={chart.content.bpm || tempoSpinner || '—'}
              divided
              className={audio.hasReview ? 'pill-audio-cell timing-ready' : 'pill-audio-cell'}
              srHint={`— Show preview and tap tempo${timing.loadingTempo ? ', estimating tempo' : ''}${chart.content.bpm ? `, ${chart.content.bpm} BPM` : ''}${audio.hasReview ? ', timing changes available' : ''}`}
              aria-expanded={effectiveMode === 'audio'}
              onClick={() => onMode('audio')}
            />
            {showBoth ? (
              <PillCell
                kicker="View"
                value={viewLabel}
                icon={<ArrowLeftRight size={13} aria-hidden="true" />}
                flex
                divided
                srHint="— Change view"
                aria-expanded={effectiveMode === 'view'}
                onClick={() => onMode('view')}
              />
            ) : (
              <PillViewToggle
                view={singleView}
                flex
                divided
                disabled={!available[nextSingleView]}
                onToggle={() => onView(nextSingleView)}
              />
            )}
            <PillIconCell
              label="Focus view"
              data-focus-toggle
              divided
              tight
              aria-pressed={false}
              onClick={() => {
                onMode('idle');
                onFocus();
              }}
            >
              <Maximize2 size={16} aria-hidden="true" />
            </PillIconCell>
            <PillIconCell
              label="Cut sections"
              divided
              tight
              data-prominent={cutProminent ? 'true' : undefined}
              onPointerEnter={() => preloadRoute(`/charts/${chart.id}/cut`)}
              onFocus={() => preloadRoute(`/charts/${chart.id}/cut`)}
              onTouchStart={() => preloadRoute(`/charts/${chart.id}/cut`)}
              onClick={onOpenCut}
            >
              <Pencil size={16} aria-hidden="true" />
            </PillIconCell>
            <PillIconCell
              label="More chart actions"
              divided={false}
              tight
              aria-haspopup="dialog"
              onPointerEnter={preloadMoreSheets}
              onFocus={preloadMoreSheets}
              onTouchStart={preloadMoreSheets}
              onClick={onOpenMore}
            >
              <MoreHorizontal size={17} aria-hidden="true" />
            </PillIconCell>
          </>
        }
        panels={[
          {
            id: 'search',
            content: (
              <PillSearchBar search={search} inputRef={searchInputRef} onEscape={closeSearch} />
            ),
          },
          {
            id: 'audio',
            content: audio.ribbon,
          },
          ...(showBoth
            ? [
                {
                  id: 'view',
                  content: (
                    <PillChoiceStrip
                      ariaLabel="Song view"
                      value={view}
                      options={viewOptions}
                      onSelect={chooseView}
                    />
                  ),
                },
              ]
            : []),
        ]}
      />
      {audio.detailsSheet}
    </>
  );
}

function LyricsSheet({
  saved,
  lines,
  lyricCues,
  attribution,
  canEdit = false,
  onDetect,
  editing = false,
  onToggleEdit,
  onEditCue,
  onAdd,
  onFind,
}: {
  saved: string;
  lines: Chart['source']['lines'];
  lyricCues?: readonly LyricCue[];
  attribution: string;
  canEdit?: boolean;
  /** Offers Auto-detect from these lyrics (Find sections: Ask). */
  onDetect?: () => void;
  editing?: boolean;
  onToggleEdit?: () => void;
  onEditCue?: (line: number, placement: LyricCue['placement']) => void;
  onAdd?: () => void;
  onFind?: () => void;
}) {
  const stanzas: {
    stanza: number;
    items: { line: Chart['source']['lines'][number]; index: number }[];
  }[] = [];
  lines.forEach((line, index) => {
    const last = stanzas.at(-1);
    if (!last || last.stanza !== line.stanza)
      stanzas.push({ stanza: line.stanza, items: [{ line, index }] });
    else last.items.push({ line, index });
  });

  const cueBySlot = new Map<string, LyricCue>();
  if (lyricCues?.length) {
    for (const cue of lyricCues) {
      const slot = canonicalCueSlot(cue.line, cue.placement);
      cueBySlot.set(`${slot.line}:${slot.placement}`, { ...cue, ...slot });
    }
  }

  const beforeFirstCue = cueBySlot.get('0:before');
  // Only the line being worked on shows its + Cue buttons. The first shows where they appear.
  const [activeLine, setActiveLine] = useState(0);
  const hasText = stanzas.length > 0 || Boolean(saved.trim());

  return (
    <div className="lyric-sheet" data-editing-cues={editing ? 'true' : undefined}>
      {stanzas.length > 0 ? (
        <>
          {(canEdit || editing || onDetect) && (
            <div className="lyric-sheet-actions">
              {editing ? (
                <p className="lyric-sheet-edit-hint">
                  Tap a line, then + Cue beside it for a note at its end, or above or below it for a
                  cue between lines.
                </p>
              ) : (
                <>
                  {onDetect && (
                    <button type="button" className="detect-chip" onClick={onDetect}>
                      <ScanText size={14} aria-hidden="true" />
                      <span>Auto-detect sections</span>
                    </button>
                  )}
                  {canEdit && (
                    <button type="button" className="detect-chip" onClick={onToggleEdit}>
                      <Pencil size={14} aria-hidden="true" />
                      <span>Edit cues</span>
                    </button>
                  )}
                </>
              )}
            </div>
          )}
          {beforeFirstCue ? (
            <LyricCueBetweenRule
              text={beforeFirstCue.text}
              editable={editing}
              ariaLabel={`Edit cue before line 1: ${beforeFirstCue.text}`}
              onClick={onEditCue ? () => onEditCue(0, 'before') : undefined}
            />
          ) : (
            editing &&
            onEditCue && (
              <LyricCueGapButton
                label="Add cue before line 1"
                edge
                shown={activeLine === 0}
                onClick={() => onEditCue(0, 'before')}
              />
            )
          )}
          <CueMusic cue={beforeFirstCue} />
          {stanzas.map((stanza) => (
            <div key={stanza.stanza} className="lyric-stanza">
              {stanza.items.map(({ line, index }) => {
                const endCue = cueBySlot.get(`${index}:end`);
                const afterCue = cueBySlot.get(`${index}:after`);
                const isLast = index === lines.length - 1;
                const nextStanzaBreak = !isLast && lines[index + 1]?.stanza !== line.stanza;
                return (
                  <Fragment key={line.id}>
                    <div className="lyric-line-block" data-line-index={index}>
                      <div
                        className="lyric-line-row"
                        data-active={editing && activeLine === index ? 'true' : undefined}
                        onClick={editing ? () => setActiveLine(index) : undefined}
                      >
                        <span className="lyric-line-text">{line.text}</span>
                        {editing && !endCue && onEditCue && (
                          <button
                            type="button"
                            className="lyric-cue-add-end"
                            aria-label={`Add cue to line ${index + 1}: ${line.text}`}
                            onClick={() => onEditCue(index, 'end')}
                          >
                            <Plus size={11} aria-hidden="true" />
                            Cue
                          </button>
                        )}
                      </div>
                      {endCue && (
                        <LyricCueEndNote
                          text={endCue.text}
                          editable={editing}
                          ariaLabel={`Edit cue for line ${index + 1}: ${endCue.text}`}
                          onClick={onEditCue ? () => onEditCue(index, 'end') : undefined}
                        />
                      )}
                      <CueMusic cue={endCue} />
                    </div>
                    {afterCue ? (
                      <LyricCueBetweenRule
                        text={afterCue.text}
                        editable={editing}
                        ariaLabel={`Edit cue after line ${index + 1}: ${afterCue.text}`}
                        onClick={onEditCue ? () => onEditCue(index, 'after') : undefined}
                      />
                    ) : (
                      editing &&
                      onEditCue && (
                        <LyricCueGapButton
                          label={
                            isLast ? 'Add cue after last line' : `Add cue after line ${index + 1}`
                          }
                          stanzaBreak={nextStanzaBreak}
                          edge={isLast}
                          shown={activeLine === index || activeLine === index + 1}
                          onClick={() => onEditCue(index, 'after')}
                        />
                      )
                    )}
                    <CueMusic cue={afterCue} />
                  </Fragment>
                );
              })}
            </div>
          ))}
        </>
      ) : saved.trim() ? (
        <p className="lyric-raw">{saved}</p>
      ) : (
        <div className="sheet-empty">
          <p className="sheet-placeholder">No lyrics yet.</p>
          {(onAdd || onFind) && (
            <div className="button-row">
              {onAdd && (
                <Button kind="primary" onClick={onAdd}>
                  Add lyrics
                </Button>
              )}
              {onFind && <Button onClick={onFind}>Find lyrics</Button>}
            </div>
          )}
        </div>
      )}
      {attribution && hasText && <p className="lyric-attribution">{attribution}</p>}
    </div>
  );
}

function LyricCueGapButton({
  label,
  stanzaBreak = false,
  edge = false,
  shown = false,
  onClick,
}: {
  label: string;
  stanzaBreak?: boolean;
  edge?: boolean;
  /** Beside the line being worked on. The others answer a tap without showing a button. */
  shown?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="lyric-cue-gap"
      data-stanza-break={stanzaBreak ? 'true' : undefined}
      data-edge={edge ? 'true' : undefined}
      data-shown={shown ? 'true' : undefined}
      aria-label={label}
      onClick={onClick}
    >
      <span className="lyric-cue-gap-chip" aria-hidden="true">
        <Plus size={10} />
        Cue
      </span>
      <span className="lyric-cue-gap-line" aria-hidden="true" />
    </button>
  );
}

const SHELF_FIT_LEVELS = ['full', 'short', 'tight', 'icon'] as const;

/**
 * Inset shelf content: one centred line of secondary controls followed by quieter
 * status items, separated by hairlines. The shelf never wraps: when the line does
 * not fit it steps down through `data-fit` levels (shorter status labels, then no
 * next tempo, then the awake icon alone); see `.sheet-reading-tools[data-fit]`.
 */
function ReadingShelf({
  toolsRef,
  controls,
  statuses,
}: {
  toolsRef: RefObject<HTMLDivElement | null>;
  controls: ReactNode[];
  statuses: ReactNode[];
}) {
  const items = [...controls, ...statuses].filter(Boolean);

  // Re-fit only when the shelf's width or rendered content changes (not on every
  // EditorView render: the count-in re-renders it on each beat).
  useLayoutEffect(() => {
    const el = toolsRef.current;
    if (!el) return;
    const fit = () => {
      for (const level of SHELF_FIT_LEVELS) {
        el.dataset.fit = level;
        if (el.scrollWidth <= el.clientWidth + 0.5) break;
      }
    };
    fit();
    let width = el.clientWidth;
    const resize =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (el.clientWidth === width) return;
            width = el.clientWidth;
            fit();
          });
    resize?.observe(el);
    // Mutation callbacks run as microtasks before paint, so a refit never flashes.
    const content = new MutationObserver(fit);
    content.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      resize?.disconnect();
      content.disconnect();
    };
  }, [toolsRef]);

  return (
    <div ref={toolsRef} className="sheet-reading-tools sheet-reading-tools-inner">
      {items.map((item, index) => (
        <Fragment key={isValidElement(item) && item.key !== null ? item.key : index}>
          {index > 0 && <span className="shelf-sep" aria-hidden="true" />}
          {item}
        </Fragment>
      ))}
    </div>
  );
}

/** Finished wake-lock status for the inset shelf: icon plus a plain label. */
function ScreenAwakeStatus() {
  return (
    <span className="shelf-status wake-lock-pill" title="The screen will stay on while you read">
      <Sun size={12} aria-hidden="true" />
      <span className="shelf-label-long">Screen awake</span>
      <span className="shelf-label-short" aria-hidden="true">
        Awake
      </span>
    </span>
  );
}
