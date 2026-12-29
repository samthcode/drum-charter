import { expect, test, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { setlistFixture } from './setlist-fixture';
import { openPillSearch, pillAtRest, skipOnboarding } from './pill-helpers';

test.beforeEach(({ page }) => skipOnboarding(page));

const recordings = [
  {
    id: 'rec-1',
    title: 'Superstition',
    artist: 'Stevie Wonder',
    album: 'Talking Book',
    duration: 266,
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
    duration: 280,
    provider: 'itunes',
    providerId: '102',
    sourceUrl: '',
    version: '',
    instrumental: false,
    previewMatch: null,
  },
];

test('Search PillSheet shows Jump back in tiles at zero-query, shimmers into recordings, and launches Quick input from the pinned footer', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const fixture = setlistFixture();
  let pendingSearch: Route | null = null;
  await page.route('**/api/music?**', async (route) => {
    const action = new URL(route.request().url()).searchParams.get('action');
    if (action === 'search') {
      pendingSearch = route;
      return;
    }
    await route.fulfill({ json: { data: [] } });
  });

  // Seed library so Jump back in has recent songs.
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'search-sheet-fixture.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        format: 'drumcharter-project',
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        library: fixture.library,
      }),
    ),
  });
  await page.getByRole('button', { name: 'Import safely', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();

  await page.goto('/');
  const search = await openPillSearch(page);
  const dialog = page.getByRole('dialog', { name: 'Search', exact: true });
  await expect(dialog).toBeVisible();
  await expect(search).toBeFocused();
  await expect(dialog.getByRole('heading', { name: 'Jump back in', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Northbound/ })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Quick input/ })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Blank chart/ })).toBeVisible();
  await pillAtRest(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // Typing shows shimmer skeletons matching actual row height, with no inner "Get your chart" card.
  await search.fill('Superstition');
  await expect(dialog.getByLabel('Searching recordings')).toBeVisible();
  await expect(dialog.getByText('Get your chart')).toHaveCount(0);
  const skelHeight = await dialog
    .locator('.search-skel-row')
    .first()
    .evaluate((el) => el.getBoundingClientRect().height);
  const washCoversBar = await dialog.evaluate((el) => {
    const wash = el.querySelector('.pill-sheet-wash')?.getBoundingClientRect();
    const bar = el.querySelector('.pill-sheet-bar')?.getBoundingClientRect();
    return Boolean(wash && bar && wash.bottom >= bar.bottom - 1);
  });
  expect(washCoversBar).toBe(true);
  await expect(dialog.getByRole('button', { name: /Quick input.*Superstition/ })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Blank chart.*Superstition/ })).toBeVisible();
  await pillAtRest(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await expect.poll(() => pendingSearch).not.toBeNull();
  await pendingSearch!.fulfill({ json: { data: recordings } });
  const firstHit = dialog.getByRole('button', { name: /Superstition.*Stevie Wonder/ });
  await expect(firstHit).toBeVisible();
  await pillAtRest(page);
  const hitHeight = await firstHit.evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.abs(skelHeight - hitHeight)).toBeLessThanOrEqual(2);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // Quick input in the pinned footer carries the typed title straight into One-Step Quick Input.
  await dialog.getByRole('button', { name: /Quick input.*Superstition/ }).click();
  await expect(page).toHaveURL(/\/charts\/new\/quick\?title=Superstition$/);
  await expect(page.getByLabel('Song title')).toHaveValue('Superstition');
});

test('desktop keyboard shortcuts (/ and Ctrl+K) open and close Search PillSheet without interrupting inputs', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/');

  // `/` opens Search and focuses the input without typing `/` into it.
  await page.keyboard.press('/');
  const dialog = page.getByRole('dialog', { name: 'Search', exact: true });
  const input = dialog.getByRole('searchbox', {
    name: 'Search songs, setlists or create',
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('');

  // Typing `/` inside the search input inserts the character normally.
  await page.keyboard.type('6/8');
  await expect(input).toHaveValue('6/8');

  // Ctrl+K toggles Search closed; pressing Ctrl+K again reopens it cleanly.
  await page.keyboard.press('Control+k');
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await expect(dialog).toBeVisible();
  await expect(input).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});
