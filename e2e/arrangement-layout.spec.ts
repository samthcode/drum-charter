import { choose } from './select-helper';
import { expect, test, type Locator } from '@playwright/test';

test('collapsed mobile sections truncate lyric summaries to one line', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/');
  await page.getByRole('button', { name: /Explore an original demo/ }).click();
  const verse = page.locator('.roadmap-row.role-verse').first();
  await verse.locator('.arrangement-item').click();
  const inspector = page.getByRole('region', { name: 'Section inspector' });
  await inspector.getByRole('button', { name: 'All lines', exact: true }).click();
  const lyrics = verse.locator('.roadmap-lyric');
  const fullText = await lyrics.textContent();
  await page.getByRole('button', { name: 'Close section inspector' }).click();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const style = await lyrics.evaluate((el) => {
      const css = getComputedStyle(el);
      return {
        whiteSpace: css.whiteSpace,
        overflow: css.overflow,
        ellipsis: css.textOverflow,
        height: el.getBoundingClientRect().height,
        clipped: el.scrollWidth > el.clientWidth,
      };
    });
    expect(style.whiteSpace).toBe('nowrap');
    expect(style.overflow).toBe('hidden');
    expect(style.ellipsis).toBe('ellipsis');
    expect(style.clipped).toBe(true);
    expect(style.height).toBeLessThan(24);
    await expect(lyrics).toHaveText(fullText!);
  }
  await verse.locator('.arrangement-item').click();
  await expect(inspector).toBeVisible();
  const toolbar = inspector.locator('.inspector-toolbar');
  expect(await toolbar.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
    await inspector.evaluate((el) => getComputedStyle(el).backgroundColor),
  );
  expect(await lyrics.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('nowrap');
  expect((await lyrics.boundingBox())!.height).toBeLessThan(24);
  const summaryPadding = await verse
    .locator('.roadmap-cues')
    .evaluate((el) => getComputedStyle(el).paddingRight);
  expect(parseFloat(summaryPadding)).toBeGreaterThanOrEqual(8);
  await expect(inspector.locator('.lyric-line-toggle')).toHaveCount(4);
});

test('inspector bar count matches the section type control and fits its unknown placeholder', async ({
  page,
}) => {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/');
  await page.getByRole('button', { name: /Explore an original demo/ }).click();
  await page.locator('.arrangement-item.role-verse').first().click();
  const fields = page.locator('.section-main-fields');
  const bars = fields.getByRole('spinbutton', { name: 'Bars', exact: true });
  const type = fields.getByRole('button', { name: 'Section type', exact: true });
  await bars.clear();
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const barsBox = await bars.boundingBox();
    const typeBox = await type.boundingBox();
    expect(barsBox!.height).toBe(typeBox!.height);
    expect(barsBox!.y).toBe(typeBox!.y);
    expect(await bars.evaluate((el) => getComputedStyle(el).fontSize)).toBe(
      await type.evaluate((el) => getComputedStyle(el).fontSize),
    );
    expect(
      await bars.evaluate((el) => {
        const input = el as HTMLInputElement;
        const style = getComputedStyle(input);
        const context = document.createElement('canvas').getContext('2d')!;
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        // Number-input clientWidth varies across Chromium versions. Measure
        // the visible border box so padding is counted exactly once.
        const innerBoxWidth =
          input.getBoundingClientRect().width -
          parseFloat(style.borderLeftWidth) -
          parseFloat(style.borderRightWidth);
        // Reserve room for padding and native number steppers as well as the placeholder.
        return (
          context.measureText(input.placeholder).width +
            parseFloat(style.paddingLeft) +
            parseFloat(style.paddingRight) +
            20 <=
          innerBoxWidth
        );
      }),
    ).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`inspector-controls-${width}.png`) });
  }
  await bars.fill('9999');
  await expect(bars).toHaveValue('9999');
});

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
