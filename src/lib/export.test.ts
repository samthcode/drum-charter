import { describe, expect, it } from 'vitest';
import { createDemo } from './demo';
import { emptyLibrary, newChart, newSection, newSong, now, uid } from './model';
import { parseLyrics } from './sectioning';
import { serializeDocument, serializeSetlist } from './render';
import { setlistDocument } from './setlists';
import {
  PAGE_SIZE_PX,
  chartDocument,
  estimatePages,
  exportFileName,
  exportText,
  packColumns,
  printsWithOwnMargins,
  type ExportSettings,
} from './export';

const settings: ExportSettings = {
  paper: 'Letter',
  lyrics: 'all',
  density: 'compact',
  cues: true,
};

describe('single-song export shares the setlist render path', () => {
  it('renders one chart as a one-song document, exactly as a setlist entry renders it', () => {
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

    const single = chartDocument(chart, song, settings);
    expect(setlistDocument(library, entry, settings)).toEqual(single);
    expect(single.title).toBe(song.title);
    expect(single.sections.map((section) => section.title)).toContain('Verse 1');
  });

  it('exports a single song without a setlist cover in Markdown and plain text', () => {
    const { song, chart } = createDemo();
    const document = chartDocument(chart, song);
    const docs = [{ key: chart.id, note: '', document }];
    for (const markdown of [true, false]) {
      const text = exportText(null, docs, markdown);
      expect(text).toBe(serializeDocument(document, markdown));
      expect(text).not.toMatch(/^1\. /m);
    }
    expect(exportText({ name: 'Friday', notes: '' }, docs, true)).toBe(
      serializeSetlist('Friday', '', [{ note: '', document }], true),
    );
  });

  it('applies reader settings to the output only, never to the saved chart', () => {
    const { song, chart } = createDemo();
    const before = structuredClone(chart);
    const cue = { ...newSection('Count in', 'custom'), cue: true, bars: 2 };
    chart.content.sections.splice(1, 0, cue);
    const withCues = chartDocument(chart, song, settings);
    const withoutCues = chartDocument(chart, song, { ...settings, cues: false, lyrics: 'none' });
    expect(withCues.sections.map((section) => section.id)).toContain(cue.id);
    expect(withoutCues.sections.map((section) => section.id)).not.toContain(cue.id);
    expect(withoutCues.sections.every((section) => section.lyrics.length === 0)).toBe(true);
    expect(withCues.profile.paper).toBe('Letter');
    expect(withCues.profile.density).toBe('compact');
    chart.content.sections.splice(1, 1);
    expect(chart).toEqual(before);
  });

  it('prints a lyrics-only arrangement as readable lyrics', () => {
    const song = newSong('Words only', 'Someone');
    const chart = newChart(song.id, parseLyrics('First line\nSecond line'));
    chart.content.sections = [];
    const document = chartDocument(chart, song);
    expect(document.sections).toHaveLength(1);
    expect(document.sections[0].lyrics).toEqual(['First line', 'Second line']);
  });

  it('keeps the same lyrics section across recomputes', () => {
    const song = newSong('Words only', 'Someone');
    const chart = newChart(song.id, parseLyrics('First line\nSecond line'));
    chart.content.sections = [];
    expect(chartDocument(chart, song).sections[0].id).toBe(
      chartDocument(chart, song, settings).sections[0].id,
    );
  });

  it('falls back to the lyrics when hiding cues leaves no sections', () => {
    const song = newSong('Stops', 'Someone');
    const chart = newChart(song.id, parseLyrics('First line\nSecond line'));
    chart.content.sections = [{ ...newSection('Watch the stop', 'custom'), cue: true }];
    const document = chartDocument(chart, song, { ...settings, cues: false });
    expect(document.sections).toHaveLength(1);
    expect(document.sections[0].lyrics).toEqual(['First line', 'Second line']);
  });
});

describe('page estimate', () => {
  it('starts every paper on a fresh page and rounds partial pages up', () => {
    const page = PAGE_SIZE_PX.A4.height;
    expect(estimatePages([page * 0.4], page)).toBe(1);
    expect(estimatePages([page * 1.3, page * 0.2], page)).toBe(3);
    expect(estimatePages([page + 1], page)).toBe(1);
    expect(estimatePages([page + 20], page)).toBe(2);
  });
});

describe('two-column packing', () => {
  it('balances a one-page chart across both columns', () => {
    expect(packColumns([100, 100, 100, 100], 1000, 1000)).toEqual([2]);
    expect(packColumns([300, 100, 100, 100], 1000, 1000)).toEqual([1]);
  });

  it('keeps a single section in one column', () => {
    expect(packColumns([100], 1000, 1000)).toEqual([]);
    expect(packColumns([], 1000, 1000)).toEqual([]);
  });

  it('fills page by page, left column then right, then balances the last page', () => {
    // Page 1 holds 3 + 3 sections of 100 in 350px columns; the last 4 balance 2 / 2.
    expect(packColumns(Array(10).fill(100), 350, 400)).toEqual([3, 6, 8]);
  });

  it('never splits a section, even one taller than a column', () => {
    expect(packColumns([500, 100, 100], 300, 300)).toEqual([1]);
    expect(packColumns([500, 250, 250], 300, 300)).toEqual([1, 2]);
  });

  it('leaves room for the footer on the last page', () => {
    expect(packColumns([100, 100], 120, 1000, 0)).toEqual([1]);
    expect(packColumns([100, 100], 120, 1000, 40)).toEqual([1]);
    // With no room for the footer, the second column moves to a new page.
    const starts = packColumns([100, 100, 100], 210, 1000, 40);
    expect(starts[0]).toBe(2);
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

describe('print margins', () => {
  it('leaves the gutters to Safari and every iOS browser, and sets them elsewhere', () => {
    const safari =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
    const iosChrome =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0 Mobile/15E148 Safari/604.1';
    const macSafari =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15';
    const chrome =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
    const firefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';
    expect([safari, iosChrome, macSafari].map(printsWithOwnMargins)).toEqual([true, true, true]);
    expect([chrome, firefox].map(printsWithOwnMargins)).toEqual([false, false]);
  });
});
