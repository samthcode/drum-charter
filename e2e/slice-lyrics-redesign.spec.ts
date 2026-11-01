import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import type { Library } from '../src/lib/model';
import { choose } from './select-helper';

const lyrics =
  '[Verse]\nCopper lanterns light the road\nQuiet footsteps carry home\nMorning opens every door\nLeave the rain upon the shore\n\n[Chorus]\nKeep a little time alive\nLet the rhythm be our guide';
const saved = (page: Page) =>
  expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
const slice = (page: Page) =>
  page.getByRole('button', { name: 'Slice lyrics', exact: true }).click();
async function create(page: Page, text = lyrics) {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Lyric sections rehearsal');
  await page.getByLabel('Lyrics or outline (optional)').fill(text);
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Revert to analysis', exact: true })).toBeEnabled();
}
async function library(page: Page): Promise<Library> {
  await saved(page);
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('drumcharter', 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const get = db.transaction('library').objectStore('library').get('root');
          get.onsuccess = () => {
            resolve(get.result);
            db.close();
          };
          get.onerror = () => reject(get.error);
        };
      }),
  );
}
async function manual(page: Page) {
  await page.getByRole('button', { name: 'Slice original lyrics', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Slice original lyrics', exact: true });
  await expect(dialog.getByRole('status')).toHaveText('1 section');
  return dialog;
}

test('direct edits, shared chart history, persistent original baseline and prepared versions', async ({
  page,
}) => {
  await create(page);
  await expect(page.getByRole('button', { name: 'Discard proposal', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Use these sections', exact: true })).toHaveCount(
    0,
  );
  await page.getByLabel('Section 2 bars', { exact: true }).fill('8');
  await page.getByLabel('Section 2 notes', { exact: true }).fill('Keep my note');
  await page.getByRole('button', { name: 'Save version', exact: true }).click();
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  await expect(page.locator('.roadmap-bars').first()).toHaveValue('8');
  await expect(page.locator('.roadmap-notes').first()).toHaveValue('Keep my note');
  await saved(page);
  await page.reload();
  await slice(page);
  await expect(page.getByLabel('Section 2 bars', { exact: true })).toHaveValue('8');
  const before = await library(page);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Revert to analysis', exact: true }).click();
  await expect(page.getByLabel('Section 2 bars', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Section 2 notes', { exact: true })).toHaveValue('');
  await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
  await expect(page.getByLabel('Section 2 bars', { exact: true })).toHaveValue('8');
  await page.getByRole('button', { name: 'Redo chart change', exact: true }).click();
  await expect(page.getByLabel('Section 2 bars', { exact: true })).toHaveValue('');
  const after = await library(page);
  expect(after.versions).toEqual(before.versions);
  expect(after.charts[0].analysisBaseline).toEqual(before.charts[0].analysisBaseline);
});

test('duplicating preserves current work under the same library song and allows independent reversion', async ({
  page,
}) => {
  await create(page);
  await page.getByLabel('Section 2 bars', { exact: true }).fill('13');
  await page.getByLabel('Section 2 notes', { exact: true }).fill('Current work');
  const originalUrl = page.url();
  await page.getByRole('button', { name: 'Duplicate chart', exact: true }).click();
  await expect(page).not.toHaveURL(originalUrl);
  await slice(page);
  await expect(page.getByLabel('Section 2 bars', { exact: true })).toHaveValue('13');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Revert to analysis', exact: true }).click();
  const data = await library(page);
  expect(data.charts).toHaveLength(2);
  expect(data.songs).toHaveLength(1);
  expect(data.charts[0].songId).toBe(data.charts[1].songId);
  expect(data.charts[1].content.sections[1].bars).toBe(13);
  expect(data.charts[1].content.sections[1].notes).toBe('Current work');
  await page.goto('/');
  await expect(page.locator('.song-row .chart-links a')).toHaveCount(2);
});

test('Done opens Arrange without applying another edit or changing saved work', async ({
  page,
}) => {
  await create(page);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await slice(page);
  await page.getByLabel('Section 2 notes', { exact: true }).fill('Ready to arrange');
  const before = await library(page);
  await page.locator('.slicing-toolbar').getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Arrange', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.locator('.roadmap-notes').first()).toHaveValue('Ready to arrange');
  expect(await library(page)).toEqual(before);
  await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
  await expect(page.locator('.roadmap-notes').first()).toHaveValue('');
});

test('scrolling upward in the sections canvas continues to the page without moving the cursor', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await create(
    page,
    Array.from(
      { length: 18 },
      (_, index) =>
        `[Verse]\nRehearsal passage ${index + 1}\nAnother line to play\nKeep the rhythm steady\nCarry the song away`,
    ).join('\n\n'),
  );
  // Slice blocks are direct children of the independently scrolling lyric canvas.
  const canvas = page.locator('.slice-block').first().locator('..');
  await expect
    .poll(() => canvas.evaluate((element) => element.scrollHeight > element.clientHeight))
    .toBe(true);
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  await canvas.evaluate((element) => {
    element.scrollTop = 300;
  });
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.6, Math.max(100, box.y) + 100);
  const pageTop = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, -150);
  await expect.poll(() => canvas.evaluate((element) => element.scrollTop)).toBeLessThan(300);
  expect(await page.evaluate(() => scrollY)).toBe(pageTop);
  await page.mouse.wheel(0, -1000);
  await expect.poll(() => canvas.evaluate((element) => element.scrollTop)).toBe(0);
  await page.mouse.wheel(0, -1000);
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
});

for (const width of [1440, 390, 320]) {
  test(`tab stays in place and UI/manual draft is accessible at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await create(page);
    const done = page
      .locator('.slicing-toolbar')
      .getByRole('button', { name: 'Done', exact: true });
    if (width <= 760) expect((await done.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await done.click();
    await expect(page.getByRole('button', { name: 'Arrange', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await page.evaluate(() => scrollTo(0, 0));
    const before = await page.evaluate(() => scrollY);
    await slice(page);
    await page.waitForTimeout(200); // Allow any mount-scheduled scrolling to execute.
    expect(await page.evaluate(() => scrollY)).toBe(before);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    if (width <= 760) {
      for (const control of [
        page.getByRole('button', { name: 'Confirm Intro', exact: true }),
        page.getByRole('button', { name: /^Section 2 type:/ }),
        page.getByLabel('Section 2 bars', { exact: true }),
        page.getByLabel('Section 2 notes', { exact: true }),
      ])
        expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await page.screenshot({ path: test.info().outputPath(`sections-${width}.png`) });
    const dialog = await manual(page);
    const cut = dialog.getByRole('button', { name: 'Cut after lyric line 2', exact: true });
    await cut.focus();
    await cut.press('Enter');
    await expect(dialog.getByRole('status')).toHaveText('2 sections');
    await dialog.getByRole('button', { name: 'Undo draft cut' }).click();
    await expect(dialog.getByRole('status')).toHaveText('1 section');
    await dialog.getByRole('button', { name: 'Redo draft cut' }).click();
    await expect(dialog.getByRole('status')).toHaveText('2 sections');
    await page.screenshot({ path: test.info().outputPath(`manual-${width}.png`) });
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
      const result = await new AxeBuilder({ page })
        .exclude('nextjs-portal')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(result.violations).toEqual([]);
    }
    await dialog.getByRole('button', { name: 'Discard draft', exact: true }).click();
    expect(await library(page).then((lib) => lib.charts[0].workspace)).toBeNull();
  });
}

test('manual raw draft persists without touching the chart, discards cleanly, and replaces undoably', async ({
  page,
}) => {
  await create(page);
  await page.getByLabel('Section 2 bars', { exact: true }).fill('8');
  const before = (await library(page)).charts[0].content;
  let dialog = await manual(page);
  await expect(dialog.locator('[aria-label="Raw lyrics slicing draft"]')).not.toContainText(
    '[Verse]',
  );
  await dialog.getByRole('button', { name: 'Cut after lyric line 2', exact: true }).click();
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  expect((await library(page)).charts[0].content).toEqual(before);
  await page.reload();
  await slice(page);
  await page.getByRole('button', { name: 'Resume slicing draft' }).click();
  dialog = page.getByRole('dialog', { name: 'Slice original lyrics', exact: true });
  await expect(dialog.getByRole('status')).toHaveText('2 sections');
  await dialog.getByRole('button', { name: 'Discard draft', exact: true }).click();
  expect((await library(page)).charts[0].content).toEqual(before);
  dialog = await manual(page);
  await dialog.getByRole('button', { name: 'Cut after lyric line 3', exact: true }).click();
  await dialog.getByRole('button', { name: 'Replace current sections', exact: true }).click();
  await expect(page.locator('.slice-block')).toHaveCount(2);
  expect((await library(page)).charts[0].content.sections.map((s) => s.lines.length)).toEqual([
    3, 3,
  ]);
  await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
  expect((await library(page)).charts[0].content).toEqual(before);
  await page.getByRole('button', { name: 'Redo chart edit', exact: true }).click();
  await expect(page.locator('.slice-block')).toHaveCount(2);
});

test('manual draft creates a sibling variant and never replaces the original', async ({ page }) => {
  await create(page);
  await page.getByLabel('Section 2 notes', { exact: true }).fill('Original arrangement');
  const before = (await library(page)).charts[0].content;
  const dialog = await manual(page);
  await dialog.getByRole('button', { name: 'Cut after lyric line 2', exact: true }).click();
  await dialog.getByRole('button', { name: 'Create new chart variant', exact: true }).click();
  await expect(page.getByRole('button', { name: /Edit chart variant name/ })).toContainText(
    'hand-sliced',
  );
  const data = await library(page);
  expect(data.charts).toHaveLength(2);
  expect(data.charts[1].content).toEqual(before);
  expect(data.charts[1].workspace).toBeNull();
  expect(data.charts[0].content.sections.map((s) => s.lines.length)).toEqual([2, 4]);
  expect(data.charts[0].songId).toBe(data.charts[1].songId);
});

test('a retained draft becomes stale after direct edits and cannot overwrite them', async ({
  page,
}) => {
  await create(page);
  const dialog = await manual(page);
  await dialog.getByRole('button', { name: 'Cut after lyric line 2', exact: true }).click();
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByLabel('Section 2 notes', { exact: true }).fill('New current work');
  await page.getByRole('button', { name: 'Resume slicing draft' }).click();
  await expect(dialog).toContainText('chart changed since this draft began');
  await expect(
    dialog.getByRole('button', { name: 'Replace current sections', exact: true }),
  ).toBeDisabled();
  await dialog.getByRole('button', { name: 'Discard draft' }).click();
  await expect(page.getByLabel('Section 2 notes', { exact: true })).toHaveValue('New current work');
});

test('automatic suggestions support individual and atomic batch acceptance without changing cuts or assigned types', async ({
  page,
}) => {
  await create(
    page,
    'New words to start the day\nSome other things we want to say\n\nCarry all the light with me\nLet the river take us free\n\nDifferent words along the shore\nMorning opens every door\n\nCarry all the light with me\nLet the river take us free',
  );
  const dialog = await manual(page);
  for (const line of [2, 4, 6])
    await dialog.getByRole('button', { name: `Cut after lyric line ${line}`, exact: true }).click();
  await dialog.getByRole('button', { name: 'Replace current sections', exact: true }).click();
  const blocks = page.locator('.slice-block');
  await blocks.nth(1).getByText('Custom title (optional)').click();
  await page.getByLabel('Section 2 custom title', { exact: true }).fill('Big hook');
  await choose(page, 'Section 1 type', 'intro');
  const lines = await page.locator('.line-text').allTextContents();
  await expect(blocks.nth(1).getByText('Suggested type: Chorus')).toBeVisible();
  await expect(blocks.nth(3).getByText('Suggested type: Chorus')).toBeVisible();
  await expect(blocks.nth(1).getByRole('button', { name: /^Section 2 type:/ })).toContainText(
    'Unassigned',
  );
  await expect(page.getByRole('button', { name: /^Suggest type/ })).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Suggest section types', exact: true }),
  ).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('automatic-suggestions-desktop.png') });
  await page.setViewportSize({ width: 390, height: 900 });
  await blocks.nth(1).scrollIntoViewIfNeeded();
  expect(
    (await blocks.nth(1).getByRole('button', { name: 'Use type', exact: true }).boundingBox())!
      .height,
  ).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: test.info().outputPath('automatic-suggestions-mobile.png') });
  await blocks.nth(1).getByRole('button', { name: 'Use type' }).click();
  await expect(blocks.nth(1).locator('.slice-title strong')).toHaveText('Big hook');
  await expect(blocks.nth(3).getByText('Suggested type: Chorus')).toBeVisible();
  await expect(blocks.nth(0).getByRole('button', { name: /^Section 1 type:/ })).toContainText(
    'Intro',
  );
  expect(await page.locator('.line-text').allTextContents()).toEqual(lines);
  const beforeBatch = (await library(page)).charts[0].content.sections;
  await page.getByRole('button', { name: 'Apply all type suggestions', exact: true }).click();
  await expect(blocks.nth(3).getByRole('button', { name: /^Section 4 type:/ })).toContainText(
    'Chorus',
  );
  await expect(blocks.nth(2).getByRole('button', { name: /^Section 3 type:/ })).toContainText(
    'Verse',
  );
  expect(await page.locator('.line-text').allTextContents()).toEqual(lines);
  const applied = (await library(page)).charts[0].content.sections;
  await page.getByRole('button', { name: 'Undo chart change' }).click();
  expect((await library(page)).charts[0].content.sections).toEqual(beforeBatch);
  await page.getByRole('button', { name: 'Redo chart change' }).click();
  expect((await library(page)).charts[0].content.sections).toEqual(applied);
});
