import { describe, expect, it } from 'vitest';
import { createDemo } from './demo';
import { buildRenderDocument, lyricUse, withoutLyrics } from './render';
import { newSection, uid } from './model';
import { parseLyrics } from './sectioning';
import { applyCue, applyNoteText, resolvedSheetLines, sheetLabel } from './sheet';
import { STAND, type ChartLook } from './print/look';
import { chartText } from './print/text';

const look = (edits: Partial<ChartLook>): ChartLook => ({ ...STAND, ...edits });

describe('one canonical export model', () => {
  it('excludes unconfirmed instrumental placeholders and preserves order', () => {
    const { song, chart } = createDemo();
    chart.content.sections.unshift({ ...newSection('Intro?', 'intro'), candidate: true });
    const doc = buildRenderDocument(song, chart.content);
    expect(doc.sections[0].name).toBe('Verse 1');
    expect(doc.sections).toHaveLength(8);
    expect(doc.warnings.join(' ')).toContain('Unconfirmed instrumental');
    expect(chartText(doc, true)).not.toContain('Intro?');
  });
  it('still warns when section types are unassigned', () => {
    const { song, chart } = createDemo();
    chart.content.sections[1].role = 'unknown';
    chart.content.sections[1].locked = false;
    expect(buildRenderDocument(song, chart.content).warnings).toContain(
      'Some section labels remain unassigned.',
    );
  });
  it('prints all, opening, pinned or no lyrics without touching the source', () => {
    const { song, chart } = createDemo();
    const before = structuredClone(chart.content.sections[1].lines);
    // A lyric mode saved on a section itself (older charts) still wins over the look.
    chart.content.sections[1].lyricMode = 'selected';
    chart.content.sections[1].cueIds = [before[1].id];
    const none = buildRenderDocument(song, chart.content, { look: look({ lyrics: 'none' }) });
    expect(none.sections[0].lyrics).toEqual([]);
    expect(none.sections[1].lyrics).toEqual([before[1].text]);
    expect(chart.content.sections[1].lines).toEqual(before);
    const all = buildRenderDocument(song, chart.content, { look: look({ lyrics: 'all' }) });
    expect(all.sections[0].lyrics).toHaveLength(4);
    const opening = buildRenderDocument(song, chart.content, { look: look({ lyrics: 'opening' }) });
    expect(opening.sections[0].lyrics).toHaveLength(1);
  });
  it('applies per-section exceptions over the look, for that section only', () => {
    const { song, chart } = createDemo();
    const [first, second] = chart.content.sections;
    first.notes = 'Stay on the ride';
    second.notes = 'Build';
    const doc = buildRenderDocument(song, chart.content, {
      look: look({ lyrics: 'none', showNotes: true }),
      exceptions: { [first.id]: { lyrics: 'all', showNotes: false } },
    });
    expect(doc.sections[0].lyrics).toEqual(first.lines.map((line) => line.text));
    expect(doc.sections[0].notes).toBe('');
    expect(doc.sections[0].excepted).toBe(true);
    expect(doc.sections[1].lyrics).toEqual([]);
    expect(doc.sections[1].notes).toBe('Build');
    expect(doc.sections[1].excepted).toBe(false);
  });
  it('drops a cue row unless cues show for it', () => {
    const { song, chart } = createDemo();
    const cue = newSection('Cue', 'custom');
    applyCue(cue);
    applyNoteText(cue, 'Watch the stop');
    chart.content.sections.splice(1, 0, cue);
    const shown = buildRenderDocument(song, chart.content);
    expect(shown.sections[1]).toMatchObject({ cue: true, name: 'Watch the stop', mark: '' });
    const hidden = buildRenderDocument(song, chart.content, { look: look({ showCues: false }) });
    expect(hidden.sections.some((s) => s.cue)).toBe(false);
    const excepted = buildRenderDocument(song, chart.content, {
      look: look({ showCues: false }),
      exceptions: { [cue.id]: { showCues: true } },
    });
    expect(excepted.sections[1].name).toBe('Watch the stop');
  });
  it('prints a cue row’s words wherever they are stored', () => {
    const { song, chart } = createDemo();
    const long = 'Hold the last chord until the singer turns round. '.repeat(10).trim();
    // Short words, words too long for the bar column, an older cue's notes, and no words.
    const cues = ['Stop on beat 1', long, 'From an older chart', ''].map((words, i) => {
      const cue = { ...newSection('Cue', 'custom'), cue: true };
      if (i === 2) cue.notes = words;
      else applyNoteText(cue, words);
      return cue;
    });
    chart.content.sections = [...cues, ...chart.content.sections];
    const doc = buildRenderDocument(song, chart.content);
    expect(doc.sections.slice(0, 4).map((section) => section.name)).toEqual([
      'Stop on beat 1',
      long,
      'From an older chart',
      'Cue',
    ]);
  });
  it('numbers sections as the chart does when one of them became a cue', () => {
    const { song, chart } = createDemo();
    const { sections } = chart.content;
    applyCue(sections.find((section) => section.role === 'verse')!);
    const printed = buildRenderDocument(song, chart.content).sections;
    const lines = resolvedSheetLines(sections);
    // The two spell "Pre-chorus" with different capitals; the numbers are what must agree.
    for (const [i, section] of printed.entries())
      if (!section.cue)
        expect(section.name.toLowerCase()).toBe(sheetLabel(lines[i], lines)!.toLowerCase());
    expect(printed.filter((s) => s.role === 'verse' && !s.cue).map((s) => s.name)).toEqual([
      'Verse 1',
    ]);
  });
  it('hides lyrics and reports the restriction when permission is absent', () => {
    const { song, chart } = createDemo();
    const doc = buildRenderDocument(song, chart.content, { permitted: false });
    expect(doc.sections.every((s) => !s.lyrics.length)).toBe(true);
    expect(doc.warnings.join(' ')).toContain('permission');
  });
  it('preserves unknown counts and warns rather than fabricating a bar total', () => {
    const { song, chart } = createDemo();
    chart.content.sections[0].bars = null;
    const doc = buildRenderDocument(song, chart.content);
    expect(doc.metadata).toContain('Bar total incomplete');
    expect(doc.totalBars).toBeNull();
    expect(doc.sections[0].count).toBe('?');
  });
  it('renders bar-level tempo/meter changes and carries them forward', () => {
    const { song, chart } = createDemo();
    chart.content.sections[0].changes.push({
      id: uid(),
      bar: 4,
      bpm: 90,
      meter: '7/8',
      note: 'Half-time',
    });
    const doc = buildRenderDocument(song, chart.content);
    expect(doc.sections[0].changes[0]).toEqual({
      bar: 'Bar 4',
      text: 'quaver = 90 · 7/8 · Half-time',
    });
    expect(doc.sections[1].musical).toBe('quaver = 90 · 7/8');
    const hidden = buildRenderDocument(song, chart.content, { look: look({ showChanges: false }) });
    expect(hidden.sections[0].changes).toEqual([]);
  });
  it('letters sections A, B… (skipping cue rows) or numbers them', () => {
    const { song, chart } = createDemo();
    chart.content.sections.splice(1, 0, { ...newSection('Cue', 'custom'), cue: true });
    const letters = buildRenderDocument(song, chart.content);
    expect(letters.sections.map((s) => s.mark).slice(0, 4)).toEqual(['A', '', 'B', 'C']);
    const numbers = buildRenderDocument(song, chart.content, { look: look({ marks: 'numbers' }) });
    expect(numbers.sections[2].mark).toBe('2');
  });
  it('prints a lyrics-only chart in full, with a blank line between stanzas', () => {
    const { song, chart } = createDemo();
    const source = parseLyrics('First line\nSecond line\n\nThird line', 'manual');
    const doc = buildRenderDocument(
      song,
      { ...chart.content, sections: [] },
      { source, look: look({ lyrics: 'none' }) },
    );
    expect(doc.lyricsOnly).toBe(true);
    expect(doc.sections[0].lyrics).toEqual(['First line', 'Second line', '', 'Third line']);
  });
  it('Markdown and plain text carry the same musical content', () => {
    const { song, chart } = createDemo();
    const doc = buildRenderDocument(song, chart.content);
    for (const markdown of [true, false]) {
      const output = chartText(doc, markdown);
      expect(output).toContain('Northbound');
      expect(output).toContain('112');
      expect(output).toContain('Verse 1');
      expect(output).toContain('Tight hats');
    }
    expect(chartText(doc, true)).toMatch(/^# /);
    expect(chartText(doc, false)).not.toMatch(/^# /);
  });
  it('escapes Markdown control syntax and HTML instead of emitting active markup', () => {
    const { song, chart } = createDemo();
    song.title = '<script>alert(1)</script> [Link](javascript:bad)';
    const output = chartText(buildRenderDocument(song, chart.content), true);
    expect(output).not.toContain('<script>');
    expect(output).toContain('\\[Link\\]');
  });
});

it('prints the first-bar tempo, restores scoped BPM and one vocal entry line', () => {
  const { song, chart } = createDemo();
  const first = chart.content.sections[0];
  first.bpmScope = 'section';
  first.changes = [{ id: 'a', bar: 1, bpm: 156, meter: '3/4', note: '' }];
  first.pickup = 'on the and';
  first.pickupBeats = 1.5;
  chart.content.sections[1].vocalDelayBeats = 4;
  const doc = buildRenderDocument(song, chart.content);
  expect(doc.sections[0]).toMatchObject({
    musical: '156 BPM · 3/4',
    tempoLabel: '156 BPM · 3/4',
    vocalEntry: '1.5-beat pickup · on the and',
  });
  expect(doc.sections[1].musical).toBe('112 BPM · 3/4');
  // Under default 'changes', only the restored BPM prints (meter stays 3/4).
  expect(doc.sections[1].tempoLabel).toBe('112 BPM');
  // Under 'none', no per-section tempo prints; under 'all', the full musical string prints.
  expect(
    buildRenderDocument(song, chart.content, { look: look({ showTempo: 'none' }) }).sections[0]
      .tempoLabel,
  ).toBe('');
  expect(
    buildRenderDocument(song, chart.content, { look: look({ showTempo: 'all' }) }).sections[1]
      .tempoLabel,
  ).toBe('112 BPM · 3/4');
  // Unknown song BPM never prints "0 BPM" under default 'changes'.
  const noTempo = createDemo();
  noTempo.chart.content.bpm = null;
  const noTempoDoc = buildRenderDocument(noTempo.song, noTempo.chart.content);
  expect(noTempoDoc.sections.every((s) => !s.tempoLabel.includes('0 BPM'))).toBe(true);
  // Four beats is not a bar of 3/4.
  expect(doc.sections[1].vocalEntry).toBe('4-beat delay');
  expect(chartText(doc, false)).toContain('Vocal entry: 4-beat delay');
});

describe('lyrics leaving the app', () => {
  const lyricsOnly = () => {
    const { song, chart } = createDemo();
    const source = parseLyrics('First line\nSecond line');
    return buildRenderDocument(song, { ...chart.content, sections: [] }, { source });
  };

  it('are reported from what prints, not from the lyric setting', () => {
    const { song, chart } = createDemo();
    const none = { look: look({ lyrics: 'none' }) };
    expect(lyricUse([buildRenderDocument(song, chart.content)])).toEqual({
      included: true,
      omittable: true,
    });
    expect(lyricUse([buildRenderDocument(song, chart.content, none)]).included).toBe(false);
    expect(
      lyricUse([buildRenderDocument(song, chart.content, { permitted: false })]).included,
    ).toBe(false);
    const exceptions = { [chart.content.sections[0].id]: { lyrics: 'all' as const } };
    expect(
      lyricUse([buildRenderDocument(song, chart.content, { ...none, exceptions })]).included,
    ).toBe(true);

    const instrumental = chart.content.sections.map((section) => ({ ...section, lines: [] }));
    expect(
      lyricUse([buildRenderDocument(song, { ...chart.content, sections: instrumental })]).included,
    ).toBe(false);
  });

  it('are ignored on a cue row, which prints only its own words', () => {
    const { song, chart } = createDemo();
    const [cue] = chart.content.sections;
    applyCue(cue);
    applyNoteText(cue, 'Watch the stop');
    const doc = buildRenderDocument(
      song,
      { ...chart.content, sections: [cue] },
      { look: look({ lyrics: 'all' }) },
    );
    expect(doc.sections[0].cue).toBe(true);
    expect(chartText(doc, false)).not.toContain(cue.lines[0].text);
    expect(lyricUse([doc]).included).toBe(false);
  });

  it('can be left out unless every song is lyrics only', () => {
    const { song, chart } = createDemo();
    const doc = buildRenderDocument(song, chart.content);
    expect(lyricUse([lyricsOnly()])).toEqual({ included: true, omittable: false });
    expect(lyricUse([lyricsOnly(), lyricsOnly()]).omittable).toBe(false);
    expect(lyricUse([lyricsOnly(), doc]).omittable).toBe(true);
  });

  it('are stripped with their credit, even where a section or song insists on them', () => {
    const { song, chart } = createDemo();
    const [first, second] = chart.content.sections;
    second.lyricMode = 'all';
    const doc = buildRenderDocument(song, chart.content, {
      look: look({ lyrics: 'none' }),
      exceptions: { [first.id]: { lyrics: 'all' } },
      attribution: 'Lyrics: Someone',
    });
    for (const printed of [doc, lyricsOnly()]) {
      const lines = printed.sections.flatMap((section) => section.lyrics);
      expect(lines.length).toBeGreaterThan(0);
      const bare = withoutLyrics(printed);
      expect(lyricUse([bare]).included).toBe(false);
      const text = chartText(bare, false);
      for (const line of [...lines, 'Lyrics: Someone']) expect(text).not.toContain(line);
      expect(text).toContain(song.title);
    }
  });
});
