import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import {
  duplicateChart,
  emptyLibrary,
  newChart,
  newSong,
  uid,
  type Library,
} from '../src/lib/model';
import { setlistFixture } from './setlist-fixture';
import { expectSheetView, openPillSearch } from './pill-helpers';

function songsFixture() {
  const fixture = setlistFixture();
  const { first, library } = fixture;
  first.chart.content.name = 'Studio';
  first.chart.automaticName = 'custom';
  first.chart.updatedAt = '2020-01-01T00:00:00.000Z';
  const live = duplicateChart(first.chart, 'Live');
  live.updatedAt = '2025-01-01T00:00:00.000Z';
  live.content.sections[0].notes = 'Live count in';
  live.content.sections[6].name = 'Instrumental';
  live.content.sections[6].titleMode = 'custom';
  live.content.sections[6].bars = 32;
  const acoustic = duplicateChart(first.chart, 'Acoustic');
  acoustic.updatedAt = '2021-01-01T00:00:00.000Z';
  acoustic.content.sections[0].notes = 'Brushes';
  library.charts.unshift(acoustic, live);
  first.song.mainChartId = first.chart.id;
  library.songs.push(newSong('Uncharted', 'Example Artist'));
  return { ...fixture, live, acoustic };
}

async function importLibrary(page: Page, library: Library) {
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'songs.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        format: 'drumcharter-project',
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        library,
      }),
    ),
  });
  await page.getByRole('button', { name: 'Import safely' }).click();
  await saved(page);
}

async function saved(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
}

test('phone library opens main charts directly and compares the main tab with the first alternative', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const fixture = songsFixture();
  await importLibrary(page, fixture.library);
  await page.goto('/');
  await page.getByRole('link', { name: 'All songs', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Songs', exact: true })).toBeVisible();
  const song = page.getByRole('article', { name: fixture.first.song.title, exact: true });
  await song.getByRole('link', { name: /^Open main chart/ }).click();
  await expect(page).toHaveURL(new RegExp(`/charts/${fixture.first.chart.id}/edit$`));
  await page.goBack();
  await song.getByRole('button', { name: /^2 alternatives for/ }).click();
  await expect(song.getByRole('tab', { name: 'Live', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(song.getByRole('tabpanel')).toContainText('Live count in');
  await expect(song.getByRole('tabpanel')).toContainText('Instrumental');
  await expect(song.getByRole('tabpanel')).toContainText('32');
  await page.screenshot({ path: testInfo.outputPath('songs-inline-320.png') });
  await song.getByRole('tab', { name: 'Studio Main chart', exact: true }).click();
  await expect(song.getByRole('tabpanel')).toContainText('Original note');
  await expect(song.getByRole('tabpanel')).not.toContainText('Live count in');
  await song.getByRole('tab', { name: 'Acoustic', exact: true }).click();
  await expect(song.getByRole('tabpanel')).toContainText('Brushes');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await song.getByRole('button', { name: /^2 alternatives for/ }).click();
  await song.getByRole('button', { name: /^2 alternatives for/ }).click();
  await expect(song.getByRole('tab', { name: 'Live', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await song
    .getByRole('link', { name: new RegExp(`^Open ${fixture.first.song.title} Live chart`) })
    .click();
  await expect(page).toHaveURL(new RegExp(`/charts/${fixture.live.id}/edit$`));
});

test('crown preferences persist without changing recents, chart data or prepared setlists', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = songsFixture();
  await importLibrary(page, fixture.library);
  await page.goto(`/songs/${fixture.first.song.id}?current=${fixture.live.id}`);
  const crown = page.getByRole('button', {
    name: new RegExp(`Change main chart for ${fixture.first.song.title}`),
  });
  await crown.click();
  const chooser = page.getByRole('dialog', { name: 'Main chart', exact: true });
  await expect(chooser.getByRole('button', { name: 'Studio', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({
    path: testInfo.outputPath('main-chart-chooser-390.png'),
    animations: 'disabled',
  });
  await chooser.getByRole('button', { name: 'Acoustic', exact: true }).click();
  await expect(crown).toBeFocused();
  await expect(
    page.getByRole('article', { name: 'Acoustic arrangement', exact: true }),
  ).toContainText('Main');
  await expect(page.getByRole('article', { name: 'Live arrangement', exact: true })).toContainText(
    'Current',
  );
  await saved(page);
  await page.reload();
  await expect(crown).toContainText('Acoustic');
  await page.goto('/songs');
  await page
    .getByRole('article', { name: fixture.first.song.title, exact: true })
    .getByRole('link', { name: /^Open main chart/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`/charts/${fixture.acoustic.id}/edit$`));
  await page.goto('/');
  await page
    .getByRole('link', { name: new RegExp(fixture.first.song.title) })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`/charts/${fixture.live.id}/edit$`));
  await page.goto('/settings/backup');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Back up library', exact: true }).click();
  const exported = JSON.parse(await readFile((await (await downloading).path())!, 'utf8')) as {
    library: Library;
  };
  expect(
    exported.library.songs.find((song) => song.id === fixture.first.song.id)?.mainChartId,
  ).toBe(fixture.acoustic.id);
  expect(exported.library.charts).toEqual(fixture.library.charts);
  expect(exported.library.versions).toEqual(fixture.library.versions);
  expect(exported.library.setlists).toEqual(fixture.library.setlists);
});

test('single-arrangement lyrics open immediately and retained records without charts stay hidden', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const fixture = songsFixture();
  await importLibrary(page, fixture.library);
  let catalogRequests = 0;
  await page.route('**/api/music*', async (route) => {
    catalogRequests++;
    await route.fulfill({ json: { data: [] } });
  });
  await page.goto('/library');
  let search = await openPillSearch(page);
  await search.fill('Paper');
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /alternative arrangement/ })).toHaveCount(0);
  expect(catalogRequests).toBe(0);
  await page.getByRole('link', { name: /^Open main chart/ }).click();
  await expectSheetView(page, 'Lyrics');
  await page.goto('/songs');
  search = await openPillSearch(page);
  await search.fill('zznothing');
  await expect(
    page.getByRole('heading', { name: 'No saved songs found', exact: true }),
  ).toBeVisible();
  await search.fill('Uncharted');
  await expect(page.getByRole('article')).toHaveCount(0);
  await search.fill('');
  await expect(page.getByRole('article')).toHaveCount(3);
  await expect(page.locator('.setlists-heading')).toContainText('3 songs · 5 arrangements');
});

test('empty Songs offers new charts and catalog discovery via the bottom pill', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const recording = newSong('Northern Lights', 'Mira Vale');
  recording.provider = 'itunes';
  recording.providerId = '1234567';
  await page.route('**/api/music?**', async (route) => {
    const action = new URL(route.request().url()).searchParams.get('action');
    await route.fulfill({ json: { data: action === 'search' ? [recording] : [] } });
  });
  await page.goto('/songs');
  await expect(page.getByRole('heading', { name: 'Songs', exact: true })).toBeVisible();
  await page
    .locator('.empty-state')
    .getByRole('button', { name: 'New chart', exact: true })
    .click();
  await expect(page.getByRole('dialog', { name: 'New chart', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  const search = await openPillSearch(page);
  await search.fill('Northern');
  const results = page.getByRole('region', { name: 'Search matches', exact: true });
  await expect(results.getByRole('button', { name: /Northern Lights/ })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await results.getByRole('button', { name: /Northern Lights/ }).click();
  await expect(page.getByRole('heading', { name: 'Northern Lights', exact: true })).toBeVisible();
  await saved(page);
  await page.goto('/songs');
  await expect(page.getByRole('article', { name: 'Northern Lights', exact: true })).toBeVisible();
});

test('deleting every arrangement removes the song from Songs after reload and retains its prepared gig', async ({
  page,
}) => {
  const fixture = songsFixture();
  await importLibrary(page, fixture.library);
  await page.goto(`/songs/${fixture.first.song.id}`);
  for (const name of ['Studio', 'Live', 'Acoustic']) {
    await page.getByRole('button', { name: `Manage ${name}`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete arrangement', exact: true }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Delete arrangement', exact: true })
      .click();
  }
  await saved(page);
  await page.goto('/songs');
  await expect(
    page.getByRole('article', { name: fixture.first.song.title, exact: true }),
  ).toHaveCount(0);
  await expect(page.locator('.setlists-heading')).toContainText('2 songs · 2 arrangements');
  await page.reload();
  await expect(page.getByRole('article')).toHaveCount(2);
  await page.goto(`/setlists/${fixture.setlist.id}/play/${fixture.setlist.entries[0].id}/chart`);
  await expect(
    page.getByRole('heading', { name: fixture.first.song.title, exact: true }),
  ).toBeVisible();
});

test('song edit mode confirms deletion, supports cancellation, and keeps setlist snapshots usable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = songsFixture();
  await importLibrary(page, fixture.library);
  await page.goto('/songs');
  await page.getByRole('button', { name: 'Edit songs', exact: true }).click();
  const remove = page.getByRole('button', {
    name: `Delete ${fixture.first.song.title}`,
    exact: true,
  });
  await remove.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(remove).toBeFocused();
  await remove.click();
  const dialog = page.getByRole('dialog', { name: 'Remove song?', exact: true });
  await expect(dialog).toContainText('setlist');
  await dialog.getByRole('button', { name: 'Remove song', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Done', exact: true })).toBeFocused();
  await expect(page.getByRole('article')).toHaveCount(2);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await saved(page);
  await page.reload();
  await expect(page.getByRole('article')).toHaveCount(2);
  await page.goto(`/setlists/${fixture.setlist.id}/play/${fixture.setlist.entries[0].id}/chart`);
  await expect(
    page.getByRole('heading', { name: fixture.first.song.title, exact: true }),
  ).toBeVisible();
});

test('shared sorting applies to Songs, Setlists and arrangements and leaves Recents and gig order alone', async ({
  page,
}) => {
  const fixture = songsFixture();
  fixture.library.setlists.push({
    ...structuredClone(fixture.setlist),
    id: uid(),
    name: 'Acoustic evening',
    updatedAt: '2021-01-01T00:00:00.000Z',
  });
  await importLibrary(page, fixture.library);
  await page.goto('/songs');
  await page.getByRole('button', { name: /Sort songs:/ }).click();
  await page
    .getByRole('group', { name: 'Sort songs', exact: true })
    .getByRole('button', { name: 'Name Z–A', exact: true })
    .click();
  await expect(page.getByRole('article').first()).toHaveAttribute('aria-label', 'Paper Satellites');
  await page.reload();
  await expect(page.getByRole('article').first()).toHaveAttribute('aria-label', 'Paper Satellites');
  await page.goto('/setlists');
  await page.getByRole('button', { name: /Sort setlists:/ }).click();
  await page
    .getByRole('group', { name: 'Sort setlists', exact: true })
    .getByRole('button', { name: 'Name A–Z', exact: true })
    .click();
  await expect(page.locator('.surface-list .surface-item').first()).toContainText(
    'Acoustic evening',
  );
  await page.goto(`/songs/${fixture.first.song.id}`);
  await page.getByRole('button', { name: /Sort arrangements:/ }).click();
  await page
    .getByRole('group', { name: 'Sort arrangements', exact: true })
    .getByRole('button', { name: 'Name A–Z', exact: true })
    .click();
  await expect(page.getByRole('article').first()).toHaveAttribute(
    'aria-label',
    'Acoustic arrangement',
  );
  await page.goto('/');
  await expect(page.getByRole('button', { name: /^Sort / })).toHaveCount(0);
  await page.goto(`/setlists/${fixture.setlist.id}/play/${fixture.setlist.entries[0].id}/chart`);
  await expect(page.getByRole('button', { name: /^Sort / })).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: fixture.first.song.title, exact: true }),
  ).toBeVisible();
});

test('Recent Songs fills whole rows, leaving one cell for All songs', async ({ page }) => {
  const library = emptyLibrary();
  for (let index = 0; index < 30; index++) {
    const song = newSong(`Song ${index + 1}`, 'Band');
    const chart = newChart(song.id);
    chart.updatedAt = new Date(Date.UTC(2026, 0, index + 1)).toISOString();
    library.songs.push(song);
    library.charts.push(chart);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await importLibrary(page, library);
  await page.goto('/');
  const cells = page.locator('.home-grid > li');
  // A phone grid has three columns: two rows are five covers and the All songs tile.
  await expect(cells).toHaveCount(6);
  await expect(cells.last().getByRole('link', { name: 'All songs', exact: true })).toBeVisible();

  await page.goto('/settings/home');
  await page.locator('#setting-recent').getByRole('button', { name: '3', exact: true }).click();
  await page.goto('/');
  await expect(cells).toHaveCount(9);

  // Wider screens fit more columns, and the rows still come out whole.
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect
    .poll(async () => {
      const columns = await page
        .locator('.home-grid')
        .evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length);
      return (await cells.count()) === columns * 3 && columns > 3;
    })
    .toBe(true);
});
