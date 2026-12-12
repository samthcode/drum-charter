import { expect, test, type Page } from '@playwright/test';
import { emptyLibrary, newChart, newSong, type Library } from '../src/lib/model';
import { analyzeStructure, parseLyrics } from '../src/lib/sectioning';
import { switchSheetView } from './pill-helpers';

async function importLibrary(page: Page, library: Library) {
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'lyric-cues-v1.json',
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

test('authors, edits, deletes, renders, and remaps lyric cues while keeping gig mode read-only', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const library = emptyLibrary();
  const song = newSong('Stage Ballad', 'The Drummers');
  const source = parseLyrics(
    [
      '[Verse]',
      'Opening line in the quiet room',
      'Second line building slowly up',
      'Third line that will be removed',
      '',
      '[Chorus]',
      'Final hook hits with the crash',
    ].join('\n'),
    'manual',
  );
  const chart = newChart(song.id, source);
  chart.content.bpm = 96;
  chart.content.sections = analyzeStructure(source).filter((section) => !section.candidate);
  chart.reviewed = true;
  chart.view = 'lyrics';
  library.songs.push(song);
  library.charts.push(chart);

  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/edit`);
  await expect(page.getByRole('heading', { name: 'Stage Ballad', exact: true })).toBeVisible();

  // Enter lyric cue edit mode from the clear edit button on the lyrics view.
  await page.getByRole('button', { name: 'Edit cues', exact: true }).click();

  // Add an end-of-line cue on line 1.
  await page
    .getByRole('button', {
      name: 'Add cue to line 1: Opening line in the quiet room',
      exact: true,
    })
    .click();
  const addSheet = page.getByRole('dialog', { name: 'Add lyric cue', exact: true });
  await addSheet.getByLabel('Cue note').fill('Rim click on 4');
  await addSheet.getByRole('button', { name: 'Add cue', exact: true }).click();
  await expect(addSheet).toHaveCount(0);

  // Add a between-line cue after line 3.
  await page.getByRole('button', { name: 'Add cue after line 3', exact: true }).click();
  const betweenSheet = page.getByRole('dialog', { name: 'Add lyric cue', exact: true });
  await betweenSheet.getByLabel('Cue note').fill('2-bar tom build');
  await betweenSheet.getByRole('button', { name: 'Add cue', exact: true }).click();
  await expect(betweenSheet).toHaveCount(0);

  // Edit the end-of-line cue.
  await page.getByRole('button', { name: 'Edit cue for line 1: Rim click on 4' }).click();
  const editSheet = page.getByRole('dialog', { name: 'Edit lyric cue', exact: true });
  await editSheet.getByLabel('Cue note').fill('Cross-stick on 4');
  await editSheet.getByRole('button', { name: 'Save cue', exact: true }).click();

  // Exit edit mode via Done hero button.
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.locator('.lyric-sheet')).toContainText('Cross-stick on 4');
  await expect(page.locator('.lyric-sheet')).toContainText('2-bar tom build');

  // Switch to Chart view: only written cues whose associated lyric line is pinned appear on the chart.
  await switchSheetView(page, 'Chart');
  const firstRow = page.locator('.timeline-row').first();
  await expect(firstRow.locator('.timeline-cue-lyric')).toContainText(
    'Opening line in the quiet room',
  );
  await expect(firstRow.locator('.timeline-lyric-cues')).toContainText('Cross-stick on 4');
  await expect(firstRow.locator('.timeline-lyric-cues')).not.toContainText('2-bar tom build');
  await expect(firstRow.locator('.timeline-cue-lyric')).not.toContainText('Cross-stick on 4');

  // Pinning line 3 in the section reader reveals its between-line cue on the chart view.
  await firstRow.getByRole('button', { name: 'Read Verse 1 lyrics', exact: true }).click();
  await page
    .getByRole('button', { name: 'Pin cue: Third line that will be removed', exact: true })
    .click();
  await switchSheetView(page, 'Chart');
  await expect(firstRow.locator('.timeline-lyric-cues')).toContainText('Cross-stick on 4');
  await expect(firstRow.locator('.timeline-lyric-cues')).toContainText('2-bar tom build');

  // Enter standalone gig mode: read-only, shows cues, and cannot enter cue edit mode.
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto(`/charts/${chart.id}/play/lyrics`);
  await expect(page.locator('.lyric-sheet')).toContainText('Cross-stick on 4');
  await expect(page.locator('.lyric-sheet')).toContainText('2-bar tom build');
  await expect(page.getByRole('button', { name: 'Edit cues', exact: true })).toHaveCount(0);

  // Return to non-gig lyrics view and tweak lyrics (fix typo on line 1, remove line 3) from edit mode.
  await page.goto(`/charts/${chart.id}/edit`);
  await switchSheetView(page, 'Lyrics');
  await page.getByRole('button', { name: 'Edit cues', exact: true }).click();
  await page.getByRole('button', { name: /Edit text/ }).click();
  const lyricsDialog = page.getByRole('dialog', { name: 'Edit lyrics', exact: true });
  await lyricsDialog
    .getByRole('textbox', { name: 'Song lyrics', exact: true })
    .fill(
      [
        'Opening line in the quiet room!',
        'Second line building slowly up',
        '',
        'Final hook hits with the crash',
      ].join('\n'),
    );
  await lyricsDialog.getByRole('button', { name: 'Save lyrics', exact: true }).click();

  // Surviving cue remaps; user is told the cue on deleted line 3 was dropped.
  await expect(page.getByText('1 lyric cue was removed with its line')).toBeVisible();
  await expect(page.locator('.lyric-sheet')).toContainText('Cross-stick on 4');
  await expect(page.locator('.lyric-sheet')).not.toContainText('2-bar tom build');

  // Delete the remaining cue cleanly.
  await page.getByRole('button', { name: 'Edit cue for line 1: Cross-stick on 4' }).click();
  const deleteSheet = page.getByRole('dialog', { name: 'Edit lyric cue', exact: true });
  await deleteSheet.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.locator('.lyric-sheet')).not.toContainText('Cross-stick on 4');
});
