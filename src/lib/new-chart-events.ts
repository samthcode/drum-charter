export const NEW_CHART = 'drumcharter:new-chart';
export const FIND_SONG = 'drumcharter:find-song';

export function requestNewChart() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(NEW_CHART));
}
