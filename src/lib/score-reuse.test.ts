import { describe, expect, it } from 'vitest';
import { linkedMusicCopy, newDrumSheet, type DrumSheet } from './drums';
import { newChart, newSection, newSong, type Role, type Section } from './model';
import { pendingReuse, reusePlaces, reuseSheets, usesBySong, usesScore } from './score-reuse';
import { applySectionEditDraft, followedEditSummary, sheetLabel } from './sheet';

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
  const save = (sheets: DrumSheet[], reuse: Record<string, Record<string, boolean>>) =>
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
    });
  return { chart, verse, chorus, second, third, cue, placed, score, save };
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
    save([placed], choose(true));
    expect(pending([placed], choose(true))).toEqual([]);
    expect(pending([placed], choose(false))).toHaveLength(1);
    expect(
      pending([placed], { [placed.id]: { [second.id]: false, [third.id]: true } }),
    ).toHaveLength(2);
  });

  it('does nothing twice, and removes only the placements of that score', () => {
    const { chart, verse, second, placed, save } = setup();
    const choose = (on: boolean) => ({ [placed.id]: { [second.id]: on } });
    save([placed], choose(true));
    expect(usesScore(second, placed, {})).toBe(true);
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
