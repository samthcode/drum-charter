'use client';

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { flushSync } from 'react-dom';
import { Check, ChevronDown, ChevronRight, ChevronUp, Copy, FileText } from 'lucide-react';
import type { LyricSource, Role, Section } from '@/lib/model';
import {
  SHEET_ROLES,
  applyDraftBars,
  barText,
  estimateChanges,
  isUncertainBars,
  noteText,
  sheetDisplayRole,
  sheetHighlight,
  sheetLabel,
  type Highlight,
  timingLabel,
  type SectionTimingDraft,
  type SectionEditDraft,
} from '@/lib/sheet';
import {
  canAutoUpdateBars,
  computeSectionBarSuggestions,
  sectionStartBpm,
  timingWindow,
} from '@/lib/bar-detection';
import { SectionTiming, type TimingLabel, type TimingPreview } from './section-timing';
import timingStyles from './tempo-controls.module.css';
import { cueLabel, sectionMeter, sheetsDraft } from '@/lib/drums';
import { SheetAttachments, useHoldChart } from './sheet-music';
import { SAVE_FLASH_MS } from '@/lib/motion';
import { reusePlaces, type ReuseChoices } from '@/lib/score-reuse';
import { usePreferences } from './preferences';
import { PillHeroButton } from './pill-dock';
import { focusInPlace } from './use-visual-viewport';
import { PillSheet, Switch, type PillSheetHandle } from './ui';
import styles from './section-edit-sheet.module.css';

const BAR_PRESETS = ['4', '8', '12', '16', '24', '32'] as const;

export type SectionEditField = 'type' | 'bars' | 'notes';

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
  initialField = 'type',
  subtitle,
  allowCue = true,
  onSave,
  onClose,
  onCopy,
  onEditLyrics,
}: {
  section: Section;
  sections: readonly Section[];
  meter?: string;
  songBpm?: number | null;
  duration?: number | null;
  source?: LyricSource;
  initialField?: SectionEditField;
  subtitle?: string;
  allowCue?: boolean;
  onSave: (draft: SectionEditDraft) => void;
  onClose: () => void;
  onCopy?: () => void;
  onEditLyrics?: () => void;
}) {
  // Hold the same draft across both the section fields and the Timing page.
  useHoldChart();
  const { prefs } = usePreferences();
  const formId = useId();
  const sheetRef = useRef<PillSheetHandle>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const customInputRef = useRef<HTMLInputElement>(null);
  const [savedFlash, setSavedFlash] = useState(false);

  const [timingOpen, setTimingOpen] = useState(false);
  const [timing, setTiming] = useState<SectionTimingDraft>();
  const timingLink = useRef<HTMLButtonElement>(null);
  const inherited = sectionStartBpm(
    sections.map((item) => (item.id === section.id ? { ...item, bpm: null } : item)),
    section.id,
    songBpm,
  );
  function backToSection() {
    setTimingOpen(false);
    requestAnimationFrame(() => timingLink.current?.focus({ preventScroll: true }));
  }

  const [role, setRole] = useState<Role>(section.role);
  const [roleTouched, setRoleTouched] = useState(false);
  const [isCue, setIsCue] = useState(Boolean(section.cue));
  const [useCustomTitle, setUseCustomTitle] = useState(
    !section.cue && section.titleMode === 'custom' && Boolean(section.name.trim()),
  );
  const [customTitle, setCustomTitle] = useState(
    section.titleMode === 'custom' ? section.name : '',
  );
  const [manualBars, setManualBars] = useState(barText(section));
  const [restoreEstimate, setRestoreEstimate] = useState(false);
  const [barsConfirmed, setBarsConfirmed] = useState(false);
  // With a timing change staged, any edit to the count, even back to what it was,
  // keeps it rather than letting it follow.
  const [barsTouched, setBarsTouched] = useState(false);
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
      return computeSectionBarSuggestions(rows, source, { bpm: songBpm, meter, duration }).find(
        (s) => s.sectionId === section.id,
      )?.snap.bars;
    },
    [source, sections, section.id, role, songBpm, meter, duration],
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
  function setBarsText(value: string) {
    setRestoreEstimate(false);
    setBarsTouched(true);
    setManualBars(value);
  }
  const [music, setMusic] = useState(() => sheetsDraft(section.sheets));
  const [reuse, setReuse] = useState<ReuseChoices>({});
  const [notes, setNotes] = useState(noteText(section));
  const [highlightOverride, setHighlightOverride] = useState<Highlight | undefined>(
    section.highlight,
  );
  const [highlightTouched, setHighlightTouched] = useState(false);
  const [typesExpanded, setTypesExpanded] = useState(initialField === 'type');

  const initialBars = barText(section);
  const showConfirmChip =
    !isCue && isUncertainBars(section) && !barsConfirmed && barsText.trim() === initialBars;

  // Build live preview section state so header updates immediately as fields change.
  const previewSection: Section = {
    ...section,
    role,
    cue: isCue || undefined,
    name: useCustomTitle ? customTitle : section.name,
    titleMode: useCustomTitle && customTitle.trim() ? 'custom' : 'auto',
    highlight: highlightOverride,
  };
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
  const nodeKind = isCue ? 'cue' : sheetDisplayRole(role) === 'chorus' ? 'chorus' : 'section';

  const trimmedBars = barsText.trim();

  /** The section as this draft would save it, for previews. */
  const applyDraft = useCallback(
    (target: Section, nextTiming = timing) => {
      Object.assign(target, nextTiming, { role, cue: isCue || undefined });
      applyDraftBars(target, {
        barsText,
        barsConfirmed: keepsCount,
        restoreEstimate: automatic || following,
      });
    },
    [timing, role, isCue, barsText, keepsCount, automatic, following],
  );
  const preview = useCallback(
    (nextTiming: SectionTimingDraft): TimingPreview | null => {
      if (!source) return null;
      const draft = structuredClone(section);
      applyDraft(draft, nextTiming);
      const rows = sections.map((row) => (row.id === section.id ? draft : row));
      const options = { bpm: songBpm, meter, duration };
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
      duration,
      liveLabel,
      prefs.sectionNumbering,
    ],
  );

  // Estimates elsewhere that this edit would change. Offered, never applied unasked.
  const [updates, setUpdates] = useState<ReadonlySet<string>>(new Set());
  const changesFor = useCallback(
    (nextTiming = timing) =>
      source && !isCue
        ? estimateChanges(sections, source, { bpm: songBpm, meter, duration }, section.id, (t) =>
            applyDraft(t, nextTiming),
          )
        : [],
    [source, isCue, sections, songBpm, meter, duration, section.id, applyDraft, timing],
  );
  const changes = useMemo(() => changesFor(), [changesFor]);
  // On the Timing page, this section's own automatic count follows the timing: say so.
  const ownCountFollows = automatic || (followsEstimates && !barsTouched && !barsConfirmed);
  function ownChange(nextTiming: SectionTimingDraft) {
    const to = ownCountFollows ? ownEstimate(nextTiming) : undefined;
    return to === undefined || to === section.bars ? null : { from: section.bars, to };
  }
  function estimateRows(nextTiming?: SectionTimingDraft) {
    const list = nextTiming ? changesFor(nextTiming) : changes;
    const own = nextTiming && !isCue ? ownChange(nextTiming) : null;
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
                onChange={(next) =>
                  setUpdates((current) => {
                    const updated = new Set(current);
                    if (next) updated.add(change.id);
                    else updated.delete(change.id);
                    return updated;
                  })
                }
              />
            </div>
          );
        })}
      </div>
    );
  }
  useEffect(() => {
    if (typesExpanded) return;
    const rail = railRef.current;
    const active = rail?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (rail && active) {
      // Centre horizontally without scrolling the sheet away from Bars or Notes.
      const rect = active.getBoundingClientRect();
      rail.scrollLeft +=
        rect.left - rail.getBoundingClientRect().left + (rect.width - rail.clientWidth) / 2;
    }
  }, [typesExpanded]);

  function submitDraft() {
    if (savedFlash) return;
    setSavedFlash(true);
    onSave({
      timing,
      role,
      roleTouched,
      isCue,
      customTitle,
      useCustomTitle,
      barsText,
      barsConfirmed: keepsCount,
      restoreEstimate: automatic || following,
      notes,
      sheets: music.sheets,
      originalSheets: music.original,
      reuse,
      highlight: highlightOverride,
      highlightTouched,
      updateIds: changes.filter((change) => updates.has(change.id)).map((change) => change.id),
    });
    sheetRef.current?.close({ bump: true, flashDelayMs: SAVE_FLASH_MS });
  }

  const initialFocusSelector =
    initialField === 'notes'
      ? `#${formId}-notes`
      : initialField === 'bars' && !section.cue
        ? `#${formId}-bars-input`
        : '[data-type-chip][aria-pressed="true"]';

  return (
    <PillSheet
      sheetRef={sheetRef}
      title={timingOpen ? `${liveLabel} · Timing` : liveLabel}
      hideTitle={!timingOpen}
      morphKey={timingOpen ? 'timing' : 'section'}
      onBeforeDismiss={() => {
        if (!timingOpen) return true;
        backToSection();
        return false;
      }}
      onClose={onClose}
      closeLabel="Cancel"
      initialFocus={initialFocusSelector}
      actions={
        timingOpen ? (
          <PillHeroButton type="submit" form={formId}>
            Done
          </PillHeroButton>
        ) : (
          <>
            {onCopy && (
              <button
                type="button"
                className={`${styles.sheetBarAction} pill-vdiv`}
                aria-label={`Copy ${liveLabel} metadata`}
                onClick={() => sheetRef.current?.close({ bump: false, onAfterClose: onCopy })}
              >
                <Copy size={14} aria-hidden="true" />
                <span>Copy</span>
              </button>
            )}
            {onEditLyrics && !isCue && (
              <button
                type="button"
                className={`${styles.sheetBarAction} pill-vdiv`}
                aria-label={`Edit ${liveLabel} lyrics`}
                onClick={onEditLyrics}
              >
                <FileText size={14} aria-hidden="true" />
                <span>Lyrics</span>
              </button>
            )}
            <PillHeroButton type="submit" form={formId}>
              {savedFlash ? (
                <>
                  <Check size={14} aria-hidden="true" />
                  Saved
                </>
              ) : (
                'Save'
              )}
            </PillHeroButton>
          </>
        )
      }
    >
      {timingOpen ? (
        <SectionTiming
          initial={timing ?? section}
          preview={preview}
          aside={(next) => estimateRows(next)}
          inherited={inherited}
          meter={sectionMeter(meter, sections, section.id)}
          formId={formId}
          onDone={(next) => {
            setTiming(next);
            backToSection();
          }}
        />
      ) : (
        <>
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
                <div className={styles.liveTitleRow}>
                  <span className={styles.liveTitle}>{liveLabel}</span>
                  {!isCue && (
                    <span
                      className={styles.liveBars}
                      data-uncertain={showConfirmChip ? 'true' : undefined}
                      data-empty={!trimmedBars ? 'true' : undefined}
                    >
                      {trimmedBars ? (showConfirmChip ? `${trimmedBars}?` : trimmedBars) : '—'}
                    </span>
                  )}
                </div>
                {subtitle && <p className={styles.liveSubtitle}>{subtitle}</p>}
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
                    setHighlightOverride(option.value);
                    setHighlightTouched(true);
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
                <button
                  type="button"
                  className={styles.headerToggle}
                  aria-expanded={typesExpanded}
                  onClick={() => setTypesExpanded((open) => !open)}
                >
                  <span>{typesExpanded ? 'Compact' : 'All types'}</span>
                  {typesExpanded ? (
                    <ChevronUp size={13} aria-hidden="true" />
                  ) : (
                    <ChevronDown size={13} aria-hidden="true" />
                  )}
                </button>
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
                    setIsCue(false);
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
                    data-type-chip
                    className={styles.choiceChip}
                    style={{ '--chip-tone': ROLE_TONES[value] } as CSSProperties}
                    aria-pressed={!isCue && !useCustomTitle && role === value}
                    onClick={() => {
                      setIsCue(false);
                      setRole(value);
                      setRoleTouched(true);
                      setUseCustomTitle(false);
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
                      setIsCue(true);
                      setUseCustomTitle(false);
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
                    flushSync(() => {
                      setIsCue(false);
                      setUseCustomTitle(!useCustomTitle);
                    });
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
                    onChange={(event) => setCustomTitle(event.target.value)}
                  />
                  <button
                    type="button"
                    className={styles.resetAutoBtn}
                    onClick={() => {
                      setUseCustomTitle(false);
                      setCustomTitle('');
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
                  {estimate !== undefined && (
                    <button
                      type="button"
                      className={styles.confirmBarsChip}
                      aria-pressed={automatic}
                      onClick={() => setRestoreEstimate(!automatic)}
                    >
                      {automatic && <Check size={12} aria-hidden="true" />}
                      {automatic ? 'Automatic' : `Use estimate · ${estimate}`}
                    </button>
                  )}
                  {showConfirmChip && (
                    <button
                      type="button"
                      className={styles.confirmBarsChip}
                      onClick={() => setBarsConfirmed(true)}
                    >
                      <Check size={12} aria-hidden="true" />
                      <span>Confirm {initialBars}</span>
                    </button>
                  )}
                </div>
                <div className={styles.barsRow} role="group" aria-labelledby={`${formId}-bars`}>
                  {BAR_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`${styles.choiceChip} ${styles.barChip}`}
                      aria-pressed={trimmedBars === preset}
                      onClick={() => {
                        setBarsText(preset);
                        setBarsConfirmed(true);
                      }}
                    >
                      {preset}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={styles.choiceChip}
                    aria-pressed={trimmedBars === ''}
                    onClick={() => {
                      setBarsText('');
                      setBarsConfirmed(true);
                    }}
                  >
                    Unset
                  </button>
                  <input
                    id={`${formId}-bars-input`}
                    className={styles.barsCustomInput}
                    aria-label="Bar count or expression"
                    placeholder="Other"
                    value={barsText}
                    maxLength={400}
                    onChange={(event) => setBarsText(event.target.value)}
                  />
                </div>
              </div>
            )}

            {!isCue && (
              <button
                type="button"
                ref={timingLink}
                className={timingStyles.link}
                onClick={() => {
                  setTimingOpen(true);
                  requestAnimationFrame(() =>
                    document
                      .getElementById(formId)
                      ?.querySelector<HTMLButtonElement>('button:not(:disabled)')
                      ?.focus({ preventScroll: true }),
                  );
                }}
              >
                Timing
                <span>
                  {timingLabel(timing ?? section, sectionMeter(meter, sections, section.id)) ||
                    (inherited ? `Inherit · ${inherited} BPM` : 'Set tempo')}{' '}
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
                placeholder={isCue ? 'e.g. Stop on beat 1' : 'e.g. Cross-stick, open hats on bar 5'}
                onFocus={(event) => {
                  const len = event.currentTarget.value.length;
                  event.currentTarget.setSelectionRange(len, len);
                }}
                onChange={(event) => setNotes(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    submitDraft();
                  }
                }}
              />
            </div>
            <SheetAttachments
              draft={music}
              onChange={setMusic}
              meter={sectionMeter(meter, sections, section.id)}
              label={isCue ? cueLabel(notes) : liveLabel}
              reuse={{
                ...reusePlaces(previewSections, previewSection, (item) =>
                  // Without numbers, sections of a type would all share one name.
                  sheetLabel(
                    item,
                    previewSections,
                    prefs.sectionNumbering === 'never' ? 'auto' : prefs.sectionNumbering,
                  ),
                ),
                choices: reuse,
                onChange: setReuse,
              }}
            />
            {estimateRows()}
          </form>
        </>
      )}
    </PillSheet>
  );
}
