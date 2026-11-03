import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('library table groups chart and song actions distinctly across viewports', async ({
  page,
}) => {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/');
  await page.getByRole('button', { name: /Explore an original demo/ }).click();
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'Duplicate chart', exact: true }).click();
  await expect(page.getByRole('button', { name: /Edit chart variant name/ })).toHaveAccessibleName(
    /Rehearsal roadmap \(copy\)/,
  );
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto('/');
  const table = page.getByRole('table', { name: 'Saved songs and charts' });
  await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Song actions' })).toBeVisible();
  const song = page.locator('.song-row').filter({ hasText: 'Northbound' });
  await expect(song.locator('.chart-links a')).toHaveCount(2);
  await expect(song.locator('.chart-delete')).toHaveText(['Delete chart', 'Delete chart']);
  await expect(song.locator('.remove-song')).toHaveText('Remove song');
  for (const { width, theme } of [
    { width: 1440, theme: 'light' },
    { width: 1000, theme: 'dark' },
    { width: 680, theme: 'light' },
    { width: 320, theme: 'dark' },
  ]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(
      (value) => document.documentElement.setAttribute('data-theme', value),
      theme,
    );
    await expect(
      page
        .locator('.library-quick-actions')
        .getByRole('button', { name: /Explore an original demo/ }),
    ).toBeVisible();
    await expect(song.locator('.chart-delete').first()).toBeVisible();
    await expect(song.locator('.remove-song')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    expect(await song.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    const chartRow = await song.locator('.chart-link-row').first().boundingBox();
    const chartCell = await song.locator('.chart-links').boundingBox();
    expect(chartRow!.x).toBeGreaterThanOrEqual(chartCell!.x);
    expect(chartRow!.x + chartRow!.width).toBeLessThanOrEqual(chartCell!.x + chartCell!.width);
    const accessibility = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(accessibility.violations).toEqual([]);
    await table.scrollIntoViewIfNeeded();
    if (width === 1440 || width === 320)
      await page.screenshot({ path: test.info().outputPath(`library-${width}.png`) });
  }
  await song.locator('.chart-delete').first().click();
  const chartDialog = page.getByRole('dialog', { name: 'Delete chart?' });
  await expect(chartDialog).toContainText('other chart variants stay');
  await chartDialog.getByRole('button', { name: 'Cancel' }).click();
  await song.locator('.remove-song').click();
  const songDialog = page.getByRole('dialog', { name: 'Remove song?' });
  await expect(songDialog).toContainText('all 2 of its chart variants');
  await songDialog.getByRole('button', { name: 'Cancel' }).click();
});

test('slicing controls stay aligned for double-digit sections and narrow screens', async ({
  page,
}) => {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Long arrangement');
  const lyrics = Array.from(
    { length: 15 },
    (_, i) => `[Verse]\nOriginal line ${i + 1}\nAnother line ${i + 1}`,
  ).join('\n\n');
  await page.getByLabel('Lyrics or outline (optional)').fill(lyrics);
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.locator('.slice-block').nth(14)).toBeVisible();
  for (const width of [1440, 1100, 900, 681, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const index of [1, 9, 10, 14, 16]) {
      const block = page.locator('.slice-block').nth(index - 1);
      if (await block.evaluate((el) => el.classList.contains('candidate-block'))) {
        await expect(block.getByRole('button', { name: /Confirm/ })).toBeVisible();
        continue;
      }
      const type = block.getByRole('button', { name: new RegExp(`^Section ${index} type:`) });
      const bars = block.getByLabel(`Section ${index} bars`, { exact: true });
      await expect(type).toBeVisible();
      await expect(bars).toBeVisible();
      const typeBox = await type.boundingBox();
      const barsBox = await bars.boundingBox();
      expect(Math.abs(typeBox!.y - barsBox!.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(typeBox!.height - barsBox!.height)).toBeLessThanOrEqual(1);
      expect(typeBox!.x + typeBox!.width).toBeLessThanOrEqual(barsBox!.x);
      expect(barsBox!.x + barsBox!.width).toBeLessThanOrEqual(width);
      expect(await block.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    if (width === 1440 || width === 320) {
      const accessibility = await new AxeBuilder({ page })
        .include('.slice-block:nth-child(14)')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(accessibility.violations).toEqual([]);
    }
    if (width === 1100 || width === 320) {
      await page.locator('.slice-block').nth(13).scrollIntoViewIfNeeded();
      await page.screenshot({ path: test.info().outputPath(`slicing-${width}.png`) });
    }
  }
  const bars14 = page.getByLabel('Section 14 bars', { exact: true });
  await bars14.fill('8');
  await expect(bars14).toHaveValue('8');
  await page.getByRole('button', { name: 'Undo chart change' }).click();
  await expect(bars14).toHaveValue('');
});
