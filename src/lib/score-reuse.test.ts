import { describe, expect, it } from 'vitest';
import { linkedMusicCopy, newDrumSheet, unlinkedMusic, type DrumSheet } from './drums';
import { emptyLibrary, newChart, newSection, newSong, type Role, type Section } from './model';
import {
  linkReused,
  pendingReuse,
  reusePairs,
  reusePlaces,
  reuseSheets,
  usesBySong,
  usesScore,
} from './score-reuse';
import { carryDraft, type Carried } from './score-moves';
import {
  applySectionEditDraft,
  followedEditSummary,
  sheetLabel,
  type SectionEditDraft,
} from './sheet';

function setup() {
  const chart = newChart(newSong('Reuse', 'Test').id);
  const section = (role: Role) => ({ ...newSection(role), role });
  const [verse, chorus, second, third] = [
    section('verse'),
    section('chorus'),
    section('verse'),
    section('verse'),
  ];
  const cue: Section = { ...newSection('verse'), role: 'verse', cue: true };
  chart.content.sections = [verse, chorus, second, cue, third];
  const score = { ...newDrumSheet('4/4'), name: 'Groove' };
  const placed = linkedMusicCopy(score);
  verse.sheets = [placed];
  const save = (
    sheets: DrumSheet[],
    reuse: Record<string, Record<string, boolean>>,
    form: Partial<SectionEditDraft> = {},
  ) =>
    applySectionEditDraft(chart, verse.id, {
      role: 'verse',
      roleTouched: false,
      isCue: false,
      customTitle: '',
      useCustomTitle: false,
      barsText: '',
      barsConfirmed: false,
      notes: '',
      highlightTouched: false,
      sheets,
      reuse,
      ...form,
    });
  const { sections } = chart.content;
  /** Whether the form shows a section as having a score, with nothing chosen. */
  const uses = (section: Section, sheet: DrumSheet, sheets = [sheet]) =>
    usesScore(reusePairs(sections, verse.id, sheets), section, sheet, {});
  return { chart, sections, uses, verse, chorus, second, third, cue, placed, score, save };
}

describe('using a score in other sections', () => {
  it('offers sections of the same type first and leaves out cues', () => {
    const { chart, verse, chorus, second, third } = setup();
    const { sections } = chart.content;
    const { same, others } = reusePlaces(sections, verse, (s) => sheetLabel(s, sections));
    expect(same.map((p) => [p.section.id, p.label])).toEqual([
      [second.id, 'Verse 2'],
      [third.id, 'Verse 3'],
    ]);
    expect(others.map((p) => p.section.id)).toEqual([chorus.id]);
  });

  it('adds linked placements with their own IDs in one edit, and says where', () => {
    const { chart, verse, second, third, chorus, placed, score, save } = setup();
    const own = { ...newDrumSheet('4/4'), name: 'Fill' };
    second.sheets = [own];
    const result = save([{ ...placed, hidden: true, scale: 60 }], {
      [placed.id]: { [second.id]: true, [third.id]: true },
    });
    expect(second.sheets).toHaveLength(2);
    expect(second.sheets![0]).toEqual(own);
    for (const sheet of [second.sheets![1], third.sheets![0]]) {
      expect(sheet).toMatchObject({ sourceId: score.id, bars: placed.bars });
      // How the open placement is shown stays with it.
      expect(sheet).not.toHaveProperty('hidden');
      expect(sheet).not.toHaveProperty('scale');
    }
    const ids = [verse, second, third].flatMap((s) => s.sheets!.map((sheet) => sheet.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(chorus.sheets).toBeUndefined();
    expect(result.snapshots).toHaveLength(1);
    expect(result.snapshots[0].content.sections[4].sheets).toBeUndefined();
    expect(followedEditSummary(chart, verse.id, result)).toBe('Score added to Verse 2, Verse 3');
  });

  it('counts a choice as unsaved only while it would change something', () => {
    const { chart, verse, second, third, placed, save } = setup();
    const pending = (sheets: DrumSheet[], choices: Record<string, Record<string, boolean>>) =>
      pendingReuse(chart.content.sections, verse.id, sheets, choices);
    const choose = (on: boolean) => ({ [placed.id]: { [second.id]: on } });
    expect(pending([placed], {})).toEqual([]);
    expect(pending([placed], choose(true))).toHaveLength(1);
    // Chosen and thought better of, or for a score since taken out of the form.
    expect(pending([placed], choose(false))).toEqual([]);
    expect(pending([], choose(true))).toEqual([]);
    // A copy is linked as the form is saved, so choosing one counts too.
    expect(pending([unlinkedMusic(placed)], choose(true))).toHaveLength(1);
    save([placed], choose(true));
    expect(pending([placed], choose(true))).toEqual([]);
    expect(pending([placed], choose(false))).toHaveLength(1);
    expect(
      pending([placed], { [placed.id]: { [second.id]: false, [third.id]: true } }),
    ).toHaveLength(2);
  });

  it('does nothing twice, and removes only the placements of that score', () => {
    const { chart, uses, verse, second, placed, save } = setup();
    const choose = (on: boolean) => ({ [placed.id]: { [second.id]: on } });
    save([placed], choose(true));
    expect(uses(second, placed)).toBe(true);
    expect(save([placed], choose(true)).changed).toBe(false);
    expect(second.sheets).toHaveLength(1);
    const own = newDrumSheet('4/4');
    second.sheets!.push(own);
    const result = save([placed], choose(false));
    expect(second.sheets).toEqual([own]);
    expect(verse.sheets).toHaveLength(1);
    expect(followedEditSummary(chart, verse.id, result)).toBe('Score removed from Verse 2');
  });

  it('uses the music in the form, and leaves a score that became a copy alone', () => {
    const { chart, verse, second, placed } = setup();
    const edited = { ...placed, name: 'Busier groove' };
    const choices = { [placed.id]: { [second.id]: true } };
    const { sourceId, ...copy } = edited;
    expect(sourceId).toBeDefined();
    expect(reuseSheets(chart.content.sections, verse.id, [copy], choices).added).toEqual([]);
    expect(second.sheets).toBeUndefined();
    reuseSheets(chart.content.sections, verse.id, [edited], choices);
    expect(second.sheets![0].name).toBe('Busier groove');
  });

  it('links a copy as the form is saved, to a score in Sheet Music with the same music', () => {
    const { sections, verse, second, placed, score, save } = setup();
    const copy = unlinkedMusic(placed);
    const reuse = { [copy.id]: { [second.id]: true } };
    const library = { ...emptyLibrary(), sheetMusic: [score] };
    const same = linkReused({ sheets: [copy], reuse }, sections, verse.id, (fn) => fn(library));
    expect(same.sheets[0]).toEqual({ ...copy, sourceId: score.id });
    expect(library.sheetMusic).toEqual([score]);

    const edited = { ...copy, name: 'Busier groove' };
    const own = linkReused({ sheets: [edited], reuse }, sections, verse.id, (fn) => fn(library));
    expect(library.sheetMusic).toHaveLength(2);
    expect(library.sheetMusic[0]).toMatchObject({ id: own.sheets[0].sourceId, name: edited.name });
    save(own.sheets, reuse);
    expect(second.sheets).toMatchObject([{ sourceId: library.sheetMusic[0].id }]);
  });

  it('leaves Sheet Music alone when a copy goes nowhere else', () => {
    const { sections, verse, second, placed } = setup();
    const draft = {
      sheets: [unlinkedMusic(placed)],
      reuse: { [placed.id]: { [second.id]: false } },
    };
    const never = () => {
      throw new Error('Changed the library');
    };
    expect(linkReused(draft, sections, verse.id, never)).toBe(draft);
    expect(linkReused({ ...draft, reuse: {} }, sections, verse.id, never).sheets).toBe(
      draft.sheets,
    );
  });

  it('shows that a section already has the score a copy was made from, and never adds a second', () => {
    const { uses, second, third, placed, score, save } = setup();
    second.sheets = [linkedMusicCopy(score)];
    const copy = unlinkedMusic(placed);
    expect(uses(second, copy)).toBe(true);
    expect(uses(third, copy)).toBe(false);
    const linked = { ...copy, sourceId: score.id };
    save([linked], { [copy.id]: { [second.id]: true, [third.id]: true } });
    expect([second.sheets, third.sheets!].map((s) => s.length)).toEqual([1, 1]);
    save([copy], { [copy.id]: { [second.id]: false } });
    expect(second.sheets).toBeUndefined();
  });

  it('gives another section one score in two places, each row turning only its own on or off', () => {
    const { sections, uses, verse, second, placed, score, save } = setup();
    verse.bars = second.bars = 8;
    const rows = [4, 8].map((bar) => ({ ...linkedMusicCopy(score), playsFrom: { bar } }));
    const places = () => (second.sheets ?? []).map((s) => s.playsFrom?.bar);
    const choose = (on: boolean, ...list: DrumSheet[]) =>
      Object.fromEntries(list.map((s) => [s.id, { [second.id]: on }]));
    expect(placed.sourceId).toBe(rows[0].sourceId);
    save(rows, choose(true, ...rows));
    expect(places()).toEqual([4, 8]);
    expect(rows.map((s) => uses(second, s, rows))).toEqual([true, true]);
    save(rows, choose(false, rows[0]));
    expect(places()).toEqual([8]);
    expect(rows.map((s) => uses(second, s, rows))).toEqual([false, true]);
    save(rows, choose(true, rows[0]));
    expect(places()).toEqual([8, 4]);
    // One moved elsewhere still counts for the row left without a match.
    second.sheets![1].playsFrom = { bar: 2 };
    expect(pendingReuse(sections, verse.id, rows, choose(true, ...rows))).toEqual([]);
  });

  it('counts the scores it gave to other sections, or took from them', () => {
    const { chart, verse, second, third, placed, save } = setup();
    const fill = linkedMusicCopy({ ...newDrumSheet('4/4'), name: 'Fill' });
    fill.bars[0][0].hits = [{ tick: 0, drum: 'snare' }];
    const said = (choices: Record<string, Record<string, boolean>>) =>
      followedEditSummary(chart, verse.id, save([placed, fill], choices));
    const to = (on: boolean, ...sections: Section[]) =>
      Object.fromEntries(sections.map((s) => [s.id, on]));
    expect(said({ [placed.id]: to(true, second), [fill.id]: to(true, second) })).toBe(
      '2 scores added to Verse 2',
    );
    expect(said({ [placed.id]: { ...to(false, second), ...to(true, third) }, [fill.id]: {} })).toBe(
      'Score added to Verse 3 · removed from Verse 2',
    );
    expect(
      said({
        [placed.id]: { ...to(false, third), ...to(true, second) },
        [fill.id]: { ...to(false, second), ...to(true, third) },
      }),
    ).toBe('2 scores added to Verse 2, Verse 3 · 2 removed from Verse 2, Verse 3');
    expect(said({ [placed.id]: to(false, second), [fill.id]: to(false, third) })).toBe(
      '2 scores removed from Verse 2, Verse 3',
    );
  });

  it('puts a chosen score where the form said, whatever count is saved with it', () => {
    const { chart, verse, second, score } = setup();
    second.bars = 8;
    verse.bars = 8;
    const rows = [4, 8].map((bar) => ({ ...linkedMusicCopy(score), playsFrom: { bar } }));
    second.sheets = [{ ...linkedMusicCopy(score), playsFrom: { bar: 8 } }];
    const before = structuredClone(verse);
    verse.bars = 4;
    reuseSheets(
      chart.content.sections,
      verse.id,
      rows,
      { [rows[0].id]: { [second.id]: true } },
      undefined,
      before,
    );
    expect(second.sheets).toHaveLength(2);
  });

  it('keeps a choice for the score it was made for as the form moves them', () => {
    // The fills are in the section already, or new to the form.
    for (const own of [true, false])
      for (const [index, on, saved] of [
        [1, false, []],
        [0, true, [16, 10]],
      ] as const) {
        const { sections, verse, second, score, save } = setup();
        Object.assign(verse, { bars: 20 });
        Object.assign(second, { bars: 16 });
        second.sheets = [{ ...linkedMusicCopy(score), playsFrom: { bar: 16 } }];
        const rows = [10, 20].map((bar) => ({ ...linkedMusicCopy(score), playsFrom: { bar } }));
        verse.sheets = own ? rows : [];
        const choices = { [rows[index].id]: { [second.id]: on } };
        const opened: Carried = { bars: 20, automatic: false, scores: {} };
        const { sheets, carried } = carryDraft(rows, opened, 17, true)!;
        expect(sheets.map((s) => s.playsFrom?.bar)).toEqual([10, 17]);
        const chosen = [`${rows[index].id}:${second.id}:${on}`];
        expect(pendingReuse(sections, verse.id, rows, choices)).toEqual(chosen);
        expect(pendingReuse(sections, verse.id, sheets, choices, carried.scores)).toEqual(chosen);
        save(sheets, choices, { barsText: '17', began: carried.scores });
        expect((second.sheets ?? []).map((s) => s.playsFrom?.bar)).toEqual(saved);
      }
  });

  it('keeps a choice for a score that the drummer then moves', () => {
    const { verse, second, score, save } = setup();
    verse.bars = second.bars = 8;
    second.sheets = [{ ...linkedMusicCopy(score), playsFrom: { bar: 8 } }];
    verse.sheets = [4, 8].map((bar) => ({ ...linkedMusicCopy(score), playsFrom: { bar } }));
    const [first, last] = verse.sheets;
    save([first, { ...last, playsFrom: { bar: 2 } }], { [last.id]: { [second.id]: false } });
    expect(second.sheets).toBeUndefined();
  });

  it('leaves two copies alone when a section is turned off and on again', () => {
    const { sections, verse, second, placed } = setup();
    const copy = unlinkedMusic(placed);
    second.sheets = [unlinkedMusic(linkedMusicCopy(placed))];
    const draft = { sheets: [copy], reuse: { [copy.id]: { [second.id]: true } } };
    const never = () => {
      throw new Error('Changed the library');
    };
    expect(linkReused(draft, sections, verse.id, never)).toBe(draft);
  });

  it('re-evaluates untouched default placements per target section without clobbering existing grooves', () => {
    const { verse, chorus, second, third, score, save } = setup();
    const fourBar: DrumSheet = {
      ...score,
      name: 'New',
      bars: Array.from({ length: 4 }, () => structuredClone(score.bars[0])),
    };
    const old: DrumSheet = {
      ...linkedMusicCopy({ ...newDrumSheet('4/4'), name: 'Old' }),
      playsFrom: { bar: 1, loop: true },
    };
    verse.bars = 4;
    chorus.bars = 8; // empty multiple -> loops from bar 1
    second.bars = 8;
    second.sheets = [old]; // already has a placed groove -> arrives silent
    third.bars = 6; // non-multiple -> arrives silent

    const fresh: DrumSheet = { ...linkedMusicCopy(fourBar), playsFrom: { bar: 1 } };
    verse.sheets = [];
    save(
      [fresh],
      { [fresh.id]: { [chorus.id]: true, [second.id]: true, [third.id]: true } },
      { barsText: '4', defaultedSheets: [fresh.id] },
    );

    expect(chorus.sheets![0].playsFrom).toEqual({ bar: 1, loop: true });
    expect(second.sheets).toHaveLength(2);
    expect(second.sheets![0].playsFrom).toEqual({ bar: 1, loop: true });
    expect(second.sheets![1].playsFrom).toBeUndefined();
    expect(third.sheets![0].playsFrom).toBeUndefined();
  });

  it('places a defaulted groove even when an explicit fill appears earlier in the same save', () => {
    const { verse, chorus, score, save } = setup();
    verse.bars = chorus.bars = 8;
    const fill: DrumSheet = {
      ...linkedMusicCopy({ ...newDrumSheet('4/4'), name: 'Fill' }),
      playsFrom: { bar: 8 },
    };
    const groove: DrumSheet = {
      ...linkedMusicCopy({
        ...score,
        name: 'Groove',
        bars: [structuredClone(score.bars[0]), structuredClone(score.bars[0])],
      }),
      playsFrom: { bar: 1, loop: true },
    };
    const extra: DrumSheet = {
      ...linkedMusicCopy({ ...newDrumSheet('4/4'), name: 'Extra' }),
      playsFrom: { bar: 1, loop: true },
    };
    verse.sheets = [];
    save(
      [fill, groove, extra],
      {
        [fill.id]: { [chorus.id]: true },
        [groove.id]: { [chorus.id]: true },
        [extra.id]: { [chorus.id]: true },
      },
      { barsText: '8', defaultedSheets: [groove.id, extra.id] },
    );
    expect(chorus.sheets!.map((s) => [s.name, s.playsFrom])).toEqual([
      ['Fill', { bar: 8 }],
      ['Groove', { bar: 1, loop: true }],
      ['Extra', undefined],
    ]);
  });

  it('groups where a score is used by song', () => {
    const place = (chartId: string, label: string) => ({
      chartId,
      label,
      placementId: chartId + label,
      song: 'Song ' + chartId,
      sameChart: chartId === 'a',
    });
    expect(
      usesBySong([
        place('a', 'Verse 1'),
        place('a', 'Verse 1'),
        place('a', 'Chorus'),
        place('b', 'Cue'),
      ]),
    ).toMatchObject([
      { chartId: 'a', labels: ['Verse 1', 'Chorus'], sameChart: true },
      { chartId: 'b', labels: ['Cue'], sameChart: false },
    ]);
  });
});
