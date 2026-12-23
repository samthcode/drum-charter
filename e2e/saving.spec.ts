import { expect, test, type Page } from '@playwright/test';
import type { Library } from '../src/lib/model';
import { switchSheetView } from './pill-helpers';
import { setlistFixture } from './setlist-fixture';

async function importLibrary(page: Page) {
  const fixture = setlistFixture();
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'saving-v1.json',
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
  return fixture;
}

/** What is on disk, read straight from IndexedDB. */
function stored(page: Page): Promise<Library> {
  return page.evaluate(
    () =>
      new Promise<Library>((resolve, reject) => {
        const open = indexedDB.open('drumcharter');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const get = open.result.transaction('library').objectStore('library').get('root');
          get.onerror = () => reject(get.error);
          get.onsuccess = () => {
            open.result.close();
            resolve(get.result as Library);
          };
        };
      }),
  );
}
const chartOnDisk = async (page: Page, id: string) =>
  (await stored(page)).charts.find((chart) => chart.id === id)!;

/** From here on no timer fires, as on a phone that suspends the tab the moment it is hidden. */
async function suspendTimers(page: Page) {
  await page.evaluate(() => {
    window.setTimeout = (() => 1) as unknown as typeof window.setTimeout;
  });
}

/** Tell the page it went to the background. */
async function hide(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  });
}

test('an edit is saved as the app goes to the background, with no timer left to run', async ({
  page,
}) => {
  const { first } = await importLibrary(page);
  await page.goto(`/charts/${first.chart.id}/edit`);
  await expect(page.locator('.timeline-row').first()).toBeVisible();
  await suspendTimers(page);
  await switchSheetView(page, 'Lyrics');
  expect((await chartOnDisk(page, first.chart.id)).view).not.toBe('lyrics');
  await hide(page);
  await expect.poll(async () => (await chartOnDisk(page, first.chart.id)).view).toBe('lyrics');

  // Another change while still hidden (a tempo that arrives late) does not wait either.
  await switchSheetView(page, 'Chart');
  await expect.poll(async () => (await chartOnDisk(page, first.chart.id)).view).toBe('chart');
});

test('an edit made in the moment before a reload is still there after it', async ({ page }) => {
  const { first } = await importLibrary(page);
  await page.goto(`/charts/${first.chart.id}/edit`);
  const toggle = page.getByRole('button', { name: 'Show lyrics', exact: true });
  await expect(toggle).toBeVisible();
  page.on('dialog', (dialog) => dialog.accept());
  await Promise.all([
    page.waitForEvent('load'),
    toggle.evaluate((button: HTMLElement) => {
      button.click();
      setTimeout(() => window.location.reload(), 0);
    }),
  ]);
  await expect(page.getByRole('button', { name: 'Show chart', exact: true })).toBeVisible();
  await expect.poll(async () => (await chartOnDisk(page, first.chart.id)).view).toBe('lyrics');
});

test('an export setting still settling is saved with it', async ({ page }) => {
  const { first } = await importLibrary(page);
  await page.goto(`/charts/${first.chart.id}/export`);
  await page.getByRole('button', { name: /^Page & type/ }).click();
  await suspendTimers(page);
  await page.getByRole('button', { name: 'Legible', exact: true }).click();
  expect((await chartOnDisk(page, first.chart.id)).exportLook).toBeUndefined();
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
  await hide(page);
  await expect
    .poll(async () => (await chartOnDisk(page, first.chart.id)).exportLook?.edits)
    .toBeTruthy();
});

test('a tab that goes to the background never overwrites what another tab saved', async ({
  page,
  context,
}) => {
  const { first } = await importLibrary(page);
  await page.goto(`/charts/${first.chart.id}/edit`);
  const other = await context.newPage();
  await other.goto('/setlists');
  await expect(other.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();

  await suspendTimers(page);
  await switchSheetView(page, 'Lyrics');
  await other.getByRole('button', { name: 'New setlist', exact: true }).first().click();
  await other.getByRole('dialog').getByLabel('Setlist name').fill('Late addition');
  await other.getByRole('dialog').getByLabel('Setlist name').press('Enter');
  const setlists = async () => (await stored(other)).setlists.map((setlist) => setlist.name);
  await expect.poll(setlists).toContain('Late addition');

  await hide(page);
  await expect(page.getByText('Your edits are protected in this tab.')).toBeVisible();
  expect(await setlists()).toContain('Late addition');
  expect((await chartOnDisk(other, first.chart.id)).view).not.toBe('lyrics');
});
