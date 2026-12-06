'use client';

import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  useEffect,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type RefObject,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import {
  ArrowLeftRight,
  AudioLines,
  Check,
  ChevronLeft,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Redo2,
  Scissors,
  Search,
  Type,
  Undo2,
  X,
  Zap,
} from 'lucide-react';
import { replaceSongLyrics, toggleLyricCue } from '@/lib/lyric-links';
import { SectionLyricsReader } from './section-lyrics';
import { SectionLyricEditor } from './section-lyric-editor';
import { analyzeInWorker } from '@/lib/analyze-client';
import {
  contentHash,
  duplicateChart,
  newSection,
  now,
  sourceAnalysisKey,
  type Section,
  type Chart,
  type LyricSource,
  type Song,
} from '@/lib/model';
import { plainLyrics } from '@/lib/lyrics';
import { attachLyricTiming, parseLyrics, recalculateSectionRoles } from '@/lib/sectioning';
import { captureAnalysis, hasAnalysisBaseline, isUntouchedLyricStart } from '@/lib/slicing-state';
import { downloadProjectBackup } from '@/lib/backup';
import { artistLabel, bpmLabel, pluralize } from '@/lib/format';
import { DUR_MED, MOTION_EASE, prefersReducedMotion } from '@/lib/motion';
import {
  applySheetRole,
  confirmAllUncertainBars,
  isUncertainBars,
  preferredView,
  resolvedSheetLines,
  sheetLabel,
  showAutoDetect,
} from '@/lib/sheet';
import { startCountInLoop, type CountInOptions } from '@/lib/count-in';
import { readLastChartView, writeLastChartView } from '@/lib/preferences';
import { useWakeLock } from '@/lib/wake-lock';
import { useWorkspace } from './workspace';
import { usePreferences } from './preferences';
import { useToast } from './toast';
import { chartDisplayNames, chartsForSong, songHubHref } from '@/lib/chart-names';
import { ChartActionsSheet } from './chart-actions';
import { ChoiceDrawer } from './choice-drawer';
import { useSheetAudio } from './sheet-audio';
import { useAudioActions, useAutoBpm } from './audio';
import { analyzeChartTempoSuggestion, applyAutoTimingToChart } from '@/lib/bar-detection';
import { LyricSizeControl, LyricSizeSlider } from './lyric-size';
import { PillMenuButton } from './shell';
import { ChartNotFound } from './not-found';
import { DeleteItemDialog } from './delete-item';
import { SongArt } from './song-art';
import { FIND_SONG } from './new-chart';
import { PillSearchBar, usePillSearch } from './song-search';
import { SourceImport } from './source-import';
import { ErrorMessage, IconButton } from './ui';
import { PillCell, PillChoiceStrip, PillDock, PillHeroButton, PillIconCell } from './pill-dock';
import {
  availableSongViews,
  gigHref,
  gigSongView,
  resolveSetlistEntry,
  swipeDirection,
} from '@/lib/setlists';
import type { GigContext } from './gig';
import { GigDock } from './gig-dock';
import { QuickInput } from './quick-input';
import { CutPage } from './cut-page';
import { ChartTimeline } from './chart-timeline';
import { extractCueLines, shouldOfferCutPrompt } from '@/lib/cut';

const WIDE_READER = '(min-width: 1100px)';
function subscribeWidth(notify: () => void) {
  const media = window.matchMedia(WIDE_READER);
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
}
const wideReader = () => window.matchMedia(WIDE_READER).matches;
const narrowReader = () => false;
type ReaderView = 'chart' | 'lyrics' | 'both';

export function EditorView({
  id,
  gig,
  snapshot,
  quick = false,
  cut = false,
}: {
  id: string;
  gig?: GigContext;
  quick?: boolean;
  cut?: boolean;
  snapshot?: { chart: Chart; song: Song };
}) {
  const { library, mutate, editChart } = useWorkspace();
  const { prefs } = usePreferences();
  const { showToast, dismissToast } = useToast();
  const recalcToastIdRef = useRef<number | null>(null);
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
  const chart = snapshot?.chart ?? library.charts.find((item) => item.id === id);
  const song = snapshot?.song ?? library.songs.find((item) => item.id === chart?.songId);
  const [gigLocalView, setGigLocalView] = useState<'chart' | 'lyrics' | undefined>(
    gig?.requestedView,
  );
  const view = chart
    ? gig
      ? gigSongView(chart, gigLocalView ?? gig.requestedView)
      : preferredView(chart, {
          defaultView: prefs.defaultView,
          lastView: readLastChartView(chart.id),
        })
    : 'chart';
  const scrollRef = useRef<HTMLDivElement>(null);
  const previousView = useRef<ReaderView>(view);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const [editChoiceOpen, setEditChoiceOpen] = useState(false);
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
  const [past, setPast] = useState<Chart[]>([]);
  const [future, setFuture] = useState<Chart[]>([]);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [lyricEditingId, setLyricEditingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [cutPromptDismissed, setCutPromptDismissed] = useState(false);
  const [error, setError] = useState('');
  const [field, setField] = useState<null | 'title' | 'artist'>(null);
  const [fieldDraft, setFieldDraft] = useState('');
  const [playing, setPlaying] = useState(false);
  const [beatPulse, setBeatPulse] = useState<null | 'downbeat' | 'beat'>(null);
  const beatPulseTimerRef = useRef<number | null>(null);
  const [snapshotLyricSize, setSnapshotLyricSize] = useState<number | null>(null);
  const [snapshotChartSize, setSnapshotChartSize] = useState<number | null>(null);
  const sourceRaw = plainLyrics(chart?.source.raw ?? '');
  const [lyricDraft, setLyricDraft] = useState(sourceRaw);
  const [seenRaw, setSeenRaw] = useState(sourceRaw);
  if (seenRaw !== sourceRaw) {
    setSeenRaw(sourceRaw);
    setLyricDraft(sourceRaw);
  }
  const audioRef = useRef<AudioContext | null>(null);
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
  const stopCountIn = useCallback(() => {
    setPlaying(false);
    clearBeatPulse();
  }, [clearBeatPulse]);
  useEffect(() => clearBeatPulse, [clearBeatPulse]);

  const wakeLockActive =
    Boolean(chart) &&
    ((Boolean(gig) && prefs.keepAwake !== 'off') || (!gig && prefs.keepAwake === 'sheets'));
  const wakeLocked = useWakeLock(wakeLockActive);

  useAutoBpm(song, chart, !gig && !snapshot && !cut);

  const sourceKey = chart ? sourceAnalysisKey(chart.source) : '';
  const canDetect = Boolean(
    prefs.autoDetectLyrics !== 'manual' &&
    !gig &&
    !quick &&
    !cut &&
    chart &&
    chart.view !== 'lyrics' &&
    !hasAnalysisBaseline(chart) &&
    chart.source.lines.length > 0 &&
    (chart.content.sections.length === 0 || isUntouchedLyricStart(chart)) &&
    (prefs.autoDetectLyrics === 'auto' ? !chart.workspace : !chart.reviewed && !chart.workspace),
  );

  useEffect(() => {
    if (!canDetect || !chart) return;
    const key = sourceKey;
    if (prefs.autoDetectLyrics === 'auto' && autoDetectedKeyRef.current === key) return;
    const abort = new AbortController();
    const autoMode = prefs.autoDetectLyrics === 'auto';
    analyzeInWorker(chart.source, abort.signal)
      .then((detected) => {
        if (abort.signal.aborted) return;
        if (autoMode) autoDetectedKeyRef.current = key;
        const sections = detected.filter((section) => !section.candidate);
        editChart(chart.id, (current) => {
          if (current.view === 'lyrics' || sourceAnalysisKey(current.source) !== key) return;
          if (current.workspace || hasAnalysisBaseline(current)) return;
          if (!current.reviewed) {
            if (current.content.sections.length === 0)
              current.content.sections = [
                newSection('Section A', 'unknown', structuredClone(current.source.lines)),
              ];
            if (!isUntouchedLyricStart(current)) return;
            captureAnalysis(current, sections, key, contentHash(current.content.sections));
            if (current.content.bpm != null) {
              applyAutoTimingToChart(current, {
                duration: song?.duration ?? null,
                allowTempoAdjustment: current.content.bpmAuto === true,
              });
            }
            current.view = 'chart';
            return;
          }
          if (autoMode && showAutoDetect(current)) {
            current.analysisBaseline = { sourceKey: key, sections: structuredClone(sections) };
            current.content.sections = structuredClone(sections);
            if (current.content.bpm != null) {
              applyAutoTimingToChart(current, {
                duration: song?.duration ?? null,
                allowTempoAdjustment: current.content.bpmAuto === true,
              });
            }
            current.reviewed = true;
            current.view = 'chart';
          }
        });
      })
      .catch((reason) => {
        if (!abort.signal.aborted)
          setError(reason instanceof Error ? reason.message : 'Analysis failed.');
      });
    return () => abort.abort();
  }, [canDetect, chart, editChart, prefs.autoDetectLyrics, song?.duration, sourceKey]);

  const pending = chart ? isUntouchedLyricStart(chart) : false;
  const lines = chart && !pending ? resolvedSheetLines(chart.content.sections) : [];
  const lyricSections = lines.filter((section) => !section.cue);
  const hasLinkedLyrics = lyricSections.some((section) => section.lines.length > 0);
  const paired = !gig && !editing && wide && combined && hasLinkedLyrics && view === 'chart';
  const readerView: ReaderView = paired ? 'both' : view;
  const activeBeatPulse = playing ? beatPulse : null;

  useCountIn({
    bpm: playing ? (chart?.content.bpm ?? null) : null,
    audioRef,
    sound: prefs.clickSound,
    accentBeatOne: prefs.accentBeatOne,
    length: prefs.countInLength,
    volume: prefs.clickVolume,
    meter: chart?.content.meter,
    onBeat: triggerBeatPulse,
    onComplete: stopCountIn,
  });

  // Entrance directional slide when stepping between songs in Gig View.
  const gigDirection = gig?.transitionDirection ?? 0;
  const gigEntryId = gig?.entry.id;
  useLayoutEffect(() => {
    const sheet = scrollRef.current;
    if (gigEntryId) window.scrollTo({ top: 0, behavior: 'instant' });
    if (!gigDirection || !sheet || prefersReducedMotion()) return;
    const animation = sheet.animate(
      [
        { opacity: 0, transform: `translateX(${gigDirection * 16}px)` },
        { opacity: 1, transform: 'translateX(0)' },
      ],
      { duration: DUR_MED, easing: MOTION_EASE },
    );
    return () => animation.cancel();
  }, [gigDirection, gigEntryId]);

  // Directional view slide between Chart, Lyrics, and Both.
  useLayoutEffect(() => {
    const prev = previousView.current;
    previousView.current = readerView;
    const sheet = scrollRef.current;
    if (prev === readerView || !sheet) return;
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (prefersReducedMotion()) return;
    const keyframes =
      prev === 'both' || readerView === 'both'
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
            { opacity: 0, transform: `translateX(${readerView === 'lyrics' ? 12 : -12}px)` },
            { opacity: 1, transform: 'translateX(0)' },
          ];
    const animation = sheet.animate(keyframes, { duration: DUR_MED, easing: MOTION_EASE });
    return () => animation.cancel();
  }, [readerView]);

  useEffect(
    () => () => {
      void audioRef.current?.close();
    },
    [],
  );

  // Escape in Focus mode closes open popovers/menus/dialogs and the inline size slider first.
  useEffect(() => {
    if (!focused) return;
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
  }, [focused, focusSizeOpen, setFocused]);

  useEffect(() => {
    if (!focused || !focusSizeOpen) return;
    readingToolsRef.current
      ?.querySelector<HTMLInputElement>('input[type="range"]')
      ?.focus({ preventScroll: true });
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
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [focused, focusSizeOpen]);

  const undoRef = useRef<(redo?: boolean) => void>(() => {});
  const navigateGigRef = useRef<(direction: -1 | 1) => void>(() => {});
  const toggleCountRef = useRef<() => void>(() => {});
  const toggleGigViewRef = useRef<() => void>(() => {});
  const hasBpmRef = useRef(false);

  // Session undo/redo (Cmd/Ctrl+Z), Bluetooth foot-pedal bindings, and Gig arrow-key navigation.
  useEffect(() => {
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
      const onInteractive = Boolean(
        target?.closest('button, a, [role="tab"], [role="slider"], [role="menuitem"]'),
      );
      const isActivationKey = event.code === 'Space' || event.code === 'Enter';
      const isArrowKey =
        event.code === 'ArrowLeft' ||
        event.code === 'ArrowRight' ||
        event.code === 'ArrowUp' ||
        event.code === 'ArrowDown';
      const allowKey = (!isActivationKey && !isArrowKey) || !onInteractive;

      if (gig && allowKey) {
        if (prefs.pedalNext && event.code === prefs.pedalNext) {
          event.preventDefault();
          navigateGigRef.current(1);
          return;
        }
        if (prefs.pedalPrev && event.code === prefs.pedalPrev) {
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
      if (!editing && allowKey && prefs.pedalCountIn && event.code === prefs.pedalCountIn) {
        if (hasBpmRef.current) {
          event.preventDefault();
          toggleCountRef.current();
          return;
        }
      }
      if (gig && !event.shiftKey && !onInteractive) {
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
    editing,
    gig,
    prefs.pedalCountIn,
    prefs.pedalNext,
    prefs.pedalPrev,
    prefs.pedalToggleView,
    snapshot,
  ]);

  if (!chart || !song) return <ChartNotFound />;
  const nextEntry = gig?.setlist.entries[gig.index + 1];
  const nextResolved = nextEntry ? resolveSetlistEntry(library, nextEntry) : undefined;
  const nextSong = nextResolved?.song;
  const nextBpm = nextResolved?.chart.content.bpm ?? null;
  function navigateGig(direction: -1 | 1) {
    if (!gig) return;
    const target = gig.setlist.entries[gig.index + direction];
    if (target)
      router.replace(
        gigHref(gig.setlist.id, target.id, view, focused, gig.lyricSize, gig.chartSize),
        {
          scroll: false,
        },
      );
  }
  function jumpToGigEntry(entryId: string) {
    if (!gig) return;
    router.replace(gigHref(gig.setlist.id, entryId, view, focused, gig.lyricSize, gig.chartSize), {
      scroll: false,
    });
  }
  navigateGigRef.current = navigateGig;
  const detectChip = prefs.autoDetectLyrics !== 'manual' && showAutoDetect(chart);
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
  const pairedSizeControl = (
    <div className="reader-size-tools" data-visible={paired} inert={!paired} aria-hidden={!paired}>
      <div>
        <LyricSizeControl value={lyricSize} onChange={changeLyricSize} />
      </div>
    </div>
  );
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
      setPlaying(false);
      audioActions.stop(song!.id);
      setDockMode('idle');
    }
    setFocused(!focused);
  }
  const lyricEditingSection = chart.content.sections.find(
    (section) => section.id === lyricEditingId,
  );
  const readingSection =
    view === 'lyrics' && !paired && !editing ? selectedLyricSection : undefined;
  const showDockSize = view !== 'chart' || Boolean(readingSection) || lines.length > 0;
  const dockSizeIsChart = view === 'chart' && !readingSection;
  const focusSizeVisible = focused && showDockSize && focusSizeOpen;
  const readingToolsVisible = (!focused && (Boolean(gig) || showDockSize)) || focusSizeVisible;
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
    change((current) => {
      const section = current.content.sections.find((item) => item.id === lyricEditingId);
      if (!section) throw new Error('This section is no longer available.');
      section.lines = structuredClone(copy.lines);
      section.cueIds = [...copy.cueIds];
      section.boundaryLocked = true;
    });
  }
  function pinCue(sectionId: string, lineId: string) {
    if (gig || snapshot) return;
    change((current) => {
      const section = current.content.sections.find((item) => item.id === sectionId);
      if (!section) return;
      toggleLyricCue(section, lineId);
      if (current.content.cueLines !== undefined) {
        const lineIndex = current.source.lines.findIndex((line) => line.id === lineId);
        if (lineIndex >= 0) {
          const pinned = section.cueIds.includes(lineId);
          const next = new Set(extractCueLines(current));
          if (pinned) next.add(lineIndex);
          else next.delete(lineIndex);
          current.content.cueLines = [...next].sort((a, b) => a - b);
        }
      }
    });
  }
  function openSectionLyrics(sectionId: string) {
    chooseView('lyrics', sectionId);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function change(fn: (chart: Chart) => void, remember = true) {
    clearRecalcToast();
    editChart(id, (current) => {
      const previous = remember ? structuredClone(current) : null;
      if (previous) setPast((history) => [...history.slice(-29), previous]);
      setFuture([]);
      const before = contentHash(current.content.sections);
      fn(current);
      if (before !== contentHash(current.content.sections)) current.reviewed = true;
    });
  }

  function relabelSection(sectionId: string, role: Section['role']): number {
    let updatedCount = 0;
    clearRecalcToast();
    editChart(id, (current) => {
      const target = current.content.sections.find((section) => section.id === sectionId);
      if (!target) return;
      const beforeUserEdit = structuredClone(current);
      const beforeHash = contentHash(current.content.sections);
      applySheetRole(target, role);
      if (beforeHash !== contentHash(current.content.sections)) current.reviewed = true;
      const afterUserEdit = structuredClone(current);
      const result = recalculateSectionRoles(current.content.sections, target.id);
      updatedCount = result.updatedIds.length;
      if (updatedCount > 0) current.reviewed = true;
      const snapshots = updatedCount > 0 ? [beforeUserEdit, afterUserEdit] : [beforeUserEdit];
      setPast((history) => [...history, ...snapshots].slice(-30));
      setFuture([]);
    });
    if (updatedCount > 0) {
      recalcToastIdRef.current = showToast(`Updated ${pluralize(updatedCount, 'other section')}`, {
        action: {
          label: 'Undo',
          onClick: () => undoRef.current(false),
        },
      });
    }
    return updatedCount;
  }

  function undo(redo = false) {
    const source = redo ? future : past;
    const previous = source.at(-1);
    if (!previous) return;
    clearRecalcToast();
    if (redo) {
      setFuture((history) => history.slice(0, -1));
      setPast((history) => [...history, structuredClone(chart!)]);
    } else {
      setPast((history) => history.slice(0, -1));
      setFuture((history) => [...history, structuredClone(chart!)]);
    }
    mutate((lib) => {
      lib.charts = lib.charts.map((item) =>
        item.id === id ? { ...previous, updatedAt: now() } : item,
      );
    });
  }
  undoRef.current = undo;

  function saveLyrics(raw: string) {
    if (raw === plainLyrics(chart!.source.raw)) return;
    try {
      const plain = parseLyrics(raw, chart!.source.provider);
      plain.raw = plainLyrics(raw);
      const parsed =
        !plain.timing && chart!.source.timing
          ? attachLyricTiming(plain, chart!.source.timing.raw, chart!.source.timing.duration)
          : plain;
      parsed.timing ??= chart!.source.timing ? structuredClone(chart!.source.timing) : undefined;
      change((current) => replaceSongLyrics(current, parsed));
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Those lyrics could not be saved.');
    }
  }

  function chooseView(next: 'chart' | 'lyrics', sectionId = 'song') {
    if (editing && view === 'lyrics') saveLyrics(lyricDraft);
    setFocusSizeOpen(false);
    setActiveSection(sectionId);
    setManualCombined(false);
    // In Gig View, keep view switching purely local/URL reading state without mutating chart data.
    if (gig) {
      setGigLocalView(next);
      window.history.replaceState(
        null,
        '',
        gigHref(gig.setlist.id, gig.entry.id, next, focused, gig.lyricSize, gig.chartSize),
      );
      return;
    }
    if (snapshot) return;
    writeLastChartView(id, next);
    editChart(id, (current) => {
      current.view = next;
    });
  }

  async function imported(
    source: LyricSource,
    asCopy: boolean,
    instrumental: boolean,
    signal?: AbortSignal,
  ) {
    const sections =
      chart!.content.sections.length || chart!.view !== 'lyrics'
        ? (await analyzeInWorker(source, signal)).filter((section) => !section.candidate)
        : null;
    if (signal?.aborted) return;
    setSourceOpen(false);
    if (asCopy) {
      const copy = duplicateChart(chart!, `${chart!.content.name} · lyrics`);
      copy.source = source;
      copy.originalSource = structuredClone(source);
      if (sections) copy.content.sections = sections;
      copy.view = 'lyrics';
      mutate((lib) => {
        lib.charts.unshift(copy);
        if (instrumental) {
          const stored = lib.songs.find((item) => item.id === song!.id);
          if (stored) stored.instrumental = true;
        }
      });
      router.push(`/charts/${copy.id}/edit`);
      return;
    }
    change((current) => {
      current.source = source;
      current.originalSource ??= structuredClone(source);
      if (sections) {
        current.content.sections = sections;
        current.content.dismissedSpots = undefined;
        current.analysisBaseline = {
          sourceKey: sourceAnalysisKey(source),
          sections: structuredClone(sections),
        };
        current.workspace = null;
        if (current.content.bpm != null) {
          applyAutoTimingToChart(current, {
            duration: song!.duration,
            allowTempoAdjustment: current.content.bpmAuto === true,
          });
        }
      }
      if (current.view !== 'lyrics') current.view = 'chart';
    });
    if (instrumental)
      mutate((lib) => {
        const stored = lib.songs.find((item) => item.id === song!.id);
        if (stored) stored.instrumental = true;
      });
  }

  async function redetect() {
    if (!chart!.source.lines.length) {
      setSourceOpen(true);
      return;
    }
    const key = sourceAnalysisKey(chart!.source);
    try {
      const sections = (await analyzeInWorker(chart!.source)).filter(
        (section) => !section.candidate,
      );
      change((current) => {
        if (sourceAnalysisKey(current.source) !== key) return;
        current.analysisBaseline = { sourceKey: key, sections: structuredClone(sections) };
        current.content.sections = structuredClone(sections);
        if (current.content.bpm != null) {
          applyAutoTimingToChart(current, {
            duration: song!.duration,
            allowTempoAdjustment: current.content.bpmAuto === true,
          });
        }
        current.reviewed = true;
        current.view = 'chart';
      });
      setEditing(true);
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Analysis failed.');
    }
  }

  function commitField() {
    const value = fieldDraft.trim();
    mutate((lib) => {
      const stored = lib.songs.find((item) => item.id === song!.id);
      if (!stored || !field) return;
      stored[field] = field === 'title' ? value || 'Untitled song' : value;
    });
    setField(null);
  }

  function toggleCount() {
    if (!chart!.content.bpm) return;
    audioActions.stop(song!.id);
    setPlaying((on) => {
      const next = !on;
      if (next) {
        if (prefs.clickSound !== 'silent') {
          const Context =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (Context) {
            const audio = audioRef.current ?? new Context();
            audioRef.current = audio;
            void audio.resume();
          }
        }
      } else {
        clearBeatPulse();
      }
      return next;
    });
  }
  hasBpmRef.current = Boolean(chart.content.bpm);
  toggleCountRef.current = toggleCount;
  toggleGigViewRef.current = () => {
    if (!gig) return;
    const avail = availableSongViews(chart);
    if (!avail.chart || !avail.lyrics) return;
    const nextView: 'chart' | 'lyrics' = view === 'chart' ? 'lyrics' : 'chart';
    if (nextView === 'lyrics') {
      setActiveSection('song');
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
    chooseView(nextView);
  };

  if (cut) return <CutPage chart={chart} song={song} />;
  if (quick) return <QuickInput chart={chart} song={song} change={change} />;
  const quickHref = `/charts/${id}/quick`;
  const cutHref = `/charts/${id}/cut`;
  const offerCutPrompt =
    !gig && !snapshot && !editing && !focused && !cutPromptDismissed && shouldOfferCutPrompt(chart);
  const uncertainBarCount = lines.filter(isUncertainBars).length;
  const menuGroups = [
    {
      label: 'Chart',
      items: [
        ...(uncertainBarCount > 0
          ? [
              {
                label: 'Confirm estimated bars',
                icon: <Check size={16} aria-hidden="true" />,
                value: uncertainBarCount,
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
        {
          label: 'Cut sections',
          icon: <Scissors size={16} aria-hidden="true" />,
          onClick: () => router.push(cutHref),
        },
        {
          label: 'Quick input',
          icon: <Zap size={16} aria-hidden="true" />,
          onClick: () => router.push(quickHref),
        },
        ...(editing
          ? [
              {
                label: 'Focus view',
                icon: <Maximize2 size={16} aria-hidden="true" />,
                onClick: toggleFocus,
              },
            ]
          : []),
      ],
    },
    {
      label: 'History',
      items: [
        ...(past.length ? [{ label: 'Undo', onClick: () => undo() }] : []),
        ...(future.length ? [{ label: 'Redo', onClick: () => undo(true) }] : []),
      ],
    },
    {
      label: 'Lyrics',
      items: [
        ...(editing
          ? [{ label: 'Choose different lyrics', onClick: () => setSourceOpen(true) }]
          : []),
        ...(chart.source.lines.length
          ? [{ label: 'Re-detect from lyrics', onClick: () => void redetect() }]
          : []),
      ],
    },
  ];

  const songCharts = chartsForSong(library.charts, song.id);
  const arrangementName =
    songCharts.length > 1 ? chartDisplayNames(library.charts).get(chart.id) : null;

  return (
    <div
      className="sheet-page"
      data-editing={editing ? 'true' : 'false'}
      data-view={view}
      data-gig={Boolean(gig)}
      data-paired={paired}
      data-focused={focused}
      data-focus-size={focusSizeVisible}
      data-reading-roomy={chartSize > 24}
      style={
        { '--lyric-size': `${lyricSize}px`, '--reading-scale': chartSize / 18 } as CSSProperties
      }
    >
      {(prefs.visualBeatFlash || prefs.clickSound === 'silent') && (
        <div
          className="beat-flash-edge"
          data-beat={activeBeatPulse ?? undefined}
          aria-hidden="true"
        />
      )}
      <header className="sheet-head" inert={focused} aria-hidden={focused}>
        <div className="sheet-identity">
          <SongArt song={song} big />
          <div className="sheet-heading">
            {field === 'title' && editing ? (
              <input
                aria-label="Song title"
                className="sheet-title-input"
                value={fieldDraft}
                maxLength={300}
                autoFocus
                onChange={(event) => setFieldDraft(event.target.value)}
                onBlur={commitField}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                  if (event.key === 'Escape') setField(null);
                }}
              />
            ) : editing ? (
              <h1>
                <button
                  type="button"
                  className="sheet-title sheet-editable"
                  title={`Edit title: ${song.title}`}
                  onClick={() => {
                    setField('title');
                    setFieldDraft(song.title);
                  }}
                >
                  {song.title}
                </button>
              </h1>
            ) : !gig && !snapshot ? (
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
            {field === 'artist' && editing ? (
              <input
                aria-label="Artist"
                className="sheet-meta-input"
                value={fieldDraft}
                maxLength={300}
                autoFocus
                onChange={(event) => setFieldDraft(event.target.value)}
                onBlur={commitField}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                  if (event.key === 'Escape') setField(null);
                }}
              />
            ) : editing ? (
              <p className="sheet-meta">
                <button
                  type="button"
                  className="sheet-editable"
                  title={song.artist ? `Edit artist: ${song.artist}` : 'Add artist'}
                  onClick={() => {
                    setField('artist');
                    setFieldDraft(song.artist);
                  }}
                >
                  {song.artist || 'Add artist'}
                </button>
              </p>
            ) : (
              <p className="sheet-meta" title={song.artist}>
                <span>
                  {artistLabel(song.artist)}
                  {arrangementName ? ` · ${arrangementName}` : ''}
                </span>
              </p>
            )}
          </div>
        </div>
        {gig ? (
          <div className="gig-crumb">
            <Link href={`/setlists/${gig.setlist.id}`} title={gig.setlist.name}>
              <ChevronLeft size={15} aria-hidden="true" />
              <span>{gig.setlist.name}</span>
            </Link>
            <span>
              {gig.index + 1} / {gig.setlist.entries.length}
            </span>
          </div>
        ) : (
          (editing || chart.content.bpm || chart.content.meter) && (
            <span className="sheet-status-meta">
              {editing
                ? 'Editing'
                : [chart.content.bpm ? bpmLabel(chart.content.bpm) : '', chart.content.meter]
                    .filter(Boolean)
                    .join(' · ')}
            </span>
          )
        )}
      </header>
      {focused && <h1 className="sr-only">{song.title}</h1>}
      {gig?.archived && (
        <p className="gig-archive" role="status">
          Saved copy · original arrangement unavailable
        </p>
      )}
      {gig?.entry.note && <p className="gig-entry-note">{gig.entry.note}</p>}
      {error && (
        <div className="sheet-error-banner">
          <ErrorMessage>{error}</ErrorMessage>
          <IconButton label="Dismiss error" onClick={() => setError('')}>
            <X size={16} aria-hidden="true" />
          </IconButton>
        </div>
      )}
      <div
        ref={scrollRef}
        className="sheet-scroll"
        onPointerDown={(event) => {
          const control = (event.target as Element).closest(
            'button,a,input,textarea,select,[contenteditable]',
          );
          if (
            !gig ||
            !prefs.gigSwipeNav ||
            !event.isPrimary ||
            event.pointerType === 'mouse' ||
            control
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
          if (start && prefs.gigSwipeNav) {
            const direction = swipeDirection(event.clientX - start.x, event.clientY - start.y);
            if (direction) navigateGig(direction);
          }
        }}
      >
        {readingSection ? (
          <SectionLyricsReader
            section={readingSection}
            sections={lyricSections}
            onSection={(sectionId) => {
              setActiveSection(sectionId);
              window.scrollTo({ top: 0, behavior: 'instant' });
            }}
            onCue={gig || snapshot ? undefined : (lineId) => pinCue(readingSection.id, lineId)}
            onWholeSong={
              wholeSongSource.lines.length || wholeSongSource.raw.trim()
                ? () => setActiveSection('song')
                : undefined
            }
          />
        ) : view === 'lyrics' && !paired ? (
          <LyricsSheet
            saved={plainLyrics(wholeSongSource.raw)}
            raw={lyricDraft}
            lines={wholeSongSource.lines}
            attribution={chart.source.attribution}
            reading={!editing}
            onChange={setLyricDraft}
            onCommit={saveLyrics}
            onFind={gig ? undefined : () => setSourceOpen(true)}
          />
        ) : (
          <>
            {detectChip && !gig && chart.source.lines.length > 0 && (
              <button type="button" className="detect-chip" onClick={() => void redetect()}>
                Auto-detect from lyrics
              </button>
            )}
            {offerCutPrompt && !detectChip && (
              <div className="cut-prompt-row" role="region" aria-label="Restructure sections">
                <Link href={cutHref} className="detect-chip">
                  <Scissors size={14} aria-hidden="true" />
                  <span>Cut lyrics into sections</span>
                </Link>
                <button
                  type="button"
                  className="cut-prompt-dismiss"
                  aria-label="Dismiss cut suggestion"
                  onClick={() => setCutPromptDismissed(true)}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            )}
            <ChartTimeline
              sections={lines}
              editing={editing}
              gig={Boolean(gig)}
              onChange={change}
              paired={paired}
              lyricControls={paired ? pairedSizeControl : undefined}
              onEditLyrics={gig || snapshot ? undefined : setLyricEditingId}
              onOpenLyrics={hasLinkedLyrics ? openSectionLyrics : undefined}
              onCue={gig || snapshot ? undefined : pinCue}
              onStartEditing={gig || snapshot ? undefined : () => setEditing(true)}
              onAddLyrics={gig || snapshot ? undefined : () => setSourceOpen(true)}
              onRelabel={gig || snapshot ? undefined : relabelSection}
            />
          </>
        )}
      </div>
      {gig ? (
        <GigDock
          setlist={gig.setlist}
          currentEntryId={gig.entry.id}
          focused={focused}
          onFocus={toggleFocus}
          sizeControl={dockSizeControl}
          shelf={
            <>
              {!focused && (wakeLocked || (prefs.gigShowUpNext && nextSong && nextBpm)) && (
                <div className="gig-reading-meta">
                  {wakeLocked && (
                    <span className="wake-lock-pill" title="Screen kept awake">
                      Awake
                    </span>
                  )}
                  {prefs.gigShowUpNext && nextSong && nextBpm && (
                    <span className="gig-up-next-peek" aria-hidden="true">
                      <span>Next</span>
                      <strong>{nextBpm} BPM</strong>
                    </span>
                  )}
                </div>
              )}
              <div ref={readingToolsRef} className="sheet-reading-tools sheet-reading-tools-inner">
                {!focused && (
                  <CountIn bpm={chart.content.bpm} playing={playing} onToggle={toggleCount} />
                )}
                {showDockSize && (
                  <LyricSizeSlider
                    value={dockSizeIsChart ? chartSize : lyricSize}
                    onChange={dockSizeIsChart ? changeChartSize : changeLyricSize}
                    compact
                    relative={dockSizeIsChart}
                  />
                )}
              </div>
            </>
          }
          shelfHidden={!readingToolsVisible}
          view={view}
          available={availableSongViews(chart)}
          previous={gig.index > 0}
          next={Boolean(nextEntry)}
          nextTitle={nextSong?.title}
          showUpNext={prefs.gigShowUpNext}
          onView={(next) => {
            if (next === 'lyrics') {
              setActiveSection('song');
              window.scrollTo({ top: 0, behavior: 'instant' });
            }
            chooseView(next);
          }}
          onPrevious={() => navigateGig(-1)}
          onNext={() => navigateGig(1)}
          onJump={jumpToGigEntry}
        />
      ) : (
        <SheetDock
          chart={chart}
          song={song}
          mode={dockMode}
          onMode={setDockMode}
          editing={editing}
          readingSection={Boolean(readingSection)}
          pastCount={past.length}
          futureCount={future.length}
          onUndo={() => undo(false)}
          onRedo={() => undo(true)}
          onQuickInput={() => router.push(quickHref)}
          onToggleEdit={() => {
            if (readingSection) {
              setLyricEditingId(readingSection.id);
              return;
            }
            if (editing) {
              if (view === 'lyrics') saveLyrics(lyricDraft);
              setDockMode('idle');
              setEditing(false);
              return;
            }
            setDockMode('idle');
            if (view === 'chart') {
              if (prefs.editInputType === 'quick') {
                router.push(quickHref);
                return;
              }
              if (prefs.editInputType === 'ask') {
                setEditChoiceOpen(true);
                return;
              }
            }
            setEditing(true);
          }}
          onOpenMore={() => {
            setDockMode('idle');
            setMoreOpen(true);
          }}
          sizeControl={dockSizeControl}
          shelf={
            showDockSize ? (
              <div ref={readingToolsRef} className="sheet-reading-tools sheet-reading-tools-inner">
                <LyricSizeSlider
                  value={dockSizeIsChart ? chartSize : lyricSize}
                  onChange={dockSizeIsChart ? changeChartSize : changeLyricSize}
                  compact
                  relative={dockSizeIsChart}
                />
              </div>
            ) : undefined
          }
          shelfHidden={!readingToolsVisible}
          audioDetails={audioDetails}
          onOpenAudioDetails={() => setAudioDetails(true)}
          onCloseAudioDetails={() => setAudioDetails(false)}
          countPlaying={playing}
          onBpm={(value, remember = true) => {
            change((current) => {
              current.content.bpm = value;
              current.content.bpmAuto = false;
              if (value) {
                applyAutoTimingToChart(current, {
                  duration: song.duration,
                  allowTempoAdjustment: false,
                });
              }
            }, remember);
            if (!value) stopCountIn();
          }}
          onPreviewStart={stopCountIn}
          onCount={toggleCount}
          onStopCount={stopCountIn}
          view={readerView}
          showBoth={wide && !editing && hasLinkedLyrics}
          onView={(next) => {
            if (editing && view === 'lyrics' && next !== 'lyrics') saveLyrics(lyricDraft);
            if (next === 'both') {
              chooseView('chart');
              setManualCombined(true);
            } else chooseView(next);
          }}
          focused={focused}
          onFocus={toggleFocus}
        />
      )}
      {!gig && (
        <ChartActionsSheet
          open={moreOpen}
          onClose={() => setMoreOpen(false)}
          chart={chart}
          songTitle={song.title}
          onPreviewOpen={() => {
            stopCountIn();
            setAudioDetails(true);
          }}
          onLyricSizeChange={changeLyricSize}
          onMeterChange={(value) =>
            change((current) => {
              current.content.meter = value;
              if (current.content.bpm != null) {
                applyAutoTimingToChart(current, {
                  duration: song.duration,
                  allowTempoAdjustment: false,
                });
              }
            })
          }
          onDownload={() => {
            downloadProjectBackup(library, song.title, { chartId: id });
            showToast('Project backup downloaded');
          }}
          onDelete={() => setDeleting(true)}
          groups={menuGroups}
        />
      )}
      {editChoiceOpen && !gig && !snapshot && (
        <ChoiceDrawer
          title="Edit with"
          groupLabel="Edit input mode"
          hint="Change your default anytime in Settings."
          value="timeline"
          options={[
            {
              value: 'timeline',
              label: 'Timeline pills',
              leading: <Pencil size={16} aria-hidden="true" />,
            },
            {
              value: 'quick',
              label: 'Quick script',
              leading: <Zap size={16} aria-hidden="true" />,
            },
          ]}
          onSelect={(choice) => {
            if (choice === 'quick') router.push(quickHref);
            else setEditing(true);
          }}
          onClose={() => setEditChoiceOpen(false)}
        />
      )}
      {lyricEditingSection && !gig && !snapshot && (
        <SectionLyricEditor
          key={`${chart.id}:${lyricEditingSection.id}`}
          section={lyricEditingSection}
          source={chart.source}
          sizeControl={
            <LyricSizeControl value={lyricSize} onChange={changeLyricSize} placement="top" />
          }
          label={
            sheetLabel(lyricEditingSection, lines, prefs.sectionNumbering) ??
            lyricEditingSection.name
          }
          onSave={saveSectionLyrics}
          onClose={() => setLyricEditingId(null)}
        />
      )}
      {sourceOpen && (
        <SourceImport
          chart={chart}
          sizeControl={
            <LyricSizeControl value={lyricSize} onChange={changeLyricSize} placement="top" />
          }
          song={song}
          onClose={() => setSourceOpen(false)}
          onImport={imported}
        />
      )}
      {deleting && (
        <DeleteItemDialog
          target={{ kind: 'chart', id }}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            showToast('Chart deleted');
            router.push(songCharts.length > 1 ? songHubHref(song.id) : '/');
          }}
        />
      )}
    </div>
  );
}

function CountIn({
  bpm,
  playing,
  onToggle,
}: {
  bpm: number | null;
  playing: boolean;
  onToggle: () => void;
}) {
  const label = `${bpm} BPM`;
  return (
    <div
      className="bpm-float"
      data-playing={playing}
      style={bpm ? ({ '--beat': `${60 / bpm}s` } as CSSProperties) : undefined}
    >
      {bpm ? (
        <button
          type="button"
          className="bpm-trigger"
          aria-pressed={playing}
          aria-label={playing ? `Stop count-in, ${label}` : `Play count-in, ${label}`}
          onClick={onToggle}
        >
          {playing ? <Pause size={12} aria-hidden="true" /> : <Play size={12} aria-hidden="true" />}
          <span>{label}</span>
        </button>
      ) : (
        <span aria-label="BPM not set">— BPM</span>
      )}
    </div>
  );
}

function useCountIn({
  bpm,
  audioRef,
  sound,
  accentBeatOne,
  length,
  volume,
  meter,
  onBeat,
  onComplete,
}: {
  bpm: number | null;
  audioRef: RefObject<AudioContext | null>;
  sound: CountInOptions['sound'];
  accentBeatOne: boolean;
  length: CountInOptions['length'];
  volume: number;
  meter: string | undefined;
  onBeat: (isDownbeat: boolean) => void;
  onComplete: () => void;
}) {
  const onBeatRef = useRef(onBeat);
  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onBeatRef.current = onBeat;
    onCompleteRef.current = onComplete;
  });

  useEffect(() => {
    if (!bpm) return;
    let cancelled = false;
    let stopLoop: (() => void) | null = null;
    const audio = sound === 'silent' ? null : audioRef.current;

    const start = () => {
      if (cancelled) return;
      stopLoop = startCountInLoop({
        audio,
        bpm,
        options: { sound, accentBeatOne, length, volume, meter },
        onBeat: (_beatIndex, isDownbeat) => onBeatRef.current(isDownbeat),
        onComplete: () => onCompleteRef.current(),
      });
    };

    if (audio) {
      void audio.resume().then(start, start);
    } else {
      start();
    }

    return () => {
      cancelled = true;
      stopLoop?.();
    };
  }, [accentBeatOne, audioRef, bpm, length, meter, sound, volume]);
}

function SheetDock({
  chart,
  song,
  mode,
  onMode,
  editing,
  readingSection,
  pastCount,
  futureCount,
  onUndo,
  onRedo,
  onQuickInput,
  onToggleEdit,
  onOpenMore,
  view,
  onView,
  showBoth,
  focused,
  onFocus,
  sizeControl,
  shelf,
  shelfHidden,
  audioDetails,
  onOpenAudioDetails,
  onCloseAudioDetails,
  countPlaying,
  onBpm,
  onPreviewStart,
  onCount,
  onStopCount,
}: {
  chart: Chart;
  song: Song;
  mode: 'idle' | 'search' | 'audio' | 'view';
  onMode: (mode: 'idle' | 'search' | 'audio' | 'view') => void;
  editing: boolean;
  readingSection: boolean;
  pastCount: number;
  futureCount: number;
  onUndo: () => void;
  onRedo: () => void;
  onQuickInput: () => void;
  onToggleEdit: () => void;
  onOpenMore: () => void;
  view: ReaderView;
  onView: (view: ReaderView) => void;
  showBoth: boolean;
  focused: boolean;
  onFocus: () => void;
  sizeControl?: ReactNode;
  shelf?: ReactNode;
  shelfHidden?: boolean;
  audioDetails: boolean;
  onOpenAudioDetails: () => void;
  onCloseAudioDetails: () => void;
  countPlaying: boolean;
  onBpm: (value: number | null, remember?: boolean) => void;
  onPreviewStart: () => void;
  onCount: () => void;
  onStopCount: () => void;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const search = usePillSearch({
    active: !focused && !editing && mode === 'search',
    onNavigate: () => onMode('idle'),
  });
  const tempoSuggestion = analyzeChartTempoSuggestion(chart, song.duration);
  const audio = useSheetAudio({
    song,
    bpm: chart.content.bpm,
    tempoSuggestion,
    active: !focused && !editing && mode === 'audio',
    detailsOpen: audioDetails,
    countPlaying,
    onDetails: onOpenAudioDetails,
    onCloseDetails: onCloseAudioDetails,
    onBpm,
    onPreviewStart,
    onCount,
    onStopCount,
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
    searchInputRef.current?.focus({ preventScroll: true });
  }, [focused, onFocus, onMode]);

  useEffect(() => {
    window.addEventListener(FIND_SONG, openSearch);
    return () => window.removeEventListener(FIND_SONG, openSearch);
  }, [openSearch]);

  const viewOptions = [
    { value: 'chart' as const, label: 'Chart' },
    { value: 'lyrics' as const, label: 'Lyrics' },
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

  const viewLabel = view === 'chart' ? 'Chart' : view === 'lyrics' ? 'Lyrics' : 'Both';
  const bpmValue = chart.content.bpm ? String(chart.content.bpm) : '—';

  const modeBar = focused ? (
    <>
      <div className="pill-focus-choices">
        <PillChoiceStrip
          ariaLabel="Song view"
          value={view}
          options={viewOptions}
          showCheck={false}
          onSelect={chooseView}
        />
      </div>
      {sizeControl && <div className="pill-focus-size pill-vdiv">{sizeControl}</div>}
      <PillIconCell
        label="Exit focus view"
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
  ) : editing ? (
    <>
      <PillIconCell label="Undo" divided tight disabled={pastCount === 0} onClick={onUndo}>
        <Undo2 size={16} aria-hidden="true" />
      </PillIconCell>
      <PillIconCell label="Redo" divided tight disabled={futureCount === 0} onClick={onRedo}>
        <Redo2 size={16} aria-hidden="true" />
      </PillIconCell>
      <PillIconCell label="Quick input" divided tight onClick={onQuickInput}>
        <Zap size={16} aria-hidden="true" />
      </PillIconCell>
      <PillIconCell label="Show preview and tap tempo" divided tight onClick={onOpenAudioDetails}>
        <AudioLines size={16} aria-hidden="true" />
      </PillIconCell>
      <PillIconCell
        label="More chart actions"
        divided
        tight
        aria-haspopup="dialog"
        onClick={onOpenMore}
      >
        <MoreHorizontal size={17} aria-hidden="true" />
      </PillIconCell>
      <PillCell
        kicker="View"
        value={view === 'lyrics' ? 'Lyrics' : 'Chart'}
        icon={<ArrowLeftRight size={12} aria-hidden="true" />}
        flex
        divided
        srHint={`— Switch to ${view === 'lyrics' ? 'Chart' : 'Lyrics'}`}
        onClick={() => onView(view === 'lyrics' ? 'chart' : 'lyrics')}
      />
      <PillHeroButton onClick={onToggleEdit}>
        <Check size={15} aria-hidden="true" />
        Done
      </PillHeroButton>
    </>
  ) : undefined;

  const focusedWidth = (showBoth ? 214 : 156) + (sizeControl ? 42 : 0) + 42;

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
        anchor={<PillMenuButton />}
        activePanel={mode}
        onClosePanel={() => onMode('idle')}
        backLabel={
          mode === 'search'
            ? 'Close search'
            : mode === 'audio'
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
              value={bpmValue}
              divided
              className="pill-audio-cell"
              srHint={`— Show preview and tap tempo${chart.content.bpm ? `, ${chart.content.bpm} BPM` : ''}`}
              aria-expanded={mode === 'audio'}
              onClick={() => onMode('audio')}
            />
            <PillCell
              kicker="View"
              value={viewLabel}
              icon={<ArrowLeftRight size={13} aria-hidden="true" />}
              flex
              divided
              srHint="— Change view"
              aria-expanded={mode === 'view'}
              onClick={() => onMode('view')}
            />
            <PillIconCell
              label="Focus view"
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
              label={readingSection ? 'Edit section lyrics' : 'Edit'}
              divided
              tight
              aria-pressed={false}
              onClick={onToggleEdit}
            >
              <Pencil size={16} aria-hidden="true" />
            </PillIconCell>
            <PillIconCell
              label="More chart actions"
              divided={false}
              tight
              aria-haspopup="dialog"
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
              <PillSearchBar
                search={search}
                inputRef={searchInputRef}
                onEscape={() => onMode('idle')}
              />
            ),
          },
          {
            id: 'audio',
            content: audio.ribbon,
          },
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
        ]}
      />
      {audio.detailsSheet}
    </>
  );
}

function LyricsSheet({
  saved,
  raw,
  lines,
  attribution,
  reading,
  onChange,
  onCommit,
  onFind,
}: {
  saved: string;
  raw: string;
  lines: Chart['source']['lines'];
  attribution: string;
  reading: boolean;
  onChange: (value: string) => void;
  onCommit: (value: string) => void;
  onFind?: () => void;
}) {
  const stanzas: { stanza: number; text: string[] }[] = [];
  for (const line of lines) {
    const last = stanzas.at(-1);
    if (!last || last.stanza !== line.stanza)
      stanzas.push({ stanza: line.stanza, text: [line.text] });
    else last.text.push(line.text);
  }
  if (reading) {
    return (
      <div className="lyric-sheet">
        {stanzas.length > 0 ? (
          stanzas.map((stanza) => (
            <p key={stanza.stanza}>
              {stanza.text.map((text, index) => (
                <span key={`${stanza.stanza}-${index}`}>
                  {text}
                  <br />
                </span>
              ))}
            </p>
          ))
        ) : saved.trim() ? (
          <p className="lyric-raw">{saved}</p>
        ) : (
          <p className="sheet-placeholder">No lyrics yet.</p>
        )}
        {attribution && <p className="lyric-attribution">{attribution}</p>}
      </div>
    );
  }
  return (
    <div className="lyric-edit">
      <div className="lyric-sheet-tools">
        <p className="section-lyrics-hint">
          Whole song lyrics · section copies keep their own text.
        </p>
        {onFind && (
          <button type="button" className="detect-chip" onClick={onFind}>
            Find lyrics
          </button>
        )}
      </div>
      <textarea
        aria-label="Lyrics"
        className="lyric-editor"
        value={raw}
        maxLength={60_000}
        placeholder="Paste lyrics, or find them."
        onChange={(event) => onChange(event.target.value)}
        onBlur={(event) => onCommit(event.target.value)}
      />
      {attribution && <p className="lyric-attribution">{attribution}</p>}
    </div>
  );
}
