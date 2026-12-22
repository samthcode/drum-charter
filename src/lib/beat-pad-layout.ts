import { hasGrace, headOf, KIT, type Drum, type DrumHit } from './drums';

/**
 * Pure geometric layout for noteheads on the interactive BeatPad stave.
 *
 * All SVG noteheads share `viewBox="-11 -8 22 16"`, so 1 SVG unit equals
 * `widthPx / 22` CSS pixels. Vertical staff positions span 7 spaces
 * (`y ∈ [-1.75, +5.25]`), so 1 staff space equals `padHeight / 7` CSS pixels.
 *
 * Hits stay on the beat's dashed centre line at the largest comfortable size
 * whenever vertical clearance allows. Staggering is reserved strictly for local
 * clusters where keeping hits centred would either cause overlap or shrink
 * noteheads below `MIN_CENTRE_W` (for example, half-space pairs with flams or
 * ghost parentheses, or half-space pairs on compact/landscape viewports) — and
 * only when staggering actually lets the noteheads stay larger inside the
 * step column.
 */
export const PAD_HEAD_VIEWBOX_WIDTH = 22;
export const PAD_SPACES = 7;

/** Minimum visual breathing room (CSS px) between neighbouring glyphs. */
export const MIN_V_GAP = 2;
export const MIN_H_GAP = 1.5;
export const COL_MARGIN = 2.5;

/** Notehead SVG width bounds (CSS px). `MIN_HEAD_W` is a readability floor on
 * ultra-narrow columns (< ~38px with stacked marks) where keeping noteheads
 * legible takes precedence over strict zero overlap. */
export const MIN_HEAD_W = 16;
export const MIN_CENTRE_W = 22;
export const MAX_HEAD_W = 36;
/** Minimum width gain (CSS px) required before staggering a cluster. */
export const MIN_STAGGER_GAIN = 1;
/** Maximum ratio between the largest and smallest ticks in one beat. */
export const MAX_BEAT_WIDTH_RATIO = 1.4;

export type AccentPlacement = 'none' | 'above' | 'left' | 'right';

export type GlyphBox = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};

export type BeatPadHitLayout = {
  hit: DrumHit;
  /** Horizontal offset (CSS px) from the step's centre line. 0 means centred. */
  dx: number;
  /** SVG width (CSS px) for `viewBox="-11 -8 22 16"`. */
  width: number;
  /** Where to draw the accent mark, if `hit.mark === 'accent'`. */
  accent: AccentPlacement;
};

/** Ideal unconstrained SVG width for a BeatPad notehead at the given staff-space height. */
export function idealHeadWidth(spacePx: number): number {
  return Math.min(MAX_HEAD_W, Math.max(28, spacePx * 1.2));
}

/** SVG-unit bounding box around `(0, 0)` for a BeatPad hit and its articulation. */
export function glyphBox(hit: DrumHit, accent: AccentPlacement): GlyphBox {
  const head = headOf(hit);
  let left = KIT[hit.drum].y <= -1 ? -10 : -6.5;
  let right = KIT[hit.drum].y <= -1 ? 10 : 6.5;
  let top = head === 'open' ? -6.5 : -5.3;
  let bottom = head === 'open' ? 6.5 : 5.3;

  if (hit.mark === 'ghost') {
    left = Math.min(left, -11.2);
    right = Math.max(right, 11.2);
    top = Math.min(top, -7.7);
    bottom = Math.max(bottom, 7.7);
  }
  if (hasGrace(hit)) {
    left = Math.min(left, hit.stroke === 'drag' ? -24 : hit.stroke === 'flam' ? -17 : -13.1);
    top = Math.min(top, -13.2);
  }
  if (hit.mark === 'accent' || hit.mark === 'marcato') {
    if (accent === 'above') {
      top = Math.min(top, -15.5);
    } else if (accent === 'right') {
      right = Math.max(right, 18.2);
    } else if (accent === 'left') {
      left = Math.min(left, -18.2);
    }
  }
  return { left, right, top, bottom };
}

/**
 * Exact minimum centre-to-centre vertical distance (in SVG units) at which
 * `upper` and `lower` can sit on the same vertical line without their shapes
 * touching. Accounts for the angled oval of `black` heads and the V-notch of
 * `cross` heads against `open` and `black` heads.
 */
export function verticalTouchUnits(
  upper: DrumHit,
  upperAccent: AccentPlacement,
  lower: DrumHit,
  lowerAccent: AccentPlacement,
): number {
  if (
    upper.mark !== 'ghost' &&
    lower.mark !== 'ghost' &&
    !hasGrace(lower) &&
    lowerAccent !== 'above'
  ) {
    const uh = KIT[upper.drum].head;
    const lh = KIT[lower.drum].head;
    if (uh === 'black' && lh === 'black') return 10.1;
    if ((uh === 'cross' && lh === 'black') || (uh === 'black' && lh === 'cross')) return 9.0;
    if ((uh === 'open' && lh === 'cross') || (uh === 'cross' && lh === 'open')) return 9.5;
  }
  const upperBox = glyphBox(upper, upperAccent);
  const lowerBox = glyphBox(lower, lowerAccent);
  return upperBox.bottom - lowerBox.top;
}

function pairMaxWidth(
  upper: DrumHit,
  upperAccent: AccentPlacement,
  lower: DrumHit,
  lowerAccent: AccentPlacement,
  spacePx: number,
): number {
  const dyPx = (KIT[lower.drum].y - KIT[upper.drum].y) * spacePx;
  const touch = verticalTouchUnits(upper, upperAccent, lower, lowerAccent);
  return Math.max(0, ((dyPx - MIN_V_GAP) * PAD_HEAD_VIEWBOX_WIDTH) / touch);
}

/** SVG transform string for an accent mark on a BeatPad notehead. */
export function beatPadAccentTransform(accent: AccentPlacement): string {
  if (accent === 'right') return 'translate(14 3) scale(.58)';
  if (accent === 'left') return 'translate(-14 3) scale(.58)';
  return 'translate(0 -8) scale(.8)';
}

/**
 * Compute horizontal offsets, widths and accent placements for all hits on a
 * single subdivision tick of the BeatPad.
 */
export function layoutBeatPadTick(
  tickHits: readonly DrumHit[],
  padHeight: number,
  colWidth: number,
  maxWidth = MAX_HEAD_W,
): BeatPadHitLayout[] {
  if (!tickHits.length) return [];

  const hits = [...tickHits].sort((a, b) => KIT[a.drum].y - KIT[b.drum].y);
  const m = hits.length;
  const spacePx = padHeight / PAD_SPACES;
  const baseW = Math.min(maxWidth, idealHeadWidth(spacePx));

  const halfColAvail = Math.max(0, colWidth / 2 - COL_MARGIN);

  function resolveAccents(sides: readonly number[]): AccentPlacement[] {
    const placements: AccentPlacement[] = [];
    let besideCount = 0;
    for (let i = 0; i < m; i++) {
      if (hits[i].mark !== 'accent' && hits[i].mark !== 'marcato') {
        placements.push('none');
        continue;
      }
      if (i === 0) {
        placements.push('above');
        continue;
      }
      // Keep the accent above the notehead when it fits at least as large as a
      // beside accent without causing a vertical conflict; otherwise move it
      // beside the notehead (outward if staggered) so an accent never forces
      // unnecessary staggering.
      const aboveVertW = pairMaxWidth(hits[i - 1], placements[i - 1], hits[i], 'above', spacePx);
      const aboveBox = glyphBox(hits[i], 'above');
      const aboveColW =
        (halfColAvail * PAD_HEAD_VIEWBOX_WIDTH) / Math.max(-aboveBox.left, aboveBox.right);
      const aboveAllowed = Math.min(baseW, aboveVertW, aboveColW);

      const besideVertW = pairMaxWidth(hits[i - 1], placements[i - 1], hits[i], 'right', spacePx);
      const besideColW = (halfColAvail * PAD_HEAD_VIEWBOX_WIDTH) / 18.2;
      const besideAllowed = Math.min(baseW, besideVertW, besideColW);

      if (aboveVertW >= MIN_CENTRE_W && aboveAllowed >= besideAllowed) {
        placements.push('above');
      } else if (sides[i] === -1) {
        placements.push('left');
      } else if (sides[i] === 1) {
        placements.push('right');
      } else {
        placements.push(besideCount % 2 === 0 ? 'right' : 'left');
        besideCount++;
      }
    }
    return placements;
  }

  // 1. Evaluate keeping every hit on the centre line.
  const zeroSides = new Array<number>(m).fill(0);
  const centreAccents = resolveAccents(zeroSides);
  let centreW = baseW;
  for (let i = 0; i < m - 1; i++) {
    centreW = Math.min(
      centreW,
      pairMaxWidth(hits[i], centreAccents[i], hits[i + 1], centreAccents[i + 1], spacePx),
    );
  }
  for (let i = 0; i < m; i++) {
    const box = glyphBox(hits[i], centreAccents[i]);
    const halfExt = Math.max(-box.left, box.right);
    centreW = Math.min(centreW, (halfColAvail * PAD_HEAD_VIEWBOX_WIDTH) / halfExt);
  }

  const conflicts = Array.from(
    { length: Math.max(0, m - 1) },
    (_, i) =>
      pairMaxWidth(hits[i], centreAccents[i], hits[i + 1], centreAccents[i + 1], spacePx) <
      MIN_CENTRE_W,
  );

  if (!conflicts.some(Boolean)) {
    const width = Math.max(MIN_HEAD_W, centreW);
    return hits.map((hit, i) => ({ hit, dx: 0, width, accent: centreAccents[i] }));
  }

  // 2. Build local stagger clusters around conflicting pairs, absorbing adjacent
  // tight pairs (< baseW) so a staggered hit doesn't squeeze its immediate
  // half-space neighbour, while full-space neighbours stay centred.
  const inCluster = [...conflicts];
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (let i = 0; i < m - 1; i++) {
      if (inCluster[i]) continue;
      const touchesCluster = (i > 0 && inCluster[i - 1]) || (i + 1 < m - 1 && inCluster[i + 1]);
      if (
        touchesCluster &&
        pairMaxWidth(hits[i], centreAccents[i], hits[i + 1], centreAccents[i + 1], spacePx) < baseW
      ) {
        inCluster[i] = true;
        expanded = true;
      }
    }
  }

  const sides = new Array<number>(m).fill(0);
  const clusters: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < m - 1;) {
    if (!inCluster[i]) {
      i++;
      continue;
    }
    const start = i;
    while (i < m - 1 && inCluster[i]) i++;
    const end = i;

    // A flam's grace stem rises on its LEFT side. Prefer the parity that puts
    // lower flam hits on the LEFT (-1) so their grace stem clears the upper hit.
    const countRightLowerFlams = (startSide: -1 | 1) => {
      let count = 0;
      for (let idx = start + 1; idx <= end; idx++) {
        const side = (idx - start) % 2 === 0 ? startSide : -startSide;
        if (hasGrace(hits[idx]) && side === 1) count++;
      }
      return count;
    };
    const startSide: -1 | 1 = countRightLowerFlams(-1) <= countRightLowerFlams(1) ? -1 : 1;
    for (let idx = start; idx <= end; idx++) {
      sides[idx] = (idx - start) % 2 === 0 ? startSide : -startSide;
    }
    clusters.push({ start, end });
  }

  const staggerAccents = resolveAccents(sides);

  // 3. Compute the largest non-overlapping width for the staggered layout.
  let staggerW = baseW;
  for (let i = 0; i < m; i++) {
    for (let j = i + 1; j < m; j++) {
      if (sides[i] === sides[j] || sides[i] === 0 || sides[j] === 0) {
        staggerW = Math.min(
          staggerW,
          pairMaxWidth(hits[i], staggerAccents[i], hits[j], staggerAccents[j], spacePx),
        );
      }
    }
  }

  const clusterMetrics = clusters.map(({ start, end }) => {
    let minLeft = 0;
    let maxRight = 0;
    let maxInner = 0;
    for (let idx = start; idx <= end; idx++) {
      const box = glyphBox(hits[idx], staggerAccents[idx]);
      if (sides[idx] === -1) minLeft = Math.min(minLeft, box.left);
      else maxRight = Math.max(maxRight, box.right);
    }
    for (let a = start; a <= end; a++) {
      for (let b = a + 1; b <= end; b++) {
        if (sides[a] === sides[b]) continue;
        const leftIdx = sides[a] === -1 ? a : b;
        const rightIdx = sides[a] === -1 ? b : a;
        const bL = glyphBox(hits[leftIdx], staggerAccents[leftIdx]);
        const bR = glyphBox(hits[rightIdx], staggerAccents[rightIdx]);
        maxInner = Math.max(maxInner, bL.right - bR.left);
      }
    }
    const totalUnits = -minLeft + maxInner + maxRight;
    const availPx = Math.max(0, colWidth - 2 * COL_MARGIN - MIN_H_GAP);
    if (totalUnits > 0) {
      staggerW = Math.min(staggerW, (availPx * PAD_HEAD_VIEWBOX_WIDTH) / totalUnits);
    }
    return { start, end, outerLeft: -minLeft, outerRight: maxRight, maxInner };
  });

  for (let i = 0; i < m; i++) {
    if (sides[i] !== 0) continue;
    const box = glyphBox(hits[i], staggerAccents[i]);
    const halfExt = Math.max(-box.left, box.right);
    staggerW = Math.min(staggerW, (halfColAvail * PAD_HEAD_VIEWBOX_WIDTH) / halfExt);
  }

  // Only stagger if it gives a meaningful size gain over staying centred.
  if (staggerW <= centreW + MIN_STAGGER_GAIN) {
    const width = Math.max(MIN_HEAD_W, centreW);
    return hits.map((hit, i) => ({ hit, dx: 0, width, accent: centreAccents[i] }));
  }

  const width = Math.max(MIN_HEAD_W, staggerW);
  const scale = width / PAD_HEAD_VIEWBOX_WIDTH;
  const dxs = new Array<number>(m).fill(0);

  for (const { start, end, outerLeft, outerRight, maxInner } of clusterMetrics) {
    const sep = maxInner * scale + MIN_H_GAP;
    let xL = -sep / 2;
    let xR = sep / 2;
    const leftEdge = xL - outerLeft * scale;
    const rightEdge = xR + outerRight * scale;
    if (leftEdge < -halfColAvail) {
      const shift = -halfColAvail - leftEdge;
      xL += shift;
      xR += shift;
    } else if (rightEdge > halfColAvail) {
      const shift = halfColAvail - rightEdge;
      xL += shift;
      xR += shift;
    }
    for (let idx = start; idx <= end; idx++) {
      dxs[idx] = sides[idx] === -1 ? xL : xR;
    }
  }

  return hits.map((hit, i) => ({ hit, dx: dxs[i], width, accent: staggerAccents[i] }));
}

/** Key identifying a hit within a beat (`tick:drum`). */
export function beatPadHitKey(tick: number, drum: Drum): string {
  return `${tick}:${drum}`;
}

/** Compute layout for every hit across a beat, grouped by tick, capping
 * beat-wide size spread so dense steps never look like cue-size notes beside
 * sparse steps. */
export function layoutBeatPad(
  hits: readonly DrumHit[],
  division: number,
  padWidth: number,
  padHeight: number,
): Map<string, BeatPadHitLayout> {
  const byTick = new Map<number, DrumHit[]>();
  for (const hit of hits) {
    let group = byTick.get(hit.tick);
    if (!group) {
      group = [];
      byTick.set(hit.tick, group);
    }
    group.push(hit);
  }
  const colWidth = padWidth / Math.max(1, division);
  const perTick: Array<{ tick: number; group: DrumHit[]; layout: BeatPadHitLayout[] }> = [];
  let minWidth = Infinity;
  for (const [tick, group] of byTick) {
    const layout = layoutBeatPadTick(group, padHeight, colWidth);
    if (layout.length) minWidth = Math.min(minWidth, layout[0].width);
    perTick.push({ tick, group, layout });
  }
  const beatCap = Math.min(MAX_HEAD_W, minWidth * MAX_BEAT_WIDTH_RATIO);
  const result = new Map<string, BeatPadHitLayout>();
  for (const { tick, group, layout } of perTick) {
    const finalLayout =
      layout.length && layout[0].width > beatCap
        ? layoutBeatPadTick(group, padHeight, colWidth, beatCap)
        : layout;
    for (const item of finalLayout) {
      result.set(beatPadHitKey(tick, item.hit.drum), item);
    }
  }
  return result;
}

/** How far to move a focused stack right (CSS px) so its graces clear the pad's left edge.
 * The stack stays on the centre line whenever the graces already fit. */
export function focusGraceShift(layouts: Iterable<BeatPadHitLayout>, padWidth: number): number {
  let shift = 0;
  for (const { hit, dx, width } of layouts) {
    if (!hasGrace(hit)) continue;
    // Focused graces are drawn full size, 25 units left of the head.
    const reach = ((hit.stroke === 'drag' ? 47 : 36) * width) / PAD_HEAD_VIEWBOX_WIDTH;
    shift = Math.max(shift, reach - dx - padWidth / 2);
  }
  return shift;
}
