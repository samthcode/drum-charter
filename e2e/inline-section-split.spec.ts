import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

for (const width of [1440, 390]) {
  for (const theme of ['light', 'dark']) {
    test(`inline inspector cuts at ${width}px in ${theme} theme add no row height and preserve undo`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
      await page.goto('/');
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
      }, theme);
      await page.getByRole('button', { name: /Explore an original demo/ }).click();
      const rows = page.locator('.roadmap-row');
      await expect(rows.first()).toBeVisible();
      const originalCount = await rows.count();
      await page.locator('.arrangement-item.role-verse').first().click();
      const inspector = page.getByRole('region', { name: 'Section inspector' });
      const group = inspector.getByRole('group', { name: 'Lyrics visible in preview' });
      await group.getByRole('button', { name: 'All lines', exact: true }).click();
      const originalLines = await group.locator('.lyric-line-text').allTextContents();
      await expect(group.locator('.lyric-split-boundary')).toHaveCount(originalLines.length - 1);
      const merge = inspector.getByRole('button', { name: /^Merge with next section:/ });
      expect(await merge.evaluate((el) => el === el.parentElement?.lastElementChild)).toBe(true);
      await expect(
        inspector.getByRole('button', { name: 'Split section', exact: true }),
      ).toHaveCount(0);
      for (const row of await group.locator('.lyric-line-row').all()) {
        const rowBox = await row.boundingBox();
        const lyricBox = await row.locator('.lyric-line-toggle').boundingBox();
        expect(rowBox!.height).toBe(lyricBox!.height);
        expect(rowBox!.height).toBe(width === 390 ? 36 : 28);
      }
      const cutEdges = await group
        .locator('.has-cut')
        .first()
        .evaluate((el) => ({
          left: getComputedStyle(el, '::after').left,
          right: getComputedStyle(el, '::after').right,
        }));
      expect(cutEdges).toEqual({ left: '0px', right: '0px' });
      const firstCut = group.locator('.lyric-split-boundary').first();
      await expect(firstCut).toHaveAttribute('title', /Split here/);
      await firstCut.hover();
      expect(await firstCut.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
        'rgba(0, 0, 0, 0)',
      );
      expect(
        (await new AxeBuilder({ page }).include('.lyric-visibility').analyze()).violations,
      ).toEqual([]);
      await page.screenshot({ path: test.info().outputPath('inline-cuts.png'), fullPage: true });
      const cut = group.getByRole('button', { name: 'Split Verse 1 after line 2', exact: true });
      await cut.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog', { name: 'Split section', exact: true })).toHaveCount(0);
      await expect(rows).toHaveCount(originalCount + 1);
      await expect(rows.nth(0).locator('.roadmap-bars')).toHaveValue('');
      await expect(rows.nth(1).locator('.roadmap-bars')).toHaveValue('');
      await expect(group.locator('.lyric-line-text')).toHaveText(originalLines.slice(2));
      await rows.nth(0).locator('.arrangement-item').click();
      await expect(group.locator('.lyric-line-text')).toHaveText(originalLines.slice(0, 2));
      await expect(inspector.getByLabel('Section notes', { exact: true })).toHaveValue(
        /Previous unsplit section: 8 bars/,
      );
      await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
      await expect(rows).toHaveCount(originalCount);
      await expect(rows.nth(0).locator('.roadmap-bars')).toHaveValue('8');
      await expect(group.locator('.lyric-line-text')).toHaveText(originalLines);
      await page.getByRole('button', { name: 'Redo chart edit', exact: true }).click();
      await expect(rows).toHaveCount(originalCount + 1);
      await expect(
        page.getByRole('status').filter({ hasText: 'Saved on this device' }),
      ).toBeVisible();
      await page.reload();
      await expect(rows).toHaveCount(originalCount + 1);
      await rows.nth(0).locator('.arrangement-item').click();
      await expect(group.locator('.lyric-line-text')).toHaveText(originalLines.slice(0, 2));
      await rows.nth(0).locator('.roadmap-bars').fill('3');
      await rows.nth(1).locator('.roadmap-bars').fill('5');
      await rows.nth(1).locator('.arrangement-item').click();
      await inspector.getByLabel('Section notes', { exact: true }).fill('Second part note');
      await rows.nth(0).locator('.arrangement-item').click();
      await inspector.getByRole('button', { name: /^Merge with next section:/ }).click();
      await expect(rows).toHaveCount(originalCount);
      await expect(group.locator('.lyric-line-text')).toHaveText(originalLines);
      await expect(rows.nth(0).locator('.roadmap-bars')).toHaveValue('8');
      await expect(inspector.getByLabel('Section notes', { exact: true })).toHaveValue(
        /Second part note/,
      );
      await expect(inspector.getByLabel('Section notes', { exact: true })).toHaveValue(
        /Previous unsplit section: 8 bars/,
      );
      await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
      await expect(rows).toHaveCount(originalCount + 1);
      await expect(group.locator('.lyric-line-text')).toHaveText(originalLines.slice(0, 2));
      await expect(rows.nth(0).locator('.roadmap-bars')).toHaveValue('3');
      await expect(rows.nth(1).locator('.roadmap-bars')).toHaveValue('5');
      await page.getByRole('button', { name: 'Redo chart edit', exact: true }).click();
      await expect(rows).toHaveCount(originalCount);
      await expect(
        page.getByRole('status').filter({ hasText: 'Saved on this device' }),
      ).toBeVisible();
      await page.reload();
      await expect(rows).toHaveCount(originalCount);
      await rows.last().locator('.arrangement-item').click();
      await expect(
        inspector.getByRole('button', { name: /^Merge with next section:/ }),
      ).toHaveCount(0);
      await rows.nth(0).locator('.arrangement-item').click();
      await expect(group.locator('.lyric-line-text')).toHaveText(originalLines);
      await group.getByRole('button', { name: 'Split Verse 1 after line 3', exact: true }).click();
      await expect(group.locator('.lyric-line-text')).toHaveCount(1);
      await expect(group.locator('.lyric-split-boundary')).toHaveCount(0);
      await expect(group.getByRole('button', { name: 'Show cuts', exact: true })).toHaveCount(0);
    });
  }
}
