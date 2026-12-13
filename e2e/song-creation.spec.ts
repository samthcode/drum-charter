import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { SEARCH_DEBOUNCE_MS } from '../src/lib/music-api';
import { moreAction, openMoreOptions, switchSheetView } from './pill-helpers';

const song = {
  id: 'catalog-test',
  title: 'Morning Road',
  artist: 'Test Artist',
  album: 'Test Album',
  duration: 120,
  provider: 'itunes',
  providerId: '123',
  sourceUrl: '',
  version: '',
  instrumental: false,
  previewMatch: null,
};
const edition = {
  id: 1,
  title: 'Morning Road',
  artist: 'Test Artist',
  album: 'Test Album',
  duration: 120,
  instrumental: false,
  lyrics:
    '[Verse]\nMorning on the road\nCarry all the light\n[Chorus]\nBring the morning home\nKeep the fire bright',
  timedLyrics:
    '[00:02.00]Morning on the road\n[00:06.00]Carry all the light\n[00:10.00]Bring the morning home\n[00:14.00]Keep the fire bright',
};

test('new chart choices focus existing search and create a named chart with an optional artist', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
  await page.getByRole('button', { name: 'Search for a song', exact: true }).click();
  await expect(
    page.getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true }),
  ).toBeFocused();
  await page.getByRole('button', { name: 'New chart', exact: true }).last().click();
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByLabel('Song name').fill('Rehearsal idea');
  await page.getByLabel('Artist (optional)').fill('Our band');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Rehearsal idea', exact: true })).toBeVisible();
  await expect(page.locator('.sheet-meta')).toContainText('Our band');
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Rehearsal idea', exact: true })).toBeVisible();
});

test('search opens inside the Settings pill when triggered from New chart', async ({ page }) => {
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Open menu', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Menu', exact: true })
    .getByRole('button', { name: 'New chart', exact: true })
    .click();
  await page.getByRole('button', { name: 'Search for a song', exact: true }).click();
  await expect(
    page.getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true }),
  ).toBeFocused();
  await expect(page.locator('.revealed-song-search')).toHaveCount(0);
});

test('catalog creation arrives sectioned, hides timecodes, allows another title and restores original', async ({
  page,
}) => {
  const lyricQueries: string[] = [];
  await page.route('**/api/music?**', async (route) => {
    const query = new URL(route.request().url()).searchParams;
    const lyrics = query.get('action') === 'lyrics';
    if (lyrics) lyricQueries.push(query.get('title') ?? '');
    // Another title finds another edition: the one already in use would change nothing.
    const found = query.get('title') === 'Alternate title' ? alternate : edition;
    await route.fulfill({ json: { data: lyrics ? [found] : [song] } });
  });
  const alternate = {
    ...edition,
    id: 3,
    album: 'Alternate',
    lyrics: `${edition.lyrics}\nOne more morning`,
    timedLyrics: `${edition.timedLyrics}\n[00:18.00]One more morning`,
  };
  await page.goto('/');
  await page
    .getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true })
    .fill('Morning');
  await page.getByRole('button', { name: /Morning Road/ }).click();
  await expect(page.getByRole('heading', { name: 'Morning Road', exact: true })).toBeVisible();
  await expect(page.locator('.timeline-row')).toHaveCount(2);
  const downloadPromise = page.waitForEvent('download');
  await moreAction(page, 'Download project');
  const download = await downloadPromise;
  const backup = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(backup.schemaVersion).toBe(1);
  expect(backup.library.charts[0].source.lines.map((line: { time: number }) => line.time)).toEqual([
    2, 6, 10, 14,
  ]);
  expect(backup.library.charts[0].source.timing.raw).toBe(edition.timedLyrics);
  expect(backup.library.charts[0].source.raw).not.toContain('[00:');
  await switchSheetView(page, 'Lyrics');
  await expect(page.locator('.lyric-sheet')).toContainText('Morning on the road');
  await expect(page.locator('.lyric-sheet')).not.toContainText('[00:');
  await moreAction(page, 'Find lyrics');
  await page.getByLabel('Song title', { exact: true }).fill('Alternate title');
  await page.getByRole('option', { name: /Morning Road.*Test Artist/ }).click();
  await expect(page.getByRole('region', { name: 'Selected lyrics' })).not.toContainText('[00:');
  await expect(page.getByRole('checkbox', { name: /permission|synchronized/i })).toHaveCount(0);
  await page.getByRole('button', { name: 'Use these lyrics' }).click();
  expect(lyricQueries.at(-1)).toBe('Alternate title');
  await moreAction(page, 'Edit lyrics');
  const editLyrics = page.getByRole('dialog', { name: 'Edit lyrics', exact: true });
  await editLyrics.getByRole('textbox', { name: 'Song lyrics', exact: true }).fill('Changed words');
  await editLyrics.getByRole('button', { name: 'Save lyrics', exact: true }).click();
  const moreDialog = await openMoreOptions(page);
  await expect(moreDialog.getByRole('button', { name: 'Revert to original' })).toHaveCount(0);
  await moreDialog.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(moreDialog.getByRole('button', { name: 'Revert to original' })).toHaveCount(0);
  await moreDialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('.lyric-sheet')).toContainText('Morning on the road');
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.lyric-sheet')).toContainText('Morning on the road');
});

test('catalog creation leaves sections to the chart when Find sections is Never', async ({
  page,
}) => {
  await page.route('**/api/music?**', async (route) => {
    const lyrics = new URL(route.request().url()).searchParams.get('action') === 'lyrics';
    await route.fulfill({ json: { data: lyrics ? [edition] : [song] } });
  });
  await page.addInitScript(() => {
    localStorage.setItem('drumcharter:prefs:v1', JSON.stringify({ autoDetectLyrics: 'manual' }));
  });
  await page.goto('/');
  await page
    .getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true })
    .fill('Morning');
  await page.getByRole('button', { name: /Morning Road/ }).click();
  await expect(page.getByRole('heading', { name: 'Morning Road', exact: true })).toBeVisible();
  await expect(page.locator('.lyric-sheet')).toContainText('Morning on the road');
  await expect(page.locator('.timeline-row')).toHaveCount(0);
});

test('catalog creation waits for Auto-detect when Find sections is Ask', async ({ page }) => {
  await page.route('**/api/music?**', async (route) => {
    const lyrics = new URL(route.request().url()).searchParams.get('action') === 'lyrics';
    await route.fulfill({ json: { data: lyrics ? [edition] : [song] } });
  });
  await page.addInitScript(() => {
    localStorage.setItem('drumcharter:prefs:v1', JSON.stringify({ autoDetectLyrics: 'chip' }));
  });
  await page.goto('/');
  await page
    .getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true })
    .fill('Morning');
  await page.getByRole('button', { name: /Morning Road/ }).click();
  await expect(page.locator('.lyric-sheet')).toContainText('Morning on the road');
  await expect(page.locator('.timeline-row')).toHaveCount(0);
  await page.getByRole('button', { name: 'Auto-detect sections', exact: true }).click();
  await expect(page.locator('.timeline-row')).toHaveCount(2);
  await expect(page.locator('.timeline-row button').first()).toBeFocused();
});

test('a song cued under Ask is sectioned once Find sections is Automatically, keeping its cues', async ({
  page,
}) => {
  await page.route('**/api/music?**', async (route) => {
    const lyrics = new URL(route.request().url()).searchParams.get('action') === 'lyrics';
    await route.fulfill({ json: { data: lyrics ? [edition] : [song] } });
  });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('prefs-set')) {
      sessionStorage.setItem('prefs-set', '1');
      localStorage.setItem('drumcharter:prefs:v1', JSON.stringify({ autoDetectLyrics: 'chip' }));
    }
  });
  await page.goto('/');
  await page
    .getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true })
    .fill('Morning');
  await page.getByRole('button', { name: /Morning Road/ }).click();
  await expect(page.locator('.lyric-sheet')).toContainText('Morning on the road');
  await page.getByRole('button', { name: 'Edit cues', exact: true }).click();
  await page
    .getByRole('button', { name: 'Add cue to line 1: Morning on the road', exact: true })
    .click();
  const cueSheet = page.getByRole('dialog', { name: 'Add lyric cue', exact: true });
  await cueSheet.getByLabel('Cue note').fill('Rim click on 4');
  await cueSheet.getByRole('button', { name: 'Add cue', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();

  await page.evaluate(() =>
    localStorage.setItem('drumcharter:prefs:v1', JSON.stringify({ autoDetectLyrics: 'auto' })),
  );
  await page.reload();
  // Detected sections, not a leftover placeholder, and the written cue stays.
  await expect(page.locator('.timeline-row')).toHaveCount(2);
  await switchSheetView(page, 'Lyrics');
  await expect(page.locator('.lyric-sheet')).toContainText('Rim click on 4');
});

test('a provider failure still opens a usable chart with lyric search available', async ({
  page,
}) => {
  await page.route('**/api/music?**', (route) =>
    new URL(route.request().url()).searchParams.get('action') === 'lyrics'
      ? route.fulfill({ status: 503, json: { error: 'Provider unavailable' } })
      : route.fulfill({ json: { data: [song] } }),
  );
  await page.goto('/');
  await page
    .getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true })
    .fill('Morning');
  await page.getByRole('button', { name: /Morning Road/ }).click();
  await expect(page.getByRole('heading', { name: 'Morning Road', exact: true })).toBeVisible();
  await moreAction(page, 'Find lyrics');
  await expect(page.getByRole('dialog', { name: 'Choose lyrics', exact: true })).toBeVisible();
});

for (const path of ['/', '/settings', 'chart']) {
  test(`search handoff focuses within the tap on ${path}`, async ({ page }) => {
    await page.goto(path === 'chart' ? '/' : path);
    if (path === 'chart') {
      await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
      await page.getByRole('button', { name: 'Start from scratch' }).click();
      await page.getByLabel('Song name').fill('Focus test');
      await page.getByRole('button', { name: 'Create chart', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Focus test', exact: true })).toBeVisible();
    }
    await page.evaluate(() => {
      const state = { clicking: false, focusDuringClick: false };
      Object.assign(window, { searchFocusCheck: state });
      document.addEventListener(
        'click',
        () => {
          state.clicking = true;
          setTimeout(() => {
            state.clicking = false;
          }, 0);
        },
        true,
      );
      const focus = HTMLInputElement.prototype.focus;
      HTMLInputElement.prototype.focus = function (...args) {
        if (this.getAttribute('aria-label') === 'Search songs, setlists or create')
          state.focusDuringClick = state.clicking;
        focus.apply(this, args);
      };
    });
    if (path === '/') {
      await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
    } else {
      await page.getByRole('button', { name: 'Open menu', exact: true }).click();
      await page
        .getByRole('dialog', { name: 'Menu', exact: true })
        .getByRole('button', { name: 'New chart', exact: true })
        .click();
    }
    await page.getByRole('button', { name: 'Search for a song', exact: true }).click();
    await expect(
      page.getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true }),
    ).toBeFocused();
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { searchFocusCheck: { focusDuringClick: boolean } })
            .searchFocusCheck.focusDuringClick,
      ),
    ).toBe(true);
    await page
      .getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true })
      .pressSequentially('Morning', { delay: 30 });
    await expect(
      page.getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true }),
    ).toHaveValue('Morning');
  });
}

test('lyric searches automatically wait for a typing pause and cancel when closed', async ({
  page,
}) => {
  const queries: string[] = [];
  await page.route('**/api/music?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('action') === 'lyrics') queries.push(params.get('title') ?? '');
    return route.fulfill({ json: { data: [edition] } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByLabel('Song name').fill('Morning Road');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await moreAction(page, 'Find lyrics');
  await expect(page.getByRole('option', { name: /Morning Road/ })).toBeVisible();
  await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2030-01-01T00:01:00Z'));
  queries.length = 0;
  const title = page.getByLabel('Song title', { exact: true });
  for (const value of ['Alternative', 'Alternative ti', 'Alternative title']) {
    await title.fill(value);
    await page.clock.runFor(SEARCH_DEBOUNCE_MS - 50);
  }
  expect(queries).toEqual([]);
  await page.clock.runFor(50);
  await expect.poll(() => queries).toEqual(['Alternative title']);
  await title.fill('Never send this');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Choose lyrics' })).not.toBeVisible();
  await page.clock.runFor(SEARCH_DEBOUNCE_MS);
  expect(queries).toEqual(['Alternative title']);
});

test('chart pill search opens deliberately on click and closes on Escape', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByLabel('Song name').fill('Hover test');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  const search = page.getByRole('searchbox', {
    name: 'Search songs, setlists or create',
    exact: true,
  });
  await page.getByRole('button', { name: /Show preview and tap tempo/ }).hover();
  await expect(search).toHaveCount(0);
  await page.getByRole('button', { name: 'Search songs', exact: true }).click();
  await expect(search).toBeVisible();
  await expect(search).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show lyrics', exact: true })).toBeVisible();
});

test('command picker browses editions by keyboard, previews lyrics and changes artist', async ({
  page,
}) => {
  const queries: string[] = [];
  const live = {
    ...edition,
    id: 2,
    album: 'Live recording',
    lyrics: 'A different original line',
    timedLyrics: '[00:04.00]A different original line',
  };
  await page.route('**/api/music?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('action') === 'lyrics') queries.push(params.get('artist') ?? '');
    return route.fulfill({
      json: { data: params.get('action') === 'lyrics' ? [edition, live] : [song] },
    });
  });
  await page.goto('/');
  await page
    .getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true })
    .fill('Morning');
  await page.getByRole('button', { name: /Morning Road/ }).click();
  await moreAction(page, 'Find lyrics');
  const query = page.getByRole('combobox', { name: 'Song title' });
  await expect(query).toBeFocused();
  const options = page.getByRole('option');
  await expect(options).toHaveCount(2);
  await query.press('ArrowDown');
  await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true');
  await query.press('ArrowDown');
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(query).toHaveAttribute(
    'aria-activedescendant',
    (await options.nth(1).getAttribute('id'))!,
  );
  await query.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Choose lyrics' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Selected lyrics' })).toHaveText(
    'A different original line',
  );
  await page.getByRole('button', { name: 'Edit lyrics', exact: true }).click();
  await page.getByLabel('Lyrics / outline', { exact: true }).fill('Edited original words');
  await page.getByRole('button', { name: 'Done editing', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Selected lyrics' })).toHaveText(
    'Edited original words',
  );
  await page.getByRole('button', { name: 'Change artist', exact: true }).click();
  const artist = page.getByRole('textbox', { name: 'Artist', exact: true });
  await expect(artist).toBeFocused();
  await artist.fill('Another artist');
  await artist.press('Enter');
  await expect(query).toBeFocused();
  await expect.poll(() => queries.at(-1)).toBe('Another artist');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
});

test('command picker supports manual lyrics when no edition is found', async ({ page }) => {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByLabel('Song name').fill('Manual lyrics');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await moreAction(page, 'Find lyrics');
  await page.getByLabel('Lyrics / outline', { exact: true }).fill('[Verse]\nOriginal test words');
  await page.getByRole('button', { name: 'Use these lyrics', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Choose lyrics' })).toHaveCount(0);
  await switchSheetView(page, 'Lyrics');
  await expect(page.locator('.lyric-sheet')).toContainText('Original test words');
});
