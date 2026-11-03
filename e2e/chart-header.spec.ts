import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { performanceNotesButton, readPerformanceNotes, setPerformanceNotes } from './editor-helper';

async function openDemo(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /Explore an original demo/ }).click();
  await expect(page.locator('.editor-title-row h1')).toHaveText('Northbound');
}

async function saved(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
}

test('editor notifications have a gap below the tab titles on desktop and mobile', async ({
  page,
}) => {
  await openDemo(page);
  await page.getByRole('button', { name: 'Save version', exact: true }).click();
  const notice = page.locator('.editor-tabs + .notice');
  await expect(notice).toBeVisible();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    const tabsBox = await page.locator('.editor-tabs').boundingBox();
    const noticeBox = await notice.boundingBox();
    expect(noticeBox!.y - (tabsBox!.y + tabsBox!.height)).toBeGreaterThanOrEqual(12);
  }
});

test('chart defaults remain editable and persist without losing history', async ({ page }) => {
  await openDemo(page);
  const panel = page.locator('#chart-settings');
  await expect(panel).toBeVisible();
  await expect(page.getByLabel('BPM', { exact: true })).toHaveValue('112');
  const notes = performanceNotesButton(page);
  const previousNotes = await readPerformanceNotes(page);
  await page.getByLabel('BPM', { exact: true }).fill('91.5');
  await page.getByRole('button', { name: 'BPM beat unit' }).click();
  await page.getByRole('option', { name: 'Dotted quarter' }).click();
  await panel.getByLabel('Time signature', { exact: true }).fill('6/8');
  await setPerformanceNotes(page, 'Two-bar count-in, relaxed feel.');
  await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
  await expect(notes).toContainText(previousNotes);
  await page.getByRole('button', { name: 'Redo chart edit', exact: true }).click();
  await expect(notes).toContainText('Two-bar count-in, relaxed feel.');
  await saved(page);
  await page.reload();
  await expect(panel).toBeVisible();
  await expect(page.getByLabel('BPM', { exact: true })).toHaveValue('91.5');
  await expect(page.getByRole('button', { name: 'BPM beat unit' })).toContainText('Dotted quarter');
  await expect(panel.getByLabel('Time signature', { exact: true })).toHaveValue('6/8');
  await expect(notes).toContainText('Two-bar count-in, relaxed feel.');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const theme of ['light', 'dark']) {
    await page.evaluate(
      (value) => document.documentElement.setAttribute('data-theme', value),
      theme,
    );
    const results = await new AxeBuilder({ page })
      .exclude('nextjs-portal')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  }
});

test('secondary chart actions support keyboard dismissal and independent duplication', async ({
  page,
}) => {
  await openDemo(page);
  const originalUrl = page.url();
  const more = page.getByRole('button', { name: 'More chart actions' });
  const actions = page.getByRole('menu', { name: 'More chart actions', exact: true });
  await expect(actions).toBeHidden();
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(actions).toBeVisible();
  await page.keyboard.press('Home');
  const duplicate = page.getByRole('menuitem', { name: 'Duplicate chart', exact: true });
  await expect(actions).toHaveAttribute(
    'aria-activedescendant',
    (await duplicate.getAttribute('id')) ?? '',
  );
  await page.keyboard.press('ArrowDown');
  await expect(actions).toHaveAttribute(
    'aria-activedescendant',
    (await page
      .getByRole('menuitem', { name: 'Download project', exact: true })
      .getAttribute('id')) ?? '',
  );
  await page.keyboard.press('Escape');
  await expect(actions).toBeHidden();
  await expect(more).toBeFocused();
  await more.click();
  await page.locator('.editor-title-row h1').click();
  await expect(actions).toBeHidden();
  await more.click();
  await page.getByRole('button', { name: /Edit chart variant name/ }).click();
  await expect(actions).toBeHidden();
  await page.getByLabel('Chart variant name', { exact: true }).fill('Gig cues');
  await page.getByLabel('Chart variant name', { exact: true }).press('Enter');
  await saved(page);
  await more.click();
  const results = await new AxeBuilder({ page })
    .exclude('nextjs-portal')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
  await page.getByRole('menuitem', { name: 'Duplicate chart', exact: true }).click();
  await expect(page).not.toHaveURL(originalUrl);
  await expect(page.getByRole('button', { name: /Edit chart variant name/ })).toHaveAccessibleName(
    /Gig cues/,
  );
  await expect(actions).toBeHidden();
  await page.getByRole('button', { name: /Edit chart variant name/ }).click();
  await page.getByLabel('Chart variant name', { exact: true }).fill('Independent copy');
  await page.getByLabel('Chart variant name', { exact: true }).press('Enter');
  await saved(page);
  await page.goto(originalUrl);
  await expect(page.getByRole('button', { name: /Edit chart variant name/ })).toHaveAccessibleName(
    /Gig cues/,
  );
});

test('compact header and expanded settings reflow at narrow widths and with long credits', async ({
  page,
}) => {
  await openDemo(page);
  await page.getByRole('button', { name: 'Song details', exact: true }).click();
  await page
    .getByLabel('Title', { exact: true })
    .fill('A very long song title with an extended recording description');
  await page
    .getByLabel('Artist', { exact: true })
    .fill('An artist with a long name featuring another artist');
  await page.getByRole('button', { name: 'Song details', exact: true }).click();
  await page.getByRole('button', { name: /Edit chart variant name/ }).click();
  await page
    .getByLabel('Chart variant name', { exact: true })
    .fill('A very long rehearsal arrangement name');
  await page.getByLabel('Chart variant name', { exact: true }).press('Enter');
  for (const width of [1440, 1024, 820, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    for (const control of await page.locator('.editor-primary-actions .button').all()) {
      const primary = (await control.boundingBox())!;
      expect(primary.x + primary.width).toBeLessThanOrEqual(width);
    }
    await page.getByRole('button', { name: 'More chart actions' }).click();
    const menu = await page.locator('.chart-actions-panel').boundingBox();
    expect(menu!.x).toBeGreaterThanOrEqual(0);
    expect(menu!.x + menu!.width).toBeLessThanOrEqual(width);
    await page.keyboard.press('Escape');
    if (width <= 390) {
      for (const control of await page
        .locator('.editor-primary-actions .button, .editor-meta-row .button')
        .all()) {
        if (await control.isVisible())
          expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(32);
      }
    }
    await page.screenshot({
      path: test.info().outputPath(`chart-header-${width}.png`),
      fullPage: true,
    });
  }
});
