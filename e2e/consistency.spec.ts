import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { duplicateChart, type Library } from '../src/lib/model';
import { setlistFixture } from './setlist-fixture';

async function saved(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
}

async function importLibrary(page: Page, library: Library) {
  await page.goto('/settings');
  await page.locator('input[type=file]').setInputFiles({
    name: 'consistency-v1.json',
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
  await page.getByRole('button', { name: 'Import safely', exact: true }).click();
  await saved(page);
}

async function backup(page: Page) {
  await saved(page);
  await page.goto('/settings');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Back up library', exact: true }).click();
  return JSON.parse(await readFile((await (await downloading).path())!, 'utf8')) as {
    schemaVersion: number;
    library: Library;
  };
}

test('New chart search on /songs focuses the existing search pill without spawning a duplicate dock', async ({
  page,
}) => {
  await page.goto('/songs');
  await page.locator('.topbar').getByRole('button', { name: 'New chart', exact: true }).click();
  await page.getByRole('button', { name: 'Search for a song', exact: true }).click();
  await expect(page.getByRole('searchbox', { name: 'Search songs', exact: true })).toBeFocused();
  await expect(page.locator('.revealed-song-search')).toHaveCount(0);
});

test('Quick Input hides the stacked global topbar so only its own header is shown', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByLabel('Song name').fill('Single header check');
  await page.getByRole('button', { name: 'Quick input', exact: true }).click();
  await expect(page.locator('[data-quick-input]')).toBeVisible();
  await expect(page.locator('.topbar')).toBeHidden();
});

test('Gig view switching between Chart and Lyrics does not mutate chart.view or updatedAt', async ({
  page,
}) => {
  const fixture = setlistFixture();
  const originalChart = fixture.first.chart;
  await importLibrary(page, fixture.library);
  await page.goto(`/setlists/${fixture.setlist.id}/play/${fixture.setlist.entries[0].id}`);
  const dock = page.locator('.gig-dock');
  await dock.getByRole('button', { name: /^Change view:/ }).click();
  await dock.getByRole('button', { name: 'Lyrics', exact: true }).click();
  await expect(page.locator('.lyric-sheet')).toBeVisible();
  await dock.getByRole('button', { name: /^Change view:/ }).click();
  await dock.getByRole('button', { name: 'Chart', exact: true }).click();
  await expect(page.locator('.timeline')).toBeVisible();

  const exported = await backup(page);
  const after = exported.library.charts.find((c) => c.id === originalChart.id);
  expect(after?.view).toBe(originalChart.view);
  expect(after?.updatedAt).toBe(originalChart.updatedAt);
});

test('Focus mode Escape closes an open text-size popover before exiting Focus mode', async ({
  page,
}) => {
  const fixture = setlistFixture();
  await importLibrary(page, fixture.library);
  await page.goto(`/charts/${fixture.first.chart.id}/edit`);
  await page.getByRole('tab', { name: 'Lyrics', exact: true }).click();
  await page.getByRole('button', { name: 'Focus view', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Exit focus view', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Lyric text size', exact: true }).click();
  const slider = page.getByRole('slider', { name: 'Text size', exact: true });
  await expect(slider).toBeVisible();

  // First Escape closes only the popover; Focus mode stays active.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Exit focus view', exact: true })).toBeVisible();

  // Second Escape exits Focus mode.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Focus view', exact: true })).toBeVisible();
});

test('Settings Delete library uses a confirmation modal and Setlists menu supports Duplicate', async ({
  page,
}) => {
  const fixture = setlistFixture();
  await importLibrary(page, fixture.library);

  // Setlists row ActionMenu supports Duplicate setlist without leaving the page.
  await page.goto('/setlists');
  await page.getByRole('button', { name: 'Manage Friday Night', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Duplicate setlist', exact: true }).click();
  await expect(page.getByRole('link', { name: /Friday Night copy/ })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // Settings uses flattened editorial sections and gates Delete local library behind a modal.
  await page.goto('/settings');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole('button', { name: 'Delete local library', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete local library?', exact: true });
  await expect(dialog).toBeVisible();
  const confirm = dialog.getByRole('button', { name: 'Delete local library', exact: true });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('Type DELETE to confirm').fill('DELETE');
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await saved(page);
  await page.goto('/songs');
  await expect(page.getByRole('heading', { name: 'Your songs start here' })).toBeVisible();
});

test('Main arrangement is unified into tabs on /songs and exposed in overflow menus on Song Hub and Chart Sheet', async ({
  page,
}) => {
  const fixture = setlistFixture();
  const studio = fixture.first.chart;
  studio.content.name = 'Studio';
  studio.automaticName = 'custom';
  const live = duplicateChart(studio, 'Live');
  fixture.library.charts.push(live);
  fixture.first.song.mainChartId = studio.id;
  await importLibrary(page, fixture.library);

  // /songs inline preview unifies the main badge into the tab and omits duplicate crown selector.
  await page.goto('/songs');
  const row = page.getByRole('article', { name: fixture.first.song.title, exact: true });
  await row.getByRole('button', { name: /^1 alternative for/ }).click();
  await expect(row.getByRole('button', { name: /Change main chart/ })).toHaveCount(0);
  await row.getByRole('button', { name: 'Make main arrangement: Live', exact: true }).click();
  await expect(row.getByRole('tab', { name: 'Live Main chart', exact: true })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await saved(page);

  // Song Hub overflow menu promotes Studio back to main arrangement.
  await page.goto(`/songs/${fixture.first.song.id}`);
  await page.getByRole('button', { name: 'Manage Studio', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Make main arrangement', exact: true }).click();
  await expect(
    page.getByRole('article', { name: 'Studio arrangement', exact: true }),
  ).toContainText('Main');
  await saved(page);

  // Chart Sheet More menu exposes Make main arrangement when viewing Live (non-main).
  await page.goto(`/charts/${live.id}/edit`);
  await page.getByRole('button', { name: 'More chart actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Make main arrangement', exact: true }).click();
  await saved(page);
  await page.goto('/songs');
  await page
    .getByRole('article', { name: fixture.first.song.title, exact: true })
    .getByRole('link', { name: /^Open main chart/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`/charts/${live.id}/edit$`));
});
