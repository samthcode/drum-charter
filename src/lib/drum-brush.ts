import {
  hasGrace,
  isCymbal,
  isFoot,
  KIT,
  slot,
  strokeOf,
  type Drum,
  type DrumBeat,
  type DrumHit,
} from './drums';

/** How a hit is played, apart from what is hit and when. The editor's brush holds the same four
 * choices, any of them unset, and gives them to each new hit that can take them. */
export type Brush = Pick<DrumHit, 'mark' | 'stroke' | 'technique' | 'hand'>;
type Property = keyof Brush;
const PROPERTIES: Property[] = ['mark', 'stroke', 'technique', 'hand'];

const CHOICES = [
  { id: 'accent', name: 'Accent', brush: { mark: 'accent' } },
  { id: 'ghost', name: 'Ghost', brush: { mark: 'ghost' } },
  { id: 'marcato', name: 'Marcato', brush: { mark: 'marcato' } },
  { id: 'flam', name: 'Flam', brush: { stroke: 'flam' } },
  { id: 'drag', name: 'Drag', brush: { stroke: 'drag' } },
  { id: 'buzz', name: 'Buzz', brush: { stroke: 'buzz' } },
  { id: 'cross-stick', name: 'Cross-stick', brush: { technique: 'cross-stick' } },
  { id: 'rimshot', name: 'Rimshot', brush: { technique: 'rimshot' } },
  { id: 'half-open', name: 'Half-open', brush: { technique: 'half-open' } },
  { id: 'bark', name: 'Bark', brush: { technique: 'bark' } },
  { id: 'choke', name: 'Choke', brush: { technique: 'choke' } },
  { id: 'splash', name: 'Foot splash', brush: { technique: 'splash' } },
  { id: 'left', name: 'Left hand', brush: { hand: 'L' } },
  { id: 'right', name: 'Right hand', brush: { hand: 'R' } },
] as const satisfies { id: string; name: string; brush: Brush }[];
export type BrushChoice = { id: (typeof CHOICES)[number]['id']; name: string; brush: Brush };
/** Everything a brush can hold, in the order the palette offers it. */
export const BRUSHES: readonly BrushChoice[] = CHOICES;

/** Which drums a choice suits, for the palette. The rest take the hit without it. */
export const BRUSH_DRUMS: Partial<Record<BrushChoice['id'], string>> = {
  buzz: 'Snare',
  'cross-stick': 'Snare',
  rimshot: 'Snare',
  'half-open': 'Hi-hat',
  bark: 'Hi-hat',
  choke: 'Cymbals',
  splash: 'Hat pedal',
};

const TECHNIQUES: Record<NonNullable<Brush['technique']>, (drum: Drum) => boolean> = {
  'cross-stick': (d) => d === 'snare',
  rimshot: (d) => d === 'snare',
  'half-open': (d) => slot(d) === 'hat',
  bark: (d) => slot(d) === 'hat',
  choke: isCymbal,
  splash: (d) => d === 'pedal',
};

/** Whether a drum can be played this way at all. */
export function suitsDrum(drum: Drum, { stroke, technique, hand }: Brush) {
  return (
    !(hand && isFoot(drum)) &&
    !(stroke === 'buzz' && drum !== 'snare') &&
    !(stroke === 'drag' && isFoot(drum)) &&
    !(technique && !TECHNIQUES[technique](drum))
  );
}
/** The part of a brush that a drum can take. */
export function brushFor(drum: Drum, brush: Brush): Brush {
  const own: Brush = {};
  for (const key of PROPERTIES)
    if (brush[key] && suitsDrum(drum, { [key]: brush[key] }))
      Object.assign(own, { [key]: brush[key] });
  return own;
}
export const hasBrush = (hit: DrumHit, brush: Brush) =>
  PROPERTIES.every(
    (key) => !brush[key] || (key === 'stroke' ? strokeOf(hit) : hit[key]) === brush[key],
  );

/** Give a hit part of a brush, dropping whatever cannot go with it. */
function dress(hit: DrumHit, brush: Brush): DrumHit {
  const next = { ...hit };
  if (next.mark === 'flam') {
    delete next.mark;
    next.stroke = 'flam';
  }
  Object.assign(next, brush);
  if (next.stroke === 'buzz' && next.technique) {
    if (brush.stroke) delete next.technique;
    else delete next.stroke;
  }
  if (!hasGrace(next)) delete next.graceFrom;
  return next;
}
/** Take a brush back off a hit. */
function undress(hit: DrumHit, brush: Brush): DrumHit {
  const next = dress(hit, {});
  for (const key of PROPERTIES) if (brush[key]) delete next[key];
  if (!hasGrace(next)) delete next.graceFrom;
  return next;
}
/** Whether another hand already plays graces into the same stroke. Two hands cannot both do so. */
const crowded = (hits: DrumHit[], hit: DrumHit) =>
  hasGrace(hit) &&
  hits.some(
    (h) =>
      h.tick === hit.tick &&
      slot(h.drum) !== slot(hit.drum) &&
      hasGrace(h) &&
      !isFoot(h.drum) &&
      !isFoot(hit.drum),
  );
export const sortHits = (hits: DrumHit[]) =>
  hits.sort((a, b) => a.tick - b.tick || KIT[a.drum].y - KIT[b.drum].y);

/** A tap with the brush. An empty place gets a new hit, a hit without the brush takes it on, and a
 * hit that has it already goes. Only mutate a private draft. */
export function paintHit(
  beat: Pick<DrumBeat, 'hits'>,
  { tick, drum }: { tick: number; drum: Drum },
  brush: Brush,
) {
  const own = brushFor(drum, brush);
  const index = beat.hits.findIndex((h) => h.tick === tick && slot(h.drum) === slot(drum));
  const old = beat.hits[index];
  if (old) beat.hits.splice(index, 1);
  const painted = Object.keys(own).length > 0;
  if (old?.drum === drum && (!painted || hasBrush(old, own))) return;
  const hit = dress(old?.drum === drum ? old : { tick, drum }, own);
  if (own.stroke && crowded(beat.hits, hit)) delete hit.stroke;
  beat.hits.push(hit);
  sortHits(beat.hits);
}

/** Give a brush to every hit that can take it, or take it off them all when they have it already.
 * Returns nothing when no hit can. `choose` says which of the beat's hits count. */
export function brushHits(
  layers: { hits: DrumHit[]; choose: (hit: DrumHit) => boolean }[],
  brush: Brush,
) {
  const suits = (hit: DrumHit) => Object.keys(brushFor(hit.drum, brush)).length > 0;
  const chosen = layers.flatMap(({ hits, choose }) => hits.filter((h) => choose(h) && suits(h)));
  if (!chosen.length) return;
  const off = chosen.every((h) => hasBrush(h, brushFor(h.drum, brush)));
  return layers.map(({ hits, choose }) => {
    let next = hits;
    for (const hit of hits) {
      if (!choose(hit) || !suits(hit)) continue;
      const own = brushFor(hit.drum, brush);
      const changed = off ? undress(hit, own) : dress(hit, own);
      if (off || !own.stroke || !crowded(next, changed))
        next = next.map((h) => (h === hit ? changed : h));
    }
    return next;
  });
}

/** Turn one choice of a brush on, or off when it is the one already chosen. */
export function toggleBrush(brush: Brush, choice: Brush): Brush {
  const next = { ...brush };
  for (const key of PROPERTIES) {
    if (!choice[key]) continue;
    if (next[key] === choice[key]) delete next[key];
    else Object.assign(next, { [key]: choice[key] });
  }
  // A buzz and a rim technique cannot be played as one.
  if (next.stroke === 'buzz' && next.technique) delete next[choice.stroke ? 'technique' : 'stroke'];
  return next;
}
/** The choices a brush holds, for its buttons and its name. */
export const brushChoices = (brush: Brush) =>
  BRUSHES.filter(({ brush: own }) =>
    PROPERTIES.some((key) => own[key] && own[key] === brush[key]),
  );
/** "Ghost drag", "Accent left hand". */
export const describeBrush = (brush: Brush) => {
  const names = brushChoices(brush).map((c) => c.name.toLowerCase());
  const text = names.join(' ');
  return text && text[0].toUpperCase() + text.slice(1);
};
