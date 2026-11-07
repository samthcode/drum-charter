import { expect, test, type Page, type Locator } from '@playwright/test';
import { choose } from './select-helper';
import AxeBuilder from '@axe-core/playwright';

async function openDemo(page: Page) {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/');
  await page.getByRole('button', { name: /Explore an original demo/ }).click();
  await page.getByRole('link', { name: 'Preview / Export' }).click();
  await page.waitForURL('**/export');
}
async function openLook(page: Page) {
  await page.waitForURL('**/export');
  await page.getByRole('button', { name: 'Customize chart look', exact: true }).click();
  await page.waitForURL('**/look');
  return page.getByRole('region', { name: 'Chart look', exact: true });
}
async function range(scope: Locator, name: string, value: string) {
  await scope.getByRole('slider', { name, exact: true }).fill(value);
}
const fontSize = (locator: Locator) =>
  locator.evaluate((element) => parseFloat(getComputedStyle(element).fontSize));

test('live section editing applies sizes and visibility, persists across reload, and cancels safely', async ({
  page,
}) => {
  await openDemo(page);
  const sheet = page.locator('.export-preview .chart-paper');
  const originalSize = await fontSize(sheet.locator('.paper-count').first());
  let dialog = await openLook(page);
  await dialog.getByRole('tab', { name: 'Sizes & space' }).click();
  await range(dialog, 'Bar count size', '200');
  const example = dialog.getByLabel('Chart look example');
  expect(await fontSize(example.locator('.paper-count'))).toBeCloseTo(originalSize * 2, 1);
  await range(dialog, 'Performance note size', '150');
  await dialog.getByRole('tab', { name: 'Show & hide' }).click();
  await dialog.getByRole('checkbox', { name: 'Section BPM & meter', exact: true }).uncheck();
  await dialog
    .getByRole('checkbox', { name: 'Lyric cues (including section overrides)', exact: true })
    .uncheck();
  await expect(example.locator('.paper-musical')).toHaveCount(0);
  await expect(example.locator('.paper-lyrics')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Apply to chart', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  expect(await fontSize(sheet.locator('.paper-count').first())).toBeCloseTo(originalSize * 2, 1);
  await expect(sheet.locator('.paper-musical')).toHaveCount(0);
  await expect(sheet.locator('.paper-lyrics')).toHaveCount(0);
  await expect(
    page.getByRole('status', { name: 'Saved on this device', exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(sheet.locator('.paper-lyrics')).toHaveCount(0);
  expect(await fontSize(sheet.locator('.paper-count').first())).toBeCloseTo(originalSize * 2, 1);
  dialog = await openLook(page);
  await dialog.getByRole('button', { name: /Just the roadmap/ }).click();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await fontSize(sheet.locator('.paper-count').first())).toBeCloseTo(originalSize * 2, 1);
});

test('presets can be saved, renamed, updated, reused, and deleted; new charts inherit the default', async ({
  page,
}) => {
  await openDemo(page);
  const firstExport = page.url();
  let dialog = await openLook(page);
  await dialog.getByRole('button', { name: /Stage reader/ }).click();
  await dialog.getByRole('tab', { name: 'Presets', exact: true }).click();
  await dialog.getByRole('button', { name: 'Use for new charts', exact: true }).click();
  await dialog.getByLabel('New preset name', { exact: true }).fill('Gig look');
  await dialog.getByRole('button', { name: 'Save new preset', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('Preset added');
  const savedSelect = dialog.getByRole('button', { name: /^Saved preset/ });
  await savedSelect.click();
  await page.getByRole('option', { name: 'Gig look', exact: true }).click();
  await dialog.getByLabel('Preset name', { exact: true }).fill('Big stage');
  await dialog.getByRole('button', { name: 'Rename preset', exact: true }).click();
  await expect(savedSelect).toContainText('Big stage');
  await dialog.getByRole('tab', { name: 'Sizes & space' }).click();
  await range(dialog, 'Bar count size', '250');
  await dialog.getByRole('tab', { name: 'Presets', exact: true }).click();
  await dialog.getByRole('button', { name: 'Update preset with this look', exact: true }).click();
  await dialog.getByRole('button', { name: 'Apply to chart', exact: true }).click();
  await page.getByRole('link', { name: 'New chart', exact: true }).click();
  await page.waitForURL('**/new');
  await page.getByLabel('Song title', { exact: true }).fill('Another song');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await page.getByRole('link', { name: 'Preview / Export' }).click();
  dialog = await openLook(page);
  await dialog.getByRole('tab', { name: 'Sizes & space' }).click();
  await expect(dialog.getByRole('slider', { name: 'Bar count size', exact: true })).toHaveValue(
    '190',
  );
  await dialog.getByRole('tab', { name: 'Presets', exact: true }).click();
  await dialog.getByRole('button', { name: /^Saved preset/ }).click();
  await page.getByRole('option', { name: 'Big stage', exact: true }).click();
  await dialog.getByRole('button', { name: 'Load preset', exact: true }).click();
  await dialog.getByRole('tab', { name: 'Sizes & space' }).click();
  await expect(dialog.getByRole('slider', { name: 'Bar count size', exact: true })).toHaveValue(
    '250',
  );
  await dialog.getByRole('tab', { name: 'Presets', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delete preset', exact: true }).click();
  await dialog.getByRole('button', { name: 'Confirm delete preset', exact: true }).click();
  await dialog.getByRole('button', { name: 'Apply to chart', exact: true }).click();
  await expect(
    page.getByRole('status', { name: 'Saved on this device', exact: true }),
  ).toBeVisible();
  await page.goto(firstExport);
  dialog = await openLook(page);
  await dialog.getByRole('tab', { name: 'Sizes & space' }).click();
  await expect(dialog.getByRole('slider', { name: 'Bar count size', exact: true })).toHaveValue(
    '250',
  );
});

for (const width of [1440, 390]) {
  for (const dark of [false, true]) {
    test(`chart look is keyboard accessible with no overflow at ${width}px, ${dark ? 'dark' : 'light'}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 1000 });
      await openDemo(page);
      await page.evaluate((dark) => {
        document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      }, dark);
      const dialog = await openLook(page);
      const look = dialog.getByRole('tab', { name: 'Look', exact: true });
      await look.focus();
      await page.keyboard.press('ArrowRight');
      await expect(dialog.getByRole('tab', { name: 'Sizes & space' })).toBeFocused();
      await range(dialog, 'Bar count size', '300');
      await range(dialog, 'Section name size', '240');
      for (const tab of ['Look', 'Sizes & space', 'Show & hide', 'Presets']) {
        await dialog.getByRole('tab', { name: tab, exact: true }).click();
        expect(
          (await new AxeBuilder({ page }).include('section[aria-label="Chart look"]').analyze())
            .violations,
        ).toEqual([]);
        expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
          true,
        );
      }
      await page.screenshot({ path: test.info().outputPath('chart-look.png'), fullPage: true });
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(dialog).not.toBeVisible();
    });
  }
}

test('custom look survives print media and saved versions retain their appearance', async ({
  page,
}) => {
  await openDemo(page);
  const dialog = await openLook(page);
  await dialog.getByRole('button', { name: /Session notebook/ }).click();
  await dialog.getByRole('button', { name: 'Apply to chart', exact: true }).click();
  const section = page.locator('.export-preview .paper-section').first();
  const before = await section.evaluate((element) => ({
    background: getComputedStyle(element).backgroundColor,
    font: getComputedStyle(element).fontFamily,
    padding: getComputedStyle(element).padding,
  }));
  await page.emulateMedia({ media: 'print' });
  expect(
    await section.evaluate((element) => ({
      background: getComputedStyle(element).backgroundColor,
      font: getComputedStyle(element).fontFamily,
      padding: getComputedStyle(element).padding,
    })),
  ).toEqual(before);
  await page.emulateMedia({ media: 'screen' });
  await page.getByRole('link', { name: 'Back to editor', exact: true }).click();
  await page.getByRole('button', { name: 'Save version', exact: true }).click();
  await page.getByRole('link', { name: 'Preview / Export' }).click();
  const editor = await openLook(page);
  await editor.getByRole('button', { name: /Just the roadmap/ }).click();
  await editor.getByRole('button', { name: 'Apply to chart', exact: true }).click();
  await page.getByRole('button', { name: /^Content version/ }).click();
  await page.getByRole('option', { name: /Saved version 1/ }).click();
  await expect(
    page.getByRole('button', { name: 'Customize chart look', exact: true }),
  ).toBeDisabled();
  await expect(page.locator('.export-preview .paper-lyrics').first()).toBeVisible();
  expect(await section.evaluate((element) => getComputedStyle(element).fontFamily)).toContain(
    'Georgia',
  );
});

test('a default look can be prepared in Settings before the first chart', async ({ page }) => {
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Edit default chart look', exact: true }).click();
  const dialog = page.getByRole('region', { name: 'Chart look', exact: true });
  await dialog.getByRole('button', { name: /Ink saver/ }).click();
  await dialog.getByRole('button', { name: 'Save default look', exact: true }).click();
  await expect(
    page.getByRole('status', { name: 'Saved on this device', exact: true }),
  ).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Edit default chart look', exact: true }).click();
  await expect(dialog.getByRole('button', { name: /Ink saver/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('link', { name: 'New chart', exact: true }).click();
  await page.waitForURL('**/new');
  await page.getByLabel('Song title', { exact: true }).fill('First chart');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await page.getByRole('link', { name: 'Preview / Export' }).click();
  await page.waitForURL('**/export');
  await expect(page.locator('.export-preview .chart-paper')).toHaveClass(/paper-monochrome/);
});

test('appearance page opened from the editor updates the chart', async ({ page }) => {
  await openDemo(page);
  await page.getByRole('link', { name: 'Back to editor', exact: true }).click();
  await page.waitForURL('**/edit');
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'Customize chart look' }).click();
  await expect(page.getByRole('region', { name: 'Chart look', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('link', { name: 'Back to editor', exact: true }).click();
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  const previewToggle = page.getByRole('button', { name: 'Live preview', exact: true });
  if ((await previewToggle.getAttribute('aria-pressed')) === 'false') await previewToggle.click();
  const preview = page.getByRole('complementary', { name: 'Live document preview' });
  await preview.getByRole('button', { name: 'Customize chart look', exact: true }).click();
  const dialog = page.getByRole('region', { name: 'Chart look', exact: true });
  await dialog.getByRole('button', { name: /Ink saver/ }).click();
  await dialog.getByRole('button', { name: 'Apply to chart', exact: true }).click();
  await page.waitForURL('**/export');
  await expect(page.locator('.export-preview .chart-paper')).toHaveClass(/paper-monochrome/);
});

for (const width of [390, 1440]) {
  test(`fonts update and preview stays visible while scrolling controls at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openDemo(page);
    const editor = await openLook(page);
    const sample = editor.getByRole('region', { name: 'Chart look example' });
    const before = await sample.boundingBox();
    const paper = sample.locator('.chart-paper');
    const paperWidth = (await paper.boundingBox())!.width;
    for (const [value, family] of [
      ['serif', 'Georgia'],
      ['mono', 'Courier'],
      ['sans', 'Arial'],
    ]) {
      await choose(editor, 'Typeface', value);
      for (const selector of ['.chart-paper', '.section-heading h2', '.paper-lyrics p']) {
        await expect(sample.locator(selector)).toHaveCSS('font-family', new RegExp(family));
      }
      expect((await paper.boundingBox())!.width).toBeCloseTo(paperWidth, 0);
      const after = await sample.boundingBox();
      expect(after!.y).toBeCloseTo(before!.y, 0);
      expect(after!.y + after!.height).toBeLessThan(844);
    }
    await editor.getByRole('tab', { name: 'Sizes & space' }).click();
    await range(editor, 'Base font size', '20');
    await range(editor, 'Performance note size', '240');
    await range(editor, 'Section padding', '28');
    expect((await paper.boundingBox())!.width).toBeCloseTo(paperWidth, 0);
    await editor.getByRole('button', { name: 'Show full example', exact: true }).click();
    expect((await paper.boundingBox())!.width).toBeCloseTo(paperWidth, 0);
    // Taller content scrolls at its real size instead of shrinking the whole sheet.
    await sample.locator('.paper-footer').scrollIntoViewIfNeeded();
    await expect(sample.locator('.paper-footer')).toBeInViewport();
    expect((await sample.boundingBox())!.y).toBeCloseTo(before!.y, 0);
    await range(editor, 'Section corner radius', '12');
    expect((await sample.boundingBox())!.y).toBeCloseTo(before!.y, 0);
    await expect(sample.locator('.paper-section')).toHaveCSS('border-radius', '12px');
    const apply = await editor
      .getByRole('button', { name: 'Apply to chart', exact: true })
      .boundingBox();
    const nav = await page.getByRole('navigation', { name: 'Main navigation' }).boundingBox();
    if (width === 390) expect(apply!.y + apply!.height).toBeLessThanOrEqual(nav!.y);
    await page.screenshot({ path: test.info().outputPath('always-visible-example.png') });
    await editor.getByRole('tab', { name: 'Look', exact: true }).click();
    await choose(editor, 'Typeface', 'mono');
    await editor.getByRole('button', { name: 'Apply to chart', exact: true }).click();
    await page.waitForURL('**/export');
    await expect(page.locator('.export-preview .section-heading h2').first()).toHaveCSS(
      'font-family',
      /Courier/,
    );
  });
}
