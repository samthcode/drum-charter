import { hasGrace, headOf, KIT, strokeOf, type Drum, type DrumHit } from './drums';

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
/** Staff spaces between the pad's top edge and the top stave line. */
const PAD_TOP = 1.75;
/** How far (CSS px) a mark may rise above the pad before it reaches the status chip. */
export const PAD_HEADROOM = 5;

/** Height (SVG units) of a mark above a notehead, measured from the notehead's centre. */
const MARK_RISE = 15.5;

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
  /** Where to draw the accent or marcato, if the hit has one. */
  accent: AccentPlacement;
  /** Put the half-open symbol beneath the head when an upper cymbal shares its centre line. */
  halfBelow?: boolean;
};

/** Ideal unconstrained SVG width for a BeatPad notehead at the given staff-space height. */
export function idealHeadWidth(spacePx: number): number {
  return Math.min(MAX_HEAD_W, Math.max(28, spacePx * 1.2));
}

/** SVG-unit bounding box around `(0, 0)` for a BeatPad hit and its articulation. */
export function glyphBox(hit: DrumHit, accent: AccentPlacement, focus = false): GlyphBox {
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
    const drag = strokeOf(hit) === 'drag';
    const ghostPad = hit.mark === 'ghost' ? 3 : 0;
    left = Math.min(left, focus ? (drag ? -47 : -36) : (drag ? -27 : -20) - ghostPad);
    top = Math.min(top, -13.2);
  }
  if (hit.technique === 'half-open') {
    if (!hasGrace(hit)) {
      left = Math.min(left, -15.5);
      top = Math.min(top, -10.5);
    } else if (accent !== 'right') {
      right = Math.max(right, 15.5);
      top = Math.min(top, -10.5);
    } else {
      bottom = Math.max(bottom, 14.5);
    }
  }
  if (hit.technique === 'bark') {
    right = Math.max(right, 15.5);
    top = Math.min(top, -8.5);
  }
  if (hit.stroke === 'buzz') {
    right = Math.max(right, 16);
    top = Math.min(top, -10);
  }
  if (hit.mark === 'accent' || hit.mark === 'marcato') {
    if (accent === 'above') {
      top = Math.min(top, -MARK_RISE);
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
  const width = Math.max(0, ((dyPx - MIN_V_GAP) * PAD_HEAD_VIEWBOX_WIDTH) / touch);
  if (lowerAccent !== 'above' || KIT[upper.drum].y >= -1) return width;
  // The highest cymbals hang a ledger line below them, which a mark above must also clear.
  const ledgerPx = (KIT[lower.drum].y + 1) * spacePx - MIN_V_GAP;
  return Math.max(0, Math.min(width, (ledgerPx * PAD_HEAD_VIEWBOX_WIDTH) / MARK_RISE));
}

/**
 * SVG transform for the accent or marcato on a BeatPad notehead. Both stay inside the space
 * `glyphBox` reserves. A beside mark sits level with the notehead, or just below the bark, buzz
 * or half-open sign when that shares its side.
 */
export function beatPadMarkTransform(hit: DrumHit, placement: AccentPlacement): string {
  const marcato = hit.mark === 'marcato';
  if (placement !== 'left' && placement !== 'right')
    return marcato ? 'translate(0 -11.7) scale(.75)' : 'translate(0 -8) scale(.8)';
  const x = marcato ? 14.4 : 14;
  let y = 0;
  if (placement === 'right') {
    if (hit.technique === 'bark') y = 4;
    else if (hit.stroke === 'buzz') y = 2;
  } else if (hit.technique === 'half-open') y = 2;
  // The marcato outline is centred on its origin. The accent's sits above its own.
  return `translate(${placement === 'left' ? -x : x} ${marcato ? y : y + 3}) scale(${marcato ? 0.64 : 0.58})`;
}

/** SVG transform for the half-open Hi-hat symbol, staying clear of graces and beside marks. */
export function beatPadHalfOpenTransform(
  hit: DrumHit,
  accent: AccentPlacement,
  below = false,
): string {
  if (below) return 'translate(0 10.5) scale(.62)';
  if (!hasGrace(hit)) return 'translate(-11 -6) scale(.64)';
  if (accent !== 'right') return 'translate(11 -6) scale(.64)';
  return 'translate(0 10.5) scale(.62)';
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
  focus = false,
  firstCol = false,
): BeatPadHitLayout[] {
  if (!tickHits.length) return [];

  const hits = [...tickHits].sort((a, b) => KIT[a.drum].y - KIT[b.drum].y);
  const m = hits.length;
  const spacePx = padHeight / PAD_SPACES;
  const baseW = Math.min(maxWidth, idealHeadWidth(spacePx));

  const halfColAvail = Math.max(0, colWidth / 2 - COL_MARGIN);
  const fullAvail = Math.max(0, colWidth - 2 * COL_MARGIN);

  function resolveAccents(sides: readonly number[]): AccentPlacement[] {
    const placements: AccentPlacement[] = [];
    let besideCount = 0;
    /** Clear of the grace, else outward if staggered, else clear of the hit's own signs. */
    const besidePlacement = (i: number): AccentPlacement => {
      const hit = hits[i];
      if (hasGrace(hit)) return 'right';
      if (sides[i]) return sides[i] < 0 ? 'left' : 'right';
      if (hit.technique === 'half-open') return 'right';
      if (hit.technique === 'bark' || hit.stroke === 'buzz') return 'left';
      return besideCount++ % 2 === 0 ? 'right' : 'left';
    };
    for (let i = 0; i < m; i++) {
      if (hits[i].mark !== 'accent' && hits[i].mark !== 'marcato') {
        placements.push('none');
        continue;
      }
      const besideColW = (halfColAvail * PAD_HEAD_VIEWBOX_WIDTH) / 18.2;
      if (i === 0) {
        // Status-chip clearance is a hard constraint for the highest cymbals, even on 1/32 grids.
        const aboveBox = glyphBox(hits[i], 'above', focus);
        const aboveColW =
          focus || sides[i] !== 0
            ? (fullAvail * PAD_HEAD_VIEWBOX_WIDTH) / (aboveBox.right - aboveBox.left)
            : (halfColAvail * PAD_HEAD_VIEWBOX_WIDTH) / Math.max(-aboveBox.left, aboveBox.right);
        const aboveW = Math.max(MIN_HEAD_W, Math.min(baseW, aboveColW));
        const rise = (MARK_RISE * aboveW) / PAD_HEAD_VIEWBOX_WIDTH;
        const room = (KIT[hits[i].drum].y + PAD_TOP) * spacePx + PAD_HEADROOM;
        placements.push(rise <= room ? 'above' : besidePlacement(i));
        continue;
      }
      // Keep the accent above the notehead when it fits at least as large as a
      // beside accent without causing a vertical conflict; otherwise move it
      // beside the notehead (outward if staggered) so an accent never forces
      // unnecessary staggering.
      const aboveVertW = pairMaxWidth(hits[i - 1], placements[i - 1], hits[i], 'above', spacePx);
      const aboveBox = glyphBox(hits[i], 'above', focus);
      const aboveColW = focus
        ? (fullAvail * PAD_HEAD_VIEWBOX_WIDTH) / (aboveBox.right - aboveBox.left)
        : (halfColAvail * PAD_HEAD_VIEWBOX_WIDTH) / Math.max(-aboveBox.left, aboveBox.right);
      const aboveAllowed = Math.min(baseW, aboveVertW, aboveColW);

      const besideVertW = pairMaxWidth(hits[i - 1], placements[i - 1], hits[i], 'right', spacePx);
      const besideAllowed = Math.min(baseW, besideVertW, besideColW);

      if (aboveVertW >= MIN_CENTRE_W && aboveAllowed >= besideAllowed) {
        placements.push('above');
      } else {
        placements.push(besidePlacement(i));
      }
    }
    return placements;
  }

  function finish(dxs: number[], width: number, accents: readonly AccentPlacement[]) {
    if (focus) {
      const scale = width / PAD_HEAD_VIEWBOX_WIDTH;
      let minEdge = Infinity;
      let maxEdge = -Infinity;
      for (let i = 0; i < m; i++) {
        const box = glyphBox(hits[i], accents[i], true);
        minEdge = Math.min(minEdge, dxs[i] + box.left * scale);
        maxEdge = Math.max(maxEdge, dxs[i] + box.right * scale);
      }
      let stackShift = 0;
      if (maxEdge > halfColAvail) stackShift = halfColAvail - maxEdge;
      else if (minEdge < -halfColAvail && !hits.some(hasGrace))
        stackShift = -halfColAvail - minEdge;
      if (stackShift) {
        for (let i = 0; i < m; i++) dxs[i] += stackShift;
      }
    }
    return hits.map((hit, i) => {
      const halfBelow =
        hit.technique === 'half-open' &&
        hits.some(
          (other, j) =>
            j !== i &&
            Math.abs(dxs[j] - dxs[i]) < 1 &&
            KIT[other.drum].y < KIT[hit.drum].y &&
            KIT[hit.drum].y - KIT[other.drum].y <= 1,
        );
      return halfBelow
        ? { hit, dx: dxs[i], width, accent: accents[i], halfBelow }
        : { hit, dx: dxs[i], width, accent: accents[i] };
    });
  }

  // 1. Evaluate keeping every hit on the centre line.
  const zeroSides = new Array<number>(m).fill(0);
  const centreAccents = resolveAccents(zeroSides);
  let centreVertW = baseW;
  for (let i = 0; i < m - 1; i++) {
    centreVertW = Math.min(
      centreVertW,
      pairMaxWidth(hits[i], centreAccents[i], hits[i + 1], centreAccents[i + 1], spacePx),
    );
  }
  let centreW = centreVertW;
  let centreMinLeft = 0;
  let centreMaxRight = 0;
  for (let i = 0; i < m; i++) {
    const box = glyphBox(hits[i], centreAccents[i], focus);
    centreMinLeft = Math.min(centreMinLeft, box.left);
    centreMaxRight = Math.max(centreMaxRight, box.right);
    if (!focus) {
      const halfExt = Math.max(-box.left, box.right);
      centreW = Math.min(centreW, (halfColAvail * PAD_HEAD_VIEWBOX_WIDTH) / halfExt);
    }
  }
  if (focus && centreMaxRight - centreMinLeft > 0) {
    centreW = Math.min(
      centreW,
      (fullAvail * PAD_HEAD_VIEWBOX_WIDTH) / (centreMaxRight - centreMinLeft),
    );
  }

  const conflicts = Array.from(
    { length: Math.max(0, m - 1) },
    (_, i) =>
      pairMaxWidth(hits[i], centreAccents[i], hits[i + 1], centreAccents[i + 1], spacePx) <
      MIN_CENTRE_W,
  );

  if (!conflicts.some(Boolean)) {
    const width = Math.max(MIN_HEAD_W, centreW);
    return finish(new Array<number>(m).fill(0), width, centreAccents);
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
      const box = glyphBox(hits[idx], staggerAccents[idx], focus);
      if (sides[idx] === -1) minLeft = Math.min(minLeft, box.left);
      else maxRight = Math.max(maxRight, box.right);
    }
    for (let a = start; a <= end; a++) {
      for (let b = a + 1; b <= end; b++) {
        if (sides[a] === sides[b]) continue;
        const leftIdx = sides[a] === -1 ? a : b;
        const rightIdx = sides[a] === -1 ? b : a;
        const bL = glyphBox(hits[leftIdx], staggerAccents[leftIdx], focus);
        const bR = glyphBox(hits[rightIdx], staggerAccents[rightIdx], focus);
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
    const box = glyphBox(hits[i], staggerAccents[i], focus);
    const halfExt = Math.max(-box.left, box.right);
    staggerW = Math.min(
      staggerW,
      focus
        ? (fullAvail * PAD_HEAD_VIEWBOX_WIDTH) / (box.right - box.left)
        : (halfColAvail * PAD_HEAD_VIEWBOX_WIDTH) / halfExt,
    );
  }

  // In Focus, all clusters and centred hits share one horizontal shift, so cap their combined span.
  if (focus) {
    const leftTerms: Array<[number, number]> = clusterMetrics.map((c) => [
      c.maxInner / 2 + c.outerLeft,
      MIN_H_GAP / 2,
    ]);
    const rightTerms: Array<[number, number]> = clusterMetrics.map((c) => [
      c.maxInner / 2 + c.outerRight,
      MIN_H_GAP / 2,
    ]);
    for (let i = 0; i < m; i++) {
      if (sides[i] !== 0) continue;
      const box = glyphBox(hits[i], staggerAccents[i], true);
      leftTerms.push([-box.left, 0]);
      rightTerms.push([box.right, 0]);
    }
    for (const [uL, gL] of leftTerms) {
      for (const [uR, gR] of rightTerms) {
        if (uL + uR <= 0) continue;
        staggerW = Math.min(
          staggerW,
          (Math.max(0, fullAvail - gL - gR) * PAD_HEAD_VIEWBOX_WIDTH) / (uL + uR),
        );
      }
    }
  }

  // Only stagger if it gives a meaningful size gain over staying centred, or if centring at
  // MIN_HEAD_W would still overlap vertically.
  const centreOverlaps = centreVertW < MIN_HEAD_W;
  if (!centreOverlaps && staggerW <= centreW + MIN_STAGGER_GAIN) {
    const width = Math.max(MIN_HEAD_W, centreW);
    return finish(new Array<number>(m).fill(0), width, centreAccents);
  }

  const width = Math.max(MIN_HEAD_W, staggerW);
  const scale = width / PAD_HEAD_VIEWBOX_WIDTH;
  const dxs = new Array<number>(m).fill(0);

  for (const { start, end, outerLeft, outerRight, maxInner } of clusterMetrics) {
    const sep = maxInner * scale + MIN_H_GAP;
    let xL = -sep / 2;
    let xR = sep / 2;
    if (!focus) {
      const leftEdge = xL - outerLeft * scale;
      const rightEdge = xR + outerRight * scale;
      if (rightEdge - leftEdge > 2 * halfColAvail) {
        const shift = -(leftEdge + rightEdge) / 2;
        xL += shift;
        xR += shift;
      } else if (leftEdge < -halfColAvail) {
        const shift = -halfColAvail - leftEdge;
        xL += shift;
        xR += shift;
      } else if (rightEdge > halfColAvail) {
        const shift = halfColAvail - rightEdge;
        xL += shift;
        xR += shift;
      }
    }
    for (let idx = start; idx <= end; idx++) {
      dxs[idx] = sides[idx] === -1 ? xL : xR;
    }
  }

  // Never let staggering draw a notehead inside a neighbouring step's column on dense grids.
  if (!focus) {
    const firstShift = firstCol
      ? Math.max(
          0,
          -(colWidth / 2) -
            Math.min(
              ...hits.map(
                (hit, i) => dxs[i] + glyphBox(hit, staggerAccents[i], false).left * scale,
              ),
            ),
        )
      : 0;
    if (dxs.some((dx) => Math.abs(dx + firstShift) > colWidth / 2)) {
      const centredW = Math.max(MIN_HEAD_W, centreW);
      return finish(new Array<number>(m).fill(0), centredW, centreAccents);
    }
  }

  return finish(dxs, width, staggerAccents);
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
  focus = false,
  firstTick?: number,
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
    const firstCol = !focus && firstTick !== undefined && tick === firstTick;
    const layout = layoutBeatPadTick(group, padHeight, colWidth, MAX_HEAD_W, focus, firstCol);
    if (layout.length) minWidth = Math.min(minWidth, layout[0].width);
    perTick.push({ tick, group, layout });
  }
  const beatCap = Math.min(MAX_HEAD_W, minWidth * MAX_BEAT_WIDTH_RATIO);
  const result = new Map<string, BeatPadHitLayout>();
  for (const { tick, group, layout } of perTick) {
    const firstCol = !focus && firstTick !== undefined && tick === firstTick;
    const finalLayout =
      layout.length && layout[0].width > beatCap
        ? layoutBeatPadTick(group, padHeight, colWidth, beatCap, focus, firstCol)
        : layout;
    // Keep any first-step glyphs inside the pad's left edge by shifting the whole tick together.
    if (firstCol && finalLayout.length) {
      const scale = finalLayout[0].width / PAD_HEAD_VIEWBOX_WIDTH;
      const minLeft = Math.min(
        ...finalLayout.map((item) => item.dx + glyphBox(item.hit, item.accent, false).left * scale),
      );
      const shift = Math.max(0, -(colWidth / 2) - minLeft);
      if (shift) {
        for (let i = 0; i < finalLayout.length; i++) {
          finalLayout[i] = { ...finalLayout[i], dx: finalLayout[i].dx + shift };
        }
      }
    }
    for (const item of finalLayout) {
      result.set(beatPadHitKey(tick, item.hit.drum), item);
    }
  }
  return result;
}

/** How far to move a focused stack right (CSS px) so its graces clear the pad's left edge
 * without pushing the rightmost note or articulation past the pad's right edge. */
export function focusGraceShift(layouts: Iterable<BeatPadHitLayout>, padWidth: number): number {
  const halfAvail = Math.max(0, padWidth / 2 - COL_MARGIN);
  let needRight = 0;
  let maxRight = -Infinity;
  for (const { hit, dx, width, accent } of layouts) {
    const box = glyphBox(hit, accent, true);
    const scale = width / PAD_HEAD_VIEWBOX_WIDTH;
    maxRight = Math.max(maxRight, dx + box.right * scale);
    if (hasGrace(hit)) needRight = Math.max(needRight, -padWidth / 2 - (dx + box.left * scale));
  }
  if (needRight <= 0) return 0;
  const roomRight = Number.isFinite(maxRight) ? Math.max(0, halfAvail - maxRight) : halfAvail;
  return Math.min(needRight, roomRight);
}

export type FocusHitCell = {
  hit: DrumHit;
  /** Corners of the convex tap target, in pad pixels from the pad's top left. */
  points: Array<{ x: number; y: number }>;
};

/** How far (CSS px) a focused note's tap target reaches from its centre into open space. */
export const FOCUS_REACH_X = 72;
export const FOCUS_REACH_Y = 44;
/** Targets for the highest cymbals also use the status band above the pad. */
export const FOCUS_REACH_ABOVE = 22;

/**
 * Tap targets for a focused stack. Every point within reach belongs to the nearest notehead, so
 * neighbours meet halfway between their centres without a gap or an overlap. `shift` is the
 * stack's `focusGraceShift`.
 */
export function focusHitCells(
  layouts: Iterable<BeatPadHitLayout>,
  padWidth: number,
  padHeight: number,
  shift: number,
): FocusHitCell[] {
  const notes = Array.from(layouts, ({ hit, dx }) => ({
    hit,
    x: padWidth / 2 + dx + shift,
    y: ((KIT[hit.drum].y + PAD_TOP) * padHeight) / PAD_SPACES,
  }));
  return notes.map((note) => {
    const left = Math.max(0, note.x - FOCUS_REACH_X);
    const right = Math.min(padWidth, note.x + FOCUS_REACH_X);
    const top = Math.max(-FOCUS_REACH_ABOVE, note.y - FOCUS_REACH_Y);
    const bottom = Math.min(padHeight, note.y + FOCUS_REACH_Y);
    let points = [
      { x: left, y: top },
      { x: right, y: top },
      { x: right, y: bottom },
      { x: left, y: bottom },
    ];
    for (const other of notes) {
      if (other === note) continue;
      // Positive on the other note's side of the line halfway between the two centres.
      const beyond = (p: { x: number; y: number }) =>
        (p.x - (note.x + other.x) / 2) * (other.x - note.x) +
        (p.y - (note.y + other.y) / 2) * (other.y - note.y);
      points = points.flatMap((p, i) => {
        const q = points[(i + 1) % points.length];
        const a = beyond(p);
        const b = beyond(q);
        const kept = a <= 0 ? [p] : [];
        if (a * b < 0) {
          const t = a / (a - b);
          kept.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
        }
        return kept;
      });
    }
    return { hit: note.hit, points };
  });
}
