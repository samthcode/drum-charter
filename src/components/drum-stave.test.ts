import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { newDrumSheet } from '@/lib/drums';
import { DrumScore } from './drum-stave';

describe('DrumScore', () => {
  // Server markup uses the initial 320px column, as on a phone.
  const markup = (bars: number, props: Partial<ComponentProps<typeof DrumScore>> = {}) => {
    const sheet = newDrumSheet('4/4');
    sheet.bars = Array.from({ length: bars }, () => newDrumSheet('4/4').bars[0]);
    for (const beat of sheet.bars.flat())
      beat.hits = [0, 24].map((tick) => ({ drum: 'hat', tick }));
    return renderToStaticMarkup(createElement(DrumScore, { sheet, ...props }));
  };
  const systems = (html: string) => html.match(/<svg/g)!.length;
  const widths = (html: string) => [...html.matchAll(/style="width:([\d.]+)%"/g)].map((m) => +m[1]);

  it('pulls bars up onto shared lines as the score shrinks', () => {
    expect(systems(markup(4))).toBe(2);
    expect(systems(markup(4, { musicScale: 0.5 }))).toBe(1);
    expect(systems(markup(4, { musicScale: 1.2 }))).toBe(4);
  });

  it('sizes the frame to the music: a short score narrows, a wrapped one fills', () => {
    const frame = { frameClassName: 'frame', frameOverlay: createElement('i') };
    const short = markup(1, { musicScale: 0.6, ...frame });
    expect(widths(short)).toEqual([60]);
    expect(short).toMatch(/frame" style="width:60%"/);
    expect(short).toContain('</span><i></i></span>');
    // Only the short final line is narrower than the frame.
    expect(widths(markup(4, { musicScale: 0.6, ...frame }))).toEqual([60]);
    expect(markup(4, { musicScale: 0.6, ...frame })).not.toMatch(/frame" style/);
    expect(widths(markup(4))).toEqual([]);
  });

  it('draws the large reader the same whatever the inline size', () => {
    expect(markup(4, { large: true, musicScale: 0.5 })).toBe(markup(4, { large: true }));
  });
});
