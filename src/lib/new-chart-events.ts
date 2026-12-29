export const NEW_CHART = 'drumcharter:new-chart';
export const FIND_SONG = 'drumcharter:find-song';

export type FindSongDetail = {
  prioritizeSetlists?: boolean;
};

export function requestNewChart() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(NEW_CHART));
}

export function requestFindSong(detail?: FindSongDetail) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<FindSongDetail>(FIND_SONG, { detail }));
  }
}

export function quickInputHref(title = '', artist = '') {
  const params = new URLSearchParams();
  const cleanTitle = title.trim();
  const cleanArtist = artist.trim();
  if (cleanTitle) params.set('title', cleanTitle);
  if (cleanArtist) params.set('artist', cleanArtist);
  const query = params.toString();
  return query ? `/charts/new/quick?${query}` : '/charts/new/quick';
}
