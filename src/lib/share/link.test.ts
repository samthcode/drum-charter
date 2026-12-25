import { describe, expect, it } from 'vitest';
import { newDrumSheet } from '../drums';
import { matchSource } from '../lyrics';
import { emptyLibrary, newChart, newSection, newSong, type Chart, type Song } from '../model';
import { parseLyrics } from '../sectioning';
import { dice } from '../test-dice';
import { decodeShare, type Sharing } from './codec';
import {
  LINK_LIMIT,
  makeShareLink,
  QR_LIMIT,
  shareChart,
  shareLyrics,
  shareMediaNote,
  shareSize,
  shareSongs,
  shareSummary,
} from './link';

const origin = 'https://drumcharter.example';
/** As long and as random as Apple's. */
function artworkUrl(n: number) {
  const { pick } = dice(n + 1000);
  const random = Array.from({ length: 48 }, () => pick([...'0123456789abcdef'])).join('');
  return `https://is1-ssl.mzstatic.com/image/thumb/Music/${random}/100x100bb.jpg`;
}

/** A song as a drummer charts it: sections, counts and a few notes. */
function charted(n: number): { song: Song; chart: Chart } {
  const { pick, upTo } = dice(n);
  const song = {
    ...newSong(`Song ${n}`, 'The Fixtures'),
    artworkUrl: artworkUrl(n),
    duration: 200,
  };
  const chart = newChart(song.id);
  chart.content.bpm = 90 + upTo(60);
  chart.content.sections = (
    ['intro', 'verse', 'chorus', 'verse', 'chorus', 'bridge', 'chorus', 'outro'] as const
  ).map((role) => ({
    ...newSection('', role),
    bars: pick([4, 8, 12, 16]),
    notes: pick(['', '', 'Hats closed', 'Ride bell', 'Build on the toms', 'Half time feel']),
  }));
  return { song, chart };
}
const setlist = (songs: number): Sharing => ({
  kind: 'setlist',
  name: 'Friday',
  notes: '',
  entries: Array.from({ length: songs }, (_, n) => ({ ...charted(n), note: '' })),
});
const words = Array.from({ length: 40 }, (_, i) => `Paper boats go by on line ${i}`).join('\n');

describe('what a link can be sent as', () => {
  it('follows its whole length', () => {
    expect(shareSize('x'.repeat(QR_LIMIT))).toBe('qr');
    expect(shareSize('x'.repeat(QR_LIMIT + 1))).toBe('link');
    expect(shareSize('x'.repeat(LINK_LIMIT))).toBe('link');
    expect(shareSize('x'.repeat(LINK_LIMIT + 1))).toBe('none');
  });

  it('is a QR code for a chart, a score and a short set', async () => {
    const sheet = newDrumSheet('12/8');
    sheet.bars[0][0].hits.push({ tick: 0, drum: 'kick' });
    for (const item of [
      { kind: 'chart', ...charted(1) },
      { kind: 'score', sheet },
      setlist(6),
    ] satisfies Sharing[])
      expect((await makeShareLink(item, { origin, lyrics: true })).size).toBe('qr');
  });

  it('is a link for a full set, and nothing for one far too long', async () => {
    const full = await makeShareLink(setlist(50), { origin, lyrics: true });
    expect(full.size).toBe('link');
    expect(await makeShareLink(setlist(300), { origin, lyrics: true })).toEqual({ size: 'none' });
  });

  it('gives up covers before it gives up a QR code', async () => {
    const small = await makeShareLink({ kind: 'chart', ...charted(1) }, { origin, lyrics: true });
    const larger = await makeShareLink(setlist(16), { origin, lyrics: true });
    if (small.size !== 'qr' || larger.size !== 'qr') throw new Error('Too long for a QR code.');
    const covers = async (url: string) => {
      const item = await decodeShare(url.split('#')[1]);
      return item.kind !== 'score' && item.charts.map(({ song }) => song.artworkUrl);
    };
    expect(await covers(small.url)).toEqual([artworkUrl(1)]);
    expect(await covers(larger.url)).toEqual(Array(16).fill(undefined));
  });

  it('can come down to a QR code without lyrics', async () => {
    const { song, chart } = charted(1);
    const { pick } = dice(7);
    chart.source = parseLyrics(
      Array.from({ length: 60 }, () =>
        Array.from({ length: 9 }, () => pick(words.split(/\s+/)) + pick([...'abcdefgh'])).join(' '),
      ).join('\n'),
    );
    const item = { kind: 'chart', song, chart } as const;
    expect((await makeShareLink(item, { origin, lyrics: true })).size).not.toBe('qr');
    expect((await makeShareLink(item, { origin, lyrics: false })).size).toBe('qr');
  });
});

describe('what a share sheet says', () => {
  const typed = () => {
    const { song, chart } = charted(1);
    chart.source = parseLyrics(words);
    return { song, chart };
  };
  const matched = () => {
    const { song, chart } = charted(2);
    chart.source = matchSource({
      id: 5,
      title: song.title,
      artist: song.artist,
      album: '',
      duration: 200,
      instrumental: false,
      lyrics: words,
      timedLyrics: '',
    });
    return { song, chart };
  };
  const set = (...songs: { song: Song; chart: Chart }[]): Sharing => ({
    kind: 'setlist',
    name: 'Friday',
    notes: '',
    entries: songs.map((entry) => ({ ...entry, note: '' })),
  });

  it('names whose lyrics they are', () => {
    expect(shareLyrics({ kind: 'score', sheet: newDrumSheet('4/4') }).kind).toBe('none');
    expect(shareLyrics(set(charted(1))).kind).toBe('none');
    expect(shareLyrics(set(typed(), charted(3))).kind).toBe('typed');
    expect(shareLyrics(set(matched())).kind).toBe('matched');
    expect(shareLyrics(set(matched(), typed())).kind).toBe('mixed');
  });

  it('offers to leave lyrics out only when that leaves something', () => {
    const { song, chart } = typed();
    expect(shareLyrics({ kind: 'chart', song, chart }).omittable).toBe(true);
    chart.content.sections = [];
    expect(shareLyrics({ kind: 'chart', song, chart }).omittable).toBe(false);
  });

  it('counts distinct archived versions that share a chartId', () => {
    const first = charted(1);
    const second = { song: first.song, chart: structuredClone(first.chart) };
    second.chart.source = parseLyrics(words);
    second.chart.content.sections[0].sheets = [newDrumSheet('4/4')];
    const item = set(first, second);
    expect(shareLyrics(item).kind).toBe('typed');
    expect(shareSummary(item)).toBe('Setlist · 2 songs · 1 groove');
  });

  it('sums up what is inside', () => {
    const { song, chart } = charted(1);
    chart.content.sections[2].sheets = [newDrumSheet('4/4')];
    const library = { ...emptyLibrary(), songs: [song], charts: [chart] };
    const { item, arrangement } = shareChart(library, chart, song);
    expect(shareSummary(item, arrangement)).toBe('Main chart · 8 sections · 1 groove');
    expect(shareSummary(set({ song, chart }, charted(2)))).toBe('Setlist · 2 songs · 1 groove');
    const sheet = newDrumSheet('12/8');
    sheet.expressions = [
      { at: { bar: 0, beat: 0, tick: 0 }, kind: 'tempo', bpm: 93, unit: 'quarter' },
    ];
    expect(shareSummary({ kind: 'score', sheet })).toBe('Drums · 1 bar · 12/8 · 93 BPM');
  });

  it('lists unique songs in a shared item', () => {
    expect(shareSongs({ kind: 'score', sheet: newDrumSheet('4/4') })).toEqual([]);
    const first = charted(1);
    const second = charted(2);
    expect(shareSongs({ kind: 'chart', ...first })).toEqual([first.song]);
    expect(
      shareSongs(set(first, second, { ...first, chart: structuredClone(first.chart) })),
    ).toEqual([first.song, second.song]);
  });

  it('notes local audio and YouTube links that stay behind', () => {
    expect(shareMediaNote({ kind: 'score', audio: 1, youtube: 1 }, 'qr')).toBe('');
    expect(shareMediaNote({ kind: 'chart', audio: 0, youtube: 0 }, 'qr')).toBe('');
    expect(shareMediaNote({ kind: 'chart', audio: 1, youtube: 0 }, 'qr')).toBe(
      'The audio file stays on this device.',
    );
    expect(shareMediaNote({ kind: 'chart', audio: 0, youtube: 1 }, 'link')).toBe(
      'The YouTube link stays on this device.',
    );
    expect(shareMediaNote({ kind: 'chart', audio: 1, youtube: 1 }, 'qr')).toBe(
      'The audio file and YouTube link stay on this device.',
    );
    // Backups still keep YouTube links, so only local audio is noted when too large for a link.
    expect(shareMediaNote({ kind: 'chart', audio: 0, youtube: 1 }, 'none')).toBe('');
    expect(shareMediaNote({ kind: 'chart', audio: 1, youtube: 1 }, 'none')).toBe(
      'The audio file isn’t included in backups.',
    );

    expect(shareMediaNote({ kind: 'setlist', audio: 0, youtube: 0 }, 'qr')).toBe('');
    expect(shareMediaNote({ kind: 'setlist', audio: 1, youtube: 0 }, 'qr')).toBe(
      '1 audio file stays on this device.',
    );
    expect(shareMediaNote({ kind: 'setlist', audio: 2, youtube: 0 }, 'link')).toBe(
      '2 audio files stay on this device.',
    );
    expect(shareMediaNote({ kind: 'setlist', audio: 0, youtube: 1 }, 'qr')).toBe(
      '1 YouTube link stays on this device.',
    );
    expect(shareMediaNote({ kind: 'setlist', audio: 0, youtube: 3 }, 'qr')).toBe(
      '3 YouTube links stay on this device.',
    );
    expect(shareMediaNote({ kind: 'setlist', audio: 1, youtube: 2 }, 'qr')).toBe(
      '1 audio file and 2 YouTube links stay on this device.',
    );
    expect(shareMediaNote({ kind: 'setlist', audio: 0, youtube: 2 }, 'none')).toBe('');
    expect(shareMediaNote({ kind: 'setlist', audio: 1, youtube: 2 }, 'none')).toBe(
      '1 audio file isn’t included in backups.',
    );
    expect(shareMediaNote({ kind: 'setlist', audio: 2, youtube: 0 }, 'none')).toBe(
      '2 audio files aren’t included in backups.',
    );
  });
});
