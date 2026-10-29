import { expect, test } from '@playwright/test';

// Opt-in network check: metadata/lyrics only, never downloads preview audio.
// Not part of deterministic CI; provider availability and quotas can change.
test('live provider metadata and preview URL smoke check', async ({ request }) => {
  test.skip(
    process.env.DRUMCHARTER_LIVE_TESTS !== '1',
    'Set DRUMCHARTER_LIVE_TESTS=1 to contact external providers.',
  );
  const search = await request.get('/api/music?action=search&q=Daft%20Punk');
  expect(search.status()).toBe(200);
  const songs = (await search.json()).data;
  expect(songs.length).toBeGreaterThan(0);
  expect(songs[0].provider).toBe('itunes');
  const lyrics = await request.get(
    '/api/music?' +
      new URLSearchParams({
        action: 'lyrics',
        title: 'Harder Better Faster Stronger',
        artist: 'Daft Punk',
      }),
  );
  expect(lyrics.status()).toBe(200);
  expect(Array.isArray((await lyrics.json()).data)).toBe(true);
  const matches = await request.get(
    '/api/music?' +
      new URLSearchParams({
        action: 'preview-search',
        title: 'Harder Better Faster Stronger',
        artist: 'Daft Punk',
      }),
  );
  expect(matches.status()).toBe(200);
  const choices = (await matches.json()).data;
  expect(choices.length).toBeGreaterThan(0);
  const preview = await request.get('/api/music?action=preview&id=' + choices[0].id);
  expect(preview.status()).toBe(200);
  expect((await preview.json()).data.url).toMatch(/^https:\/\/[^/]+\.dzcdn\.net\//);
});
