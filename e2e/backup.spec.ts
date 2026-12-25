import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import type { Backup, Library } from '../src/lib/model';
import { setlistFixture } from './setlist-fixture';

const SAFE = 'Backup downloaded. Keep the file somewhere safe.';
const BROKEN = /something in it cannot be restored/;

/**
 * Put a library straight into IndexedDB, as an earlier version of the app could have left it.
 * Import would refuse the damaged ones.
 */
async function open(page: Page, library: Library) {
  await page.goto('/settings/backup');
  const saved = page.getByRole('status').filter({ hasText: 'Saved on this device' });
  await expect(saved).toBeVisible();
  await page.evaluate(
    (value) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('drumcharter');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const tx = request.result.transaction('library', 'readwrite');
          tx.objectStore('library').put(value, 'root');
          tx.onerror = () => reject(tx.error);
          tx.oncomplete = () => {
            request.result.close();
            resolve();
          };
        };
      }),
    library as unknown as Record<string, unknown>,
  );
  await page.reload();
  await expect(saved).toBeVisible();
}

async function download(page: Page, click: () => Promise<void>) {
  const downloading = page.waitForEvent('download');
  await click();
  return JSON.parse(await readFile((await (await downloading).path())!, 'utf8')) as Backup;
}
const backUp = (page: Page) => () =>
  page.getByRole('button', { name: 'Back up library', exact: true }).click();
const toast = (page: Page, text: string | RegExp) =>
  page.getByRole('status').filter({ hasText: text });

/** A change marked at a bar the file format has no room for. */
function damage({ library, first }: ReturnType<typeof setlistFixture>) {
  const section = library.charts.find((chart) => chart.id === first.chart.id)!.content.sections[0];
  section.changes = [{ id: 'far-bar', bar: 10_007, bpm: 100, meter: '', note: '' }];
}

test(
  'a backup is only called safe once its own file has been opened again',
  { tag: '@safari' },
  async ({ page }) => {
    const fixture = setlistFixture();
    await open(page, fixture.library);
    const file = await download(page, backUp(page));
    await expect(toast(page, SAFE)).toBeVisible();
    await expect(page.getByText(/^Backed up /)).toBeVisible();
    expect(file.library.songs).toHaveLength(fixture.library.songs.length);
  },
);

test('a backup with something damaged in it is still given, but never as a success', async ({
  page,
}) => {
  const fixture = setlistFixture();
  damage(fixture);
  await open(page, fixture.library);
  const file = await download(page, backUp(page));
  await expect(toast(page, BROKEN)).toBeVisible();
  // The whole library is in the file, and the app does not count this as a backup.
  expect(file.library.songs).toHaveLength(fixture.library.songs.length);
  await expect(page.getByText('Not backed up on this device yet')).toBeVisible();
  await expect(toast(page, SAFE)).toHaveCount(0);

  // Nor does the sheet that is about to delete the original keep quiet about it.
  await page.getByRole('button', { name: 'Delete local library', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await download(page, () => sheet.getByRole('button', { name: 'Back up library first' }).click());
  await expect(sheet.getByRole('status')).toHaveText(BROKEN);
  await sheet.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(sheet).toBeHidden();

  // The warning is right: Import refuses the same file.
  await page.locator('input[type=file]').setInputFiles({
    name: 'damaged.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(page.getByText(/it contains invalid data/)).toBeVisible();

  // A setlist that uses the damaged arrangement is no safer on its own.
  await page.goto(`/setlists/${fixture.setlist.id}`);
  await page.getByRole('button', { name: 'Setlist options' }).click();
  await download(page, () =>
    page.getByRole('button', { name: 'Download setlist backup', exact: true }).click(),
  );
  await expect(toast(page, BROKEN)).toBeVisible();
});

test('a backup that could not be checked says so', async ({ page }) => {
  await open(page, setlistFixture().library);
  await page.evaluate(() => {
    window.Worker = class {
      constructor() {
        throw new Error('No workers here');
      }
    } as unknown as typeof Worker;
  });
  await download(page, backUp(page));
  await expect(toast(page, /could not be checked/)).toBeVisible();
  await expect(page.getByText('Not backed up on this device yet')).toBeVisible();
});
