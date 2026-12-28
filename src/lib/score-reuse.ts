import { sectionBars } from './bar-count';
import { musicCopy, sameScore, saveMusic, type DrumSheet, type LinkedPlace } from './drums';
import type { Library, Section } from './model-core';
import { carryPlace, samePlace, type Began } from './score-moves';
import { defaultPlace } from './score-placement';

/** Where an open form wants its scores as well, by placement and then by section.
 * Anything not chosen stays as the chart has it. */
export type ReuseChoices = Readonly<Record<string, Readonly<Record<string, boolean>>>>;

/** Where each score of an open form was before the form's count moved it. */
export type ScoresBegan = Readonly<Record<string, Began>>;

/** Whether a placement holds this score: a link to it, or the same music in a copy. */
const isScore = (sheet: DrumSheet, placed: DrumSheet) =>
  (!!sheet.sourceId && placed.sourceId === sheet.sourceId) || sameScore(placed, sheet);

/**
 * Which placement in another section stands for each score of the open one. A section can hold one
 * score in several places, so they pair off one to one: first those that play in the same place,
 * then the rest in order. An open form can move its scores, so they pair by the places the section
 * has them in, or that new ones `began` in: a choice made for one score never passes to another.
 */
export function reusePairs(
  sections: readonly Section[],
  openId: string,
  sheets: readonly DrumSheet[],
  began: ScoresBegan = {},
  open = sections.find((s) => s.id === openId),
) {
  const bars = open ? sectionBars(open) : null;
  const starts = sheets.map((s) => {
    const own = open?.sheets?.find((o) => o.id === s.id);
    const from = own ? { bars, place: own.playsFrom } : began[s.id];
    return from ? { s: { ...s, playsFrom: from.place }, from: from.bars } : { s, from: bars };
  });
  const known = new Map<string, Map<string, DrumSheet>>();
  return (section: Section, sheet: DrumSheet) => {
    let pairs = known.get(section.id);
    if (!pairs) {
      known.set(section.id, (pairs = new Map()));
      const placed = section.sheets ?? [];
      const alike = starts.map((start) => ({
        ...start,
        held: placed.filter((p) => isScore(start.s, p)),
      }));
      const to = sectionBars(section);
      const left = new Set(placed);
      for (const fits of [
        (s: DrumSheet, p: DrumSheet, from: number | null) =>
          samePlace(carryPlace(s, from, to), p.playsFrom),
        (s: DrumSheet, p: DrumSheet) => samePlace(s.playsFrom, p.playsFrom),
        () => true,
      ])
        for (const { s, from, held } of alike) {
          const pair = pairs.has(s.id)
            ? undefined
            : held.find((p) => left.has(p) && fits(s, p, from));
          if (!pair) continue;
          pairs.set(s.id, pair);
          left.delete(pair);
        }
    }
    return pairs.get(sheet.id);
  };
}
type Pairs = ReturnType<typeof reusePairs>;

export const usesScore = (
  pairs: Pairs,
  section: Section,
  sheet: DrumSheet,
  choices: ReuseChoices,
) => choices[sheet.id]?.[section.id] ?? !!pairs(section, sheet);

/** The choices that would change another section. Choosing one and thinking better of it leaves
 * none, and neither does a score since taken out of the form. */
function changedReuse(
  sections: readonly Section[],
  openId: string,
  sheets: readonly DrumSheet[],
  choices: ReuseChoices,
  began?: ScoresBegan,
  open?: Section,
) {
  const pairs = reusePairs(sections, openId, sheets, began, open);
  return sheets.flatMap((sheet) =>
    sections.flatMap((section) => {
      const on = choices[sheet.id]?.[section.id];
      if (on === undefined || section.id === openId) return [];
      const placed = pairs(section, sheet);
      return !!placed === on ? [] : [{ sheet, section, placed }];
    }),
  );
}

/** Sections share one score from Sheet Music, so a copy that goes to others links to it there as
 * the form is saved: to the same music if that is there already, or else to a score of its own. */
export function linkReused<
  T extends { sheets?: DrumSheet[]; reuse?: ReuseChoices; began?: ScoresBegan },
>(
  draft: T,
  sections: readonly Section[],
  openId: string,
  mutate: (fn: (library: Library) => void) => void,
): T {
  let { sheets } = draft;
  const added = new Set(
    changedReuse(sections, openId, sheets ?? [], draft.reuse ?? {}, draft.began)
      .filter(({ placed }) => !placed)
      .map(({ sheet }) => sheet.id),
  );
  const shared = (s: DrumSheet) => !s.sourceId && added.has(s.id);
  if (!sheets?.some(shared)) return draft;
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

/** The choices that would change another section, as `score:section:on`. */
export const pendingReuse = (...form: Parameters<typeof changedReuse>) =>
  changedReuse(...form).map(({ sheet, section, placed }) => `${sheet.id}:${section.id}:${!placed}`);

/** Add or remove linked placements in the other sections, as the form chose. Everything
 * happens in the same edit as the form, so one Undo takes it all back. `before` is the open
 * section as the form found it. */
export function reuseSheets(
  sections: Section[],
  openId: string,
  sheets: readonly DrumSheet[],
  choices: ReuseChoices,
  began?: ScoresBegan,
  before?: Section,
  defaults?: {
    /** Placement IDs whose `playsFrom` is still the automatic insert default. */
    defaulted?: ReadonlySet<string>;
    /** Bar metres of a target section, for evaluating `defaultPlace` there. */
    metersOf?: (section: Section) => readonly string[] | null;
  },
) {
  const open = sections.find((s) => s.id === openId);
  const added = new Set<string>();
  const removed = new Set<string>();
  const scores = { added: new Set<string>(), removed: new Set<string>() };
  const changes = changedReuse(sections, openId, sheets, choices, began, before);
  for (const { sheet, section, placed } of changes) {
    if (!placed) continue;
    const kept = section.sheets!.filter((s) => s !== placed);
    if (kept.length) section.sheets = kept;
    else delete section.sheets;
    removed.add(section.id);
    scores.removed.add(sheet.id);
  }
  // Snapshot each target's pre-existing placements (after removals) so list order between an
  // explicit fill and a defaulted groove in the same save does not silence the groove, while two
  // defaulted scores still cannot both claim bar 1.
  const baseline = new Map<string, DrumSheet[]>();
  for (const { sheet, section, placed } of changes) {
    if (placed) continue;
    const { sourceId } = sheet;
    if (!sourceId) continue;
    const targetBaseline = baseline.get(section.id) ?? [...(section.sheets ?? [])];
    if (!baseline.has(section.id)) baseline.set(section.id, targetBaseline);
    const isDefault = Boolean(defaults?.defaulted?.has(sheet.id) && defaults.metersOf);
    const playsFrom = isDefault
      ? defaultPlace(sheet, targetBaseline, defaults!.metersOf!(section))
      : carryPlace(sheet, open ? sectionBars(open) : null, sectionBars(section));
    const next = { ...musicCopy(sheet), sourceId, ...(playsFrom && { playsFrom }) };
    section.sheets = [...(section.sheets ?? []), next];
    if (isDefault && playsFrom) targetBaseline.push(next);
    added.add(section.id);
    scores.added.add(sheet.id);
  }
  return {
    added: [...added],
    removed: [...removed],
    /** How many of the form's scores that was. */
    scores: { added: scores.added.size, removed: scores.removed.size },
  };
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
