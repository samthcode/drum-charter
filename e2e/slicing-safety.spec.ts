import { expect, test, type Page } from '@playwright/test';
import { replaceWithRawSlices } from './editor-helper';
import { choose } from './select-helper';

const lyrics =
  'New words to start the day\nSome other things we want to say\n\nCarry all the light with me\nLet the river take us free\n\nDifferent words along the shore\nMorning opens every door\n\nCarry all the light with me\nLet the river take us free';
async function create(page: Page) {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Slicing safety rehearsal');
  await page.getByLabel('Lyrics or outline (optional)').fill(lyrics);
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Revert to analysis', exact: true })).toBeEnabled();
}

test('manual slicing and type edits do not launch a second naming pass', async ({ page }) => {
  await create(page);
  await page.evaluate(() => {
    const control = window as Window & { namingWorkers?: number };
    control.namingWorkers = 0;
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        control.namingWorkers! += 1;
      }
    };
  });
  await replaceWithRawSlices(page, [2, 4, 6]);
  await choose(page, 'Section 4 type', 'solo');
  await page.getByLabel('Section 2 notes', { exact: true }).fill('Keep manual choices');
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Section 4 type:/ })).toContainText('Solo');
  await expect(page.getByRole('button', { name: /^Section 2 type:/ })).toContainText('Unassigned');
  expect(
    await page.evaluate(() => (window as Window & { namingWorkers?: number }).namingWorkers),
  ).toBe(0);
});

test('source replacement establishes a new baseline while undo restores the original source and baseline', async ({
  page,
}) => {
  await create(page);
  const oldLines = await page.locator('.line-text').allTextContents();
  await page.getByRole('button', { name: 'Source lyrics', exact: true }).click();
  const source = page.getByRole('dialog', { name: 'Add lyrics or an outline', exact: true });
  await source
    .getByLabel('Lyrics / outline', { exact: true })
    .fill('[Bridge]\nA new source lyric\nA second source lyric');
  await source.getByRole('checkbox', { name: /I wrote this text/ }).check();
  await source.getByRole('checkbox', { name: /Import into a new variant/ }).uncheck();
  await source.getByRole('button', { name: 'Use these lyrics', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Revert to analysis', exact: true })).toBeEnabled();
  await expect(page.locator('.line-text')).toHaveText([
    'A new source lyric',
    'A second source lyric',
  ]);
  await page.getByLabel('Section 2 notes', { exact: true }).fill('New source edit');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Revert to analysis', exact: true }).click();
  await expect(page.getByLabel('Section 2 notes', { exact: true })).toHaveValue('');
  await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
  await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
  await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
  await expect(page.locator('.line-text')).toHaveText(oldLines);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Revert to analysis', exact: true }).click();
  await expect(page.locator('.line-text')).toHaveText(oldLines);
});
