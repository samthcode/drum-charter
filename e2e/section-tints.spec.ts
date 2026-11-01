import { expect, test, type Locator, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { choose } from './select-helper';

const background = (locator: Locator) =>
  locator.evaluate((element) => getComputedStyle(element).backgroundColor);

async function openDemo(page: Page, dark = false) {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/');
  await page.evaluate((dark) => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }, dark);
  await page.getByRole('button', { name: /Explore an original demo/ }).click();
}

for (const width of [1440, 390]) {
  for (const dark of [false, true]) {
    test(`compact lyrics and section tints at ${width}px in ${dark ? 'dark' : 'light'} theme`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 1000 });
      await openDemo(page, dark);
      const verse = page.locator('.roadmap-row.role-verse').first();
      const chorus = page.locator('.roadmap-row.role-chorus').first();
      const verseTint = await background(verse);
      expect(verseTint).not.toBe(await background(chorus));
      await verse.locator('.arrangement-item').click();
      const group = page.getByRole('group', { name: 'Lyrics visible in preview' });
      const lines = group.locator('.lyric-line-toggle');
      const rowStyle = await lines.first().evaluate((el) => {
        const style = getComputedStyle(el);
        return {
          height: el.getBoundingClientRect().height,
          fontSize: style.fontSize,
          border: style.borderTopWidth,
        };
      });
      expect(rowStyle.fontSize).toBe('14px');
      expect(rowStyle.border).toBe('0px');
      expect(rowStyle.height).toBe(width === 390 ? 36 : 28);
      await group.getByRole('button', { name: 'No lines', exact: true }).click();
      await expect(group.locator('[aria-pressed="true"]')).toHaveCount(0);
      await lines.nth(1).focus();
      await page.keyboard.press('Space');
      await expect(lines.nth(1)).toHaveAttribute('aria-pressed', 'true');
      expect(await background(lines.nth(1))).not.toBe(await background(lines.first()));
      await expect(lines.nth(1)).toBeFocused();
      expect(await lines.nth(1).evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
      await group.getByRole('button', { name: 'All lines', exact: true }).click();
      await expect(group.locator('[aria-pressed="true"]')).toHaveCount(4);
      const inspector = page.getByRole('region', { name: 'Section inspector' });
      await inspector.locator('.lyric-text-editor > summary').click();
      await inspector
        .getByLabel('Section lyrics', { exact: true })
        .fill(
          `The streetlights count the miles behind\n${'Longlyric'.repeat(35)}\nA quiet count\nHome again`,
        );
      await expect(lines.nth(1)).toContainText('Longlyric');
      expect(await group.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      const accessibility = await new AxeBuilder({ page }).include('.lyric-visibility').analyze();
      expect(accessibility.violations).toEqual([]);
      await page.screenshot({ path: test.info().outputPath('arrange.png'), fullPage: true });
      await page.getByRole('button', { name: 'Slice lyrics', exact: true }).click();
      const sliceVerse = page.locator('.slice-block.role-verse').first();
      const sliceChorus = page.locator('.slice-block.role-chorus').first();
      await expect(sliceVerse).toBeVisible();
      expect(await background(sliceVerse)).toBe(verseTint);
      expect(await background(sliceVerse)).not.toBe(await background(sliceChorus));
      expect((await new AxeBuilder({ page }).include('.slice-block').analyze()).violations).toEqual(
        [],
      );
      await page.screenshot({ path: test.info().outputPath('slicing.png'), fullPage: true });
      await page.getByRole('link', { name: 'Preview / Export' }).click();
      const paper = page.locator('.chart-paper');
      const paperVerse = paper.locator('.paper-section.role-verse').first();
      const paperChorus = paper.locator('.paper-section.role-chorus').first();
      expect(await background(paperVerse)).not.toBe(await background(paperChorus));
      await page.screenshot({ path: test.info().outputPath('preview-color.png'), fullPage: true });
      await choose(page, 'Output colors', 'monochrome');
      await expect(paper).toHaveClass(/paper-monochrome/);
      expect(await background(paperVerse)).toBe('rgba(0, 0, 0, 0)');
      expect(await background(paperChorus)).toBe('rgba(0, 0, 0, 0)');
      await page.screenshot({
        path: test.info().outputPath('preview-monochrome.png'),
        fullPage: true,
      });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    });
  }
}

test('preview/export padding insets headings and content for every highlighting style, including lyric-free sections', async ({
  page,
}) => {
  await openDemo(page);
  await page.getByRole('link', { name: 'Preview / Export' }).click();
  const paper = page.locator('.export-preview .chart-paper');
  await expect(paper).toBeVisible();
  for (const lyrics of ['all', 'none']) {
    await choose(page, 'Lyrics', lyrics);
    for (const style of ['rule', 'solid', 'plain']) {
      await choose(page, 'Section highlighting', style);
      expect(await background(paper.locator('.section-heading').first())).toBe('rgba(0, 0, 0, 0)');
      const insets = await paper.locator('.paper-section').evaluateAll((sections) =>
        sections.map((section) => {
          const outer = section.getBoundingClientRect();
          const heading = section.querySelector('.section-heading')!;
          const head = heading.getBoundingClientRect();
          const scale = outer.width / (section as HTMLElement).offsetWidth;
          return {
            childrenInset: Array.from(section.children).every((child) => {
              const box = child.getBoundingClientRect();
              return (
                box.left >= outer.left + 9 * scale &&
                box.right <= outer.right - 9 * scale &&
                box.top >= outer.top + 7 * scale &&
                box.bottom <= outer.bottom - 7 * scale
              );
            }),
            headingInset: Array.from(heading.children).every((child) => {
              const box = child.getBoundingClientRect();
              return box.left >= head.left + 7 * scale && box.right <= head.right - 7 * scale;
            }),
          };
        }),
      );
      expect(insets.length).toBeGreaterThan(0);
      expect(insets.every((inset) => inset.childrenInset && inset.headingInset)).toBe(true);
      if (lyrics === 'none') await expect(paper.locator('.paper-lyrics')).toHaveCount(0);
    }
    await page.screenshot({
      path: test.info().outputPath(`padding-${lyrics}.png`),
      fullPage: true,
    });
  }
});

test('color and monochrome print output preserve appearance without changing section geometry', async ({
  page,
}) => {
  await openDemo(page);
  await page.getByRole('link', { name: 'Preview / Export' }).click();
  const section = page.locator('.export-preview .paper-section.role-verse').first();
  await expect(section).toBeVisible();
  const tint = await background(section);
  await page.emulateMedia({ media: 'print' });
  expect(await background(section)).toBe(tint);
  await expect(section).toBeVisible();
  const colorBox = await section.boundingBox();
  expect(colorBox).not.toBeNull();
  await page.pdf({
    path: test.info().outputPath('section-color.pdf'),
    preferCSSPageSize: true,
    printBackground: true,
  });
  await page.emulateMedia({ media: 'screen' });
  await choose(page, 'Output colors', 'monochrome');
  await page.emulateMedia({ media: 'print' });
  expect(await background(section)).toBe('rgba(0, 0, 0, 0)');
  expect(await section.boundingBox()).toEqual(colorBox);
  await page.pdf({
    path: test.info().outputPath('section-monochrome.pdf'),
    preferCSSPageSize: true,
    printBackground: true,
  });
});
