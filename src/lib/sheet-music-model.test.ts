import { describe, expect, it } from 'vitest';
import {
  applyFoundLyrics,
  applyRedetectedSections,
  copySectionMetadata,
  cutAtLine,
  cutSections,
  ensureCutRanges,
  insertEmptyCutSection,
  normalizeLyricCues,
  pasteSectionMetadata,
  remapLyricsAndCues,
  removeSectionHeading,
  upsertLyricCue,
} from './cut';
import { createDemo } from './demo';
import {
  clampSheetMusicScale,
  cueLabel,
  describeLinkedTargets,
  generatedScoreName,
  linkedMusicCopy,
  linkedSaveMessage,
  musicCopy,
  newDrumSheet,
  reconcileSheets,
  relinkMusic,
  preserveRemovedMusic,
  saveMusic,
  scoreCopyName,
  scoreName,
  syncLinkedScore,
  uniqueGeneratedScoreName,
  unlinkedMusic,
  updateLinkedDraft,
  type DrumSheet,
} from './drums';
import { checkLibraryIntegrity } from './library-store';
import {
  ChartSchema,
  MUSIC_CUE_TEXT,
  contentSheetIds,
  deleteChart,
  deleteSong,
  deleteSetlist,
  duplicateChart,
  emptyLibrary,
  ensureUniqueSheetIds,
  lostSheetIds,
  newChart,
  newSection,
  newSong,
  now,
  restoreChartSnapshot,
  uid,
  type Chart,
  type ChartVersion,
  type Library,
} from './model';
import { parseLyrics } from './sectioning';
import { applySectionEditDraft, sheetLabel, type SectionEditDraft } from './sheet';
import { isUntouchedLyricStart } from './slicing-state';
import { createBackup, mergeBackup, parseBackup } from './storage';
import { recoveryFiles } from './backup';
import { moveToDeleted, restoreDeleted } from './recently-deleted';

const LYRICS = [
  'Streetlights hum along the empty lane',
  'Raindrops tapping on the windowpane',
  'Kick drum breathing in the dead of night',
  'Waiting for the green to turn the light',
  '',
  'Turn it up into the midnight neon',
  'Ride the crash until the dark is gone',
  'Four on the floor, we keep the pocket tight',
  'Driving through the static till the morning light',
].join('\n');

/** A one-bar 4/4 groove: kick on 1, snare on 2. */
function groove(): DrumSheet {
  const sheet = newDrumSheet('4/4');
  sheet.bars[0][0].hits.push({ tick: 0, drum: 'kick' });
  sheet.bars[0][1].hits.push({ tick: 0, drum: 'snare', mark: 'accent' });
  return sheet;
}

function chartWithLyrics(raw = LYRICS): Chart {
  return newChart(newSong('Midnight Neon', 'The Night Owls').id, parseLyrics(raw, 'manual'));
}

/** Verse [0, 4) and Chorus [4, 8), each with its own groove. */
function cutChart() {
  const chart = chartWithLyrics();
  ensureCutRanges(chart);
  cutAtLine(chart, 4);
  const [verse, chorus] = cutSections(chart.content.sections);
  verse.sheets = [groove()];
  chorus.sheets = [groove(), groove()];
  return { chart, verse, chorus };
}

function draftFor(chart: Chart, sectionId: string): SectionEditDraft {
  const section = chart.content.sections.find((item) => item.id === sectionId)!;
  return {
    role: section.role,
    roleTouched: false,
    isCue: false,
    customTitle: '',
    useCustomTitle: false,
    barsText: section.bars == null ? '' : String(section.bars),
    barsConfirmed: false,
    notes: section.notes,
    highlightTouched: false,
  };
}

function libraryWith(chart: Chart): Library {
  const song = newSong('Midnight Neon', 'The Night Owls');
  chart.songId = song.id;
  const library = emptyLibrary();
  library.songs.push(song);
  library.charts.push(chart);
  return library;
}

describe('drum sheets in the v1 schema', () => {
  it('opens a chart saved before sheet music unchanged', () => {
    const { chart } = createDemo();
    const parsed = ChartSchema.parse(structuredClone(chart));
    expect(parsed).toEqual(chart);
    expect(contentSheetIds(parsed.content)).toEqual([]);
  });

  it('validates, round-trips and reconciles per-placement scale without leaking into library copies', () => {
    const { chart, verse } = cutChart();
    verse.sheets![0].scale = 70;
    const restored = parseBackup(JSON.stringify(createBackup(libraryWith(chart)))).library;
    expect(restored.charts[0].content.sections[0].sheets?.[0].scale).toBe(70);

    const copy = musicCopy(verse.sheets![0]);
    expect(copy.scale).toBeUndefined();

    expect(clampSheetMusicScale(25)).toBe(40);
    expect(clampSheetMusicScale(68)).toBe(70);
    expect(clampSheetMusicScale(150)).toBe(120);

    const invalidLow = structuredClone(chart);
    invalidLow.content.sections[0].sheets![0].scale = 35;
    expect(ChartSchema.safeParse(invalidLow).success).toBe(false);

    const invalidHigh = structuredClone(chart);
    invalidHigh.content.sections[0].sheets![0].scale = 125;
    expect(ChartSchema.safeParse(invalidHigh).success).toBe(false);

    const original = [groove()];
    const draft = [{ ...original[0] }];
    const latest = [{ ...original[0], scale: 65 }];
    expect(reconcileSheets(original, draft, latest)[0].scale).toBe(65);
  });

  it('round-trips section and cue music, hidden sheets and the song switch through a backup', () => {
    const { chart, verse } = cutChart();
    verse.sheets![0].hidden = true;
    upsertLyricCue(chart, { line: 1, placement: 'end', text: 'Fill', sheets: [groove()] });
    const library = libraryWith(chart);
    library.songs[0].hideSheetMusic = true;
    const version: ChartVersion = {
      id: uid(),
      chartId: chart.id,
      song: structuredClone(library.songs[0]),
      number: 1,
      createdAt: now(),
      content: structuredClone(chart.content),
      lyricsPermitted: true,
      attribution: '',
      sourceWarnings: [],
    };
    library.versions.push(version);
    library.setlists.push({
      id: uid(),
      name: 'Friday',
      notes: '',
      updatedAt: now(),
      entries: [{ id: uid(), versionId: version.id, chartId: chart.id, note: '' }],
    });

    const restored = parseBackup(JSON.stringify(createBackup(library))).library;
    expect(restored.charts[0].content).toEqual(chart.content);
    expect(restored.songs[0].hideSheetMusic).toBe(true);
    // A frozen version keeps its saved IDs and contents.
    expect(restored.versions[0].content).toEqual(version.content);
    expect(contentSheetIds(restored.versions[0].content)).toEqual(contentSheetIds(chart.content));
    deleteChart(restored, chart.id);
    expect(restored.versions).toHaveLength(1);
    restored.sheetMusic = [];
    deleteSetlist(restored, restored.setlists[0].id);
    expect(restored.versions).toHaveLength(0);
    expect(restored.sheetMusic).toHaveLength(1);
    expect(restored.sheetMusic[0].bars).toEqual(verse.sheets![0].bars);
  });

  it('respects a deleted score on full restore and recovers the surviving copy on song deletion', () => {
    const { chart } = cutChart();
    const library = libraryWith(chart);
    library.sheetMusic = [];
    const restored = mergeBackup(
      emptyLibrary(),
      parseBackup(JSON.stringify(createBackup(library))),
    );
    expect(restored.sheetMusic).toEqual([]);
    const project = mergeBackup(emptyLibrary(), createBackup(library, chart.id));
    expect(project.sheetMusic).toHaveLength(1);
    deleteSong(restored, chart.songId);
    expect(restored.sheetMusic).toHaveLength(1);
    expect(restored.sheetMusic![0].bars).toEqual(groove().bars);
  });

  it('retains a missing cue variation exactly once across editing, undo and deleting a chart', () => {
    const { chart } = cutChart();
    const before = structuredClone(chart);
    const library = libraryWith(chart);
    const cue = { ...groove(), name: 'Turnaround', hidden: true };
    upsertLyricCue(chart, { line: 0, placement: 'end', text: 'Go', sheets: [cue] });
    saveMusic(library, { ...cue, name: 'New version' });
    const saved = library.sheetMusic!;
    preserveRemovedMusic(library, chart.content, structuredClone(chart.content));
    expect(library.sheetMusic).toBe(saved);
    restoreChartSnapshot(library, before);
    expect(saved).toHaveLength(1);
    expect(library.sheetMusic?.map((s) => s.name)).toEqual(['Turnaround', 'New version']);
    expect(library.sheetMusic![0].hidden).toBeUndefined();
    expect(library.sheetMusic![0].id).not.toBe(cue.id);
    deleteChart(library, chart.id);
    expect(library.sheetMusic).toHaveLength(3);
  });

  it('refuses a backup whose music is invalid rather than loading part of it', () => {
    const backup = createBackup(libraryWith(cutChart().chart));
    backup.library.charts[0].content.sections[0].sheets![0].bars[0][0].hits[0].tick = 5;
    expect(() => parseBackup(JSON.stringify(backup))).toThrow();
  });
});

describe('sheet identity', () => {
  it('repairs duplicate library IDs without discarding either score', () => {
    const library = emptyLibrary();
    const score = groove();
    library.sheetMusic = [score, { ...score, name: 'Variation' }];
    checkLibraryIntegrity(library);
    expect(library.sheetMusic[0]).toBe(score);
    expect(library.sheetMusic[1].id).not.toBe(score.id);
    expect(library.sheetMusic[1].name).toBe('Variation');
  });
  it('repairs a repeated sheet ID within a chart on load, keeping the first owner', () => {
    const { chart, verse, chorus } = cutChart();
    chorus.sheets![1] = { ...structuredClone(verse.sheets![0]) };
    const library = checkLibraryIntegrity(libraryWith(chart));
    const ids = contentSheetIds(library.charts[0].content);
    expect(new Set(ids).size).toBe(ids.length);
    expect(library.charts[0].content.sections[0].sheets![0].id).toBe(verse.sheets![0].id);
    // Hits survive the repair.
    expect(library.charts[0].content.sections[1].sheets![1].bars).toEqual(verse.sheets![0].bars);
  });

  it('leaves an intact chart and frozen versions untouched', () => {
    const { chart } = cutChart();
    const before = chart.content.sections.map((section) => section.sheets);
    expect(ensureUniqueSheetIds(chart.content)).toBe(false);
    expect(chart.content.sections.map((section) => section.sheets)).toEqual(before);
    chart.content.sections.forEach((section, index) => expect(section.sheets).toBe(before[index]));
  });

  it('duplicates a chart with independent copies under fresh IDs', () => {
    const { chart } = cutChart();
    const before = structuredClone(chart);
    const copy = duplicateChart(chart);
    expect(chart).toEqual(before);
    const ids = contentSheetIds(copy.content);
    expect(ids).toHaveLength(3);
    expect(ids.some((id) => contentSheetIds(chart.content).includes(id))).toBe(false);
    copy.content.sections[0].sheets![0].bars[0][0].hits = [];
    expect(chart.content.sections[0].sheets![0].bars[0][0].hits).toHaveLength(1);
  });

  it('never treats a section with music as an untouched automatic placeholder', () => {
    const chart = chartWithLyrics();
    expect(isUntouchedLyricStart(chart)).toBe(true);
    chart.content.sections[0].sheets = [groove()];
    expect(isUntouchedLyricStart(chart)).toBe(false);
  });
});

describe('section edits', () => {
  it('keeps music when the draft omits it, replaces it when given and removes it with []', () => {
    const { chart, verse } = cutChart();
    const original = structuredClone(verse.sheets);
    const notes = applySectionEditDraft(chart, verse.id, {
      ...draftFor(chart, verse.id),
      notes: 'Dry kick',
    });
    expect(notes.changed).toBe(true);
    expect(verse.sheets).toEqual(original);

    const next = [...original!, groove()];
    const added = applySectionEditDraft(chart, verse.id, {
      ...draftFor(chart, verse.id),
      sheets: next,
    });
    expect(added.changed).toBe(true);
    expect(verse.sheets).toEqual(next);
    expect(added.snapshots[0].content.sections[0].sheets).toEqual(original);

    const same = applySectionEditDraft(chart, verse.id, {
      ...draftFor(chart, verse.id),
      sheets: next,
    });
    expect(same.changed).toBe(false);

    const removed = applySectionEditDraft(chart, verse.id, {
      ...draftFor(chart, verse.id),
      sheets: [],
    });
    expect(removed.changed).toBe(true);
    expect(verse.sheets).toBeUndefined();
  });

  it('gives a sheet already owned elsewhere in the chart a fresh ID', () => {
    const { chart, verse, chorus } = cutChart();
    const borrowed = structuredClone(chorus.sheets![0]);
    applySectionEditDraft(chart, verse.id, { ...draftFor(chart, verse.id), sheets: [borrowed] });
    expect(verse.sheets![0].id).not.toBe(borrowed.id);
    expect(verse.sheets![0].bars).toEqual(borrowed.bars);
    expect(chorus.sheets![0].id).toBe(borrowed.id);
  });

  it('keeps music through a role change and recalculation', () => {
    const { chart, verse } = cutChart();
    const original = structuredClone(chart.content.sections.map((section) => section.sheets));
    applySectionEditDraft(chart, verse.id, {
      ...draftFor(chart, verse.id),
      role: 'chorus',
      roleTouched: true,
    });
    expect(chart.content.sections.map((section) => section.sheets)).toEqual(original);
  });
});

describe('cuts and headings', () => {
  it('keeps music on the original heading exactly once when splitting it', () => {
    const { chart, verse } = cutChart();
    const ids = contentSheetIds(chart.content);
    cutAtLine(chart, 2);
    expect(cutSections(chart.content.sections)).toHaveLength(3);
    expect(contentSheetIds(chart.content)).toEqual(ids);
    expect(cutSections(chart.content.sections)[0].id).toBe(verse.id);
    expect(cutSections(chart.content.sections)[1].sheets).toBeUndefined();
  });

  it('moves a removed heading’s music to the section absorbing its lyrics, in reading order', () => {
    const up = cutChart();
    const upOrder = contentSheetIds(up.chart.content);
    expect(removeSectionHeading(up.chart, up.chorus.id)).toBe(true);
    expect(cutSections(up.chart.content.sections)[0].sheets!.map((sheet) => sheet.id)).toEqual(
      upOrder,
    );

    const down = cutChart();
    const downOrder = contentSheetIds(down.chart.content);
    expect(removeSectionHeading(down.chart, down.verse.id)).toBe(true);
    const [absorbing] = cutSections(down.chart.content.sections);
    expect(absorbing.id).toBe(down.chorus.id);
    expect(absorbing.sheets!.map((sheet) => sheet.id)).toEqual(downOrder);
  });

  it('reports music lost with a heading or cue row that has no recipient', () => {
    const chart = newChart(newSong().id);
    const introId = insertEmptyCutSection(chart, { role: 'intro' })!;
    const cueId = insertEmptyCutSection(chart, { cue: true, note: 'Hits' })!;
    const [intro, cue] = chart.content.sections;
    intro.sheets = [groove()];
    cue.sheets = [groove()];
    const before = structuredClone(chart.content);

    expect(removeSectionHeading(chart, cueId)).toBe(true);
    expect(lostSheetIds(before, chart.content)).toEqual([cue.sheets[0].id]);
    expect(removeSectionHeading(chart, introId)).toBe(true);
    expect(lostSheetIds(before, chart.content)).toEqual(contentSheetIds(before));
  });

  it('copies and pastes music as independent copies that replace the target’s sheets', () => {
    const { chart, verse, chorus } = cutChart();
    const clipboard = copySectionMetadata(verse, 'Verse');
    verse.sheets![0].bars[0][0].hits = [];
    expect(clipboard.sheets![0].bars[0][0].hits).toHaveLength(1);

    pasteSectionMetadata(chorus, clipboard);
    expect(chorus.sheets).toHaveLength(1);
    expect(chorus.sheets![0].id).not.toBe(clipboard.sheets![0].id);
    expect(chorus.sheets![0].bars).toEqual(clipboard.sheets![0].bars);
    const ids = contentSheetIds(chart.content);
    expect(new Set(ids).size).toBe(ids.length);

    // Pasting from a section without music replaces the target's music too.
    verse.sheets = undefined;
    pasteSectionMetadata(chorus, copySectionMetadata(verse, 'Verse'));
    expect(chorus.sheets).toBeUndefined();
  });

  it('keeps written cue music through a first detection only', () => {
    const { chart } = cutChart();
    upsertLyricCue(chart, { line: 2, placement: 'end', text: 'Fill', sheets: [groove()] });
    const cueIds = chart.content.lyricCues![0].sheets!.map((sheet) => sheet.id);
    const fresh = structuredClone(chart.content.sections).map((section) => {
      delete section.sheets;
      return section;
    });
    const first = structuredClone(chart);
    applyRedetectedSections(first, fresh, 'key', { keepCues: true });
    expect(first.content.lyricCues![0].sheets!.map((sheet) => sheet.id)).toEqual(cueIds);
    expect(lostSheetIds(chart.content, first.content)).toHaveLength(3);

    applyRedetectedSections(chart, fresh, 'key');
    expect(lostSheetIds(first.content, chart.content)).toEqual(cueIds);
  });
});

describe('written lyric cues', () => {
  it('keeps both lists in order, deduplicated by identity, when two cues meet', () => {
    const [a, b, c] = [groove(), groove(), groove()];
    const cues = normalizeLyricCues(
      [
        { line: 1, placement: 'after', text: 'Crash', sheets: [a, b] },
        { line: 2, placement: 'before', text: 'Fill', sheets: [b, c] },
      ],
      4,
    );
    expect(cues).toHaveLength(1);
    expect(cues[0].text).toBe('Crash · Fill');
    expect(cues[0].sheets!.map((sheet) => sheet.id)).toEqual([a.id, b.id, c.id]);
  });

  it('captions music-only cues and drops only cues with neither text nor music', () => {
    const sheet = groove();
    expect(
      normalizeLyricCues(
        [
          { line: 0, placement: 'end', text: '  ', sheets: [sheet] },
          { line: 1, placement: 'end', text: ' ' },
          { line: 2, placement: 'end', text: ' ', sheets: [] },
        ],
        4,
      ),
    ).toEqual([{ line: 0, placement: 'end', text: MUSIC_CUE_TEXT, sheets: [sheet] }]);
  });

  it('keeps music on upsert unless replaced, and clearing a caption alone never deletes it', () => {
    const chart = chartWithLyrics();
    const sheet = groove();
    upsertLyricCue(chart, { line: 1, placement: 'end', text: 'Fill', sheets: [sheet] });
    upsertLyricCue(chart, { line: 1, placement: 'end', text: 'Big fill' });
    expect(chart.content.lyricCues).toEqual([
      { line: 1, placement: 'end', text: 'Big fill', sheets: [sheet] },
    ]);

    upsertLyricCue(chart, { line: 1, placement: 'end', text: '' });
    expect(chart.content.lyricCues).toEqual([
      { line: 1, placement: 'end', text: MUSIC_CUE_TEXT, sheets: [sheet] },
    ]);

    upsertLyricCue(chart, { line: 1, placement: 'end', text: 'Words only', sheets: [] });
    expect(chart.content.lyricCues).toEqual([{ line: 1, placement: 'end', text: 'Words only' }]);

    upsertLyricCue(chart, { line: 1, placement: 'end', text: '' });
    expect(chart.content.lyricCues).toBeUndefined();
  });

  it('stores an independent copy and re-mints an ID already owned elsewhere', () => {
    const { chart, verse } = cutChart();
    const borrowed = structuredClone(verse.sheets![0]);
    upsertLyricCue(chart, { line: 0, placement: 'end', text: 'Fill', sheets: [borrowed] });
    const stored = chart.content.lyricCues![0].sheets![0];
    expect(stored).not.toBe(borrowed);
    expect(stored.id).not.toBe(borrowed.id);
    expect(verse.sheets![0].id).toBe(borrowed.id);
    expect(stored.bars).toEqual(borrowed.bars);
  });

  it('keeps separate fills on repeated lines when another repetition is added', () => {
    const repeat = 'Tap tap tap\n';
    const chart = chartWithLyrics(repeat.repeat(2) + 'Then go');
    const first = groove();
    const second = groove();
    second.bars[0][0].hits = [{ tick: 0, drum: 'crash' }];
    upsertLyricCue(chart, { line: 0, placement: 'end', text: '', sheets: [first] });
    upsertLyricCue(chart, { line: 1, placement: 'end', text: '', sheets: [second] });
    const result = remapLyricsAndCues(chart, parseLyrics(repeat.repeat(3) + 'Then go'));
    expect(result.droppedCues).toEqual([]);
    expect(chart.content.lyricCues?.map((cue) => [cue.line, cue.sheets])).toEqual([
      [0, [first]],
      [1, [second]],
    ]);
  });

  it('never puts new music on an unrelated line still in a section copy', () => {
    const chart = chartWithLyrics('Morning light\nAfternoon sky');
    const previous = chart.source.lines[0].id;
    remapLyricsAndCues(chart, parseLyrics('Wind in the reeds\nAfternoon sky'));
    const sheet = groove();
    upsertLyricCue(chart, { line: 0, placement: 'end', text: '', sheets: [sheet] });
    expect(chart.source.lines[0].id).not.toBe(previous);
    expect(chart.content.lyricCues?.[0].sheets).toEqual([sheet]);
  });

  it('carries music through a lyric edit, merging cues that meet and reporting dropped music', () => {
    const chart = chartWithLyrics(
      ['One line here', 'Two line here', 'Three to delete entirely', 'Four'].join('\n'),
    );
    const [a, b, c] = [groove(), groove(), groove()];
    chart.content.lyricCues = [
      { line: 0, placement: 'end', text: 'Hats', sheets: [a] },
      { line: 1, placement: 'end', text: 'Fill', sheets: [b] },
      { line: 2, placement: 'end', text: 'Gone', sheets: [c] },
    ];
    const { droppedCues } = remapLyricsAndCues(
      chart,
      parseLyrics(
        ['Brand new first', 'One line here', 'Two line here', 'Four'].join('\n'),
        'manual',
      ),
    );
    expect(chart.content.lyricCues).toEqual([
      { line: 1, placement: 'end', text: 'Hats', sheets: [a] },
      { line: 2, placement: 'end', text: 'Fill', sheets: [b] },
    ]);
    expect(droppedCues).toEqual([{ line: 2, placement: 'end', text: 'Gone', sheets: [c] }]);
  });
});

describe('backup merges', () => {
  it('treats the song switch as a local preference, never a conflicting song', () => {
    const local = libraryWith(cutChart().chart);
    local.songs[0].hideSheetMusic = true;
    const incoming = structuredClone(local);
    delete incoming.songs[0].hideSheetMusic;
    const merged = mergeBackup(local, createBackup(incoming));
    expect(merged.songs).toHaveLength(1);
    expect(merged.charts).toHaveLength(1);
    expect(merged.songs[0].hideSheetMusic).toBe(true);

    const shown = structuredClone(local);
    delete shown.songs[0].hideSheetMusic;
    const kept = mergeBackup(shown, createBackup(local));
    expect(kept.songs).toHaveLength(1);
    expect(kept.songs[0].hideSheetMusic).toBeUndefined();

    const fresh = mergeBackup(emptyLibrary(), createBackup(local));
    expect(fresh.songs[0].hideSheetMusic).toBe(true);
    expect(fresh.charts[0].content).toEqual(local.charts[0].content);
  });
});

it('keeps remapped music when Find lyrics detects the first sections', () => {
  const chart = chartWithLyrics();
  chart.content.sections = [];
  const sheet = groove();
  upsertLyricCue(chart, { line: 1, placement: 'end', text: 'Now', sheets: [sheet] });
  const source = parseLyrics('Ready and waiting\n' + LYRICS, 'manual');
  const sections = [newSection('Intro', 'intro', source.lines)];
  expect(applyFoundLyrics(chart, source, sections)).toEqual({ droppedCues: [] });
  expect(chart.content.lyricCues?.[0]).toMatchObject({ line: 2, sheets: [sheet] });
  expect(chart.content.sections[0].lines[2].id).toBe(chart.source.lines[2].id);
});

it('merges a stale placement draft without undoing another tab’s music or deletion', () => {
  const old = groove();
  const latest = { ...old, name: 'Changed in another tab' };
  const local = { ...old, name: 'Changed in this tab' };
  const other = groove();
  expect(reconcileSheets([old], [{ ...old, hidden: true }], [latest, other])).toEqual([
    { ...latest, hidden: true },
    other,
  ]);
  expect(reconcileSheets([old], [old], [])).toEqual([]);
  expect(reconcileSheets([old], [], [latest])).toEqual([latest]);
  const both = reconcileSheets([old], [local], [latest]);
  expect(both.map((s) => s.name)).toEqual([latest.name, local.name]);
  expect(both[0].id).not.toBe(both[1].id);
});

it('keeps newer section fields and flags a concurrent note conflict while attaching a score', () => {
  const { chart, verse } = cutChart();
  const original = structuredClone(verse);
  const draft = draftFor(chart, verse.id);
  verse.bars = 17;
  verse.notes = 'Written on the tablet';
  verse.titleMode = 'custom';
  verse.name = 'Pocket';
  const extra = groove();
  draft.sheets = [...original.sheets!, extra];
  const result = applySectionEditDraft(chart, verse.id, draft, { original });
  expect(result.conflicts).toBeUndefined();
  expect(verse).toMatchObject({ bars: 17, notes: 'Written on the tablet', name: 'Pocket' });
  expect(verse.sheets?.at(-1)).toEqual(extra);
  const conflict = applySectionEditDraft(
    chart,
    verse.id,
    { ...draft, notes: 'From the phone' },
    { original },
  );
  expect(conflict.conflicts).toEqual(['notes']);
  expect(verse.notes).toBe('Written on the tablet');
});

it('keeps copy names distinct at the score name limit without splitting an emoji', () => {
  const stem = 'A'.repeat(74);
  const score = { ...groove(), name: stem + '🥁take' };
  const copy = { ...score, name: scoreCopyName(score, [score]) };
  expect(copy.name).toBe(stem + ' copy');
  expect(scoreCopyName(copy, [score, copy])).toBe(stem.slice(0, 73) + ' copy 2');
});

it('splits independent score recovery by actual bytes, preserving duplicate takes and names', () => {
  const lib = emptyLibrary();
  const score = { ...groove(), name: 'Café 🥁'.repeat(7) };
  for (let i = 0; i < 9; i++) saveMusic(lib, score);
  const limit = 1200;
  const { songs, scores } = recoveryFiles(lib, undefined, limit);
  expect(scores.length).toBeGreaterThan(1);
  let restored = mergeBackup(emptyLibrary(), parseBackup(songs!));
  for (const json of scores) {
    expect(new TextEncoder().encode(json).byteLength).toBeLessThanOrEqual(limit);
    restored = mergeBackup(restored, parseBackup(json));
  }
  expect(new Set(restored.sheetMusic!.map((s) => s.id))).toEqual(
    new Set(lib.sheetMusic!.map((s) => s.id)),
  );
  for (const json of scores) restored = mergeBackup(restored, parseBackup(json));
  expect(restored.sheetMusic).toHaveLength(9);
});

it('does not let old lyric line identities target replacement lyrics', () => {
  const { chart } = cutChart();
  const previous = new Set(chart.source.lines.map((l) => l.id));
  const source = parseLyrics('Entirely different lyrics\nNot a surviving occurrence', 'manual');
  const row = newSection('Verse', 'verse', source.lines);
  row.cueIds = [source.lines[1].id];
  applyFoundLyrics(chart, source, [row]);
  expect(chart.source.lines.some((l) => previous.has(l.id))).toBe(false);
  expect(chart.content.sections[0].lines).toEqual(chart.source.lines);
  expect(chart.content.sections[0].cueIds).toEqual([chart.source.lines[1].id]);
});

it('restores duplicate takes in either file order alongside a local rename', () => {
  const score = groove();
  const lib = emptyLibrary();
  for (let i = 0; i < 4; i++) saveMusic(lib, score);
  const ids = lib.sheetMusic!.map((s) => s.id);
  const { scores } = recoveryFiles(lib, undefined, 800);
  expect(scores.length).toBeGreaterThan(1);
  for (const order of [scores, [...scores].reverse()]) {
    let restored = emptyLibrary();
    restored.sheetMusic = [{ ...lib.sheetMusic![0], name: 'Local rename' }];
    for (const json of [...order, ...order]) restored = mergeBackup(restored, parseBackup(json));
    expect(restored.sheetMusic!.map((s) => s.recovery?.sourceId ?? s.name)).toEqual([
      ...ids,
      'Local rename',
    ]);
    expect(new Set(restored.sheetMusic!.map((s) => s.id)).size).toBe(5);
  }
});

it('restores all possible written cue slots, including music before the first line', () => {
  const chart = chartWithLyrics(Array.from({ length: 800 }, (_, i) => 'Line ' + i).join('\n'));
  chart.content.lyricCues = chart.source.lines.flatMap((_, line) => [
    { line, placement: 'end' as const, text: 'End' },
    { line, placement: 'after' as const, text: 'After' },
  ]);
  const sheet = groove();
  upsertLyricCue(chart, { line: 0, placement: 'before', text: '', sheets: [sheet] });
  const restored = parseBackup(JSON.stringify(createBackup(libraryWith(chart))));
  expect(restored.library.charts[0].content.lyricCues).toHaveLength(1601);
  expect(restored.library.charts[0].content.lyricCues![0].sheets).toEqual([sheet]);
});

it('keeps all scores in an imported gap together when new lyrics split its two lines', () => {
  const chart = chartWithLyrics('Waves\nClouds');
  const first = groove(),
    second = groove();
  chart.content.lyricCues = [
    { line: 0, placement: 'after', text: 'First', sheets: [first] },
    { line: 1, placement: 'before', text: 'Second', sheets: [second] },
  ];
  remapLyricsAndCues(chart, parseLyrics('Waves\nBirds\nClouds'));
  expect(chart.content.lyricCues).toEqual([
    { line: 0, placement: 'after', text: 'First · Second', sheets: [first, second] },
  ]);
});

it('does not let one old recovery alias stand for both takes in a new backup', () => {
  const original = { ...groove(), name: 'Take' };
  const library = { ...emptyLibrary(), sheetMusic: [original] };
  const first = recoveryFiles(library).scores[0];
  const local = { ...emptyLibrary(), sheetMusic: [{ ...original, name: 'Renamed' }] };
  const merged = mergeBackup(local, parseBackup(first));
  saveMusic(merged, original, original.id);
  const takes = merged.sheetMusic!;
  expect(takes).toHaveLength(2);
  const again = recoveryFiles(merged, undefined, 800).scores;
  for (const order of [again, [...again].reverse()]) {
    let restored = { ...emptyLibrary(), sheetMusic: [takes[1]] } as Library;
    for (const file of [...order, ...order]) restored = mergeBackup(restored, parseBackup(file));
    expect(restored.sheetMusic!.map((s) => s.id).sort()).toEqual(takes.map((s) => s.id).sort());
  }
});

it('keeps both repeated-word fills when more repeats and a shorter line follow', () => {
  const chart = chartWithLyrics('Go go go\nGo go go');
  const sheets = [groove(), groove()];
  sheets.forEach((s, line) =>
    upsertLyricCue(chart, { line, placement: 'end', text: '', sheets: [s] }),
  );
  expect(
    remapLyricsAndCues(chart, parseLyrics('Go go go\nGo go go\nGo go go\nGo')).droppedCues,
  ).toEqual([]);
  expect(chart.content.lyricCues?.map((c) => [c.line, c.sheets?.[0].id])).toEqual([
    [0, sheets[0].id],
    [1, sheets[1].id],
  ]);
});

it('preserves a cue on a literal music symbol when lyrics change elsewhere', () => {
  const chart = chartWithLyrics('Slow now\n♪\nLouder');
  const sheet = groove();
  upsertLyricCue(chart, { line: 1, placement: 'end', text: '', sheets: [sheet] });
  remapLyricsAndCues(chart, parseLyrics('New first line\nSlow now\n♪\nLouder'));
  expect(chart.content.lyricCues).toMatchObject([{ line: 2, sheets: [sheet] }]);
});

it('keeps recovery identities when a full library containing charts is restored', () => {
  const original = { ...groove(), name: 'Original' };
  const source = { ...emptyLibrary(), sheetMusic: [original] };
  const part = parseBackup(recoveryFiles(source).scores[0]);
  const local = libraryWith(chartWithLyrics());
  local.sheetMusic = [{ ...original, name: 'Local' }];
  const merged = mergeBackup(local, part);
  const full = mergeBackup(emptyLibrary(), parseBackup(JSON.stringify(createBackup(merged))));
  expect(mergeBackup(full, part).sheetMusic?.map((s) => s.name)).toEqual(['Original', 'Local']);
});

it('matches the full passage when the first or last identical lyric is edited', () => {
  for (const text of ['Hold on tight\nHold on', 'Hold on\nHold on tight']) {
    const chart = chartWithLyrics('Hold on\nHold on');
    const takes = [groove(), groove()];
    takes.forEach((s, line) =>
      upsertLyricCue(chart, { line, placement: 'end', text: '', sheets: [s] }),
    );
    const original = structuredClone(chart.content.lyricCues);
    expect(remapLyricsAndCues(chart, parseLyrics(text)).droppedCues).toEqual([]);
    expect(chart.content.lyricCues).toEqual(original);
  }
});

describe('generated score names', () => {
  it('names a score after its song and section, or the section alone', () => {
    expect(generatedScoreName(' Superstition ', 'Chorus 1')).toBe('Superstition — Chorus 1');
    expect(generatedScoreName('  ', 'Chorus 1')).toBe('Chorus 1');
    expect(cueLabel('Stop on beat 1\nThen build')).toBe('Stop on beat 1');
    expect(cueLabel(' ')).toBe('Cue');
  });

  it('numbers clashes in parentheses, filling the first free number', () => {
    const base = 'Superstition — Chorus 1';
    expect(uniqueGeneratedScoreName(base, [])).toBe(base);
    expect(uniqueGeneratedScoreName(base, ['Superstition — Chorus 2'])).toBe(base);
    expect(uniqueGeneratedScoreName(base, [base])).toBe(`${base} (2)`);
    expect(uniqueGeneratedScoreName(base, [base, `${base} (2)`])).toBe(`${base} (3)`);
    expect(uniqueGeneratedScoreName(base, [`${base} `, `${base} (3)`])).toBe(`${base} (2)`);
  });

  it('stays within the name limit without splitting an emoji or losing the section', () => {
    const base = 'A'.repeat(75) + '🥁🥁🥁';
    expect(uniqueGeneratedScoreName(base, [])).toBe('A'.repeat(75) + '🥁🥁');
    const odd = 'A'.repeat(75) + '🥁' + 'B'.repeat(9);
    expect(uniqueGeneratedScoreName(odd, [odd.slice(0, 80)])).toBe('A'.repeat(75) + ' (2)');
    const split = 'A'.repeat(79) + '🥁';
    expect(uniqueGeneratedScoreName(split, [])).toBe('A'.repeat(79));

    const long = generatedScoreName('🥁'.repeat(150), 'Chorus 1');
    expect(long.isWellFormed()).toBe(true);
    const second = uniqueGeneratedScoreName(long, [long]);
    expect(second).toMatch(/… — Chorus 1 \(2\)$/);
    expect(second.length).toBeLessThanOrEqual(80);
  });

  it('leaves clashing names people chose alone', () => {
    const library = emptyLibrary();
    saveMusic(library, { ...groove(), name: 'Pocket' });
    saveMusic(library, { ...groove(), name: 'Pocket' });
    expect(library.sheetMusic!.map(scoreName)).toEqual(['Pocket', 'Pocket']);
  });
});

describe('linked scores', () => {
  const label: Parameters<typeof describeLinkedTargets>[2] = (section, sections) =>
    sheetLabel(section, sections) ?? 'Section';
  const louder = (sheet: DrumSheet): DrumSheet => {
    const next = structuredClone(sheet);
    next.name = 'Louder';
    next.bars[0][2].hits.push({ tick: 0, drum: 'crash' });
    return next;
  };

  /** One library score placed twice in a chart (once hidden and scaled), in a lyric cue, in
   * another song's chart and in a frozen version, beside one independent copy. */
  function linkedLibrary() {
    const { chart, verse, chorus } = cutChart();
    verse.role = 'verse';
    chorus.role = 'chorus';
    const library = libraryWith(chart);
    const score = saveMusic(library, { ...groove(), name: 'Pocket', folder: 'Takes' });
    const first = linkedMusicCopy(score);
    const second = { ...linkedMusicCopy(score), hidden: true, scale: 70 };
    const loose = musicCopy(score);
    verse.sheets = [first];
    chorus.sheets = [second, loose];
    upsertLyricCue(chart, {
      line: 5,
      placement: 'end',
      text: 'Fill',
      sheets: [linkedMusicCopy(score)],
    });
    const song = newSong('Wonderwall');
    const other = newChart(song.id);
    other.content.sections = [{ ...newSection('', 'bridge'), sheets: [linkedMusicCopy(score)] }];
    library.songs.push(song);
    library.charts.push(other);
    library.versions.push({
      id: uid(),
      chartId: chart.id,
      song: structuredClone(library.songs[0]),
      number: 1,
      createdAt: now(),
      content: structuredClone(chart.content),
      lyricsPermitted: true,
      attribution: '',
      sourceWarnings: [],
    });
    return { library, score, chart, other, verse, chorus, first, second, loose };
  }

  it('accepts an optional source ID and still opens scores without one', () => {
    const { chart, verse } = cutChart();
    expect(ChartSchema.parse(structuredClone(chart))).toEqual(chart);
    verse.sheets![0].sourceId = 'score_1-a';
    expect(ChartSchema.parse(structuredClone(chart))).toEqual(chart);
    for (const bad of ['', 'not an id', 'x'.repeat(121)]) {
      verse.sheets![0].sourceId = bad;
      expect(ChartSchema.safeParse(structuredClone(chart)).success).toBe(false);
    }
  });

  it('links only an explicit linked copy', () => {
    const score = { ...groove(), name: 'Pocket', folder: 'Takes' };
    const linked = linkedMusicCopy(score);
    expect(linked).toMatchObject({ sourceId: score.id, name: 'Pocket', bars: score.bars });
    expect(linked.id).not.toBe(score.id);
    expect(linked.folder).toBeUndefined();
    expect(linked.bars).not.toBe(score.bars);
    expect(linkedMusicCopy(score, 'placed').id).toBe('placed');
    expect(musicCopy(linked)).not.toHaveProperty('sourceId');
    expect(unlinkedMusic(linked)).not.toHaveProperty('sourceId');
    expect(linked.sourceId).toBe(score.id);
    // A link is not music: the placement still matches its library score.
    const library = { ...emptyLibrary(), sheetMusic: [score] };
    const { chart, verse } = cutChart();
    chart.content.sections = [{ ...verse, sheets: [linked] }];
    preserveRemovedMusic(library, chart.content);
    expect(library.sheetMusic).toEqual([score]);
  });

  it('describes every other live placement, never frozen versions', () => {
    const { library, score, chart, second, first } = linkedLibrary();
    const targets = describeLinkedTargets(library, score.id, label, {
      chartId: chart.id,
      placementId: first.id,
    });
    expect(targets.inLibrary).toBe(true);
    expect(targets.places.map((p) => [p.song, p.label, p.sameChart])).toEqual([
      ['Midnight Neon', 'Chorus 1', true],
      ['Midnight Neon', 'Chorus 1 cue', true],
      ['Wonderwall', 'Bridge', false],
    ]);
    expect(targets.places[0].placementId).toBe(second.id);
    expect(describeLinkedTargets(library, score.id, label).places).toHaveLength(4);
    expect(describeLinkedTargets(library, 'missing', label)).toEqual({
      inLibrary: false,
      places: [],
    });
  });

  it('says exactly what a save will reach', () => {
    const place = (song: string, text: string, sameChart: boolean) => ({
      chartId: 'c',
      placementId: text,
      song,
      label: text,
      sameChart,
    });
    const here = place('Superstition', 'Chorus 2', true);
    const bridge = place('Wonderwall', 'Bridge', false);
    const message = (places: (typeof here)[], inLibrary = true) =>
      linkedSaveMessage({ inLibrary, places }, 'chart');
    expect(message([])).toBe(
      'Saving will also update the linked score in Sheet Music, or you can keep this one as a separate copy.',
    );
    expect(message([here])).toBe(
      'Saving will also update the linked score in Sheet Music and 1 other place in this chart (Chorus 2), or you can keep this one as a separate copy.',
    );
    expect(message([here, bridge])).toBe(
      'Saving will also update the linked score in Sheet Music and 2 other places across your charts (Superstition — Chorus 2, Wonderwall — Bridge), or you can keep this one as a separate copy.',
    );
    expect(message([bridge], false)).toBe(
      'Saving will also update 1 other place in another chart (Wonderwall — Bridge), or you can keep this one as a separate copy.',
    );
    expect(message([here, here, here, here, here])).toContain(
      '(Chorus 2, Chorus 2, Chorus 2 and 2 more)',
    );
    expect(
      linkedSaveMessage(
        { inLibrary: true, places: [place('Superstition', 'Chorus 1', false), here] },
        'library',
      ),
    ).toBe(
      'This score is linked in 2 places (Superstition — Chorus 1, Chorus 2). Saving will update them too, or you can save a separate copy in Sheet Music.',
    );
  });

  it('updates the library score and all live placements, keeping what belongs to each', () => {
    const { library, score, chart, other, first, second, loose } = linkedLibrary();
    const versions = structuredClone(library.versions);
    const untouched = saveMusic(library, { ...groove(), name: 'Other' });
    const next = { ...louder(first), hidden: true, scale: 50 };
    syncLinkedScore(library, score.id, next);

    const saved = library.sheetMusic!.find((s) => s.id === score.id)!;
    expect(saved).toMatchObject({ name: 'Louder', folder: 'Takes', bars: next.bars });
    for (const key of ['sourceId', 'hidden', 'scale']) expect(saved).not.toHaveProperty(key);
    expect(library.sheetMusic).toHaveLength(2);
    expect(library.sheetMusic).toContainEqual(untouched);

    const [verse, chorus] = chart.content.sections;
    const music = { name: 'Louder', bars: next.bars, sourceId: score.id };
    expect(verse.sheets).toEqual([{ ...first, ...music }]);
    expect(chorus.sheets![0]).toEqual({ ...second, ...music });
    expect(chorus.sheets![1]).toEqual(loose);
    expect(chart.content.lyricCues![0].sheets![0]).toMatchObject(music);
    expect(other.content.sections[0].sheets![0]).toMatchObject(music);
    expect(library.versions).toEqual(versions);
  });

  it('removes notation the edit removed, and keeps a drifted take in the library', () => {
    const { library, score, chart, first } = linkedLibrary();
    first.expressions = [{ at: { bar: 0, beat: 0, tick: 0 }, kind: 'dynamic', value: 'f' }];
    syncLinkedScore(library, score.id, louder({ ...first, expressions: undefined }));
    const [placed] = chart.content.sections[0].sheets!;
    expect(placed.expressions).toBeUndefined();
    expect(library.sheetMusic!.map((s) => [s.name, !!s.expressions])).toEqual([
      ['Louder', false],
      ['Pocket', true],
    ]);
  });

  it('keeps a group linked when its library score was deleted', () => {
    const { library, score, other, first } = linkedLibrary();
    const { id } = score;
    moveToDeleted(library, 'score', id);
    syncLinkedScore(library, id, louder(first));
    expect(library.sheetMusic!.map((s) => [s.id, s.name])).toEqual([[id, 'Louder']]);
    expect(other.content.sections[0].sheets![0].name).toBe('Louder');
    // The older take comes back beside it, not in its place.
    restoreDeleted(library, library.deleted![0].id);
    expect(library.sheetMusic!.filter((s) => s.id === id).map(scoreName)).toEqual(['Louder']);
    expect(library.sheetMusic).toHaveLength(2);
  });

  it('reconnects when an unedited library score is deleted and restored', () => {
    const { library, score } = linkedLibrary();
    moveToDeleted(library, 'score', score.id);
    expect(describeLinkedTargets(library, score.id, label)).toMatchObject({ inLibrary: false });
    restoreDeleted(library, library.deleted![0].id);
    const targets = describeLinkedTargets(library, score.id, label);
    expect(targets.inLibrary).toBe(true);
    expect(targets.places).toHaveLength(4);
  });

  it('undoes and redoes a linked edit everywhere', () => {
    const { library, score, chart, other, first } = linkedLibrary();
    const before = structuredClone(chart);
    syncLinkedScore(library, score.id, louder(first));
    const after = structuredClone(chart);
    const names = () => [
      library.sheetMusic!.find((s) => s.id === score.id)!.name,
      other.content.sections[0].sheets![0].name,
      library.charts[0].content.sections[0].sheets![0].name,
    ];
    restoreChartSnapshot(library, before);
    expect(names()).toEqual(['Pocket', 'Pocket', 'Pocket']);
    restoreChartSnapshot(library, after);
    expect(names()).toEqual(['Louder', 'Louder', 'Louder']);
    // Undoing a copy made from the score leaves the score alone.
    const copied = structuredClone(after);
    copied.content.sections[0].sheets = [{ ...unlinkedMusic(first), name: 'Own take' }];
    library.charts[0] = copied;
    restoreChartSnapshot(library, after);
    expect(names()).toEqual(['Louder', 'Louder', 'Louder']);
  });

  it('drops a restored chart’s link when the score has since changed', () => {
    const { library, score, chart, other, first } = linkedLibrary();
    moveToDeleted(library, 'chart', other.id);
    const unchanged = structuredClone(library);
    restoreDeleted(unchanged, unchanged.deleted![0].id);
    const restored = (lib: Library) =>
      lib.charts.find((c) => c.id !== chart.id)!.content.sections[0].sheets![0];
    expect(restored(unchanged).sourceId).toBe(score.id);

    syncLinkedScore(library, score.id, louder(first));
    restoreDeleted(library, library.deleted![0].id);
    expect(restored(library).name).toBe('Pocket');
    expect(restored(library)).not.toHaveProperty('sourceId');
  });

  it('reconciles unlinking like other changes to the placement alone', () => {
    const score = groove();
    const old = linkedMusicCopy(score);
    const copy = unlinkedMusic(old);
    const remote = { ...old, name: 'Remote' };
    expect(reconcileSheets([old], [old], [old])).toEqual([old]);
    // The copy keeps the music it was made from. The newer take is still in Sheet Music.
    const [kept, ...rest] = reconcileSheets([old], [copy], [remote]);
    expect(kept).toEqual(copy);
    expect(kept).not.toHaveProperty('sourceId');
    expect(rest).toEqual([]);
    // Another tab unlinked it while this form was open.
    expect(reconcileSheets([old], [{ ...old, hidden: true }], [copy])).toEqual([
      { ...copy, hidden: true },
    ]);
    expect(reconcileSheets([old], [{ ...copy, name: 'Own take' }], [old])).toEqual([
      { ...copy, name: 'Own take' },
    ]);
    expect(reconcileSheets([], [old], [])).toEqual([old]);
  });

  describe('updating a linked score from an open form', () => {
    /** A section with two linked placements, and a form that has just updated the second. */
    function openForm(change: (sheets: DrumSheet[]) => DrumSheet[]) {
      const { library, score, chart, chorus, first, second } = linkedLibrary();
      chorus.sheets = [{ ...first, id: 'first' }, second];
      const opened = structuredClone(chorus);
      const next = louder(second);
      const music = updateLinkedDraft(
        { sheets: change(opened.sheets!), original: opened.sheets! },
        score.id,
        next,
      );
      syncLinkedScore(library, score.id, next);
      const save = () => {
        applySectionEditDraft(
          chart,
          chorus.id,
          {
            ...draftFor(chart, chorus.id),
            sheets: music.sheets,
            originalSheets: music.original,
          },
          { original: opened },
        );
        return (chorus.sheets ?? []).map((s) => [s.id, s.name, s.sourceId]);
      };
      return { library, score, chorus, second, save };
    }

    it('keeps the copy made from a sibling', () => {
      const { score, second, save } = openForm(([a, b]) => [unlinkedMusic(a), b]);
      expect(save()).toEqual([
        ['first', 'Pocket', undefined],
        [second.id, 'Louder', score.id],
      ]);
    });

    it('keeps a removed sibling removed', () => {
      const { score, second, save } = openForm(([, b]) => [b]);
      expect(save()).toEqual([[second.id, 'Louder', score.id]]);
    });

    it('still protects a later edit from another tab', () => {
      const { library, score, chorus, second, save } = openForm(([, b]) => [b]);
      syncLinkedScore(library, score.id, { ...louder(second), name: 'Remote' });
      expect(save()).toEqual([
        ['first', 'Remote', score.id],
        [second.id, 'Remote', score.id],
      ]);
      expect(chorus.sheets).toHaveLength(2);
    });
  });

  it('drops a pasted link when its score has changed since the copy', () => {
    const { library, score, chart, verse, chorus, first } = linkedLibrary();
    const clipboard = copySectionMetadata(verse, 'Verse');
    const paste = () => {
      pasteSectionMetadata(chorus, clipboard);
      relinkMusic(library, chart.content);
      return chorus.sheets!.map((s) => [s.name, s.sourceId]);
    };
    expect(paste()).toEqual([['Pocket', score.id]]);
    syncLinkedScore(library, score.id, louder(first));
    expect(paste()).toEqual([['Pocket', undefined]]);
    expect(verse.sheets![0]).toMatchObject({ name: 'Louder', sourceId: score.id });
  });

  const roundTrip = (local: Library, source: Library, chartId?: string) =>
    mergeBackup(local, parseBackup(JSON.stringify(createBackup(source, chartId))));
  const links = (library: Library, title: string) => {
    const song = library.songs.find((s) => s.title === title)!;
    const chart = library.charts.find((c) => c.songId === song.id)!;
    return chart.content.sections.flatMap((s) => s.sheets?.map((x) => x.sourceId) ?? []);
  };

  it('keeps links through full and scoped backups', () => {
    const { library, score, chart } = linkedLibrary();
    const full = roundTrip(emptyLibrary(), library);
    expect(links(full, 'Midnight Neon')).toEqual([score.id, score.id, undefined]);
    expect(links(full, 'Wonderwall')).toEqual([score.id]);

    const scoped = roundTrip(emptyLibrary(), library, chart.id);
    expect(scoped.sheetMusic!.map((s) => s.id)).toEqual([score.id]);
    expect(scoped.sheetMusic![0]).not.toHaveProperty('sourceId');
    expect(links(scoped, 'Midnight Neon')).toEqual([score.id, score.id, undefined]);
  });

  it.each([true, false])('remaps links when the score takes a new ID (full: %s)', (whole) => {
    const { library, score, chart } = linkedLibrary();
    const versions = structuredClone(library.versions);
    const local = emptyLibrary();
    local.sheetMusic = [{ ...louder(score), folder: undefined }];
    const merged = roundTrip(local, library, whole ? undefined : chart.id);
    const imported = merged.sheetMusic!.find((s) => s.name === 'Pocket')!;
    expect(imported.id).not.toBe(score.id);
    expect(links(merged, 'Midnight Neon')).toEqual([imported.id, imported.id, undefined]);
    expect(merged.versions.map((v) => v.content)).toEqual(versions.map((v) => v.content));
    // Importing the same file again recognises the relinked chart.
    const again = roundTrip(merged, library, whole ? undefined : chart.id);
    expect(again.charts).toHaveLength(merged.charts.length);
    expect(again.sheetMusic).toHaveLength(merged.sheetMusic!.length);
  });

  it('keeps separately linked duplicate scores apart in a project backup', () => {
    const { library, score, chorus, chart } = linkedLibrary();
    const twin = saveMusic(library, score);
    chorus.sheets = [linkedMusicCopy(twin)];
    const scoped = roundTrip(emptyLibrary(), library, chart.id);
    expect(links(scoped, 'Midnight Neon')).toEqual([score.id, twin.id]);
    expect(scoped.sheetMusic!.map((s) => s.id).sort()).toEqual([score.id, twin.id].sort());
  });

  it('never links an imported chart to different music, and leaves a missing source to reconnect', () => {
    const { library, score } = linkedLibrary();
    library.sheetMusic = [];
    expect(links(roundTrip(emptyLibrary(), library), 'Wonderwall')).toEqual([score.id]);
    const local = emptyLibrary();
    local.sheetMusic = [louder(score)];
    expect(links(roundTrip(local, library), 'Wonderwall')).toEqual([undefined]);
  });

  it('reconnects charts to scores restored from recovery files under a new ID', () => {
    const { library, score } = linkedLibrary();
    const { scores, songs } = recoveryFiles(library);
    let restored = emptyLibrary();
    restored.sheetMusic = [louder(score)];
    for (const file of [...scores, songs!]) restored = mergeBackup(restored, parseBackup(file));
    const recovered = restored.sheetMusic!.find((s) => s.name === 'Pocket')!;
    expect(recovered.id).not.toBe(score.id);
    expect(links(restored, 'Wonderwall')).toEqual([recovered.id]);
  });
});
