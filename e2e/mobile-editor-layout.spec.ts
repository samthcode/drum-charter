import { expect, firefox, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { performanceNotesButton, setPerformanceNotes } from './editor-helper';

const recording = {
  id: 123,
  title: 'Eulogy',
  artist: 'TOOL',
  album: 'Ænima',
  duration: 505,
  version: '',
  link: 'https://www.deezer.com/track/123',
  automatic: true,
};

async function createChart(page: Page) {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [recording] } }));
  await page.goto('/new');
  await page
    .getByLabel('Song title', { exact: true })
    .fill('Eulogy — extended rehearsal arrangement');
  await page.getByLabel('Artist', { exact: true }).fill('TOOL');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.locator('.editor-title-text h1')).toContainText('Eulogy');
}

for (const engine of ['chromium', 'firefox'] as const) {
  test(`${engine}: compact header has breathing room, separate tabs, and aligned functional controls`, async ({
    browser: chromiumBrowser,
    baseURL,
  }) => {
    const ownBrowser =
      engine === 'firefox'
        ? await firefox.launch({ executablePath: firefox.executablePath(), args: [] })
        : null;
    const context = await (ownBrowser ?? chromiumBrowser).newContext({
      baseURL,
      viewport: { width: 390, height: 844 },
    });
    const page = await context.newPage();
    try {
      await createChart(page);
      await setPerformanceNotes(page, 'Half-time feel; watch the transition into the last chorus.');
      await page.getByLabel('BPM', { exact: true }).fill('82');
      await expect(
        page.getByRole('button', { name: 'Play 30-second preview of Eulogy' }),
      ).toBeEnabled();
      const measurements = [];
      for (const theme of ['light', 'dark']) {
        await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
        for (const [width, height] of [
          [320, 640],
          [360, 740],
          [390, 844],
          [430, 932],
        ]) {
          await page.setViewportSize({ width, height });
          await page.evaluate(() => scrollTo(0, 0));
          const measurement = await page.evaluate(() => {
            const heightOf = (selector: string) =>
              document.querySelector(selector)!.getBoundingClientRect().height;
            const header = heightOf('.editor-top');
            const available = innerHeight - heightOf('.command-bar') - heightOf('.workspace-nav');
            return {
              width: innerWidth,
              height: innerHeight,
              header,
              available,
              percentage: (header / available) * 100,
            };
          });
          measurements.push({ engine, theme, ...measurement });
          // Height is recorded for comparison, not enforced as a hard cap.
          const header = (await page.locator('.editor-top').boundingBox())!;
          expect(await page.locator('.editor-top .editor-tabs').count()).toBe(0);
          const save = (await page
            .getByRole('button', { name: 'Save version', exact: true })
            .boundingBox())!;
          const exp = (await page.getByRole('link', { name: 'Preview / Export' }).boundingBox())!;
          const title = (await page.locator('.editor-title-text').boundingBox())!;
          expect(save.y).toBe(exp.y);
          expect(title.y).toBe(save.y);
          expect(title.y - header.y).toBeGreaterThanOrEqual(12);
          expect(title.width).toBeGreaterThan(100);
          expect(save.x + save.width).toBeLessThanOrEqual(exp.x);
          const metadata = await Promise.all(
            [
              page.getByRole('button', { name: /Edit chart variant name/ }),
              page.getByRole('button', { name: 'Song details', exact: true }),
              page.getByRole('button', { name: 'Undo chart edit', exact: true }),
              page.getByRole('button', { name: 'Redo chart edit', exact: true }),
              page.getByRole('button', { name: 'More chart actions' }),
            ].map((control) => control.boundingBox()),
          );
          for (const box of metadata) {
            expect(box!.y).toBe(metadata[0]!.y);
            expect(box!.height).toBe(32);
          }
          const notes = (await performanceNotesButton(page).boundingBox())!;
          const tabs = (await page.locator('.editor-tabs').boundingBox())!;
          expect(header.y + header.height - (notes.y + notes.height)).toBeGreaterThanOrEqual(12);
          expect(tabs.y).toBeGreaterThanOrEqual(header.y + header.height);
          const bpm = (await page.getByLabel('BPM', { exact: true }).boundingBox())!;
          const tap = (await page
            .getByRole('button', { name: 'Tap BPM', exact: true })
            .boundingBox())!;
          const unit = (await page.getByRole('button', { name: 'BPM beat unit' }).boundingBox())!;
          const meter = (await page.getByLabel('Time signature', { exact: true }).boundingBox())!;
          const audio = (await page.locator('.song-preview-controls').boundingBox())!;
          expect(bpm.y).toBe(tap.y);
          expect(unit.y).toBe(meter.y);
          expect(audio.y).toBe(unit.y);
          for (const box of [save, exp, bpm, tap, unit, meter, audio]) expect(box.height).toBe(32);
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          ).toBe(true);
          await page.screenshot({
            path: test.info().outputPath(`${engine}-${theme}-${width}.png`),
          });
        }
      }
      await test.info().attach('header-measurements', {
        body: JSON.stringify(measurements, null, 2),
        contentType: 'application/json',
      });
      const before = await page.getByRole('button', { name: 'Tap BPM', exact: true }).boundingBox();
      const start = new Date('2026-10-31T12:00:00Z');
      await page.clock.install({ time: start });
      await page.clock.pauseAt(new Date(start.getTime() + 1000));
      for (let i = 0; i < 4; i++) {
        if (i) await page.clock.runFor(500);
        await page.getByRole('button', { name: 'Tap BPM', exact: true }).press('Space');
      }
      await expect(page.getByRole('button', { name: 'Use 120 BPM' })).toBeVisible();
      expect(
        await page.getByRole('button', { name: 'Tap BPM', exact: true }).boundingBox(),
      ).toEqual(before);
      await page.getByRole('button', { name: 'Use 120 BPM' }).click();
      await expect(page.getByLabel('BPM', { exact: true })).toHaveValue('120');
      await page.clock.resume();
      const a11y = await new AxeBuilder({ page })
        .include('.editor-top')
        .include('.editor-tabs')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(a11y.violations).toEqual([]);
      await page.getByRole('button', { name: 'More chart actions' }).click();
      await expect(page.locator('.chart-actions-panel')).toBeVisible();
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Song details', exact: true }).click();
      await expect(page.getByLabel('Title', { exact: true })).toBeVisible();
    } finally {
      await context.close();
      await ownBrowser?.close();
    }
  });

  for (const width of [390, 1366]) {
    test(`${engine} ${width}px: section editors push following rows down and toggle closed`, async ({
      browser: chromiumBrowser,
      baseURL,
    }) => {
      const ownBrowser =
        engine === 'firefox'
          ? await firefox.launch({ executablePath: firefox.executablePath(), args: [] })
          : null;
      const context = await (ownBrowser ?? chromiumBrowser).newContext({
        baseURL,
        viewport: { width, height: 900 },
      });
      const page = await context.newPage();
      try {
        await createChart(page);
        for (let i = 0; i < 3; i++) {
          await page
            .locator('.add-section')
            .getByRole('button', { name: 'Add section', exact: true })
            .click();
          if (i === 0)
            await page
              .getByLabel('Section notes', { exact: true })
              .fill('Keep the first verse restrained.');
          await page.getByRole('button', { name: 'Close section inspector' }).click();
        }
        const rows = page.locator('.roadmap-row');
        const first = rows.nth(0).locator('.arrangement-item');
        const second = rows.nth(1);
        const documentTop = () =>
          second.evaluate((element) => element.getBoundingClientRect().top + scrollY);
        const initialTop = await documentTop();
        await first.click();
        const inspector = page.getByRole('region', { name: 'Section inspector' });
        await expect(inspector).toBeVisible();
        for (const row of await rows.all()) await expect(row).toBeVisible();
        expect(await documentTop()).toBeGreaterThan(initialTop + 100);
        const inspectorBottom = await inspector.evaluate(
          (element) => element.getBoundingClientRect().bottom + scrollY,
        );
        expect(await documentTop()).toBeGreaterThanOrEqual(inspectorBottom);
        // Only the row border belongs below the panel, not a strip of selection colour.
        expect((await documentTop()) - inspectorBottom).toBeLessThanOrEqual(1.5);
        const previewNotesBottom = await rows
          .nth(0)
          .locator('.roadmap-notes')
          .evaluate((element) => element.getBoundingClientRect().bottom + scrollY);
        const inspectorTop = await inspector.evaluate(
          (element) => element.getBoundingClientRect().top + scrollY,
        );
        expect(previewNotesBottom).toBeLessThanOrEqual(inspectorTop);
        await expect(first).toHaveAttribute('aria-expanded', 'true');
        await page.screenshot({
          path: test.info().outputPath(`${engine}-expanded-${width}.png`),
          fullPage: true,
        });
        await first.click();
        await expect(inspector).toHaveCount(0);
        await expect(first).toHaveAttribute('aria-expanded', 'false');
        await expect(first).toBeFocused();
        expect(await documentTop()).toBe(initialTop);
        await first.press('Enter');
        await expect(inspector).toBeVisible();
        await second.locator('.arrangement-item').click();
        await expect(second.locator('.section-details')).toBeVisible();
        await expect(rows.nth(0).locator('.section-details')).toHaveCount(0);
        const secondBottom = await second
          .locator('.section-details')
          .evaluate((element) => element.getBoundingClientRect().bottom + scrollY);
        const thirdTop = await rows
          .nth(2)
          .evaluate((element) => element.getBoundingClientRect().top + scrollY);
        expect(thirdTop - secondBottom).toBeGreaterThanOrEqual(0);
        expect(thirdTop - secondBottom).toBeLessThanOrEqual(1.5);
        await page.getByRole('button', { name: 'Close section inspector' }).click();
        await expect(second.locator('.arrangement-item')).toBeFocused();
        await page.screenshot({
          path: test.info().outputPath(`${engine}-arrangement-${width}.png`),
          fullPage: true,
        });
      } finally {
        await context.close();
        await ownBrowser?.close();
      }
    });
  }
}
