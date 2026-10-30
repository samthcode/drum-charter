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

test('arrangement keeps names and bar counts readable in narrow columns and at larger text sizes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/');
  await page.getByRole('button', { name: /Explore an original demo/ }).click();
  const items = page.locator('.arrangement-item');
  await items.filter({ hasText: 'Verse 1' }).click();
  await page.locator('.section-details').getByLabel('Bars', { exact: true }).clear();
  await page.locator('.arrangement-item.role-chorus').filter({ hasText: 'Chorus 1' }).click();
  await page.locator('.section-details').getByLabel('Bars', { exact: true }).fill('9999');
  await page.getByLabel('New section type').selectOption('post-chorus');
  await page.locator('.add-section').getByRole('button', { name: 'Add section' }).click();
  await expect(items.filter({ hasText: 'Post-Chorus' })).toContainText('Bars unknown');

  // Reproduce larger type such as the reported screenshot, in addition to normal sizing.
  await page.addStyleTag({
    content:
      '.arrangement-item strong { font-size: 18px; } .arrangement-item .arrangement-count { font-size: 16px; }',
  });
  for (const width of [1440, 1201, 1200, 1100, 900, 681, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    if (width <= 680) await page.getByRole('button', { name: 'Arrange', exact: true }).click();
    const verse = items.filter({ hasText: 'Verse 1' });
    const chorus = page.locator('.arrangement-item.role-chorus').filter({ hasText: 'Chorus 1' });
    const post = items.filter({ hasText: 'Post-Chorus' });
    await expectWholeWord(verse.locator('strong'), 'Verse');
    await expectWholeWord(chorus.locator('strong'), 'Chorus');
    await expectWholeWord(post.locator('strong'), 'Post');
    await expectWholeWord(post.locator('strong'), 'Chorus');
    await expect(verse.locator('.arrangement-count')).toHaveText('Bars unknown');
    await expectWholeWord(verse.locator('.arrangement-count'), 'Bars unknown');
    await expect(chorus.locator('.arrangement-count')).toHaveText('9999 bars');
    await expectWholeWord(chorus.locator('.arrangement-count'), '9999 bars');
    await expect(items.filter({ hasText: 'Intro?' }).locator('.arrangement-candidate')).toHaveText(
      'Unconfirmed · not exported',
    );
    for (const item of [verse, chorus, post]) {
      const geometry = await item.evaluate((el) => {
        const row = el.getBoundingClientRect();
        const name = el.querySelector('strong')!.getBoundingClientRect();
        const count = el.querySelector('.arrangement-count')!.getBoundingClientRect();
        return {
          row: { left: row.left, right: row.right },
          name: { left: name.left, right: name.right, bottom: name.bottom },
          count: { left: count.left, right: count.right, top: count.top },
        };
      });
      expect(geometry.name.left).toBeGreaterThanOrEqual(geometry.row.left);
      expect(geometry.name.right).toBeLessThanOrEqual(geometry.row.right);
      expect(geometry.count.left).toBeGreaterThanOrEqual(geometry.row.left);
      expect(geometry.count.right).toBeLessThanOrEqual(geometry.row.right);
      expect(geometry.count.top).toBeGreaterThanOrEqual(geometry.name.bottom);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    if (width === 1100 || width === 320) {
      await page.locator('.arrangement').scrollIntoViewIfNeeded();
      await page.screenshot({ path: test.info().outputPath(`arrangement-${width}.png`) });
    }
  }
  await items.filter({ hasText: 'Post-Chorus' }).click();
  await page.locator('.section-details').getByText('Custom title (optional)').click();
  const title = 'UnbrokenSupercalifragilisticSectionNameWithAnExtendedEnding';
  await page.getByLabel('Custom section title').fill(title);
  await expect(page.locator('.section-details-heading h2')).toHaveText(title);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  const longItem = items.filter({ hasText: title });
  await expect(longItem).toContainText('Bars unknown');
  expect(await longItem.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  for (const width of [1100, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    expect(await longItem.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(
      await page
        .locator('.section-details-heading h2')
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
  }
});
