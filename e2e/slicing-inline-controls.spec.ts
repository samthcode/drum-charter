import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

for (const width of [1440, 390]) {
  test(`slicing controls sit between lines at ${width}px and split or insert without dialogs`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
    await page.goto('/');
    await page.getByRole('button', { name: /Explore an original demo/ }).click();
    await page.getByRole('button', { name: 'Slice lyrics', exact: true }).click();
    const blocks = page.locator('.slice-block');
    const verse = page.locator('.slice-block.role-verse').first();
    await expect(verse).toBeVisible();
    const originalCount = await blocks.count();
    const verseIndex = await blocks.evaluateAll((elements) =>
      elements.findIndex((el) => el.classList.contains('role-verse')),
    );
    const originalLyrics = await page.locator('.slice-lines .line-text').allTextContents();
    const lines = verse.locator('.slice-lines li');
    const split = verse.getByRole('button', { name: 'Split Verse 1 after line 2', exact: true });
    const insert = verse.getByRole('button', {
      name: 'Add lyric-free section in Verse 1 after line 2',
      exact: true,
    });
    await expect(split).toHaveAttribute('title', 'Split section here');
    await expect(insert).toHaveAttribute('title', 'Insert lyric-free section here');
    for (const theme of ['light', 'dark']) {
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
      }, theme);
      for (const line of await lines.all()) {
        const box = await line.boundingBox();
        expect(box!.height).toBe(width === 390 ? 36 : 28);
        for (const button of await line.getByRole('button').all()) {
          const control = await button.boundingBox();
          expect(
            await button.evaluate((el) => {
              const row = el.closest('li')!.getBoundingClientRect();
              const control = el.getBoundingClientRect();
              return control.y + control.height / 2 - row.bottom;
            }),
          ).toBeCloseTo(0, 0);
          expect(control!.height).toBe(24);
          await button.hover();
          expect(await button.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
            'rgba(0, 0, 0, 0)',
          );
        }
      }
      const dotted = await lines.first().evaluate((el) => {
        const style = getComputedStyle(el, '::after');
        return { left: style.left, right: style.right, border: style.borderBottomStyle };
      });
      expect(dotted).toEqual({ left: '0px', right: '0px', border: 'dotted' });
      expect((await new AxeBuilder({ page }).include('.slice-lines').analyze()).violations).toEqual(
        [],
      );
      await page.screenshot({
        path: test.info().outputPath(`between-lines-${theme}.png`),
        fullPage: true,
      });
      await verse.screenshot({ path: test.info().outputPath(`verse-${theme}.png`) });
    }
    await split.click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(blocks).toHaveCount(originalCount + 1);
    await expect(verse.locator('.slice-bar-count input')).toHaveValue('');
    await expect(blocks.nth(verseIndex + 1).locator('.slice-bar-count input')).toHaveValue('');
    await expect(blocks.nth(verseIndex + 1).getByRole('button', { name: /type:/ })).toBeFocused();
    await expect(verse.getByLabel(`Section ${verseIndex + 1} notes`, { exact: true })).toHaveValue(
      /Previous unsplit section: 8 bars/,
    );
    expect(await page.locator('.slice-lines .line-text').allTextContents()).toEqual(originalLyrics);
    await page.getByRole('button', { name: 'Undo chart change', exact: true }).click();
    await expect(blocks).toHaveCount(originalCount);
    await expect(verse.locator('.slice-bar-count input')).toHaveValue('8');
    await insert.click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(blocks).toHaveCount(originalCount + 2);
    await expect(blocks.nth(verseIndex + 1)).toContainText('no lyric lines');
    await expect(blocks.nth(verseIndex + 1).getByRole('button', { name: /type:/ })).toBeFocused();
    for (const index of [verseIndex, verseIndex + 1, verseIndex + 2]) {
      await expect(blocks.nth(index).locator('.slice-bar-count input')).toHaveValue('');
    }
    expect(await page.locator('.slice-lines .line-text').allTextContents()).toEqual(originalLyrics);
    await page.getByRole('button', { name: 'Undo chart change', exact: true }).click();
    await expect(blocks).toHaveCount(originalCount);
    await expect(verse.locator('.slice-bar-count input')).toHaveValue('8');
  });
}
