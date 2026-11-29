import { describe, expect, it } from 'vitest';
import { createDemo } from './demo';
import { buildRenderDocument, serializeDocument } from './render';
import { newSection, uid } from './model';

describe('one canonical export model', () => {
  it('excludes unconfirmed instrumental placeholders and preserves order', () => {
    const { song, chart } = createDemo();
    chart.content.sections.unshift({ ...newSection('Intro?', 'intro'), candidate: true });
    const doc = buildRenderDocument(song, chart.content);
    expect(doc.sections[0].title).toBe('Verse 1');
    expect(doc.sections).toHaveLength(8);
    expect(doc.warnings.join(' ')).toContain('Unconfirmed instrumental');
    expect(serializeDocument(doc, true)).not.toContain('Intro?');
  });
  it('does not require separate type review for previews or exports of existing charts', () => {
    const { song, chart } = createDemo();
    const approved = buildRenderDocument(song, chart.content);
    for (const section of chart.content.sections) section.locked = false;
    const unreviewed = buildRenderDocument(song, chart.content);
    expect(unreviewed).toEqual(approved);
    for (const markdown of [true, false]) {
      expect(serializeDocument(unreviewed, markdown)).toBe(serializeDocument(approved, markdown));
    }
  });
  it('still warns when section types are unassigned', () => {
    const { song, chart } = createDemo();
    chart.content.sections[1].role = 'unknown';
    chart.content.sections[1].locked = false;
    expect(buildRenderDocument(song, chart.content).warnings).toContain(
      'Some section labels remain unassigned.',
    );
  });
  it('supports all/opening/selected/no lyrics and per-section overrides without deleting source', () => {
    const { song, chart } = createDemo();
    const before = structuredClone(chart.content.sections[1].lines);
    chart.content.profile.lyricMode = 'none';
    chart.content.sections[1].lyricMode = 'selected';
    chart.content.sections[1].cueIds = [before[1].id];
    const doc = buildRenderDocument(song, chart.content);
    expect(doc.sections[0].lyrics).toEqual([]);
    expect(doc.sections[1].lyrics).toEqual([before[1].text]);
    expect(chart.content.sections[1].lines).toEqual(before);
    chart.content.profile.lyricMode = 'all';
    expect(buildRenderDocument(song, chart.content).sections[0].lyrics).toHaveLength(4);
    chart.content.profile.lyricMode = 'opening';
    chart.content.profile.openingLines = 2;
    expect(buildRenderDocument(song, chart.content).sections[0].lyrics).toHaveLength(2);
  });
  it('removes notes only from the render when configured, not from source', () => {
    const { song, chart } = createDemo();
    chart.content.profile.showNotes = false;
    const doc = buildRenderDocument(song, chart.content);
    expect(doc.notes).toBe('');
    expect(doc.sections.every((s) => s.notes === '')).toBe(true);
    expect(chart.content.notes).not.toBe('');
  });
  it('hides lyrics and reports the restriction when permission is absent', () => {
    const { song, chart } = createDemo();
    const doc = buildRenderDocument(song, chart.content, false);
    expect(doc.sections.every((s) => !s.lyrics.length)).toBe(true);
    expect(doc.warnings.join(' ')).toContain('permission');
  });
  it('preserves unknown counts and warns rather than fabricating a bar total', () => {
    const { song, chart } = createDemo();
    chart.content.sections[0].bars = null;
    const doc = buildRenderDocument(song, chart.content);
    expect(doc.metadata).toContain('Bar total incomplete');
    expect(doc.sections[0].count).toBe('? bars');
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
    expect(doc.sections[0].changes[0]).toContain('Bar 4: 90 BPM · 7/8 · Half-time');
    expect(doc.sections[1].musical).toBe('90 BPM · 7/8');
  });
  it('labels the BPM beat unit, including compound-meter dotted quarters', () => {
    const { song, chart } = createDemo();
    chart.content.beatUnit = 'dotted-quarter';
    chart.content.meter = '6/8';
    expect(buildRenderDocument(song, chart.content).metadata).toContain('112 dotted-quarter BPM');
  });
  it('Markdown/plain text serialize the same selected musical content', () => {
    const { song, chart } = createDemo();
    const doc = buildRenderDocument(song, chart.content);
    for (const markdown of [true, false]) {
      const output = serializeDocument(doc, markdown);
      expect(output).toContain('Northbound');
      expect(output).toContain('112');
      expect(output).toContain('Verse 1');
      expect(output).toContain('Tight hats');
    }
    expect(serializeDocument(doc, true)).toMatch(/^# /);
    expect(serializeDocument(doc, false)).not.toMatch(/^# /);
  });
  it('escapes Markdown control syntax and HTML instead of emitting active markup', () => {
    const { song, chart } = createDemo();
    song.title = '<script>alert(1)</script> [Link](javascript:bad)';
    const output = serializeDocument(buildRenderDocument(song, chart.content), true);
    expect(output).not.toContain('<script>');
    expect(output).toContain('\\[Link\\]');
  });
});
