import {
  newSection,
  resolveSectionTitles,
  setSectionRole,
  uid,
  type Chart,
  type Role,
  type Section,
} from './model';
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

/** Automatic titles capitalize each hyphenated word. The sheet uses the written form. */
export function sheetPillName(name: string): string {
  return name
    .replaceAll('Pre-Chorus', 'Pre-chorus')
    .replaceAll('Post-Chorus', 'Post-chorus')
    .replaceAll('Re-Intro', 'Re-intro');
}

export const HIGHLIGHTS = ['crimson', 'amber', 'purple'] as const;
export type Highlight = (typeof HIGHLIGHTS)[number] | 'none';

export function sheetHighlight(section: Pick<Section, 'highlight' | 'role' | 'cue'>): Highlight {
  if (section.highlight !== undefined) return section.highlight;
  if (section.cue) return 'crimson';
  return ['chorus', 'bridge'].includes(sheetDisplayRole(section.role)) ? 'purple' : 'none';
}

/** Lines the sheet shows. Unconfirmed candidates stay in the chart and stay off the page. */
export function sheetLines(sections: readonly Section[]): Section[] {
  return sections.filter((section) => !section.candidate);
}

export function preferredView(chart: Chart): 'chart' | 'lyrics' {
  if (chart.view) return chart.view;
  const hasSections = chart.content.sections.some((section) => !section.candidate);
  const hasLyrics = chart.source.raw.trim().length > 0 || chart.source.lines.length > 0;
  return !hasSections && hasLyrics ? 'lyrics' : 'chart';
}

/** The chart chip is only for an empty chart that has never been detected. */
export function showAutoDetect(chart: Chart): boolean {
  if (chart.view === 'lyrics' || hasAnalysisBaseline(chart)) return false;
  const sections = sheetLines(chart.content.sections);
  return sections.length === 0 || isUntouchedLyricStart(chart);
}

/** Bars column. A freeform expression wins; a cue keeps its text in the notes column. */
export function barText(section: Section): string {
  if (section.cue) return '';
  if (section.expression !== undefined && section.expression !== '') return section.expression;
  return section.bars == null ? '' : String(section.bars);
}

/** Notes column. Cue lines keep their phrase here. */
export function noteText(section: Section): string {
  if (section.cue) return section.expression || section.notes.trim();
  return section.notes.trim();
}

export function applyBarText(section: Section, text: string): void {
  const next = text.trim();
  if (next === barText(section)) return;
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
export function sheetLabel(section: Section, sections: readonly Section[]): string | null {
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
  const numbered = ['verse', 'chorus'].includes(role) || same.length > 1;
  return numbered ? `${label} ${index + 1}` : label;
}

export const CUSTOM_TITLE_VALUE = 'custom-title' as const;
export const CUSTOM_CURRENT_VALUE = 'custom-current' as const;

export function sheetTypeOptions(section: Section, sections: readonly Section[]) {
  const label = sheetLabel(section, sections) ?? (section.cue ? 'Cue' : 'Section');
  const role = sheetDisplayRole(section.role);
  const cue = Boolean(section.cue);
  const customTitle = !cue && section.titleMode === 'custom' && Boolean(section.name.trim());
  const value = cue ? 'cue' : customTitle ? CUSTOM_CURRENT_VALUE : role;
  const options = [
    { value: 'unknown', label: 'Section' },
    ...SHEET_ROLES.map(([optionValue, text]) => ({
      value: optionValue,
      label: !customTitle && optionValue === role ? label : text,
    })),
    { value: 'cue', label: 'Cue' },
    ...(customTitle
      ? [{ value: CUSTOM_CURRENT_VALUE, label }]
      : role === 'custom'
        ? [{ value: 'custom', label }]
        : []),
    ...(!cue ? [{ value: CUSTOM_TITLE_VALUE, label: 'Custom title…' }] : []),
  ];
  return { value, options };
}

/** Text after the section pill. Legacy charts use bars and notes until a freeform line is written. */
export function lineDetail(section: Section): string {
  if (section.expression !== undefined && section.expression !== '') return section.expression;
  const parts: string[] = [];
  if (section.bars != null) parts.push(String(section.bars));
  if (section.notes.trim()) parts.push(section.notes.trim());
  return parts.join(' ');
}

export function applyLineDetail(section: Section, text: string): void {
  const next = text.trim();
  if (next === lineDetail(section)) return;
  if (/^[1-9]\d{0,3}$/.test(next)) {
    section.bars = Number(next);
    section.expression = undefined;
    section.notes = '';
    return;
  }
  if (!next) {
    section.bars = null;
    section.expression = undefined;
    section.notes = '';
    return;
  }
  section.expression = next;
}

export function pillLabel(section: Section, resolvedName: string): string | null {
  if (section.cue) return null;
  if (section.role === 'unknown' && section.titleMode === 'auto') return null;
  const name = resolvedName.trim();
  return name || null;
}

export function isTotalDetail(text: string): boolean {
  return /^<[^>\n]+>$/.test(text.trim());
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
  section.cue = true;
}

export function cycleHighlight(
  current: Highlight | undefined,
  next: Highlight,
): Highlight | undefined {
  return current === next ? 'none' : next;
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

export function toggleGroupWithPrevious(sections: Section[], id: string): void {
  const index = sections.findIndex((section) => section.id === id);
  if (index < 0) return;
  let previousIndex = -1;
  for (let cursor = index - 1; cursor >= 0; cursor--) {
    if (!sections[cursor].candidate) {
      previousIndex = cursor;
      break;
    }
  }
  if (previousIndex < 0) return;
  const current = sections[index];
  const previous = sections[previousIndex];
  if (current.group && current.group === previous.group) {
    const group = current.group;
    current.group = undefined;
    if (!sections.some((section) => section.id !== previous.id && section.group === group))
      previous.group = undefined;
    return;
  }
  const group = previous.group || uid();
  previous.group = group;
  current.group = group;
}

export function groupMarks(
  lines: readonly { id: string; group?: string }[],
): Map<string, 'start' | 'middle' | 'end'> {
  const marks = new Map<string, 'start' | 'middle' | 'end'>();
  lines.forEach((line, index) => {
    if (!line.group) return;
    const previous = lines[index - 1]?.group === line.group;
    const next = lines[index + 1]?.group === line.group;
    if (previous && next) marks.set(line.id, 'middle');
    else if (next) marks.set(line.id, 'start');
    else if (previous) marks.set(line.id, 'end');
  });
  return marks;
}

export function resolvedSheetLines(sections: readonly Section[]): Section[] {
  const resolved = new Map(
    resolveSectionTitles([...sections]).map((section) => [section.id, section]),
  );
  return sheetLines(sections).map((section) => resolved.get(section.id) ?? section);
}
