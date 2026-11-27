import { expect, test } from '@playwright/test';

const recording = {
  id: 'provider-song',
  title: 'Original Provider Song',
  artist: 'Example Artist',
  album: 'Example album',
  duration: 200,
  provider: 'itunes',
  providerId: '42',
  sourceUrl: 'https://music.apple.com/us/song/example/42',
  version: 'Studio',
  instrumental: false,
  previewMatch: null,
};

test('blank chart opens in the editor and alternate arrangements stay in the menu', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('searchbox', { name: 'Search a song to chart' })).toBeVisible();
  await expect(page.getByRole('link', { name: /sign in|sign up/i })).toHaveCount(0);
  await page.getByRole('button', { name: 'New blank chart' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Untitled song' })).toBeVisible();
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'New arrangement' }).click();
  await expect(page.getByRole('button', { name: 'Edit chart name: Arrangement 2' })).toBeVisible();
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'Main chart', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit chart name: Main chart' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to home' }).click();
  await page.getByRole('button', { name: /Untitled song/ }).click();
  await expect(page).toHaveURL(/\/charts\/[\w-]+\/edit$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Untitled song' })).toBeVisible();
});

test('search opens a saved or catalog song and can start a blank chart from the query', async ({
  page,
}) => {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [recording] } }));
  await page.goto('/');
  const search = page.getByRole('searchbox', { name: 'Search a song to chart' });
  await search.fill('Original');
  await page.getByRole('button', { name: /Original Provider Song/ }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Original Provider Song' }),
  ).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  const chartUrl = page.url();
  await page.goto('/');
  await search.fill('Original');
  const matches = page.getByRole('region', { name: 'Song matches' });
  await expect(matches.getByText('Your songs')).toBeVisible();
  await expect(matches.getByRole('button', { name: /Original Provider Song/ })).toHaveCount(1);
  await expect(matches.getByText('No catalog matches.')).toBeVisible();
  await matches.getByRole('button', { name: /Original Provider Song/ }).click();
  await expect(page).toHaveURL(chartUrl);
  await page.goto('/');
  await search.fill('Garage sketch');
  await page.getByRole('button', { name: 'Create a blank chart for "Garage sketch"' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Garage sketch' })).toBeVisible();
});

test('setlists can be created from the menu and opened from home', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('link', { name: 'Setlists', exact: true }).click();
  await page.getByRole('button', { name: 'New setlist' }).click();
  await page.getByLabel('Setlist name').fill('Friday night');
  await page.getByRole('button', { name: 'Create setlist' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Friday night' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto('/');
  await page.getByRole('link', { name: /Friday night/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Friday night' })).toBeVisible();
});

test('a library backup restores into a fresh browser profile', async ({ page, browser }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New blank chart' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Untitled song' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'Download project', exact: true }).click();
  const filePath = await (await download).path();
  expect(filePath).toBeTruthy();
  const fresh = await browser.newContext();
  const other = await fresh.newPage();
  await other.goto(new URL('/settings', page.url()).href);
  await other.locator('input[type=file]').setInputFiles(filePath!);
  await expect(other.getByRole('heading', { name: 'Review import' })).toBeVisible();
  await other.getByRole('button', { name: 'Import safely' }).click();
  await expect(other.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await other.goto(new URL('/', page.url()).href);
  await other.getByRole('button', { name: /Untitled song/ }).click();
  await expect(other.getByRole('heading', { level: 1, name: 'Untitled song' })).toBeVisible();
  await fresh.close();
});
