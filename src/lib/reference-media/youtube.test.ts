import { describe, expect, it } from 'vitest';
import { newSong } from '../model-core';
import {
  parseStart,
  parseYouTube,
  youTubeFailure,
  youTubeSearches,
  youTubeWatchUrl,
} from './youtube';

const ID = 'aB3_dE-9xyZ';

describe('finding the video in what was pasted', () => {
  it.each([
    [ID],
    [`https://www.youtube.com/watch?v=${ID}`],
    [`http://youtube.com/watch?feature=shared&v=${ID}&list=PL123`],
    [`https://m.youtube.com/watch?v=${ID}`],
    [`https://music.youtube.com/watch?v=${ID}&si=abc`],
    [`https://youtu.be/${ID}?si=abc`],
    [`https://www.youtube.com/shorts/${ID}`],
    [`https://www.youtube.com/live/${ID}?feature=share`],
    [`https://www.youtube.com/embed/${ID}`],
    [`https://www.youtube-nocookie.com/embed/${ID}`],
    [`  youtube.com/watch?v=${ID}  `],
    [`youtu.be/${ID}`],
  ])('reads %s', (link) => expect(parseYouTube(link)).toEqual({ id: ID }));

  it.each([
    [`https://youtu.be/${ID}?t=90`, 90],
    [`https://www.youtube.com/watch?v=${ID}&t=1m30s`, 90],
    [`https://www.youtube.com/watch?v=${ID}&t=42s`, 42],
    [`https://www.youtube.com/watch?v=${ID}#t=1h2m3s`, 3723],
    [`https://www.youtube.com/embed/${ID}?start=15`, 15],
  ])('takes the start from %s', (link, start) =>
    expect(parseYouTube(link)).toEqual({ id: ID, start }),
  );

  it.each([
    [''],
    ['hello there'],
    ['short'],
    [`https://example.com/watch?v=${ID}`],
    [`https://youtube.com.example.com/watch?v=${ID}`],
    [`https://notyoutube.com/watch?v=${ID}`],
    ['https://www.youtube.com/watch?v=tooshort'],
    [`https://www.youtube.com/watch?v=${ID}extra`],
    ['https://www.youtube.com/@somebody'],
    ['https://www.youtube.com/playlist?list=PL1234567890'],
    [`javascript:alert("${ID}")`],
  ])('refuses %s', (link) => expect(parseYouTube(link)).toBeNull());

  it('ignores a start it can’t read, and one at the beginning', () => {
    for (const text of [null, '', '0', 'soon', '-4', '1x'])
      expect(parseStart(text)).toBeUndefined();
  });
});

describe('links back to YouTube', () => {
  it('opens the video from a moment', () => {
    expect(youTubeWatchUrl(ID)).toBe(`https://www.youtube.com/watch?v=${ID}`);
    expect(youTubeWatchUrl(ID, 12.7)).toBe(`https://www.youtube.com/watch?v=${ID}&t=12s`);
  });

  it('searches for the song, for covers and for drum cams', () => {
    const urls = youTubeSearches(newSong('Lanterns', 'The Fixtures')).map(
      ({ url }) => new URL(url),
    );
    expect(new Set(urls.map(String)).size).toBe(3);
    for (const url of urls) {
      expect(url.hostname).toBe('www.youtube.com');
      expect(url.search).toContain('Lanterns');
    }
  });

  it('has something to say about every error, and says when embedding is off', () => {
    expect(youTubeFailure(101)).toBe(youTubeFailure(150));
    const said = [2, 5, 100, 101].map(youTubeFailure);
    expect(new Set(said).size).toBe(4);
  });
});
