import { choose } from './select-helper';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { DEMO_LYRICS } from '../src/lib/demo';

test('recording search, explicit preview choices, LRCLIB import, and local-only project data', async ({
  page,
}) => {
  const previewRequests: string[] = [];
  const searchProviders: string[] = [];
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = function () {
      return Promise.resolve();
    };
  });
  const song = {
    id: 'provider-song',
    title: 'Original Provider Song',
    artist: 'Example Artist',
    album: 'Example album',
    duration: 200,
    provider: 'itunes',
    providerId: '42',
    sourceUrl: 'https://music.apple.com/us/song/example/42',
    artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/example/100x100bb.jpg',
    version: 'Studio',
    instrumental: false,
  };
  await page.route('https://is1-ssl.mzstatic.com/**', (route) =>
    route.fulfill({
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABAQAAAAA3bvkkAAAACklEQVQI12NoAAAAggCB3UNq9AAAAABJRU5ErkJggg==',
        'base64',
      ),
    }),
  );
  await page.route('**/api/music?**', (route) => {
    const query = new URL(route.request().url()).searchParams;
    const action = query.get('action');
    const data =
      action === 'search'
        ? [song]
        : action === 'lyrics'
          ? [
              {
                id: 1,
                title: song.title,
                artist: song.artist,
                album: song.album,
                duration: 200,
                instrumental: false,
                lyrics: DEMO_LYRICS,
                timedLyrics: '',
              },
              {
                id: 2,
                title: song.title,
                artist: song.artist,
                album: 'Alternate release',
                duration: 230,
                instrumental: false,
                lyrics: DEMO_LYRICS,
                timedLyrics: '',
              },
            ]
          : action === 'preview-search'
            ? [
                {
                  id: 123,
                  title: 'Studio preview',
                  artist: song.artist,
                  album: song.album,
                  duration: 200,
                  version: 'Studio',
                  link: 'https://www.deezer.com/track/123',
                },
                {
                  id: 124,
                  title: 'Reissue preview',
                  artist: song.artist,
                  album: 'Reissue album',
                  duration: 200,
                  version: 'Remaster',
                  link: 'https://www.deezer.com/track/124',
                },
              ]
            : {
                url: `https://cdnt-preview.dzcdn.net/test-${query.get('id')}.mp3`,
                title: `Preview ${query.get('id')}`,
                artist: song.artist,
                link: `https://www.deezer.com/track/${query.get('id')}`,
              };
    if (action === 'search') searchProviders.push(query.get('provider')!);
    if (action === 'preview') previewRequests.push(query.get('id')!);
    return route.fulfill({ json: { data } });
  });
  await page.goto('/search');
  await expect(page.getByRole('button', { name: 'Music source', exact: true })).toHaveText(
    'Apple song search',
  );
  await page.getByLabel('Song title or artist').fill(song.title);
  await page.getByRole('button', { name: 'Search songs', exact: true }).click();
  await expect(page.locator('.result-row')).toBeVisible();
  expect(searchProviders).toEqual(['itunes']);
  await expect(page.locator('.result-row .song-art img')).toHaveAttribute('src', song.artworkUrl);
  await page.locator('.result-row').click();
  await expect(page.locator('.lyric-selection-copy')).toContainText(song.title);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText('Alternate release')).toBeHidden();
  const versionMenu = page.getByText('Other versions', { exact: false });
  await versionMenu.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Alternate release')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Alternate release')).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'Confirm this recording' })).toBeVisible();
  await versionMenu.click();
  await page.locator('.lyric-menu-options button').filter({ hasText: 'Alternate release' }).click();
  await expect(page.locator('.lyric-selection-copy')).toContainText('Alternate release');
  await page.getByRole('checkbox', { name: /I wrote this text/ }).check();
  await page.getByText('Other versions', { exact: false }).click();
  await page.locator('.lyric-menu-options button').filter({ hasText: song.album }).click();
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.getByRole('checkbox', { name: /I wrote this text/ })).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Use this recording' })).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Play 30-second preview of Studio preview' }),
  ).toBeEnabled();
  expect(previewRequests).toEqual([]); // Automatic matching must not fetch/start audio.
  await page.getByRole('button', { name: 'Play 30-second preview of Studio preview' }).click();
  await expect(page.locator('audio')).toHaveAttribute('src', /test-123\.mp3/);
  await page.getByRole('button', { name: 'Choose a different preview' }).click();
  await page.locator('.preview-choice').filter({ hasText: 'Reissue preview' }).click();
  expect(previewRequests).toEqual(['123']); // Choosing a different release does not autoplay.
  await expect(page.locator('audio')).not.toHaveAttribute('src', /./);
  await page.getByRole('button', { name: 'Play 30-second preview of Reissue preview' }).click();
  await expect(page.locator('audio')).toHaveAttribute('src', /test-124\.mp3/);
  await expect(page.locator('audio')).toHaveCount(1);
  expect(previewRequests).toEqual(['123', '124']);
  await page.getByRole('checkbox', { name: /I wrote this text/ }).check();
  await page.getByRole('button', { name: 'Use this recording' }).click();
  await expect(page.locator('.editor-title-row h1')).toHaveText(song.title);
  await expect(page.locator('.editor-song-heading .song-art img')).toHaveAttribute(
    'src',
    song.artworkUrl,
  );
  await expect(page.locator('.slice-block')).toHaveCount(10);
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.editor-song-heading .song-art img')).toHaveAttribute(
    'src',
    song.artworkUrl,
  );
  const titleBox = await page.locator('.editor-title-text h1').boundingBox();
  const artistBox = await page.locator('.editor-title-text .eyebrow').boundingBox();
  expect(artistBox!.x).toBeGreaterThanOrEqual(titleBox!.x);
  expect(artistBox!.y).toBeGreaterThanOrEqual(titleBox!.y + titleBox!.height);
  await expect(page.locator('#chart-settings .song-preview')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Play 30-second preview of Reissue preview' }),
  ).toBeEnabled();
  await expect(page.locator('audio')).not.toHaveAttribute('src', /./);
  await page.getByRole('button', { name: 'Slice lyrics', exact: true }).click();
  await expect(page.locator('.slice-block')).toHaveCount(10);
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'Download project', exact: true }).click();
  const path = await (await download).path();
  const project = await readFile(path!, 'utf8');
  expect(project).toContain('LRCLIB');
  expect(project).not.toContain('.dzcdn.net');
  expect(project).not.toContain('previewUrl');
  expect(JSON.parse(project).library.songs[0].previewMatch.id).toBe(124);
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('button', { name: 'Play 30-second preview of Reissue preview' }),
  ).toBeEnabled();
});

test('uncertain and unavailable lyrics do not block creating a chart', async ({ page }) => {
  const song = {
    id: 'fallback-song',
    title: 'Test song',
    artist: 'Test artist',
    album: 'Album',
    duration: 200,
    provider: 'itunes',
    providerId: '123',
    sourceUrl: '',
    version: '',
    instrumental: false,
  };
  let failure = false;
  await page.route('**/api/music?**', (route) => {
    const action = new URL(route.request().url()).searchParams.get('action');
    if (action === 'lyrics' && failure)
      return route.fulfill({ status: 503, json: { error: 'Lyrics temporarily unavailable' } });
    return route.fulfill({
      json: {
        data:
          action === 'search'
            ? [song]
            : action === 'lyrics'
              ? [
                  {
                    id: 9,
                    title: 'Different song',
                    artist: 'Someone else',
                    album: '',
                    duration: 300,
                    instrumental: false,
                    lyrics: DEMO_LYRICS,
                    timedLyrics: '',
                  },
                ]
              : [],
      },
    });
  });
  await page.goto('/search');
  await page.getByLabel('Song title or artist').fill(song.title);
  await page.getByRole('button', { name: 'Search songs' }).click();
  await page.locator('.result-row').click();
  await expect(page.getByText('No confident match was found.', { exact: false })).toBeVisible();
  await expect(page.locator('.lyric-selection-copy')).toContainText('Different song');
  await page.getByRole('button', { name: 'Use this lyric version' }).click();
  await expect(page.getByRole('button', { name: 'Use this recording' })).toBeDisabled();
  await page.getByRole('button', { name: 'Continue without lyrics' }).click();
  await expect(page.getByRole('button', { name: 'Add lyrics', exact: true })).toBeVisible();
  await page.goto('/search');
  failure = true;
  await page.getByLabel('Song title or artist').fill(song.title);
  await page.getByRole('button', { name: 'Search songs' }).click();
  await page.locator('.result-row').click();
  await expect(page.locator('.recording-lyrics [role="alert"]')).toContainText(
    'Lyrics temporarily unavailable',
  );
  await page.getByRole('button', { name: 'Use this recording' }).click();
  await expect(page.getByRole('button', { name: 'Add lyrics', exact: true })).toBeVisible();
});

test('clipboard denial offers selectable plain-text fallback and print produces a PDF', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new Error('Denied')) },
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /Explore an original demo/ }).click();
  await page.getByRole('link', { name: 'Preview / Export' }).click();
  for (const width of [390, 768, 1024, 1280, 1600]) {
    await page.setViewportSize({ width, height: 844 });
    for (const paper of ['A4', 'Letter']) {
      await choose(page, 'Paper size', paper);
      await expect
        .poll(async () =>
          page.locator('.preview-scale-frame').evaluate((el, paper) => {
            const frame = el.getBoundingClientRect();
            const sheet = el.querySelector('.chart-paper')!.getBoundingClientRect();
            const footer = el.querySelector('.paper-footer')!.getBoundingClientRect();
            const naturalWidth = paper === 'A4' ? (210 * 96) / 25.4 : (215.9 * 96) / 25.4;
            const expectedWidth = Math.min(frame.width - 1, naturalWidth);
            return (
              Math.abs(sheet.width - expectedWidth) < 2 &&
              sheet.right <= frame.right + 0.5 &&
              sheet.left >= frame.left &&
              sheet.bottom <= frame.bottom + 1 &&
              footer.bottom <= frame.bottom
            );
          }, paper),
        )
        .toBe(true);
      const dimensions = await page.locator('.export-preview').evaluate((el) => ({
        scroll: el.scrollWidth,
        client: el.clientWidth,
      }));
      expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client + 1);
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await choose(page, 'Paper size', 'A4');
  await page.getByRole('button', { name: 'Copy plain text', exact: true }).click();
  await expect(page.getByLabel('Copy text manually')).toHaveValue(/Northbound/);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.sidebar')).toBeHidden();
  await expect(page.locator('.export-controls')).toBeHidden();
  await expect(page.locator('.chart-paper')).toBeVisible();
  const pdf = await page.pdf({
    path: test.info().outputPath('chart.pdf'),
    preferCSSPageSize: true,
    printBackground: true,
  });
  expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  expect(pdf.length).toBeGreaterThan(3000);
  await page.emulateMedia({ media: 'screen' });
  await choose(page, 'Paper size', 'Letter');
  await page.emulateMedia({ media: 'print' });
  const letter = await page.pdf({
    path: test.info().outputPath('chart-letter.pdf'),
    preferCSSPageSize: true,
    printBackground: true,
  });
  expect(letter.subarray(0, 4).toString()).toBe('%PDF');
});

test('core screens have no automated WCAG A/AA violations in light and dark', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();
  const check = async () => {
    const result = await new AxeBuilder({ page })
      .exclude('nextjs-portal')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(
      result.violations.map((v) => ({
        id: v.id,
        targets: v.nodes.map((n) => n.target),
        description: v.description,
      })),
    ).toEqual([]);
  };
  await check();
  await page.getByRole('button', { name: /Explore an original demo/ }).click();
  await expect(page.locator('.editor-title-row h1')).toHaveText('Northbound');
  await check();
  await page.getByRole('button', { name: /Theme:/ }).click();
  await page.getByRole('button', { name: /Theme:/ }).click();
  await check();
  await page.getByRole('link', { name: 'Preview / Export' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Preview & export' })).toBeVisible();
  await check();
});
