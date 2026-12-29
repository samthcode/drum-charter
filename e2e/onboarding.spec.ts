import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route } from '@playwright/test';
import { emptyLibrary, type Library } from '../src/lib/model-core';
import { newDrumSheet } from '../src/lib/drums';
import { pillAtRest } from './pill-helpers';

async function importLibrary(page: Page, library: Library) {
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'onboarding-v1.json',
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
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
}

const recordings = [
  {
    id: 'rec-1',
    title: 'Superstition',
    artist: 'Stevie Wonder',
    album: 'Talking Book',
    duration: 245,
    provider: 'itunes',
    providerId: '101',
    sourceUrl: '',
    version: '',
    instrumental: false,
    previewMatch: null,
  },
  {
    id: 'rec-2',
    title: 'Superstition (Live)',
    artist: 'Stevie Ray Vaughan',
    album: 'Live Alive',
    duration: 278,
    provider: 'itunes',
    providerId: '102',
    sourceUrl: '',
    version: '',
    instrumental: false,
    previewMatch: null,
  },
  {
    id: 'rec-3',
    title: 'Superstition (Brass Mix)',
    artist: 'Beck, Bogert & Appice',
    album: 'Live in Japan',
    duration: 262,
    provider: 'itunes',
    providerId: '103',
    sourceUrl: '',
    version: '',
    instrumental: false,
    previewMatch: null,
  },
  {
    id: 'rec-4',
    title: 'Superstition (Acoustic)',
    artist: 'Studio Session',
    album: 'Unplugged',
    duration: 215,
    provider: 'itunes',
    providerId: '104',
    sourceUrl: '',
    version: '',
    instrumental: false,
    previewMatch: null,
  },
  {
    id: 'rec-5',
    title: 'Superstition (Extended Cut)',
    artist: 'Funk Collective',
    album: 'Late Night',
    duration: 310,
    provider: 'itunes',
    providerId: '105',
    sourceUrl: '',
    version: '',
    instrumental: false,
    previewMatch: null,
  },
];

test('first visit shows CoverWash Bloom, animates loading skeletons into recording results, and routes cleanly', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  let pendingSearch: Route | null = null;
  await page.route('**/api/music?**', async (route) => {
    const action = new URL(route.request().url()).searchParams.get('action');
    if (action === 'search') {
      pendingSearch = route;
      return;
    }
    await route.fulfill({ json: { data: [] } });
  });

  await page.goto('/');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Start with a song title.', exact: true }),
  ).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  const input = page.getByRole('searchbox', { name: 'Song title', exact: true });
  await input.fill('Superstition');

  // Skeletons appear immediately while catalogue lookup is pending, alongside the other two options.
  await expect(page.getByLabel('Searching recordings')).toBeVisible();
  await expect(page.getByRole('button', { name: /Input your notes/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Start from scratch/ })).toBeVisible();
  await pillAtRest(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await expect.poll(() => pendingSearch).not.toBeNull();
  await pendingSearch!.fulfill({ json: { data: recordings } });

  const matchesList = page.getByRole('list', { name: 'Recording matches', exact: true });
  await expect(
    matchesList.getByRole('button', { name: /Superstition.*Stevie Wonder/ }),
  ).toBeVisible();
  await expect(
    matchesList.getByRole('button', { name: /Superstition \(Live\).*Stevie Ray Vaughan/ }),
  ).toBeVisible();
  await expect(page.getByText('5 recordings', { exact: true })).toBeVisible();
  expect(await matchesList.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  const fifth = matchesList.getByRole('button', {
    name: /Superstition \(Extended Cut\).*Funk Collective/,
  });
  await fifth.scrollIntoViewIfNeeded();
  await expect(fifth).toBeInViewport();
  await pillAtRest(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // Picking a recording opens the chart and marks onboarding seen.
  await matchesList.getByRole('button', { name: /Superstition.*Stevie Wonder/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Superstition' })).toBeVisible();

  await page.goto('/');
  await expect(
    page.getByRole('heading', { level: 1, name: 'DrumCharter', exact: true }),
  ).toBeVisible();
});

test('Input your notes, Start from scratch, Start blank, Explore demo, and Skip each route and persist', async ({
  page,
}) => {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));

  // 1. Skip dismisses to empty Home without adding any song, and stays dismissed across reload.
  await page.goto('/');
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'DrumCharter', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('No songs yet', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('No songs yet', { exact: true })).toBeVisible();

  // 2. Input your notes carries the song title straight to One-Step Quick input.
  await page.evaluate(() => localStorage.removeItem('drumcharter:onboarding:v1'));
  await page.goto('/');
  await page.getByRole('searchbox', { name: 'Song title', exact: true }).fill('Basement Groove');
  await expect(page.locator('.onboarding-get-note')).toContainText(/No recording match for/);
  await page.getByRole('button', { name: /Input your notes/ }).click();
  await expect(page).toHaveURL(/\/charts\/new\/quick\?title=Basement\+Groove$/);
  await expect(page.getByLabel('Song title')).toHaveValue('Basement Groove');
});

test('Start from scratch and Start blank without title work directly from onboarding', async ({
  page,
  browser,
}) => {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));

  // Start from scratch carries the entered song title to a blank chart.
  await page.goto('/');
  await page.getByRole('searchbox', { name: 'Song title', exact: true }).fill('Midnight Pocket');
  await page.getByRole('button', { name: /Start from scratch/ }).click();
  await expect(page).toHaveURL(/\/charts\/[\w-]+\/edit$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Midnight Pocket' })).toBeVisible();

  // Start blank without entering a title in a clean browser context.
  const fresh = await browser.newContext();
  const blankPage = await fresh.newPage();
  try {
    await blankPage.goto('/');
    await blankPage.getByRole('button', { name: /Start blank/ }).click();
    await expect(blankPage).toHaveURL(/\/charts\/[\w-]+\/edit$/);
    await expect(blankPage.getByRole('heading', { level: 1, name: 'Untitled song' })).toBeVisible();
  } finally {
    await fresh.close();
  }
});

test('Enter waits visibly while searching, opens the first recording on arrival, and never creates an empty chart on no-match', async ({
  page,
}) => {
  let pendingSearch: Route | null = null;
  await page.route('**/api/music?**', async (route) => {
    const action = new URL(route.request().url()).searchParams.get('action');
    if (action === 'search') {
      pendingSearch = route;
      return;
    }
    await route.fulfill({ json: { data: [] } });
  });

  await page.goto('/');
  const input = page.getByRole('searchbox', { name: 'Song title', exact: true });

  // No-match + Enter must stay on onboarding rather than creating a chart.
  await input.fill('Basement Groove');
  await expect.poll(() => pendingSearch).not.toBeNull();
  await pendingSearch!.fulfill({ json: { data: [] } });
  await expect(page.locator('.onboarding-get-note')).toContainText(/No recording match for/);
  await input.press('Enter');
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Start with a song title.', exact: true }),
  ).toBeVisible();

  // Enter while a search is in flight waits visibly and opens the first recording when it arrives.
  pendingSearch = null;
  await input.fill('Superstition');
  await input.press('Enter');
  await expect(page.getByText('Opening first match…', { exact: true })).toBeVisible();
  await expect.poll(() => pendingSearch).not.toBeNull();
  await pendingSearch!.fulfill({ json: { data: recordings } });
  await expect(page.getByRole('heading', { level: 1, name: 'Superstition' })).toBeVisible();
});

test('Explore demo opens Northbound and a user with only standalone sheet music never sees onboarding', async ({
  page,
  browser,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Explore demo/ }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Northbound', exact: true }),
  ).toBeVisible();

  // Verify score-only bypass in a clean browser context so Northbound isn't in IndexedDB.
  const fresh = await browser.newContext();
  const scorePage = await fresh.newPage();
  try {
    const scoreOnly = emptyLibrary();
    scoreOnly.sheetMusic = [newDrumSheet('4/4')];
    await importLibrary(scorePage, scoreOnly);
    await scorePage.evaluate(() => localStorage.removeItem('drumcharter:onboarding:v1'));
    await scorePage.goto('/');
    await expect(
      scorePage.getByRole('heading', { level: 1, name: 'DrumCharter', exact: true }),
    ).toBeVisible();
    await expect(
      scorePage.getByRole('heading', { level: 1, name: 'Start with a song title.' }),
    ).toHaveCount(0);
  } finally {
    await fresh.close();
  }
});
