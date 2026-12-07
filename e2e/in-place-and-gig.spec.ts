import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { DEMO_LYRICS } from '../src/lib/demo';
import { emptyLibrary, newChart, newSong, type Library } from '../src/lib/model';
import { analyzeStructure, parseLyrics } from '../src/lib/sectioning';
import { setlistFixture } from './setlist-fixture';

async function importLibrary(page: Page, library: Library) {
  await page.goto('/settings');
  await page.locator('input[type=file]').setInputFiles({
    name: 'issue37-v1.json',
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
  await page.getByRole('button', { name: 'Import safely', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
}

async function backup(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto('/settings');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Back up library', exact: true }).click();
  return JSON.parse(await readFile((await (await downloading).path())!, 'utf8')) as {
    library: Library;
  };
}

test('in-place chart edits modify notes, bars, and types with #35 recalculation and unified PillSheet', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const library = emptyLibrary();
  const song = newSong('Midnight Run', 'The Drivers');
  const source = parseLyrics(DEMO_LYRICS, 'manual');
  const chart = newChart(song.id, source);
  chart.content.bpm = 122;
  chart.content.sections = analyzeStructure(source).filter((section) => !section.candidate);
  chart.content.sections.forEach((section) => {
    section.notes = '';
  });
  chart.reviewed = true;
  library.songs.push(song);
  library.charts.push(chart);

  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/edit`);
  await expect(page.getByRole('heading', { name: 'Midnight Run', exact: true })).toBeVisible();

  // Tapping the empty notes column hitbox focuses the notes textarea immediately
  const firstRow = page.locator('.timeline-row').first();
  await firstRow.locator('[data-field="notes"]').click();
  const sheet = page.getByRole('dialog');
  const notesInput = sheet.getByLabel('Section notes');
  await expect(notesInput).toBeFocused();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await notesInput.fill('Tight hats on 8ths');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(firstRow).toContainText('Tight hats on 8ths');

  // Tapping the bars cell updates bar count via preset
  await firstRow.locator('[data-field="bars"]').click();
  await page.getByRole('dialog').getByRole('button', { name: '16', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(firstRow).toContainText('16');

  // Relabelling Pre-chorus 1 to Chorus triggers #35 recalculation with undoable toast
  const secondRow = page.locator('.timeline-row').nth(1);
  await secondRow.locator('[data-field="type"]').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Chorus', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/Updated \d+ other section/)).toBeVisible();

  // Undo reverts automatic recalculation while keeping user's relabel
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(secondRow).toContainText('Chorus 1');
});

test('standalone gig mode is strictly read-only, reuses GigDock, and never mutates chart data', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = setlistFixture();
  const originalChart = fixture.first.chart;
  originalChart.content.bpm = 118;
  await importLibrary(page, fixture.library);
  await page.goto(`/charts/${originalChart.id}/edit`);

  // Enter standalone gig mode from the reading-tools shelf
  await page.getByRole('link', { name: 'Gig mode', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/charts/${originalChart.id}/play`));
  await expect(page.locator('.gig-dock')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Play count-in, 118 BPM', exact: true }),
  ).toBeVisible();

  // Strictly read-only: no edit hitboxes, no highlight cycle buttons, no Cut/More controls
  await expect(page.locator('.timeline-edit-cell')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Cycle highlight/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cut sections', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'More chart actions', exact: true })).toHaveCount(
    0,
  );

  // Tapping notes or bars on a row does not open any edit dialog
  await page.locator('.timeline-notes').first().click({ force: true });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.locator('.timeline-bars').first().click({ force: true });
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // View switching works locally in gig mode without mutating chart.view or updatedAt
  const dock = page.locator('.gig-dock');
  await dock.getByRole('button', { name: /Change view/ }).click();
  await dock.getByRole('button', { name: 'Lyrics', exact: true }).click();
  await expect(page.locator('.lyric-sheet')).toBeVisible();
  await dock.getByRole('button', { name: /Change view/ }).click();
  await dock.getByRole('button', { name: 'Chart', exact: true }).click();
  await expect(page.locator('.timeline')).toBeVisible();

  // Focus view works in standalone gig mode
  await dock.getByRole('button', { name: 'Focus view', exact: true }).click();
  await expect(dock.getByRole('button', { name: 'Exit focus view', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dock.getByRole('button', { name: 'Focus view', exact: true })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // Exit gig mode returns cleanly to editable chart view
  await dock.getByRole('link', { name: 'Exit gig mode', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/charts/${originalChart.id}/edit$`));
  await expect(page.locator('.timeline-edit-cell').first()).toBeVisible();

  // Verify chart data was never mutated during gig session
  const exported = await backup(page);
  const saved = exported.library.charts.find((item) => item.id === originalChart.id);
  expect(saved?.view).toBe(originalChart.view);
  expect(saved?.updatedAt).toBe(originalChart.updatedAt);

  // Pinning a view in standalone gig mode persists across exits without mutating chart.view or updatedAt
  await page.goto(`/charts/${originalChart.id}/edit`);
  await page.getByRole('link', { name: 'Gig mode', exact: true }).click();
  await dock.getByRole('button', { name: /Change view/ }).click();
  await dock.getByRole('button', { name: 'Lyrics', exact: true }).click();
  await expect(page.locator('.sheet-page')).toHaveAttribute('data-view', 'lyrics');
  await dock.getByRole('button', { name: /Change view/ }).click();
  await dock.getByRole('button', { name: 'Pin lyrics for gig mode', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();

  // Exit back to editable Chart view and re-enter standalone gig mode -> opens on pinned Lyrics
  await dock.getByRole('link', { name: 'Exit gig mode', exact: true }).click();
  await expect(page.locator('.sheet-page')).toHaveAttribute('data-view', 'chart');
  await page.getByRole('link', { name: 'Gig mode', exact: true }).click();
  await expect(page.locator('.sheet-page')).toHaveAttribute('data-view', 'lyrics');

  // Unpin in standalone gig mode -> next open returns to Chart
  await dock.getByRole('button', { name: /Lyrics pinned — Change view/ }).click();
  await dock.getByRole('button', { name: 'Unpin lyrics for gig mode', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await dock.getByRole('link', { name: 'Exit gig mode', exact: true }).click();
  await page.getByRole('link', { name: 'Gig mode', exact: true }).click();
  await expect(page.locator('.sheet-page')).toHaveAttribute('data-view', 'chart');
});

test('repurposed pencil button stays prominent when sectioning struggles', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const library = emptyLibrary();
  const song = newSong('Unstructured Jam', 'Live Band');
  const raw = Array.from(
    { length: 14 },
    (_, idx) => `Unique jam lyric line number ${idx + 1}`,
  ).join('\n');
  const chart = newChart(song.id, parseLyrics(raw, 'manual'));
  chart.reviewed = true;
  chart.analysisBaseline = { sourceKey: 'none', sections: [] };
  library.songs.push(song);
  library.charts.push(chart);

  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/edit`);

  const pencil = page.getByRole('button', { name: 'Cut sections', exact: true });
  await expect(pencil).toHaveAttribute('data-prominent', 'true');
  await expect(page.getByRole('link', { name: 'Cut lyrics into sections' })).toBeVisible();
  await pencil.click();
  await expect(page).toHaveURL(new RegExp(`/charts/${chart.id}/cut$`));
});
