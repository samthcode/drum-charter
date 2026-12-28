import { expect, test, type Page } from '@playwright/test';
import { emptyLibrary, newChart, newSong, type Library } from '../src/lib/model';
import { analyzeStructure, parseLyrics } from '../src/lib/sectioning';
import { moreAction, seeWhatIsThere, switchSheetView } from './pill-helpers';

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
  // Done takes Save's place: tapped before the sheet has gone, it counts as a double tap on Save.
  await expect(page.locator('.pill-sheet-ghost')).toHaveCount(0);

  // Exit edit mode via Done hero button, which is where Save cue was.
  await seeWhatIsThere(page);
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

test('Find lyrics: a new arrangement opens on its own chart, and an instrumental keeps the chart', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const library = emptyLibrary();
  const song = newSong('Stage Ballad', 'The Drummers');
  const words =
    '[Verse]\nOpening line in the quiet room\n\n[Chorus]\nFinal hook hits with the crash';
  const source = parseLyrics(words, 'manual');
  const chart = newChart(song.id, source);
  chart.content.sections = analyzeStructure(source).filter((section) => !section.candidate);
  chart.content.lyricCues = [{ line: 0, placement: 'end', text: 'Rim click' }];
  chart.reviewed = true;
  chart.view = 'chart';
  library.songs.push(song);
  library.charts.push(chart);
  let editions: object[] = [];
  await page.route('**/api/music?**', (route) => {
    const action = new URL(route.request().url()).searchParams.get('action');
    return route.fulfill({ json: { data: action === 'lyrics' ? editions : [] } });
  });
  await importLibrary(page, library);
  const sectionRows = page.getByRole('button', { name: /^Edit .+ type$/ });

  // Into a new arrangement: it is sectioned from its new words and opens on its chart, even
  // when the import starts from the lyrics.
  await page.goto(`/charts/${chart.id}/edit`);
  await expect(sectionRows).toHaveCount(2);
  await switchSheetView(page, 'Lyrics');
  await moreAction(page, 'Find lyrics');
  const picker = page.getByRole('dialog', { name: 'Choose lyrics', exact: true });
  await picker.getByRole('button', { name: 'Edit lyrics', exact: true }).click();
  const use = picker.getByRole('button', { name: 'Use these lyrics', exact: true });
  // A bare instruction is neither lyrics nor a heading: nothing to use.
  await picker.getByLabel('Lyrics / outline', { exact: true }).fill('[Repeat chorus]');
  await expect(picker.getByRole('alert')).toHaveText(/Add lyrics or a section heading/);
  await expect(use).toBeDisabled();
  await picker
    .getByLabel('Lyrics / outline', { exact: true })
    .fill('[Intro]\nHum along\n\n[Verse]\nBrand new words\n\n[Chorus]\nA brand new hook');
  await picker.getByText('Import options', { exact: true }).click();
  await picker.getByRole('checkbox', { name: 'Import into a new arrangement' }).check();
  await picker.getByRole('button', { name: 'Use these lyrics', exact: true }).click();
  await expect(page).not.toHaveURL(new RegExp(chart.id));
  await expect(sectionRows).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Show lyrics', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Find sections' })).toHaveCount(0);

  // An instrumental edition has no words to section from, so a chart keeps its sections, and a
  // new arrangement opens on its chart, saying which cues had nowhere to go.
  editions = [
    {
      id: 6,
      title: 'Stage Ballad',
      artist: 'The Drummers',
      album: 'Same words',
      duration: 120,
      instrumental: false,
      lyrics: words,
      timedLyrics: '',
    },
    {
      id: 7,
      title: 'Stage Ballad',
      artist: 'The Drummers',
      album: 'Instrumental',
      duration: 120,
      instrumental: true,
      lyrics: '',
      timedLyrics: '',
    },
  ];
  for (const asCopy of [true, false]) {
    await page.goto(`/charts/${chart.id}/edit`);
    await switchSheetView(page, 'Chart');
    await expect(sectionRows).toHaveCount(2);
    await moreAction(page, 'Find lyrics');
    // The edition already in use would only throw the sections away.
    const inUse = picker.getByText(/^These lyrics and timing are already in use/);
    await picker.getByRole('option', { name: /Same words/ }).click();
    await expect(use).toBeDisabled();
    await expect(inUse).toBeVisible();
    const lyricsField = picker.getByLabel('Lyrics / outline', { exact: true });
    await picker.getByRole('button', { name: 'Edit lyrics', exact: true }).click();
    await lyricsField.fill(`${words}\n\n`);
    await expect(use).toBeDisabled();
    // An instrumental may go without words, but not with the same words or a bare instruction
    // (timed or not) in their place; the reason shows beside the field being typed in.
    await picker.getByRole('option', { name: /Instrumental/ }).click();
    await picker.getByRole('button', { name: 'Edit lyrics', exact: true }).click();
    await lyricsField.fill(words);
    await expect(use).toBeDisabled();
    await expect(inUse).toBeVisible();
    for (const instruction of ['[Repeat chorus]', '[00:01.00][Repeat chorus]']) {
      await lyricsField.fill(instruction);
      await expect(picker.getByRole('alert')).toBeInViewport();
      await expect(use).toBeDisabled();
    }
    await lyricsField.fill('');
    await expect(picker.getByRole('alert')).toHaveCount(0);
    await expect(picker.getByText(/^Keeps this chart’s sections/)).toBeVisible();
    if (asCopy) {
      await picker.getByText('Import options', { exact: true }).click();
      await picker.getByRole('checkbox', { name: 'Import into a new arrangement' }).check();
      await expect(
        picker.getByText(/^Makes a new arrangement that keeps these sections/),
      ).toBeVisible();
    }
    await picker.getByRole('button', { name: 'Use these lyrics', exact: true }).click();
    await expect(picker).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/charts/${asCopy ? '(?!' : '('}${chart.id})`));
    await expect(sectionRows).toHaveCount(2);
    await expect(
      page.getByText(
        asCopy
          ? '1 lyric cue wasn’t carried into this arrangement'
          : '1 lyric cue was removed with its line',
        { exact: true },
      ),
    ).toBeVisible();
    // Undo on a new arrangement's page would act on the original chart.
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(
      asCopy ? 0 : 1,
    );
  }
});
