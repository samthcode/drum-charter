'use client';

import {
  Fragment,
  Suspense,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { FileText, Plus, TextCursorInput } from 'lucide-react';
import type { Chart, LyricCue, LyricSource, Section } from '@/lib/model';
import type { Preferences } from '@/lib/preferences';
import { sectionBars } from '@/lib/bar-count';
import { lyricCuesForSection } from '@/lib/cut';
import { cueLyrics } from '@/lib/lyric-links';
import { buildSectionTimeline } from '@/lib/play-follow';
import { SectionEditSheetLazy as SectionEditSheet } from './chart-subviews';
import { MOTION_SPRING, prefersReducedMotion } from '@/lib/motion';
import {
  barText,
  insertSheetLine,
  isUncertainBars,
  nextSheetHighlight,
  noteText,
  sheetDisplayRole,
  sheetHighlight,
  sheetLabel,
  timelineTempoChanges,
  type TimelineTempo,
  type SectionEditDraft,
} from '@/lib/sheet';
import { shownTempo, tempoText, tempoWords, type Tempo, type TempoUnit } from '@/lib/tempo-unit';
import { InlineMusic, CueMusic } from './sheet-music';
import { SectionLyrics } from './section-lyrics';
import type { SectionEditField, SectionSheetDraft, SheetMediaTimePick } from './section-edit-sheet';
import type { Arrange } from './use-arrange';
import { usePreferences } from './preferences';
import { useToast } from './toast';
import { Button } from './ui';

type Change = (fn: (chart: Chart) => void, remember?: boolean) => void;
const HIGHLIGHT_NAME = { purple: 'Orchid', amber: 'Amber', crimson: 'Crimson', none: 'Off' };

let cachedMeasureContext: CanvasRenderingContext2D | null | undefined;
function getMeasureContext() {
  if (cachedMeasureContext === undefined && typeof document !== 'undefined')
    cachedMeasureContext = document.createElement('canvas').getContext('2d');
  return cachedMeasureContext ?? null;
}

export function timelineRowAttributes(
  section: Section,
  defaultHighlights: Preferences['defaultHighlights'] = 'chorus-bridge',
) {
  const highlight = sheetHighlight(section, defaultHighlights);
  return {
    'data-role': section.cue ? undefined : sheetDisplayRole(section.role),
    'data-cue': section.cue || undefined,
    'data-fermata': section.fermata || undefined,
    'data-highlight': highlight === 'none' ? section.highlight : highlight,
  };
}

export function TimelineNode({ section, ref }: { section: Section; ref?: Ref<HTMLSpanElement> }) {
  return (
    <span
      ref={ref}
      className="timeline-node"
      data-kind={
        section.cue
          ? 'cue'
          : section.fermata
            ? 'fermata'
            : sheetDisplayRole(section.role) === 'chorus'
              ? 'chorus'
              : 'section'
      }
    />
  );
}

function TimelineBpm({ tempo }: { tempo: Tempo }) {
  const text = tempoText(tempo);
  return (
    <span className="timeline-bpm">
      {text.endsWith(' BPM') ? (
        <>
          {text.slice(0, -4)} <small>BPM</small>
        </>
      ) : (
        <>
          <span aria-hidden="true">{text}</span>
          <span className="sr-only">{tempoWords(tempo)}</span>
        </>
      )}
    </span>
  );
}

function TimelineRamp({
  bar,
  toBar,
  from,
  to,
  direction,
}: {
  bar: number;
  toBar: number | 'end';
  from: Tempo;
  to: Tempo;
  direction?: 'up' | 'down';
}) {
  const fromShown = shownTempo(from).bpm;
  const toText = tempoText(to);
  const toBpm = toText.endsWith(' BPM') ? toText.slice(0, -4) : null;
  const unitEq = !toBpm && toText.includes(' = ') ? toText.split(' = ') : null;
  const arrive = toBar === 'end' ? 'End' : String(toBar);
  const arrow = direction === 'down' ? '↘' : '↗';
  const words = `${direction === 'down' ? 'Slow down' : 'Speed up'} from ${tempoWords(from)} to ${tempoWords(to)}, bar ${bar} to ${toBar === 'end' ? 'end of section' : `bar ${toBar}`}`;
  return (
    <span className="timeline-ramp">
      <span className="timeline-ramp-part" aria-hidden="true">
        <span className="timeline-ramp-token">
          <span className="timeline-tempo-dir">{arrow}</span>Bar
        </span>{' '}
        <span className="timeline-ramp-token">{bar}</span> →{' '}
        <span className="timeline-ramp-token">{arrive} ·</span>
      </span>{' '}
      <span className="timeline-ramp-part" aria-hidden="true">
        <span className="timeline-ramp-token">{fromShown}</span> →{' '}
        {toBpm ? (
          <>
            <span className="timeline-ramp-token">{toBpm}</span> <small>BPM</small>
          </>
        ) : unitEq ? (
          <>
            <span className="timeline-ramp-token">{unitEq[0]} =</span>{' '}
            <span className="timeline-ramp-token">{unitEq[1]}</span>
          </>
        ) : (
          <span className="timeline-ramp-token">{toText}</span>
        )}
      </span>
      <span className="sr-only">{words}</span>
    </span>
  );
}

export function TimelineCueLyrics({ section }: { section: Section }) {
  const text = cueLyrics(section)
    .map((line) => line.text)
    .join(' · ');
  return text ? <span className="timeline-cue-lyric">{text}</span> : null;
}

/** Written lyric cues belonging to a section, kept visually distinct from orchid pinned lines. */
export function TimelineLyricCues({
  cues,
  paired,
}: {
  cues: readonly LyricCue[];
  paired?: boolean;
}) {
  if (!cues.length) return null;
  return (
    <div className="timeline-lyric-cues" aria-label="Written lyric cues">
      {cues.map((cue, index) => (
        <Fragment key={`${cue.line}-${cue.placement}-${index}`}>
          <span
            className="timeline-lyric-cue"
            data-placement={cue.placement === 'end' ? 'end' : 'between'}
          >
            {cue.placement === 'end' ? (
              <span className="lyric-cue-elbow" aria-hidden="true">
                └
              </span>
            ) : (
              <span className="timeline-lyric-cue-diamond" aria-hidden="true" />
            )}
            <span>{cue.text}</span>
          </span>
          {!paired && <CueMusic cue={cue} />}
        </Fragment>
      ))}
    </div>
  );
}

/**
 * Single unified chart timeline renderer used across the editable chart view,
 * read-only gig mode, song hub arrangement previews, and preferences live preview.
 */
export function ChartTimeline({
  sections,
  only,
  meter,
  songBpm,
  tempoUnit,
  duration,
  source,
  lyricCues,
  editable = false,
  gig = false,
  compact = false,
  showHead = !compact,
  paired = false,
  chartSize,
  onChange,
  onSaveSection,
  arrange,
  checking,
  onCheckEnd,
  onOpenLyrics,
  onCue,
  onEditLyrics,
  onAddLyrics,
  onQuickInput,
  lyricControls,
  playheadRef,
  mediaPick,
}: {
  sections: Section[];
  /** Show only these rows, numbered and timed as part of the whole chart. */
  only?: readonly string[];
  meter?: string;
  songBpm?: number | null;
  tempoUnit?: TempoUnit;
  duration?: number | null;
  source?: LyricSource;
  lyricCues?: readonly LyricCue[];
  editable?: boolean;
  gig?: boolean;
  compact?: boolean;
  showHead?: boolean;
  paired?: boolean;
  chartSize?: number;
  onChange?: Change;
  onSaveSection?: (sectionId: string, draft: SectionEditDraft) => void;
  arrange?: Arrange;
  /** The Check sections pass: these sections, one after another in the section sheet. */
  checking?: readonly string[] | null;
  onCheckEnd?: () => void;
  onOpenLyrics?: (id: string) => void;
  onCue?: (sectionId: string, lineId: string) => void;
  onEditLyrics?: (id: string) => void;
  onAddLyrics?: () => void;
  onQuickInput?: () => void;
  lyricControls?: ReactNode;
  /** Play and follow's spine playhead layer, moved by `usePlayFollow`. */
  playheadRef?: Ref<HTMLSpanElement>;
  /** Reference media bridge for capturing or picking a fermata timestamp on the alignment stage. */
  mediaPick?: {
    source: 'audio' | 'youtube';
    offset: number;
    currentTime: () => number | null;
    pickTime: (opts: {
      label: string;
      initialTime: number;
      onConfirm: (seconds: number) => void;
      onCancel: () => void;
    }) => void;
  } | null;
}) {
  const { prefs } = usePreferences();
  const { showToast } = useToast();
  const listRef = useRef<HTMLOListElement>(null);
  const [editingTarget, setEditingTarget] = useState<{
    id: string;
    field: SectionEditField;
    page?: 'section' | 'timing';
    draft?: SectionSheetDraft;
  } | null>(null);
  const [notice, setNotice] = useState('');

  const tempos = useMemo(
    () => timelineTempoChanges(sections, songBpm ?? null, meter, tempoUnit),
    [sections, songBpm, meter, tempoUnit],
  );
  const fermataMeta = useMemo(() => {
    const map = new Map<
      string,
      { duration: number; overlap: boolean; countIn: boolean; timed: boolean }
    >();
    if (!sections.some((s) => s.fermata)) return map;
    const tl = buildSectionTimeline(sections, {
      bpm: songBpm ?? null,
      meter,
      unit: tempoUnit,
      source,
      duration,
    });
    for (const seg of tl?.segments ?? []) {
      if (seg.fermata) {
        map.set(seg.id, {
          duration: seg.duration,
          overlap: Boolean(seg.fermataOverlap),
          countIn: Boolean(seg.fermataCountIn),
          timed: seg.fermataUntil !== undefined,
        });
      }
    }
    return map;
  }, [sections, songBpm, meter, tempoUnit, source, duration]);
  const labelSignature = useMemo(
    () =>
      sections
        .map((section) => sheetLabel(section, sections, prefs.sectionNumbering) ?? '')
        .join('\u0000'),
    [prefs.sectionNumbering, sections],
  );

  useLayoutEffect(() => {
    if (!labelSignature) return;
    const timeline = listRef.current?.closest<HTMLElement>('.timeline');
    const labels = listRef.current?.querySelectorAll<HTMLElement>('.timeline-section');
    const canvas = getMeasureContext();
    if (!timeline || !canvas || !labels?.length) return;
    const style = getComputedStyle(labels[0]);
    canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    canvas.letterSpacing = style.letterSpacing;
    const width = Math.max(
      80,
      ...[...labels].map((label) => canvas.measureText(label.textContent ?? '').width),
    );
    timeline.style.setProperty('--section-width', `${Math.ceil(width) + 2}px`);
  }, [labelSignature, paired, chartSize, prefs.defaultChartScale]);

  const target =
    editingTarget ?? (checking?.length ? { id: checking[0], field: 'type' as const } : null);
  const activeEdit =
    editable && target
      ? {
          section: sections.find((item) => item.id === target.id),
          field: target.field,
          page: target.page,
          draft: target.draft,
        }
      : null;

  const sheetMediaPick: SheetMediaTimePick | null =
    mediaPick && activeEdit?.section
      ? {
          source: mediaPick.source,
          offset: mediaPick.offset,
          currentTime: mediaPick.currentTime,
          onPick: ({ label, initialTime, timing, draft }) => {
            const targetId = activeEdit.section!.id;
            const targetField = activeEdit.field;
            const offsetAtPick = mediaPick.offset;
            setEditingTarget(null);
            mediaPick.pickTime({
              label,
              initialTime,
              onConfirm: (recordingSeconds) => {
                const until = Math.max(
                  0,
                  Math.round((recordingSeconds - offsetAtPick) * 1000) / 1000,
                );
                setEditingTarget({
                  id: targetId,
                  field: targetField,
                  page: 'timing',
                  draft: {
                    ...draft,
                    timing: { ...timing, fermata: true, fermataUntil: until },
                    manualBars: '',
                    restoreEstimate: false,
                    barsTouched: true,
                    barsConfirmed: false,
                    fermataOnRecording: true,
                  },
                });
              },
              onCancel: () => {
                setEditingTarget({
                  id: targetId,
                  field: targetField,
                  page: 'timing',
                  draft: { ...draft, timing },
                });
              },
            });
          },
        }
      : null;

  function closeEdit() {
    setEditingTarget(null);
    if (checking) onCheckEnd?.();
  }

  function addSectionAtEnd() {
    if (!editable || !onChange) return;
    if (sections.length >= 300) {
      setNotice('A chart can contain up to 300 sections.');
      showToast('Chart limit: 300 sections');
      return;
    }
    let createdId: string | null = null;
    onChange((chart) => {
      const created = insertSheetLine(chart.content.sections);
      if (created) createdId = created.id;
    });
    if (createdId) {
      setEditingTarget({ id: createdId, field: 'type' });
      setNotice('Section added.');
    }
  }

  const cycleHighlight = useCallback(
    (section: Section, label: string, markerNode: HTMLSpanElement | null) => {
      if (!editable || !onChange) return;
      const current = sheetHighlight(section, prefs.defaultHighlights);
      const next = nextSheetHighlight(current);
      onChange((chart) => {
        const target = chart.content.sections.find((item) => item.id === section.id);
        if (target) target.highlight = next;
      });
      setNotice(`${label} highlight: ${HIGHLIGHT_NAME[next]}`);
      if (!prefersReducedMotion()) {
        markerNode?.animate([{ scale: '1' }, { scale: '1.18' }, { scale: '1' }], {
          duration: 220,
          easing: MOTION_SPRING,
        });
      }
    },
    [editable, onChange, prefs.defaultHighlights],
  );

  const openEdit = useCallback((sectionId: string, field: SectionEditField) => {
    void SectionEditSheet.preload();
    setEditingTarget({ id: sectionId, field });
  }, []);

  const showRowLyricButton = Boolean(editable && !paired && onOpenLyrics);
  const showAddLyrics = Boolean(onAddLyrics && !source?.raw.trim() && !source?.lines.length);

  return (
    <div
      className={compact ? 'timeline arrangement-timeline' : 'timeline'}
      data-paired={!compact && paired ? true : undefined}
      data-editable={editable ? 'true' : undefined}
      data-has-lyrics-btn={showRowLyricButton ? 'true' : undefined}
    >
      {!sections.length && !compact && (
        <div className="sheet-empty chart-empty-state">
          <h2>{editable ? 'Start your chart' : 'No sections in this arrangement'}</h2>
          <p>
            {editable
              ? showAddLyrics
                ? 'Add your first section, or bring in lyrics to find the structure.'
                : 'Add your first section, or cut your lyrics into sections.'
              : 'This saved chart has no sections yet.'}
          </p>
          {editable && (
            <div className="button-row">
              <Button id="add-first-section" kind="primary" onClick={addSectionAtEnd}>
                <Plus size={16} aria-hidden="true" />
                Add first section
              </Button>
              {showAddLyrics && <Button onClick={onAddLyrics}>Add lyrics</Button>}
              {onQuickInput && <Button onClick={onQuickInput}>Quick input</Button>}
            </div>
          )}
        </div>
      )}

      {sections.length > 0 && (
        <>
          {showHead && (
            <div className="timeline-head-wrap">
              <div className="timeline-head">
                <span data-col="section">Section</span>
                <span data-col="bars">Bars</span>
                <span data-col="notes">Notes</span>
              </div>
              {paired && (
                <div className="timeline-lyrics-heading">
                  <span>{onCue ? 'Lyrics · tap a line to pin a cue' : 'Lyrics'}</span>
                  {lyricControls}
                </div>
              )}
            </div>
          )}
          <div className="timeline-body">
            <span className="timeline-spine" aria-hidden="true" />
            {playheadRef && (
              // The trail is drawn by the spine itself (see usePlayFollow); this is the dot.
              <span ref={playheadRef} className="timeline-follow" aria-hidden="true">
                <span className="timeline-follow-head" />
              </span>
            )}
            <ol ref={listRef} className="timeline-rows" aria-label="Chart sections">
              {(only ? sections.filter(({ id }) => only.includes(id)) : sections).map((section) => (
                <TimelineRow
                  key={section.id}
                  section={section}
                  tempos={tempos.get(section.id)}
                  fermataMeta={fermataMeta.get(section.id)}
                  sections={sections}
                  source={source}
                  lyricCues={lyricCues}
                  editable={editable}
                  gig={gig}
                  showEstimates={!gig || prefs.gigShowEstimates}
                  compact={compact}
                  paired={paired}
                  showRowLyricButton={showRowLyricButton}
                  defaultHighlights={prefs.defaultHighlights}
                  sectionNumbering={prefs.sectionNumbering}
                  onCycleHighlight={cycleHighlight}
                  onOpenEdit={openEdit}
                  onOpenLyrics={onOpenLyrics}
                  onCue={onCue}
                />
              ))}
            </ol>
          </div>
          {editable && (
            <div className="timeline-add">
              <button type="button" onClick={addSectionAtEnd}>
                <Plus size={14} aria-hidden="true" />
                Add section
              </button>
              {onQuickInput && (
                <button type="button" onClick={onQuickInput}>
                  <TextCursorInput size={14} aria-hidden="true" />
                  Quick input
                </button>
              )}
            </div>
          )}
        </>
      )}

      {activeEdit?.section && onSaveSection && (
        <Suspense fallback={null}>
          <SectionEditSheet
            section={activeEdit.section}
            sections={sections}
            songBpm={songBpm}
            tempoUnit={tempoUnit}
            duration={duration}
            source={source}
            meter={meter}
            initialField={activeEdit.field}
            initialPage={activeEdit.page}
            initialDraft={activeEdit.draft}
            mediaPick={sheetMediaPick}
            subtitle={
              activeEdit.section.lines.find((line) => line.text.trim())?.text ??
              (activeEdit.section.cue ? 'Timeline cue' : undefined)
            }
            onSave={(draft) => {
              onSaveSection(activeEdit.section!.id, draft);
            }}
            walk={{
              ids:
                checking ??
                sections
                  .filter((row) => !row.cue || row.id === activeEdit.section!.id)
                  .map((row) => row.id),
              checking: !!checking,
              onGo: (id) => setEditingTarget({ id, field: activeEdit.field }),
            }}
            arrange={arrange}
            onEditLyrics={
              onEditLyrics && !activeEdit.section.cue
                ? () => {
                    const targetId = activeEdit.section!.id;
                    closeEdit();
                    onEditLyrics(targetId);
                  }
                : undefined
            }
            onClose={closeEdit}
          />
        </Suspense>
      )}

      {!compact && (
        <span className="sr-only" role="status">
          {notice}
        </span>
      )}
    </div>
  );
}

const COUNT_FLASH_MS = 1600;

/** Briefly lights a bar count that changed on its own, so an automatic update is
 * seen. Reduced motion holds a still tint for the same time. */
function useAutoCountFlash(bars: string, auto: boolean) {
  const ref = useRef<HTMLElement | null>(null);
  const previous = useRef(bars);
  useEffect(() => {
    const changed = previous.current !== bars;
    previous.current = bars;
    if (!changed || !auto || !ref.current?.animate) return;
    const tint = 'rgba(244, 244, 246, 0.16)';
    ref.current.animate(
      [
        { backgroundColor: tint },
        { backgroundColor: tint, offset: 0.55 },
        { backgroundColor: 'transparent' },
      ],
      {
        duration: COUNT_FLASH_MS,
        easing: prefersReducedMotion() ? 'steps(1, end)' : 'ease-out',
      },
    );
  }, [bars, auto]);
  return (node: HTMLElement | null) => {
    ref.current = node;
  };
}

const TimelineRow = memo(function TimelineRow({
  section,
  tempos,
  fermataMeta,
  sections,
  source,
  lyricCues,
  editable,
  gig,
  showEstimates,
  compact,
  paired,
  showRowLyricButton,
  defaultHighlights,
  sectionNumbering,
  onCycleHighlight,
  onOpenEdit,
  onOpenLyrics,
  onCue,
}: {
  section: Section;
  tempos?: TimelineTempo[];
  fermataMeta?: { duration: number; overlap: boolean; countIn: boolean; timed: boolean };
  sections: Section[];
  source?: LyricSource;
  lyricCues?: readonly LyricCue[];
  editable: boolean;
  gig: boolean;
  showEstimates: boolean;
  compact: boolean;
  paired: boolean;
  showRowLyricButton: boolean;
  defaultHighlights: Preferences['defaultHighlights'];
  sectionNumbering: Preferences['sectionNumbering'];
  onCycleHighlight: (section: Section, label: string, marker: HTMLSpanElement | null) => void;
  onOpenEdit: (sectionId: string, field: SectionEditField) => void;
  onOpenLyrics?: (id: string) => void;
  onCue?: (sectionId: string, lineId: string) => void;
}) {
  const markerRef = useRef<HTMLSpanElement>(null);
  const label = sheetLabel(section, sections, sectionNumbering);
  const displayLabel = label ?? (section.cue ? 'Cue' : 'Section');
  const highlight = sheetHighlight(section, defaultHighlights);
  const isFermata = Boolean(!section.cue && section.fermata);
  const bars = barText(section);
  const notes = noteText(section);
  const barsRef = useAutoCountFlash(bars, !gig && section.barsAuto === true);
  const tempoId = useId();
  const fermataHint =
    isFermata && !gig && !compact && fermataMeta ? (
      fermataMeta.overlap ? (
        'Overlap'
      ) : fermataMeta.timed ? (
        <>
          {fermataMeta.duration.toFixed(1)}s
          {fermataMeta.countIn && (
            <>
              {' · '}
              <span className="timeline-ramp-token">1-bar cue</span>
            </>
          )}
        </>
      ) : null
    ) : null;
  const noteContent = (
    <>
      {tempos && (
        <span className="timeline-tempos" id={tempoId}>
          {tempos.map(({ bar, toBar, tempo, endTempo, direction, meter, note }) => (
            <span className="timeline-tempo" key={`${bar}-${toBar ?? ''}`}>
              {toBar !== undefined && tempo && endTempo ? (
                <>
                  {meter && (
                    <>
                      <span className="timeline-meter">{meter}</span>
                      {' · '}
                    </>
                  )}
                  <TimelineRamp
                    bar={bar}
                    toBar={toBar}
                    from={tempo}
                    to={endTempo}
                    direction={direction}
                  />
                  {note && ` · ${note}`}{' '}
                </>
              ) : (
                <>
                  {bar > 1 && `Bar ${bar} · `}
                  {meter && <span className="timeline-meter">{meter}</span>}
                  {meter && tempo && ' · '}
                  {tempo && <TimelineBpm tempo={tempo} />}
                  {note && `${meter || tempo ? ' · ' : ''}${note}`}{' '}
                </>
              )}
            </span>
          ))}
        </span>
      )}
      {notes}
      {fermataHint && (
        <span
          className={fermataMeta?.overlap ? 'timeline-fermata-overlap' : 'timeline-fermata-hint'}
        >
          {notes ? ' · ' : ''}
          {fermataHint}
        </span>
      )}
    </>
  );
  const showUncertain = showEstimates && isUncertainBars(section);
  const hasLyrics = !section.cue && section.lines.length > 0;
  const sectionLyricCues = source
    ? lyricCuesForSection(lyricCues, section, source, { pinnedOnly: true })
    : [];

  return (
    <li
      className="timeline-row"
      data-section-id={section.id}
      {...timelineRowAttributes(section, defaultHighlights)}
    >
      <div className="timeline-chart-row">
        <span className="timeline-marker-slot" aria-hidden={!editable || undefined}>
          {editable ? (
            <button
              type="button"
              className="timeline-marker timeline-marker-editable"
              aria-label={`Cycle highlight for ${displayLabel}: ${HIGHLIGHT_NAME[highlight]}`}
              onClick={() => onCycleHighlight(section, displayLabel, markerRef.current)}
            >
              <TimelineNode section={section} ref={markerRef} />
            </button>
          ) : (
            <span className="timeline-marker">
              <TimelineNode section={section} />
            </span>
          )}
        </span>

        <div className="timeline-main">
          <div className="timeline-reading">
            {section.cue ? (
              editable ? (
                <button
                  type="button"
                  className="timeline-cue timeline-edit-cell"
                  data-field="notes"
                  aria-label={`Edit cue: ${notes || 'Cue'}`}
                  onClick={() => onOpenEdit(section.id, 'notes')}
                >
                  {notes || 'Cue'}
                </button>
              ) : (
                <span className="timeline-cue">{notes || 'Cue'}</span>
              )
            ) : editable ? (
              <>
                <button
                  type="button"
                  className="timeline-section timeline-edit-cell"
                  data-field="type"
                  aria-label={`Edit ${displayLabel} type`}
                  onClick={() => onOpenEdit(section.id, 'type')}
                >
                  {displayLabel}
                </button>
                <button
                  type="button"
                  ref={barsRef}
                  className="timeline-bars timeline-edit-cell"
                  data-field="bars"
                  data-empty={!isFermata && !bars ? 'true' : undefined}
                  data-fermata={isFermata ? 'true' : undefined}
                  data-auto={!gig && section.barsAuto ? 'true' : undefined}
                  data-uncertain={showUncertain ? 'true' : undefined}
                  aria-label={
                    isFermata
                      ? `Edit ${displayLabel} fermata`
                      : bars
                        ? `Edit ${displayLabel} bars: ${bars}`
                        : `Add bars for ${displayLabel}`
                  }
                  title={showUncertain ? 'Estimated bar count — tap to confirm or edit' : undefined}
                  onClick={() => onOpenEdit(section.id, 'bars')}
                >
                  {isFermata ? (
                    'Free'
                  ) : bars ? (
                    <>
                      {bars}
                      {showUncertain && (
                        <span className="timeline-bars-uncertain" aria-label="uncertain">
                          ?
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="timeline-empty-hint" aria-hidden="true">
                      —
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className="timeline-notes timeline-edit-cell"
                  data-field="notes"
                  data-empty={!notes && !tempos && !fermataHint ? 'true' : undefined}
                  aria-describedby={tempos ? tempoId : undefined}
                  aria-label={
                    notes ? `Edit ${displayLabel} notes: ${notes}` : `Add note for ${displayLabel}`
                  }
                  onClick={() => onOpenEdit(section.id, 'notes')}
                >
                  {notes || tempos || fermataHint ? (
                    noteContent
                  ) : (
                    <span className="timeline-empty-hint" aria-hidden="true">
                      Add note
                    </span>
                  )}
                </button>
                {showRowLyricButton && (
                  <span className="timeline-lyric-slot">
                    {hasLyrics && (
                      <button
                        type="button"
                        className="timeline-row-lyrics"
                        aria-label={`Read ${displayLabel} lyrics`}
                        title={`Read ${displayLabel} lyrics`}
                        onClick={() => onOpenLyrics!(section.id)}
                      >
                        <FileText size={13} aria-hidden="true" />
                      </button>
                    )}
                  </span>
                )}
              </>
            ) : (
              <>
                {onOpenLyrics && hasLyrics ? (
                  <button
                    type="button"
                    className="timeline-section timeline-section-link"
                    aria-label={`Read ${displayLabel} lyrics`}
                    onClick={() => onOpenLyrics(section.id)}
                  >
                    {displayLabel}
                  </button>
                ) : (
                  <span className="timeline-section">{label}</span>
                )}
                <span
                  ref={barsRef}
                  className="timeline-bars"
                  data-fermata={isFermata ? 'true' : undefined}
                  data-auto={!gig && section.barsAuto ? 'true' : undefined}
                  data-uncertain={showUncertain ? 'true' : undefined}
                  title={
                    showUncertain ? 'Estimated bar count — check against the recording' : undefined
                  }
                >
                  {isFermata ? 'Free' : bars}
                  {showUncertain && (
                    <span className="timeline-bars-uncertain" aria-label="uncertain">
                      ?
                    </span>
                  )}
                </span>
                <span className="timeline-notes">{noteContent}</span>
              </>
            )}
          </div>
        </div>

        <InlineMusic
          sheets={section.sheets}
          bars={section.cue ? undefined : sectionBars(section)}
          owner={`${displayLabel}, row ${sections.indexOf(section) + 1}`}
        />
        <TimelineCueLyrics section={section} />
        <TimelineLyricCues cues={sectionLyricCues} paired={paired} />
      </div>

      {!compact && paired && !section.cue && (
        <div className="timeline-linked-lyrics">
          <SectionLyrics
            section={section}
            source={source}
            lyricCues={lyricCues}
            onCue={onCue ? (lineId) => onCue(section.id, lineId) : undefined}
          />
        </div>
      )}
    </li>
  );
});
