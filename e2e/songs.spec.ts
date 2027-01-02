import { expect, test, type Page, type Request } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { duplicateChart, newSong, uid, type Library } from '../src/lib/model';
import { setlistFixture } from './setlist-fixture';
import { expectSheetView, openPillSearch, pillAtRest, seeWhatIsThere } from './pill-helpers';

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

test('phone library opens main arrangements directly and compares them with the others', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const fixture = songsFixture();
  await importLibrary(page, fixture.library);
  await page.goto('/');
  await page.getByRole('link', { name: 'All songs', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Songs', exact: true })).toBeVisible();
  const song = page.getByRole('article', { name: fixture.first.song.title, exact: true });
  await song.getByRole('link', { name: /^Open main arrangement/ }).click();
  await expect(page).toHaveURL(new RegExp(`/charts/${fixture.first.chart.id}/edit$`));
  await page.goBack();
  await song.getByRole('button', { name: /^3 arrangements of/ }).click();
  await expect(song.getByRole('tab', { name: 'Live', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(song.getByRole('tabpanel')).toContainText('Live count in');
  await expect(song.getByRole('tabpanel')).toContainText('Instrumental');
  await expect(song.getByRole('tabpanel')).toContainText('32');
  await song.getByRole('tab', { name: 'Studio Main arrangement', exact: true }).click();
  await expect(song.getByRole('tabpanel')).toContainText('Original note');
  await expect(song.getByRole('tabpanel')).not.toContainText('Live count in');
  await song.getByRole('tab', { name: 'Acoustic', exact: true }).click();
  await expect(song.getByRole('tabpanel')).toContainText('Brushes');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await song.getByRole('button', { name: /^3 arrangements of/ }).click();
  await song.getByRole('button', { name: /^3 arrangements of/ }).click();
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
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = songsFixture();
  await importLibrary(page, fixture.library);
  await page.goto(`/songs/${fixture.first.song.id}?current=${fixture.live.id}`);
  const crown = page.getByRole('button', {
    name: new RegExp(`Change the main arrangement of ${fixture.first.song.title}`),
  });
  await crown.click();
  const chooser = page.getByRole('dialog', { name: 'Main arrangement', exact: true });
  await expect(chooser.getByRole('button', { name: 'Studio', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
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
    .getByRole('link', { name: /^Open main arrangement/ })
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
  await page.goto('/library');
  await expect(page.getByRole('article')).toHaveCount(3);
  await expect(page.locator('.setlists-heading')).toContainText('3 songs · 5 arrangements');
  const lyrics = page.getByRole('article', { name: 'Paper Satellites', exact: true });
  await expect(lyrics.getByRole('button')).toHaveCount(0);
  await lyrics.getByRole('link', { name: /^Open main arrangement/ }).click();
  await expectSheetView(page, 'Lyrics');
});

test('Songs searches like Home: the closest name is highlighted, Enter opens it and arrows move', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = songsFixture();
  const recording = newSong('Northbound Nights', 'Guest artist');
  recording.provider = 'itunes';
  recording.providerId = '42';
  await page.route('**/api/music?**', async (route) => {
    const action = new URL(route.request().url()).searchParams.get('action');
    await route.fulfill({ json: { data: action === 'search' ? [recording] : [] } });
  });
  await importLibrary(page, fixture.library);
  await page.goto('/songs');
  const search = await openPillSearch(page);
  await search.fill('northbound');
  const results = page.getByRole('region', { name: 'Search matches', exact: true });
  const highlighted = results.locator('[data-highlighted]');
  await expect(highlighted).toContainText('Northbound');
  // Online recordings are offered beside the library match, and the list behind keeps still.
  await expect(results.getByRole('button', { name: /Northbound Nights/ })).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(3);
  await pillAtRest(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await search.press('ArrowUp');
  await expect(highlighted).toContainText('Create setlist "northbound"');
  await search.press('ArrowUp');
  await expect(highlighted).toContainText('Northbound Nights');
  await search.press('ArrowDown');
  await search.press('ArrowDown');
  await expect(highlighted).toHaveCount(1);
  await expect(highlighted).toContainText('Northbound');
  await search.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/charts/${fixture.first.chart.id}/edit$`));
});

test('Enter while searching waits for the first recording, and typing on cancels it', async ({
  page,
}) => {
  const recording = newSong('Northern Lights', 'Mira Vale');
  recording.provider = 'itunes';
  recording.providerId = '1234567';
  // Each search is held until its own words are answered: one given up on may still be waiting.
  const held = new Map<string, () => void>();
  const answer = async (words: string) => {
    await expect.poll(() => held.has(words)).toBe(true);
    held.get(words)!();
  };
  await page.route('**/api/music?**', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('action') !== 'search') return route.fulfill({ json: { data: [] } });
    await new Promise<void>((resolve) => held.set(params.get('q')!, resolve));
    await route.fulfill({ json: { data: [recording] } }).catch(() => {});
  });
  await page.goto('/songs');
  const search = await openPillSearch(page);
  const results = page.getByRole('region', { name: 'Search matches', exact: true });

  await search.fill('Northern');
  await search.press('Enter');
  await expect(results.getByText('Opening the first recording found…')).toBeVisible();
  await search.pressSequentially(' li');
  await expect(results.getByText('Searching recordings…')).toBeVisible();
  await answer('Northern li');
  await expect(results.getByRole('button', { name: /Northern Lights/ })).toBeVisible();
  await expect(page).toHaveURL(/\/songs$/);

  await search.pressSequentially('g');
  await search.press('Enter');
  await expect(results.getByText('Opening the first recording found…')).toBeVisible();
  await answer('Northern lig');
  await expect(page.getByRole('heading', { name: 'Northern Lights', exact: true })).toBeVisible();
});

test('choosing songs gives up on a recording that is still opening', async ({ page }) => {
  const recording = newSong('Northern Lights', 'Mira Vale');
  recording.provider = 'itunes';
  recording.providerId = '1234567';
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/music?**', async (route) => {
    const action = new URL(route.request().url()).searchParams.get('action');
    if (action === 'lyrics') await held;
    await route.fulfill({ json: { data: action === 'search' ? [recording] : [] } }).catch(() => {});
  });
  await importLibrary(page, songsFixture().library);
  await page.goto('/songs');
  const search = await openPillSearch(page);
  await search.fill('Northern');
  const results = page.getByRole('region', { name: 'Search matches', exact: true });
  const isLyrics = (request: Request) => request.url().includes('action=lyrics');
  const asked = page.waitForRequest(isLyrics);
  await results.getByRole('button', { name: /Northern Lights/ }).click();
  await asked;
  await expect(
    results.locator('small', { hasText: 'Preparing lyrics and sections…' }),
  ).toBeVisible();
  const cancelled = page.waitForEvent('requestfailed', isLyrics);
  await page.getByRole('button', { name: 'Close search', exact: true }).click();
  await cancelled;
  release();
  await page.getByRole('button', { name: 'Select songs', exact: true }).click();
  await page.getByRole('checkbox').first().check();
  await expect(page.getByText('1 selected')).toBeVisible();
  await expect(page).toHaveURL(/\/songs$/);
  await expect(page.getByRole('article', { name: 'Northern Lights', exact: true })).toHaveCount(0);
});

test('Enter with nothing found opens nothing and makes nothing', async ({ page }) => {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/songs');
  const search = await openPillSearch(page);
  await search.fill('zznothing');
  const results = page.getByRole('region', { name: 'Search matches', exact: true });
  await expect(results.getByText(/No catalogue matches/)).toBeVisible();
  await expect(results.locator('[data-highlighted]')).toHaveCount(0);
  await search.press('Enter');
  await expect(search).toHaveValue('zznothing');
  await expect(page).toHaveURL(/\/songs$/);
  await page.getByRole('button', { name: /Blank chart.*zznothing/ }).click();
  await expect(page.getByRole('heading', { name: 'zznothing', exact: true })).toBeVisible();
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

test('several songs can be deleted at once, undone, and leave setlist snapshots usable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const fixture = songsFixture();
  await importLibrary(page, fixture.library);
  await page.goto('/songs');
  await page.getByRole('button', { name: 'Select songs', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Select songs', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Select songs', exact: true }).click();
  await page.getByRole('checkbox', { name: `Select ${fixture.first.song.title}` }).check();
  await page.getByRole('checkbox', { name: 'Select Paper Satellites' }).check();
  const remove = page.getByRole('button', { name: 'Delete 2 songs', exact: true });
  await remove.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(remove).toBeFocused();
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(2);
  await remove.click();
  const dialog = page.getByRole('dialog', { name: 'Delete 2 songs?', exact: true });
  await expect(dialog).toContainText('4 arrangements');
  await expect(dialog).toContainText('setlist');
  await pillAtRest(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('article')).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByRole('article')).toHaveCount(3);
  await saved(page);

  await page.getByRole('button', { name: 'Select songs', exact: true }).click();
  await page.getByRole('checkbox', { name: `Select ${fixture.first.song.title}` }).check();
  await page.getByRole('button', { name: 'Delete 1 song', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete song', exact: true }).click();
  await expect(page.getByRole('article')).toHaveCount(2);
  await saved(page);
  await page.reload();
  await expect(page.getByRole('article')).toHaveCount(2);
  await page.goto(`/setlists/${fixture.setlist.id}/play/${fixture.setlist.entries[0].id}/chart`);
  await expect(
    page.getByRole('heading', { name: fixture.first.song.title, exact: true }),
  ).toBeVisible();
});

test('chosen songs go into a new or existing setlist in the order they were picked', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const fixture = songsFixture();
  await importLibrary(page, fixture.library);
  await page.goto('/songs');
  const choose = async (...titles: string[]) => {
    await page.getByRole('button', { name: 'Select songs', exact: true }).click();
    for (const title of titles)
      await page.getByRole('checkbox', { name: `Select ${title}` }).check();
    await page.getByRole('button', { name: /^Add .* to a setlist$/ }).click();
  };
  await choose('Paper Satellites', fixture.first.song.title);
  const sheet = page.getByRole('dialog', { name: 'Add 2 songs to a setlist', exact: true });
  await pillAtRest(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await sheet.getByRole('textbox', { name: 'New setlist' }).fill('Sunday');
  // A typed name is never thrown away without asking.
  await page.keyboard.press('Escape');
  const warning = page.getByRole('dialog', { name: 'Discard changes?', exact: true });
  await warning.getByRole('button', { name: 'Keep editing', exact: true }).click();
  await expect(warning).toHaveCount(0);
  await expect(sheet.getByRole('textbox', { name: 'New setlist' })).toHaveValue('Sunday');
  await seeWhatIsThere(page);
  await sheet.getByRole('button', { name: 'Create setlist', exact: true }).click();
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sunday', exact: true })).toBeVisible();
  await expect(page.locator('.running-song').first()).toContainText('Paper Satellites');
  await expect(page.locator('.running-song').nth(1)).toContainText(fixture.first.song.title);

  await page.goto('/songs');
  await choose(fixture.chartSong.title, fixture.first.song.title);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Sunday/ })
    .click();
  await expect(page.getByText('1 song added to Sunday')).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await choose(fixture.first.song.title);
  await expect(page.getByRole('dialog').getByRole('button', { name: /Sunday/ })).toContainText(
    '2 songs · Already in',
  );
});

test('chosen songs export together as one document and as one project', async ({ page }) => {
  const fixture = songsFixture();
  await importLibrary(page, fixture.library);
  await page.goto('/songs');
  await page.getByRole('button', { name: 'Select songs', exact: true }).click();
  await page.getByRole('button', { name: /Select all/ }).click();
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(3);
  const exportMenu = page.getByRole('button', { name: 'Export the selected songs', exact: true });
  await exportMenu.click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: /^Download project/ }).click();
  const project = JSON.parse(await readFile((await (await downloading).path())!, 'utf8')) as {
    library: Library;
  };
  expect(project.library.songs).toHaveLength(3);
  expect(project.library.charts).toHaveLength(5);
  expect(project.library.setlists).toEqual([]);
  await exportMenu.click();
  await page.getByRole('menuitem', { name: /^Print \/ Export/ }).click();
  await expect(page).toHaveURL(/\/songs\/export$/);
  await expect(
    page.getByRole('paragraph').filter({ hasText: 'Selection · 3 songs' }),
  ).toBeVisible();
  await page.getByRole('button', { name: /Plain text/ }).click();
  const text = page.getByLabel('Plain text output');
  for (const song of project.library.songs) await expect(text).toContainText(song.title);
  await page.reload();
  await expect(
    page.getByRole('paragraph').filter({ hasText: 'Selection · 3 songs' }),
  ).toBeVisible();
});

test('filters narrow Songs, survive a visit to a chart, and clear', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const fixture = songsFixture();
  await importLibrary(page, fixture.library);
  await page.goto('/songs');
  await page.getByRole('button', { name: /^Sort and filter/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Sort and filter', exact: true });
  await pillAtRest(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await sheet.getByRole('button', { name: /^Several arrangements/ }).click();
  await expect(sheet.getByRole('status')).toHaveText('1 of 3 songs');
  await sheet.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('article')).toHaveCount(1);
  await page.getByRole('link', { name: /^Open main arrangement/ }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await page.goBack();
  await expect(page.getByRole('article')).toHaveCount(1);
  await page.getByRole('button', { name: 'Remove filter: Several arrangements' }).click();
  await expect(page.getByRole('article')).toHaveCount(3);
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
  await page.getByRole('button', { name: /^Sort and filter/ }).click();
  const songSort = page.getByRole('group', { name: 'Sort by', exact: true });
  await songSort.getByRole('button', { name: /^A–Z/ }).click();
  await expect(songSort.getByRole('button', { name: /^Z–A/ })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('article').first()).toHaveAttribute('aria-label', 'Paper Satellites');
  await page.reload();
  await expect(page.getByRole('article').first()).toHaveAttribute('aria-label', 'Paper Satellites');
  await page.getByRole('button', { name: /^Sort and filter/ }).click();
  await songSort.getByRole('button', { name: /^Artist/ }).click();
  await page.reload();
  await page.getByRole('button', { name: /^Sort and filter/ }).click();
  await expect(songSort.getByRole('button', { name: /^Artist/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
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
