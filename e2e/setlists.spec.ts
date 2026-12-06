import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { parseLyrics } from '../src/lib/sectioning';
import { setlistFixture } from './setlist-fixture';
import { openPillSearch } from './pill-helpers';

async function importSetlist(page: Page, fixture = setlistFixture()) {
  await page.goto('/settings');
  await page.locator('input[type=file]').setInputFiles({
    name: 'legacy-v1.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        format: 'drumcharter-project',
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        library: fixture.library,
      }),
    ),
  });
  await page.getByRole('button', { name: 'Import safely' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto(`/setlists/${fixture.setlist.id}`);
  return fixture;
}

test('gig focus stays compact across songs, with BPM restored when focus exits', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = setlistFixture();
  fixture.first.chart.content.bpm = 123;
  await importSetlist(page, fixture);
  await page.getByRole('link', { name: 'Start set' }).click();
  const dock = page.locator('.gig-dock');
  await expect(
    page.getByRole('button', { name: 'Play count-in, 123 BPM', exact: true }),
  ).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await dock.getByRole('button', { name: 'Focus view', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Play count-in, 123 BPM', exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open menu', exact: true })).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await dock.getByRole('button', { name: /Change view/ }).click();
  await dock.getByRole('button', { name: 'Lyrics', exact: true }).click();
  await expect(page.locator('.lyric-sheet')).toContainText(
    'The streetlights count the miles behind',
  );
  await expect(dock.getByRole('button', { name: 'Exit focus view', exact: true })).toBeVisible();
  await dock
    .getByRole('button', { name: 'Next song: Up next Paper Satellites', exact: true })
    .click();
  await expect(page.locator('.lyric-sheet')).toContainText('Lanterns over empty streets');
  await expect(dock.getByRole('button', { name: 'Exit focus view', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dock.getByRole('button', { name: 'Focus view', exact: true })).toBeFocused();
  await expect(
    page.getByRole('button', { name: 'Play count-in, 116 BPM', exact: true }),
  ).toBeVisible();
});

test('a v1 setlist opens live songs, switches views and navigates through lyrics-only and chart-only songs', async ({
  page,
}) => {
  const { setlist } = await importSetlist(page);
  await page.getByRole('link', { name: 'Start set' }).click();
  await expect(page.getByRole('heading', { name: 'Northbound', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Previous song' })).toBeDisabled();
  // Quick-jump running order sheet lets drummers jump directly to any song in the set.
  await page.getByRole('button', { name: /^Running order \(3 songs\)$/ }).click();
  const jumpSheet = page.getByRole('dialog', { name: 'Jump to song in setlist', exact: true });
  await expect(jumpSheet).toBeVisible();
  await jumpSheet.getByRole('button', { name: /Afterglow/ }).click();
  await expect(page.getByRole('heading', { name: 'Afterglow', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Running order \(3 songs\)$/ }).click();
  await jumpSheet.getByRole('button', { name: /Northbound/ }).click();
  await expect(page.getByRole('heading', { name: 'Northbound', exact: true })).toBeVisible();

  await page.getByRole('button', { name: /Change view/ }).click();
  const dock = await page.locator('.gig-dock').elementHandle();
  await page.getByRole('button', { name: 'Lyrics', exact: true }).click();
  await expect(page.locator('.sheet-page')).toHaveAttribute('data-view', 'lyrics');
  expect(
    await page.locator('.gig-dock').evaluate((element, previous) => element === previous, dock),
  ).toBe(true);
  await expect(page.locator('.lyric-sheet')).toContainText(
    'The streetlights count the miles behind',
  );
  await page.getByRole('button', { name: 'Next song: Up next Paper Satellites' }).click();
  await expect(page.locator('.lyric-sheet')).toContainText('Lanterns over empty streets');
  await expect(
    page.getByRole('button', { name: /Chart unavailable for this song/ }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Previous song' }).click();
  await expect(page.locator('.lyric-sheet')).toContainText(
    'The streetlights count the miles behind',
  );
  await page.getByRole('button', { name: 'Next song: Up next Paper Satellites' }).click();
  await page.getByRole('button', { name: 'Next song: Up next Afterglow' }).click();
  await expect(page.locator('.timeline')).toContainText('Open hats');
  await expect(
    page.getByRole('button', { name: /Lyrics unavailable for this song/ }),
  ).toBeDisabled();
  await expect(page.getByRole('button', { name: 'End of set' })).toBeDisabled();
  await page.goto(`/setlists/${setlist.id}`);
  await page.getByRole('button', { name: 'Setlist options', exact: true }).click();
  await page.getByRole('button', { name: 'Reorder running order', exact: true }).click();
  await page.getByRole('button', { name: 'Move song 1 down' }).click();
  await expect(page.locator('.running-song').first()).toContainText('Paper Satellites');
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.running-song').first()).toContainText('Paper Satellites');
  await expect(page.locator('.running-song').first()).toContainText('Acoustic interlude');
});

test('arrangement edits flow into gig view and print, and drag reordering persists', async ({
  page,
}) => {
  const { first, setlist } = await importSetlist(page);
  await page.goto(`/charts/${first.chart.id}/edit`);
  await page.locator('.timeline-row').first().locator('[data-field="notes"]').click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Section notes').fill('New live ending');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.timeline')).toContainText('New live ending');
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto(`/setlists/${setlist.id}`);
  await page.getByRole('link', { name: 'Start set' }).click();
  await expect(page.locator('.timeline')).toContainText('New live ending');
  await page.goto(`/setlists/${setlist.id}`);
  await page.getByRole('button', { name: 'Setlist options', exact: true }).click();
  await page.getByRole('button', { name: 'Print / Export', exact: true }).click();
  await expect(page.locator('.setlist-print')).toContainText('New live ending');
  await expect(page.locator('.setlist-print')).toContainText('Lanterns over empty streets');
  await page.getByRole('button', { name: 'Back to songs' }).click();
  const handle = page.getByRole('button', { name: 'Reorder Northbound' });
  const target = page.getByRole('button', { name: 'Reorder Afterglow' });
  const start = await handle.boundingBox();
  const end = await target.boundingBox();
  if (!start || !end) throw new Error('Drag controls are unavailable');
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator('.running-song').last()).toContainText('Northbound');
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.running-song').last()).toContainText('Northbound');
});

test('empty setlists has one creation action, a focused dialog and the shared search pill', async ({
  page,
}) => {
  await page.goto('/setlists');
  const create = page.getByRole('button', { name: 'New setlist', exact: true });
  await expect(create).toHaveCount(1);
  await expect(
    page.getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Filter setlists' })).toHaveCount(0);
  await create.click();
  const dialog = page.getByRole('dialog', { name: 'New setlist', exact: true });
  const name = dialog.getByRole('textbox', { name: 'Setlist name' });
  await expect(name).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Create setlist' })).toBeDisabled();
  await name.fill('   ');
  await expect(dialog.getByRole('button', { name: 'Create setlist' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(create).toBeFocused();
  await create.click();
  await name.fill('Saturday rehearsal');
  await name.press('Enter');
  await expect(
    page.getByRole('heading', { name: 'Saturday rehearsal', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.pill-dock').getByRole('button', { name: /Add songs/ })).toBeVisible();
});

test('setlist search prioritizes sets, searches their contents, and still opens songs and catalog recordings', async ({
  page,
}) => {
  const recording = {
    id: 'catalog-song',
    title: 'Northbound live',
    artist: 'Guest artist',
    album: '',
    duration: null,
    provider: 'itunes',
    providerId: '42',
    sourceUrl: '',
    version: '',
    instrumental: false,
    previewMatch: null,
  };
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [recording] } }));
  const fixture = await importSetlist(page);
  await page.goto('/setlists');
  let search = await openPillSearch(page);
  const results = page.getByRole('region', { name: 'Search matches' });
  await search.fill('Northbound');
  await expect(results.getByRole('button').first()).toContainText('Friday Night');
  await expect(results.getByRole('button', { name: /Northbound live/ })).toBeVisible();
  await expect(results.getByRole('button', { name: /^Northbound DrumCharter demo/ })).toBeVisible();
  await search.press('Enter');
  await expect(page).toHaveURL(`/setlists/${fixture.setlist.id}`);
  await page.goto('/setlists');
  search = await openPillSearch(page);
  await search.fill('Keep the middle');
  await expect(results.getByRole('button').first()).toContainText('Friday Night');
  await search.fill('Northbound');
  await results.getByRole('button', { name: /^Northbound DrumCharter demo/ }).click();
  await expect(page).toHaveURL(`/charts/${fixture.first.chart.id}/edit`);
  await page.goto('/setlists');
  search = await openPillSearch(page);
  await search.fill('Northbound');
  await results.getByRole('button', { name: /Northbound live/ }).click();
  await expect(page.getByRole('heading', { name: 'Northbound live', exact: true })).toBeVisible();
});

for (const width of [390, 1440]) {
  test(`multiple arrangements can be selected across searches and added in selection order at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const fixture = await importSetlist(page);
    const addSongs = page.locator('.pill-dock').getByRole('button', { name: /Add songs/ });
    await addSongs.click();
    const picker = page.getByRole('dialog', { name: 'Add songs', exact: true });
    const search = picker.getByRole('searchbox', { name: 'Find a song or arrangement' });
    await expect(search).toBeVisible();
    await expect(search).not.toBeFocused();
    await expect(picker.getByRole('button', { name: 'Add songs', exact: true })).toBeDisabled();
    await search.fill('Afterglow');
    await picker.getByRole('checkbox', { name: /Afterglow/ }).check();
    await search.fill('Paper');
    await picker.getByRole('checkbox', { name: /Paper Satellites/ }).check();
    await search.fill('no matching song');
    await expect(picker.getByRole('heading', { name: 'No matching songs' })).toBeVisible();
    await expect(picker.getByRole('status')).toHaveText('2 selected');
    await search.fill('');
    await expect(picker.getByRole('checkbox', { checked: true })).toHaveCount(2);
    await picker.getByRole('checkbox', { name: /Afterglow/ }).uncheck();
    await expect(picker.getByRole('status')).toHaveText('1 selected');
    await picker.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.locator('.running-entry')).toHaveCount(3);
    await expect(addSongs).toBeFocused();
    await addSongs.click();
    await expect(picker.getByRole('checkbox', { checked: true })).toHaveCount(0);
    await picker.getByRole('checkbox', { name: /Afterglow/ }).check();
    await search.fill('Paper');
    await picker.getByRole('checkbox', { name: /Paper Satellites/ }).check();
    await picker.getByRole('button', { name: 'Add 2 songs', exact: true }).click();
    await expect(picker).toHaveCount(0);
    await expect(page.locator('.running-entry')).toHaveCount(5);
    await expect(page.locator('.running-song').nth(3)).toContainText('Afterglow');
    await expect(page.locator('.running-song').nth(4)).toContainText('Paper Satellites');
    await expect(
      page.getByRole('status').filter({ hasText: 'Saved on this device' }),
    ).toBeVisible();
    await page.reload();
    await expect(page.locator('.running-entry')).toHaveCount(5);
    await page.locator('.running-song').last().click();
    await expect(page.locator('.lyric-sheet')).toContainText('Lanterns over empty streets');
    await expect(page.getByRole('button', { name: 'End of set' })).toBeDisabled();
    await expect(page).toHaveURL(new RegExp(`/setlists/${fixture.setlist.id}/play/`));
  });
}

test('the picker respects the remaining setlist capacity and allows deselection', async ({
  page,
}) => {
  const fixture = setlistFixture();
  fixture.setlist.entries = Array.from({ length: 299 }, (_, index) => ({
    ...fixture.setlist.entries[0],
    id: `limit-${index}`,
  }));
  await importSetlist(page, fixture);
  const addSongs = page.locator('.pill-dock').getByRole('button', { name: /Add songs/ });
  await addSongs.click();
  const picker = page.getByRole('dialog', { name: 'Add songs', exact: true });
  const songs = picker.getByRole('checkbox');
  await songs.first().check();
  await expect(songs.nth(1)).toBeDisabled();
  await songs.first().uncheck();
  await expect(songs.nth(1)).toBeEnabled();
  await songs.nth(1).check();
  await picker.getByRole('button', { name: 'Add 1 song', exact: true }).click();
  await expect(page.locator('.running-entry')).toHaveCount(300);
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await addSongs.click();
  await expect(picker.getByRole('status')).toHaveText(
    'This setlist has reached the 300-song limit.',
  );
  await expect(songs.first()).toBeDisabled();
  await expect(picker.getByRole('button', { name: 'Add songs', exact: true })).toBeDisabled();
});

for (const mode of ['live arrangement', 'section copies only', 'saved copy']) {
  test(`gig Lyrics always opens the whole song and text sizing stays local across songs (${mode})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const fixture = setlistFixture(),
      chart = fixture.first.chart;
    chart.content.sections[1].lines = structuredClone(chart.source.lines.slice(0, 2));
    chart.content.sections[2].lines = structuredClone(chart.source.lines.slice(2, 4));
    const firstLine = chart.source.lines[0].text,
      chorusLine = chart.source.lines[2].text;
    if (mode === 'section copies only') {
      chart.source = parseLyrics('');
      chart.content.pinnedLines = [];
    }
    fixture.library.versions[0].content = structuredClone(chart.content);
    if (mode === 'saved copy')
      fixture.library.charts = fixture.library.charts.filter((item) => item.id !== chart.id);
    await importSetlist(page, fixture);
    await page.getByRole('link', { name: 'Start set', exact: true }).click();
    const bottomSlider = page.getByRole('slider', { name: 'Text size', exact: true });
    await expect(bottomSlider).toBeVisible();
    await bottomSlider.press('End');
    await bottomSlider.press('ArrowLeft');
    await expect(bottomSlider).toHaveValue('29');
    await expect(page).toHaveURL(/chartSize=29/);
    await page.getByRole('button', { name: 'Read Chorus 1 lyrics', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Chorus 1 lyrics', exact: true })).toBeVisible();
    const dock = page.locator('.gig-dock');
    await dock.getByRole('button', { name: /Change view/ }).click();
    await dock.getByRole('button', { name: 'Lyrics', exact: true }).click();
    await expect(page.locator('.lyric-sheet')).toContainText(firstLine);
    await expect(page.locator('.lyric-sheet')).toContainText(chorusLine);
    await expect(page.locator('.section-lyrics-reader')).toHaveCount(0);
    await expect(bottomSlider).toHaveValue('18');
    await dock.getByRole('button', { name: 'Focus view', exact: true }).click();
    await expect(page.locator('.sheet-reading-tools').getByRole('slider')).toHaveCount(0);
    await page.getByRole('button', { name: 'Lyric text size', exact: true }).click();
    const slider = page.getByRole('slider', { name: 'Text size', exact: true });
    await slider.press('End');
    await slider.press('ArrowLeft');
    await slider.press('Escape');
    await expect(dock.getByRole('button', { name: 'Exit focus view', exact: true })).toBeVisible();
    await dock
      .getByRole('button', { name: 'Next song: Up next Paper Satellites', exact: true })
      .click();
    await expect(page.locator('.lyric-sheet')).toContainText('Lanterns over empty streets');
    await page.getByRole('button', { name: 'Lyric text size', exact: true }).click();
    await expect(slider).toHaveValue('29');
    await slider.press('Escape');
    await dock.getByRole('button', { name: 'Exit focus view', exact: true }).click();
    await expect(bottomSlider).toHaveValue('29');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.goto('/settings');
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Back up library', exact: true }).click();
    const backup = JSON.parse(await readFile((await (await downloading).path())!, 'utf8'));
    expect(backup.library.versions).toEqual(fixture.library.versions);
    expect(backup.library.charts.map((item: { content: unknown }) => item.content)).toEqual(
      fixture.library.charts.map((item) => item.content),
    );
  });
}
