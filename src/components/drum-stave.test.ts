import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { newDrumSheet, type DrumBeat, type DrumMeter } from '@/lib/drums';
import { beatVisualSpan, computeBarLayout, DrumScore } from './drum-stave';

function assertBoxesValid(bar: DrumBeat[], meter: DrumMeter) {
  const layout = computeBarLayout(bar, meter);
  expect(layout.boxes).toHaveLength(bar.length);
  expect(layout.boxes[0].left).toBeGreaterThan(0);
  for (let i = 0; i < bar.length; i++) {
    const box = layout.boxes[i];
    const beatLayout = layout.parts[0].layouts[i];
    const span = beatVisualSpan(beatLayout);
    expect(box.width).toBeGreaterThan(0);
    expect(box.left).toBeLessThanOrEqual(span.left + 0.01);
    expect(box.left + box.width).toBeGreaterThanOrEqual(span.right - 0.01);
    if (i > 0) {
      const prev = layout.boxes[i - 1];
      expect(prev.left + prev.width).toBeLessThanOrEqual(box.left + 0.01);
    }
  }
  expect(layout.boxes.at(-1)!.left + layout.boxes.at(-1)!.width).toBeLessThanOrEqual(
    layout.viewBoxWidth + 0.01,
  );
}

describe('computeBarLayout', () => {
  it('computes ordered, non-overlapping beat boxes containing accents, flams, ghosts and tuplets across metres', () => {
    const four = newDrumSheet('4/4').bars[0];
    four[0].division = 2;
    four[0].hits.push(
      { tick: 0, drum: 'crash', mark: 'accent' },
      { tick: 0, drum: 'kick' },
      { tick: 24, drum: 'hat' },
    );
    four[1].division = 3;
    four[1].hits.push(
      { tick: 0, drum: 'snare', mark: 'flam' },
      { tick: 16, drum: 'snare', mark: 'ghost' },
      { tick: 32, drum: 'floor' },
    );
    four[2].division = 4;
    four[2].hits.push({ tick: 36, drum: 'snare', mark: 'ghost' });
    four[3].division = 2;
    four[3].hits.push({ tick: 0, drum: 'hat' }, { tick: 24, drum: 'open', mark: 'accent' });
    assertBoxesValid(four, '4/4');

    const six = newDrumSheet('6/8').bars[0];
    six[0].division = 3;
    six[0].hits.push(
      { tick: 0, drum: 'kick' },
      { tick: 24, drum: 'hat' },
      { tick: 48, drum: 'hat' },
    );
    six[1].division = 6;
    six[1].hits.push({ tick: 0, drum: 'snare', mark: 'flam' }, { tick: 60, drum: 'floor' });
    assertBoxesValid(six, '6/8');

    const seven = newDrumSheet('7/8').bars[0];
    seven[0].hits.push({ tick: 0, drum: 'crash', mark: 'accent' }, { tick: 0, drum: 'kick' });
    seven[1].hits.push({ tick: 0, drum: 'snare', mark: 'ghost' });
    seven[2].division = 3;
    seven[2].hits.push({ tick: 0, drum: 'hat' }, { tick: 48, drum: 'snare', mark: 'flam' });
    assertBoxesValid(seven, '7/8');

    const twelve = newDrumSheet('12/8').bars[0];
    twelve[0].hits.push({ tick: 0, drum: 'crash', mark: 'flam' }, { tick: 0, drum: 'kick' });
    assertBoxesValid(twelve, '12/8');
  });
});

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
