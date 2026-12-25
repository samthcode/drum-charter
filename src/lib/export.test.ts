import { describe, expect, it } from 'vitest';
import { createDemo } from './demo';
import { newDrumSheet, type DrumSheet } from './drums';
import { defaultProfile, emptyLibrary, newChart, newSection, newSong, now, uid } from './model';
import { parseLyrics } from './sectioning';
import { applyCue, applyNoteText } from './sheet';
import { setlistDocument, setlistExport } from './setlists';
import { moveToDeleted, restoreDeleted } from './recently-deleted';
import { createBackup, mergeBackup, parseBackup } from './storage';
import {
  chartDocument,
  copyName,
  defaultPresetId,
  exportFileName,
  isPresetNameTaken,
  newLookPreset,
  presetOptions,
  resolveLook,
  updateLookPreset,
} from './export';
import { CHART_PRESETS, SCORE_PRESETS, STAND, type ChartLook } from './print/look';
import { layoutChart, layoutSet } from './print/layout';
import { chartText, setlistText } from './print/text';

const compact = CHART_PRESETS.find((preset) => preset.id === 'compact')!.look;

describe('single-song export shares the setlist render path', () => {
  it('renders one chart exactly as a setlist entry renders it', () => {
    const { song, chart } = createDemo();
    const library = emptyLibrary();
    library.songs.push(song);
    library.charts.push(chart);
    const entry = { id: uid(), chartId: chart.id, versionId: uid(), note: '' };
    library.setlists.push({
      id: uid(),
      name: 'Set',
      notes: '',
      updatedAt: now(),
      entries: [entry],
    });
    const single = chartDocument(chart, song, compact);
    expect(setlistDocument(library, entry, compact)).toEqual(single);
    expect(single.title).toBe(song.title);
    expect(single.sections.map((section) => section.name)).toContain('Verse 1');
  });

  it('carries a live chart’s section exceptions into setlists, never a saved copy’s', () => {
    const { song, chart } = createDemo();
    const library = emptyLibrary();
    library.songs.push(song);
    library.charts.push(chart);
    const first = chart.content.sections[0];
    chart.exportLook = { preset: 'stand', sections: { [first.id]: { lyrics: 'none' } } };
    const entry = { id: uid(), chartId: chart.id, versionId: uid(), note: '' };
    expect(
      setlistDocument(library, entry, { ...STAND, lyrics: 'all' })!.sections[0].lyrics,
    ).toEqual([]);
  });

  it('applies a look to the output only, never to the saved chart', () => {
    const { song, chart } = createDemo();
    const cue = { ...newSection('Count in', 'custom'), cue: true, bars: 2 };
    chart.content.sections.splice(1, 0, cue);
    const before = structuredClone(chart);
    const withCues = chartDocument(chart, song, { ...STAND, lyrics: 'all' });
    const withoutCues = chartDocument(chart, song, { ...STAND, showCues: false, lyrics: 'none' });
    expect(withCues.sections.map((section) => section.id)).toContain(cue.id);
    expect(withoutCues.sections.map((section) => section.id)).not.toContain(cue.id);
    expect(withoutCues.sections.every((section) => section.lyrics.length === 0)).toBe(true);
    expect(chart).toEqual(before);
  });

  it('names section and cue scores only when the look asks, in PDFs, Markdown and text', () => {
    const { song, chart } = createDemo();
    const score = (name: string) => {
      const sheet = newDrumSheet('4/4');
      sheet.bars.push(newDrumSheet('4/4').bars[0]);
      return { ...sheet, name };
    };
    chart.content.sections[0].sheets = [score('Verse pocket')];
    chart.content.lyricCues = [
      { line: 0, text: 'Stop', placement: 'after', sheets: [score('Fill in')] },
    ];
    for (const [look, named] of [
      [STAND, false],
      [compact, false],
      [{ ...STAND, showScoreNames: true }, true],
      [{ ...STAND, showScoreNames: true, notation: 'first' as const }, true],
    ] as const) {
      const document = chartDocument(chart, song, look);
      const page = layoutChart(document)
        .flatMap((p) => p.items)
        .flatMap((item) => (item.kind === 'text' ? [item.text] : []))
        .join(' ');
      for (const output of [page, chartText(document, true), chartText(document, false)])
        for (const name of ['Verse pocket', 'Fill in']) expect(output.includes(name)).toBe(named);
      expect(page.includes('bar 1 of 2')).toBe(look.notation === 'first');
    }
  });

  it('prints scores in the order they play, saying which bars, named or not', () => {
    const { song, chart } = createDemo();
    const placed = (name: string, playsFrom?: DrumSheet['playsFrom']) => ({
      ...newDrumSheet('4/4'),
      name,
      ...(playsFrom && { playsFrom }),
    });
    chart.content.sections[0].sheets = [
      placed('Fill', { bar: 8 }),
      placed('Groove', { bar: 1, loop: true }),
    ];
    chart.content.sections[1].sheets = [placed('Lone', { bar: 1, loop: true })];
    const document = chartDocument(chart, song, { ...STAND, showScoreNames: true });
    expect(document.sections[0].sheets.map((s) => s.name)).toEqual(['Groove', 'Fill']);
    const page = layoutChart(document)
      .flatMap((p) => p.items)
      .flatMap((item) => (item.kind === 'text' ? [item.text] : []));
    for (const output of [page.join('\n'), chartText(document, false)]) {
      expect(output).toContain('Groove · From bar 1');
      expect(output).toContain('Fill · Bar 8');
      expect(output).toMatch(/Lone$/m);
    }
    expect(chartText(chartDocument(chart, song, STAND), false)).toMatch(/^Bar 8$/m);
    // A cue takes no time to play them in, so there they are only listed.
    applyCue(chart.content.sections[0]);
    const cue = chartDocument(chart, song, STAND);
    expect(cue.sections[0].sheets.map((s) => s.name)).toEqual(['Fill', 'Groove']);
    expect(chartText(cue, false)).not.toMatch(/^(Bar 8|From bar 1)$/m);
  });

  it('prints a lyrics-only arrangement as readable lyrics, whatever the lyric setting', () => {
    const song = newSong('Words only', 'Someone');
    const chart = newChart(song.id, parseLyrics('First line\nSecond line'));
    chart.content.sections = [];
    const document = chartDocument(chart, song, { ...STAND, lyrics: 'none' });
    expect(document.sections).toHaveLength(1);
    expect(document.sections[0].lyrics).toEqual(['First line', 'Second line']);
    // The same synthetic section every time, so its exceptions and taps stay attached.
    expect(chartDocument(chart, song).sections[0].id).toBe(document.sections[0].id);
  });

  it('prints a cue row’s words and its own scores in every output', () => {
    const { song, chart } = createDemo();
    const library = emptyLibrary();
    library.songs.push(song);
    library.charts.push(chart);
    // A verse turned into a cue keeps its lyrics, but the chart no longer shows them.
    const cue = chart.content.sections[0];
    const lyric = cue.lines[0].text;
    applyCue(cue);
    applyNoteText(cue, 'Stop on beat 1');
    cue.sheets = [{ ...newDrumSheet('4/4'), name: 'Stop figure' }];
    const setlist = {
      id: uid(),
      name: 'Set',
      notes: '',
      updatedAt: now(),
      entries: [{ id: uid(), chartId: chart.id, versionId: uid(), note: '' }],
    };
    const words = (pages: ReturnType<typeof layoutChart>) =>
      pages
        .flatMap((p) => p.items)
        .flatMap((item) => (item.kind === 'text' ? [item.text] : []))
        .join(' ');
    const scores = (pages: ReturnType<typeof layoutChart>) =>
      pages.flatMap((p) => p.items).filter((item) => item.kind === 'music').length;

    for (const layout of ['rail', 'stacked', 'grid'] as const) {
      const look = { ...STAND, layout, lyrics: 'none' as const, showScoreNames: true };
      const document = chartDocument(chart, song, look);
      const { cover, entries } = setlistExport(library, setlist, look);
      for (const pages of [layoutChart(document), layoutSet(cover, entries, look)]) {
        expect(words(pages)).toContain('Stop on beat 1');
        expect(words(pages)).toContain('Stop figure');
        expect(scores(pages)).toBeGreaterThan(0);
      }
      const without = chartDocument(chart, song, { ...look, notation: 'none' });
      expect(scores(layoutChart(without))).toBe(0);
    }

    const look = { ...STAND, lyrics: 'all' as const, showScoreNames: true, tabText: true };
    const document = chartDocument(chart, song, look);
    const { cover, entries } = setlistExport(library, setlist, look);
    for (const md of [true, false])
      for (const output of [chartText(document, md), setlistText(cover, entries, look, md)]) {
        expect(output.toLowerCase()).toContain('stop on beat 1');
        expect(output).toContain('Stop figure');
        expect(output).not.toContain(lyric);
      }
  });

  it('falls back to the lyrics when hiding cues leaves no sections', () => {
    const song = newSong('Stops', 'Someone');
    const chart = newChart(song.id, parseLyrics('First line\nSecond line'));
    chart.content.sections = [{ ...newSection('Watch the stop', 'custom'), cue: true }];
    const document = chartDocument(chart, song, { ...STAND, showCues: false });
    expect(document.sections).toHaveLength(1);
    expect(document.sections[0].lyrics).toEqual(['First line', 'Second line']);
  });
});

describe('setlist export', () => {
  it('builds the running order from each song, and flags an entry with nothing to print', () => {
    const { song, chart } = createDemo();
    const library = emptyLibrary();
    library.songs.push(song);
    library.charts.push(chart);
    const live = { id: uid(), chartId: chart.id, versionId: uid(), note: 'Straight in' };
    const gone = { id: uid(), versionId: uid(), note: '' };
    const setlist = { id: uid(), name: 'Set', notes: '', updatedAt: now(), entries: [live, gone] };
    const result = setlistExport(library, setlist, STAND);
    expect(result.missing).toBe(true);
    expect(result.entries).toHaveLength(1);
    expect(result.cover.entries.map((entry) => entry.title)).toEqual([
      'Northbound',
      'Missing song',
    ]);
    expect(result.cover.entries[0]).toMatchObject({ tempo: '112 BPM', note: 'Straight in' });
    expect(setlistExport(library, { ...setlist, entries: [live] }, STAND).missing).toBe(false);
  });
});

describe('export presets', () => {
  it('lists built-in presets first, then the library’s own, by kind', () => {
    const library = emptyLibrary();
    const mine = newLookPreset('chart', 'Big print', { ...STAND, base: 15 });
    const score = newLookPreset('score', 'Pad practice', SCORE_PRESETS[1].look);
    library.looks = { defaultProfile: null, presets: [mine, score] };
    expect(presetOptions('chart', library).map((p) => p.id)).toEqual([
      ...CHART_PRESETS.map((p) => p.id),
      mine.id,
    ]);
    expect(presetOptions('score', library).map((p) => p.id)).toEqual([
      ...SCORE_PRESETS.map((p) => p.id),
      score.id,
    ]);
  });

  it('reads a preset saved before looks existed from its profile', () => {
    const library = emptyLibrary();
    const legacy = {
      id: uid(),
      name: 'Old letter',
      profile: { ...defaultProfile(), paper: 'Letter' as const, lyricMode: 'selected' as const },
    };
    library.looks = { defaultProfile: null, presets: [legacy] };
    const option = presetOptions('chart', library).find((p) => p.id === legacy.id)!;
    expect(option.look).toMatchObject({ paper: 'Letter', lyrics: 'pinned', layout: 'rail' });
    expect(presetOptions('score', library).some((p) => p.id === legacy.id)).toBe(false);
  });

  it('resolves a choice to its preset plus edits, and the default when the preset is gone', () => {
    const library = emptyLibrary();
    expect(resolveLook('chart', library, undefined).look).toEqual(STAND);
    const edited = resolveLook('chart', library, { preset: 'compact', edits: { base: 14 } });
    expect(edited.preset.id).toBe('compact');
    expect(edited.look).toEqual({ ...compact, base: 14 });
    library.looks = {
      defaultProfile: null,
      presets: [],
      defaultPreset: 'lead',
      defaultScorePreset: 'practice',
    };
    expect(defaultPresetId('chart', library)).toBe('lead');
    expect(defaultPresetId('score', library)).toBe('practice');
    // A deleted preset's edits were relative to it, so they go with it.
    const orphan = resolveLook('chart', library, { preset: 'deleted', edits: { base: 14 } });
    expect(orphan.preset.id).toBe('lead');
    expect(orphan.edits).toEqual({});
    // A default that no longer exists falls back to the first built-in.
    library.looks.defaultPreset = 'deleted';
    library.looks.defaultScorePreset = 'deleted';
    expect(defaultPresetId('chart', library)).toBe('stand');
    expect(defaultPresetId('score', library)).toBe('clean');
  });

  it('updates presets in place with profile sync and checks duplicate names case-insensitively', () => {
    const mine = newLookPreset('chart', 'Club Gig', { ...STAND, paper: 'A4', lyrics: 'opening' });
    updateLookPreset(mine, 'chart', {
      ...STAND,
      paper: 'Letter',
      lyrics: 'pinned',
      showNotes: false,
    });
    expect(mine.look?.paper).toBe('Letter');
    expect(mine.profile).toMatchObject({
      paper: 'Letter',
      lyricMode: 'selected',
      showNotes: false,
    });
    const opts = [
      { id: 'stand', name: 'Stand' },
      { id: mine.id, name: mine.name },
    ];
    expect(isPresetNameTaken('stand', opts)).toBe(true);
    expect(isPresetNameTaken('club gig', opts, mine.id)).toBe(false);
    expect(isPresetNameTaken('club gig', opts)).toBe(true);
  });

  it('names copies so saved presets never collide or exceed the 60-character schema limit', () => {
    expect(copyName('Stand', ['Stand'])).toBe('Stand copy');
    expect(copyName('Stand', ['Stand copy'])).toBe('Stand copy 2');
    expect(copyName('Stand copy', ['Stand copy', 'Stand copy 2'])).toBe('Stand copy 3');
    const longName = 'A'.repeat(60);
    const copied = copyName(longName, [longName]);
    expect(copied.length).toBeLessThanOrEqual(60);
    expect(copied.endsWith(' copy')).toBe(true);
  });

  it('migrates retired roadmap and session choices while retaining edits', () => {
    const library = emptyLibrary();
    const road = resolveLook('chart', library, { preset: 'roadmap', edits: { base: 14 } });
    expect(road.preset.id).toBe('stand');
    expect(road.look).toMatchObject({ layout: 'grid', base: 14, form: 'lanes' });
    const sess = resolveLook('chart', library, { preset: 'session', edits: { cols: 2 } });
    expect(sess.preset.id).toBe('stand');
    expect(sess.look).toMatchObject({ layout: 'stacked', font: 'handwritten', cols: 2 });
  });

  it('round-trips presets, defaults and every export choice through a backup', () => {
    const { song, chart } = createDemo();
    const library = emptyLibrary();
    library.songs.push(song);
    library.charts.push(chart);
    const mine = newLookPreset('chart', 'Gig sheet', { ...compact, accent: '#1d4ed8' });
    const score = newLookPreset('score', 'Big staff', { ...SCORE_PRESETS[0].look, staffSize: 140 });
    library.looks = {
      defaultProfile: null,
      presets: [mine, score],
      defaultPreset: mine.id,
      defaultScorePreset: score.id,
      scoreLook: { preset: score.id, edits: { barNos: 'every' } },
    };
    chart.exportLook = {
      preset: mine.id,
      edits: { cols: 2 },
      sections: { [chart.content.sections[1].id]: { lyrics: 'all', showNotes: false } },
    };
    library.setlists.push({
      id: uid(),
      name: 'Set',
      notes: '',
      updatedAt: now(),
      entries: [],
      exportLook: { preset: 'stage' },
    });
    const restored = parseBackup(JSON.stringify(createBackup(library))).library;
    expect(restored.looks).toEqual(library.looks);
    expect(restored.charts[0].exportLook).toEqual(chart.exportLook);
    expect(restored.setlists[0].exportLook).toEqual({ preset: 'stage' });
    const merged = mergeBackup(emptyLibrary(), parseBackup(JSON.stringify(createBackup(library))));
    expect(merged.looks?.defaultPreset).toBe(mine.id);
    expect(merged.looks?.defaultScorePreset).toBe(score.id);
    expect(merged.looks?.presets.map((p) => p.name)).toEqual(['Gig sheet', 'Big staff']);
    // Restyling is not an edit: merging the backup back keeps one chart and one setlist.
    const restyled = structuredClone(library);
    restyled.charts[0].exportLook = { preset: 'lead' };
    restyled.setlists[0].exportLook = { preset: 'compact' };
    const again = mergeBackup(restyled, parseBackup(JSON.stringify(createBackup(library))));
    expect([again.charts.length, again.setlists.length]).toEqual([1, 1]);
    expect(again.charts[0].exportLook).toEqual({ preset: 'lead' });
  });

  it('drops invalid look values from a backup rather than rejecting it', () => {
    const { song, chart } = createDemo();
    const library = emptyLibrary();
    library.songs.push(song);
    library.charts.push(chart);
    const backup = createBackup(library);
    (backup.library.charts[0] as unknown as Record<string, unknown>).exportLook = {
      preset: 'stand',
      edits: { base: 400, font: 'comic', cols: 2 },
    };
    const restored = parseBackup(JSON.stringify(backup)).library;
    expect(restored.charts[0].exportLook?.edits).toStrictEqual({
      cols: 2,
    } satisfies Partial<ChartLook>);
  });

  it('remaps conflicting preset IDs across defaults and dependent export choices on merge', () => {
    const local = emptyLibrary();
    const localPreset = newLookPreset('score', 'Local', {
      ...SCORE_PRESETS[0].look,
      staffSize: 90,
    });
    local.looks = { defaultProfile: null, presets: [localPreset] };

    const incoming = emptyLibrary();
    const conflicting = {
      ...newLookPreset('score', 'Incoming', { ...SCORE_PRESETS[0].look, staffSize: 130 }),
      id: localPreset.id,
    };
    const scoreSheet = {
      revision: 1 as const,
      id: 'score1',
      name: 'Groove',
      meter: '4/4' as const,
      bars: [
        Array.from({ length: 4 }, () => ({
          division: 2 as const,
          hits: [{ tick: 0, drum: 'kick' as const }],
        })),
      ],
    };
    const localScore = { ...scoreSheet, name: 'Local groove' };
    local.sheetMusic = [localScore];
    incoming.sheetMusic = [scoreSheet];
    incoming.looks = {
      defaultProfile: null,
      presets: [conflicting],
      defaultScorePreset: conflicting.id,
      scoreLook: { preset: conflicting.id },
      scoreLooks: { [scoreSheet.id]: { preset: conflicting.id } },
    };
    const merged = mergeBackup(local, parseBackup(JSON.stringify(createBackup(incoming))));
    const reallocated = merged.looks!.presets.find((p) => p.name === 'Incoming')!;
    const reallocatedScore = merged.sheetMusic!.find((s) => s.name === 'Groove')!;
    expect(reallocated.id).not.toBe(localPreset.id);
    expect(reallocatedScore.id).not.toBe(localScore.id);
    expect(merged.looks!.defaultScorePreset).toBe(reallocated.id);
    expect(merged.looks!.scoreLook?.preset).toBe(reallocated.id);
    expect(merged.looks!.scoreLooks?.[localScore.id]).toBeUndefined();
    expect(merged.looks!.scoreLooks?.[reallocatedScore.id]?.preset).toBe(reallocated.id);
  });

  it('prefers exact ID matches for identical scores regardless of incoming order', () => {
    const baseBars = [
      Array.from({ length: 4 }, () => ({
        division: 2 as const,
        hits: [{ tick: 0, drum: 'kick' as const }],
      })),
    ];
    const scoreA = {
      revision: 1 as const,
      id: 'score-a',
      name: 'Twin groove',
      meter: '4/4' as const,
      bars: baseBars,
    };
    const scoreB = { ...scoreA, id: 'score-b' };

    const local = emptyLibrary();
    local.sheetMusic = [structuredClone(scoreA)];

    const incoming = emptyLibrary();
    incoming.sheetMusic = [structuredClone(scoreB), structuredClone(scoreA)];
    incoming.looks = {
      defaultProfile: null,
      presets: [],
      scoreLooks: {
        'score-b': { preset: 'large' },
        'score-a': { preset: 'practice' },
      },
    };
    const merged = mergeBackup(local, parseBackup(JSON.stringify(createBackup(incoming))));
    expect(merged.looks!.scoreLooks?.['score-a']?.preset).toBe('practice');
    expect(merged.looks!.scoreLooks?.['score-b']?.preset).toBe('large');
  });

  it('preserves and remaps export choices for recently deleted scores and folders on merge', () => {
    const scoreSheet = {
      revision: 1 as const,
      id: 'del-score-1',
      name: 'Deleted groove',
      meter: '4/4' as const,
      bars: [
        Array.from({ length: 4 }, () => ({
          division: 2 as const,
          hits: [{ tick: 0, drum: 'snare' as const }],
        })),
      ],
    };
    const incoming = emptyLibrary();
    incoming.sheetMusic = [structuredClone(scoreSheet)];
    incoming.looks = {
      defaultProfile: null,
      presets: [],
      scoreLooks: { [scoreSheet.id]: { preset: 'large' } },
    };
    const deletedId = moveToDeleted(incoming, 'score', scoreSheet.id)!;

    // Also test a colliding live score ID in the destination library.
    const local = emptyLibrary();
    local.sheetMusic = [{ ...structuredClone(scoreSheet), name: 'Live colliding score' }];
    local.looks = {
      defaultProfile: null,
      presets: [],
      scoreLooks: { [scoreSheet.id]: { preset: 'compact' } },
    };

    const merged = mergeBackup(local, parseBackup(JSON.stringify(createBackup(incoming))));
    restoreDeleted(merged, deletedId);
    const live = merged.sheetMusic!.find((s) => s.name === 'Live colliding score')!;
    const restored = merged.sheetMusic!.find((s) => s.name === 'Deleted groove')!;
    expect(restored.id).not.toBe(live.id);
    expect(merged.looks!.scoreLooks?.[live.id]?.preset).toBe('compact');
    expect(merged.looks!.scoreLooks?.[restored.id]?.preset).toBe('large');
  });
});

describe('export file names', () => {
  it('names a song by title and artist, adding the arrangement only when asked', () => {
    expect(exportFileName({ title: 'Shut Up and Dance', artist: 'WALK THE MOON' })).toBe(
      'Shut Up and Dance - WALK THE MOON',
    );
    expect(
      exportFileName({ title: 'Shut Up and Dance', artist: 'WALK THE MOON', arrangement: 'Live' }),
    ).toBe('Shut Up and Dance - WALK THE MOON (Live)');
    expect(exportFileName({ title: 'Untitled jam', artist: '  ' })).toBe('Untitled jam');
  });

  it('drops characters that file systems reject', () => {
    expect(exportFileName({ title: 'AC/DC: Live?', artist: 'Band "X"' })).toBe(
      'ACDC Live - Band X',
    );
  });
});
