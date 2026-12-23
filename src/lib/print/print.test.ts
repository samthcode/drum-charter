import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { symbols } from '@/components/music-symbols';
import { allMetrics } from '../../../scripts/font-metrics';
import { createDemo } from '../demo';
import type { DrumBeat, DrumSheet } from '../drums';
import { chartDocument } from '../export';
import { newSection } from '../model';
import type { Page } from './display';
import { PRINT_FACES, faceFor } from './faces';
import { hasGlyph, measure, segments, unprintable } from './fonts';
import metrics from './font-metrics.json';
import { hitAt } from './display';
import { layoutChart, layoutScore, layoutSet } from './layout';
import {
  CHART_CONTROLS,
  CHART_PRESETS,
  ChartEditsSchema,
  ChartLookSchema,
  SCORE_CONTROLS,
  SCORE_PRESETS,
  SECTION_KEYS,
  STAND,
  ScoreLookSchema,
  SectionExceptionSchema,
  groupsForElement,
  lookEdits,
  sectionLook,
  type ChartLook,
} from './look';
import { chartText, drumTab, repeatedBars, scoreText, setlistText } from './text';

const groove = (accent = false): DrumBeat[] =>
  [0, 1, 2, 3].map((beat) => ({
    division: 2,
    hits: [
      { tick: 0, drum: 'hat' },
      { tick: 24, drum: 'hat' },
      beat % 2
        ? { tick: 0, drum: 'snare', ...(accent && beat === 3 ? { mark: 'accent' as const } : {}) }
        : { tick: 0, drum: 'kick' },
    ],
  }));
const sheet = (bars: DrumBeat[][], name = 'Groove'): DrumSheet => ({
  revision: 1,
  id: `sheet-${bars.length}`,
  name,
  meter: '4/4',
  bars,
});

function demo(look: ChartLook = STAND) {
  const { song, chart } = createDemo();
  chart.content.sections[0].sheets = [sheet([groove(), groove(), groove(true)])];
  return { song, chart, doc: chartDocument(chart, song, look) };
}

const texts = (page: Page) =>
  page.items.flatMap((item) => (item.kind === 'text' ? [item.text] : [])).join(' ');

describe('export looks', () => {
  it('every preset is a complete, valid look', () => {
    for (const preset of CHART_PRESETS)
      expect(ChartLookSchema.parse(preset.look)).toEqual(preset.look);
    for (const preset of SCORE_PRESETS)
      expect(ScoreLookSchema.parse(preset.look)).toEqual(preset.look);
    expect(CHART_PRESETS.every((preset) => !preset.look.showScoreNames)).toBe(true);
    expect(CHART_PRESETS[0]).toMatchObject({ id: 'stand', look: STAND });
  });

  it('repairs a stored look field by field, keeping what is valid', () => {
    expect(ChartLookSchema.parse({ base: 99, font: 'legible', layout: 'nonsense' })).toEqual({
      ...STAND,
      font: 'legible',
    });
    // A look saved before score names were optional opens with them off.
    const { showScoreNames, ...older } = STAND;
    expect(showScoreNames).toBe(false);
    expect(ChartLookSchema.parse(older)).toEqual(STAND);
    // Legacy layout and boolean showTempo values migrate cleanly on parse.
    expect(ChartLookSchema.parse({ layout: 'roadmap', showTempo: true })).toMatchObject({
      layout: 'grid',
      showTempo: 'all',
    });
    expect(ChartEditsSchema.parse({ layout: 'session', showTempo: false })).toEqual({
      layout: 'stacked',
      showTempo: 'none',
    });
    expect(ChartEditsSchema.parse({ base: 99, cols: 2, extra: true })).toEqual({ cols: 2 });
    // Only section-level settings can be an exception; sizes and styles stay global.
    expect(SectionExceptionSchema.parse({ lyrics: 'all', base: 14, showNotes: false })).toEqual({
      lyrics: 'all',
      showNotes: false,
    });
  });

  it('stores only what differs from the preset, and layers section exceptions on top', () => {
    expect(lookEdits({ ...STAND, base: 13, cols: 2 }, STAND)).toEqual({ base: 13, cols: 2 });
    expect(lookEdits(STAND, STAND)).toEqual({});
    expect(sectionLook(STAND, { lyrics: 'none' })).toEqual({ ...STAND, lyrics: 'none' });
    expect(sectionLook(STAND, undefined)).toBe(STAND);
  });

  it('every control edits a real setting, and section scope covers only section settings', () => {
    for (const control of CHART_CONTROLS.flatMap((group) => group.controls))
      expect(STAND).toHaveProperty(control.key as string);
    for (const control of SCORE_CONTROLS.flatMap((group) => group.controls))
      expect(SCORE_PRESETS[0].look).toHaveProperty(control.key as string);
    for (const key of SECTION_KEYS) expect(STAND).toHaveProperty(key);
  });

  it('a tapped element opens its own settings; the page opens page and type', () => {
    expect(groupsForElement(CHART_CONTROLS, 'lyrics').map((g) => g.name)).toEqual(['Lyrics']);
    expect(groupsForElement(CHART_CONTROLS, 'page').map((g) => g.name)).toEqual([
      'Layout',
      'Page',
      'Type & colour',
    ]);
    expect(groupsForElement(SCORE_CONTROLS, 'staff').map((g) => g.name)).toEqual([
      'Staff',
      'Bar numbers',
    ]);
  });
});

describe('print fonts', () => {
  it('ships metrics generated from the font files themselves', () => {
    expect(allMetrics(join(import.meta.dirname, '../../..'))).toEqual(metrics);
  });

  it('falls back per character to a face that has the glyph', () => {
    const handwritten = faceFor('handwritten', { bold: false, italic: false });
    expect(hasGlyph(handwritten, '×'.codePointAt(0)!)).toBe(false);
    const runs = segments('Chorus ×2', handwritten);
    expect(runs.map((run) => run.text).join('')).toBe('Chorus ×2');
    expect(runs.find((run) => run.text.includes('×'))!.face).not.toBe(handwritten);
    // Only what no face covers is reported as unprintable.
    const text = { kind: 'text', x: 0, y: 0, face: handwritten, size: 10, color: '#000' } as const;
    expect(unprintable([{ items: [{ ...text, text: 'Chorus ×2 Я 😀' }] }])).toEqual(['😀']);
    // Measurement follows the same fallback, so a mixed run is never zero-width.
    expect(measure('×', handwritten, 10)).toBeGreaterThan(0);
    for (const face of Object.keys(PRINT_FACES) as (keyof typeof PRINT_FACES)[])
      expect(measure('Verse 1', face, 12)).toBeGreaterThan(20);
  });
});

describe('page layout', () => {
  it('numbers pages in the footer and keeps every item on its page', () => {
    const { song, chart } = demo();
    chart.content.sections = Array.from({ length: 40 }, (_, i) => ({
      ...newSection(`Part ${i + 1}`, 'verse'),
      bars: 8,
      notes: 'Keep it steady and leave room for the vocal.',
    }));
    // Chart notes longer than a page run on rather than off the bottom.
    chart.content.notes = 'Watch the drummer for the stop. '.repeat(300);
    const look = { ...STAND, paper: 'Letter' as const, orient: 'landscape' as const };
    const pages = layoutChart(chartDocument(chart, song, look));
    expect(pages.length).toBeGreaterThan(1);
    expect(pages[0]).toMatchObject({ width: 792, height: 612 });
    pages.forEach((page, i) => {
      expect(texts(page)).toContain(`${i + 1} / ${pages.length}`);
      for (const item of page.items)
        if (item.kind === 'text') {
          expect(item.y).toBeGreaterThan(0);
          expect(item.y).toBeLessThanOrEqual(page.height);
        }
    });
    // Every section is on exactly one page.
    const marks = pages.flatMap((page) => page.hits.filter((hit) => hit.el === 'mark'));
    expect(new Set(marks.map((hit) => hit.section!.id)).size).toBe(40);
  });

  it('fits a long chart onto one page when asked, by shrinking the type', () => {
    const { song, chart } = demo();
    chart.content.sections = Array.from({ length: 22 }, (_, i) => ({
      ...newSection(`Part ${i + 1}`, 'verse'),
      bars: 8,
    }));
    expect(layoutChart(chartDocument(chart, song, STAND)).length).toBeGreaterThan(1);
    expect(layoutChart(chartDocument(chart, song, { ...STAND, fit: true }))).toHaveLength(1);
  });

  it('marks tappable regions with their element and section', () => {
    const { doc } = demo();
    doc.sections[0].cues = [{ text: 'Watch for the stop', sheets: [] }];
    const [page] = layoutChart(doc);
    // Every mark the layout itself adds (arrows, separators) is in the print fonts.
    expect(unprintable([page])).toEqual([]);
    expect(page.hits[0]).toMatchObject({ el: 'page', x: 0, y: 0 });
    const first = doc.sections[0];
    const notation = page.hits.find((hit) => hit.el === 'notation');
    expect(notation?.section).toEqual({ id: first.id, name: first.name });
    expect(page.hits.some((hit) => hit.el === 'title')).toBe(true);
    expect(page.hits.some((hit) => hit.el === 'form')).toBe(true);
    // A tap just beside a thin region still picks it; one far from everything picks the page.
    const below = { x: notation!.x + 4, y: notation!.y + notation!.h + 3 };
    expect(hitAt(page.hits, below.x, below.y, 8)).toBe(notation);
    expect(hitAt(page.hits, below.x, below.y, 1)?.el).not.toBe('notation');
    expect(hitAt(page.hits, 1, page.height - 1, 8)?.el).toBe('page');
  });

  it('numbers the form strip only as far as the bars are known', () => {
    const { song, chart } = demo();
    chart.content.sections = [4, 8, null, 8].map((bars, i) => ({
      ...newSection(`Part ${i + 1}`, 'custom'),
      titleMode: 'custom' as const,
      bars,
    }));
    const strip = () => {
      const [page] = layoutChart(chartDocument(chart, song, { ...STAND, form: 'timeline' }));
      const form = page.hits.find((hit) => hit.el === 'form')!;
      return page.items
        .filter((item) => item.kind === 'text')
        .filter((item) => item.y >= form.y && item.y <= form.y + form.h && /^\d+$/.test(item.text))
        .map((item) => Number(item.text));
    };
    // The third section starts at a known bar; nothing after it does, nor the end.
    expect(strip()).toEqual([1, 5, 13]);
    chart.content.sections[2].expression = '2 x 4 (rpt)';
    expect(strip()).toEqual([1, 5, 13, 21, 28]);
  });

  it('prints a note beside a written count, and totals the count', () => {
    const { song, chart } = demo();
    const section = { ...newSection('Verse', 'verse'), notes: 'Tight hats', bars: 8 };
    chart.content.sections = [{ ...section, expression: '8+8+4' }];
    const doc = chartDocument(chart, song);
    expect(doc.totalBars).toBe(20);
    expect(texts(layoutChart(doc)[0])).toContain('Tight hats');
    expect(chartText(doc, true)).toContain('**Notes:** Tight hats');
  });

  it('prints sheet music inline with repeat signs, and leaves it out when hidden', () => {
    const music = (page: Page) => page.items.filter((item) => item.kind === 'music');
    const { song, chart, doc } = demo();
    expect(music(layoutChart(doc)[0]).length).toBeGreaterThan(0);
    expect(
      layoutChart(chartDocument(chart, song, { ...STAND, notation: 'none' })).flatMap(music),
    ).toEqual([]);
    chart.content.sections[0].sheets![0].hidden = true;
    expect(layoutChart(chartDocument(chart, song)).flatMap(music)).toEqual([]);
    expect([...repeatedBars(sheet([groove(), groove(), groove(true)]))]).toEqual([1]);
    // Empty (all-rest) bars are never marked as one-bar repeats.
    const emptyBar = [0, 1, 2, 3].map(() => ({ division: 2 as const, hits: [] }));
    expect([...repeatedBars(sheet([emptyBar, emptyBar]))]).toEqual([]);
  });

  it('prints score names only when asked, and always says a first bar is an extract', () => {
    const { song, chart, doc } = demo();
    const captions = (look: Partial<ChartLook>) => {
      const next = chartDocument(chart, song, { ...STAND, ...look });
      return { page: texts(layoutChart(next)[0]), md: chartText(next, true) };
    };
    const height = (look: Partial<ChartLook>) =>
      layoutChart(chartDocument(chart, song, { ...STAND, ...look }))[0].hits.find(
        (hit) => hit.el === 'notation',
      )!.h;
    expect(texts(layoutChart(doc)[0])).not.toContain('Groove');
    expect(chartText(doc, true)).not.toContain('Groove');
    expect(chartText(doc, false)).not.toContain('Groove');
    const named = captions({ showScoreNames: true });
    expect(named.page).toContain('Groove');
    expect(named.md).toContain('*Groove*\n\n```');
    // Without a name there is no empty caption line above the staff.
    expect(height({})).toBeLessThan(height({ showScoreNames: true }));

    const first = captions({ notation: 'first' });
    expect(first.page).toContain('bar 1 of 3');
    expect(first.page).not.toContain('Groove');
    expect(first.md).toContain('*bar 1 of 3*');
    const both = captions({ notation: 'first', showScoreNames: true });
    expect(both.page).toContain('Groove · bar 1 of 3');
    expect(both.md).toContain('*Groove · bar 1 of 3*');
  });

  it('places attribution in the header only when lyrics print, and toggles form marks independently', () => {
    const { song, chart } = demo();
    chart.source.attribution = 'Lyrics: LRCLIB · Northbound (1)';
    const withLyrics = layoutChart(chartDocument(chart, song, { ...STAND, formMarks: false }));
    expect(texts(withLyrics[0])).toContain('Lyrics: LRCLIB');
    // Attribution sits inside the header above the first section, never trailing on a second page.
    const attrItem = withLyrics[0].items.find(
      (item) => item.kind === 'text' && item.text.includes('LRCLIB'),
    );
    const firstSectionHit = withLyrics[0].hits.find((hit) => hit.section);
    expect(attrItem?.kind === 'text' && attrItem.y).toBeLessThan(firstSectionHit!.y);
    // Hiding lyrics hides the lyric attribution too.
    const noLyrics = layoutChart(chartDocument(chart, song, { ...STAND, lyrics: 'none' }));
    expect(texts(noLyrics[0])).not.toContain('LRCLIB');
    // formMarks: false omits marks from the form strip while keeping marks on sections.
    const formOffDoc = chartDocument(chart, song, { ...STAND, form: 'text', formMarks: false });
    expect(formOffDoc.sections[0].mark).toBe('A');
    expect(chartText(formOffDoc, false)).not.toContain('Form: A ');
    expect(chartText(formOffDoc, false)).toContain('A. Verse 1');
  });

  it('respects railWidth and emits rail guides without 2-column text overlaps', () => {
    const { song, chart } = demo();
    chart.content.sections[0].name = 'Instrumental Breakdown';
    chart.content.sections[0].titleMode = 'custom';
    chart.content.sections[1].expression = 'until cue';
    const [wideRail] = layoutChart(chartDocument(chart, song, { ...STAND, railWidth: 46 }));
    const [narrowRail] = layoutChart(chartDocument(chart, song, { ...STAND, railWidth: 26 }));
    expect(wideRail.guides?.[0].x).toBeGreaterThan(narrowRail.guides?.[0].x ?? 0);
    // 2-column Rail layout keeps every section readable without overlapping its bar count.
    const twoCol = layoutChart(chartDocument(chart, song, { ...STAND, cols: 2 }));
    expect(twoCol[0].guides?.length).toBeGreaterThanOrEqual(1);
    expect(texts(twoCol[0])).toContain('until cue');
  });

  it('never starts a new system with a repeat sign in engraved scores', () => {
    // 6 identical bars, 2 per line: bars 0, 2, 4 start systems so only bars 1, 3, 5 may repeat.
    const score = sheet(
      Array.from({ length: 6 }, () => groove()),
      'Steady',
    );
    const [page] = layoutScore(score, { ...SCORE_PRESETS[0].look, perLine: '2', simile: true });
    const musicItems = page.items.filter((item) => item.kind === 'music');
    expect(musicItems).toHaveLength(3);
    // Each system should contain exactly one repeat1Bar glyph (bar 2 of each 2-bar line).
    for (const item of musicItems) {
      if (item.kind !== 'music') continue;
      const repeats = item.shapes.filter(
        (shape) => shape.kind === 'path' && shape.d === symbols.repeat1Bar,
      );
      expect(repeats).toHaveLength(1);
    }
  });

  it('paginates oversized sheet music cleanly in Grid layout without clipping off the page', () => {
    const { song, chart } = demo();
    chart.content.sections[0].sheets = [
      sheet(
        Array.from({ length: 64 }, (_, i) => groove(i % 4 === 3)),
        'Long groove',
      ),
    ];
    const pages = layoutChart(chartDocument(chart, song, { ...STAND, layout: 'grid' }));
    expect(pages.length).toBeGreaterThan(1);
    expect(
      pages.filter((p) => p.items.some((item) => item.kind === 'music')).length,
    ).toBeGreaterThan(1);
    for (const page of pages) {
      for (const item of page.items) {
        if (item.kind === 'music' || item.kind === 'text') {
          expect(item.y).toBeGreaterThanOrEqual(0);
          expect(item.y).toBeLessThanOrEqual(page.height);
        }
      }
    }
  });

  it('starts each setlist song on a new page after the running order', () => {
    const one = demo().doc;
    const two = { ...demo().doc, title: 'Second song' };
    const cover = {
      name: 'Friday',
      notes: '',
      entries: [one, two].map((doc) => ({
        title: doc.title,
        detail: '',
        tempo: '',
        bars: '',
        note: '',
      })),
    };
    const pages = layoutSet(
      cover,
      [
        { document: one, note: '' },
        { document: two, note: 'Segue' },
      ],
      STAND,
    );
    expect(pages).toHaveLength(3);
    expect(texts(pages[0])).toContain('Friday');
    expect(texts(pages[2])).toContain('Song 2 of 2');
    expect(texts(pages[2])).toContain('Transition: Segue');
    expect(
      layoutSet(cover, [{ document: one, note: '' }], { ...STAND, cover: false }),
    ).toHaveLength(1);
  });

  it('engraves a standalone score with its header and every bar', () => {
    const score = sheet(
      Array.from({ length: 16 }, (_, i) => groove(i === 15)),
      'Long take',
    );
    const [page] = layoutScore(score, SCORE_PRESETS[0].look);
    expect(texts(page)).toContain('Long take');
    expect(page.hits.filter((hit) => hit.el === 'staff').length).toBeGreaterThan(1);
    const practice = layoutScore(score, SCORE_PRESETS.find((p) => p.id === 'practice')!.look);
    expect(practice[0].hits.some((hit) => hit.el === 'legend')).toBe(true);
  });

  it('paginates oversized sections below long notes and tall 2-col landscape rails without overflow', () => {
    const { song, chart } = demo();
    chart.content.notes = Array.from(
      { length: 28 },
      (_, i) => `Overall chart note line ${i + 1} with kit and dynamics guidance.`,
    ).join('\n');
    const standDoc = chartDocument(chart, song, { ...STAND, lyrics: 'all' });
    standDoc.sections[0].lyrics = [
      Array.from({ length: 260 }, (_, i) => `steady-phrase-${i + 1}`).join(' '),
    ];
    const standPages = layoutChart(standDoc);
    expect(standPages.length).toBeGreaterThan(1);
    for (const page of standPages) {
      for (const item of page.items) {
        if (item.kind === 'text') expect(item.y).toBeLessThan(page.height - 10);
      }
    }

    const tall = demo();
    const railDoc = chartDocument(tall.chart, tall.song, {
      ...STAND,
      orient: 'landscape',
      cols: 2,
      railWidth: 22,
      base: 18,
      headSize: 175,
      lyricSize: 175,
      lyrics: 'all',
    });
    railDoc.sections[0].name = 'Extremely Long Custom Section Heading Forty Sev';
    railDoc.sections[0].lyrics = [
      Array.from({ length: 65 }, (_, i) => `lyric-word-${i + 1}`).join(' '),
    ];
    const railPages = layoutChart(railDoc);
    expect(railPages.length).toBeGreaterThan(1);
    for (const page of railPages) {
      for (const item of page.items) {
        if (item.kind === 'text') expect(item.y).toBeLessThan(page.height - 10);
      }
    }
  });
});

describe('Markdown and plain text', () => {
  it('writes drum tab with repeated bars collapsed', () => {
    const tab = drumTab(sheet([groove(), groove(), groove(), groove(true)]));
    expect(tab).toBe(
      [
        '    1e+a2e+a3e+a4e+a       1e+a2e+a3e+a4e+a',
        'HH |x-x-x-x-x-x-x-x-| ×3  |x-x-x-x-x-x-x-x-|',
        'SD |----o-------o---| ×3  |----o-------O---|',
        'BD |o-------o-------| ×3  |o-------o-------|',
      ].join('\n'),
    );
    expect(drumTab(sheet([groove(), groove()]), false)).not.toContain('×');
  });

  it('includes drum tab only when asked, fenced in Markdown with a key', () => {
    const { song, chart, doc } = demo();
    expect(chartText(doc, true)).toContain('```\n    1e+a');
    expect(chartText(doc, true)).toContain('X/O accent');
    expect(
      chartText(chartDocument(chart, song, { ...STAND, tabText: false }), false),
    ).not.toContain('HH |');
    const score = sheet([groove()], 'Long take');
    expect(scoreText(score, { ...SCORE_PRESETS[0].look, tabText: true }, false)).toContain('HH |');
    expect(scoreText(score, { ...SCORE_PRESETS[0].look, tabText: false }, false)).not.toContain(
      'HH |',
    );
  });

  it('writes a setlist as its running order then each song', () => {
    const one = demo().doc;
    const text = setlistText(
      { name: 'Friday', notes: 'Loud' },
      [{ document: one, note: 'Segue' }],
      STAND,
      false,
    );
    expect(text.startsWith('FRIDAY\n\nLoud')).toBe(true);
    expect(text).toContain('1. Northbound');
    expect(text).toContain('Song 1 of 1 · Transition: Segue');
    expect(text).toContain('────────');
    expect(
      setlistText({ name: 'Friday', notes: '' }, [{ document: one, note: '' }], STAND, true),
    ).toContain('\n---\n');
  });

  it('keeps DRAFT and REVIEW warnings in every format', () => {
    const { song, chart } = demo();
    chart.content.sections[1].role = 'unknown';
    chart.content.sections[1].locked = false;
    const doc = chartDocument(chart, song);
    expect(chartText(doc, false)).toContain('DRAFT / REVIEW');
    expect(texts(layoutChart(doc)[0])).toContain('DRAFT');
  });
});
