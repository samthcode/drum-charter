import { expect, test, type Page } from '@playwright/test';
import { choose } from './select-helper';

const original =
  '[Verse]\nCopper lanterns light the road\nQuiet footsteps carry home\nMorning opens every door\nLeave the rain upon the shore\n\n[Chorus]\nKeep a little time alive\nLet the rhythm be our guide';

async function create(page: Page) {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Original flow rehearsal');
  await page.getByLabel('Lyrics or outline (optional)').fill(original);
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.locator('.slice-block')).toHaveCount(4);
  await expect(page.locator('.editor-tabs > button').first()).toContainText('Slice lyrics');
}
async function saved(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
}

test('slice and label with musical details, accept, split directly, and preserve a prepared version', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await create(page);
  await page.getByLabel('Section 2 bars', { exact: true }).fill('8');
  await page
    .locator('.slice-block')
    .nth(1)
    .locator('summary')
    .filter({ hasText: 'Tempo / meter changes' })
    .click();
  await page.getByLabel('Section 2 BPM', { exact: true }).fill('90');
  await page.getByLabel('Section 2 meter', { exact: true }).fill('6/8');
  await page
    .getByLabel('Section 2 notes', { exact: true })
    .fill('Soft hats; build into the chorus');
  await page.getByLabel('Section 3 bars', { exact: true }).fill('8');
  await saved(page);
  await page.reload();
  await expect(
    page.locator('.slice-block').nth(1).locator('summary').filter({ hasText: '90 BPM' }),
  ).toBeVisible();
  await page
    .locator('.slice-block')
    .nth(1)
    .locator('summary')
    .filter({ hasText: 'Tempo / meter changes' })
    .click();
  await expect(page.getByLabel('Section 2 BPM', { exact: true })).toHaveValue('90');
  await expect(page.getByLabel('Section 2 meter', { exact: true })).toHaveValue('6/8');
  await page.screenshot({ path: test.info().outputPath('after-slicing-desktop.png') });
  await page.getByRole('button', { name: 'Use these sections', exact: true }).click();
  await expect(page.locator('.roadmap-row')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Slice lyrics', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Arrange', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.locator('.roadmap-row').first()).toContainText('90 BPM');
  await expect(page.locator('.roadmap-row').first()).toContainText('6/8');
  await page.getByRole('button', { name: 'Save version', exact: true }).click();
  await page.locator('.arrangement-item').first().click();
  await page.getByRole('button', { name: 'Split section', exact: true }).click();
  const split = page.getByRole('dialog', { name: 'Split section', exact: true });
  await choose(split, 'Split after line', '1');
  await split.getByLabel('First section bars', { exact: false }).fill('3');
  await split.getByLabel('Second section bars', { exact: false }).fill('5');
  await split.getByRole('button', { name: 'Split section', exact: true }).click();
  await expect(page.locator('.roadmap-row')).toHaveCount(3);
  expect(
    await page
      .locator('.roadmap-bars')
      .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value)),
  ).toEqual(['3', '5', '8']);
  await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
  await expect(page.locator('.roadmap-row')).toHaveCount(2);
  await expect(page.locator('.roadmap-bars').first()).toHaveValue('8');
  await page.getByRole('button', { name: 'Redo chart edit', exact: true }).click();
  await expect(page.locator('.roadmap-row')).toHaveCount(3);
  await choose(page, 'Section type', 'verse');
  await saved(page);
  await page.getByRole('link', { name: 'Preview / Export' }).click();
  await expect(page.locator('.export-preview .paper-count')).toHaveText([
    '3 bars',
    '5 bars',
    '8 bars',
  ]);
  await expect(page.locator('.export-preview .paper-musical').first()).toContainText('90 BPM');
  await expect(page.locator('.export-preview .paper-musical').nth(1)).toContainText('6/8');
  await expect(page.locator('.export-preview')).toContainText('Previous unsplit section: 8 bars');
  await choose(page, 'Lyrics', 'all');
  const lyrics = await page.locator('.export-preview .paper-lyrics p').allTextContents();
  expect(lyrics).toEqual(original.split('\n').filter((line) => line && !line.startsWith('[')));
  await page.getByRole('button', { name: 'Content version', exact: true }).click();
  await page.getByRole('option', { name: /Saved version 1/ }).click();
  await expect(page.locator('.export-preview .paper-count')).toHaveText(['8 bars', '8 bars']);
  await expect(page.locator('.export-preview')).not.toContainText('Previous unsplit section');
});

test('revisiting starts from current accepted sections and pending work is visible until applied or discarded', async ({
  page,
}) => {
  await create(page);
  await page.getByLabel('Section 2 bars', { exact: true }).fill('8');
  await page.getByRole('button', { name: 'Use these sections', exact: true }).click();
  await page.locator('.roadmap-notes').first().fill('After-acceptance note');
  await page.getByRole('button', { name: 'Slice lyrics', exact: true }).click();
  await expect(page.getByLabel('Section 1 notes', { exact: true })).toHaveValue(
    'After-acceptance note',
  );
  await page.getByLabel('Section 1 bars', { exact: true }).fill('12');
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  await expect(page.locator('.roadmap-bars').first()).toHaveValue('8');
  await expect(page.getByRole('button', { name: 'Slice lyrics', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Slice lyrics', exact: true }).click();
  await expect(page.getByLabel('Section 1 bars', { exact: true })).toHaveValue('12');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Discard proposal', exact: true }).click();
  await expect(page.locator('.roadmap-bars').first()).toHaveValue('8');
  await expect(page.locator('.roadmap-notes').first()).toHaveValue('After-acceptance note');
  await expect(page.getByRole('button', { name: 'Slice lyrics', exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Slice lyrics', exact: true }).locator('.dot'),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Slice lyrics', exact: true }).click();
  await page.getByLabel('Section 1 bars', { exact: true }).fill('13');
  await page.getByRole('button', { name: 'Use these sections', exact: true }).click();
  await expect(page.locator('.roadmap-bars').first()).toHaveValue('13');
  await expect(page.getByRole('button', { name: 'Slice lyrics', exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Slice lyrics', exact: true }).locator('.dot'),
  ).toHaveCount(0);
});

test('late automatic analysis preserves edits and undo history made to its pending proposal', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const control = window as Window & { holdAnalysis?: boolean; releaseAnalysis?: () => void };
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener(
          'message',
          (event) => {
            if (!control.holdAnalysis) return;
            event.stopImmediatePropagation();
            control.releaseAnalysis = () => {
              control.holdAnalysis = false;
              this.dispatchEvent(new MessageEvent('message', { data: event.data }));
            };
          },
          { capture: true },
        );
      }
    };
  });
  await create(page);
  await page.evaluate(() => {
    (window as Window & { holdAnalysis?: boolean }).holdAnalysis = true;
  });
  await page.getByRole('button', { name: 'Auto-section lyrics', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => typeof (window as Window & { releaseAnalysis?: () => void }).releaseAnalysis,
      ),
    )
    .toBe('function');
  await page.getByLabel('Section 2 bars', { exact: true }).fill('13');
  await page.evaluate(() =>
    (window as Window & { releaseAnalysis?: () => void }).releaseAnalysis?.(),
  );
  await expect(page.locator('.structure-panel .notice')).toContainText('proposal changed');
  await expect(page.getByLabel('Section 2 bars', { exact: true })).toHaveValue('13');
  await expect(page.getByRole('button', { name: 'Undo slicing edit' })).toBeEnabled();
});

test('changing the accepted arrangement cannot silently overwrite a pending slicing proposal', async ({
  page,
}) => {
  await create(page);
  await page.getByLabel('Section 2 bars', { exact: true }).fill('8');
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  await page.locator('.roadmap-bars').first().fill('9');
  await page.getByRole('button', { name: 'Slice lyrics', exact: true }).click();
  await expect(page.locator('.callout')).toContainText('Your accepted chart changed');
  await page.getByRole('button', { name: 'Use these sections', exact: true }).click();
  await expect(page.locator('.error-text')).toContainText('stale');
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  await expect(page.locator('.roadmap-bars').first()).toHaveValue('9');
});
