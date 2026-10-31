import { expect, firefox, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const lyrics =
  '[Verse]\nCopper lanterns light the road\nQuiet footsteps carry home\nMorning opens every door\nLeave the rain upon the shore\n\n[Chorus]\nKeep a little time alive\nLet the rhythm be our guide';

async function create(page: Page, withLyrics: boolean) {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Editor navigation');
  if (withLyrics) await page.getByLabel('Lyrics or outline (optional)').fill(lyrics);
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.locator('.editor-title-text h1')).toHaveText('Editor navigation');
}

for (const engine of ['chromium', 'firefox'] as const) {
  test(`${engine}: slicing stays first and Source lyrics stays readable across layouts`, async ({
    browser: chromiumBrowser,
    baseURL,
  }) => {
    const ownBrowser =
      engine === 'firefox'
        ? await firefox.launch({ executablePath: firefox.executablePath(), args: [] })
        : null;
    const context = await (ownBrowser ?? chromiumBrowser).newContext({ baseURL });
    const page = await context.newPage();
    try {
      await create(page, true);
      await expect(page.locator('.slice-block')).toHaveCount(4);
      await page.getByLabel('Section 2 bars', { exact: true }).fill('8');
      await page.getByRole('button', { name: 'Use these sections', exact: true }).click();
      const navigation = page.getByRole('navigation', { name: 'Chart editing views' });
      const slice = navigation.getByRole('button', { name: 'Slice lyrics', exact: true });
      const source = navigation.getByRole('button', { name: 'Source lyrics', exact: true });
      for (const width of [1366, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(navigation.locator('button').first()).toHaveText('Slice lyrics');
        const firstFive = navigation.locator(':scope > button');
        expect((await firstFive.allTextContents()).slice(0, 5).map((text) => text.trim())).toEqual([
          'Slice lyrics',
          'Arrange',
          'Edit',
          'Preview',
          'Source lyrics',
        ]);
        await expect(source).toBeVisible();
        const label = (await source.locator('span').boundingBox())!;
        expect(label.width).toBeGreaterThan(45); // Not an icon-only / visually hidden label.
        expect(label.height).toBeGreaterThan(10);
        const sliceBox = (await slice.boundingBox())!;
        const sourceBox = (await source.boundingBox())!;
        if (width <= 760) expect(sourceBox.y).toBe(sliceBox.y);
        expect(sourceBox.x + sourceBox.width).toBeLessThanOrEqual(width);
        await source.focus();
        await source.press('Enter');
        const dialog = page.getByRole('dialog', { name: 'Add lyrics or an outline', exact: true });
        await expect(dialog).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(source).toBeFocused();
        await page.getByRole('button', { name: 'More chart actions' }).click();
        await expect(page.locator('.chart-actions-panel')).not.toContainText(/Revisit|Reslice/i);
        await page.keyboard.press('Escape');
        const a11y = await new AxeBuilder({ page })
          .include('.editor-tabs')
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(a11y.violations).toEqual([]);
        await page.screenshot({ path: test.info().outputPath(`${engine}-tabs-${width}.png`) });
      }
      await slice.click();
      await expect(slice).toHaveAttribute('aria-current', 'page');
      await expect(page.getByLabel('Section 1 bars', { exact: true })).toHaveValue('8');
      await page.getByLabel('Section 1 bars', { exact: true }).fill('12');
      await navigation.getByRole('button', { name: 'Arrange', exact: true }).click();
      await expect(page.locator('.roadmap-bars').first()).toHaveValue('8');
      await slice.click();
      await expect(page.getByLabel('Section 1 bars', { exact: true })).toHaveValue('12');
    } finally {
      await context.close();
      await ownBrowser?.close();
    }
  });

  test(`${engine}: blank charts retain first-position slicing and an Add lyrics action`, async ({
    browser: chromiumBrowser,
    baseURL,
  }) => {
    const ownBrowser =
      engine === 'firefox'
        ? await firefox.launch({ executablePath: firefox.executablePath(), args: [] })
        : null;
    const context = await (ownBrowser ?? chromiumBrowser).newContext({
      baseURL,
      viewport: { width: 320, height: 740 },
    });
    const page = await context.newPage();
    try {
      await create(page, false);
      const navigation = page.getByRole('navigation', { name: 'Chart editing views' });
      await expect(navigation.locator('button').first()).toHaveText('Slice lyrics');
      await navigation.getByRole('button', { name: 'Slice lyrics', exact: true }).click();
      await expect(page.locator('.structure-panel')).toBeVisible();
      await navigation.getByRole('button', { name: 'Add lyrics', exact: true }).click();
      await expect(
        page.getByRole('dialog', { name: 'Add lyrics or an outline', exact: true }),
      ).toBeVisible();
    } finally {
      await context.close();
      await ownBrowser?.close();
    }
  });
}
