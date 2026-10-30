import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

for (const { name, viewport, theme } of [
  { name: 'desktop-light', viewport: { width: 1366, height: 768 }, theme: 'light' },
  { name: 'phone-dark', viewport: { width: 390, height: 844 }, theme: 'dark' },
]) {
  test(`${name}: tempo controls stay grouped and usable while measuring`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.addInitScript((value) => localStorage.setItem('drumcharter-theme', value), theme);
    await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
    await page.goto('/new');
    await page.getByLabel('Song title', { exact: true }).fill('Tempo design');
    await page.getByRole('button', { name: 'Create chart', exact: true }).click();
    await page.getByRole('button', { name: 'Chart settings', exact: true }).click();
    const tempo = page.locator('.chart-tempo');
    await expect(tempo.getByLabel('BPM', { exact: true })).toBeVisible();
    await expect(tempo.getByLabel('BPM beat unit', { exact: true })).toBeVisible();
    const tap = tempo.getByRole('button', { name: 'Tap BPM', exact: true });
    const start = new Date('2026-10-30T12:00:00Z');
    await page.clock.install({ time: start });
    await page.clock.pauseAt(new Date(start.getTime() + 1000));
    for (let i = 0; i < 4; i++) {
      if (i) await page.clock.runFor(500);
      await tap.press('Space');
    }
    await expect(tempo.getByRole('status')).toHaveText('120 BPM');
    await page.clock.resume();
    await expect(tempo.getByRole('button', { name: 'Apply 120 BPM to chart' })).toBeVisible();
    await tempo.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath(`${name}-tempo.png`) });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    const results = await new AxeBuilder({ page })
      .include('.chart-tempo')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
    await tempo.getByRole('button', { name: 'Open tap tempo dialog' }).click();
    const dialog = page.getByRole('dialog', { name: 'Tap tempo' });
    await expect(dialog.getByRole('button', { name: 'Tap the beat' })).toBeFocused();
    await expect(dialog.locator('.tempo-measurement')).toContainText('Waiting for four taps');
    await page.screenshot({ path: test.info().outputPath(`${name}-dialog.png`) });
    const apply = await dialog.getByRole('button', { name: 'Apply to chart' }).boundingBox();
    expect(apply!.y + apply!.height).toBeLessThanOrEqual(viewport.height);
    await page.keyboard.press('Escape');
    await expect(tempo.getByRole('button', { name: 'Open tap tempo dialog' })).toBeFocused();
  });
}
