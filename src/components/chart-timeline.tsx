'use client';

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, FileText, Pin, Plus, Trash2 } from 'lucide-react';
import { flip, offset, shift, useFloating } from '@floating-ui/react-dom';
import type { Chart, Section } from '@/lib/model';
import { pluralize } from '@/lib/format';
import { recalculateSectionRoles } from '@/lib/sectioning';
import type { Preferences } from '@/lib/preferences';
import { cueLyrics } from '@/lib/lyric-links';
import { recordDismissedSpot } from '@/lib/bar-detection';
import { MOTION_SPRING, prefersReducedMotion } from '@/lib/motion';
import {
  TimelineCueLyrics,
  TimelineNode,
  TimelineReading,
  timelineRowAttributes,
} from './chart-timeline-reading';
import { SectionLyrics } from './section-lyrics';
import {
  CUSTOM_CURRENT_VALUE,
  CUSTOM_TITLE_VALUE,
  applyBarText,
  applyCue,
  applyNoteText,
  applySheetRole,
  barText,
  blankSheetLine,
  confirmSectionBars,
  insertSheetLine,
  isUncertainBars,
  nextSheetHighlight,
  noteText,
  sheetHighlight,
  sheetLabel,
  sheetTypeOptions,
} from '@/lib/sheet';
import { usePreferences } from './preferences';
import { Select } from './select';
import { useToast } from './toast';
import { Button, Field, PillSheet } from './ui';
import { PillHeroButton } from './pill-dock';
import { trackPopup } from './use-popup';
import { moveTimeline, type TimelineMotion } from './timeline-motion';

type Change = (fn: (chart: Chart) => void, remember?: boolean) => void;
type EditSection = (id: string, fn: (section: Section) => void, remember?: boolean) => boolean;
const HIGHLIGHT_NAME = { purple: 'Orchid', amber: 'Amber', crimson: 'Crimson', none: 'Off' };

let cachedMeasureContext: CanvasRenderingContext2D | null | undefined;
function getMeasureContext() {
  if (cachedMeasureContext === undefined && typeof document !== 'undefined')
    cachedMeasureContext = document.createElement('canvas').getContext('2d');
  return cachedMeasureContext ?? null;
}

export function ChartTimeline({
  sections,
  editing,
  gig = false,
  onChange,
  paired = false,
  onOpenLyrics,
  onCue,
  onEditLyrics,
  onStartEditing,
  onAddLyrics,
  onRelabel,
  lyricControls,
}: {
  sections: Section[];
  editing: boolean;
  gig?: boolean;
  onChange: Change;
  paired?: boolean;
  onOpenLyrics?: (id: string) => void;
  onCue?: (sectionId: string, lineId: string) => void;
  onEditLyrics?: (id: string) => void;
  onStartEditing?: () => void;
  onAddLyrics?: () => void;
  onRelabel?: (sectionId: string, role: Section['role']) => number;
  lyricControls?: ReactNode;
}) {
  const { prefs } = usePreferences();
  const { showToast } = useToast();
  const radioName = useId();
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const list = useRef<HTMLOListElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const selection = useRef<HTMLDivElement>(null);
  const motion = useRef<TimelineMotion>({
    editing,
    paired,
    centres: new Map(),
    fields: new Map(),
    pills: new Map(),
    headers: new Map(),
    animations: new Map(),
  });
  const focusTarget = useRef<string | null>(null);
  const hasSections = sections.length > 0;
  const selectedId = sections.some((section) => section.id === selected)
    ? selected
    : sections[0]?.id;

  useLayoutEffect(() => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>('[data-section-id]') ?? [])];
    const timeline = list.current?.closest<HTMLElement>('.timeline');
    const labels = list.current?.querySelectorAll<HTMLElement>('.timeline-section');
    const canvas = getMeasureContext();
    if (timeline && canvas && labels?.length) {
      const style = getComputedStyle(labels[0]);
      canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      canvas.letterSpacing = style.letterSpacing;
      const width = Math.max(
        80,
        ...[...labels].map((label) => canvas.measureText(label.textContent ?? '').width),
      );
      timeline.style.setProperty('--section-width', `${Math.ceil(width) + 2}px`);
    }
    moveTimeline(rows, motion.current, editing, head.current, paired);
    const selectedRow = rows.find((row) => row.dataset.sectionId === selectedId);
    const pill = selectedRow?.querySelector<HTMLElement>('.timeline-main');
    const placeSelection = () => {
      if (!selectedRow || !pill || !selection.current) return;
      const lyric = selectedRow.querySelector<HTMLElement>('.timeline-edit-lyric');
      const extra = lyric?.offsetHeight ?? 0;
      const top = selectedRow.offsetTop + pill.offsetTop - 44;
      selection.current.style.transform = `translateY(${top}px)`;
      selection.current.style.height = `${pill.offsetHeight + extra + 88}px`;
      selection.current.style.setProperty('--selection-lyric-offset', `${extra}px`);
      selection.current.style.setProperty(
        '--line-tone',
        getComputedStyle(selectedRow).getPropertyValue('--line-tone'),
      );
    };
    placeSelection();
    const observer = new ResizeObserver(placeSelection);
    if (list.current) observer.observe(list.current);
    if (focusTarget.current) {
      document.getElementById(focusTarget.current)?.focus({ preventScroll: true });
      focusTarget.current = null;
    }
    return () => observer.disconnect();
  }, [editing, paired, prefs.sectionNumbering, sections, selectedId]);
  useLayoutEffect(() => {
    const rememberScroll = () => {
      motion.current.scrollTop = window.scrollY;
    };
    rememberScroll();
    window.addEventListener('scroll', rememberScroll, { passive: true });
    return () => window.removeEventListener('scroll', rememberScroll);
  }, [hasSections]);
  useLayoutEffect(
    () => () => motion.current.animations.forEach((animation) => animation.cancel()),
    [],
  );

  const selectedSection = sections.find((section) => section.id === selectedId);
  const selectedLabel = selectedSection
    ? (sheetLabel(selectedSection, sections, prefs.sectionNumbering) ??
      (selectedSection.cue ? 'Cue' : 'Section'))
    : 'Section';

  const update: EditSection = (id, fn, remember = true) => {
    const original = sections.find((section) => section.id === id);
    if (!original) return false;
    const next = structuredClone(original);
    fn(next);
    if (JSON.stringify(original) === JSON.stringify(next)) return false;
    onChange((chart) => {
      const current = chart.content.sections.find((section) => section.id === id);
      if (current) fn(current);
    }, remember);
    return true;
  };

  const relabel = (id: string, value: string) => {
    if (value === 'cue') {
      update(id, (current) => {
        applyCue(current);
      });
      return;
    }
    const original = sections.find((section) => section.id === id);
    if (!original) return;
    const role = value as Section['role'];
    if (
      !original.cue &&
      original.role === role &&
      original.locked &&
      original.titleMode !== 'custom'
    ) {
      return;
    }
    let updatedCount = 0;
    if (onRelabel) {
      updatedCount = onRelabel(id, role);
    } else {
      onChange((chart) => {
        const current = chart.content.sections.find((section) => section.id === id);
        if (!current) return;
        applySheetRole(current, role);
        const result = recalculateSectionRoles(chart.content.sections, current.id);
        updatedCount = result.updatedIds.length;
      });
    }
    if (updatedCount > 0) {
      const summary = `Updated ${pluralize(updatedCount, 'other section')}`;
      setNotice(`${summary}. Undo is available.`);
    }
  };

  function insert(beside?: string, position: 'above' | 'below' = 'below') {
    if (sections.length >= 300) {
      setNotice('A chart can contain up to 300 sections.');
      showToast('Chart limit: 300 sections');
      return;
    }
    onChange((chart) => {
      const created = insertSheetLine(chart.content.sections, beside, position);
      if (!created) {
        setNotice('A chart can contain up to 300 sections.');
        showToast('Chart limit: 300 sections');
        return;
      }
      setSelected(created.id);
      focusTarget.current = `line-type-${created.id}`;
      setNotice('Section added. Undo is available in More.');
    });
  }

  const hasIntro = sections.some((section) => !section.cue && section.role === 'intro');
  const hasOutro = sections.some((section) => !section.cue && section.role === 'outro');

  function insertBookend(role: 'intro' | 'outro') {
    if (sections.length >= 300) {
      setNotice('A chart can contain up to 300 sections.');
      showToast('Chart limit: 300 sections');
      return;
    }
    onChange((chart) => {
      const created = blankSheetLine();
      applySheetRole(created, role);
      if (role === 'intro') chart.content.sections.unshift(created);
      else chart.content.sections.push(created);
      setSelected(created.id);
      focusTarget.current = `line-bars-${created.id}`;
      setNotice(`${role === 'intro' ? 'Intro' : 'Outro'} added. Undo is available in More.`);
    });
  }

  function nextLine(id: string) {
    const next = sections[sections.findIndex((section) => section.id === id) + 1];
    if (next)
      document.getElementById(`${next.cue ? 'line-notes' : 'line-bars'}-${next.id}`)?.focus();
    else insert(id);
  }

  function remove() {
    const index = sections.findIndex((section) => section.id === selectedId);
    const neighbor = sections[index + 1] ?? sections[index - 1];
    focusTarget.current = neighbor ? `line-select-${neighbor.id}` : 'add-first-section';
    onChange((chart) => {
      const target = chart.content.sections.find((section) => section.id === selectedId);
      if (target) recordDismissedSpot(chart, target);
      chart.content.sections = chart.content.sections.filter(
        (section) => section.id !== selectedId,
      );
    });
    setSelected(neighbor?.id ?? null);
    setNotice('Section removed. Undo is available in More.');
  }

  return (
    <div className="timeline" data-paired={paired}>
      {!sections.length && !editing && (
        <div className="sheet-empty chart-empty-state">
          <h2>{onStartEditing ? 'Start your chart' : 'No sections in this arrangement'}</h2>
          <p>
            {onStartEditing
              ? 'Add your first section, or bring in lyrics to find the structure.'
              : 'This saved chart has no sections yet.'}
          </p>
          {onStartEditing && (
            <div className="button-row">
              <Button
                kind="primary"
                onClick={() => {
                  onStartEditing();
                  insert();
                }}
              >
                Add first section
              </Button>
              {onAddLyrics && <Button onClick={onAddLyrics}>Add lyrics</Button>}
            </div>
          )}
        </div>
      )}
      {!sections.length && editing && (
        <div className="sheet-empty chart-empty-state">
          <h2>Add your first section</h2>
          <p>Add a section, or leave a cue on its own line.</p>
          <div className="button-row">
            <Button id="add-first-section" kind="primary" onClick={() => insert()}>
              <Plus size={16} aria-hidden="true" /> Add section
            </Button>
            {onAddLyrics && <Button onClick={onAddLyrics}>Add lyrics</Button>}
          </div>
        </div>
      )}
      {sections.length > 0 && (
        <>
          <div className="timeline-head-wrap">
            <div className="timeline-head" ref={head}>
              <span data-col="section">Section</span>
              <span data-col="bars">Bars</span>
              <span data-col="notes">Notes</span>
              <span className="timeline-select-heading" aria-hidden="true">
                Select
              </span>
            </div>
            {paired && (
              <div className="timeline-lyrics-heading">
                <span>Lyrics · tap a line to pin a cue</span>
                {lyricControls}
              </div>
            )}
          </div>
          <div className="timeline-body">
            <span className="timeline-spine" aria-hidden="true" />
            {editing && !hasIntro && (
              <button
                type="button"
                className="timeline-bookend"
                data-position="start"
                onClick={() => insertBookend('intro')}
              >
                <span>
                  <Plus size={12} aria-hidden="true" /> Add intro
                </span>
              </button>
            )}
            <ol className="timeline-rows" ref={list}>
              {sections.map((section) => (
                <TimelineRow
                  key={section.id}
                  section={section}
                  sections={sections}
                  editing={editing}
                  gig={gig}
                  selected={editing && selectedId === section.id}
                  onSelect={() => setSelected(section.id)}
                  onUpdate={update}
                  onRelabel={relabel}
                  onNext={() => nextLine(section.id)}
                  onNotice={setNotice}
                  paired={paired}
                  radioName={radioName}
                  onOpenLyrics={onOpenLyrics}
                  onCue={onCue}
                  defaultHighlights={prefs.defaultHighlights}
                  sectionNumbering={prefs.sectionNumbering}
                  barSuggestions={prefs.barSuggestions}
                />
              ))}
            </ol>
            {editing && !hasOutro && (
              <button
                type="button"
                className="timeline-bookend"
                data-position="end"
                onClick={() => insertBookend('outro')}
              >
                <span>
                  <Plus size={12} aria-hidden="true" /> Add outro
                </span>
              </button>
            )}
            <div
              ref={selection}
              className="timeline-selection"
              data-active={editing}
              inert={!editing}
              aria-hidden={!editing}
            >
              <span className="timeline-selection-cap" aria-hidden="true" />
              <span className="timeline-selected-spine" aria-hidden="true" />
              {(['above', 'below'] as const).map((position) => (
                <button
                  key={position}
                  type="button"
                  className="timeline-insert"
                  data-position={position}
                  disabled={!editing}
                  onClick={() => insert(selectedId ?? undefined, position)}
                  aria-label={`Add ${position} ${selectedLabel}`}
                >
                  <span>
                    <Plus size={12} aria-hidden="true" /> Add {position}
                  </span>
                </button>
              ))}
              {onEditLyrics && selectedSection && !selectedSection.cue && (
                <button
                  type="button"
                  className="timeline-edit-lyrics"
                  disabled={!editing}
                  aria-label={`Edit ${selectedLabel} lyrics`}
                  onClick={() => onEditLyrics(selectedSection.id)}
                >
                  <FileText size={13} aria-hidden="true" /> Lyrics
                </button>
              )}
              <button
                type="button"
                className="timeline-remove"
                aria-label="Delete selected section"
                disabled={!editing}
                onClick={remove}
              >
                <Trash2 size={13} aria-hidden="true" /> Delete
              </button>
            </div>
          </div>
        </>
      )}
      <span className="sr-only" role="status">
        {notice}
      </span>
    </div>
  );
}

function TimelineRow({
  section,
  sections,
  editing,
  gig,
  selected,
  radioName,
  onSelect,
  onUpdate,
  onRelabel,
  onNext,
  onNotice,
  paired,
  onOpenLyrics,
  onCue,
  defaultHighlights,
  sectionNumbering,
  barSuggestions,
}: {
  section: Section;
  sections: Section[];
  editing: boolean;
  gig: boolean;
  selected: boolean;
  radioName: string;
  onSelect: () => void;
  onUpdate: EditSection;
  onRelabel: (id: string, value: string) => void;
  onNext: () => void;
  onNotice: (message: string) => void;
  paired: boolean;
  onOpenLyrics?: (id: string) => void;
  onCue?: (sectionId: string, lineId: string) => void;
  defaultHighlights: Preferences['defaultHighlights'];
  sectionNumbering: Preferences['sectionNumbering'];
  barSuggestions: readonly string[];
}) {
  const label =
    sheetLabel(section, sections, sectionNumbering) ?? (section.cue ? 'Cue' : 'Section');
  const highlight = sheetHighlight(section, defaultHighlights);
  const cue = Boolean(section.cue);
  const uncertainBars = isUncertainBars(section);
  const savedBars = barText(section),
    savedNotes = noteText(section);
  const [bars, setBars] = useState(savedBars),
    [notes, setNotes] = useState(savedNotes);
  const [seenBars, setSeenBars] = useState(savedBars),
    [seenNotes, setSeenNotes] = useState(savedNotes);
  const startHistory = useRef(true);
  const marker = useRef<HTMLSpanElement>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [naming, setNaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  if (seenBars !== savedBars) {
    setSeenBars(savedBars);
    if (bars.trim() !== savedBars) setBars(savedBars);
  }
  if (seenNotes !== savedNotes) {
    setSeenNotes(savedNotes);
    if (notes.trim() !== savedNotes) setNotes(savedNotes);
  }
  const {
    refs: { setReference, setFloating },
    floatingStyles,
  } = useFloating({
    open: editing && suggesting,
    whileElementsMounted: trackPopup,
    placement: 'bottom',
    strategy: 'fixed',
    middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 })],
  });
  const { value: type, options } = sheetTypeOptions(section, sections, sectionNumbering);

  function begin() {
    onSelect();
    startHistory.current = true;
  }
  function write(field: 'bars' | 'notes', value: string) {
    if (field === 'bars') setBars(value);
    else setNotes(value);
    const changed = onUpdate(
      section.id,
      (current) => {
        if (field === 'bars') applyBarText(current, value);
        else applyNoteText(current, value);
      },
      startHistory.current,
    );
    if (changed) startHistory.current = false;
  }
  function confirmBars() {
    if (!uncertainBars) return;
    onUpdate(
      section.id,
      (current) => {
        confirmSectionBars(current);
      },
      true,
    );
    onNotice(`Confirmed ${savedBars} bars for ${label}`);
  }
  function key(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (event.currentTarget.dataset.field === 'bars' && uncertainBars) confirmBars();
      setSuggesting(false);
      onNext();
    }
    if (event.key === 'Escape') {
      setSuggesting(false);
      event.currentTarget.blur();
    }
    if (event.key === 'ArrowDown' && event.currentTarget.dataset.field === 'bars') {
      event.preventDefault();
      setSuggesting(true);
      requestAnimationFrame(() =>
        document
          .getElementById(`bar-presets-${section.id}`)
          ?.querySelector<HTMLButtonElement>('button')
          ?.focus(),
      );
    }
  }

  return (
    <li
      className="timeline-row"
      data-section-id={section.id}
      {...timelineRowAttributes(section, defaultHighlights)}
      data-selected={selected}
      onClick={(event) => {
        if (
          editing &&
          !(event.target as Element).closest('button,input,select,label,[role="listbox"]')
        )
          onSelect();
      }}
    >
      <div className="timeline-chart-row">
        <span className="timeline-marker-slot">
          <button
            type="button"
            className="timeline-marker"
            disabled={!editing}
            aria-hidden={!editing}
            aria-label={`Cycle highlight for ${label}: ${HIGHLIGHT_NAME[highlight]}`}
            onClick={() => {
              const next = nextSheetHighlight(highlight);
              onUpdate(section.id, (current) => {
                current.highlight = next;
              });
              onNotice(`${label} highlight: ${HIGHLIGHT_NAME[next]}`);
              if (!prefersReducedMotion())
                marker.current?.animate([{ scale: '1' }, { scale: '1.18' }, { scale: '1' }], {
                  duration: 220,
                  easing: MOTION_SPRING,
                });
            }}
          >
            <TimelineNode section={section} ref={marker} />
          </button>
        </span>
        <div className="timeline-main">
          <span className="timeline-pill" aria-hidden="true" />
          <TimelineReading
            section={section}
            sections={sections}
            editing={editing}
            hideUncertain={gig}
            numbering={sectionNumbering}
            onOpenLyrics={onOpenLyrics}
          />
          <div className="timeline-editing" inert={!editing} aria-hidden={!editing}>
            <div className="timeline-type-cell timeline-field-cell" onFocus={onSelect}>
              <Select
                id={`line-type-${section.id}`}
                value={type}
                options={options}
                ariaLabel="Section type"
                className="timeline-type-trigger"
                disabled={!editing}
                trackAnimation
                onValueChange={(value) => {
                  if (value === CUSTOM_CURRENT_VALUE) return;
                  if (value === CUSTOM_TITLE_VALUE) {
                    setTitleDraft(label);
                    document.getElementById(`line-type-${section.id}`)?.focus();
                    setNaming(true);
                    return;
                  }
                  onRelabel(section.id, value);
                }}
              />
            </div>
            <div className="timeline-bar-cell timeline-field-cell">
              <input
                id={`line-bars-${section.id}`}
                ref={setReference}
                className="timeline-bars-input"
                data-field="bars"
                data-uncertain={uncertainBars ? 'true' : undefined}
                aria-label="Bars"
                aria-controls={editing && suggesting ? `bar-presets-${section.id}` : undefined}
                disabled={!editing || cue}
                value={bars}
                placeholder="—"
                maxLength={400}
                onFocus={() => {
                  begin();
                  setSuggesting(true);
                }}
                onClick={() => setSuggesting(true)}
                onChange={(event) => write('bars', event.target.value)}
                onBlur={(event) => {
                  if (
                    !(event.relatedTarget as Element | null)?.closest(`#bar-presets-${section.id}`)
                  )
                    setSuggesting(false);
                  setBars(savedBars);
                }}
                onKeyDown={key}
              />
            </div>
            <div className="timeline-notes-cell timeline-field-cell">
              <input
                id={`line-notes-${section.id}`}
                className="timeline-notes-input"
                aria-label={cue ? 'Cue' : 'Notes'}
                disabled={!editing}
                value={notes}
                placeholder={cue ? 'Cue' : 'Add note'}
                maxLength={cue ? 400 : 10000}
                onFocus={() => {
                  begin();
                  setSuggesting(false);
                }}
                onChange={(event) => write('notes', event.target.value)}
                onBlur={() => setNotes(savedNotes)}
                onKeyDown={key}
              />
            </div>
            <label className="timeline-selector">
              <input
                id={`line-select-${section.id}`}
                type="radio"
                name={radioName}
                checked={selected}
                disabled={!editing}
                aria-label={`Select ${label}`}
                onChange={onSelect}
              />
            </label>
          </div>
        </div>
        {!editing && <TimelineCueLyrics section={section} />}
        {editing &&
          selected &&
          !cue &&
          (() => {
            const pinnedCues = cueLyrics(section).filter((line) => line.text.trim());
            const firstLine = section.lines.find((line) => line.text.trim());
            const targetLine = pinnedCues[0] ?? firstLine;
            if (!targetLine) return null;
            const pinned = section.cueIds.includes(targetLine.id);
            const extraCount = Math.max(0, pinnedCues.length - 1);
            const isFirst = targetLine.id === firstLine?.id;
            return (
              <div className="timeline-edit-lyric" data-pinned={pinned}>
                <span className="timeline-edit-lyric-text">
                  {targetLine.text}
                  {extraCount > 0 ? ` (+${extraCount})` : ''}
                </span>
                {onCue && (
                  <button
                    type="button"
                    className="timeline-pin-lyric"
                    aria-pressed={pinned}
                    aria-label={
                      isFirst
                        ? pinned
                          ? `Unpin first lyric for ${label}`
                          : `Pin first lyric for ${label}`
                        : pinned
                          ? `Unpin lyric cue for ${label}`
                          : `Pin lyric cue for ${label}`
                    }
                    onClick={() => {
                      onCue(section.id, targetLine.id);
                      onNotice(
                        pinned
                          ? `Unpinned ${isFirst ? 'first lyric' : 'lyric cue'} for ${label}`
                          : `Pinned ${isFirst ? 'first lyric' : 'lyric cue'} for ${label}`,
                      );
                    }}
                  >
                    <Pin size={13} aria-hidden="true" /> {pinned ? 'Pinned' : 'Pin'}
                  </button>
                )}
              </div>
            );
          })()}
      </div>
      {naming && (
        <PillSheet
          title="Section title"
          onClose={() => setNaming(false)}
          closeLabel="Cancel"
          initialFocus="input"
          actions={
            <>
              <button
                type="button"
                className="pill-cell pill-flex pill-vdiv"
                onClick={() => {
                  onUpdate(section.id, (current) => {
                    current.titleMode = 'auto';
                  });
                  setNaming(false);
                }}
              >
                <small aria-hidden="true">Reset</small>
                <strong>Use automatic title</strong>
              </button>
              <PillHeroButton
                type="submit"
                form={`section-title-form-${section.id}`}
                disabled={!titleDraft.trim()}
              >
                Save
              </PillHeroButton>
            </>
          }
        >
          <form
            id={`section-title-form-${section.id}`}
            onSubmit={(event) => {
              event.preventDefault();
              if (!titleDraft.trim()) return;
              onUpdate(section.id, (current) => {
                current.name = titleDraft.trim();
                current.titleMode = 'custom';
                current.locked = true;
              });
              setNaming(false);
            }}
          >
            <Field label="Section title">
              <input
                required
                maxLength={300}
                value={titleDraft}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => setTitleDraft(event.target.value)}
              />
            </Field>
          </form>
        </PillSheet>
      )}
      {paired && (
        <div className="timeline-linked-lyrics">
          <SectionLyrics
            section={section}
            onCue={onCue ? (lineId) => onCue(section.id, lineId) : undefined}
          />
        </div>
      )}
      {editing &&
        suggesting &&
        !cue &&
        createPortal(
          <div
            ref={setFloating}
            id={`bar-presets-${section.id}`}
            className="timeline-bar-presets"
            role="group"
            aria-label="Common bar lengths"
            style={
              {
                ...floatingStyles,
                '--bar-index': barSuggestions.indexOf(bars.trim()),
              } as CSSProperties
            }
            onMouseDown={(event) => event.preventDefault()}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setSuggesting(false);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                document.getElementById(`line-bars-${section.id}`)?.focus();
                setSuggesting(false);
              }
            }}
          >
            {uncertainBars ? (
              <button
                type="button"
                className="timeline-bar-confirm"
                aria-label={`Confirm ${savedBars} bars`}
                onClick={() => {
                  confirmBars();
                  setSuggesting(false);
                }}
              >
                <Check size={13} aria-hidden="true" />
                <span>Confirm {savedBars}</span>
              </button>
            ) : (
              <span>Bars</span>
            )}
            <div className="timeline-bar-options">
              <span
                className="timeline-bar-plate"
                data-visible={barSuggestions.includes(bars.trim())}
                aria-hidden="true"
              />
              {barSuggestions.map((count) => (
                <button
                  key={count}
                  type="button"
                  aria-label={`Use ${count} bars`}
                  aria-pressed={bars.trim() === count}
                  onClick={() => {
                    startHistory.current = true;
                    write('bars', count);
                    startHistory.current = true;
                  }}
                >
                  {count}
                </button>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </li>
  );
}
