import { sectionBars } from './bar-count';
import { musicCopy, sameScore, saveMusic, type DrumSheet, type LinkedPlace } from './drums';
import type { Library, Section } from './model-core';
import { carryPlace } from './score-placement';

/** Where an open form wants its scores as well, by placement and then by section.
 * Anything not chosen stays as the chart has it. */
export type ReuseChoices = Readonly<Record<string, Readonly<Record<string, boolean>>>>;

/** Whether a placement holds this score: a link to it, or the same music in a copy. */
const isScore = (sheet: DrumSheet) => (placed: DrumSheet) =>
  (!!sheet.sourceId && placed.sourceId === sheet.sourceId) || sameScore(placed, sheet);
const holds = (section: Section, sheet: DrumSheet) => !!section.sheets?.some(isScore(sheet));

export const usesScore = (section: Section, sheet: DrumSheet, choices: ReuseChoices) =>
  choices[sheet.id]?.[section.id] ?? holds(section, sheet);

/** Sections share one score from Sheet Music, so a copy that goes to others links to it there as
 * the form is saved: to the same music if that is there already, or else to a score of its own. */
export function linkReused<T extends { sheets?: DrumSheet[]; reuse?: ReuseChoices }>(
  draft: T,
  mutate: (fn: (library: Library) => void) => void,
): T {
  const shared = (s: DrumSheet) =>
    !s.sourceId && Object.values(draft.reuse?.[s.id] ?? {}).includes(true);
  if (!draft.sheets?.some(shared)) return draft;
  let { sheets } = draft;
  mutate((library) => {
    sheets = sheets!.map((s) => {
      if (!shared(s)) return s;
      const score = library.sheetMusic?.find((saved) => sameScore(saved, s));
      return { ...s, sourceId: (score ?? saveMusic(library, s)).id };
    });
  });
  return { ...draft, sheets };
}

export type ReusePlace = { section: Section; label: string };

/** The chart's other sections, split into those of the open section's type and the rest. */
export function reusePlaces(
  sections: readonly Section[],
  open: Section,
  labelOf: (section: Section) => string | null,
) {
  const same: ReusePlace[] = [];
  const others: ReusePlace[] = [];
  for (const section of sections) {
    if (section.id === open.id || section.cue || section.candidate) continue;
    const first = section.lines.find((line) => line.text.trim())?.text.trim();
    const label =
      labelOf(section) ??
      (first ? `“${first.length > 24 ? first.slice(0, 23).trimEnd() + '…' : first}”` : 'Section');
    const alike = !open.cue && section.role !== 'unknown' && section.role === open.role;
    (alike ? same : others).push({ section, label });
  }
  return { same, others };
}

/** The choices that would change another section, as `score:section:on`. Choosing a section and
 * thinking better of it leaves none, and neither does a score since taken out of the form. */
export function pendingReuse(
  sections: readonly Section[],
  openId: string,
  sheets: readonly DrumSheet[],
  choices: ReuseChoices,
) {
  return sheets.flatMap((sheet) =>
    sections
      .filter((section) => {
        const on = choices[sheet.id]?.[section.id];
        return section.id !== openId && on !== undefined && holds(section, sheet) !== on;
      })
      .map((section) => `${sheet.id}:${section.id}:${!holds(section, sheet)}`),
  );
}

/** Add or remove linked placements in the other sections, as the form chose. Everything
 * happens in the same edit as the form, so one Undo takes it all back. */
export function reuseSheets(
  sections: Section[],
  openId: string,
  sheets: readonly DrumSheet[],
  choices: ReuseChoices,
) {
  const open = sections.find((s) => s.id === openId);
  const added = new Set<string>();
  const removed = new Set<string>();
  for (const sheet of sheets) {
    const { sourceId } = sheet;
    for (const [id, on] of Object.entries(choices[sheet.id] ?? {})) {
      const section = sections.find((s) => s.id === id);
      if (!section || section.id === openId || holds(section, sheet) === on) continue;
      if (on) {
        if (!sourceId) continue;
        const playsFrom = carryPlace(sheet, open ? sectionBars(open) : null, sectionBars(section));
        section.sheets = [
          ...(section.sheets ?? []),
          { ...musicCopy(sheet), sourceId, ...(playsFrom && { playsFrom }) },
        ];
        added.add(id);
      } else {
        const kept = section.sheets!.filter((s) => !isScore(sheet)(s));
        if (kept.length) section.sheets = kept;
        else delete section.sheets;
        removed.add(id);
      }
    }
  }
  return { added: [...added], removed: [...removed] };
}

export type SongUse = { chartId: string; song: string; labels: string[]; sameChart: boolean };

/** One entry a chart, naming each section once. */
export function usesBySong(places: readonly LinkedPlace[]): SongUse[] {
  const uses = new Map<string, SongUse>();
  for (const { chartId, song, label, sameChart } of places) {
    const use = uses.get(chartId) ?? { chartId, song, labels: [], sameChart };
    if (!use.labels.includes(label)) use.labels.push(label);
    uses.set(chartId, use);
  }
  return [...uses.values()];
}
