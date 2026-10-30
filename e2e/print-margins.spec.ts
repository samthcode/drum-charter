import { expect, test, type Page } from '@playwright/test';
import { pdfGeometry } from './pdf-geometry';

const gutterPt = (14 * 72) / 25.4;
// Font ascender/descent boxes and page-unit rounding differ slightly between PDF renderers.
const minimumClearancePt = gutterPt - 1.5;

async function openDemo(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /Explore an original demo/ }).click();
  await expect(page.locator('.editor-title-row h1')).toHaveText('Northbound');
}
async function forceNoBrowserMargins(page: Page) {
  // Simulate browser print settings suppressing CSS page margins, as in the reported Firefox PDF.
  await page.addStyleTag({ content: '@page { margin: 0 !important; }' });
  await page.emulateMedia({ media: 'print' });
}
function expectGutters(pages: Awaited<ReturnType<typeof pdfGeometry>>) {
  expect(pages.length).toBeGreaterThan(0);
  for (const page of pages) {
    expect(page.text, `page ${page.number} should not be blank`).not.toBe('');
    for (const edge of ['left', 'right', 'top', 'bottom'] as const) {
      expect(
        page[edge],
        `page ${page.number}: ${edge} gutter in PDF points`,
      ).toBeGreaterThanOrEqual(minimumClearancePt);
    }
  }
}

for (const paper of ['A4', 'Letter'] as const) {
  test(`${paper} PDF retains all four gutters on every page with browser margins disabled`, async ({
    page,
  }) => {
    await openDemo(page);
    const notes = Array.from(
      { length: 75 },
      (_, i) =>
        `Original rehearsal instruction ${i + 1}: keep the pulse steady and leave room for the band.`,
    ).join('\n');
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('.section-details').getByLabel('Section notes', { exact: true }).fill(notes);
    await page.getByRole('link', { name: 'Preview / Export' }).click();
    await page.getByLabel('Paper size', { exact: true }).selectOption(paper);
    if (paper === 'Letter') await page.getByLabel('Spacing').selectOption('compact');
    await expect(page.locator('.export-preview .paper-count').first()).toHaveText('8 bars');
    const previewPadding = await page
      .locator('.chart-paper')
      .evaluate((el) => getComputedStyle(el).paddingLeft);
    await forceNoBrowserMargins(page);
    const printPadding = await page
      .locator('.chart-paper')
      .evaluate((el) => getComputedStyle(el).paddingLeft);
    expect(printPadding).toBe(previewPadding);
    expect(parseFloat(printPadding)).toBeCloseTo((14 * 96) / 25.4, 1);
    const pdf = await page.pdf({
      path: test.info().outputPath(`long-chart-${paper}.pdf`),
      preferCSSPageSize: true,
      printBackground: true,
      margin: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    const pages = await pdfGeometry(pdf);
    expect(pages.length).toBeGreaterThanOrEqual(3);
    expectGutters(pages);
    expect(pages.map((p) => p.text).join(' ')).toContain('Original rehearsal instruction 75');
    expect(pages.map((p) => p.text).join(' ')).toContain('CHORUS 3');
    expect(pages.map((p) => p.text).join(' ')).toContain('8 bars');
    expect(pages[0].width).toBeCloseTo(paper === 'A4' ? 595 : 612, 0);
    expect(pages[0].height).toBeCloseTo(paper === 'A4' ? 842 : 792, 0);
  });
}

test('setlist cover, transition notes, and repeated charts stay inside the PDF gutter', async ({
  page,
}) => {
  await openDemo(page);
  await page.getByRole('button', { name: 'Save version', exact: true }).click();
  await page.getByRole('link', { name: 'Setlists', exact: true }).click();
  await page.getByRole('button', { name: 'New setlist', exact: true }).click();
  await page.getByLabel('Setlist name', { exact: true }).fill('Print gutter regression');
  await page.getByRole('button', { name: 'Create setlist', exact: true }).click();
  await expect(page).toHaveURL(/\/setlists\/[\w-]+$/);
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: 'Add chart', exact: true }).click();
    await page.getByRole('button', { name: 'Add v1', exact: true }).click();
    await expect(page.locator('.setlist-entries>li')).toHaveCount(i + 1);
  }
  await page
    .getByLabel('Transition notes for song 1', { exact: true })
    .fill('Transition marker stays inside the document gutter.');
  await page.getByRole('button', { name: 'Preview / Export', exact: true }).click();
  await expect(page.locator('.chart-paper .setlist-transition')).toHaveCount(1);
  await forceNoBrowserMargins(page);
  const pdf = await page.pdf({
    path: test.info().outputPath('setlist-gutters.pdf'),
    preferCSSPageSize: true,
    printBackground: true,
    margin: { top: 0, right: 0, bottom: 0, left: 0 },
  });
  const pages = await pdfGeometry(pdf);
  expect(pages.length).toBeGreaterThanOrEqual(3);
  expectGutters(pages);
  expect(pages.map((p) => p.text).join(' ')).toContain('Transition marker');
  expect(pages.map((p) => p.text).join(' ')).toContain('8 bars');
  expect(pages[0].width).toBeCloseTo(595, 0);
  expect(pages[0].height).toBeCloseTo(842, 0);
});
