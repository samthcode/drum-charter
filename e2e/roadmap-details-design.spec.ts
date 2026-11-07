import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

for (const width of [1440, 390, 320]) {
  for (const theme of ['light', 'dark']) {
    test(`quiet bar counts and attached inspector at ${width}px in ${theme} theme`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
      await page.goto('/');
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
      }, theme);
      await page.getByRole('button', { name: /Explore an original demo/ }).click();
      const row = page.locator('.roadmap-row.role-verse').first();
      const bars = row.getByRole('spinbutton', {
        name: 'Bars for Verse 1, section 1',
        exact: true,
      });
      const cell = row.locator('.roadmap-bar-cell');
      const unit = row.locator('.roadmap-bar-unit');
      await expect(bars).toHaveValue('8');
      await expect(unit).toBeVisible();
      expect(await bars.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
        'rgba(0, 0, 0, 0)',
      );
      expect(await bars.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe(
        'rgba(0, 0, 0, 0)',
      );
      const resting = await cell.boundingBox();
      const restingText = await bars.evaluate((el) => {
        const style = getComputedStyle(el);
        return { fontSize: style.fontSize, padding: style.padding };
      });
      await bars.click();
      await expect(bars).toBeFocused();
      await expect(unit).toBeVisible();
      expect(await bars.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
        'rgba(0, 0, 0, 0)',
      );
      expect(
        await bars.evaluate((el) => {
          const style = getComputedStyle(el);
          return { fontSize: style.fontSize, padding: style.padding };
        }),
      ).toEqual(restingText);
      expect(await cell.boundingBox()).toEqual(resting);
      await expect(page.getByRole('region', { name: 'Section inspector' })).toHaveCount(0);
      await bars.fill('9999');
      await bars.press('Enter');
      await expect(unit).toBeVisible();
      expect(await cell.boundingBox()).toEqual(resting);
      expect(
        await bars.evaluate((el) => {
          const input = el as HTMLInputElement;
          const style = getComputedStyle(input);
          const canvas = document.createElement('canvas').getContext('2d')!;
          canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          // Number-input clientWidth can already exclude padding in Chromium.
          return (
            canvas.measureText(input.value).width <=
            input.getBoundingClientRect().width -
              parseFloat(style.borderLeftWidth) -
              parseFloat(style.borderRightWidth) -
              parseFloat(style.paddingLeft) -
              parseFloat(style.paddingRight)
          );
        }),
      ).toBe(true);
      await bars.clear();
      await bars.press('Escape');
      await expect(bars).toHaveAttribute('placeholder', '?');
      await expect(bars).toHaveValue('');
      await expect(unit).toBeVisible();
      await bars.focus();
      await bars.fill('12');
      await bars.press('ArrowUp');
      await expect(bars).toHaveValue('13');
      await bars.press('Enter');
      await row.locator('.arrangement-item').click();
      const inspector = page.getByRole('region', { name: 'Section inspector' });
      await expect(inspector).toBeVisible();
      await expect(inspector.getByRole('heading', { level: 2 })).toHaveText('Verse 1');
      await expect(inspector.locator('.inspector-toolbar')).not.toContainText('Section inspector');
      const slot = row.locator('.inline-inspector-slot');
      const rail = await slot.evaluate((el) => {
        const style = getComputedStyle(el);
        return {
          border: style.borderLeftStyle,
          width: style.borderLeftWidth,
          color: style.borderLeftColor,
        };
      });
      expect(rail.border).toBe('solid');
      expect(rail.width).toBe('2px');
      expect(rail.color).not.toBe('rgba(0, 0, 0, 0)');
      const parentBox = await row.boundingBox();
      const numberBox = await row.locator('.arrangement-number').boundingBox();
      if (width > 760) {
        const titleBox = await row.locator('.arrangement-content strong').boundingBox();
        expect(numberBox!.y - parentBox!.y).toBeGreaterThanOrEqual(6);
        expect(numberBox!.y + numberBox!.height / 2).toBeCloseTo(
          titleBox!.y + titleBox!.height / 2,
          0,
        );
      }
      const connector = await row.evaluate((el) => {
        const style = getComputedStyle(el, '::before');
        return { left: parseFloat(style.left), top: parseFloat(style.top) };
      });
      expect(parentBox!.x + connector.left + 1).toBeCloseTo(numberBox!.x + numberBox!.width / 2, 0);
      expect(parentBox!.y + connector.top).toBeCloseTo(numberBox!.y + numberBox!.height, 0);
      const panelBox = await inspector.boundingBox();
      const headerBox = await row.locator('.arrangement-item').boundingBox();
      expect(panelBox!.x).toBeGreaterThan(parentBox!.x + 10);
      expect(panelBox!.y).toBeGreaterThan(headerBox!.y + headerBox!.height);
      expect(panelBox!.x + panelBox!.width).toBeLessThanOrEqual(parentBox!.x + parentBox!.width);
      expect(await inspector.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(
        await row.evaluate((el) => getComputedStyle(el).backgroundColor),
      );
      expect(
        (await new AxeBuilder({ page }).include('.arrangement-list').analyze()).violations,
      ).toEqual([]);
      await page.screenshot({ path: test.info().outputPath('attached-inspector.png') });
      await inspector.getByRole('button', { name: 'Close section inspector' }).click();
      await expect(inspector).toHaveCount(0);
      await expect(row.locator('.arrangement-item')).toBeFocused();
      await expect(
        page.getByRole('status').filter({ hasText: 'Saved on this device' }),
      ).toBeVisible();
      await page.reload();
      await expect(bars).toHaveValue('13');
      await expect(unit).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    });
  }
}
