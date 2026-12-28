'use client';

import { applyTimingReview } from '@/lib/timing-review';
import { TempoLoading, TimingPrompt, type TimingController } from './timing-prompt';
import { applyAutoTimingToChart } from '@/lib/bar-detection';

import { useAppRouter as useRouter, useAppSearchParams as useSearchParams } from '@/lib/navigation';
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ClipboardPaste,
  FileText,
  Pin,
  Plus,
  Redo2,
  RotateCcw,
  Scissors,
  Undo2,
} from 'lucide-react';
import {
  buildCutSegments,
  canMoveBoundary,
  canonicalCueSlot,
  clearAllCuts,
  copySectionMetadata,
  cutAtLine,
  cutSections,
  ensureCutRanges,
  extractPinnedLines,
  insertEmptyCutSection,
  keepOwnWords,
  moveBoundary,
  pasteSectionMetadata,
  remapLyricsAndCues,
  removeSectionHeading,
  sectionLineRange,
  syncChartRanges,
  type SectionMetadataClipboard,
} from '@/lib/cut';
import { artistLabel, bpmLabel, pluralize, removedCueMessage } from '@/lib/format';
import { plainLyrics } from '@/lib/lyrics';
import {
  restoreChartSnapshot,
  lostSheetIds,
  roleLabel,
  type Chart,
  type LyricCue,
  type Role,
  type Section,
  type Song,
} from '@/lib/model-core';
import { scorePlaces, silencedNote } from '@/lib/score-moves';
import { linkReused } from '@/lib/score-reuse';
import { sectionTimings } from '@/lib/section-tempo';
import { attachLyricTiming, parseLyrics } from '@/lib/sectioning';
import {
  applySectionEditDraft,
  followedEditSummary,
  barText,
  noteText,
  SHEET_ROLES,
  sheetDisplayRole,
  sectionTimingDraft,
  sheetHighlight,
  sheetLabel,
  sheetLines,
  timingLabel,
  type SectionEditDraft,
} from '@/lib/sheet';
import { isUntouchedLyricStart } from '@/lib/slicing-state';
import { PillAnchorButton, PillCell, PillDock, PillHeroButton, PillIconCell } from './pill-dock';
import { usePreferences } from './preferences';
import { SongArt } from './song-art';
import { ChartMusic, useChartMusic, useMusicWarning } from './sheet-music';
import { useToast, type ToastOptions } from './toast';
import { Button, ErrorMessage, PillSheet, type PillSheetHandle } from './ui';
import { useChartHistory, useWorkspaceActions } from './workspace';
import { ROLE_TONES, SectionEditSheet, type SectionEditField } from './section-edit-sheet';
import { EditLyricsSheet } from './edit-lyrics-sheet';
import { StartAgainSheet } from './start-again-sheet';
import { useArrange } from './use-arrange';
import { useStartAgain } from './use-start-again';
import styles from './cut-page.module.css';

/** Crisp backslash-in-circle icon for removing a section heading while keeping its lyrics. */
function RemoveHeadingIcon({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9.5" />
      <line x1="6.2" y1="6.2" x2="17.8" y2="17.8" />
    </svg>
  );
}

export function CutPage({
  chart,
  song,
  timing,
}: {
  chart: Chart;
  song: Song;
  timing: TimingController;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { editChart, getLibrary, mutate } = useWorkspaceActions();
  const { prefs } = usePreferences();
  const { showToast, dismissToast } = useToast();
  const recalcToastIdRef = useRef<number | null>(null);

  const fromQuick = searchParams.get('from') === 'quick';
  const [clipboard, setClipboard] = useState<SectionMetadataClipboard | null>(null);
  const [editingTarget, setEditingTarget] = useState<{
    id: string;
    field: SectionEditField;
  } | null>(null);
  const { warn, confirmation } = useMusicWarning();
  const [lyricsSheetOpen, setLyricsSheetOpen] = useState(false);
  const [insertSheetOpen, setInsertSheetOpen] = useState(false);
  const [insertAt, setInsertAt] = useState<'auto' | number>('auto');
  const insertSheetRef = useRef<PillSheetHandle>(null);
  const [announcement, setAnnouncement] = useState('');
  const [error, setError] = useState('');

  // Quick Input Stamp Tray: holds IDs of pre-created empty sections waiting to be stamped onto lyrics.
  const [stampQueueIds, setStampQueueIds] = useState<string[]>(() => {
    if (!fromQuick || !chart.source.lines.length) return [];
    const visible = cutSections(chart.content.sections);
    if (!visible.length) return [];
    const allUnassigned = visible.every(
      (section) =>
        !section.lines.length &&
        (!section.lyricRange || section.lyricRange.start === section.lyricRange.end),
    );
    return allUnassigned ? visible.map((section) => section.id) : [];
  });

  const activeStampSet = useMemo(() => new Set(stampQueueIds), [stampQueueIds]);
  const liveRows = useMemo(
    () => sheetLines(chart.content.sections).filter((section) => !activeStampSet.has(section.id)),
    [activeStampSet, chart.content.sections],
  );
  const pendingStampSections = useMemo(
    () =>
      stampQueueIds
        .map((id) => chart.content.sections.find((section) => section.id === id))
        .filter((section): section is Section => Boolean(section)),
    [chart.content.sections, stampQueueIds],
  );
  const nextStampSection = pendingStampSections[0];
  const isUntouched = !fromQuick && isUntouchedLyricStart(chart);

  // Build ordered spine segments: when untouched start, present lyrics cleanly unassigned for freeform cutting.
  const displayedRows = useMemo(() => (isUntouched ? [] : liveRows), [isUntouched, liveRows]);
  const displayedSections = useMemo(() => cutSections(displayedRows), [displayedRows]);
  const { bpm, meter, tempoUnit } = chart.content;
  const starts = useMemo(
    () => sectionTimings(displayedRows, bpm, meter || '4/4', tempoUnit),
    [displayedRows, bpm, meter, tempoUnit],
  );
  const segments = useMemo(
    () => buildCutSegments(displayedRows, chart.source),
    [chart.source, displayedRows],
  );
  const pinnedLineSet = useMemo(() => new Set(extractPinnedLines(chart)), [chart]);
  const writtenCueLines = useMemo(() => {
    const map = new Map<number, LyricCue[]>();
    for (const cue of chart.content.lyricCues ?? []) {
      const slot = canonicalCueSlot(cue.line, cue.placement);
      const list = map.get(slot.line);
      if (list) list.push({ ...cue, ...slot });
      else map.set(slot.line, [{ ...cue, ...slot }]);
    }
    return map;
  }, [chart.content.lyricCues]);

  const clearRecalcToast = useCallback(() => {
    if (recalcToastIdRef.current !== null) {
      dismissToast(recalcToastIdRef.current);
      recalcToastIdRef.current = null;
    }
  }, [dismissToast]);

  useEffect(() => clearRecalcToast, [clearRecalcToast]);
  const { past, setPast, future, setFuture } = useChartHistory(chart.id, clearRecalcToast);

  const undoRef = useRef<(redo?: boolean) => void>(() => {});
  const change = useCallback(
    (fn: (current: Chart) => void, remember = true) => {
      clearRecalcToast();
      let removed = 0;
      let silenced = '';
      editChart(chart.id, (current) => {
        const snapshot = remember ? structuredClone(current) : null;
        const places = scorePlaces(current.content.sections);
        if (snapshot) {
          setPast((history) => [...history.slice(-29), snapshot]);
          setFuture([]);
        }
        fn(current);
        current.reviewed = true;
        if (snapshot) removed = lostSheetIds(snapshot.content, current.content).length;
        silenced = silencedNote(places, current.content.sections);
      });
      const said = [removed && `${pluralize(removed, 'sheet')} removed from chart`, silenced]
        .filter(Boolean)
        .join('. ');
      if (said)
        recalcToastIdRef.current = showToast(said, {
          action: { label: 'Undo', onClick: () => undoRef.current(false) },
        });
      return said;
    },
    [chart.id, clearRecalcToast, editChart, showToast, setFuture, setPast],
  );

  const undo = useCallback(
    (redo = false) => {
      const source = redo ? future : past;
      const previous = source.at(-1);
      if (!previous) return;
      clearRecalcToast();
      if (redo) {
        setFuture((history) => history.slice(0, -1));
        setPast((history) => [...history, structuredClone(chart)]);
      } else {
        setPast((history) => history.slice(0, -1));
        setFuture((history) => [...history, structuredClone(chart)]);
      }
      mutate((lib) => restoreChartSnapshot(lib, previous));
      setAnnouncement(redo ? 'Redid change.' : 'Undid last change.');
    },
    [chart, clearRecalcToast, future, mutate, past, setFuture, setPast],
  );

  useEffect(() => {
    undoRef.current = undo;
  }, [undo]);

  const [startingAgain, setStartingAgain] = useState(false);
  const { startAgain } = useStartAgain({
    chart,
    duration: song.duration,
    change,
    onUndo: () => undoRef.current(false),
    onError: setError,
  });
  const arrange = useArrange({
    change,
    duration: song.duration,
    onUndo: () => undoRef.current(false),
    undoToastRef: recalcToastIdRef,
  });
  const chartMusic = useChartMusic(
    chart.id,
    song.title,
    { setPast, setFuture },
    undoRef,
    recalcToastIdRef,
  );

  // Keyboard Undo / Redo (Cmd/Ctrl+Z)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('input, textarea, select, [contenteditable], dialog')) return;
      if ((event.metaKey || event.ctrlKey) && !event.altKey) {
        const key = event.key.toLowerCase();
        if (key === 'z') {
          event.preventDefault();
          undoRef.current(event.shiftKey);
        } else if (key === 'y' && event.ctrlKey) {
          event.preventDefault();
          undoRef.current(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  function handleGapTap(lineIndex: number) {
    if (nextStampSection) {
      stampAt(nextStampSection.id, lineIndex);
      return;
    }
    let createdRole: Role = 'unknown';
    change((current) => {
      if (isUntouchedLyricStart(current)) {
        clearAllCuts(current);
      }
      const createdId = cutAtLine(current, lineIndex);
      if (createdId) {
        const created = current.content.sections.find((item) => item.id === createdId);
        if (created) createdRole = created.role;
      }
    });
    const label = createdRole === 'unknown' ? 'Section' : roleLabel(createdRole);
    setAnnouncement(`Cut at line ${lineIndex + 1}. Suggested ${label}.`);
  }

  function stampAt(sectionId: string, lineIndex: number | null) {
    const remainingIds = stampQueueIds.filter((id) => id !== sectionId);
    const remainingSet = new Set(remainingIds);
    change((current) => {
      const target = current.content.sections.find((item) => item.id === sectionId);
      if (!target) return;
      const placed = cutSections(current.content.sections).filter(
        (item) => item.id !== sectionId && !remainingSet.has(item.id),
      );
      keepOwnWords(current, () => {
        ensureCutRanges(current);
        const max = current.source.lines.length;

        if (lineIndex === null) {
          const lastPlaced = placed.at(-1);
          const anchor = lastPlaced?.lyricRange?.end ?? 0;
          target.lyricRange = { start: anchor, end: anchor };
        } else {
          const containing = placed.find(
            (item) =>
              item.lyricRange &&
              item.lyricRange.start < lineIndex &&
              lineIndex < item.lyricRange.end,
          );
          if (containing && containing.lyricRange) {
            const oldEnd = containing.lyricRange.end;
            containing.lyricRange.end = lineIndex;
            target.lyricRange = { start: lineIndex, end: oldEnd };
          } else {
            const nextPlaced = placed.find(
              (item) => item.lyricRange && item.lyricRange.start >= lineIndex,
            );
            const end = nextPlaced?.lyricRange?.start ?? max;
            target.lyricRange = { start: lineIndex, end };
          }
        }

        const queued = current.content.sections.filter((item) => remainingSet.has(item.id));
        const others = current.content.sections.filter(
          (item) => item.id !== sectionId && !remainingSet.has(item.id),
        );
        const targetStart = target.lyricRange.start;
        let insertPos = others.length;
        for (let i = 0; i < others.length; i++) {
          const r = others[i].lyricRange;
          if (r && r.start > targetStart) {
            insertPos = i;
            break;
          }
        }
        others.splice(insertPos, 0, target);
        current.content.sections = [...others, ...queued];
        syncChartRanges(current);
      });
    });
    setStampQueueIds(remainingIds);
    const label = nextStampSection
      ? (sheetLabel(
          nextStampSection,
          cutSections(chart.content.sections),
          prefs.sectionNumbering,
        ) ?? roleLabel(nextStampSection.role))
      : 'Section';
    setAnnouncement(
      lineIndex === null
        ? `Placed ${label} without lyrics.`
        : `Placed ${label} at line ${lineIndex + 1}.`,
    );
  }

  function discardQuickQueue() {
    const toRemove = new Set(stampQueueIds);
    change((current) => {
      current.content.sections = current.content.sections.filter((item) => !toRemove.has(item.id));
      syncChartRanges(current);
    });
    setStampQueueIds([]);
    showToast('Switched to freeform cutting');
  }

  function handleRemoveHeading(sectionId: string, label: string, isCue = false) {
    const said = change((current) => {
      removeSectionHeading(current, sectionId);
    });
    setAnnouncement(
      isCue ? `Removed cue.` : `Removed ${label}; lyrics merged into neighbouring section.`,
    );
    if (!said) showToast(`Removed ${label}`);
  }

  function handleMoveBoundary(sectionId: string, direction: 'up' | 'down', label: string) {
    change((current) => {
      moveBoundary(current, sectionId, direction);
    });
    setAnnouncement(direction === 'up' ? `Moved ${label} up.` : `Moved ${label} down.`);
  }

  /** Copy a section as it is stored, once anything typed in its form has been saved. */
  function handleCopy(sectionId: string, draft?: SectionEditDraft) {
    const said = draft && handleSaveSectionMeta(sectionId, draft);
    const stored = getLibrary().charts.find((item) => item.id === chart.id)?.content.sections ?? [];
    const section = stored.find((item) => item.id === sectionId);
    // Another tab removed it, which the save has said.
    if (!section) return;
    const rows = cutSections(stored).filter((item) => !activeStampSet.has(item.id));
    const label = sheetLabel(section, rows, prefs.sectionNumbering) ?? 'Section';
    setClipboard(copySectionMetadata(section, label));
    const copied = `${draft ? 'Saved and copied' : 'Copied'} ${label}`;
    // One toast shows at a time, so this one also carries what the save had to say.
    const toast = showToast(
      said ? `${copied}. ${said.message}` : `${copied} — tap Paste on any section`,
      said?.options,
    );
    if (said?.options.action) recalcToastIdRef.current = toast;
  }

  function handlePaste(sectionId: string, label: string) {
    if (!clipboard) return;
    const target = chart.content.sections.find((s) => s.id === sectionId);
    warn(target?.sheets?.length ?? 0, 'Paste details', () => {
      const said = change((current) => {
        const section = current.content.sections.find((item) => item.id === sectionId);
        if (!section) return;
        const before = JSON.stringify(sectionTimingDraft(section));
        pasteSectionMetadata(section, clipboard);
        if (JSON.stringify(sectionTimingDraft(section)) !== before)
          applyAutoTimingToChart(current, { duration: song.duration, spotGaps: false });
      });
      if (!said) showToast(`Pasted metadata into ${label}`);
    });
  }

  /** Save a section's form. Returns the notice it showed, if there was one. */
  function handleSaveSectionMeta(sectionId: string, draft: SectionEditDraft) {
    let followed: string | null = null;
    let conflicts: string[] = [];
    let removed = 0;
    const linked = linkReused(draft, chart.content.sections, sectionId, mutate);
    clearRecalcToast();
    editChart(chart.id, (current) => {
      const result = applySectionEditDraft(current, sectionId, linked, {
        original: chart.content.sections.find((s) => s.id === sectionId),
        duration: song.duration,
      });
      followed = followedEditSummary(current, sectionId, result);
      conflicts = result.conflicts ?? [];
      if (result.snapshots.length > 0) {
        removed = lostSheetIds(result.snapshots[0].content, current.content).length;
        setPast((history) => [...history, ...result.snapshots].slice(-30));
        setFuture([]);
      }
    });
    if (conflicts.length) {
      const message = 'Kept changes from another tab · ' + conflicts.join(', ');
      const options: ToastOptions = { tone: 'notice', duration: 6500 };
      showToast(message, options);
      return { message, options };
    }
    if (followed || removed) {
      const message = followed ?? `${pluralize(removed, 'sheet')} removed from chart`;
      const options: ToastOptions = {
        action: { label: 'Undo', onClick: () => undoRef.current(false) },
      };
      setAnnouncement(`${message}. Undo available.`);
      recalcToastIdRef.current = showToast(message, options);
      return { message, options };
    }
    setAnnouncement('Section updated.');
  }

  function handleSaveLyrics(raw: string) {
    try {
      const plain = parseLyrics(raw, chart.source.provider);
      plain.raw = plainLyrics(raw);
      const parsed =
        !plain.timing && chart.source.timing
          ? attachLyricTiming(plain, chart.source.timing.raw, chart.source.timing.duration)
          : plain;
      parsed.timing ??= chart.source.timing ? structuredClone(chart.source.timing) : undefined;
      let droppedCues: LyricCue[] = [];
      const said = change((current) => {
        droppedCues = remapLyricsAndCues(current, parsed).droppedCues;
      });
      setError('');
      if (droppedCues.length > 0) {
        recalcToastIdRef.current = showToast(removedCueMessage(droppedCues), {
          action: {
            label: 'Undo',
            onClick: () => undoRef.current(false),
          },
        });
      } else if (!said) {
        showToast('Lyrics updated · cuts, pins, and cues preserved');
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Those lyrics could not be saved.');
    }
  }

  function handleInsertRow(choice: Role | 'cue') {
    let createdId: string | null = null;
    change((current) => {
      if (isUntouchedLyricStart(current)) clearAllCuts(current);
      const atIndex = insertAt === 'auto' ? (choice === 'intro' ? 0 : undefined) : insertAt;
      createdId =
        choice === 'cue'
          ? insertEmptyCutSection(current, { cue: true, atIndex })
          : insertEmptyCutSection(current, { role: choice, atIndex });
    });
    // A new cue's notes open next, morphing out of this sheet.
    insertSheetRef.current?.close({
      bump: choice !== 'cue',
      swap: choice === 'cue',
      onAfterClose: () => {
        setInsertAt('auto');
        if (choice === 'cue' && createdId) {
          setEditingTarget({ id: createdId, field: 'notes' });
        } else {
          showToast(`Added ${choice === 'cue' ? 'Cue' : roleLabel(choice)}`);
        }
      },
    });
  }

  const chartHref = `/charts/${chart.id}/edit`;
  const editingSection = editingTarget
    ? chart.content.sections.find((item) => item.id === editingTarget.id)
    : undefined;
  const editingSectionLabel = editingSection
    ? (sheetLabel(editingSection, displayedRows, prefs.sectionNumbering) ??
      (editingSection.cue ? 'Cue' : 'Section'))
    : 'Section';
  const editingRange = editingSection && sectionLineRange(editingSection, chart.source);
  const editingSubtitle = editingSection
    ? editingSection.cue
      ? 'Timeline cue'
      : editingRange && editingRange.end > editingRange.start
        ? `${editingRange.end - editingRange.start === 1 ? 'Line' : 'Lines'} ${[
            ...new Set([editingRange.start + 1, editingRange.end]),
          ].join('–')}`
        : 'No lyrics'
    : undefined;

  const nextStampLabel = nextStampSection
    ? (sheetLabel(nextStampSection, cutSections(chart.content.sections), prefs.sectionNumbering) ??
      roleLabel(nextStampSection.role))
    : '';
  const nextStampMeta = nextStampSection
    ? [barText(nextStampSection) && `${barText(nextStampSection)} bars`, noteText(nextStampSection)]
        .filter(Boolean)
        .join(' · ')
    : '';

  const lineCount = chart.source.lines.length;

  const shelfContent = nextStampSection ? (
    <div className={styles.shelfBanner} role="region" aria-label="Quick input section queue">
      <div className={styles.shelfCopy}>
        <span className={styles.shelfKicker}>
          Tap a gap to place ({pendingStampSections.length} left)
        </span>
        <span
          className={styles.shelfValue}
          style={{ color: ROLE_TONES[sheetDisplayRole(nextStampSection.role)] }}
        >
          {nextStampLabel}
          {nextStampMeta ? ` · ${nextStampMeta}` : ''}
        </span>
      </div>
      <div className={styles.shelfActions}>
        <button
          type="button"
          className={`${styles.shelfBtn} ${styles.shelfBtnPrimary}`}
          onClick={() => stampAt(nextStampSection.id, null)}
        >
          No lyrics
        </button>
        <button type="button" className={styles.shelfBtn} onClick={discardQuickQueue}>
          Freeform
        </button>
      </div>
    </div>
  ) : clipboard ? (
    <div className={styles.shelfBanner} role="region" aria-label="Copied section metadata">
      <div className={styles.shelfCopy}>
        <span className={styles.shelfKicker}>Copied metadata</span>
        <span className={styles.shelfValue}>
          {[
            clipboard.fromLabel,
            clipboard.expression || (clipboard.bars ? `${clipboard.bars} bars` : ''),
            timingLabel({
              ...clipboard,
              bpm: clipboard.bpm ?? null,
              meter: clipboard.meter ?? '',
              changes: clipboard.changes ?? [],
            }),
            clipboard.notes.trim(),
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </div>
      <div className={styles.shelfActions}>
        <button type="button" className={styles.shelfBtn} onClick={() => setClipboard(null)}>
          Done pasting
        </button>
      </div>
    </div>
  ) : undefined;

  return (
    <div className={`sheet-page ${styles.page}`} data-cut-page>
      {confirmation}
      {startingAgain && (
        <StartAgainSheet
          chart={chart}
          onChoose={(choice) => {
            setStampQueueIds([]);
            startAgain(choice);
          }}
          onClose={() => setStartingAgain(false)}
        />
      )}
      <header className="sheet-head">
        <div className="sheet-identity">
          <SongArt song={song} big />
          <div className="sheet-heading">
            <h1 className="sheet-title">{song.title}</h1>
            <p className="sheet-meta">{artistLabel(song.artist)} · Cut sections</p>
          </div>
        </div>
        <span className="sheet-status-meta">
          {timing.loadingTempo && (
            <>
              <TempoLoading />{' '}
            </>
          )}
          {[bpmLabel(chart.content, ''), chart.content.meter].filter(Boolean).join(' · ') ||
            pluralize(displayedRows.length, 'section')}
        </span>
        <span className="sr-only" role="status">
          {timing.loadingTempo ? 'Estimating tempo' : ''}
        </span>
      </header>

      <div className="sheet-scroll">
        <p className={styles.statusSr} role="status">
          {announcement}
        </p>
        {error && (
          <div className="sheet-error-banner">
            <ErrorMessage>{error}</ErrorMessage>
          </div>
        )}

        {!nextStampSection && (
          <TimingPrompt
            chart={chart}
            timing={timing}
            onApply={(review) => {
              let applied = false;
              const said = change((current) => {
                applied = applyTimingReview(current, review, song.duration);
              });
              if (applied) showToast(['Timing updated', said].filter(Boolean).join('. '));
              else showToast('Chart changed. Review timing again.', { tone: 'notice' });
            }}
          />
        )}
        {lineCount > 0 && (
          <div className={styles.introBar}>
            <p className={styles.introHint}>
              {nextStampSection
                ? `Tap between lines to place ${nextStampLabel}, or go freeform.`
                : 'Tap the space between any two lines to cut a section. Tap a header to edit.'}
            </p>
            {displayedRows.length > 0 && !nextStampSection && (
              <div className={styles.introActions}>
                <button
                  type="button"
                  className={styles.subtleChip}
                  onClick={() => setStartingAgain(true)}
                >
                  <RotateCcw size={13} aria-hidden="true" />
                  Start again
                </button>
              </div>
            )}
          </div>
        )}

        {lineCount === 0 && displayedRows.length === 0 ? (
          <div className={styles.emptyPageState}>
            <h2>Add lyrics to start cutting</h2>
            <p>
              Paste or write the song&apos;s lyrics, then tap between lines to slice out verses,
              choruses, and cues.
            </p>
            <div className="button-row">
              <Button kind="primary" onClick={() => setLyricsSheetOpen(true)}>
                <FileText size={16} aria-hidden="true" />
                Add lyrics
              </Button>
              <Button onClick={() => setInsertSheetOpen(true)}>
                <Plus size={16} aria-hidden="true" />
                Add section
              </Button>
            </div>
          </div>
        ) : (
          <div className={styles.canvas} aria-label="Lyrics cut canvas">
            <span className={styles.spine} aria-hidden="true" />
            {segments.map((segment) => {
              if (segment.kind === 'unassigned') {
                return (
                  <div
                    key={`unassigned-${segment.start}-${segment.end}`}
                    className={styles.unassignedBlock}
                  >
                    {displayedSections.length > 0 && (
                      <p className={styles.unassignedLabel}>Unassigned lyrics</p>
                    )}
                    <CutGapButton
                      lineIndex={segment.start}
                      label={
                        nextStampSection
                          ? `Place ${nextStampLabel} at line ${segment.start + 1}`
                          : `Start section at line ${segment.start + 1}`
                      }
                      stampLabel={nextStampSection ? `Place ${nextStampLabel}` : undefined}
                      stanzaBreak
                      onCut={() => handleGapTap(segment.start)}
                    />
                    <LyricSpan
                      lines={chart.source.lines}
                      start={segment.start}
                      end={segment.end}
                      pinnedLineSet={pinnedLineSet}
                      writtenCueLines={writtenCueLines}
                      stampLabel={nextStampSection ? `Place ${nextStampLabel}` : undefined}
                      onCut={handleGapTap}
                    />
                  </div>
                );
              }

              if (segment.kind === 'cue') {
                const { section } = segment;
                const highlight = sheetHighlight(section, prefs.defaultHighlights);
                const cueText = noteText(section);
                const movable = canMoveBoundary(displayedRows, chart.source, section.id);
                return (
                  <section
                    key={section.id}
                    className={styles.section}
                    data-highlight={highlight === 'none' ? undefined : highlight}
                    aria-label={cueText || 'Cue'}
                  >
                    <div className={styles.sectionHead} data-sticky-lock>
                      <button
                        type="button"
                        className={styles.cueSummary}
                        aria-label={`Edit cue: ${cueText || 'Cue'}`}
                        onClick={() => setEditingTarget({ id: section.id, field: 'notes' })}
                      >
                        <span className={styles.nodeSlot} aria-hidden="true">
                          <span className={styles.node} data-kind="cue" />
                        </span>
                        <span className={styles.cueTitle}>{cueText || 'Cue'}</span>
                      </button>
                      <div className={styles.headerActions}>
                        {(movable.up || movable.down) && (
                          <>
                            <button
                              type="button"
                              className={styles.headerIcon}
                              aria-label="Move cue up"
                              title="Move cue up"
                              disabled={!movable.up}
                              onClick={() => handleMoveBoundary(section.id, 'up', 'Cue')}
                            >
                              <ArrowUp size={15} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className={styles.headerIcon}
                              aria-label="Move cue down"
                              title="Move cue down"
                              disabled={!movable.down}
                              onClick={() => handleMoveBoundary(section.id, 'down', 'Cue')}
                            >
                              <ArrowDown size={15} aria-hidden="true" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className={styles.headerIcon}
                          aria-label="Remove cue"
                          title="Remove cue"
                          onClick={() => handleRemoveHeading(section.id, 'Cue', true)}
                        >
                          <RemoveHeadingIcon size={15} />
                        </button>
                      </div>
                    </div>
                  </section>
                );
              }

              const { section, index, start, end } = segment;
              const role = sheetDisplayRole(section.role);
              const highlight = sheetHighlight(section, prefs.defaultHighlights);
              const label =
                sheetLabel(section, displayedSections, prefs.sectionNumbering) ?? 'Section';
              const bars = barText(section);
              const notes = noteText(section);
              const timing = timingLabel(section, starts.get(section.id)?.runs[0]);
              const movable = canMoveBoundary(displayedRows, chart.source, section.id);
              const showMoveControls = index > 0 || movable.up || movable.down;
              const canRemoveHeading = index > 0 || displayedSections.length > 1 || start >= end;

              return (
                <section
                  key={section.id}
                  className={styles.section}
                  data-role={role}
                  data-highlight={highlight === 'none' ? undefined : highlight}
                  aria-label={label}
                >
                  <div className={styles.sectionHead} data-sticky-lock>
                    <div className={styles.sectionSummary}>
                      <span className={styles.summaryName}>
                        <button
                          type="button"
                          className={styles.summaryNameBtn}
                          aria-label={`Edit ${label} details`}
                          onClick={() => setEditingTarget({ id: section.id, field: 'type' })}
                        >
                          <span className={styles.nodeSlot} aria-hidden="true">
                            <span
                              className={styles.node}
                              data-kind={role === 'chorus' ? 'chorus' : 'section'}
                            />
                          </span>
                          <span className={styles.sectionName}>
                            <span>{label}</span>
                          </span>
                        </button>
                        {!section.locked && section.role !== 'unknown' && (
                          <span className={styles.autoTag}>auto</span>
                        )}
                      </span>
                      <button
                        type="button"
                        className={styles.barsBadge}
                        aria-label={bars ? `Edit ${label} bars: ${bars}` : `Set bars for ${label}`}
                        data-auto={section.barsAuto ? 'true' : undefined}
                        data-uncertain={
                          section.barsAuto && section.barsConfident === false ? 'true' : undefined
                        }
                        title={
                          section.barsAuto && section.barsConfident === false && bars
                            ? 'Estimated bar count — check against the recording'
                            : undefined
                        }
                        onClick={() => setEditingTarget({ id: section.id, field: 'bars' })}
                      >
                        {bars
                          ? section.barsAuto && section.barsConfident === false
                            ? `${bars}?`
                            : bars
                          : '—'}
                      </button>
                      <button
                        type="button"
                        className={`${styles.sectionNote} ${notes || timing ? '' : styles.sectionNotePlaceholder}`}
                        aria-label={
                          notes ? `Edit ${label} notes: ${notes}` : `Add note for ${label}`
                        }
                        onClick={() => setEditingTarget({ id: section.id, field: 'notes' })}
                      >
                        {[timing, notes].filter(Boolean).join(' · ') || 'Add note…'}
                      </button>
                    </div>

                    <div className={styles.headerActions}>
                      {clipboard && (
                        <button
                          type="button"
                          className={styles.pasteButton}
                          aria-label={`Paste metadata into ${label}`}
                          onClick={() => handlePaste(section.id, label)}
                        >
                          <ClipboardPaste size={13} aria-hidden="true" />
                          <span>Paste</span>
                        </button>
                      )}
                      {showMoveControls && (
                        <>
                          <button
                            type="button"
                            className={styles.headerIcon}
                            aria-label={`Move ${label} heading up`}
                            title="Move section up"
                            disabled={!movable.up}
                            onClick={() => handleMoveBoundary(section.id, 'up', label)}
                          >
                            <ArrowUp size={15} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className={styles.headerIcon}
                            aria-label={`Move ${label} heading down`}
                            title="Move section down"
                            disabled={!movable.down}
                            onClick={() => handleMoveBoundary(section.id, 'down', label)}
                          >
                            <ArrowDown size={15} aria-hidden="true" />
                          </button>
                        </>
                      )}
                      {canRemoveHeading && (
                        <button
                          type="button"
                          className={styles.headerIcon}
                          aria-label={`Remove ${label} heading`}
                          title="Remove section heading (merge lyrics with neighbour)"
                          onClick={() => handleRemoveHeading(section.id, label)}
                        >
                          <RemoveHeadingIcon size={15} />
                        </button>
                      )}
                    </div>
                  </div>

                  {start >= end ? (
                    <p className={styles.emptySectionNote}>No lyrics in this section</p>
                  ) : (
                    <div className={styles.linesList}>
                      <LyricSpan
                        lines={chart.source.lines}
                        start={start}
                        end={end}
                        pinnedLineSet={pinnedLineSet}
                        writtenCueLines={writtenCueLines}
                        stampLabel={nextStampSection ? `Place ${nextStampLabel}` : undefined}
                        onCut={handleGapTap}
                      />
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>

      <PillDock
        shelf={shelfContent}
        anchor={
          <PillAnchorButton label="Back to chart" onClick={() => router.replace(chartHref)}>
            <ChevronLeft size={20} aria-hidden="true" />
          </PillAnchorButton>
        }
        idle={
          <>
            <PillIconCell
              label="Undo"
              divided={false}
              tight
              disabled={!past.length}
              onClick={() => undo(false)}
            >
              <Undo2 size={17} aria-hidden="true" />
            </PillIconCell>
            <PillIconCell label="Redo" tight disabled={!future.length} onClick={() => undo(true)}>
              <Redo2 size={17} aria-hidden="true" />
            </PillIconCell>
            <PillCell
              kicker="Lyrics"
              value={lineCount ? 'Edit' : '+ Add'}
              flex
              onClick={() => setLyricsSheetOpen(true)}
            />
            <PillCell
              kicker="Section"
              value="+ Add"
              divided={false}
              onClick={() => {
                setInsertAt('auto');
                setInsertSheetOpen(true);
              }}
            />
            <PillHeroButton onClick={() => router.replace(chartHref)}>Done</PillHeroButton>
          </>
        }
      />

      {editingSection && editingTarget && (
        <ChartMusic value={chartMusic}>
          <SectionEditSheet
            section={editingSection}
            sections={displayedRows}
            songBpm={chart.content.bpm}
            duration={song.duration}
            source={chart.source}
            meter={chart.content.meter}
            tempoUnit={chart.content.tempoUnit}
            initialField={editingTarget.field}
            subtitle={editingSubtitle}
            allowCue
            walk={{
              ids: displayedRows
                .filter((row) => !row.cue || row.id === editingSection.id)
                .map((row) => row.id),
              onGo: (id) => setEditingTarget({ id, field: editingTarget.field }),
            }}
            arrange={arrange}
            heading={{
              ...canMoveBoundary(displayedRows, chart.source, editingSection.id),
              onMove: (direction) =>
                handleMoveBoundary(editingSection.id, direction, editingSectionLabel),
            }}
            onCopy={
              !editingSection.cue ? (draft) => handleCopy(editingSection.id, draft) : undefined
            }
            onSave={(draft) => handleSaveSectionMeta(editingSection.id, draft)}
            onClose={() => setEditingTarget(null)}
          />
        </ChartMusic>
      )}

      {lyricsSheetOpen && (
        <EditLyricsSheet
          initialRaw={
            plainLyrics(chart.source.raw) || chart.source.lines.map((line) => line.text).join('\n')
          }
          onSave={handleSaveLyrics}
          onClose={() => setLyricsSheetOpen(false)}
        />
      )}

      {insertSheetOpen && (
        <PillSheet
          sheetRef={insertSheetRef}
          title="Add section or cue"
          subtitle="Adds a lyric-free section or cue to your timeline"
          onClose={() => setInsertSheetOpen(false)}
          closeLabel="Cancel"
        >
          {displayedRows.length > 0 && (
            <div className={styles.insertPosRow}>
              <label className={styles.insertPosLabel} htmlFor="cut-insert-position">
                Position
              </label>
              <select
                id="cut-insert-position"
                className={styles.insertPosSelect}
                value={String(insertAt)}
                onChange={(event) => {
                  const val = event.target.value;
                  setInsertAt(val === 'auto' ? 'auto' : Number(val));
                }}
              >
                <option value="auto">Automatic (start for Intro, end otherwise)</option>
                <option value="0">At start</option>
                {displayedRows.map((row, idx) => {
                  const rowName = row.cue
                    ? `Cue: ${noteText(row) || 'Cue'}`
                    : (sheetLabel(row, displayedSections, prefs.sectionNumbering) ?? 'Section');
                  return (
                    <option key={row.id} value={String(idx + 1)}>
                      After {rowName}
                    </option>
                  );
                })}
              </select>
            </div>
          )}
          <div className={styles.chipGrid}>
            {SHEET_ROLES.map(([role, text]) => (
              <button
                key={role}
                type="button"
                className={styles.choiceChip}
                style={{ '--chip-tone': ROLE_TONES[role] } as CSSProperties}
                onClick={() => handleInsertRow(role)}
              >
                {text}
              </button>
            ))}
            <button
              type="button"
              className={styles.choiceChip}
              style={{ '--chip-tone': ROLE_TONES.unknown } as CSSProperties}
              onClick={() => handleInsertRow('unknown')}
            >
              Section
            </button>
            <button
              type="button"
              className={styles.choiceChip}
              style={{ '--chip-tone': '#ec8da6' } as CSSProperties}
              onClick={() => handleInsertRow('cue')}
            >
              Cue
            </button>
          </div>
        </PillSheet>
      )}
    </div>
  );
}

function LyricSpan({
  lines,
  start,
  end,
  pinnedLineSet,
  writtenCueLines,
  stampLabel,
  onCut,
}: {
  lines: Chart['source']['lines'];
  start: number;
  end: number;
  pinnedLineSet: Set<number>;
  writtenCueLines: Map<number, LyricCue[]>;
  stampLabel?: string;
  onCut: (lineIndex: number) => void;
}) {
  const nodes = [];
  for (let i = start; i < end; i++) {
    const line = lines[i];
    if (!line) continue;
    const isPinned = pinnedLineSet.has(i);
    const lineCues = writtenCueLines.get(i);
    nodes.push(
      <Fragment key={line.id}>
        <div className={styles.lyricRow}>
          <span className={styles.lineNumSlot} aria-hidden="true">
            <span className={styles.lineNumMask}>{i + 1}</span>
          </span>
          <span className={styles.lyricText}>{line.text}</span>
          {(isPinned || lineCues?.length) && (
            <span className={styles.rowBadges}>
              {isPinned && (
                <span className={styles.pinBadge} title="Pinned line">
                  <Pin size={11} aria-hidden="true" />
                  Pinned
                </span>
              )}
              {lineCues?.map((cue, idx) => (
                <span
                  key={`${cue.placement}-${idx}`}
                  className={styles.writtenCueBadge}
                  data-placement={cue.placement === 'end' ? 'end' : 'between'}
                  title={cue.text}
                >
                  <span className={styles.writtenCueMarker} aria-hidden="true">
                    {cue.placement === 'end' ? '└' : '◆'}
                  </span>
                  <span className={styles.writtenCueText}>{cue.text}</span>
                </span>
              ))}
            </span>
          )}
        </div>
        {i < end - 1 && (
          <CutGapButton
            lineIndex={i + 1}
            label={stampLabel ? `${stampLabel} after line ${i + 1}` : `Cut after line ${i + 1}`}
            stampLabel={stampLabel}
            stanzaBreak={lines[i + 1]?.stanza !== line.stanza}
            onCut={() => onCut(i + 1)}
          />
        )}
      </Fragment>,
    );
  }
  return <>{nodes}</>;
}

function CutGapButton({
  lineIndex,
  label,
  stampLabel,
  stanzaBreak,
  onCut,
}: {
  lineIndex: number;
  label: string;
  stampLabel?: string;
  stanzaBreak: boolean;
  onCut: () => void;
}) {
  return (
    <button
      type="button"
      className={styles.cutGap}
      data-cut-at={lineIndex}
      data-stanza-break={stanzaBreak ? 'true' : undefined}
      data-stamp={stampLabel ? 'true' : undefined}
      aria-label={label}
      onClick={onCut}
    >
      <span className={styles.cutGapIcon} aria-hidden="true">
        <Scissors size={12} />
      </span>
      <span className={styles.cutGapLine} aria-hidden="true">
        {stampLabel && <span className={styles.cutGapLabel}>{stampLabel}</span>}
      </span>
    </button>
  );
}
