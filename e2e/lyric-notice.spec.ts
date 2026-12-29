import { expect, test, type Download, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream } from 'pdf-lib';
import { createDemo } from '../src/lib/demo';
import { newDrumSheet } from '../src/lib/drums';
import { emptyLibrary, type Library } from '../src/lib/model';
import { seeWhatIsThere } from './pill-helpers';
import { setlistFixture } from './setlist-fixture';

const OPENING = 'The streetlights count the miles behind';

async function importLibrary(page: Page, library: Library) {
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'lyrics-v1.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        format: 'drumcharter-project',
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        library,
      }),
    ),
  });
  await page.getByRole('button', { name: 'Import safely' }).click();
  await saved(page);
}
const saved = (page: Page) =>
  expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();

/** A chart whose sections print their opening lyrics, one of them all of its own. */
async function openLyricChart(page: Page) {
  const { song, chart } = createDemo();
  const [first] = chart.content.sections;
  chart.exportLook = { preset: 'stand', sections: { [first.id]: { lyrics: 'all' } } };
  const library = emptyLibrary();
  library.songs.push(song);
  library.charts.push(chart);
  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/export`);
  await expect(preview(page)).toContainText(OPENING);
}

const preview = (page: Page) => page.getByRole('group', { name: /^Page 1 of/ });
const notice = (page: Page) => page.getByRole('dialog', { name: 'A quick note on lyrics' });
const press = (page: Page, name: string) =>
  notice(page).getByRole('button', { name, exact: true }).click();
const savePdf = (page: Page) => page.getByRole('button', { name: 'Save PDF', exact: true });
const seen = (page: Page) =>
  page.evaluate(
    () =>
      JSON.parse(localStorage.getItem('drumcharter:prefs:v1') ?? '{}').lyricsNoticeSeen ?? false,
  );
async function download(page: Page, tap: () => Promise<void>) {
  const [file] = await Promise.all([page.waitForEvent('download'), tap()]);
  return file;
}
const text = async (file: Download) => (await readFile((await file.path())!)).toString();
/** Every run of text drawn in a PDF, as its glyph codes. */
async function drawnText(file: Download) {
  const pdf = await PDFDocument.load(await readFile((await file.path())!));
  return pdf.getPages().map((page) => {
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray() : [contents];
    return streams
      .map((stream) => pdf.context.lookup(stream) as PDFRawStream)
      .map((stream) => Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1'))
      .flatMap((operators) => operators.match(/<[0-9A-Fa-f]+> Tj/g) ?? []);
  });
}

test('the first export with lyrics explains lyric rights, once', async ({ page }) => {
  await openLyricChart(page);
  await savePdf(page).click();
  await expect(notice(page)).toContainText(
    'DrumCharter doesn’t license song lyrics — they stay on your device for personal use. Only print, export or share lyrics where you have permission. You can always export a chart without lyrics.',
  );

  // Closing it exports nothing, and it asks again next time.
  let downloads = 0;
  page.on('download', () => downloads++);
  await page.keyboard.press('Escape');
  await expect(notice(page)).toHaveCount(0);
  await seeWhatIsThere(page);
  await savePdf(page).click();
  await press(page, 'Cancel');
  await expect(notice(page)).toHaveCount(0);
  await expect(preview(page)).toContainText(OPENING);
  expect(downloads).toBe(0);
  expect(await seen(page)).toBe(false);

  await seeWhatIsThere(page);
  await savePdf(page).click();
  await download(page, () => press(page, 'Continue'));
  await expect(preview(page)).toContainText(OPENING);
  expect(await seen(page)).toBe(true);

  await page.reload();
  await expect(preview(page)).toContainText(OPENING);
  await download(page, () => savePdf(page).click());
  await expect(notice(page)).toHaveCount(0);
});

test('Without lyrics saves a PDF made without them, and is not an acceptance', async ({ page }) => {
  const pdfFontFetch = page.waitForResponse(
    (res) => res.url().includes('/fonts/') && res.request().resourceType() === 'fetch' && res.ok(),
  );
  await openLyricChart(page);
  // Wait for the background PDF build to load its typefaces and finish serialising.
  await pdfFontFetch;
  await page.waitForTimeout(400);
  await savePdf(page).click();
  const first = await download(page, () => press(page, 'Without lyrics'));
  await expect(preview(page)).toContainText('Verse 1');
  await expect(preview(page)).not.toContainText(OPENING);
  expect(await seen(page)).toBe(false);

  // It stays without lyrics, so there is nothing more to ask, and the file matches the preview.
  await saved(page);
  await page.reload();
  await expect(preview(page)).toContainText('Verse 1');
  await expect(preview(page)).not.toContainText(OPENING);
  const second = await download(page, () => savePdf(page).click());
  await expect(notice(page)).toHaveCount(0);
  const drawn = await drawnText(first);
  expect(drawn.flat().length).toBeGreaterThan(0);
  expect(drawn).toEqual(await drawnText(second));

  // Turning lyrics back on brings the note back with them.
  await page.getByRole('button', { name: /^Lyrics/ }).click();
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect(preview(page)).toContainText(OPENING);
  await savePdf(page).click();
  await expect(notice(page)).toBeVisible();
});

test('text downloads and copies ask too', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openLyricChart(page);
  await page.getByRole('button', { name: 'Text, Plain text', exact: true }).click();
  const downloadText = page.getByRole('button', { name: 'Download plain text file' });
  await downloadText.click();
  const bare = await text(await download(page, () => press(page, 'Without lyrics')));
  expect(bare).toContain('Verse 1');
  expect(bare).not.toContain(OPENING);
  await expect(page.getByLabel('Plain text output')).not.toContainText(OPENING);

  await page.getByRole('button', { name: /^Lyrics/ }).click();
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await page.getByRole('button', { name: 'MD, Markdown', exact: true }).click();
  await expect(page.getByLabel('Markdown output')).toContainText(OPENING);
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await press(page, 'Continue');
  await expect(page.getByText('Markdown copied')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(OPENING);
  expect(await seen(page)).toBe(true);
});

test('a setlist goes without any lyrics; a lyrics-only chart cannot', async ({ page }) => {
  const fixture = setlistFixture();
  const lyricsOnly = fixture.library.charts.find((c) => c.songId === fixture.lyricSong.id)!;
  // A chart in the set that insists on its lyrics, whatever the setlist says.
  const { song, chart } = createDemo();
  chart.exportLook = {
    preset: 'stand',
    sections: { [chart.content.sections[0].id]: { lyrics: 'all' } },
  };
  fixture.library.songs.push(song);
  fixture.library.charts.push(chart);
  fixture.library.versions.push({
    ...structuredClone(fixture.library.versions[0]),
    id: 'insists',
    chartId: chart.id,
    song: structuredClone(song),
  });
  fixture.setlist.entries.push({
    id: 'insists',
    versionId: 'insists',
    chartId: chart.id,
    note: '',
  });
  await importLibrary(page, fixture.library);

  await page.goto(`/charts/${lyricsOnly.id}/export`);
  await savePdf(page).click();
  await expect(notice(page).getByRole('button', { name: 'Continue' })).toBeVisible();
  await expect(notice(page).getByRole('button', { name: 'Without lyrics' })).toHaveCount(0);
  await expect(notice(page)).not.toContainText('without lyrics');

  await page.goto(`/setlists/${fixture.setlist.id}/export`);
  await page.getByRole('button', { name: 'Text, Plain text', exact: true }).click();
  const output = page.getByLabel('Plain text output');
  await expect(output).toContainText('Lanterns over empty streets');
  await expect(output).toContainText(OPENING);
  await page.getByRole('button', { name: 'Download plain text file' }).click();
  const bare = await text(await download(page, () => press(page, 'Without lyrics')));
  expect(bare).toContain('Paper Satellites');
  expect(bare).not.toContain('Lanterns over empty streets');
  expect(bare).not.toContain(OPENING);
  await expect(output).toHaveText(bare);
});

test('exports with no lyrics in them never ask', async ({ page }) => {
  const fixture = setlistFixture();
  const score = { ...newDrumSheet('4/4'), name: 'Verse pocket' };
  score.bars[0][0].hits.push({ drum: 'snare', tick: 0 });
  fixture.library.sheetMusic = [score];
  await importLibrary(page, fixture.library);
  for (const path of [
    `/sheet-music/${score.id}/export`,
    `/charts/${fixture.first.chart.id}/export`,
  ]) {
    await page.goto(path);
    await expect(preview(page)).toBeVisible();
    await download(page, () => savePdf(page).click());
    await expect(notice(page)).toHaveCount(0);
  }
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true });

  for (const choice of ['Continue', 'Without lyrics'])
    test(`${choice} opens the share sheet from its own tap`, async ({ page }) => {
      await page.addInitScript(() => {
        const shared: (string | undefined)[] = [];
        Object.assign(window, { shared });
        navigator.canShare = () => true;
        // Browsers refuse to share outside a tap; `window.event` is only set within one.
        navigator.share = async () => void shared.push(window.event?.type);
      });
      const pdfFontFetch = page.waitForResponse(
        (res) =>
          res.url().includes('/fonts/') && res.request().resourceType() === 'fetch' && res.ok(),
      );
      await openLyricChart(page);
      // Wait for the background PDF build to load pdf-lib and its typefaces, then finish writing.
      await pdfFontFetch;
      await page.waitForTimeout(500);
      await savePdf(page).click();
      await expect(notice(page)).toBeVisible();
      if (choice === 'Without lyrics') await page.waitForTimeout(1500);
      await press(page, choice);
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { shared: unknown }).shared))
        .toEqual(['click']);
    });
});
