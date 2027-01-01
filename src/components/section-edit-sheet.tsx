'use client';

import {
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type SetStateAction,
} from 'react';
import { flushSync } from 'react-dom';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileText,
  Minus,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import type { LyricSource, Role, Section } from '@/lib/model';
import {
  SHEET_ROLES,
  applyDraftBars,
  barText,
  estimateChanges,
  isUncertainBars,
  noteText,
  sectionDoubt,
  sectionTimingDraft,
  sheetDisplayRole,
  sheetHighlight,
  sheetLabel,
  stripFermataFields,
  type Highlight,
  type SectionDoubt,
  timingLabel,
  type SectionTimingDraft,
  type SectionEditDraft,
} from '@/lib/sheet';
import { pluralize } from '@/lib/format';
import { canAutoUpdateBars, computeSectionBarSuggestions, timingWindow } from '@/lib/bar-detection';
import { barMeters, sectionStart } from '@/lib/section-tempo';
import { fermataContext } from '@/lib/play-follow';
import { parseBarCount, sectionBars } from '@/lib/bar-count';
import { carryDraft, type Carried } from '@/lib/score-moves';
import { nextTempo, tempoText, type TempoUnit } from '@/lib/tempo-unit';
import {
  SectionTiming,
  type MediaTimePick,
  type TimingLabel,
  type TimingPreview,
} from './section-timing';
import timingStyles from './tempo-controls.module.css';
import { cueLabel, sheetsDraft, type SheetsDraft } from '@/lib/drums';
import { playedTempo } from '@/lib/playback/chart-tempo';
import { pendingReuse, type ReuseChoices } from '@/lib/score-reuse';
import { HoldChart, SheetAttachments, useHoldChart, usePendingDiscard } from './sheet-music';
import { DUR_MED, MOTION_EASE, prefersReducedMotion, SAVE_FLASH_MS } from '@/lib/motion';
import { useDiscardGuard } from './discard-guard';
import { SectionBars, type BarTool } from './section-bars';
import { changesTiming } from './section-meter';
import { SectionArrange, type HeadingMove } from './section-arrange';
import type { Arrange, ArrangeAction } from './use-arrange';
import { useWorkspaceActions } from './workspace';
import { usePreferences } from './preferences';
import { PillHeroButton } from './pill-dock';
import { focusInPlace } from './use-visual-viewport';
import { PillSheet, Switch, type PillSheetHandle } from './ui';
import { ExpandToggle } from './expand-toggle';
import styles from './section-edit-sheet.module.css';

const BAR_PRESETS = ['1', '2', '4', '6', '8', '12', '16', '24', '32'] as const;
const DOUBTS: Record<SectionDoubt, string> = {
  bars: 'Bars are an estimate',
  missing: 'No bar count yet',
  name: 'Not named yet',
};

export type SectionEditField = 'type' | 'bars' | 'notes';

/** The sections this sheet can step through without closing, in order. */
export type SectionWalk = {
  ids: readonly string[];
  onGo: (id: string) => void;
  /** The Check sections pass: the main button confirms what is shown, then moves on. */
  checking?: boolean;
};

/** Everything the sheet can change about one section, as it stands before Save. */
function sectionDraft(section: Section) {
  const custom = section.titleMode === 'custom';
  return {
    id: section.id,
    timing: undefined as SectionTimingDraft | undefined,
    role: section.role,
    roleTouched: false,
    isCue: Boolean(section.cue),
    useCustomTitle: !section.cue && custom && Boolean(section.name.trim()),
    customTitle: custom ? section.name : '',
    manualBars: barText(section),
    restoreEstimate: false,
    barsConfirmed: false,
    // With a timing change staged, any edit to the count, even back to what it was,
    // keeps it rather than letting it follow.
    barsTouched: false,
    music: sheetsDraft(section.sheets),
    carried: { bars: sectionBars(section), automatic: false, scores: {} } as Carried,
    /** Other sections to give this section's scores to, or take them from. */
    reuse: {} as ReuseChoices,
    notes: noteText(section),
    highlight: section.highlight as Highlight | undefined,
    highlightTouched: false,
    /** Estimates elsewhere that this edit would change. Offered, never applied unasked. */
    updates: new Set<string>() as ReadonlySet<string>,
    /** True when the fermata timestamp was picked or captured against the active recording. */
    fermataOnRecording: false,
  };
}
export type SectionSheetDraft = ReturnType<typeof sectionDraft>;
type Draft = SectionSheetDraft;

export type SheetMediaTimePick = Omit<MediaTimePick, 'onPick'> & {
  onPick: (opts: {
    label: string;
    initialTime: number;
    timing: SectionTimingDraft;
    draft: SectionSheetDraft;
  }) => void;
};
/** What the drummer has entered, leaving out what only tracks how. */
const entered = ({ music, ...draft }: Draft, reused: readonly string[] = []) =>
  JSON.stringify([
    draft.timing,
    draft.role,
    draft.isCue,
    draft.useCustomTitle && draft.customTitle.trim(),
    draft.manualBars.trim(),
    draft.restoreEstimate,
    draft.barsConfirmed,
    music.sheets,
    reused,
    draft.notes.trim(),
    draft.highlight,
    [...draft.updates],
  ]);

/** Centre a rail's chosen chip without scrolling the sheet away from Bars or Notes. */
function centreActive(rail: HTMLElement | null) {
  const active = rail?.querySelector<HTMLElement>('[aria-pressed="true"]');
  if (!rail || !active) return;
  const rect = active.getBoundingClientRect();
  rail.scrollLeft +=
    rect.left - rail.getBoundingClientRect().left + (rect.width - rail.clientWidth) / 2;
}

export const ROLE_TONES: Record<Role, string> = {
  intro: 'var(--role-intro, #abbbb1)',
  're-intro': 'var(--role-intro, #abbbb1)',
  verse: 'var(--role-verse, #a9c5b8)',
  'pre-chorus': 'var(--role-pre-chorus, #c5b8ab)',
  chorus: 'var(--role-chorus, #b997e8)',
  'post-chorus': 'var(--role-post-chorus, #c5b8ab)',
  bridge: 'var(--role-bridge, #d6c29b)',
  breakdown: 'var(--role-breakdown, #d6c29b)',
  instrumental: 'var(--role-instrumental, #abbbb1)',
  solo: 'var(--role-solo, #abbbb1)',
  outro: 'var(--role-outro, #abbbb1)',
  unknown: 'var(--muted)',
  custom: 'var(--text)',
};

const HIGHLIGHT_OPTIONS: readonly { value: Highlight; label: string; color: string }[] = [
  { value: 'none', label: 'Off', color: '#8d8d96' },
  { value: 'purple', label: 'Orchid', color: '#b997e8' },
  { value: 'amber', label: 'Amber', color: '#e2bb75' },
  { value: 'crimson', label: 'Crimson', color: '#ec8da6' },
];

/**
 * Unified Living Pill quick-edit sheet for section type, bars, notes, and highlight.
 * Shared across the non-gig Chart View (in-place edits) and the Cut Page.
 */
export function SectionEditSheet({
  section,
  sections,
  songBpm = null,
  duration,
  source,
  meter = '4/4',
  tempoUnit,
  initialField = 'type',
  initialPage = 'section',
  initialDraft,
  mediaPick,
  subtitle,
  allowCue = true,
  walk,
  arrange,
  heading,
  onSave,
  onClose,
  onCopy,
  onEditLyrics,
}: {
  section: Section;
  sections: readonly Section[];
  meter?: string;
  tempoUnit?: TempoUnit;
  songBpm?: number | null;
  duration?: number | null;
  source?: LyricSource;
  initialField?: SectionEditField;
  /** Optional starting subpage (used when returning from picking a fermata timestamp in media). */
  initialPage?: 'section' | 'timing' | 'bars';
  /** Optional unsaved sheet draft carried across a media timestamp-pick hand-off. */
  initialDraft?: SectionSheetDraft;
  /** Active reference recording bridge for picking or capturing a fermata timestamp. */
  mediaPick?: SheetMediaTimePick | null;
  subtitle?: string;
  allowCue?: boolean;
  walk: SectionWalk;
  arrange?: Arrange;
  /** Cut only: moving the lyric line this section starts on. */
  heading?: HeadingMove;
  onSave: (draft: SectionEditDraft) => void;
  onClose: () => void;
  /** Cut only: called as the sheet leaves, with the draft if it has anything to save first. */
  onCopy?: (draft?: SectionEditDraft) => void;
  onEditLyrics?: () => void;
}) {
  // Hold the same draft across both the section fields and the Timing page.
  useHoldChart();
  const [page, setPage] = useState<'section' | 'timing' | 'arrange' | 'bars'>(initialPage);
  const shortcut = initialPage === 'bars';
  const [timingParent, setTimingParent] = useState<'section' | 'bars'>('section');
  const [selection, setSelection] = useState(1);
  const [barTool, setBarTool] = useState<BarTool | null>(null);
  const pendingDiscard = usePendingDiscard(
    page !== 'section' && !(page === 'bars' && barTool === 'score'),
  );
  const { prefs } = usePreferences();
  const formId = useId();
  const sheetRef = useRef<PillSheetHandle>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const barsRail = useRef<HTMLDivElement>(null);
  const hold = useContext(HoldChart);
  const { getLibrary } = useWorkspaceActions();
  const customInputRef = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [savedFlash, setSavedFlash] = useState(false);
  const sectionTimingLink = useRef<HTMLButtonElement>(null);
  const barsScroll = useRef({ top: 0, left: 0 });
  const timingLink = useRef<HTMLButtonElement>(null);
  const arrangeLink = useRef<HTMLButtonElement>(null);
  function backToSection(fermata = false) {
    if (page === 'timing' && timingParent === 'bars' && !fermata) {
      setPage('bars');
      requestAnimationFrame(() => {
        const dialog = sectionTimingLink.current?.closest('dialog');
        const body = dialog?.querySelector<HTMLElement>('.pill-sheet-body');
        const strip = dialog?.querySelector<HTMLElement>('[data-bar-strip]');
        if (body) body.scrollTop = barsScroll.current.top;
        if (strip) strip.scrollLeft = barsScroll.current.left;
        sectionTimingLink.current?.focus({ preventScroll: true });
      });
      return;
    }
    const link = page === 'arrange' ? arrangeLink : timingLink;
    setPage('section');
    requestAnimationFrame(() => link.current?.focus({ preventScroll: true }));
  }

  // One draft per section. Stepping to another starts it afresh in the same open sheet, so the
  // field being typed in, and the keyboard with it, stays put.
  const [stored, setStored] = useState<Draft | null>(() =>
    initialDraft && initialDraft.id === section.id ? initialDraft : sectionDraft(section),
  );
  const draft = stored?.id === section.id ? stored : sectionDraft(section);
  if (draft !== stored) {
    setStored(draft);
    setSelection(1);
    setBarTool(null);
  }
  const patch = useCallback(
    (next: Partial<Draft>) => setStored((current) => current && { ...current, ...next }),
    [],
  );
  const { timing, role, isCue, useCustomTitle, customTitle, notes, music, reuse, updates } = draft;
  const { restoreEstimate, barsConfirmed, barsTouched, manualBars } = draft;
  const activeTiming = timing ?? section;
  function updateMusic(next: SetStateAction<SheetsDraft>) {
    setStored(
      (current) =>
        current && { ...current, music: typeof next === 'function' ? next(current.music) : next },
    );
  }
  function updateTiming(fields: Partial<SectionTimingDraft>) {
    setStored(
      (current) =>
        current && {
          ...current,
          timing: { ...sectionTimingDraft(current.timing ?? section), ...fields },
        },
    );
  }
  const isFermata = !isCue && Boolean(activeTiming.fermata);
  const reused = pendingReuse(sections, section.id, music.sheets, reuse, draft.carried.scores);
  // A linked score edited here is stored already, and only `original` has kept up with it.
  const untouched = { ...sectionDraft(section), music: { ...music, sheets: music.original } };
  const dirty = entered(draft, reused) !== entered(untouched);
  const discard = useDiscardGuard({
    dirty: dirty && !savedFlash,
    sheet: sheetRef,
    what: 'Your changes to this section have not been saved.',
  });

  const song = { bpm: songBpm, meter, unit: tempoUnit };
  const before = sectionStart(
    sections.map((row) =>
      row.id === section.id
        ? { ...row, bpm: null, meter: '', tempoUnit: undefined, changes: [] }
        : row,
    ),
    section.id,
    song,
  );
  const start = nextTempo(before, timing ?? section);
  const ownEstimate = useCallback(
    (nextTiming?: SectionTimingDraft) => {
      if (!source) return;
      const rows = sections.map((row) =>
        row.id === section.id
          ? {
              ...row,
              ...nextTiming,
              role,
              cue: undefined,
              bars: null,
              expression: undefined,
              barsAuto: true,
            }
          : row,
      );
      return computeSectionBarSuggestions(rows, source, {
        bpm: songBpm,
        meter,
        unit: tempoUnit,
        duration,
      }).find((s) => s.sectionId === section.id)?.snap.bars;
    },
    [source, sections, section.id, role, songBpm, meter, tempoUnit, duration],
  );
  const followsEstimates = canAutoUpdateBars(section);
  // A manual count can go back to the estimate on request.
  const estimate = useMemo(
    () => (followsEstimates ? undefined : ownEstimate(timing)),
    [followsEstimates, ownEstimate, timing],
  );
  const automatic = restoreEstimate && estimate !== undefined;
  // An automatic count follows a staged timing change, so show the count Save will write.
  const followed = useMemo(
    () => (followsEstimates && timing ? ownEstimate(timing) : undefined),
    [followsEstimates, ownEstimate, timing],
  );
  const following = followed !== undefined && !barsTouched && !barsConfirmed;
  // A count typed back to what it was still keeps it, rather than letting it follow.
  const keepsCount = barsConfirmed || (barsTouched && followed !== undefined);
  const barsText = automatic ? String(estimate) : following ? String(followed) : manualBars;
  function setBarsText(value: string, confirm = barsConfirmed) {
    setNeedsBars(false);
    patch({
      restoreEstimate: false,
      barsTouched: true,
      manualBars: value,
      barsConfirmed: confirm,
      ...(isFermata && {
        fermataOnRecording: false,
        timing: {
          ...sectionTimingDraft(activeTiming),
          fermata: undefined,
          fermataUntil: undefined,
          fermataCountIn: undefined,
        },
      }),
    });
  }
  function selectFermata() {
    setNeedsBars(false);
    patch({
      restoreEstimate: false,
      barsTouched: true,
      manualBars: '',
      barsConfirmed: false,
      // Keep existing changes and vocal entry in the draft until Save, so tapping a bar chip
      // back out of Fermata restores them untouched.
      timing: {
        ...sectionTimingDraft(activeTiming),
        fermata: true,
      },
    });
  }
  const count = isFermata ? null : parseBarCount(barsText);
  const automaticCount = !isFermata && (automatic || following);
  // A cue or fermata drops its bar count, and with it whatever that did to the scores.
  const moved =
    isCue || isFermata
      ? carryDraft(music.sheets, draft.carried, sectionBars(section), false)
      : carryDraft(music.sheets, draft.carried, count, automaticCount);
  if (moved)
    setStored({ ...draft, music: { ...music, sheets: moved.sheets }, carried: moved.carried });
  const [typesExpanded, setTypesExpanded] = useState(initialField === 'type' && !walk.checking);

  const initialBars = barText(section);
  const showConfirmChip =
    !isCue &&
    !isFermata &&
    isUncertainBars(section) &&
    !barsConfirmed &&
    barsText.trim() === initialBars;
  const confirmCount = pluralize(Number(initialBars), 'bar');

  // Build live preview section state so header updates immediately as fields change.
  const previewSection: Section = {
    ...section,
    ...(timing && structuredClone(timing)),
    role,
    cue: isCue || undefined,
    fermata: isFermata || undefined,
    name: useCustomTitle ? customTitle : section.name,
    titleMode: useCustomTitle && customTitle.trim() ? 'custom' : 'auto',
    highlight: draft.highlight,
  };
  if (isFermata) stripFermataFields(previewSection);
  const previewSections = sections.map((item) => (item.id === section.id ? previewSection : item));
  const liveLabel = isCue
    ? 'Cue'
    : (sheetLabel(previewSection, previewSections, prefs.sectionNumbering) ?? 'Section');
  const activeHighlight = sheetHighlight(previewSection, prefs.defaultHighlights);
  const highlightTone =
    activeHighlight === 'purple'
      ? '#b997e8'
      : activeHighlight === 'amber'
        ? '#e2bb75'
        : activeHighlight === 'crimson'
          ? '#ec8da6'
          : undefined;
  const liveTone =
    highlightTone ?? (isCue ? '#ec8da6' : (ROLE_TONES[sheetDisplayRole(role)] ?? 'var(--text)'));
  const nodeKind = isCue
    ? 'cue'
    : isFermata
      ? 'fermata'
      : sheetDisplayRole(role) === 'chorus'
        ? 'chorus'
        : 'section';

  const fermataInfo = useMemo(() => {
    const ctx = fermataContext(previewSections, section.id, {
      bpm: songBpm,
      meter,
      unit: tempoUnit,
      source,
      duration,
      labelOf: (row) => sheetLabel(row, previewSections, prefs.sectionNumbering) ?? row.name,
    });
    if (!ctx) return null;
    const toneOf = (id: string | null) => {
      const row = id ? previewSections.find((item) => item.id === id) : undefined;
      if (!row) return undefined;
      const hl = sheetHighlight(row, prefs.defaultHighlights);
      if (hl === 'purple') return 'var(--role-chorus, #b997e8)';
      if (hl === 'amber') return 'var(--role-bridge, #e2bb75)';
      if (hl === 'crimson') return 'var(--cue-between-ink, #ec8da6)';
      return ROLE_TONES[sheetDisplayRole(row.role)];
    };
    return {
      ...ctx,
      prevTone: toneOf(ctx.prevId),
      nextTone: toneOf(ctx.nextId),
    };
  }, [
    previewSections,
    section.id,
    songBpm,
    meter,
    tempoUnit,
    source,
    duration,
    prefs.sectionNumbering,
    prefs.defaultHighlights,
  ]);

  const trimmedBars = barsText.trim();

  /** The section as this draft would save it, for previews. */
  const applyDraft = useCallback(
    (target: Section, nextTiming = timing) => {
      Object.assign(target, nextTiming ? structuredClone(nextTiming) : undefined, {
        role,
        cue: isCue || undefined,
      });
      if (!isCue && target.fermata) {
        stripFermataFields(target);
      } else {
        applyDraftBars(target, {
          barsText,
          barsConfirmed: keepsCount,
          restoreEstimate: automaticCount,
        });
      }
    },
    [timing, role, isCue, barsText, keepsCount, automaticCount],
  );
  const preview = useCallback(
    (nextTiming: SectionTimingDraft): TimingPreview | null => {
      if (!source) return null;
      const draft = structuredClone(section);
      applyDraft(draft, nextTiming);
      const rows = sections.map((row) => (row.id === section.id ? draft : row));
      const options = { bpm: songBpm, meter, unit: tempoUnit, duration };
      const window = timingWindow(rows, source, options, section.id);
      if (!window) return null;
      const estimated = computeSectionBarSuggestions(rows, source, options);
      const labels: Record<string, TimingLabel> = {};
      for (const span of [window.previous, window.current, window.next]) {
        const row = span && rows.find((item) => item.id === span.id);
        if (!row) continue;
        const own = row.id === section.id;
        const auto = own && (row.barsAuto || row.bars === null) && !row.expression;
        labels[row.id] = {
          label: own ? liveLabel : (sheetLabel(row, rows, prefs.sectionNumbering) ?? 'Section'),
          tone: ROLE_TONES[sheetDisplayRole(row.role)] ?? 'var(--text)',
          bars: auto
            ? String(estimated.find((s) => s.sectionId === row.id)?.snap.bars ?? '')
            : barText(row),
        };
      }
      return { ...window, labels };
    },
    [
      source,
      section,
      sections,
      applyDraft,
      songBpm,
      meter,
      tempoUnit,
      duration,
      liveLabel,
      prefs.sectionNumbering,
    ],
  );

  /** Each bar's metre as this draft would leave it, for placing scores. */
  const meters = useMemo(() => {
    const draft = structuredClone(section);
    applyDraft(draft);
    // An estimate is worked out on saving, so the draft has only its place until then.
    if (automaticCount) draft.bars = count;
    const rows = sections.map((row) => (row.id === section.id ? draft : row));
    return barMeters(rows, section.id, { bpm: songBpm, meter, unit: tempoUnit });
  }, [section, sections, applyDraft, automaticCount, count, songBpm, meter, tempoUnit]);

  const changesFor = useCallback(
    (nextTiming = timing) =>
      source && !isCue
        ? estimateChanges(
            sections,
            source,
            { bpm: songBpm, meter, unit: tempoUnit, duration },
            section.id,
            (t) => applyDraft(t, nextTiming),
          )
        : [],
    [source, isCue, sections, songBpm, meter, tempoUnit, duration, section.id, applyDraft, timing],
  );
  const changes = useMemo(() => changesFor(), [changesFor]);
  // On the Timing page, this section's own automatic count follows the timing: say so.
  const ownCountFollows = automatic || (followsEstimates && !barsTouched && !barsConfirmed);
  function ownChange(nextTiming: SectionTimingDraft) {
    const to = ownCountFollows ? ownEstimate(nextTiming) : undefined;
    return to === undefined || to === section.bars ? null : { from: section.bars, to };
  }
  /** `changed` is false on a Timing page where nothing has been, whatever its estimates say now. */
  function estimateRows(nextTiming?: SectionTimingDraft, changed = true) {
    const list = nextTiming ? changesFor(nextTiming) : changes;
    const own = nextTiming && changed && !isCue ? ownChange(nextTiming) : null;
    if (!list.length && !own) return null;
    return (
      <div
        className={styles.estimateUpdates}
        data-first={nextTiming ? 'true' : undefined}
        role="group"
        aria-label="Bar counts this changes"
      >
        {own && (
          <div className={styles.estimateUpdate}>
            <span>
              <b>{liveLabel}</b> · {own.from ?? '—'} → {own.to} bars
            </span>
          </div>
        )}
        {list.map((change) => {
          const row = sections.find((item) => item.id === change.id)!;
          const label = sheetLabel(row, sections, prefs.sectionNumbering) ?? 'Section';
          const on = updates.has(change.id);
          return (
            <div key={change.id} className={styles.estimateUpdate}>
              <span id={`${formId}-update-${change.id}`}>
                Also update <b>{label}</b> · {change.from ?? '—'} → {change.to} bars
              </span>
              <Switch
                checked={on}
                aria-labelledby={`${formId}-update-${change.id}`}
                onChange={(next) => {
                  const updated = new Set(updates);
                  if (next) updated.add(change.id);
                  else updated.delete(change.id);
                  patch({ updates: updated });
                }}
              />
            </div>
          );
        })}
      </div>
    );
  }
  useLayoutEffect(() => {
    if (!typesExpanded) centreActive(railRef.current);
    if (page === 'section') centreActive(barsRail.current);
  }, [typesExpanded, section.id, page]);

  const saved = (confirmed = false): SectionEditDraft => ({
    timing,
    role,
    roleTouched: draft.roleTouched,
    isCue,
    customTitle,
    useCustomTitle,
    barsText,
    barsConfirmed: keepsCount || confirmed,
    confirmed,
    restoreEstimate: automaticCount && !confirmed,
    notes,
    sheets: music.sheets,
    originalSheets: music.original,
    reuse,
    began: draft.carried.scores,
    defaultedSheets: music.defaulted,
    highlight: draft.highlight,
    highlightTouched: draft.highlightTouched,
    updateIds: changes.filter((change) => updates.has(change.id)).map((change) => change.id),
    ...(isFermata && draft.fermataOnRecording && { onRecording: true }),
  });

  const at = walk.ids.indexOf(section.id);
  const [announcement, setAnnouncement] = useState('');
  /** What an arrangement could not leave as it was. */
  const [notice, setNotice] = useState('');
  const [needsBars, setNeedsBars] = useState(false);
  /** The page behind holds still while a form is open: show it what was just saved. */
  const refresh = () => hold?.(getLibrary());
  function slide(direction: 1 | -1) {
    if (prefersReducedMotion() || !body.current) return;
    for (const part of body.current.children) {
      // How far through stays put while the sections go by.
      if (part.classList.contains(styles.progress)) continue;
      part.animate(
        [
          { opacity: 0.3, transform: `translateX(${direction * 16}px)` },
          { opacity: 1, transform: 'translateX(0)' },
        ],
        { duration: DUR_MED, easing: MOTION_EASE },
      );
    }
  }
  function go(id: string, direction: 1 | -1) {
    setNeedsBars(false);
    walk.onGo(id);
    setPage('section');
    slide(direction);
  }
  /** Save, then show the section before or after this one. */
  function step(direction: 1 | -1, confirmed = false) {
    const id = walk.ids[at + direction];
    if (!id || savedFlash) return;
    setNotice('');
    // Nothing entered means nothing to save, and no empty step in Undo.
    if (dirty || confirmed) {
      onSave(saved(confirmed));
      setAnnouncement(`${confirmed ? 'Confirmed' : 'Saved'} ${liveLabel}.`);
    } else setAnnouncement('');
    // With nothing left to save, a linked score may still have changed in the chart.
    refresh();
    go(id, direction);
  }
  function submitDraft() {
    if (savedFlash) return;
    if (walk.checking && !isCue && !isFermata && !trimmedBars && !barsConfirmed) {
      // Leaving the count out is a choice of its own (Unset), not something to tap past.
      setNeedsBars(true);
      focusInPlace(document.getElementById(`${formId}-bars-input`));
      return;
    }
    if (walk.checking && at < walk.ids.length - 1) {
      step(1, true);
      return;
    }
    setSavedFlash(true);
    onSave(saved(walk.checking));
    sheetRef.current?.close({ bump: true, flashDelayMs: SAVE_FLASH_MS });
  }
  /** Skipping the last one ends the pass. */
  const finish = () => sheetRef.current?.close({ bump: false });
  function runArrange(action: ArrangeAction) {
    if (!arrange) return;
    if (action.type === 'delete') {
      // What was asked for in other sections outlives this one.
      if (reused.length) onSave(saved());
      // Let the section's Deleted Undo toast own the closing feedback; leave any pending discarded
      // score safely in Recently deleted rather than replacing that toast.
      pendingDiscard.defer();
      // The sheet leaves with the row still in it, then the row goes.
      sheetRef.current?.close({
        bump: false,
        onAfterClose: () => arrange(section.id, action),
      });
      return;
    }
    // Anything typed here goes with the section.
    if (dirty) onSave(saved());
    const { next, note } = arrange(section.id, action);
    refresh();
    setNotice(note);
    setStored(null);
    if (!next) return;
    if (next !== section.id)
      go(next, action.type === 'add' && action.position === 'above' ? -1 : 1);
    else if (action.type === 'merge') setPage('section');
  }
  // The same field stays focused from one section to the next, ready to type over.
  const shown = useRef(section.id);
  useLayoutEffect(() => {
    if (shown.current === section.id) return;
    shown.current = section.id;
    const field = document.activeElement;
    if (field instanceof HTMLInputElement && body.current?.contains(field)) field.select();
  }, [section.id]);

  const barStepper = (
    <div
      className={styles.barsStepper}
      data-disabled={isFermata ? 'true' : undefined}
      role="group"
      aria-label="Bars"
    >
      <button
        type="button"
        aria-label="One bar fewer"
        disabled={isFermata || !count || count <= 1}
        onClick={() => count && setBarsText(String(count - 1), true)}
      >
        <Minus size={17} aria-hidden="true" />
      </button>
      <input
        id={`${formId}-bars-input`}
        className={styles.barsCustomInput}
        style={{ '--characters': isFermata ? 1 : barsText.length } as CSSProperties}
        aria-label="Bar count or expression"
        placeholder="—"
        disabled={isFermata}
        value={isFermata ? '' : barsText}
        maxLength={400}
        onChange={(event) => setBarsText(event.target.value)}
      />
      <button
        type="button"
        aria-label="One bar more"
        disabled={isFermata || Boolean(trimmedBars && !count) || (count ?? 0) >= 999}
        onClick={() => setBarsText(String((count ?? 0) + 1), true)}
      >
        <Plus size={17} aria-hidden="true" />
      </button>
    </div>
  );
  const initialFocusSelector =
    initialPage === 'bars'
      ? '.pill-sheet-dismiss'
      : initialField === 'notes'
        ? `#${formId}-notes`
        : initialField === 'bars' && !section.cue
          ? `#${formId}-bars-input`
          : '[data-type-chip][aria-pressed="true"]';

  const doubt = sectionDoubt(section);
  const position =
    !walk.checking && walk.ids.length > 1 && at >= 0 ? `${at + 1} of ${walk.ids.length}` : '';

  return (
    <>
      <PillSheet
        sheetRef={sheetRef}
        title={
          page === 'section'
            ? liveLabel
            : `${liveLabel} · ${page === 'timing' ? 'Timing' : page === 'bars' ? 'Bars & timing' : 'Arrange'}`
        }
        hideTitle={page === 'section' || page === 'bars'}
        pageKey={page}
        morphKey={`${page}-${section.id}-${typesExpanded}`}
        onBeforeDismiss={() => {
          if (page === 'section' || (page === 'bars' && shortcut)) return discard.onBeforeDismiss();
          backToSection();
          return false;
        }}
        onClose={onClose}
        back={page === 'bars' && !shortcut}
        closeLabel={page === 'bars' && !shortcut ? 'Back to section' : 'Cancel'}
        initialFocus={initialFocusSelector}
        actions={
          page === 'bars' ? (
            <>
              <button
                type="button"
                className={styles.sheetBarAction}
                ref={sectionTimingLink}
                title={
                  changes.length
                    ? `${changes.length} neighbouring bar ${changes.length === 1 ? 'count' : 'counts'} to review`
                    : undefined
                }
                onClick={(event) => {
                  const dialog = event.currentTarget.closest('dialog');
                  barsScroll.current = {
                    top: dialog?.querySelector('.pill-sheet-body')?.scrollTop ?? 0,
                    left: dialog?.querySelector('[data-bar-strip]')?.scrollLeft ?? 0,
                  };
                  setTimingParent('bars');
                  setPage('timing');
                  requestAnimationFrame(() =>
                    dialog
                      ?.querySelector<HTMLElement>('.pill-sheet-dismiss')
                      ?.focus({ preventScroll: true }),
                  );
                }}
              >
                <SlidersHorizontal size={15} /> Section timing
                {changes.length > 0 && <span aria-hidden="true">· {changes.length}</span>}
              </button>
              <PillHeroButton type="submit" form={formId}>
                {shortcut ? (savedFlash ? 'Saved' : 'Save') : 'Done'}
              </PillHeroButton>
            </>
          ) : page === 'timing' ? (
            <PillHeroButton type="submit" form={formId}>
              Done
            </PillHeroButton>
          ) : page === 'arrange' ? (
            <PillHeroButton onClick={() => backToSection()}>Done</PillHeroButton>
          ) : (
            <>
              {onCopy && !isCue && !walk.checking && (
                <button
                  type="button"
                  className={`${styles.sheetBarAction} pill-vdiv`}
                  aria-label={`Copy ${liveLabel} metadata`}
                  onClick={() =>
                    sheetRef.current?.close({
                      bump: false,
                      onAfterClose: () => onCopy(dirty ? saved() : undefined),
                    })
                  }
                >
                  <Copy size={14} aria-hidden="true" />
                  <span>Copy</span>
                </button>
              )}
              {onEditLyrics && !isCue && !walk.checking && (
                <button
                  type="button"
                  className={`${styles.sheetBarAction} pill-vdiv`}
                  aria-label={`Edit ${liveLabel} lyrics`}
                  onClick={() => discard.guard(onEditLyrics)}
                >
                  <FileText size={14} aria-hidden="true" />
                  <span>Lyrics</span>
                </button>
              )}
              {walk.ids.length > 1 && at >= 0 && (
                <>
                  <button
                    type="button"
                    className={`${styles.sheetBarAction} ${styles.stepBack}`}
                    aria-label="Save and previous section"
                    title="Save and previous section"
                    disabled={at === 0}
                    onClick={() => step(-1)}
                  >
                    <ChevronLeft size={18} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={styles.sheetBarAction}
                    aria-label={walk.checking ? 'Skip for now' : 'Save and next section'}
                    title={walk.checking ? 'Skip for now' : 'Save and next section'}
                    disabled={!walk.checking && at === walk.ids.length - 1}
                    onClick={() => (at === walk.ids.length - 1 ? discard.guard(finish) : step(1))}
                  >
                    <span>{walk.checking ? 'Skip' : 'Next'}</span>
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                </>
              )}
              <PillHeroButton type="submit" form={formId}>
                {savedFlash ? (
                  <>
                    <Check size={14} aria-hidden="true" />
                    {walk.checking ? 'Confirmed' : 'Saved'}
                  </>
                ) : walk.checking ? (
                  'Confirm'
                ) : (
                  'Save'
                )}
              </PillHeroButton>
            </>
          )
        }
      >
        <p className={notice && page !== 'timing' ? styles.notice : 'sr-only'} role="status">
          {notice || announcement}
        </p>
        {page === 'bars' ? (
          <form
            id={formId}
            className={styles.form}
            onSubmit={(e) => {
              e.preventDefault();
              if (shortcut) submitDraft();
              else backToSection();
            }}
          >
            <SectionBars
              selection={selection}
              setSelection={setSelection}
              tool={barTool}
              setTool={setBarTool}
              label={liveLabel}
              sectionId={section.id}
              count={count}
              stepper={barStepper}
              start={start}
              stated={!!activeTiming.bpm}
              changes={activeTiming.changes}
              onStart={(bpm) =>
                updateTiming({
                  bpm,
                  bpmScope: bpm
                    ? activeTiming.bpm
                      ? activeTiming.bpmScope
                      : 'section'
                    : undefined,
                })
              }
              onChange={(next) =>
                updateTiming({
                  changes: next,
                  changeScope: next.some(changesTiming)
                    ? activeTiming.changes.some(changesTiming)
                      ? activeTiming.changeScope
                      : 'section'
                    : undefined,
                })
              }
              music={music}
              onMusic={updateMusic}
              discard={pendingDiscard}
            />
            {isUncertainBars(section) && (
              <button
                style={{ visibility: showConfirmChip ? 'visible' : 'hidden' }}
                type="button"
                className={styles.confirmBarsChip}
                aria-label={`Confirm ${confirmCount}`}
                onClick={() => patch({ barsConfirmed: true })}
              >
                Confirm {initialBars}
              </button>
            )}
            {/* Estimates stay in Section timing so they never move a control under a tap. */}
          </form>
        ) : page === 'timing' ? (
          <SectionTiming
            initial={timing ?? section}
            preview={preview}
            aside={(next = timing) => estimateRows(next ?? sectionTimingDraft(section), !!next)}
            before={before}
            bars={count}
            barsAt={followsEstimates || automatic ? ownEstimate : undefined}
            fermataInfo={fermataInfo}
            mediaPick={
              mediaPick && {
                ...mediaPick,
                onPick: (opts) => {
                  const carriedDraft: SectionSheetDraft = { ...draft, timing: opts.timing };
                  sheetRef.current?.close({
                    bump: false,
                    onAfterClose: () => mediaPick.onPick({ ...opts, draft: carriedDraft }),
                  });
                },
              }
            }
            formId={formId}
            onDone={(next, options) => {
              if (next) {
                patch({
                  timing: next,
                  ...(next.fermata
                    ? {
                        manualBars: '',
                        restoreEstimate: false,
                        barsTouched: true,
                        barsConfirmed: false,
                        ...(options?.fromMedia && { fermataOnRecording: true }),
                      }
                    : { fermataOnRecording: false }),
                });
              } else if (options?.fromMedia) {
                patch({ fermataOnRecording: true });
              }
              backToSection(!!next?.fermata);
            }}
          />
        ) : page === 'arrange' ? (
          <SectionArrange
            section={section}
            sections={sections}
            chart={getLibrary().charts.find((c) =>
              c.content.sections.some((item) => item.id === section.id),
            )}
            duration={duration}
            numbering={prefs.sectionNumbering}
            heading={
              heading && {
                ...heading,
                onMove: (direction) => {
                  heading.onMove(direction);
                  refresh();
                  setStored(null);
                },
              }
            }
            onAction={runArrange}
          />
        ) : (
          <div ref={body} className={styles.body}>
            {walk.checking && (
              <div className={styles.progress}>
                <span>
                  Checking {at + 1} of {walk.ids.length}
                </span>
                <span role={needsBars ? 'alert' : undefined}>
                  {needsBars ? 'Add a count, or tap Unset if it has none' : doubt && DOUBTS[doubt]}
                </span>
                <div aria-hidden="true">
                  <span style={{ width: `${((at + 1) / walk.ids.length) * 100}%` }} />
                </div>
              </div>
            )}
            <div
              className={styles.liveHead}
              style={
                {
                  '--preview-tone': liveTone,
                  '--preview-node': liveTone,
                } as CSSProperties
              }
            >
              <div className={styles.liveIdentity}>
                <span className={styles.liveNodeWrap} aria-hidden="true">
                  <span className={styles.liveNode} data-kind={nodeKind} />
                </span>
                <div className={styles.liveCopy}>
                  <span className={styles.liveTitle}>{liveLabel}</span>
                  <div className={styles.liveSubtitle}>
                    {showConfirmChip ? (
                      <button
                        type="button"
                        className={styles.confirmBars}
                        aria-label={`Confirm ${confirmCount}`}
                        onClick={() => {
                          // Checking sections, that is all there was to do here.
                          if (walk.checking) return submitDraft();
                          patch({ barsConfirmed: true });
                          setAnnouncement(`${confirmCount} confirmed.`);
                        }}
                      >
                        <Check size={12} aria-hidden="true" />
                        Confirm {initialBars}
                      </button>
                    ) : (
                      !isCue && (
                        <b
                          data-empty={(!isFermata && !trimmedBars) || undefined}
                          data-overlap={
                            (isFermata &&
                              activeTiming.fermataUntil !== undefined &&
                              fermataInfo &&
                              activeTiming.fermataUntil <= fermataInfo.prevEnd + 1e-6) ||
                            undefined
                          }
                        >
                          {isFermata
                            ? activeTiming.fermataUntil !== undefined &&
                              fermataInfo &&
                              activeTiming.fermataUntil <= fermataInfo.prevEnd + 1e-6
                              ? 'Overlap'
                              : 'Fermata'
                            : count
                              ? pluralize(count, 'bar')
                              : trimmedBars || 'No count'}
                        </b>
                      )
                    )}
                    {position && <span className={styles.livePosition}>{position}</span>}
                    {subtitle && (
                      <span
                        className={styles.liveSubtitleText}
                        data-with-position={position ? 'true' : undefined}
                      >
                        {position ? `· ${subtitle}` : subtitle}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className={styles.highlightGroup} role="group" aria-label="Row highlight">
                {HIGHLIGHT_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={styles.swatch}
                    data-tone={option.value}
                    aria-label={`Highlight: ${option.label}`}
                    title={`Highlight: ${option.label}`}
                    aria-pressed={activeHighlight === option.value}
                    style={{ '--swatch-color': option.color } as CSSProperties}
                    onClick={() => {
                      patch({ highlight: option.value, highlightTouched: true });
                    }}
                  >
                    <span className={styles.swatchDot} aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>

            <form
              id={formId}
              className={styles.form}
              onSubmit={(event) => {
                event.preventDefault();
                submitDraft();
              }}
            >
              <div className={styles.fieldGroup} data-field-group>
                <div className={styles.fieldHeader}>
                  <p className={styles.fieldLabel} id={`${formId}-role`}>
                    Section type
                  </p>
                  <ExpandToggle
                    label="All types"
                    open={typesExpanded}
                    onToggle={() => setTypesExpanded((open) => !open)}
                  />
                </div>
                <div
                  ref={railRef}
                  className={typesExpanded ? styles.chipGrid : styles.chipRail}
                  role="group"
                  aria-labelledby={`${formId}-role`}
                >
                  <button
                    type="button"
                    data-type-chip
                    className={styles.choiceChip}
                    style={{ '--chip-tone': ROLE_TONES.unknown } as CSSProperties}
                    aria-pressed={!isCue && !useCustomTitle && role === 'unknown'}
                    onClick={() => {
                      patch({
                        isCue: false,
                        role: 'unknown',
                        roleTouched: true,
                        useCustomTitle: false,
                      });
                    }}
                  >
                    Section
                  </button>
                  {SHEET_ROLES.map(([value, text]) => (
                    <button
                      key={value}
                      type="button"
                      data-type-chip
                      className={styles.choiceChip}
                      style={{ '--chip-tone': ROLE_TONES[value] } as CSSProperties}
                      aria-pressed={!isCue && !useCustomTitle && role === value}
                      onClick={() => {
                        patch({
                          isCue: false,
                          role: value,
                          roleTouched: true,
                          useCustomTitle: false,
                        });
                      }}
                    >
                      {text}
                    </button>
                  ))}
                  {allowCue && (
                    <button
                      type="button"
                      data-type-chip
                      className={styles.choiceChip}
                      style={{ '--chip-tone': '#ec8da6' } as CSSProperties}
                      aria-pressed={isCue}
                      onClick={() => {
                        patch({ isCue: true, useCustomTitle: false });
                      }}
                    >
                      Cue
                    </button>
                  )}
                  <button
                    type="button"
                    data-type-chip
                    className={styles.choiceChip}
                    style={{ '--chip-tone': 'var(--text)' } as CSSProperties}
                    aria-pressed={!isCue && useCustomTitle}
                    onClick={() => {
                      flushSync(() => patch({ isCue: false, useCustomTitle: !useCustomTitle }));
                      if (!useCustomTitle) focusInPlace(customInputRef.current);
                    }}
                  >
                    Custom title…
                  </button>
                </div>
                {!isCue && useCustomTitle && (
                  <div className={styles.customTitleRow}>
                    <input
                      ref={customInputRef}
                      className={styles.customTitleInput}
                      aria-label="Custom section title"
                      placeholder="e.g. Drum break"
                      value={customTitle}
                      maxLength={300}
                      onChange={(event) => patch({ customTitle: event.target.value })}
                    />
                    <button
                      type="button"
                      className={styles.resetAutoBtn}
                      onClick={() => {
                        patch({ useCustomTitle: false, customTitle: '' });
                      }}
                    >
                      Use automatic title
                    </button>
                  </div>
                )}
              </div>

              {!isCue && (
                <div className={styles.fieldGroup} data-field-group>
                  <div className={styles.fieldHeader}>
                    <p className={styles.fieldLabel} id={`${formId}-bars`}>
                      Bars
                    </p>
                    {!isFermata && estimate !== undefined && (
                      <button
                        type="button"
                        className={styles.confirmBarsChip}
                        aria-pressed={automatic}
                        onClick={() => patch({ restoreEstimate: !automatic })}
                      >
                        {automatic && <Check size={12} aria-hidden="true" />}
                        {automatic ? 'Automatic' : `Use estimate · ${estimate}`}
                      </button>
                    )}
                  </div>
                  <div className={styles.barsRow}>
                    {barStepper}
                    <div
                      ref={barsRail}
                      className={styles.barsRail}
                      role="group"
                      aria-label="Common bar counts"
                    >
                      {BAR_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          className={`${styles.choiceChip} ${styles.barChip}`}
                          aria-pressed={!isFermata && trimmedBars === preset}
                          onClick={() => setBarsText(preset, true)}
                        >
                          {preset}
                        </button>
                      ))}
                      <button
                        type="button"
                        className={styles.choiceChip}
                        aria-pressed={!isFermata && trimmedBars === ''}
                        onClick={() => setBarsText('', true)}
                      >
                        Unset
                      </button>
                      <button
                        type="button"
                        className={`${styles.choiceChip} ${styles.fermataChip}`}
                        aria-pressed={isFermata}
                        onClick={selectFermata}
                      >
                        Fermata
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {!isCue && (
                <button
                  type="button"
                  ref={timingLink}
                  className={timingStyles.link}
                  onClick={() => {
                    setBarTool(null);
                    setTimingParent('section');
                    setPage(count ? 'bars' : 'timing');
                    requestAnimationFrame(() =>
                      document
                        .getElementById(formId)
                        ?.querySelector<HTMLButtonElement>('button:not(:disabled)')
                        ?.focus({ preventScroll: true }),
                    );
                  }}
                >
                  {count ? 'Bars & timing' : 'Timing'}
                  <span>
                    {timingLabel(
                      timing ?? section,
                      start,
                      fermataInfo?.prevEnd,
                      mediaPick?.offset ?? 0,
                    ) || (before.bpm ? `Inherit · ${tempoText(before)}` : 'Set tempo')}{' '}
                    <ChevronRight size={15} aria-hidden="true" />
                  </span>
                </button>
              )}
              <div className={styles.fieldGroup} data-field-group>
                <label className={styles.fieldLabel} htmlFor={`${formId}-notes`}>
                  {isCue ? 'Cue' : 'Section notes'}
                </label>
                <textarea
                  id={`${formId}-notes`}
                  className={styles.noteTextarea}
                  rows={2}
                  value={notes}
                  maxLength={isCue ? 400 : 10_000}
                  placeholder={
                    isCue ? 'e.g. Stop on beat 1' : 'e.g. Cross-stick, open hats on bar 5'
                  }
                  onFocus={(event) => {
                    const len = event.currentTarget.value.length;
                    event.currentTarget.setSelectionRange(len, len);
                  }}
                  onChange={(event) => patch({ notes: event.target.value })}
                  onKeyDown={(event) => {
                    // A cue is one line, so Enter saves it. Notes run on: there Enter adds a line,
                    // and Ctrl or Cmd with it saves.
                    const command = event.metaKey || event.ctrlKey;
                    if (
                      event.key === 'Enter' &&
                      !event.nativeEvent.isComposing &&
                      (command || (isCue && !event.shiftKey))
                    ) {
                      event.preventDefault();
                      submitDraft();
                    }
                  }}
                />
              </div>
              <SheetAttachments
                key={section.id}
                draft={music}
                onChange={updateMusic}
                meter={start.meter}
                tempo={playedTempo(start)}
                label={isCue ? cueLabel(notes) : liveLabel}
                target={{ kind: 'section', sectionId: section.id }}
                discard={pendingDiscard}
                meters={isCue ? undefined : meters}
                reuse={{
                  sections: previewSections,
                  open: previewSection,
                  choices: reuse,
                  began: draft.carried.scores,
                  onChange: (next) =>
                    setStored(
                      (current) =>
                        current && {
                          ...current,
                          reuse: typeof next === 'function' ? next(current.reuse) : next,
                        },
                    ),
                }}
              />
              {estimateRows()}
              {arrange && !walk.checking && (
                <button
                  type="button"
                  ref={arrangeLink}
                  className={timingStyles.link}
                  onClick={() => setPage('arrange')}
                >
                  Arrange
                  <span>
                    Move, copy, split <ChevronRight size={15} aria-hidden="true" />
                  </span>
                </button>
              )}
            </form>
          </div>
        )}
      </PillSheet>
      {discard.prompt}
    </>
  );
}
