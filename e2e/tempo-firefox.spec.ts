import { expect, firefox, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Use Firefox's own font metrics and form controls rather than a Chromium emulation.
test('Firefox: tempo labels never wrap and controls stay aligned at narrow widths', async ({
  baseURL,
}) => {
  const browser = await firefox.launch({ executablePath: firefox.executablePath(), args: [] });
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  try {
    await page.addInitScript(() => localStorage.setItem('drumcharter-theme', 'dark'));
    await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
    await page.goto('/new');
    await page.getByLabel('Song title', { exact: true }).fill('Firefox tempo');
    await page.getByRole('button', { name: 'Create chart', exact: true }).click();
    await page.getByLabel('BPM', { exact: true }).fill('82');
    const start = new Date('2026-10-30T12:00:00Z');
    await page.clock.install({ time: start });
    await page.clock.pauseAt(new Date(start.getTime() + 1000));
    for (let i = 0; i < 4; i++) {
      if (i) await page.clock.runFor(500);
      await page.getByRole('button', { name: 'Tap BPM', exact: true }).press('Space');
    }
    await expect(page.getByRole('button', { name: 'Use 120 BPM' })).toBeVisible();
    for (const width of [320, 360, 375, 390, 430, 650, 760, 761, 800, 930, 931, 1024]) {
      await page.setViewportSize({ width, height: 844 });
      const bpm = (await page.getByLabel('BPM', { exact: true }).boundingBox())!;
      const unit = (await page.getByRole('button', { name: 'BPM beat unit' }).boundingBox())!;
      const meter = (await page.getByLabel('Time signature', { exact: true }).boundingBox())!;
      const tap = (await page.getByRole('button', { name: 'Tap BPM', exact: true }).boundingBox())!;
      expect(unit.y, `meter/beat unit alignment at ${width}px`).toBe(meter.y);
      expect(bpm.y, `tap/BPM alignment at ${width}px`).toBe(tap.y);
      for (const box of [bpm, unit, meter, tap]) expect(box.height).toBe(width <= 760 ? 32 : 36);
      const label = page.locator('label').filter({ hasText: /^Time signature$/ });
      if (width > 760) {
        const textRects = await label.evaluate((element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return Array.from(range.getClientRects(), (rect) => ({
            left: rect.left,
            right: rect.right,
          }));
        });
        expect(textRects).toHaveLength(1);
        expect(textRects[0].left).toBeGreaterThanOrEqual(0);
        expect(textRects[0].right).toBeLessThanOrEqual(width);
      } else {
        // Compact musical notation replaces the visual label, not its accessible name.
        expect((await label.boundingBox())!.height).toBe(1);
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      ).toBe(true);
      if ([320, 390, 800].includes(width)) {
        await page.screenshot({ path: test.info().outputPath(`firefox-tempo-${width}.png`) });
      }
    }
    await page.clock.resume();
    const a11y = await new AxeBuilder({ page })
      .include('#chart-settings')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(a11y.violations).toEqual([]);
  } finally {
    await browser.close();
  }
});
