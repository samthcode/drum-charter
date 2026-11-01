import { choose } from './select-helper';
import { expect, test, type Locator } from '@playwright/test';

async function expectWholeWord(title: Locator, word: string) {
  const lines = await title.evaluate((element, target) => {
    const text = element.firstChild;
    if (!text) return 0;
    const start = text.textContent?.indexOf(target) ?? -1;
    if (start < 0) return 0;
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, start + target.length);
    return range.getClientRects().length;
  }, word);
  expect(lines, `${word} should not be broken across lines`).toBe(1);
}

test('roadmap names and editable counts remain readable at narrow widths and larger type', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/');
  await page.getByRole('button', { name: /Explore an original demo/ }).click();
  const rows = page.locator('.roadmap-row');
  const verse = rows.filter({
    has: page.locator('.arrangement-item strong', { hasText: 'Verse 1' }),
  });
  const chorus = rows.filter({
    has: page.locator('.arrangement-item strong', { hasText: /^Chorus 1$/ }),
  });
  await verse.locator('.roadmap-bars').clear();
  await chorus.locator('.roadmap-bars').fill('9999');
  await choose(page, 'New section type', 'post-chorus');
  await page.locator('.add-section').getByRole('button', { name: 'Add section' }).click();
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  const post = rows.filter({ hasText: 'Post-Chorus' });
  await expect(post.locator('.roadmap-bars')).toHaveValue('');
  await page.addStyleTag({ content: '.arrangement-item strong { font-size: 18px; }' });
  for (const width of [1440, 1201, 1200, 1100, 900, 681, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expectWholeWord(verse.locator('strong'), 'Verse');
    await expectWholeWord(chorus.locator('strong'), 'Chorus');
    await expectWholeWord(post.locator('strong'), 'Post');
    await expectWholeWord(post.locator('strong'), 'Chorus');
    await expect(verse.locator('.roadmap-bars')).toHaveValue('');
    await expect(verse.locator('.roadmap-bars')).toHaveAttribute('title', 'Bars unknown');
    await expect(chorus.locator('.roadmap-bars')).toHaveValue('9999');
    // Optional analysis placeholders remain in Slice lyrics, not the working roadmap.
    await expect(rows.filter({ hasText: 'Intro?' })).toHaveCount(0);
    for (const row of [verse, chorus, post]) {
      const box = await row.boundingBox();
      for (const control of [row.locator('strong'), row.locator('.roadmap-bars')]) {
        const bounds = await control.boundingBox();
        expect(bounds!.x).toBeGreaterThanOrEqual(box!.x);
        expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(box!.x + box!.width);
      }
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    if (width === 1100 || width === 320)
      await page.screenshot({ path: test.info().outputPath(`arrangement-${width}.png`) });
  }
  await post.locator('.arrangement-item').click();
  await page.locator('.section-details').getByText('Custom title (optional)').click();
  const title = 'UnbrokenSupercalifragilisticSectionNameWithAnExtendedEnding';
  await page.getByLabel('Custom section title').fill(title);
  await expect(page.locator('.section-details-heading h2')).toHaveText(title);
  for (const width of [320, 390, 1100, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    expect(
      await page
        .locator('.section-details-heading h2')
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
  }
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  const longItem = page.locator('.arrangement-item').filter({ hasText: title });
  await expect(longItem).toContainText('Bars unknown');
  expect(await longItem.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});
