import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const fullTitle = 'Feel Good Inc. (feat. David Jolicoeur, Kelvin Mercer & Vincent Mason)';
const fullArtist = 'Gorillaz & De La Soul';
const original = {
  id: 3129407,
  title: 'Feel Good Inc.',
  artist: 'Gorillaz',
  album: 'Demon Days',
  duration: 222,
  version: '',
  link: 'https://www.deezer.com/track/3129407',
  automatic: true,
  matchScore: 1,
  matchReason: 'Same core title · Original artist matches',
};

async function chart(page: Page, title = fullTitle, artist = fullArtist) {
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill(title);
  await page.getByLabel('Artist', { exact: true }).fill(artist);
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.locator('.editor-title-row h1')).toHaveText(title);
}
async function fakeMedia(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(HTMLMediaElement.prototype, 'currentSrc', {
      configurable: true,
      get() {
        return this.getAttribute('src') ?? '';
      },
    });
    Object.defineProperty(HTMLMediaElement.prototype, 'duration', {
      configurable: true,
      get() {
        return 30;
      },
    });
    Object.defineProperty(HTMLMediaElement.prototype, 'paused', {
      configurable: true,
      get() {
        return this.dataset.testPlaying !== 'true';
      },
    });
    Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
      configurable: true,
      get() {
        return Number(this.dataset.testTime ?? 0);
      },
      set(value) {
        this.dataset.testTime = String(value);
      },
    });
    HTMLMediaElement.prototype.load = function () {
      this.currentTime = 0;
    };
    HTMLMediaElement.prototype.pause = function () {
      this.dataset.testPlaying = 'false';
      this.dispatchEvent(new Event('pause'));
    };
    HTMLMediaElement.prototype.play = function () {
      this.dataset.testPlaying = 'true';
      this.dispatchEvent(new Event('loadedmetadata'));
      this.dispatchEvent(new Event('timeupdate'));
      return Promise.resolve();
    };
  });
}

test('a matched original is ready below the title without selection or autoplay; inline playback works', async ({
  page,
}) => {
  await fakeMedia(page);
  let mediaRequests = 0;
  await page.route('**/api/music?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('action') === 'preview-search')
      return route.fulfill({ json: { data: [original] } });
    mediaRequests++;
    return route.fulfill({
      json: {
        data: {
          url: `https://cdnt-preview.dzcdn.net/attempt-${mediaRequests}.mp3`,
          title: original.title,
          artist: original.artist,
          link: original.link,
        },
      },
    });
  });
  await chart(page);
  await expect(page.locator('.editor-song-heading .song-preview')).toBeVisible();
  const play = page.getByRole('button', { name: 'Play 30-second preview of Feel Good Inc.' });
  await expect(play).toBeEnabled();
  await expect(play).toHaveText('');
  const titleBox = await page.locator('.editor-title-text').boundingBox();
  const previewBox = await page.locator('.editor-song-heading .song-preview').boundingBox();
  expect(previewBox!.x).toBeGreaterThanOrEqual(titleBox!.x + titleBox!.width);
  const songHeading = await page.locator('.editor-song-heading').boundingBox();
  expect(previewBox!.y).toBeGreaterThanOrEqual(songHeading!.y);
  expect(previewBox!.y + previewBox!.height).toBeLessThanOrEqual(
    songHeading!.y + songHeading!.height,
  );
  expect(previewBox!.width).toBeLessThanOrEqual(320);
  expect(mediaRequests).toBe(0);
  await expect(page.locator('audio')).not.toHaveAttribute('src', /./);
  const a11y = await new AxeBuilder({ page })
    .exclude('nextjs-portal')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(a11y.violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) }))).toEqual(
    [],
  );
  await page.screenshot({ path: test.info().outputPath('inline-preview.png'), fullPage: true });
  await play.click();
  await expect(page.getByRole('button', { name: 'Pause song preview' })).toBeVisible();
  expect(mediaRequests).toBe(1);
  await page.locator('audio').evaluate((element) => {
    const audio = element as HTMLAudioElement;
    audio.currentTime = 12;
    audio.dispatchEvent(new Event('timeupdate'));
  });
  await expect(page.getByLabel('Preview playback position')).toHaveValue('12');
  await expect(page.locator('.preview-clock')).toHaveText('0:12 / 0:30');
  await page.getByRole('button', { name: 'Pause song preview' }).click();
  await page.getByLabel('Preview playback position').focus();
  await page.keyboard.press('Home');
  await expect(page.getByLabel('Preview playback position')).toHaveValue('0');
  await play.click();
  expect(mediaRequests).toBe(1); // Resume the loaded clip, do not fetch another URL.
  await page.locator('audio').evaluate((element) => {
    const audio = element as HTMLAudioElement;
    audio.currentTime = 31;
    audio.dispatchEvent(new Event('timeupdate'));
  });
  await expect(play).toBeVisible();
  await expect(page.locator('.preview-clock')).toHaveText('0:30 / 0:30');
  expect(
    await page.locator('audio').evaluate((element) => (element as HTMLAudioElement).paused),
  ).toBe(true);
  await play.click();
  await page.locator('audio').dispatchEvent('error');
  await expect(page.locator('.song-preview .error-text')).toContainText('expired');
  expect(mediaRequests).toBe(1); // No automatic media retries/playback.
  await play.click();
  await expect(page.locator('audio')).toHaveAttribute('src', /attempt-2\.mp3/);
  expect(mediaRequests).toBe(2);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
  await page.screenshot({
    path: test.info().outputPath('inline-preview-mobile.png'),
    fullPage: true,
  });
});

test('unavailable matches keep the inline controls and allow a corrected manual search', async ({
  page,
}) => {
  let mediaRequests = 0;
  await page.route('**/api/music?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('action') === 'preview') {
      mediaRequests++;
      return route.fulfill({ json: { data: {} } });
    }
    const matches =
      params.get('title') === 'Feel Good Inc.' && params.get('artist') === 'Gorillaz'
        ? [original]
        : [];
    return route.fulfill({ json: { data: matches } });
  });
  await chart(page);
  await expect(page.locator('.song-preview')).toContainText('No matching original preview');
  await expect(
    page.getByRole('button', { name: 'Play 30-second preview', exact: true }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Choose a different preview' }).click();
  await page.getByLabel('Preview search title').fill('Feel Good Inc.');
  await page.getByLabel('Preview search artist').fill('Gorillaz');
  await page.getByRole('button', { name: 'Search recordings' }).click();
  await page.locator('.preview-choice').click();
  await expect(
    page.getByRole('button', { name: 'Play 30-second preview of Feel Good Inc.' }),
  ).toBeEnabled();
  expect(mediaRequests).toBe(0);
  await expect(page.locator('.editor-title-row h1')).toHaveText(fullTitle); // Lookup corrections don't rewrite chart credits.
});

test('a late response for old metadata cannot replace the current song preview', async ({
  page,
}) => {
  let firstRequest: Route | undefined;
  await page.route('**/api/music?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('title') === 'First original') {
      firstRequest = route;
      return;
    }
    return route.fulfill({ json: { data: [{ ...original, id: 222, title: 'Second original' }] } });
  });
  await chart(page, 'First original', 'Example artist');
  await expect.poll(() => !!firstRequest).toBe(true);
  await page.getByRole('button', { name: 'Song details', exact: true }).click();
  await page.getByLabel('Title', { exact: true }).fill('Second original');
  await expect(
    page.getByRole('button', { name: 'Play 30-second preview of Second original' }),
  ).toBeEnabled();
  await firstRequest!
    .fulfill({ json: { data: [{ ...original, title: 'First original' }] } })
    .catch(() => {}); // Expected if the aborted request is already gone.
  await expect(page.locator('.song-preview-caption')).toContainText('Second original');
  await expect(page.locator('.song-preview-caption')).not.toContainText('First original');
  await expect(page.locator('audio')).not.toHaveAttribute('src', /./);
});
