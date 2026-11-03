import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

async function demo(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/');
  await page.getByRole('button', { name: /Explore an original demo/ }).click();
  await expect(page).toHaveURL(/\/charts\/[\w-]+\/edit$/);
  await expect(page.locator('.editor-title-row h1')).toHaveText('Northbound');
}

async function rename(page: Page, name: string) {
  await page.getByRole('button', { name: /Edit chart variant name/ }).click();
  await page.getByLabel('Chart variant name', { exact: true }).fill(name);
  await page.getByLabel('Chart variant name', { exact: true }).press('Enter');
}

test('song pages connect the library, independent charts, and same-song chart picker', async ({
  page,
}) => {
  await demo(page);
  const originalUrl = page.url();
  await expect(page.getByRole('button', { name: 'Chart', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Back to library', exact: true }).click();
  await expect(page).toHaveURL('/');
  const songLink = page.getByRole('link', { name: 'Open chart for Northbound', exact: true });
  await expect(songLink).toHaveAttribute('href', new URL(originalUrl).pathname);
  await page.locator('.song-row .song-edited').click();
  await expect(page).toHaveURL(originalUrl);
  await page.getByRole('link', { name: 'Preview / Export', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Chart', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Back to library', exact: true }).click();
  await expect(page).toHaveURL('/');
  await songLink.click();
  await expect(page).toHaveURL(originalUrl);
  await page.getByRole('link', { name: 'Back to library', exact: true }).click();
  await page.getByRole('button', { name: 'New chart for Northbound', exact: true }).click();
  await expect(page).toHaveURL(/\/charts\/[\w-]+\/edit$/);
  const secondUrl = page.url();
  await expect(page.locator('.arrangement-list > li')).toHaveCount(0);
  await rename(page, 'Gig cues');
  await page.getByRole('link', { name: 'Back to song', exact: true }).click();
  await expect(page).toHaveURL(/\/songs\/[\w-]+$/);
  const songUrl = page.url();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Northbound');
  await expect(
    page.getByRole('list', { name: 'Charts for Northbound' }).getByRole('listitem'),
  ).toHaveCount(2);
  await page.getByRole('link', { name: 'Gig cues', exact: true }).click();
  await expect(page).toHaveURL(secondUrl);
  await expect(page.locator('.editor-title-row h1')).toHaveText('Northbound');
  await expect(page.locator('.arrangement-list > li')).toHaveCount(0);
  await page.getByLabel('BPM', { exact: true }).fill('98');
  const picker = page.getByRole('button', { name: 'Chart', exact: true });
  await picker.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('option')).toHaveText(['Rehearsal roadmap', 'Gig cues']);
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(originalUrl);
  await expect(page.getByLabel('BPM', { exact: true })).toHaveValue('112');
  await expect(page.locator('.arrangement-list > li')).toHaveCount(8);
  await picker.click();
  await page.getByRole('option', { name: 'Gig cues', exact: true }).click();
  await expect(page).toHaveURL(secondUrl);
  await expect(page.getByLabel('BPM', { exact: true })).toHaveValue('98');
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await expect(picker).toHaveText('Gig cues');
  await expect(page.getByLabel('BPM', { exact: true })).toHaveValue('98');
  await page.getByRole('link', { name: 'Back to song', exact: true }).click();
  await expect(page).toHaveURL(songUrl);
  await expect(
    page.getByRole('list', { name: 'Charts for Northbound' }).getByRole('listitem'),
  ).toHaveCount(2);
  await page.getByRole('link', { name: 'Back to library' }).click();
  await page.getByRole('link', { name: 'View song Northbound', exact: true }).click();
  await expect(page).toHaveURL(songUrl);
  await page.reload();
  await expect(page.getByRole('link', { name: 'Gig cues', exact: true })).toHaveAttribute(
    'href',
    new URL(secondUrl).pathname,
  );
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Other song');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.locator('.editor-title-row h1')).toHaveText('Other song');
  await expect(page.getByRole('button', { name: 'Chart', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Back to library', exact: true })).toBeVisible();
});

test('export chart picker keeps the export view and resets the selected saved version', async ({
  page,
}) => {
  await demo(page);
  const originalUrl = page.url();
  await page.getByRole('button', { name: 'Save version', exact: true }).click();
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'Duplicate chart', exact: true }).click();
  await expect(page).not.toHaveURL(originalUrl);
  await expect(page.getByRole('button', { name: /Edit chart variant name/ })).toHaveAccessibleName(
    /Rehearsal roadmap \(copy\)/,
  );
  await rename(page, 'Alternate arrangement');
  const alternateUrl = page.url();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto(originalUrl);
  await page.getByRole('link', { name: 'Preview / Export', exact: true }).click();
  await page.getByRole('button', { name: 'Content version', exact: true }).click();
  await page.getByRole('option', { name: /Saved version 1/ }).click();
  await page.getByRole('button', { name: 'Chart', exact: true }).click();
  await page.getByRole('option', { name: 'Alternate arrangement', exact: true }).click();
  await expect(page).toHaveURL(alternateUrl.replace(/\/edit$/, '/export'));
  await expect(page.getByRole('button', { name: 'Content version', exact: true })).toHaveText(
    'Working draft',
  );
  await expect(page.getByRole('button', { name: 'Chart', exact: true })).toHaveText(
    'Alternate arrangement',
  );
  await page.getByRole('link', { name: 'Back to song', exact: true }).click();
  await expect(page).toHaveURL(/\/songs\/[\w-]+$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Northbound');
});

test('song page handles deleted charts, no charts, and missing songs with accessible mobile layouts', async ({
  page,
}) => {
  await demo(page);
  const originalUrl = page.url();
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'Duplicate chart', exact: true }).click();
  await expect(page).not.toHaveURL(originalUrl);
  await expect(page.getByRole('button', { name: /Edit chart variant name/ })).toHaveAccessibleName(
    /\(copy\)/,
  );
  await page.getByRole('link', { name: 'Back to song', exact: true }).click();
  await expect(page).toHaveURL(/\/songs\/[\w-]+$/);
  const songUrl = page.url();
  await page
    .getByRole('button', { name: 'Delete chart Rehearsal roadmap (copy)', exact: true })
    .click();
  await page
    .getByRole('dialog', { name: 'Delete chart?' })
    .getByRole('button', { name: 'Delete chart', exact: true })
    .click();
  await page.getByRole('link', { name: 'Rehearsal roadmap', exact: true }).click();
  await expect(page).toHaveURL(originalUrl);
  await expect(page.getByRole('button', { name: 'Chart', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Back to library', exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto(songUrl);
  await page.getByRole('button', { name: 'Delete chart Rehearsal roadmap', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete chart?' });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Delete chart Rehearsal roadmap', exact: true }),
  ).toBeFocused();
  await page.getByRole('button', { name: 'Delete chart Rehearsal roadmap', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delete chart', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Charts 0', exact: true })).toBeFocused();
  await expect(page.getByRole('heading', { name: 'No charts for this song yet' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'No charts for this song yet' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to library', exact: true }).click();
  await page.getByRole('link', { name: 'View song Northbound', exact: true }).click();
  await expect(page).toHaveURL(songUrl);
  await page.getByRole('button', { name: 'New chart for this song' }).click();
  await rename(
    page,
    'An unusually long arrangement name that should wrap within the available space on a phone',
  );
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto(songUrl);
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ['light', 'dark']) {
      await page.evaluate(
        (value) => document.documentElement.setAttribute('data-theme', value),
        theme,
      );
      const a11y = await new AxeBuilder({ page })
        .exclude('nextjs-portal')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(a11y.violations).toEqual([]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      ).toBe(true);
    }
  }
  await page.getByRole('link', { name: /^An unusually long arrangement/ }).click();
  await expect(page).toHaveURL(/\/charts\/[\w-]+\/edit$/);
  await expect(page).toHaveTitle(/DrumCharter/);
  await expect(page.getByRole('button', { name: 'Chart', exact: true })).toHaveCount(0);
  const pickerA11y = await new AxeBuilder({ page })
    .exclude('nextjs-portal')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(pickerA11y.violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
  await page.goto('/songs/missing-song');
  await expect(page.getByRole('heading', { name: 'Song not found on this device' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to library' }).click();
  await page
    .getByRole('button', { name: 'Remove song Northbound from library', exact: true })
    .click();
  await page
    .getByRole('dialog', { name: 'Remove song?' })
    .getByRole('button', { name: 'Remove song', exact: true })
    .click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto(songUrl);
  await expect(page.getByRole('heading', { name: 'Song not found on this device' })).toBeVisible();
});

test('chart picker shares the name editor row and retains the original divider styling', async ({
  page,
}) => {
  await demo(page);
  const originalUrl = page.url();
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator('.editor-page > nav[aria-label="Song charts"]')).toHaveCount(0);
    await expect(page.locator('.editor-song-heading .back-link')).toBeVisible();
  }
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'Duplicate chart', exact: true }).click();
  await expect(page).not.toHaveURL(originalUrl);
  await expect(page.getByRole('button', { name: /Edit chart variant name/ })).toHaveAccessibleName(
    /\(copy\)/,
  );
  await rename(
    page,
    'A very long chart variant name to check that navigation never wraps onto another row',
  );
  const longName =
    'A very long chart variant name to check that navigation never wraps onto another row';
  await page.getByRole('button', { name: /Edit chart variant name/ }).click();
  await page.getByLabel('Chart variant name', { exact: true }).fill('Discard this rename');
  await page.getByLabel('Chart variant name', { exact: true }).press('Escape');
  await expect(page.getByRole('button', { name: 'Chart', exact: true })).toHaveText(longName);
  await page.getByRole('button', { name: /Edit chart variant name/ }).click();
  await page.getByLabel('Chart variant name', { exact: true }).fill('Tour chart');
  await page.getByLabel('BPM', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Chart', exact: true })).toHaveText('Tour chart');
  await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Chart', exact: true })).toHaveText(longName);
  await page.getByRole('button', { name: 'Redo chart edit', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Chart', exact: true })).toHaveText('Tour chart');
  await rename(page, longName);
  for (const view of ['edit', 'export']) {
    if (view === 'export') {
      await page.getByRole('link', { name: 'Preview / Export', exact: true }).click();
      await expect(page).toHaveURL(/\/export$/);
      await expect(page.locator('.export-heading')).toBeVisible();
    }
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const back = page.getByRole('link', { name: 'Back to song', exact: true });
      const picker = page.getByRole('button', { name: 'Chart', exact: true });
      await expect(back).toBeVisible();
      await expect(picker).toBeVisible();
      const backBox = (await back.boundingBox())!;
      const pickerBox = (await picker.boundingBox())!;
      if (view === 'edit') {
        expect(await back.locator('svg').evaluate((el) => el.getBoundingClientRect().width)).toBe(
          14,
        );
        expect(await back.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('0px');
        const renameButton = page.getByRole('button', { name: /Edit chart variant name/ });
        const renameBox = (await renameButton.boundingBox())!;
        expect(Math.abs(renameBox.y - pickerBox.y)).toBeLessThanOrEqual(1);
        expect(pickerBox.x + pickerBox.width).toBeLessThanOrEqual(renameBox.x);
        await expect(
          page.locator('.editor-top').getByRole('button', { name: 'Chart', exact: true }),
        ).toBeVisible();
        await expect(page.locator('.editor-page > nav[aria-label="Song charts"]')).toHaveCount(0);
        expect(renameBox.height).toBe(width <= 760 ? 32 : 36);
        for (const [selector, side, expected] of [
          ['.command-bar', 'borderBottomWidth', '2px'],
          ['.editor-top', 'borderBottomWidth', '1px'],
          ['.editor-tabs', 'borderBottomWidth', '2px'],
          ['.roadmap-columns', 'borderTopWidth', '2px'],
          ['.roadmap-columns', 'borderBottomWidth', '1px'],
          ['.editor-primary-actions .button-primary', 'borderTopWidth', '2px'],
          ['input[type="number"]', 'borderTopWidth', '1px'],
        ] as const) {
          expect(
            await page
              .locator(selector)
              .first()
              .evaluate((el, property) => getComputedStyle(el)[property], side),
          ).toBe(expected);
        }
      } else {
        expect(Math.abs(backBox.y - pickerBox.y)).toBeLessThanOrEqual(1);
      }
      expect(pickerBox.width).toBeGreaterThanOrEqual(60);
      if (width <= 760) {
        if (view === 'edit') {
          await expect(
            page.getByRole('button', { name: 'Song details', exact: true }).locator('.lucide-info'),
          ).toBeVisible();
          expect(backBox.height).toBe(32);
          expect(backBox.width).toBe(32);
          expect(
            await back.evaluate((el) => parseFloat(getComputedStyle(el, '::after').height)),
          ).toBeGreaterThanOrEqual(44);
          const background = await back.evaluate((el) => getComputedStyle(el).backgroundColor);
          await back.hover();
          expect(await back.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(
            background,
          );
          if (width === 320)
            await page.screenshot({
              path: test.info().outputPath('integrated-chart-header-320.png'),
            });
        } else expect(backBox.height).toBeGreaterThanOrEqual(44);
        expect(pickerBox.height).toBe(view === 'edit' ? 32 : 44);
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      ).toBe(true);
      await picker.click();
      await expect(page.getByRole('option')).toHaveCount(2);
      for (const theme of ['light', 'dark']) {
        await page.evaluate(
          (value) => document.documentElement.setAttribute('data-theme', value),
          theme,
        );
        const a11y = await new AxeBuilder({ page })
          .include(view === 'edit' ? '.editor-top' : 'nav[aria-label="Song charts"]')
          .include('[role="listbox"]')
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(a11y.violations).toEqual([]);
      }
      await page.keyboard.press('Escape');
      await expect(picker).toBeFocused();
    }
  }
});

test.describe('chart listing links', () => {
  test.use({ hasTouch: true });
  test('row padding opens the chart while export, delete, keyboard, and new-tab links keep their behavior', async ({
    page,
  }) => {
    await demo(page);
    const originalUrl = page.url();
    await page.getByRole('button', { name: 'More chart actions' }).click();
    await page.getByRole('menuitem', { name: 'Duplicate chart', exact: true }).click();
    await expect(page).not.toHaveURL(originalUrl);
    await expect(
      page.getByRole('button', { name: /Edit chart variant name/ }),
    ).toHaveAccessibleName(/\(copy\)/);
    const copyUrl = page.url();
    await page.getByRole('link', { name: 'Back to song', exact: true }).click();
    await expect(page).toHaveURL(/\/songs\/[\w-]+$/);
    const songUrl = page.url();
    const row = page
      .getByRole('listitem')
      .filter({ has: page.getByRole('link', { name: 'Rehearsal roadmap (copy)', exact: true }) });
    for (const width of [1440, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const rowBox = (await row.boundingBox())!;
      if (width === 320) await row.tap({ position: { x: 5, y: rowBox.height - 5 } });
      else await row.click({ position: { x: 5, y: 5 } });
      await expect(page).toHaveURL(copyUrl);
      await page.getByRole('link', { name: 'Back to song', exact: true }).click();
      await expect(page).toHaveURL(songUrl);
      await row
        .getByRole('button', { name: 'Delete chart Rehearsal roadmap (copy)', exact: true })
        .click();
      await expect(page).toHaveURL(songUrl);
      await page
        .getByRole('dialog', { name: 'Delete chart?' })
        .getByRole('button', { name: 'Cancel', exact: true })
        .click();
      await row.getByRole('link', { name: 'Export Rehearsal roadmap (copy)', exact: true }).click();
      await expect(page).toHaveURL(copyUrl.replace(/\/edit$/, '/export'));
      await page.getByRole('link', { name: 'Back to song', exact: true }).click();
      await expect(page).toHaveURL(songUrl);
      expect(await row.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('1px');
      expect(await row.locator('..').evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe(
        '2px',
      );
    }
    await row.getByRole('link', { name: 'Rehearsal roadmap (copy)', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(copyUrl);
    await page.getByRole('link', { name: 'Back to song', exact: true }).click();
    await expect(page).toHaveURL(songUrl);
    const popupPromise = page.context().waitForEvent('page');
    await row.click({ button: 'middle', position: { x: 5, y: 5 } });
    const popup = await popupPromise;
    await expect(popup).toHaveURL(copyUrl);
    await popup.close();
    await page.getByRole('link', { name: 'Back to library', exact: true }).click();
    const libraryRow = page
      .locator('.chart-link-row')
      .filter({ has: page.getByRole('link', { name: 'Rehearsal roadmap (copy)', exact: true }) });
    await libraryRow.click({ position: { x: 2, y: 2 } });
    await expect(page).toHaveURL(copyUrl);
  });
});
