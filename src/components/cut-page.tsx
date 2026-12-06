'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  ClipboardPaste,
  Copy,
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
  clearAllCuts,
  copySectionMetadata,
  cutAtLine,
  cutSections,
  ensureCutRanges,
  extractCueLines,
  insertEmptyCutSection,
  moveBoundary,
  pasteSectionMetadata,
  remapLyricsAndCues,
  removeSectionHeading,
  syncChartRanges,
  type SectionMetadataClipboard,
} from '@/lib/cut';
import { artistLabel, bpmLabel, pluralize } from '@/lib/format';
import { plainLyrics } from '@/lib/lyrics';
import {
  now,
  roleLabel,
  setSectionCustomTitle,
  type Chart,
  type Role,
  type Section,
  type Song,
} from '@/lib/model';
import { attachLyricTiming, parseLyrics, recalculateSectionRoles } from '@/lib/sectioning';
import {
  applyBarText,
  applyNoteText,
  applySheetRole,
  barText,
  isUncertainBars,
  noteText,
  SHEET_ROLES,
  sheetDisplayRole,
  sheetHighlight,
  sheetLabel,
} from '@/lib/sheet';
import { isUntouchedLyricStart } from '@/lib/slicing-state';
import { PillAnchorButton, PillCell, PillDock, PillHeroButton, PillIconCell } from './pill-dock';
import { usePreferences } from './preferences';
import { SongArt } from './song-art';
import { useToast } from './toast';
import { Button, ErrorMessage, PillSheet } from './ui';
import { useAutoBpm } from './audio';
import { useWorkspace } from './workspace';
import styles from './cut-page.module.css';

const BAR_PRESETS = ['4', '8', '12', '16', '24', '32'] as const;

const ROLE_TONES: Record<Role, string> = {
  intro: 'var(--role-intro)',
  're-intro': 'var(--role-intro)',
  verse: 'var(--role-verse)',
  'pre-chorus': 'var(--role-pre-chorus)',
  chorus: 'var(--role-chorus)',
  'post-chorus': 'var(--role-post-chorus)',
  bridge: 'var(--role-bridge)',
  breakdown: 'var(--role-breakdown)',
  instrumental: 'var(--role-instrumental)',
  solo: 'var(--role-solo)',
  outro: 'var(--role-outro)',
  unknown: 'var(--muted)',
  custom: 'var(--text)',
};

const EMPTY_SECTION_ROLES: readonly [Role, string][] = [
  ['intro', 'Intro'],
  ['instrumental', 'Instrumental'],
  ['solo', 'Solo'],
  ['breakdown', 'Breakdown'],
  ['outro', 'Outro'],
  ['unknown', 'Section'],
];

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

export function CutPage({ chart, song }: { chart: Chart; song: Song }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { editChart, mutate } = useWorkspace();
  const { prefs } = usePreferences();
  const { showToast, dismissToast } = useToast();
  const recalcToastIdRef = useRef<number | null>(null);
  useAutoBpm(song, chart, true);

  const fromQuick = searchParams.get('from') === 'quick';
  const [past, setPast] = useState<Chart[]>([]);
  const [future, setFuture] = useState<Chart[]>([]);
  const [clipboard, setClipboard] = useState<SectionMetadataClipboard | null>(null);
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [lyricsSheetOpen, setLyricsSheetOpen] = useState(false);
  const [insertSheetOpen, setInsertSheetOpen] = useState(false);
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
  const liveSections = useMemo(
    () => cutSections(chart.content.sections).filter((section) => !activeStampSet.has(section.id)),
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
  const displayedSections = useMemo(
    () => (isUntouched ? [] : liveSections),
    [isUntouched, liveSections],
  );
  const segments = useMemo(
    () => buildCutSegments(displayedSections, chart.source),
    [chart.source, displayedSections],
  );
  const cueLineSet = useMemo(() => new Set(extractCueLines(chart)), [chart]);

  const clearRecalcToast = useCallback(() => {
    if (recalcToastIdRef.current !== null) {
      dismissToast(recalcToastIdRef.current);
      recalcToastIdRef.current = null;
    }
  }, [dismissToast]);

  useEffect(() => clearRecalcToast, [clearRecalcToast]);

  const change = useCallback(
    (fn: (current: Chart) => void, remember = true) => {
      clearRecalcToast();
      editChart(chart.id, (current) => {
        if (remember) {
          const snapshot = structuredClone(current);
          setPast((history) => [...history.slice(-29), snapshot]);
          setFuture([]);
        }
        fn(current);
        current.reviewed = true;
      });
    },
    [chart.id, clearRecalcToast, editChart],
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
      mutate((lib) => {
        lib.charts = lib.charts.map((item) =>
          item.id === chart.id ? { ...previous, updatedAt: now() } : item,
        );
      });
      setAnnouncement(redo ? 'Redid change.' : 'Undid last change.');
    },
    [chart, clearRecalcToast, future, mutate, past],
  );

  const undoRef = useRef(undo);
  useEffect(() => {
    undoRef.current = undo;
  }, [undo]);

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
      // Compute live placed sections (excluding still-queued items and target).
      const placed = cutSections(current.content.sections).filter(
        (item) => item.id !== sectionId && !remainingSet.has(item.id),
      );
      ensureCutRanges(current);
      const max = current.source.lines.length;

      if (lineIndex === null) {
        const lastPlaced = placed.at(-1);
        const anchor = lastPlaced?.lyricRange?.end ?? 0;
        target.lyricRange = { start: anchor, end: anchor };
      } else {
        // Place target starting at lineIndex; split a placed section if inside it, else take until next placed start.
        const containing = placed.find(
          (item) =>
            item.lyricRange && item.lyricRange.start < lineIndex && lineIndex < item.lyricRange.end,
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

      // Reorder target into chronological order among placed sections, keeping queued items at the end.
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

  function handleRemoveHeading(sectionId: string, label: string) {
    change((current) => {
      removeSectionHeading(current, sectionId);
    });
    setAnnouncement(`Removed ${label}; lyrics merged into neighbouring section.`);
    showToast(`Removed ${label}`);
  }

  function handleMoveBoundary(sectionId: string, direction: 'up' | 'down', label: string) {
    change((current) => {
      moveBoundary(current, sectionId, direction);
    });
    setAnnouncement(
      direction === 'up'
        ? `Moved ${label} heading up one line.`
        : `Moved ${label} heading down one line.`,
    );
  }

  function handleCopy(section: Section, label: string) {
    setClipboard(copySectionMetadata(section, label));
    showToast(`Copied ${label} — tap Paste on any section`);
  }

  function handlePaste(sectionId: string, label: string) {
    if (!clipboard) return;
    change((current) => {
      const target = current.content.sections.find((item) => item.id === sectionId);
      if (target) pasteSectionMetadata(target, clipboard);
    });
    showToast(`Pasted metadata into ${label}`);
  }

  function handleStartFresh() {
    setStampQueueIds([]);
    change((current) => {
      clearAllCuts(current);
    });
    showToast('Cleared cuts — tap between lines to cut');
  }

  function handleSaveSectionMeta(
    sectionId: string,
    draft: {
      role: Role;
      roleTouched: boolean;
      customTitle: string;
      useCustomTitle: boolean;
      barsText: string;
      barsConfirmed: boolean;
      notes: string;
    },
  ) {
    let updatedCount = 0;
    clearRecalcToast();
    editChart(chart.id, (current) => {
      const target = current.content.sections.find((item) => item.id === sectionId);
      if (!target) return;
      const beforeUserEdit = structuredClone(current);
      const roleChanged = draft.role !== target.role;
      if (roleChanged || draft.roleTouched) {
        applySheetRole(target, draft.role);
      }
      if (draft.useCustomTitle && draft.customTitle.trim()) {
        setSectionCustomTitle(target, draft.customTitle.trim());
        target.locked = true;
      } else if (roleChanged || draft.roleTouched || target.titleMode === 'custom') {
        target.titleMode = 'auto';
      }
      if (draft.barsText.trim() !== barText(target) || draft.barsConfirmed) {
        applyBarText(target, draft.barsText);
        target.barsAuto = false;
        target.barsConfident = undefined;
      }
      applyNoteText(target, draft.notes);
      current.reviewed = true;

      const snapshots: Chart[] = [beforeUserEdit];
      if (roleChanged || draft.roleTouched) {
        syncChartRanges(current);
        const afterUserEdit = structuredClone(current);
        const result = recalculateSectionRoles(current.content.sections, target.id);
        updatedCount = result.updatedIds.length;
        if (updatedCount > 0) snapshots.push(afterUserEdit);
      }

      setPast((history) => [...history, ...snapshots].slice(-30));
      setFuture([]);
    });
    setEditingSectionId(null);
    if (updatedCount > 0) {
      const summary = `Updated ${pluralize(updatedCount, 'other section')}`;
      setAnnouncement(`${summary}. Undo available.`);
      recalcToastIdRef.current = showToast(summary, {
        action: {
          label: 'Undo',
          onClick: () => undoRef.current(false),
        },
      });
    } else {
      setAnnouncement('Section updated.');
    }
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
      change((current) => {
        remapLyricsAndCues(current, parsed);
      });
      setLyricsSheetOpen(false);
      setError('');
      showToast('Lyrics updated · cuts and cues preserved');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Those lyrics could not be saved.');
    }
  }

  function handleInsertEmpty(role: Role) {
    change((current) => {
      if (isUntouchedLyricStart(current)) clearAllCuts(current);
      const atIndex = role === 'intro' ? 0 : undefined;
      insertEmptyCutSection(current, { role, atIndex });
    });
    setInsertSheetOpen(false);
    showToast(`Added ${roleLabel(role)}`);
  }

  const chartHref = `/charts/${chart.id}/edit`;
  const editingSection = editingSectionId
    ? chart.content.sections.find((item) => item.id === editingSectionId)
    : undefined;
  const editingSectionLabel = editingSection
    ? (sheetLabel(editingSection, displayedSections, prefs.sectionNumbering) ?? 'Section')
    : 'Section';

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
      <header className="sheet-head">
        <div className="sheet-identity">
          <SongArt song={song} big />
          <div className="sheet-heading">
            <h1 className="sheet-title">{song.title}</h1>
            <p className="sheet-meta">{artistLabel(song.artist)} · Cut sections</p>
          </div>
        </div>
        <span className="sheet-status-meta">
          {[chart.content.bpm ? bpmLabel(chart.content.bpm) : '', chart.content.meter]
            .filter(Boolean)
            .join(' · ') || pluralize(displayedSections.length, 'section')}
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

        {lineCount > 0 && (
          <div className={styles.introBar}>
            <p className={styles.introHint}>
              {nextStampSection
                ? `Tap between lines to place ${nextStampLabel}, or go freeform.`
                : 'Tap the space between any two lines to cut a section. Tap a header to edit.'}
            </p>
            {displayedSections.length > 0 && !nextStampSection && (
              <div className={styles.introActions}>
                <button type="button" className={styles.subtleChip} onClick={handleStartFresh}>
                  <RotateCcw size={13} aria-hidden="true" />
                  Start fresh
                </button>
              </div>
            )}
          </div>
        )}

        {lineCount === 0 && displayedSections.length === 0 ? (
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
                Add empty section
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
                      cueLineSet={cueLineSet}
                      stampLabel={nextStampSection ? `Place ${nextStampLabel}` : undefined}
                      onCut={handleGapTap}
                    />
                  </div>
                );
              }

              const { section, index, start, end } = segment;
              const role = sheetDisplayRole(section.role);
              const highlight = sheetHighlight(section, prefs.defaultHighlights);
              const label =
                sheetLabel(section, displayedSections, prefs.sectionNumbering) ?? 'Section';
              const bars = barText(section);
              const notes = noteText(section);
              const movable = canMoveBoundary(displayedSections, chart.source, section.id);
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
                    <button
                      type="button"
                      className={styles.sectionSummary}
                      aria-label={`Edit ${label} details`}
                      onClick={() => setEditingSectionId(section.id)}
                    >
                      <span className={styles.nodeSlot} aria-hidden="true">
                        <span
                          className={styles.node}
                          data-kind={role === 'chorus' ? 'chorus' : 'section'}
                        />
                      </span>
                      <span className={styles.sectionName}>
                        <span>{label}</span>
                        {!section.locked && section.role !== 'unknown' && (
                          <span className={styles.autoTag}>auto</span>
                        )}
                      </span>
                      <span
                        className={styles.barsBadge}
                        data-auto={section.barsAuto ? 'true' : undefined}
                        data-uncertain={
                          section.barsAuto && section.barsConfident === false ? 'true' : undefined
                        }
                        title={
                          section.barsAuto && section.barsConfident === false && bars
                            ? 'Estimated bar count — check against the recording'
                            : undefined
                        }
                      >
                        {bars
                          ? section.barsAuto && section.barsConfident === false
                            ? `${bars}?`
                            : bars
                          : '—'}
                      </span>
                      <span
                        className={`${styles.sectionNote} ${!notes ? styles.sectionNotePlaceholder : ''}`}
                      >
                        {notes || 'Add note…'}
                      </span>
                    </button>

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
                      {index > 0 && (
                        <>
                          <button
                            type="button"
                            className={styles.headerIcon}
                            aria-label={`Move ${label} heading up`}
                            title="Move section heading up one line"
                            disabled={!movable.up}
                            onClick={() => handleMoveBoundary(section.id, 'up', label)}
                          >
                            <ArrowUp size={15} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className={styles.headerIcon}
                            aria-label={`Move ${label} heading down`}
                            title="Move section heading down one line"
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
                        cueLineSet={cueLineSet}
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
              value={lineCount ? `${lineCount} lines` : 'Add lyrics'}
              flex
              onClick={() => setLyricsSheetOpen(true)}
            />
            <PillCell
              kicker="Section"
              value="+ Empty"
              divided={false}
              onClick={() => setInsertSheetOpen(true)}
            />
            <PillHeroButton onClick={() => router.replace(chartHref)}>Done</PillHeroButton>
          </>
        }
      />

      {editingSection && (
        <SectionMetaSheet
          key={editingSection.id}
          section={editingSection}
          label={editingSectionLabel}
          onCopy={() => {
            handleCopy(editingSection, editingSectionLabel);
            setEditingSectionId(null);
          }}
          onSave={(draft) => handleSaveSectionMeta(editingSection.id, draft)}
          onClose={() => setEditingSectionId(null)}
        />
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
          title="Add lyric-free section"
          subtitle="Adds a section without lyrics to your timeline"
          onClose={() => setInsertSheetOpen(false)}
          closeLabel="Cancel"
        >
          <div className={styles.chipGrid}>
            {EMPTY_SECTION_ROLES.map(([role, text]) => (
              <button
                key={role}
                type="button"
                className={styles.choiceChip}
                style={{ '--chip-tone': ROLE_TONES[role] } as CSSProperties}
                onClick={() => handleInsertEmpty(role)}
              >
                {text}
              </button>
            ))}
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
  cueLineSet,
  stampLabel,
  onCut,
}: {
  lines: Chart['source']['lines'];
  start: number;
  end: number;
  cueLineSet: Set<number>;
  stampLabel?: string;
  onCut: (lineIndex: number) => void;
}) {
  const nodes = [];
  for (let i = start; i < end; i++) {
    const line = lines[i];
    if (!line) continue;
    const hasCue = cueLineSet.has(i);
    nodes.push(
      <Fragment key={line.id}>
        <div className={styles.lyricRow}>
          <span className={styles.lineNumSlot} aria-hidden="true">
            <span className={styles.lineNumMask}>{i + 1}</span>
          </span>
          <span className={styles.lyricText}>{line.text}</span>
          {hasCue && (
            <span className={styles.cueBadge} title="Pinned cue">
              <Pin size={11} aria-hidden="true" />
              Cue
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

/** 3B shorter PillSheet editor carrying strictly section type, bars, and notes. */
function SectionMetaSheet({
  section,
  label,
  onCopy,
  onSave,
  onClose,
}: {
  section: Section;
  label: string;
  onCopy: () => void;
  onSave: (draft: {
    role: Role;
    roleTouched: boolean;
    customTitle: string;
    useCustomTitle: boolean;
    barsText: string;
    barsConfirmed: boolean;
    notes: string;
  }) => void;
  onClose: () => void;
}) {
  const formId = useId();
  const [role, setRole] = useState<Role>(section.role);
  const [roleTouched, setRoleTouched] = useState(false);
  const [useCustomTitle, setUseCustomTitle] = useState(
    section.titleMode === 'custom' && Boolean(section.name.trim()),
  );
  const [customTitle, setCustomTitle] = useState(
    section.titleMode === 'custom' ? section.name : '',
  );
  const [barsText, setBarsText] = useState(barText(section));
  const [barsConfirmed, setBarsConfirmed] = useState(false);
  const [notes, setNotes] = useState(noteText(section));
  const initialBars = barText(section);
  const showConfirmChip =
    isUncertainBars(section) && !barsConfirmed && barsText.trim() === initialBars;

  const rangeSubtitle =
    section.lyricRange && section.lyricRange.end > section.lyricRange.start
      ? `Lines ${section.lyricRange.start + 1}–${section.lyricRange.end}`
      : 'No lyrics';

  return (
    <PillSheet
      title={label}
      subtitle={rangeSubtitle}
      onClose={onClose}
      closeLabel="Cancel"
      actions={
        <>
          <button
            type="button"
            className={styles.sheetCopyBtn}
            aria-label={`Copy ${label} metadata`}
            onClick={onCopy}
          >
            <Copy size={14} aria-hidden="true" />
            <span>Copy</span>
          </button>
          <PillHeroButton type="submit" form={formId}>
            Save
          </PillHeroButton>
        </>
      }
    >
      <form
        id={formId}
        className={styles.sheetForm}
        onSubmit={(event) => {
          event.preventDefault();
          onSave({
            role,
            roleTouched,
            customTitle,
            useCustomTitle,
            barsText,
            barsConfirmed,
            notes,
          });
        }}
      >
        <div className={styles.sheetFieldGroup} data-field-group>
          <p className={styles.sheetFieldLabel} id={`${formId}-role`}>
            Section type
          </p>
          <div className={styles.chipGrid} role="group" aria-labelledby={`${formId}-role`}>
            <button
              type="button"
              className={styles.choiceChip}
              style={{ '--chip-tone': ROLE_TONES.unknown } as CSSProperties}
              aria-pressed={!useCustomTitle && role === 'unknown'}
              onClick={() => {
                setRole('unknown');
                setRoleTouched(true);
                setUseCustomTitle(false);
              }}
            >
              Section
            </button>
            {SHEET_ROLES.map(([value, text]) => (
              <button
                key={value}
                type="button"
                className={styles.choiceChip}
                style={{ '--chip-tone': ROLE_TONES[value] } as CSSProperties}
                aria-pressed={!useCustomTitle && role === value}
                onClick={() => {
                  setRole(value);
                  setRoleTouched(true);
                  setUseCustomTitle(false);
                }}
              >
                {text}
              </button>
            ))}
            <button
              type="button"
              className={styles.choiceChip}
              style={{ '--chip-tone': 'var(--text)' } as CSSProperties}
              aria-pressed={useCustomTitle}
              onClick={() => setUseCustomTitle((open) => !open)}
            >
              Custom title…
            </button>
          </div>
          {useCustomTitle && (
            <input
              className={styles.customTitleInput}
              aria-label="Custom section title"
              placeholder="e.g. Drum break"
              value={customTitle}
              maxLength={300}
              onChange={(event) => setCustomTitle(event.target.value)}
            />
          )}
        </div>

        <div className={styles.sheetFieldGroup} data-field-group>
          <p className={styles.sheetFieldLabel} id={`${formId}-bars`}>
            Bars
          </p>
          <div className={styles.barsRow} role="group" aria-labelledby={`${formId}-bars`}>
            {showConfirmChip && (
              <button
                type="button"
                className={`${styles.choiceChip} ${styles.confirmBarsChip}`}
                onClick={() => setBarsConfirmed(true)}
              >
                <Check size={13} aria-hidden="true" />
                <span>Confirm {initialBars}</span>
              </button>
            )}
            {BAR_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={styles.choiceChip}
                aria-pressed={barsText === preset}
                onClick={() => setBarsText(preset)}
              >
                {preset}
              </button>
            ))}
            <button
              type="button"
              className={styles.choiceChip}
              aria-pressed={barsText === ''}
              onClick={() => setBarsText('')}
            >
              Unset
            </button>
            <input
              className={styles.barsCustomInput}
              aria-label="Bar count or expression"
              placeholder="Other"
              value={barsText}
              maxLength={400}
              onChange={(event) => setBarsText(event.target.value)}
            />
          </div>
        </div>

        <div className={styles.sheetFieldGroup} data-field-group>
          <label className={styles.sheetFieldLabel} htmlFor={`${formId}-notes`}>
            Section notes
          </label>
          <textarea
            id={`${formId}-notes`}
            className={styles.noteTextarea}
            rows={2}
            value={notes}
            maxLength={10_000}
            placeholder="e.g. Cross-stick, open hats on bar 5"
            onChange={(event) => setNotes(event.target.value)}
          />
        </div>
      </form>
    </PillSheet>
  );
}

/** Whole-song lyrics editor inside a PillSheet, preserving cuts & cues via fuzzy line remapping. */
function EditLyricsSheet({
  initialRaw,
  onSave,
  onClose,
}: {
  initialRaw: string;
  onSave: (raw: string) => void;
  onClose: () => void;
}) {
  const formId = useId();
  const [draft, setDraft] = useState(initialRaw);

  return (
    <PillSheet
      title="Edit lyrics"
      subtitle="Cuts and pinned cues remap automatically"
      size="tall"
      onClose={onClose}
      closeLabel="Cancel"
      initialFocus="textarea"
      actions={
        <PillHeroButton type="submit" form={formId}>
          Save lyrics
        </PillHeroButton>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          onSave(draft);
        }}
      >
        <p className={styles.lyricsHint}>
          Leave a blank line between stanzas to make natural cut points easier to spot.
        </p>
        <textarea
          className={styles.lyricsTextarea}
          aria-label="Song lyrics"
          placeholder="Paste or type song lyrics here…"
          value={draft}
          maxLength={60_000}
          onChange={(event) => setDraft(event.target.value)}
        />
      </form>
    </PillSheet>
  );
}
