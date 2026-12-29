import { parseBarCount, sectionBars } from './bar-count';
import { pluralize } from './format';
import {
  barMeters,
  sectionTimings,
  vocalEntryLabel,
  vocalEntryText,
  vocalOffset,
} from './section-tempo';
import { timingOptions } from './song-tempo';
import { sameTempo, tempoText, type Tempo, type TempoUnit } from './tempo-unit';
import { syncChartRanges } from './cut';
import {
  applyAutoTimingToChart,
  canAutoUpdateBars,
  computeSectionBarSuggestions,
  hasValidLyricTiming,
  type BarSnapResult,
  type SongTiming,
} from './bar-detection';
import { reconcileSheets, type DrumSheet } from './drums';
import {
  contentHash,
  contentSheetIds,
  ensureUniqueSheetIds,
  newSection,
  resolveSectionTitles,
  setSectionCustomTitle,
  setSectionRole,
  type Chart,
  type LyricSource,
  type Role,
  type Section,
} from './model-core';
import type { Preferences } from './preferences-core';
import { followCount, scorePlaces, silencedNote } from './score-moves';
import { reuseSheets, type ReuseChoices, type ScoresBegan } from './score-reuse';
import { recalculateSectionRoles } from './sectioning';
import { hasAnalysisBaseline, isUntouchedLyricStart } from './slicing-state';

export const SHEET_ROLES = [
  ['intro', 'Intro'],
  ['re-intro', 'Re-intro'],
  ['verse', 'Verse'],
  ['pre-chorus', 'Pre-chorus'],
  ['chorus', 'Chorus'],
  ['post-chorus', 'Post-chorus'],
  ['bridge', 'Bridge'],
  ['breakdown', 'Breakdown'],
  ['instrumental', 'Instrumental'],
  ['solo', 'Solo'],
  ['outro', 'Outro'],
] as const satisfies readonly (readonly [Role, string])[];

export function sheetDisplayRole(role: Role): Role {
  return role;
}

export const HIGHLIGHTS = ['crimson', 'amber', 'purple'] as const;
export type Highlight = (typeof HIGHLIGHTS)[number] | 'none';

export function sheetHighlight(
  section: Pick<Section, 'highlight' | 'role' | 'cue'>,
  defaultHighlights: 'chorus-bridge' | 'chorus-only' | 'none' = 'chorus-bridge',
): Highlight {
  if (section.highlight !== undefined) return section.highlight;
  if (section.cue) return 'crimson';
  if (defaultHighlights === 'none') return 'none';
  const role = sheetDisplayRole(section.role);
  if (defaultHighlights === 'chorus-only') return role === 'chorus' ? 'purple' : 'none';
  return ['chorus', 'bridge'].includes(role) ? 'purple' : 'none';
}

/** Lines the sheet shows. Unconfirmed candidates stay in the chart and stay off the page. */
export function sheetLines(sections: readonly Section[]): Section[] {
  return sections.filter((section) => !section.candidate);
}

/** A chart remembers the view last chosen on it; otherwise the Settings default decides. */
export function preferredView(
  chart: Chart,
  options?: { defaultView?: Preferences['defaultView'] },
): 'chart' | 'lyrics' {
  if (chart.view) return chart.view;
  const hasSections = chart.content.sections.some((section) => !section.candidate);
  const hasLyrics = chart.source.raw.trim().length > 0 || chart.source.lines.length > 0;
  const pref = options?.defaultView ?? 'smart';
  if (pref === 'chart') return 'chart';
  if (pref === 'lyrics' && hasLyrics) return 'lyrics';
  return !hasSections && hasLyrics ? 'lyrics' : 'chart';
}

/** True when the chart already has source lyrics or any section-level lyric copy. */
export function chartHasLyrics(chart: Pick<Chart, 'source' | 'content'>): boolean {
  return Boolean(
    chart.source.raw.trim() ||
    chart.source.lines.length > 0 ||
    chart.content.sections.some((section) => section.lines.length > 0),
  );
}

/** The chart chip is only for an empty chart that has never been detected. */
export function showAutoDetect(chart: Chart): boolean {
  if (chart.view === 'lyrics' || hasAnalysisBaseline(chart)) return false;
  const sections = sheetLines(chart.content.sections);
  return sections.length === 0 || isUntouchedLyricStart(chart);
}

/** Bars column. A freeform expression wins; a cue or fermata has no bar count. */
export function barText(section: Section): string {
  if (section.cue || section.fermata) return '';
  if (section.expression !== undefined && section.expression !== '') return section.expression;
  return section.bars == null ? '' : String(section.bars);
}

/** Notes column. Cue lines keep their phrase here. */
export function noteText(section: Section): string {
  if (section.cue) return section.expression || section.notes.trim();
  return section.notes.trim();
}

/** True when a section carries a low-confidence automatic bar count estimate. */
export function isUncertainBars(section: Section): boolean {
  return Boolean(
    !section.cue &&
    !section.candidate &&
    !section.fermata &&
    section.barsAuto &&
    section.barsConfident === false &&
    barText(section),
  );
}

export type SectionDoubt = 'bars' | 'missing' | 'name';

/**
 * What the Check sections pass still wants a drummer to look at: an uncertain estimate, no count
 * at all, or a section detection could not name. Null once confirmed, by hand or in the pass.
 * Opt-in fermata sections have no bar count by design and are never flagged for missing bars.
 */
export function sectionDoubt(section: Section): SectionDoubt | null {
  if (section.cue || section.candidate) return null;
  if (isUncertainBars(section)) return 'bars';
  if (!section.fermata && !barText(section) && section.barsAuto !== false) return 'missing';
  const unnamed = section.role === 'unknown' && section.titleMode !== 'custom';
  return unnamed && !section.locked ? 'name' : null;
}

/** The sections the Check pass walks through, in chart order. */
export function sectionsToCheck(sections: readonly Section[]): Section[] {
  return sections.filter((section) => sectionDoubt(section) !== null);
}

/** Accept an estimated bar count so it is treated as user-confirmed and preserved on recalculation. */
export function confirmSectionBars(section: Section): boolean {
  if (!section.barsAuto && section.barsConfident !== false) return false;
  section.barsAuto = false;
  section.barsConfident = undefined;
  return true;
}

/** Accept every uncertain estimated bar count across the chart's sections. */
export function confirmAllUncertainBars(sections: Section[]): number {
  let count = 0;
  for (const section of sections) {
    if (isUncertainBars(section) && confirmSectionBars(section)) count++;
  }
  return count;
}

export function applyBarText(section: Section, text: string): void {
  const next = text.trim();
  if (next === barText(section)) {
    if (section.barsAuto || section.barsConfident === false) confirmSectionBars(section);
    return;
  }
  section.barsAuto = false;
  section.barsConfident = undefined;
  if (/^[1-9]\d{0,2}$/.test(next)) {
    section.bars = Number(next);
    section.expression = undefined;
    return;
  }
  if (!next) {
    section.bars = null;
    section.expression = undefined;
    return;
  }
  section.bars = parseBarCount(next);
  section.expression = next;
}

export function applyNoteText(section: Section, text: string): void {
  const next = text.trim();
  if (section.cue) {
    section.bars = null;
    section.notes = next.length > 400 ? next : '';
    section.expression = next.length > 400 ? undefined : next || undefined;
    return;
  }
  section.notes = next;
}

/** Folded, numbered label for one sheet row. Cues and blank lines have none. */
export function sheetLabel(
  section: Section,
  sections: readonly Section[],
  numbering: 'auto' | 'always' | 'never' = 'auto',
): string | null {
  if (section.cue || section.candidate) return null;
  if (section.role === 'unknown' && section.titleMode === 'auto') return null;
  if (section.titleMode === 'custom') return section.name.trim() || null;
  const visible = sections.filter(
    (item) =>
      !item.candidate &&
      !item.cue &&
      !(item.role === 'unknown' && item.titleMode === 'auto') &&
      item.titleMode !== 'custom',
  );
  const role = sheetDisplayRole(section.role);
  const same = visible.filter((item) => sheetDisplayRole(item.role) === role);
  const index = same.findIndex((item) => item.id === section.id);
  const label =
    SHEET_ROLES.find(([value]) => value === role)?.[1] ??
    (role === 'unknown'
      ? 'Section'
      : role
          .split('-')
          .map((part) => part[0].toUpperCase() + part.slice(1))
          .join('-'));
  if (numbering === 'never') return label;
  const numbered = numbering === 'always' || ['verse', 'chorus'].includes(role) || same.length > 1;
  return numbered ? `${label} ${index + 1}` : label;
}

export function blankSheetLine(): Section {
  const section = newSection('', 'unknown');
  section.locked = true;
  section.boundaryLocked = true;
  section.evidence = '';
  return section;
}

export function applySheetRole(section: Section, role: Role): void {
  if (section.cue) {
    const phrase = noteText(section);
    section.expression = undefined;
    section.bars = null;
    section.notes = phrase;
  }
  section.cue = undefined;
  if (role !== 'custom') section.titleMode = 'auto';
  setSectionRole(section, role);
}

export function applyCue(section: Section): void {
  if (!section.cue) {
    const phrase = section.notes.trim() || section.expression;
    section.bars = null;
    section.notes = phrase && phrase.length > 400 ? phrase : '';
    section.expression = phrase && phrase.length > 400 ? undefined : phrase || undefined;
  }
  delete section.fermata;
  delete section.fermataUntil;
  delete section.fermataCountIn;
  section.cue = true;
}

/** The timeline marker cycles annotations without changing a section's musical type. */
export function nextSheetHighlight(current: Highlight | undefined): Highlight {
  const cycle = ['none', 'purple', 'amber', 'crimson'] as const;
  return cycle[(cycle.indexOf(current ?? 'none') + 1) % cycle.length];
}

/** Insert beside the chosen occurrence, retaining hidden candidates and existing IDs. */
export function insertSheetLine(
  sections: Section[],
  beside?: string,
  position: 'above' | 'below' = 'below',
): Section | null {
  if (sections.length >= 300) return null;
  const section = blankSheetLine();
  const index = sections.findIndex((item) => item.id === beside);
  sections.splice(index < 0 ? sections.length : index + Number(position === 'below'), 0, section);
  return section;
}

export function resolvedSheetLines(sections: readonly Section[]): Section[] {
  const resolved = new Map(
    resolveSectionTitles([...sections]).map((section) => [section.id, section]),
  );
  return sheetLines(sections).map((section) => resolved.get(section.id) ?? section);
}

/** Reuse the current passages, including independent lyric copies. Only an explicit
 * reset is allowed to discard cuts or replace these with fresh source sections. */
export function redetectWithEdits(chart: Chart, duration?: number | null) {
  syncChartRanges(chart);
  const sections = chart.content.sections;
  // Preserve explicit headings and custom titles without turning them into permanent locks.
  const analysis = sections.map((section) =>
    !section.locked && (section.provenance === 'source-heading' || section.titleMode === 'custom')
      ? { ...section, locked: true }
      : section,
  );
  recalculateSectionRoles(analysis);
  applyAutoTimingToChart(chart, { duration, spotGaps: false });
}

export type SectionTimingDraft = Pick<
  Section,
  | 'bpm'
  | 'bpmScope'
  | 'meter'
  | 'meterScope'
  | 'changeScope'
  | 'tempoUnit'
  | 'changes'
  | 'pickupBeats'
  | 'vocalDelayBeats'
  | 'fermata'
  | 'fermataUntil'
  | 'fermataCountIn'
>;

/** Just the fields the Timing page edits, for drafts that start from a section. */
export function sectionTimingDraft(section: SectionTimingDraft): SectionTimingDraft {
  const { bpm, bpmScope, meter, meterScope, changeScope, tempoUnit, changes } = section;
  const { pickupBeats, vocalDelayBeats, fermata, fermataUntil, fermataCountIn } = section;
  return {
    bpm,
    bpmScope,
    meter,
    meterScope,
    changeScope,
    tempoUnit,
    changes,
    pickupBeats,
    vocalDelayBeats,
    fermata,
    fermataUntil,
    fermataCountIn,
  };
}

function timingKey(s: SectionTimingDraft) {
  const fermata = Boolean(s.fermata);
  return JSON.stringify([
    s.bpm,
    s.bpm ? (s.bpmScope ?? 'following') : null,
    s.meter,
    s.meter ? (s.meterScope ?? 'following') : null,
    s.tempoUnit,
    !fermata && s.changes.some((change) => change.bpm || change.meter) ? s.changeScope : null,
    fermata
      ? []
      : s.changes.map(({ bar, toBar, bpm, meter, tempoUnit, note }) => [
          bar,
          toBar ?? null,
          bpm,
          meter,
          tempoUnit,
          note,
        ]),
    fermata ? undefined : s.pickupBeats,
    fermata ? undefined : s.vocalDelayBeats,
    fermata,
    fermata ? (s.fermataUntil ?? null) : null,
    fermata ? Boolean(s.fermataCountIn) : false,
  ]);
}

/** What changes at a bar of a section: its tempo, a gradual ramp, its metre, a note, or several. */
export type TimelineTempo = {
  bar: number;
  /** Target arrival bar (or `'end'`) when this entry is a gradual linear-BPM ramp. */
  toBar?: number | 'end';
  tempo?: Tempo;
  /** Target tempo at the end of a gradual ramp. */
  endTempo?: Tempo;
  /** Direction of a gradual ramp for stage-distance cueing. */
  direction?: 'up' | 'down';
  meter?: string;
  note?: string;
};

/** Round an interpolated ramp BPM cleanly for display (whole when close, else 1 decimal). */
function displayBpm(bpm: number) {
  const whole = Math.round(bpm);
  return Math.abs(bpm - whole) < 0.05 ? whole : Math.round(bpm * 10) / 10;
}

/** Each effective tempo or metre change, compared with what was last played, so the return
 * after a section-only override is marked too. A metre that a change inside one section leaves
 * behind is said again on the next, whose own row would otherwise not show it. Cues carry
 * timing forward but have no bars of their own to play. */
export function timelineTempoChanges(
  sections: readonly Section[],
  songBpm: number | null,
  meter?: string,
  unit?: TempoUnit,
) {
  const timings = sectionTimings(sections, songBpm, meter, unit);
  const changes = new Map<string, TimelineTempo[]>();
  let previous: Tempo = { bpm: songBpm ?? 0, meter: meter || '4/4', ...(unit && { unit }) };
  let row = previous.meter;
  for (const section of sections) {
    const timing = timings.get(section.id);
    if (!timing || section.cue) continue;
    const labels = new Map<number, TimelineTempo>();
    const bars = sectionBars(section) ?? Infinity;
    const rampArrivals = new Set<number>();

    for (let i = 0; i < timing.runs.length; i++) {
      const run = timing.runs[i];
      const bar = run.offset + 1;

      if (run.rampContinue) {
        const prevRun = timing.runs[i - 1];
        if (prevRun && run.meter !== prevRun.meter) {
          labels.set(bar, { bar, ...labels.get(bar), meter: run.meter });
        }
        continue;
      }

      const runTempo: Tempo = {
        bpm: displayBpm(run.bpm),
        meter: run.meter,
        ...(run.unit && { unit: run.unit }),
      };

      if (run.endBpm !== undefined && Math.abs(run.endBpm - run.bpm) >= 1e-6) {
        let lastIdx = i;
        while (timing.runs[lastIdx + 1]?.rampContinue) lastIdx++;
        const finalRun = timing.runs[lastIdx];
        const endTempo: Tempo = {
          bpm: displayBpm(finalRun.endBpm!),
          meter: finalRun.meter,
          ...(finalRun.unit && { unit: finalRun.unit }),
        };
        const toBar: number | 'end' =
          finalRun.rampToEnd || (Number.isFinite(bars) && finalRun.endOffset === bars)
            ? 'end'
            : (finalRun.endOffset ?? finalRun.offset) + 1;
        const label: TimelineTempo = {
          bar,
          toBar,
          tempo: runTempo,
          endTempo,
          direction: finalRun.endBpm! > run.bpm ? 'up' : 'down',
        };
        if (run.meter !== previous.meter || (!run.offset && run.meter !== row))
          label.meter = run.meter;
        labels.set(bar, label);
        if (finalRun.endOffset !== undefined) rampArrivals.add(finalRun.endOffset);
        previous = endTempo;
        continue;
      }

      // Skip the synthetic steady run emitted right where a ramp arrived at its target BPM.
      if (
        rampArrivals.has(run.offset) &&
        sameTempo(runTempo, previous) &&
        run.meter === previous.meter
      )
        continue;

      const label = { bar } as TimelineTempo;
      if (run.bpm && !sameTempo(runTempo, previous)) label.tempo = runTempo;
      if (run.meter !== previous.meter || (!run.offset && run.meter !== row))
        label.meter = run.meter;
      if (label.tempo || label.meter) labels.set(label.bar, label);
      previous = runTempo;
    }
    row = timing.runs[0].meter;
    for (const { bar, note } of section.changes)
      if (note.trim() && bar <= bars)
        labels.set(bar, { bar, ...labels.get(bar), note: note.trim() });
    if (labels.size)
      changes.set(
        section.id,
        [...labels.values()].sort((x, y) => x.bar - y.bar),
      );
  }
  return changes;
}

export { vocalEntryLabel, vocalEntryText, vocalOffset, withVocalOffset } from './section-tempo';

/** Format song-clock seconds concisely as `m:ss.t`. */
function clockShort(seconds: number): string {
  const s = Math.max(0, seconds);
  const mins = Math.floor(s / 60);
  const secs = (s - mins * 60).toFixed(1).padStart(4, '0');
  return `${mins}:${secs}`;
}

/** A section's own timing in a line, given the tempo in force where it starts. */
export function timingLabel(
  section: SectionTimingDraft,
  start: Tempo = { bpm: 0, meter: section.meter || '4/4', unit: section.tempoUnit },
  fermataPrevEnd?: number | null,
  recordingOffset = 0,
) {
  if (section.fermata) {
    if (section.fermataUntil === undefined) return 'Fermata · untimed';
    const shownUntil = section.fermataUntil + recordingOffset;
    if (fermataPrevEnd != null && section.fermataUntil <= fermataPrevEnd + 1e-6)
      return `Fermata · overlap (${clockShort(shownUntil)})`;
    const hold =
      fermataPrevEnd != null ? `${(section.fermataUntil - fermataPrevEnd).toFixed(1)}s` : '';
    const arrow = hold ? `${hold} → ${clockShort(shownUntil)}` : `→ ${clockShort(shownUntil)}`;
    return `Fermata · ${arrow}`;
  }
  const offset = vocalOffset(section);
  return [
    section.meter,
    section.bpm && tempoText({ ...start, bpm: section.bpm }),
    offset !== undefined && vocalEntryLabel(offset, start.meter, start.unit),
    section.changes.length && pluralize(section.changes.length, 'change'),
    ((section.bpm && section.bpmScope !== 'section') ||
      (section.meter && section.meterScope !== 'section')) &&
      'From here',
  ]
    .filter(Boolean)
    .join(' · ');
}

export type EstimateChange = { id: string; from: number | null; to: number };

function estimates(sections: readonly Section[], source: LyricSource, options: SongTiming) {
  return new Map<string, BarSnapResult>(
    computeSectionBarSuggestions(sections, source, options).map((s) => [s.sectionId, s.snap]),
  );
}

/**
 * Automatic counts of other sections that an edit to one section would change.
 * Only changes the edit itself causes are listed, so an estimate the drummer
 * already left alone is not offered again for an unrelated edit.
 */
export function estimateChanges(
  sections: readonly Section[],
  source: LyricSource,
  options: SongTiming,
  sectionId: string,
  edit: (section: Section) => void,
): EstimateChange[] {
  if (!hasValidLyricTiming(source)) return [];
  const draft = structuredClone(sections) as Section[];
  const target = draft.find((section) => section.id === sectionId);
  if (!target) return [];
  edit(target);
  const before = estimates(sections, source, options);
  const after = estimates(draft, source, options);
  return sections.flatMap((section) => {
    const next = after.get(section.id)?.bars;
    if (
      section.id === sectionId ||
      next === undefined ||
      !canAutoUpdateBars(section) ||
      next === before.get(section.id)?.bars ||
      next === section.bars
    )
      return [];
    return [{ id: section.id, from: section.bars, to: next }];
  });
}

export type SectionEditDraft = {
  timing?: SectionTimingDraft;
  role: Role;
  roleTouched: boolean;
  isCue: boolean;
  customTitle: string;
  useCustomTitle: boolean;
  barsText: string;
  barsConfirmed: boolean;
  /** Checked and right as shown: nothing about it stays an estimate. */
  confirmed?: boolean;
  restoreEstimate?: boolean;
  notes: string;
  highlight?: Highlight;
  highlightTouched: boolean;
  /** The section's drum notation after the edit: omitted keeps it, [] removes it. */
  sheets?: DrumSheet[];
  /** The placements these started from, including any linked edit the form has saved. */
  originalSheets?: DrumSheet[];
  /** Other sections to give these scores to, or take them from. */
  reuse?: ReuseChoices;
  began?: ScoresBegan;
  /** Placement IDs whose `playsFrom` is still the automatic insert default. */
  defaultedSheets?: readonly string[];
  /** Other sections whose out-of-date estimates the drummer chose to update. */
  updateIds?: string[];
  /** True when a fermata timestamp was captured or picked against the recording (keeps bar 1 fixed). */
  onRecording?: boolean;
};

export type SectionEditResult = {
  changed: boolean;
  /** Sections whose automatic role followed the edit. */
  updatedIds: string[];
  /** Other sections whose estimates the drummer chose to update. */
  recountedIds?: string[];
  /** The edited section's vocal entry changed. */
  vocalChanged?: boolean;
  /** Other sections given some of the section's scores, or relieved of some. */
  reused?: ReturnType<typeof reuseSheets>;
  snapshots: Chart[];
  conflicts?: string[];
};

/** Toast text for an edit's side effects, or null when it had none worth saying. */
export function followedEditSummary(
  chart: Chart,
  sectionId: string,
  result: SectionEditResult,
): string | null {
  // The open form has already said as much of its own section.
  const silenced = silencedNote(
    scorePlaces(result.snapshots[0]?.content.sections ?? []),
    chart.content.sections,
    { except: sectionId, given: result.reused?.added },
  );
  return [followed(chart, sectionId, result), silenced].filter(Boolean).join('. ') || null;
}
function followed(chart: Chart, sectionId: string, result: SectionEditResult): string | null {
  // Undo on the toast steps back once: past the role update when there was one.
  if (result.updatedIds.length)
    return `Updated ${pluralize(result.updatedIds.length, 'other section')}`;
  const { sections } = chart.content;
  const listed = (ids: string[]) =>
    ids.length > 3
      ? pluralize(ids.length, 'section')
      : sections
          .filter((s) => ids.includes(s.id))
          .map((s) => sheetLabel(s, sections) ?? 'Section')
          .join(', ');
  if (result.reused) {
    const { added, removed, scores } = result.reused;
    const both = added.length > 0 && removed.length > 0;
    const counted = scores.added > 1 || scores.removed > 1;
    const some = (count: number) => (count > 1 ? `${count} scores` : 'Score');
    const taken = !both ? `${some(scores.removed)} ` : counted ? `${scores.removed} ` : '';
    return [
      added.length && `${some(scores.added)} added to ${listed(added)}`,
      removed.length && `${taken}removed from ${listed(removed)}`,
    ]
      .filter(Boolean)
      .join(' · ');
  }
  const section = sections.find((s) => s.id === sectionId);
  if (!result.vocalChanged || !section) return null;
  const label = sheetLabel(section, sections) ?? 'Section';
  const offset = vocalOffset(section);
  if (offset === undefined) return `${label} · automatic vocal entry`;
  const { bpm, meter: songMeter, tempoUnit } = chart.content;
  const { meter, unit } = sectionTimings(sections, bpm, songMeter || '4/4', tempoUnit).get(
    section.id,
  )!.runs[0];
  return `${label} · ${vocalEntryText(offset, meter, unit)}`;
}

/** The timing preview and Save must agree on which counts are fixed. */
export function applyDraftBars(
  section: Section,
  draft: Pick<SectionEditDraft, 'restoreEstimate' | 'barsText' | 'barsConfirmed'>,
) {
  if (draft.restoreEstimate) {
    section.barsAuto = true;
    section.bars = null;
    section.expression = undefined;
  } else if (draft.barsText.trim() !== barText(section) || draft.barsConfirmed) {
    applyBarText(section, draft.barsText);
  }
}

/** Metadata from the open form must not roll back a later edit in another
 * tab. Keep the newer field if both tabs changed it and report the conflict. */
function reconcileSectionDraft(
  original: Section,
  target: Section,
  draft: SectionEditDraft,
  conflicts: string[],
) {
  const result = { ...draft };
  const title = (s: Section) => (s.titleMode === 'custom' ? s.name : '');
  const kind = (s: Section) => JSON.stringify([!!s.cue, s.role, title(s)]);
  if (kind(original) !== kind(target)) {
    const local = JSON.stringify([
      draft.isCue,
      draft.role,
      draft.useCustomTitle ? draft.customTitle.trim() : '',
    ]);
    if (local !== kind(original) && local !== kind(target)) conflicts.push('title or type');
    result.role = target.role;
    result.isCue = !!target.cue;
    result.roleTouched = false;
    result.useCustomTitle = !!title(target);
    result.customTitle = title(target);
  }
  if (draft.timing) {
    if (timingKey(original) !== timingKey(target)) {
      if (![timingKey(original), timingKey(target)].includes(timingKey(draft.timing)))
        conflicts.push('timing');
      delete result.timing;
    }
  }
  if (noteText(original) !== noteText(target)) {
    if (![noteText(original), noteText(target)].includes(draft.notes.trim()))
      conflicts.push('notes');
    result.notes = noteText(target);
  }
  if (
    barText(original) !== barText(target) ||
    (draft.restoreEstimate && original.barsAuto !== target.barsAuto)
  ) {
    if (![barText(original), barText(target)].includes(draft.barsText.trim()))
      conflicts.push('bars');
    result.barsText = barText(target);
    result.barsConfirmed = false;
    result.restoreEstimate = false;
  }
  if (
    draft.highlightTouched &&
    target.highlight !== original.highlight &&
    draft.highlight !== target.highlight
  ) {
    conflicts.push('highlight');
    result.highlightTouched = false;
  }
  return result;
}

/**
 * Apply an in-place or cut-page section metadata edit, triggering automatic section role
 * recalculation (#35) when the section's musical role is explicitly changed, and returning
 * undo snapshots (two when recalculation propagated so step-1 undo keeps the user's edit).
 */
export function applySectionEditDraft(
  chart: Chart,
  sectionId: string,
  draft: SectionEditDraft,
  options?: {
    original?: Section;
    duration?: number | null;
  },
): SectionEditResult {
  const target = chart.content.sections.find((section) => section.id === sectionId);
  if (!target)
    return { changed: false, updatedIds: [], snapshots: [], conflicts: ['section removed'] };
  const conflicts: string[] = [];
  if (options?.original) draft = reconcileSectionDraft(options.original, target, draft, conflicts);

  const beforeUserEdit = structuredClone(chart);
  const beforeHash = contentHash(chart.content.sections);
  const beforeBars = barText(target);

  let shouldRecalculate = false;
  let vocalChanged = false;
  const recountedIds: string[] = [];
  if (draft.isCue) {
    applyCue(target);
    applyNoteText(target, draft.notes);
  } else {
    const wasCue = Boolean(target.cue);
    const roleChanged = wasCue || draft.role !== target.role;
    if (roleChanged || draft.roleTouched) {
      applySheetRole(target, draft.role);
      shouldRecalculate = true;
    }
    if (draft.useCustomTitle && draft.customTitle.trim()) {
      setSectionCustomTitle(target, draft.customTitle.trim());
      target.locked = true;
    } else if (roleChanged || draft.roleTouched || target.titleMode === 'custom') {
      target.titleMode = 'auto';
    }
    applyDraftBars(target, draft);
    if (draft.confirmed) {
      confirmSectionBars(target);
      target.barsAuto = false;
      target.locked = true;
    }
    applyNoteText(target, draft.notes);
    const timingChanged = draft.timing && timingKey(draft.timing) !== timingKey(target);
    if (timingChanged) {
      vocalChanged = vocalOffset(draft.timing!) !== vocalOffset(target);
      Object.assign(target, structuredClone(draft.timing));
      if (target.fermata) {
        target.bars = null;
        target.expression = undefined;
        target.barsAuto = false;
        target.barsConfident = undefined;
        target.changes = [];
        target.changeScope = undefined;
        target.pickupBeats = undefined;
        target.vocalDelayBeats = undefined;
      } else {
        delete target.fermata;
        delete target.fermataUntil;
        delete target.fermataCountIn;
      }
    }
    if (timingChanged || draft.restoreEstimate || barText(target) !== beforeBars) {
      // The edited section's own estimate follows its edit. Other sections change
      // only where the drummer chose to update them.
      const after = estimates(
        chart.content.sections,
        chart.source,
        timingOptions(chart.content, options?.duration),
      );
      const follow = (section: Section) => {
        const snap = after.get(section.id);
        if (!snap || !canAutoUpdateBars(section)) return false;
        if (section.bars === snap.bars && section.barsConfident === snap.confident) return false;
        const was = sectionBars(section);
        section.bars = snap.bars;
        section.barsAuto = true;
        section.barsConfident = snap.confident;
        // The edited section's form has already moved its own (`carryDraft`).
        if (section !== target) followCount(section, was);
        return true;
      };
      follow(target);
      if (draft.restoreEstimate && target.bars === null) {
        // A source edit in another tab can invalidate the estimate shown in the draft.
        const previous = beforeUserEdit.content.sections.find((s) => s.id === sectionId)!;
        target.bars = previous.bars;
        target.barsAuto = previous.barsAuto;
        target.expression = previous.expression;
        conflicts.push('bar estimate');
      }
      for (const id of draft.updateIds ?? []) {
        const section = chart.content.sections.find((s) => s.id === id);
        if (section && section !== target && follow(section)) recountedIds.push(id);
      }
    }
  }

  if (draft.highlightTouched) {
    target.highlight = draft.highlight;
  }

  if (draft.sheets) {
    const sheets = options?.original
      ? reconcileSheets(
          draft.originalSheets ?? options.original.sheets,
          draft.sheets,
          target.sheets,
        )
      : draft.sheets;
    if (sheets.length) {
      target.sheets = structuredClone(sheets);
      // A sheet already owned elsewhere in the chart takes a fresh ID here; the other keeps it.
      const others = contentSheetIds({
        sections: chart.content.sections.filter((section) => section !== target),
        lyricCues: chart.content.lyricCues,
      });
      ensureUniqueSheetIds({ sections: [target] }, others);
    } else delete target.sheets;
  }
  const reused = reuseSheets(
    chart.content.sections,
    sectionId,
    draft.sheets ?? [],
    draft.reuse ?? {},
    draft.began,
    beforeUserEdit.content.sections.find((s) => s.id === sectionId),
    draft.defaultedSheets?.length
      ? {
          defaulted: new Set(draft.defaultedSheets),
          metersOf: (section) =>
            barMeters(chart.content.sections, section.id, {
              bpm: chart.content.bpm,
              meter: chart.content.meter,
              unit: chart.content.tempoUnit,
            }),
        }
      : undefined,
  );

  const userChanged = contentHash(chart.content.sections) !== beforeHash;
  if (!userChanged && !shouldRecalculate) {
    return {
      changed: false,
      updatedIds: [],
      snapshots: [],
      ...(conflicts.length && { conflicts }),
    };
  }

  if (userChanged) chart.reviewed = true;

  const snapshots: Chart[] = [beforeUserEdit];
  let updatedIds: string[] = [];
  let afterUserEdit: Chart | undefined;

  if (shouldRecalculate && !target.cue) {
    syncChartRanges(chart);
    afterUserEdit = structuredClone(chart);
    updatedIds = recalculateSectionRoles(chart.content.sections, target.id).updatedIds;
  }

  if (updatedIds.length) {
    chart.reviewed = true;
    snapshots.push(afterUserEdit!);
  }

  const changed = userChanged || updatedIds.length > 0;
  return {
    changed,
    updatedIds,
    ...(recountedIds.length && { recountedIds }),
    ...(vocalChanged && { vocalChanged }),
    ...((reused.added.length || reused.removed.length) && { reused }),
    snapshots: changed ? snapshots : [],
    ...(conflicts.length && { conflicts }),
  };
}

/**
 * Compute vertical row padding (px) for the chart timeline across the 14–30 text-size range.
 * Standard preserves 7px at 100% (18) while tightening progressively below 18;
 * Compact halves vertical breathing room for a dense list (and two-column mobile gig mode).
 */
export function chartRowPaddingPx(
  chartSize: number,
  density: Preferences['chartDensity'] = 'standard',
): number {
  const clamped = Math.max(14, Math.min(30, Number.isFinite(chartSize) ? chartSize : 18));
  let pad: number;
  if (density === 'compact') {
    pad = clamped <= 18 ? 1.5 + ((clamped - 14) / 4) * 2 : 3.5 + ((clamped - 18) / 12) * 2;
  } else {
    pad = clamped <= 18 ? 3 + ((clamped - 14) / 4) * 4 : 7 + ((clamped - 18) / 12) * 4;
  }
  return Math.round(pad * 100) / 100;
}
