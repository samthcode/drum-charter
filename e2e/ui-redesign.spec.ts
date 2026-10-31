import { choose } from './select-helper';
import { expect, test, type Locator, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

async function inViewport(locator: Locator, page: Page) {
  const box = await locator.boundingBox();
  const viewport = page.viewportSize()!;
  expect(box).not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1);
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
}

for (const { name, viewport } of [
  { name: 'desktop', viewport: { width: 1366, height: 768 } },
  { name: 'phone', viewport: { width: 390, height: 844 } },
]) {
  test(`${name}: compact form, dialog actions and section counts in both themes`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
    await page.goto('/new');
    await inViewport(page.getByRole('button', { name: 'Create chart', exact: true }), page);
    await page.getByLabel('Song title', { exact: true }).fill('Paper test');
    await page.getByRole('button', { name: 'Create chart', exact: true }).click();
    await expect(page.locator('.editor-title-row h1')).toHaveText('Paper test');
    if (name === 'phone') await page.getByRole('button', { name: 'Arrange', exact: true }).click();
    await page.getByLabel('New section bars', { exact: true }).fill('8');
    await page.locator('.add-section').getByRole('button', { name: 'Add section' }).click();
    const count = page.locator('.section-bars input');
    await expect(count).toHaveValue('8');
    expect(
      Number(await count.evaluate((el) => getComputedStyle(el).fontWeight)),
    ).toBeGreaterThanOrEqual(700);
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    await expect(page.locator('.live-preview .paper-count')).toHaveText('8 bars');
    await page.getByRole('button', { name: 'Edit', exact: true }).click();

    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((value) => {
        localStorage.setItem('drumcharter-theme', value);
        document.documentElement.dataset.theme = value;
        window.dispatchEvent(new Event('drumcharter-theme'));
      }, theme);
      await page.screenshot({ path: test.info().outputPath(`${name}-${theme}-editor.png`) });
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    }

    await page.getByRole('button', { name: 'Add lyrics', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Add lyrics or an outline' });
    await expect(dialog).toBeVisible();
    await inViewport(dialog.getByRole('button', { name: 'Use these lyrics' }), page);
    await dialog.getByLabel('Lyrics / outline', { exact: false }).fill('Line one\nLine two');
    await dialog.getByRole('checkbox', { name: /permission to use/ }).check();
    await expect(dialog.getByRole('button', { name: 'Use these lyrics' })).toBeEnabled();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('link', { name: 'Preview / Export' }).click();
    await expect(page.locator('.export-preview .paper-count')).toHaveText('8 bars');
    const heading = page.locator('.export-preview .section-heading');
    const normal = await heading.evaluate(
      (el) => getComputedStyle(el.closest('.paper-section')!).marginTop,
    );
    await choose(page, 'Spacing', 'compact');
    const compact = await heading.evaluate(
      (el) => getComputedStyle(el.closest('.paper-section')!).marginTop,
    );
    expect(parseFloat(compact)).toBeLessThan(parseFloat(normal));
    await expect(page.locator('.export-preview .paper-musical')).toContainText('4/4');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
  });
}

test('system appearance follows the operating system while print stays light', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await expect(page.getByRole('button', { name: /Theme: system/ })).toBeVisible();
  const dark = await page.locator('body').evaluate((el) => getComputedStyle(el).backgroundColor);
  await page.emulateMedia({ colorScheme: 'light' });
  const light = await page.locator('body').evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(dark).not.toEqual(light);
  await page.getByRole('button', { name: /Explore an original demo/ }).click();
  await page.emulateMedia({ media: 'print', colorScheme: 'dark' });
  expect(
    await page
      .locator('.chart-paper')
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor),
  ).toBe('rgb(255, 255, 255)');
});
