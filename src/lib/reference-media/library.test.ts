import { describe, expect, it } from 'vitest';
import { createBackup, mergeBackup, parseBackup } from '../storage';
import { emptyLibrary, newChart, newSong, SongSchema, type Song } from '../model';
import { decodeShare, encodeShare } from '../share/codec';

function libraryWith(link?: Pick<Song, 'youtubeId' | 'youtubeOffset' | 'youtubeAnchor'>) {
  const library = emptyLibrary();
  const song = { ...newSong('Lanterns', 'The Fixtures'), ...link };
  library.songs.push(song);
  library.charts.push(newChart(song.id));
  return library;
}
const link = {
  youtubeId: 'aB3_dE-9xyZ',
  youtubeOffset: 12.4,
  youtubeAnchor: { id: 'known', section: 'chorus', bar: 1, beat: 1, time: 36.4 },
};

describe('the video link in the library', () => {
  it('is optional in schema v1, so songs from before it stay exactly as they were', () => {
    const old = libraryWith();
    const backup = createBackup(old);
    expect(backup.library.schemaVersion).toBe(1);
    const opened = parseBackup(JSON.stringify(backup));
    expect(opened.library.songs).toEqual(old.songs);
    expect('youtubeId' in opened.library.songs[0]).toBe(false);
  });

  it('comes through a backup, which knows nothing of audio files', () => {
    const text = JSON.stringify(createBackup(libraryWith(link)));
    expect(parseBackup(text).library.songs[0]).toMatchObject(link);
    expect(text).not.toMatch(/peaks|blob/i);
  });

  it('takes only something shaped like a video ID', () => {
    const song = newSong('Lanterns');
    expect(SongSchema.safeParse({ ...song, ...link }).success).toBe(true);
    expect(SongSchema.safeParse({ ...song, youtubeId: 'https://a.b/c' }).success).toBe(false);
  });

  it('is never a conflict on import: the link here stays, and a missing one is filled in', () => {
    const local = libraryWith(link);
    const incoming = structuredClone(local);
    incoming.songs[0].youtubeId = 'ZZZZZZZZZZZ';
    const kept = mergeBackup(local, createBackup(incoming));
    expect(kept.songs).toHaveLength(1);
    expect(kept.songs[0]).toMatchObject(link);

    local.charts[0].heardBeats = { known: { into: 24, beat: { section: 'b', bar: 2, beat: 1 } } };
    const bare = structuredClone(local);
    delete bare.charts[0].heardBeats;
    delete bare.songs[0].youtubeId;
    delete bare.songs[0].youtubeOffset;
    delete bare.songs[0].youtubeAnchor;
    const filled = mergeBackup(bare, createBackup(local));
    expect(filled.songs).toHaveLength(1);
    expect(filled.songs[0]).toMatchObject(link);
    // With what the chart calls its known beat.
    expect(filled.charts).toHaveLength(1);
    expect(filled.charts[0].heardBeats).toEqual(local.charts[0].heardBeats);
  });

  it('is not sent in a share link', async () => {
    const { songs, charts } = libraryWith(link);
    const read = await decodeShare(
      await encodeShare(
        { kind: 'chart', song: songs[0], chart: charts[0] },
        { lyrics: true, artwork: true },
      ),
    );
    expect(JSON.stringify(read)).not.toContain(link.youtubeId);
    expect(JSON.stringify(read)).not.toContain('youtube');
  });
});
