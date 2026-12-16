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
  musicCopy,
  newDrumSheet,
  reconcileSheets,
  preserveRemovedMusic,
  saveMusic,
  scoreCopyName,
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
import { applySectionEditDraft, type SectionEditDraft } from './sheet';
import { isUntouchedLyricStart } from './slicing-state';
import { createBackup, mergeBackup, parseBackup } from './storage';
import { recoveryFiles } from './backup';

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
