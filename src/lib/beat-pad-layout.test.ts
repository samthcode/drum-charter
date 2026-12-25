import { describe, expect, it } from 'vitest';
import { KIT, type Drum, type DrumHit } from './drums';
import {
  COL_MARGIN,
  FOCUS_REACH_ABOVE,
  FOCUS_REACH_X,
  FOCUS_REACH_Y,
  MAX_BEAT_WIDTH_RATIO,
  MAX_HEAD_W,
  MIN_CENTRE_W,
  MIN_HEAD_W,
  MIN_H_GAP,
  MIN_V_GAP,
  PAD_HEAD_VIEWBOX_WIDTH,
  PAD_HEADROOM,
  PAD_SPACES,
  beatPadHitKey,
  beatPadMarkTransform,
  focusGraceShift,
  focusHitCells,
  glyphBox,
  idealHeadWidth,
  layoutBeatPad,
  layoutBeatPadTick,
  verticalTouchUnits,
  type BeatPadHitLayout,
} from './beat-pad-layout';

function hit(drum: Drum, mark?: DrumHit['mark'], tick = 0): DrumHit {
  return mark ? { tick, drum, mark } : { tick, drum };
}

/** Verify no two hits in a laid-out tick overlap in 2D (shape-exact vertically, box-exact horizontally). */
function assertNoOverlap(items: BeatPadHitLayout[], padHeight: number, colWidth: number) {
  const spacePx = padHeight / PAD_SPACES;
  const tol = 0.05;
  for (let i = 0; i < items.length; i++) {
    const a = items[i];
    const scaleA = a.width / PAD_HEAD_VIEWBOX_WIDTH;
    const boxA = glyphBox(a.hit, a.accent);
    // Keep noteheads within their step column when column width is large enough for MIN_HEAD_W.
    if (a.width > MIN_HEAD_W + 0.01) {
      expect(a.dx + boxA.left * scaleA).toBeGreaterThanOrEqual(-colWidth / 2 + COL_MARGIN - tol);
      expect(a.dx + boxA.right * scaleA).toBeLessThanOrEqual(colWidth / 2 - COL_MARGIN + tol);
    }
    for (let j = i + 1; j < items.length; j++) {
      const b = items[j];
      const upper = KIT[a.hit.drum].y < KIT[b.hit.drum].y ? a : b;
      const lower = upper === a ? b : a;
      const scale = Math.max(upper.width, lower.width) / PAD_HEAD_VIEWBOX_WIDTH;
      const dyPx = (KIT[lower.hit.drum].y - KIT[upper.hit.drum].y) * spacePx;
      const minDy =
        verticalTouchUnits(upper.hit, upper.accent, lower.hit, lower.accent) * scale + MIN_V_GAP;
      const verticalClear = dyPx >= minDy - tol;

      const leftItem = a.dx <= b.dx ? a : b;
      const rightItem = leftItem === a ? b : a;
      const bL = glyphBox(leftItem.hit, leftItem.accent);
      const bR = glyphBox(rightItem.hit, rightItem.accent);
      const horizontalClear =
        leftItem.dx + bL.right * (leftItem.width / PAD_HEAD_VIEWBOX_WIDTH) + MIN_H_GAP - tol <=
        rightItem.dx + bR.left * (rightItem.width / PAD_HEAD_VIEWBOX_WIDTH);

      expect(
        verticalClear || horizontalClear,
        `Overlap between ${a.hit.drum}(${a.hit.mark ?? 'plain'}) and ${b.hit.drum}(${b.hit.mark ?? 'plain'}) at H=${padHeight}, col=${colWidth}`,
      ).toBe(true);
    }
  }
}

describe('layoutBeatPadTick', () => {
  it('keeps full-space adjacent drums centred at large size across all viewport heights', () => {
    const chord = [hit('high'), hit('snare'), hit('floor'), hit('kick'), hit('pedal')];
    for (const padHeight of [114, 144, 167, 179, 218, 280, 314]) {
      const res = layoutBeatPadTick(chord, padHeight, 68);
      expect(res.every((r) => r.dx === 0)).toBe(true);
      expect(res[0].width).toBe(idealHeadWidth(padHeight / PAD_SPACES));
      expect(res[0].width).toBeLessThanOrEqual(MAX_HEAD_W);
      assertNoOverlap(res, padHeight, 68);
    }
  });

  it('keeps half-space plain chords centred on standard phones, desktop and side-kit', () => {
    // Matches beat e from a 4/4 sixteenth-note tom fill on iPhone Safari (H=179) and taller pads.
    const tomFill = [hit('high'), hit('mid'), hit('snare'), hit('floor'), hit('kick')];
    const cymbals = [hit('crash'), hit('hat'), hit('ride')];
    const openCrash = [hit('crash'), hit('open')];

    for (const chord of [tomFill, cymbals, openCrash]) {
      for (const padHeight of [179, 218, 280, 314]) {
        const res = layoutBeatPadTick(chord, padHeight, 68);
        expect(res.every((r) => r.dx === 0)).toBe(true);
        expect(res[0].width).toBeGreaterThanOrEqual(MIN_CENTRE_W);
        assertNoOverlap(res, padHeight, 68);
      }
    }
  });

  it('staggers only the tight half-space cluster on compact/landscape pads while keeping full-space drums centred', () => {
    const chord = [hit('high'), hit('mid'), hit('snare'), hit('floor'), hit('kick')];
    for (const padHeight of [114, 144]) {
      const res = layoutBeatPadTick(chord, padHeight, 68);
      const byDrum = new Map(res.map((r) => [r.hit.drum, r]));
      expect(byDrum.get('high')!.dx).not.toBe(0);
      expect(byDrum.get('mid')!.dx).not.toBe(0);
      expect(byDrum.get('snare')!.dx).not.toBe(0);
      expect(Math.sign(byDrum.get('high')!.dx)).toBe(-Math.sign(byDrum.get('mid')!.dx));
      expect(Math.sign(byDrum.get('mid')!.dx)).toBe(-Math.sign(byDrum.get('snare')!.dx));
      // Floor tom and kick sit a full staff space away and remain on the centre line.
      expect(byDrum.get('floor')!.dx).toBe(0);
      expect(byDrum.get('kick')!.dx).toBe(0);
      // Staggering keeps noteheads larger than the centre-line threshold.
      expect(res[0].width).toBeGreaterThan(MIN_CENTRE_W);
      assertNoOverlap(res, padHeight, 68);
    }
  });

  it('staggers a lower flam on a half-space pair with the flam on the left so its grace stem clears', () => {
    const chord = [hit('high'), hit('mid', 'flam'), hit('floor'), hit('kick')];
    const res = layoutBeatPadTick(chord, 179, 68);
    const byDrum = new Map(res.map((r) => [r.hit.drum, r]));
    expect(byDrum.get('mid')!.dx).toBeLessThan(0);
    expect(byDrum.get('high')!.dx).toBeGreaterThan(0);
    expect(byDrum.get('floor')!.dx).toBe(0);
    expect(byDrum.get('kick')!.dx).toBe(0);
    assertNoOverlap(res, 179, 68);
  });

  it('staggers half-space ghost pairs on standard phones and centres them when side-kit height permits', () => {
    const pair = [hit('high', 'ghost'), hit('mid', 'ghost')];
    const phone = layoutBeatPadTick(pair, 179, 68);
    expect(phone[0].dx).not.toBe(0);
    expect(phone[1].dx).not.toBe(0);
    expect(phone[0].width).toBeGreaterThan(MIN_CENTRE_W);
    assertNoOverlap(phone, 179, 68);

    const tallSideKit = layoutBeatPadTick(pair, 280, 45);
    expect(tallSideKit.every((r) => r.dx === 0)).toBe(true);
    expect(tallSideKit[0].width).toBeGreaterThanOrEqual(MIN_CENTRE_W);
    assertNoOverlap(tallSideKit, 280, 45);
  });

  it('places accents above when space permits and beside outward when crowded, avoiding unnecessary stagger', () => {
    const wide = layoutBeatPadTick([hit('hat'), hit('snare', 'accent'), hit('kick')], 179, 68);
    expect(wide.every((r) => r.dx === 0)).toBe(true);
    expect(wide.find((r) => r.hit.drum === 'snare')!.accent).toBe('above');

    const close = layoutBeatPadTick([hit('high'), hit('mid', 'accent')], 179, 68);
    expect(close.every((r) => r.dx === 0)).toBe(true);
    const midAcc = close.find((r) => r.hit.drum === 'mid')!.accent;
    expect(midAcc === 'left' || midAcc === 'right').toBe(true);
    assertNoOverlap(close, 179, 68);

    // When staggered on a short pad, a beside accent sits on the outward side.
    const shortStagger = layoutBeatPadTick([hit('high'), hit('mid', 'accent')], 144, 68);
    const midShort = shortStagger.find((r) => r.hit.drum === 'mid')!;
    expect(midShort.dx).not.toBe(0);
    expect(midShort.accent).toBe(midShort.dx > 0 ? 'right' : 'left');
    assertNoOverlap(shortStagger, 144, 68);

    // In a narrow 6-tuplet column, a full-space accent prefers above over beside so heads stay large.
    const narrowAccent = layoutBeatPadTick([hit('high'), hit('snare', 'accent')], 179, 30);
    expect(narrowAccent.every((r) => r.dx === 0)).toBe(true);
    expect(narrowAccent.find((r) => r.hit.drum === 'snare')!.accent).toBe('above');
    expect(narrowAccent[0].width).toBeGreaterThanOrEqual(MIN_CENTRE_W);
    assertNoOverlap(narrowAccent, 179, 30);
  });

  it('stays centred if a narrow column makes staggering no wider than centring', () => {
    // Tall pad + ultra-narrow 6-tuplet side-kit column with flam: centring yields larger heads.
    const pair = [hit('high'), hit('mid', 'flam')];
    const res = layoutBeatPadTick(pair, 280, 26);
    expect(res.every((r) => r.dx === 0)).toBe(true);
    assertNoOverlap(res, 280, 26);
  });

  it('guarantees zero 2D overlap across a matrix of dense chords, marks and viewports', () => {
    const chords: DrumHit[][] = [
      [
        hit('crash'),
        hit('hat'),
        hit('ride'),
        hit('high'),
        hit('mid'),
        hit('snare'),
        hit('floor'),
        hit('kick'),
        hit('pedal'),
      ],
      [hit('crash'), hit('open'), hit('ride'), hit('high'), hit('mid'), hit('snare')],
      [hit('high', 'flam'), hit('mid', 'flam'), hit('snare', 'flam')],
      [hit('high', 'ghost'), hit('mid', 'ghost'), hit('snare', 'ghost'), hit('floor', 'ghost')],
      [hit('high', 'accent'), hit('mid', 'accent'), hit('snare', 'accent'), hit('floor', 'accent')],
      [hit('crash', 'accent'), hit('open', 'flam'), hit('ride', 'ghost'), hit('high', 'flam')],
      [hit('floor', 'ghost'), hit('kick', 'flam'), hit('pedal', 'accent')],
    ];
    const viewports: Array<[number, number]> = [
      [114, 42],
      [144, 45],
      [144, 68],
      [167, 55],
      [179, 45],
      [179, 68],
      [218, 90],
      [280, 45],
      [314, 68],
    ];
    for (const [padHeight, colWidth] of viewports) {
      for (const chord of chords) {
        const res = layoutBeatPadTick(chord, padHeight, colWidth);
        assertNoOverlap(res, padHeight, colWidth);
      }
    }
  });

  it('groups hits per tick and caps beat-wide size spread in layoutBeatPad', () => {
    const hits: DrumHit[] = [
      hit('high', undefined, 0),
      hit('snare', undefined, 0),
      hit('floor', undefined, 0),
      hit('high', undefined, 12),
      hit('mid', 'flam', 12),
      hit('floor', undefined, 12),
    ];
    const map = layoutBeatPad(hits, 4, 272, 179);
    // Tick 0 stays centred at ideal size, unaffected by the flam on tick 12.
    expect(map.get(beatPadHitKey(0, 'high'))!.dx).toBe(0);
    expect(map.get(beatPadHitKey(0, 'high'))!.width).toBe(idealHeadWidth(179 / PAD_SPACES));
    // Tick 12 staggers high+mid while keeping floor centred.
    expect(map.get(beatPadHitKey(12, 'mid'))!.dx).toBeLessThan(0);
    expect(map.get(beatPadHitKey(12, 'high'))!.dx).toBeGreaterThan(0);
    expect(map.get(beatPadHitKey(12, 'floor'))!.dx).toBe(0);

    // Dense 6-tuplet in side-kit keeps size spread within MAX_BEAT_WIDTH_RATIO.
    const sixTuplet: DrumHit[] = [
      hit('high', undefined, 0),
      hit('high', 'flam', 8),
      hit('mid', 'flam', 8),
      hit('snare', 'accent', 16),
      hit('kick', undefined, 40),
    ];
    const dense = layoutBeatPad(sixTuplet, 6, 162, 260);
    const widths = Array.from(dense.values(), (v) => v.width);
    expect(Math.max(...widths)).toBeLessThanOrEqual(
      Math.min(...widths) * MAX_BEAT_WIDTH_RATIO + 0.01,
    );
  });
});

describe('focusGraceShift', () => {
  const drag: DrumHit = { tick: 0, drum: 'snare', stroke: 'drag' };
  const shift = (hits: DrumHit[], width: number) =>
    focusGraceShift(layoutBeatPad(hits, 1, width, 220).values(), width);

  it('leaves stacks centred unless a grace would leave the pad', () => {
    expect(shift([hit('snare'), hit('hat', 'accent')], 60)).toBe(0);
    expect(shift([drag, hit('kick')], 400)).toBe(0);
  });

  it('moves a narrow stack just far enough for its grace', () => {
    const width = 120;
    const [layout] = layoutBeatPad([drag], 1, width, 220).values();
    const moved = shift([drag, hit('kick')], width);
    expect(moved).toBeGreaterThan(0);
    expect(width / 2 + moved - (47 * layout.width) / PAD_HEAD_VIEWBOX_WIDTH).toBeCloseTo(0);
  });
});

describe('beatPadMarkTransform', () => {
  // Leland outline bounds, as embedded in music-symbols.ts.
  const outline = {
    accent: { x: 7.24, top: -9.4, bottom: 0 },
    marcato: { x: 5.9, top: -5.06, bottom: 5.06 },
  };
  function markBox(h: DrumHit, placement: 'above' | 'left' | 'right') {
    const [x, y, scale] = beatPadMarkTransform(h, placement)
      .match(/-?[\d.]+/g)!
      .map(Number);
    const glyph = outline[h.mark as 'accent' | 'marcato'];
    return {
      left: x - glyph.x * scale,
      right: x + glyph.x * scale,
      top: y + glyph.top * scale,
      bottom: y + glyph.bottom * scale,
    };
  }

  it('keeps both marks clear of the head and inside the space the layout reserves', () => {
    for (const mark of ['accent', 'marcato'] as const) {
      const h = hit('open', mark);
      const head = glyphBox(hit('open'), 'none');
      for (const placement of ['above', 'left', 'right'] as const) {
        const box = markBox(h, placement);
        const reserved = glyphBox(h, placement);
        expect(box.left).toBeGreaterThanOrEqual(reserved.left - 0.05);
        expect(box.right).toBeLessThanOrEqual(reserved.right + 0.05);
        expect(box.top).toBeGreaterThanOrEqual(reserved.top - 0.05);
        if (placement === 'above') expect(box.bottom).toBeLessThan(head.top - 1);
        else {
          expect(Math.min(Math.abs(box.left), Math.abs(box.right))).toBeGreaterThan(head.right + 3);
          // Level with the head.
          expect(Math.abs(box.top + box.bottom) / 2).toBeLessThan(0.5);
        }
      }
    }
  });

  it('drops a beside mark below a bark, buzz or half-open sign on the same side', () => {
    for (const mark of ['accent', 'marcato'] as const) {
      expect(markBox({ ...hit('hat', mark), technique: 'bark' }, 'right').top).toBeGreaterThan(0);
      expect(markBox({ ...hit('snare', mark), stroke: 'buzz' }, 'right').top).toBeGreaterThan(-2);
      const half: DrumHit = { ...hit('hat', mark), technique: 'half-open' };
      expect(markBox(half, 'left').top).toBeGreaterThan(-2.4);
    }
  });
});

describe('mark placement', () => {
  const placements = (hits: DrumHit[], height = 280, width = 149) =>
    Object.fromEntries(
      layoutBeatPadTick(hits, height, width).map((item) => [item.hit.drum, item.accent]),
    );

  it('moves a marcato beside the head when the drum above is too close', () => {
    expect(placements([hit('crash', 'marcato'), hit('hat', 'marcato'), hit('snare')])).toEqual({
      crash: 'above',
      hat: 'right',
      snare: 'none',
    });
  });

  it('avoids the hit’s own grace and technique signs', () => {
    const beside = (extra: Partial<DrumHit>, drum: Drum = 'hat', upper: Drum = 'crash') =>
      placements([hit(upper), { ...hit(drum, 'marcato'), ...extra }], 314, 300)[drum];
    expect(beside({ stroke: 'flam' })).toBe('right');
    expect(beside({ technique: 'half-open' })).toBe('right');
    expect(beside({ technique: 'bark' })).toBe('left');
    expect(beside({ stroke: 'buzz' }, 'snare', 'mid')).toBe('left');
    // A staggered flam sits on the left, where its grace fills the outward side.
    const [, hat] = layoutBeatPadTick(
      [hit('crash'), { ...hit('hat', 'accent'), stroke: 'flam' }],
      179,
      122,
    );
    expect(hat.dx).toBeLessThan(0);
    expect(hat.accent).toBe('right');
  });

  it('keeps marks on the highest cymbals out of the status chip', () => {
    for (const height of [144, 172, 216, 280, 314]) {
      for (const drum of ['splash', 'crash2', 'crash', 'hat'] as const) {
        const [{ accent, width }] = layoutBeatPadTick([hit(drum, 'marcato')], height, 122);
        const top =
          ((KIT[drum].y + 1.75) * height) / PAD_SPACES +
          (glyphBox(hit(drum, 'marcato'), accent).top * width) / PAD_HEAD_VIEWBOX_WIDTH;
        expect(top, `${drum} at ${height}`).toBeGreaterThanOrEqual(-PAD_HEADROOM);
      }
    }
  });

  it('keeps a mark off the ledger line of a cymbal above it', () => {
    expect(placements([hit('splash'), hit('hat', 'marcato')]).hat).toBe('right');
  });
});

describe('focusHitCells', () => {
  const PAD = { width: 300, height: 280 };
  const cellsFor = (hits: DrumHit[], width = PAD.width, height = PAD.height) => {
    const layouts = [...layoutBeatPad(hits, 1, width, height).values()];
    const shift = focusGraceShift(layouts, width);
    const cells = focusHitCells(layouts, width, height, shift);
    const centres = layouts.map((l) => ({
      drum: l.hit.drum,
      x: width / 2 + l.dx + shift,
      y: ((KIT[l.hit.drum].y + 1.75) * height) / PAD_SPACES,
    }));
    return { cells, centres, shift };
  };
  type Cells = ReturnType<typeof focusHitCells>;
  /** Signed distance-like score: positive strictly inside every edge of a clockwise cell. */
  const inside = ({ points }: Cells[number], x: number, y: number) =>
    Math.min(
      ...points.map((p, i) => {
        const q = points[(i + 1) % points.length];
        return (q.x - p.x) * (y - p.y) - (q.y - p.y) * (x - p.x);
      }),
    );
  const hitAt = (cells: Cells, x: number, y: number) =>
    cells.filter((cell) => inside(cell, x, y) > 1e-6).map((cell) => cell.hit.drum);
  const bounds = ({ points }: Cells[number]) => ({
    left: Math.min(...points.map((p) => p.x)),
    right: Math.max(...points.map((p) => p.x)),
    top: Math.min(...points.map((p) => p.y)),
    bottom: Math.max(...points.map((p) => p.y)),
  });

  it('caps a lone note’s reach', () => {
    const { cells, centres } = cellsFor([hit('snare')], 700);
    const [{ x, y }] = centres;
    expect(bounds(cells[0])).toEqual({
      left: x - FOCUS_REACH_X,
      right: x + FOCUS_REACH_X,
      top: y - FOCUS_REACH_Y,
      bottom: y + FOCUS_REACH_Y,
    });
  });

  it('stays inside the pad, apart from the band above it', () => {
    const { cells } = cellsFor([hit('splash'), hit('pedal')], 120);
    const [splash, pedal] = cells.map(bounds);
    expect(splash).toMatchObject({ left: 0, right: 120, top: -FOCUS_REACH_ABOVE });
    expect(pedal.bottom).toBe(PAD.height);
  });

  it('splits a tight pair at the midpoint and leaves the outer sides open', () => {
    const { cells, centres } = cellsFor([
      hit('crash', 'marcato'),
      hit('hat', 'marcato'),
      hit('snare'),
    ]);
    const [crash, hat, snare] = cells.map(bounds);
    const [c, h, s] = centres;
    expect(crash.bottom).toBeCloseTo((c.y + h.y) / 2);
    expect(hat.top).toBeCloseTo((c.y + h.y) / 2);
    expect(hat.bottom).toBeCloseTo((h.y + s.y) / 2);
    expect(snare.top).toBeCloseTo((h.y + s.y) / 2);
    expect(crash.top).toBeCloseTo(Math.max(-FOCUS_REACH_ABOVE, c.y - FOCUS_REACH_Y));
    expect(snare.bottom).toBeCloseTo(s.y + FOCUS_REACH_Y);
  });

  it('gives every reachable point to exactly the nearest note', () => {
    const stacks: DrumHit[][] = [
      [hit('crash'), hit('hat'), hit('snare'), hit('kick')],
      // Staggered: these two share a line, so their targets meet on a vertical boundary.
      [hit('crash'), hit('china'), hit('hat')],
      [hit('high', 'ghost'), hit('mid', 'ghost'), hit('snare', 'ghost')],
      [hit('crash'), { ...hit('hat'), stroke: 'drag' }, hit('snare')],
    ];
    for (const stack of stacks) {
      for (const [width, height] of [
        [121, 216],
        [149, 280],
        [468, 288],
      ]) {
        const { cells, centres } = cellsFor(stack, width, height);
        const wrong: string[] = [];
        for (let x = 0.37; x < width; x += 3) {
          for (let y = 0.41 - FOCUS_REACH_ABOVE; y < height; y += 3) {
            const distances = centres.map((c) => Math.hypot(c.x - x, c.y - y));
            const least = Math.min(...distances);
            const nearest = centres[distances.indexOf(least)];
            // Points on the line between two notes belong to neither.
            if (distances.filter((d) => d - least < 0.01).length > 1) continue;
            const reachable =
              Math.abs(nearest.x - x) < FOCUS_REACH_X && Math.abs(nearest.y - y) < FOCUS_REACH_Y;
            const got = hitAt(cells, x, y).join();
            const due = reachable ? nearest.drum : '';
            if (got !== due) wrong.push(`${x},${y} goes to ${got || 'none'}, not ${due || 'none'}`);
          }
        }
        expect(wrong, `${width}×${height}`).toEqual([]);
      }
    }
  });

  it('moves with a stack shifted for its grace', () => {
    const { cells, centres, shift } = cellsFor(
      [{ ...hit('snare'), stroke: 'drag' }, hit('kick')],
      120,
    );
    expect(shift).toBeGreaterThan(0);
    for (const [i, cell] of cells.entries()) {
      expect(centres[i].x).toBeCloseTo(60 + shift);
      expect(bounds(cell).left).toBeCloseTo(Math.max(0, 60 + shift - FOCUS_REACH_X));
      expect(hitAt(cells, centres[i].x, centres[i].y)).toEqual([cell.hit.drum]);
    }
  });

  it('keeps a focused drag + marcato stack inside narrow pads without pushing the opposite note out', () => {
    const padWidth = 104;
    const padHeight = 160;
    const stack: DrumHit[] = [
      hit('crash', 'marcato'),
      { ...hit('hat', 'marcato'), stroke: 'drag' },
    ];
    const layout = layoutBeatPadTick(stack, padHeight, padWidth, MAX_HEAD_W, true);
    const shift = focusGraceShift(layout, padWidth);
    for (const item of layout) {
      const box = glyphBox(item.hit, item.accent, true);
      const scale = item.width / PAD_HEAD_VIEWBOX_WIDTH;
      const left = padWidth / 2 + item.dx + shift + box.left * scale;
      const right = padWidth / 2 + item.dx + shift + box.right * scale;
      expect(left).toBeGreaterThanOrEqual(0);
      expect(right).toBeLessThanOrEqual(padWidth);
    }
    const cells = focusHitCells(layout, padWidth, padHeight, shift);
    for (const [i, item] of layout.entries()) {
      const cx = padWidth / 2 + item.dx + shift;
      const cy = ((KIT[item.hit.drum].y + 1.75) * padHeight) / PAD_SPACES;
      expect(cx).toBeGreaterThan(0);
      expect(cx).toBeLessThan(padWidth);
      expect(hitAt(cells, cx, cy)).toEqual([cells[i].hit.drum]);
    }
  });

  it('moves highest-cymbal marks beside even in narrow 1/32 columns to clear the status chip', () => {
    const splash = layoutBeatPadTick([hit('splash', 'marcato')], 98, 32);
    expect(splash[0].accent).not.toBe('above');
    const crash2 = layoutBeatPadTick([hit('crash2', 'accent')], 110, 27);
    expect(crash2[0].accent).not.toBe('above');
  });

  it('reserves half-open footprint so staggered crash and half-open drag never collide', () => {
    const markedStack: DrumHit[] = [
      hit('crash'),
      { ...hit('hat', 'marcato'), technique: 'half-open' },
    ];
    const markedLayout = layoutBeatPadTick(markedStack, 140, 130);
    assertNoOverlap(markedLayout, 140, 130);

    // Unmarked half-open Hi-hat with drag stacked with Crash across 1/8, 1/16 and 1/32 first-step grids.
    const dragStack: DrumHit[] = [
      hit('crash'),
      { ...hit('hat'), stroke: 'drag', technique: 'half-open' },
    ];
    for (const [division, padWidth, padHeight] of [
      [2, 260, 140],
      [4, 260, 168],
      [8, 264, 124],
      [8, 248, 168],
    ] as const) {
      const colWidth = padWidth / division;
      const layout = [
        ...layoutBeatPad(dragStack, division, padWidth, padHeight, false, 0).values(),
      ];
      const crash = layout.find((l) => l.hit.drum === 'crash')!;
      const hat = layout.find((l) => l.hit.drum === 'hat')!;
      const scale = crash.width / PAD_HEAD_VIEWBOX_WIDTH;
      // Grace notes stay inside the left edge of the first column, and every notehead stays in its own step.
      expect(
        colWidth / 2 + hat.dx + glyphBox(hat.hit, hat.accent).left * scale,
      ).toBeGreaterThanOrEqual(-0.05);
      expect(Math.abs(crash.dx)).toBeLessThanOrEqual(colWidth / 2 + 0.05);
      expect(Math.abs(hat.dx)).toBeLessThanOrEqual(colWidth / 2 + 0.05);
      if (Math.abs(crash.dx - hat.dx) < 1) {
        // Centred on ultra-narrow 1/32 grids: half-open drops below the Hi-hat, clear of Crash.
        expect(hat.halfBelow).toBe(true);
      } else {
        // Staggered on wider grids: half-open stays clear of Crash's ledger line.
        const hatRight = hat.dx + glyphBox(hat.hit, hat.accent).right * scale;
        const crashLeft = crash.dx + glyphBox(crash.hit, crash.accent).left * scale;
        expect(crashLeft - hatRight).toBeGreaterThanOrEqual(MIN_H_GAP - 0.05);
      }
    }

    // Even a non-first-step dense chord on 1/32 keeps every notehead nearer its own step than the next.
    const denseStep = layoutBeatPadTick(
      [hit('crash'), { ...hit('hat', 'accent'), stroke: 'drag' }],
      168,
      31,
    );
    for (const item of denseStep) {
      expect(Math.abs(item.dx)).toBeLessThanOrEqual(31 / 2 + 0.05);
    }
  });

  it('caps combined span of staggered clusters and centred graces in narrow Focus pads', () => {
    const mixed: DrumHit[] = [
      hit('splash', 'marcato'),
      hit('crash2', 'marcato'),
      { ...hit('snare'), stroke: 'drag' },
    ];
    for (const padWidth of [104, 121]) {
      const layout = layoutBeatPadTick(mixed, 220, padWidth, MAX_HEAD_W, true);
      const shift = focusGraceShift(layout, padWidth);
      for (const item of layout) {
        const box = glyphBox(item.hit, item.accent, true);
        const scale = item.width / PAD_HEAD_VIEWBOX_WIDTH;
        const left = padWidth / 2 + item.dx + shift + box.left * scale;
        const right = padWidth / 2 + item.dx + shift + box.right * scale;
        expect(left).toBeGreaterThanOrEqual(-0.05);
        expect(right).toBeLessThanOrEqual(padWidth - COL_MARGIN + 0.05);
      }
    }
  });

  it('uses Focus width when checking highest-cymbal mark clearance above the pad', () => {
    const hitItem: DrumHit = { ...hit('crash2', 'marcato'), stroke: 'drag' };
    const [layout] = layoutBeatPadTick([hitItem], 320, 104, MAX_HEAD_W, true);
    expect(layout.accent).toBe('right');
  });
});
