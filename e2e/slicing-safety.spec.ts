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

test('delayed automatic type suggestions are canceled when assignments change', async ({
  page,
}) => {
  await create(page);
  await page.evaluate(() => {
    const control = window as Window & { holdTypes?: boolean; releaseTypes?: Array<() => void> };
    control.holdTypes = true;
    control.releaseTypes = [];
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener(
          'message',
          (event) => {
            if (!control.holdTypes) return;
            event.stopImmediatePropagation();
            control.releaseTypes!.push(() =>
              this.onmessage?.call(this, new MessageEvent('message', { data: event.data })),
            );
          },
          { capture: true },
        );
      }
    };
  });
  await replaceWithRawSlices(page, [2, 4, 6]);
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as Window & { releaseTypes?: Array<() => void> }).releaseTypes?.length ?? 0,
      ),
    )
    .toBeGreaterThan(0);
  await choose(page, 'Section 4 type', 'solo');
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as Window & { releaseTypes?: Array<() => void> }).releaseTypes?.length ?? 0,
      ),
    )
    .toBeGreaterThan(1);
  // Deliver the canceled result before the replacement request resolves.
  await page.evaluate(() =>
    (window as Window & { releaseTypes?: Array<() => void> }).releaseTypes?.shift()?.(),
  );
  await expect(page.locator('.naming-suggestion')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Apply all type suggestions', exact: true }),
  ).toBeDisabled();
  await expect(page.getByRole('button', { name: /^Section 4 type:/ })).toContainText('Solo');
  await page.evaluate(() => {
    const control = window as Window & { holdTypes?: boolean; releaseTypes?: Array<() => void> };
    control.holdTypes = false;
    control.releaseTypes?.forEach((release) => release());
  });
  await expect(
    page.locator('.slice-block').nth(1).getByText('Suggested type: Chorus'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Apply all type suggestions', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Section 4 type:/ })).toContainText('Solo');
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
