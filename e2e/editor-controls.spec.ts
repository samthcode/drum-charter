import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

async function demo(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/');
  await page.getByRole('button', { name: /Explore an original demo/ }).click();
  await expect(page.locator('.editor-title-row h1')).toHaveText('Northbound');
  await expect(page).toHaveURL(/\/charts\/[\w-]+\/edit$/);
}

test('new-chart button creates a blank sibling and preserves the current chart', async ({
  page,
}) => {
  await demo(page);
  const original = page.url();
  const singleName = page.getByRole('button', { name: /Edit chart variant name/ });
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(singleName).toHaveCSS('justify-content', 'flex-start');
    const buttonBox = (await singleName.boundingBox())!;
    const textBox = (await singleName.locator('span').boundingBox())!;
    const inset = await singleName.evaluate((el) => {
      const style = getComputedStyle(el);
      return parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth);
    });
    expect(textBox.x - buttonBox.x).toBeCloseTo(inset, 1);
    const pencil = (await singleName.locator('svg').boundingBox())!;
    const rightInset = await singleName.evaluate((el) => {
      const style = getComputedStyle(el);
      return parseFloat(style.paddingRight) + parseFloat(style.borderRightWidth);
    });
    expect(buttonBox.x + buttonBox.width - pencil.x - pencil.width).toBeCloseTo(rightInset, 1);
  }
  await page.getByLabel('BPM', { exact: true }).fill('97');
  await page.getByRole('button', { name: 'New chart for this song', exact: true }).click();
  await expect(page).not.toHaveURL(original);
  const sibling = page.url();
  await expect(page.locator('.editor-title-row h1')).toHaveText('Northbound');
  await expect(page.getByLabel('BPM', { exact: true })).toHaveValue('');
  await expect(page.locator('.arrangement-list > li')).toHaveCount(0);
  await page.getByRole('button', { name: 'Chart', exact: true }).click();
  await page.getByRole('option', { name: 'Rehearsal roadmap', exact: true }).click();
  await expect(page).toHaveURL(original);
  await expect(page.getByLabel('BPM', { exact: true })).toHaveValue('97');
  await expect(page.locator('.arrangement-list > li')).toHaveCount(8);
  await page.getByRole('button', { name: 'Chart', exact: true }).click();
  await page.getByRole('option', { name: 'Arrangement 2', exact: true }).click();
  await expect(page).toHaveURL(sibling);
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await page.getByRole('link', { name: 'Back to song', exact: true }).click();
  await expect(
    page.getByRole('list', { name: 'Charts for Northbound' }).getByRole('listitem'),
  ).toHaveCount(2);
});

test('metadata controls align, share hover feedback, and expose accessible menu navigation', async ({
  page,
}) => {
  await demo(page);
  const original = page.url();
  await page.getByRole('button', { name: 'New chart for this song', exact: true }).click();
  await expect(page).not.toHaveURL(original);
  await expect(page.getByLabel('BPM', { exact: true })).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Chart', exact: true })).toBeVisible();
  await page.getByLabel('BPM', { exact: true }).fill('90');
  await page.getByLabel('BPM', { exact: true }).fill('91');
  await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
  const picker = page.getByRole('button', { name: 'Chart', exact: true });
  const rename = page.getByRole('button', { name: /Edit chart variant name/ });
  const create = page.getByRole('button', { name: 'New chart for this song', exact: true });
  const details = page.getByRole('button', { name: 'Song details', exact: true });
  const undo = page.getByRole('button', { name: 'Undo chart edit', exact: true });
  const redo = page.getByRole('button', { name: 'Redo chart edit', exact: true });
  const more = page.getByRole('button', { name: 'More chart actions', exact: true });
  for (const width of [1440, 539, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const controls =
      width <= 760
        ? [picker, rename, create, details, undo, redo, more]
        : [picker, rename, create, details, more];
    const boxes = await Promise.all(controls.map((control) => control.boundingBox()));
    const center = boxes[0]!.y + boxes[0]!.height / 2;
    for (const box of boxes) {
      expect(box!.height).toBe(width <= 760 ? 32 : 36);
      expect(Math.abs(box!.y + box!.height / 2 - center)).toBeLessThanOrEqual(1);
    }
    if (width <= 760) {
      const icons = await Promise.all(
        controls.map((control) => control.locator('svg').first().boundingBox()),
      );
      for (const icon of icons) {
        expect(icon!.height).toBe(16);
        expect(Math.abs(icon!.y + icon!.height / 2 - center)).toBeLessThanOrEqual(1);
      }
    }
    for (const theme of ['light', 'dark']) {
      await page.evaluate(
        (value) => document.documentElement.setAttribute('data-theme', value),
        theme,
      );
      const styles = [];
      for (const control of [picker, rename, create, details, undo, redo, more]) {
        await control.hover();
        styles.push(
          await control.evaluate((el) => {
            const s = getComputedStyle(el);
            return [s.backgroundColor, s.color, s.borderTopColor];
          }),
        );
      }
      for (const style of styles) expect(style).toEqual(styles[0]);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    await more.focus();
    await page.keyboard.press('ArrowDown');
    const menu = page.getByRole('menu', { name: 'More chart actions', exact: true });
    await expect(menu).toBeVisible();
    await page.keyboard.press('End');
    const deletion = menu.getByRole('menuitem', { name: 'Delete chart', exact: true });
    await expect(menu).toHaveAttribute(
      'aria-activedescendant',
      (await deletion.getAttribute('id'))!,
    );
    const box = (await menu.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    for (const theme of ['light', 'dark']) {
      await page.evaluate(
        (value) => document.documentElement.setAttribute('data-theme', value),
        theme,
      );
      const surface = await page
        .locator('.editor-top')
        .evaluate((el) => getComputedStyle(el).backgroundColor);
      await expect(menu).toHaveCSS('background-color', surface);
      await expect(menu.getByRole('menuitem', { name: 'Download project', exact: true })).toHaveCSS(
        'background-color',
        'rgba(0, 0, 0, 0)',
      );
      const a11y = await new AxeBuilder({ page })
        .include('.editor-top')
        .include('[role="menu"]')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(a11y.violations).toEqual([]);
    }
    await page.keyboard.press('Escape');
    await expect(more).toBeFocused();
    await page.screenshot({ path: test.info().outputPath(`editor-controls-${width}.png`) });
  }
});
