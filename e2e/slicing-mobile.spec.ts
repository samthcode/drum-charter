import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

for (const width of [390, 360]) {
  test(`slicing at ${width}px opens on usable lyrics and keeps musical controls together`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
    await page.goto('/new');
    await page.getByLabel('Song title', { exact: true }).fill('Continuous source rehearsal');
    await page
      .getByLabel('Lyrics or outline (optional)')
      .fill(
        '[Verse]\nCopper lanterns light the road\nQuiet footsteps carry home\nMorning opens every door\nLeave the rain upon the shore\n\n[Chorus]\nKeep a little time alive\nLet the rhythm be our guide',
      );
    await page.getByRole('button', { name: 'Create chart', exact: true }).click();
    await expect(page.locator('.slice-block')).toHaveCount(4);
    // Opening the view must not auto-scroll; jump only in response to the outline action.
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await page.getByText('Song outline · 4 items', { exact: true }).click();
    await page.getByRole('button', { name: /02 Verse 1/ }).click();
    await expect
      .poll(async () => (await page.locator('.line-text').first().boundingBox())!.y)
      .toBeLessThan(700);
    const first = await page.locator('.line-text').first().boundingBox();
    const toolbar = await page.locator('.slicing-toolbar').boundingBox();
    expect(first!.y).toBeGreaterThan(toolbar!.y + toolbar!.height);
    await page
      .locator('.slice-block')
      .nth(1)
      .locator('summary')
      .filter({ hasText: 'Tempo / meter changes' })
      .click();
    await page.getByLabel('Section 2 BPM', { exact: true }).fill('91.5');
    await page.getByLabel('Section 2 meter', { exact: true }).fill('6/8');
    await page.getByLabel('Section 2 bars', { exact: true }).fill('8');
    await expect(page.getByLabel('Section 2 BPM', { exact: true })).toHaveValue('91.5');
    await expect(page.getByLabel('Section 2 meter', { exact: true })).toHaveAttribute(
      'aria-invalid',
      'false',
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
      const result = await new AxeBuilder({ page })
        .exclude('nextjs-portal')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(result.violations).toEqual([]);
      await page.screenshot({ path: test.info().outputPath(`slicing-${width}-${theme}.png`) });
    }
  });
}
