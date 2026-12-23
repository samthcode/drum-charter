import { sectionBars } from './bar-count';
import { musicCopy, type DrumSheet, type LinkedPlace } from './drums';
import type { Section } from './model-core';
import { carryPlace } from './score-placement';

/** Where an open form wants its scores as well, by placement and then by section.
 * Anything not chosen stays as the chart has it. */
export type ReuseChoices = Readonly<Record<string, Readonly<Record<string, boolean>>>>;

const holds = (section: Section, sourceId: string | undefined) =>
  !!sourceId && !!section.sheets?.some((s) => s.sourceId === sourceId);

export function usesScore(section: Section, sheet: DrumSheet, choices: ReuseChoices) {
  if (!sheet.sourceId) return false;
  return choices[sheet.id]?.[section.id] ?? holds(section, sheet.sourceId);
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
  return sheets.flatMap(({ id, sourceId }) =>
    sections
      .filter((section) => {
        const on = choices[id]?.[section.id];
        return (
          section.id !== openId && !!sourceId && on !== undefined && holds(section, sourceId) !== on
        );
      })
      .map((section) => `${sourceId}:${section.id}:${!holds(section, sourceId)}`),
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
    if (!sourceId) continue;
    for (const [id, on] of Object.entries(choices[sheet.id] ?? {})) {
      const section = sections.find((s) => s.id === id);
      if (!section || section.id === openId || holds(section, sourceId) === on) continue;
      if (on) {
        const playsFrom = carryPlace(sheet, open ? sectionBars(open) : null, sectionBars(section));
        section.sheets = [
          ...(section.sheets ?? []),
          { ...musicCopy(sheet), sourceId, ...(playsFrom && { playsFrom }) },
        ];
        added.add(id);
      } else {
        const kept = section.sheets!.filter((s) => s.sourceId !== sourceId);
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
