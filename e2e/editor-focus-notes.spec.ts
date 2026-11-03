import { expect, firefox, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { performanceNotesButton, readPerformanceNotes, setPerformanceNotes } from './editor-helper';

async function chart(page: Page) {
  await page.route('**/api/music?**', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: 123,
            title: 'Focus and notes',
            artist: 'Test artist',
            album: 'Studio',
            duration: 180,
            version: '',
            link: 'https://www.deezer.com/track/123',
            automatic: true,
          },
        ],
      },
    }),
  );
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Focus and notes');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Play 30-second preview of Focus and notes' }),
  ).toBeEnabled();
}

for (const engine of ['chromium', 'firefox'] as const) {
  test(`${engine}: keyboard order follows the desktop and mobile visual hierarchy`, async ({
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
      await chart(page);
      await page.getByLabel('BPM', { exact: true }).fill('82');
      await setPerformanceNotes(page, 'Count in softly.');
      await page.getByLabel('BPM', { exact: true }).fill('83');
      await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
      const controls = {
        save: page.getByRole('button', { name: 'Save version', exact: true }),
        export: page.getByRole('link', { name: 'Preview / Export' }),
        variant: page.getByRole('button', { name: /Edit chart variant name/ }),
        newChart: page.getByRole('button', { name: 'New chart for this song', exact: true }),
        details: page.getByRole('button', { name: 'Song details', exact: true }),
        undo: page.getByRole('button', { name: 'Undo chart edit', exact: true }),
        redo: page.getByRole('button', { name: 'Redo chart edit', exact: true }),
        menu: page.getByRole('button', { name: 'More chart actions' }),
        bpm: page.getByLabel('BPM', { exact: true }),
        tap: page.getByRole('button', { name: 'Tap BPM', exact: true }),
        unit: page.getByRole('button', { name: 'BPM beat unit' }),
        meter: page.getByLabel('Time signature', { exact: true }),
        play: page.getByRole('button', { name: 'Play 30-second preview of Focus and notes' }),
        options: page.getByRole('button', { name: 'Choose a different preview' }),
        provider: page.getByRole('link', { name: 'Deezer preview' }),
        notes: performanceNotesButton(page),
      };
      for (const width of [1366, 390, 320, 800, 760, 761]) {
        await page.setViewportSize({ width, height: 900 });
        const order: (keyof typeof controls)[] =
          width <= 760
            ? [
                'save',
                'export',
                'variant',
                'newChart',
                'details',
                'undo',
                'redo',
                'menu',
                'bpm',
                'tap',
                'unit',
                'meter',
                'play',
                'options',
                'provider',
                'notes',
              ]
            : [
                'undo',
                'redo',
                'save',
                'export',
                'variant',
                'newChart',
                'notes',
                'details',
                'menu',
                'bpm',
                'unit',
                'tap',
                'meter',
                'provider',
                'play',
                'options',
              ];
        await controls[order[0]].focus();
        for (let i = 0; i < order.length; i++) {
          await expect(
            controls[order[i]],
            `${width}px focus position ${i}: ${order[i]}`,
          ).toBeFocused();
          if (i < order.length - 1) await page.keyboard.press('Tab');
        }
        await controls.bpm.focus();
        await page.keyboard.press('Tab');
        const next = width <= 760 ? controls.tap : controls.unit;
        await expect(next).toBeFocused();
        expect(await next.evaluate((element) => getComputedStyle(element).zIndex)).toBe('3');
        expect(await next.evaluate((element) => getComputedStyle(element).outlineOffset)).toBe(
          '1px',
        );
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        ).toBe(true);
        await page.screenshot({ path: test.info().outputPath(`${engine}-focus-${width}.png`) });
      }
      await controls.tap.focus();
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(controls.tap).toBeFocused();
    } finally {
      await context.close();
      await ownBrowser?.close();
    }
  });

  test(`${engine}: long borderless notes expand, preserve drafts across resizing, and save undoably`, async ({
    browser: chromiumBrowser,
    baseURL,
  }) => {
    const ownBrowser =
      engine === 'firefox'
        ? await firefox.launch({ executablePath: firefox.executablePath(), args: [] })
        : null;
    const context = await (ownBrowser ?? chromiumBrowser).newContext({
      baseURL,
      viewport: { width: 320, height: 640 },
    });
    const page = await context.newPage();
    try {
      await chart(page);
      const notes =
        'Count in softly.\n\n' +
        'Dynamics, feel, and transitions. '.repeat(150) +
        '\nFinish together.';
      await setPerformanceNotes(page, notes);
      const preview = performanceNotesButton(page);
      await expect(preview).toContainText('More');
      expect(await preview.evaluate((element) => getComputedStyle(element).borderWidth)).toBe(
        '0px',
      );
      expect(
        await preview
          .locator('span')
          .first()
          .evaluate((element) => element.scrollWidth > element.clientWidth),
      ).toBe(true);
      await preview.press('Enter');
      const dialog = page.getByRole('dialog', { name: 'Performance notes', exact: true });
      const editor = dialog.getByRole('textbox', { name: 'Performance notes', exact: true });
      await expect(editor).toBeFocused();
      await expect(editor).toHaveValue(notes);
      await editor.fill(notes + '\nUncommitted draft.');
      await page.setViewportSize({ width: 1366, height: 900 });
      await expect(editor).toHaveValue(notes + '\nUncommitted draft.');
      await expect(editor).toBeFocused();
      await page.setViewportSize({ width: 320, height: 640 });
      await expect(editor).toHaveValue(notes + '\nUncommitted draft.');
      expect(await dialog.evaluate((element) => element.matches(':modal'))).toBe(true);
      const box = (await dialog.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(320);
      expect(box.y + box.height).toBeLessThanOrEqual(640);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (const theme of ['light', 'dark']) {
        await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
        const a11y = await new AxeBuilder({ page })
          .include('dialog')
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(a11y.violations).toEqual([]);
        await page.screenshot({
          path: test.info().outputPath(`${engine}-long-notes-dialog-${theme}.png`),
        });
      }
      await page.keyboard.press('Escape');
      await expect(preview).toBeFocused();
      expect(await readPerformanceNotes(page)).toBe(notes);
      await setPerformanceNotes(page, notes + '\nNew ending.');
      await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
      expect(await readPerformanceNotes(page)).toBe(notes);
      await page.getByRole('button', { name: 'Redo chart edit', exact: true }).click();
      await expect(page.getByRole('status', { name: 'Saved on this device' })).toBeVisible();
      await page.reload();
      expect(await readPerformanceNotes(page)).toBe(notes + '\nNew ending.');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    } finally {
      await context.close();
      await ownBrowser?.close();
    }
  });

  test(`${engine}: compact controls and selected section numbers have room for focus rings`, async ({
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
      await chart(page);
      const add = page
        .locator('.add-section')
        .getByRole('button', { name: 'Add section', exact: true });
      expect((await add.boundingBox())!.height).toBe(32);
      await add.click();
      const row = page.locator('.roadmap-row').first();
      const number = row.locator('.arrangement-number');
      const trigger = row.locator('.arrangement-item');
      const rowBox = (await row.boundingBox())!;
      const numberBox = (await number.boundingBox())!;
      expect(numberBox.x - rowBox.x).toBeGreaterThanOrEqual(8);
      for (const control of [
        trigger,
        row.locator('.roadmap-bars'),
        row.getByRole('button', { name: /^Details for/ }),
        page.getByRole('button', { name: 'Close section inspector' }),
        page.getByRole('button', { name: 'Duplicate', exact: true }),
        page.getByRole('button', { name: 'Section type', exact: true }),
      ]) {
        expect((await control.boundingBox())!.height).toBe(32);
      }
      await trigger.focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      await expect(trigger).toBeFocused();
      expect(await trigger.evaluate((element) => getComputedStyle(element).zIndex)).toBe('3');
      await page.screenshot({
        path: test.info().outputPath(`${engine}-selected-section-focus.png`),
        fullPage: true,
      });
      const a11y = await new AxeBuilder({ page })
        .exclude('nextjs-portal')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(a11y.violations).toEqual([]);
    } finally {
      await context.close();
      await ownBrowser?.close();
    }
  });
}
