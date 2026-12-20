import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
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
    expect(CHART_PRESETS[0]).toMatchObject({ id: 'stand', look: STAND });
  });

  it('repairs a stored look field by field, keeping what is valid', () => {
    expect(ChartLookSchema.parse({ base: 99, font: 'legible', layout: 'nonsense' })).toEqual({
      ...STAND,
      font: 'legible',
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
