import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { beatLengths, newDrumSheet, type DrumBeat, type DrumMeter } from '@/lib/drums';
import { beatVisualSpan } from '@/lib/drum-notation';
import { computeBarLayout, DrumBar, DrumScore } from './drum-stave';

function assertBoxesValid(bar: DrumBeat[], meter: DrumMeter) {
  const layout = computeBarLayout(bar, meter);
  const lengths = beatLengths(meter);
  const meterRight = meter.split('/')[0].length === 2 ? 64 : 50;
  expect(layout.boxes).toHaveLength(bar.length);
  expect(layout.boxes[0].left).toBeGreaterThan(meterRight);
  for (let i = 0; i < bar.length; i++) {
    const box = layout.boxes[i];
    const beatLayout = layout.parts[0].layouts[i];
    const span = beatVisualSpan(bar[i], lengths[i], beatLayout.start, beatLayout.width);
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

  it('renders non-interactive DrumScore and DrumBar without interactive hit targets', () => {
    const sheet = newDrumSheet('4/4');
    sheet.bars[0][0].hits.push(
      { tick: 0, drum: 'crash', mark: 'accent' },
      { tick: 0, drum: 'kick' },
    );
    const scoreHtml = renderToStaticMarkup(createElement(DrumScore, { sheet }));
    const barHtml = renderToStaticMarkup(
      createElement(DrumBar, { bar: sheet.bars[0], meter: sheet.meter }),
    );
    expect(scoreHtml).toContain('<svg');
    expect(barHtml).toContain('<svg');
    expect(scoreHtml).not.toContain('cursor:pointer');
    expect(barHtml).not.toContain('cursor:pointer');
  });
});
