import type { DrumSheet } from './drums';
import type { PlaySession } from '@/components/use-score-player';

/** A score opened to play from. In a chart it is that chart's own copy. */
export type PlayRoute = { id: string; chartId?: string };

export const playPath = ({ id, chartId }: PlayRoute) =>
  chartId ? `/charts/${chartId}/scores/${id}/play` : `/sheet-music/${id}/play`;

/** The score a play address names, and the page to show behind it when nothing else is. */
export function parsePlayPath(path: string): (PlayRoute & { under: string }) | null {
  const chart = path.match(/^\/charts\/([\w-]+)\/scores\/([\w-]+)\/play$/);
  if (chart) return { chartId: chart[1], id: chart[2], under: `/charts/${chart[1]}/edit` };
  const score = path.match(/^\/sheet-music\/([\w-]+)\/play$/);
  return score && { id: score[1], under: '/sheet-music' };
}

/** A score and the chart's tempo there, in quarter notes a minute. */
export type PlaySource = { sheet: DrumSheet; tempo?: number };
/** The scores on show in the page. An unsaved draft is nowhere else, so whatever has one open
 * offers it here for as long as it does. */
const offers = new Map<string, PlaySource>();
export function offerToPlay(route: PlayRoute, source: PlaySource) {
  const path = playPath(route);
  offers.set(path, source);
  return () => {
    if (offers.get(path) === source) offers.delete(path);
  };
}
export const offeredToPlay = (path: string) => offers.get(path);

/** How the player stood in the page: where to begin, whether it was going, and what was chosen for
 * this score. That goes back to the page with anything changed since. */
export type PlayStart = {
  bar: number;
  playing: boolean;
  session: PlaySession;
  giveBack: (session: PlaySession) => void;
};
let start: PlayStart | null = null;
export const setPlayStart = (next: PlayStart | null) => void (start = next);
export const playStart = () => start;
