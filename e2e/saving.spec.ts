import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import type { Backup, Library } from '../src/lib/model';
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

test(
  'an edit made in the moment before a reload is still there after it',
  { tag: '@safari' },
  async ({ page }) => {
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
  },
);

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

/** Every save from this page waits, as on a slow phone, until the page goes and takes it along. */
async function holdSaves(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('drumcharter');
        open.onsuccess = () => {
          const store = open.result.transaction('library', 'readwrite').objectStore('library');
          const hold = () => {
            store.get('root').onsuccess = hold;
          };
          hold();
          resolve();
        };
      }),
  );
}

test('edits whose save never finished go back over a library with saved versions', async ({
  page,
}) => {
  const { first } = await importLibrary(page);
  // Import stores versions in the schema's key order; the app itself does not.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('drumcharter');
        open.onsuccess = () => {
          const tx = open.result.transaction('library', 'readwrite');
          const store = tx.objectStore('library');
          const get = store.get('root');
          get.onsuccess = () => {
            const root = get.result as Library;
            root.versions = root.versions.map(
              (version) => Object.fromEntries(Object.entries(version).reverse()) as typeof version,
            );
            store.put(root, 'root');
          };
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
  );
  const versions = JSON.stringify((await stored(page)).versions);
  expect((await stored(page)).versions.length).toBeGreaterThan(0);
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto(`/charts/${first.chart.id}/edit`);
  await expect(page.getByRole('button', { name: 'Show lyrics', exact: true })).toBeVisible();
  await holdSaves(page);
  await switchSheetView(page, 'Lyrics');
  await expect(page.getByRole('status').filter({ hasText: 'Saving locally…' })).toBeAttached();
  await page.reload();

  await expect(page.getByRole('button', { name: 'Show chart', exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeAttached();
  expect((await chartOnDisk(page, first.chart.id)).view).toBe('lyrics');
  expect(JSON.stringify((await stored(page)).versions)).toBe(versions);
  // Saving goes on working from there.
  await switchSheetView(page, 'Chart');
  await expect.poll(async () => (await chartOnDisk(page, first.chart.id)).view).toBe('chart');
  await expect(page.getByRole('alert').filter({ hasText: 'not saved' })).toHaveCount(0);
});

test('edits left behind by a tab that fell out of date are offered as a file, never dropped', async ({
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
  await expect(page.getByText('Your edits are protected in this tab.')).toBeVisible();

  page.on('dialog', (dialog) => dialog.accept());
  await page.goto('/setlists');
  const notice = page.getByRole('alert').filter({ hasText: 'were not saved' });
  await expect(page.getByRole('link', { name: /Late addition/ })).toBeVisible();
  await expect(notice).toBeVisible();
  // Discarding asks, and the copy outlives another visit.
  await notice.getByRole('button', { name: 'Discard' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.reload();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    notice.getByRole('button', { name: 'Download these edits' }).click(),
  ]);
  const backup = JSON.parse(await readFile((await download.path())!, 'utf8')) as Backup;
  expect(backup.format).toBe('drumcharter-project');
  expect(backup.library.charts.find((chart) => chart.id === first.chart.id)?.view).toBe('lyrics');
  await notice.getByRole('button', { name: 'Done' }).click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('link', { name: /Late addition/ })).toBeVisible();
  await expect(notice).toHaveCount(0);
  expect((await chartOnDisk(page, first.chart.id)).view).not.toBe('lyrics');
});
