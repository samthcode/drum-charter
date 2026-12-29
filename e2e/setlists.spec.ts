import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { parseLyrics } from '../src/lib/sectioning';
import { setlistFixture } from './setlist-fixture';
import { openPillSearch, pillAtRest } from './pill-helpers';

async function importSetlist(page: Page, fixture = setlistFixture()) {
  await page.goto('/settings/backup');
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

/** The song a gig is showing, apart from one still on its way out. */
const onStage = (page: Page) => page.locator('.gig-page:not([data-standby])');

test('gig focus stays compact across songs, with BPM restored when focus exits', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = setlistFixture();
  fixture.first.chart.content.bpm = 123;
  await importSetlist(page, fixture);
  await page.getByRole('link', { name: 'Start set' }).click();
  const dock = page.locator('.gig-dock');
  await expect(page.getByRole('button', { name: 'Play 123 BPM', exact: true })).toBeVisible();
  await pillAtRest(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await dock.getByRole('button', { name: 'Focus view', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Play 123 BPM', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open menu', exact: true })).toHaveCount(0);
  await pillAtRest(page);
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
  await expect(onStage(page).locator('.lyric-sheet')).toContainText('Lanterns over empty streets');
  await expect(dock.getByRole('button', { name: 'Exit focus view', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dock.getByRole('button', { name: 'Focus view', exact: true })).toBeFocused();
  await expect(
    page.getByRole('button', { name: 'Start click, 116 BPM', exact: true }),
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
  await expect(onStage(page).locator('.lyric-sheet')).toContainText('Lanterns over empty streets');
  await expect(
    page.getByRole('button', { name: /Chart unavailable for this song/ }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Previous song' }).click();
  await expect(onStage(page).locator('.lyric-sheet')).toContainText(
    'The streetlights count the miles behind',
  );
  await page.getByRole('button', { name: 'Next song: Up next Paper Satellites' }).click();
  await page.getByRole('button', { name: 'Next song: Up next Afterglow' }).click();
  await expect(onStage(page).locator('.timeline')).toContainText('Open hats');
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
  await expect(page).toHaveURL(new RegExp(`/setlists/${setlist.id}/export$`));
  const pages = page.getByRole('group', { name: /^Page \d+ of/ });
  await expect(pages.filter({ hasText: 'New live ending' })).toHaveCount(1);
  await expect(pages.filter({ hasText: 'Lanterns over empty streets' })).toHaveCount(1);
  // The setlist remembers the look it was exported with.
  const compact = page.getByRole('button', { name: 'Compact', exact: true });
  // The look is stored just after the page redraws, so "Saved" may still mean the save before it.
  const stored = page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        window.addEventListener('drumcharter:library-edit', () => resolve(), { once: true }),
      ),
  );
  await compact.click();
  await expect(compact).toHaveAttribute('aria-pressed', 'true');
  await stored;
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await expect(compact).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('link', { name: 'Back to setlist' }).click();
  await expect(page).toHaveURL(new RegExp(`/setlists/${setlist.id}$`));
  // Drag coordinates are only reliable once the page transition has settled.
  await page.waitForFunction(
    () => document.querySelector('.route-layer')?.getAnimations().length === 0,
  );
  const handle = page.getByRole('button', { name: 'Reorder Northbound' });
  const target = page.getByRole('button', { name: 'Reorder Afterglow' });
  const start = await handle.boundingBox();
  const end = await target.boundingBox();
  if (!start || !end) throw new Error('Drag controls are unavailable');
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  // The row follows the pointer; Escape puts it back and the release then changes nothing.
  await page.mouse.move(end.x + end.width / 2, end.y + end.height * 0.75, { steps: 10 });
  await expect(page.locator('.running-entry[data-dragging="true"]')).toContainText('Northbound');
  await page.keyboard.press('Escape');
  await expect(page.locator('.running-entry[data-dragging="true"]')).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator('.running-song').first()).toContainText('Northbound');
  await page.waitForFunction(() => document.getAnimations().length === 0);
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height * 0.75, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator('.running-song').last()).toContainText('Northbound');
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.running-song').last()).toContainText('Northbound');
});

test('a song can be moved by keyboard and past the edge of a long running order', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = setlistFixture();
  const [first, second, third] = fixture.setlist.entries;
  fixture.setlist.entries = [
    first,
    second,
    ...Array.from({ length: 24 }, (_, index) => ({ ...third, id: `more-${index}` })),
  ];
  await importSetlist(page, fixture);
  const songs = page.locator('.running-song');
  const handle = page.getByRole('button', { name: 'Reorder Northbound' });
  await handle.focus();
  await page.keyboard.press('ArrowDown');
  await expect(songs.nth(1)).toContainText('Northbound');
  await expect(handle).toBeFocused();
  await expect(page.getByRole('status').filter({ hasText: 'moved to 2 of 26' })).toHaveCount(1);
  await page.keyboard.press('ArrowUp');
  await expect(songs.first()).toContainText('Northbound');
  await page.waitForFunction(() => document.getAnimations().length === 0);

  const start = await handle.boundingBox();
  const dock = await page.locator('.pill-dock').boundingBox();
  if (!start || !dock) throw new Error('Drag controls are unavailable');
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  // A finger held still by the dock keeps the page moving until the end of the list.
  await page.mouse.move(start.x + start.width / 2, dock.y - 4, { steps: 10 });
  await expect(songs.last()).toBeInViewport();
  await page.waitForFunction(
    () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1,
  );
  await page.mouse.up();
  await expect(songs.last()).toContainText('Northbound');
});

test('a song removed from a setlist comes back with its note by Undo', async ({ page }) => {
  await importSetlist(page);
  const songs = page.locator('.running-song');
  await page.getByRole('button', { name: 'Options for song 2' }).click();
  const options = page.getByRole('dialog', { name: 'Paper Satellites' });
  await expect(options).toContainText('Song 2 of 3');
  await options.getByRole('button', { name: 'Remove from setlist' }).click();
  await expect(songs).toHaveCount(2);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(songs).toHaveCount(3);
  await expect(songs.nth(1)).toContainText('Paper Satellites');
  await expect(page.locator('.running-entry').nth(1)).toContainText('Acoustic interlude');
});

test('unsaved transition notes are only thrown away after asking', async ({ page }) => {
  await importSetlist(page);
  await page.goto('/setlists');
  await page.getByRole('link', { name: /Friday Night/ }).click();
  await page.getByRole('button', { name: 'Options for song 1' }).click();
  const options = page.getByRole('dialog', { name: 'Northbound' });
  const prompt = page.getByRole('dialog', { name: 'Discard changes?' });
  // Nothing typed: it closes without a question.
  await options.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(options).toHaveCount(0);
  await expect(prompt).toHaveCount(0);
  await page.getByRole('button', { name: 'Options for song 1' }).click();
  const notes = page.getByLabel('Transition notes');
  await notes.fill('Straight into the next one');
  await page.keyboard.press('Escape');
  await prompt.getByRole('button', { name: 'Keep editing' }).click();
  await expect(prompt).toHaveCount(0);
  await expect(notes).toHaveValue('Straight into the next one');
  // The browser's Back asks too, and stays on the setlist.
  const url = page.url();
  await page.goBack();
  await expect(prompt).toBeVisible();
  await expect(page).toHaveURL(url);
  await prompt.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(options).toHaveCount(0);
  await expect(page.locator('.running-entry').first()).not.toContainText('Straight into');
  await page.getByRole('button', { name: 'Options for song 1' }).click();
  await notes.fill('Straight into the next one');
  await options.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(prompt).toHaveCount(0);
  await expect(page.locator('.running-entry').first()).toContainText('Straight into');
});

test('gig view keeps the question mark on estimated bars until it is turned off', async ({
  page,
}) => {
  const fixture = setlistFixture();
  Object.assign(fixture.first.chart.content.sections[1], { barsAuto: true, barsConfident: false });
  fixture.setlist.entries[0].chartId = fixture.first.chart.id;
  await importSetlist(page, fixture);
  await page.getByRole('link', { name: 'Start set', exact: true }).click();
  const verse = page.locator('.timeline-row').filter({ hasText: 'Verse 1' });
  await expect(verse.locator('.timeline-bars')).toHaveText('8?');
  await page.goto('/settings/gig');
  await page.getByRole('switch', { name: 'Mark estimated bars' }).click();
  await page.goto(`/setlists/${fixture.setlist.id}/play/${fixture.setlist.entries[0].id}/chart`);
  await expect(verse.locator('.timeline-bars')).toHaveText('8');
});

test.describe(() => {
  test.use({ serviceWorkers: 'allow' });

  test('the pre-gig check fixes gaps in place, undoes them and ends ready', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    const fixture = setlistFixture();
    const { first, setlist, library } = fixture;
    setlist.entries[0].chartId = first.chart.id;
    Object.assign(first.chart.content.sections[1], { barsAuto: true, barsConfident: false });
    library.charts[1].content.bpm = null;
    await importSetlist(page, fixture);
    await page.getByRole('button', { name: '2 to check' }).click();
    const sheet = page.getByRole('dialog', { name: 'Before the gig' });
    const songs = page.getByRole('list', { name: 'Songs to check' });
    await expect(sheet).toBeVisible();
    await expect(songs.getByRole('listitem')).toHaveCount(2);
    await expect(songs).toContainText('1 bar count is an estimate');

    const confirm = songs.getByRole('button', { name: 'It’s right' });
    await confirm.click();
    await expect(songs).toContainText('1 bar count confirmed');
    await songs.getByRole('button', { name: 'Undo' }).click();
    await confirm.click();

    await songs.getByRole('button', { name: 'Fine as it is' }).click();
    await songs.getByRole('listitem').nth(1).getByRole('button', { name: 'Undo' }).click();
    await songs.getByRole('textbox', { name: 'Tempo for Paper Satellites, BPM' }).fill('96');
    await page.keyboard.press('Enter');
    await expect(songs).toContainText('The tempo is 96 BPM');
    await expect(songs.getByRole('listitem')).toHaveCount(2);
    await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
    await expect(page.getByRole('button', { name: 'Ready to play' })).toBeVisible();
    await expect(page.locator('.running-entry').nth(1)).toContainText('96 BPM');
    await expect(
      page.getByRole('status').filter({ hasText: 'Saved on this device' }),
    ).toBeVisible();
    await page.reload();
    await page.getByRole('button', { name: 'Ready to play' }).click();
    const ready = page.getByRole('dialog', { name: 'Ready to play' });
    await expect(ready).toBeVisible();
    // The title can appear while the production worker is still checking the offline cache.
    if (process.env.PLAYWRIGHT_PRODUCTION === '1') {
      await expect(ready.getByText('Opens without a connection.', { exact: true })).toBeVisible();
    }
    await expect(ready.getByRole('link', { name: 'Start set' })).toBeVisible();
  });
});

test('the pre-gig check never calls bar counts confirmed once undoing the tempo takes them away', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = setlistFixture();
  const { chart } = fixture.first;
  chart.source = parseLyrics(
    '[00:08.00]One for the road\n[00:16.00]Two for the bend\n[00:25.50]Three for the river\n[00:34.00]Four for the end',
  );
  chart.content.bpm = null;
  chart.content.sections = chart.content.sections.slice(0, 2).map((section, index) => ({
    ...section,
    cue: undefined,
    bars: null,
    expression: undefined,
    bpm: null,
    changes: [],
    lines: chart.source.lines.slice(index * 2, index * 2 + 2),
  }));
  fixture.setlist.entries = [{ ...fixture.setlist.entries[0], chartId: chart.id }];
  await importSetlist(page, fixture);
  await page.getByRole('button', { name: '1 to check' }).click();
  const songs = page.getByRole('list', { name: 'Songs to check' });
  await songs.getByRole('textbox', { name: /^Tempo for/ }).fill('117');
  await page.keyboard.press('Enter');
  await expect(songs).toContainText('The tempo is 117 BPM');
  await songs.getByRole('button', { name: /right$/ }).click();
  await expect(songs).toContainText('confirmed');

  await songs.getByRole('button', { name: 'Undo' }).first().click();
  await expect(songs).toContainText('No tempo.');
  await expect(songs).not.toContainText('confirmed');
  await expect(songs.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Before the gig' })).toBeVisible();
});

test('setlist search opens the closest name, finds sets by their contents, and opens songs and recordings', async ({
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
  await expect(results.locator('[data-highlighted]')).toContainText('Northbound');
  await expect(
    results.getByRole('group', { name: 'Setlists with a match' }).getByRole('button'),
  ).toContainText('Friday Night');
  await expect(results.getByRole('button', { name: /Northbound live/ })).toBeVisible();
  await expect(results.getByRole('button', { name: /^Northbound DrumCharter demo/ })).toBeVisible();
  await search.press('Enter');
  await expect(page).toHaveURL(`/charts/${fixture.first.chart.id}/edit`);
  await page.goto('/setlists');
  search = await openPillSearch(page);
  await search.fill('Friday');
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

test('multiple arrangements can be selected across searches and added in selection order', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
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
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.running-entry')).toHaveCount(5);
  await page.locator('.running-song').last().click();
  await expect(onStage(page).locator('.lyric-sheet')).toContainText('Lanterns over empty streets');
  await expect(page.getByRole('button', { name: 'End of set' })).toBeDisabled();
  await expect(page).toHaveURL(new RegExp(`/setlists/${fixture.setlist.id}/play/`));
});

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
  test(`gig Lyrics always opens the whole song (${mode})`, async ({ page }) => {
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
    if (mode === 'live arrangement') {
      await expect(bottomSlider).toBeVisible();
      await bottomSlider.press('End');
      await bottomSlider.press('ArrowLeft');
      await expect(bottomSlider).toHaveAttribute('aria-valuenow', '29');
      await expect(page).toHaveURL(/chartSize=29/);
    }
    await page.getByRole('button', { name: 'Read Chorus 1 lyrics', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Chorus 1 lyrics', exact: true })).toBeVisible();
    const dock = page.locator('.gig-dock');
    await dock.getByRole('button', { name: /Change view/ }).click();
    await dock.getByRole('button', { name: 'Lyrics', exact: true }).click();
    await expect(page.locator('.lyric-sheet')).toContainText(firstLine);
    await expect(page.locator('.lyric-sheet')).toContainText(chorusLine);
    await expect(page.locator('.section-lyrics-reader')).toHaveCount(0);
    if (mode !== 'live arrangement') return;
    await expect(bottomSlider).toHaveAttribute('aria-valuenow', '18');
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
    await expect(onStage(page).locator('.lyric-sheet')).toContainText(
      'Lanterns over empty streets',
    );
    await page.getByRole('button', { name: 'Lyric text size', exact: true }).click();
    await expect(slider).toHaveAttribute('aria-valuenow', '29');
    await slider.press('Escape');
    await dock.getByRole('button', { name: 'Exit focus view', exact: true }).click();
    await expect(bottomSlider).toHaveAttribute('aria-valuenow', '29');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.goto('/settings/backup');
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Back up library', exact: true }).click();
    const backup = JSON.parse(await readFile((await (await downloading).path())!, 'utf8'));
    expect(backup.library.versions).toEqual(fixture.library.versions);
    expect(backup.library.charts.map((item: { content: unknown }) => item.content)).toEqual(
      fixture.library.charts.map((item) => item.content),
    );
  });
}

test('setlist entries remember last-opened and pinned views independently across setlists', async ({
  page,
}) => {
  const fixture = setlistFixture();
  const secondSetlist = {
    id: 'setlist-b',
    name: 'Saturday Night',
    notes: '',
    updatedAt: new Date().toISOString(),
    entries: [
      {
        id: 'entry-b-1',
        chartId: fixture.first.chart.id,
        versionId: fixture.setlist.entries[0].versionId,
        note: '',
      },
    ],
  };
  fixture.library.setlists.push(secondSetlist);
  await importSetlist(page, fixture);

  // Setlist A: open Northbound, switch to Lyrics, leave, and verify it reopens on Lyrics.
  await page.getByRole('link', { name: 'Start set', exact: true }).click();
  await expect(page.locator('.sheet-page')).toHaveAttribute('data-view', 'chart');
  const dock = page.locator('.gig-dock');
  await dock.getByRole('button', { name: /Change view/ }).click();
  await dock.getByRole('button', { name: 'Lyrics', exact: true }).click();
  await expect(page.locator('.sheet-page')).toHaveAttribute('data-view', 'lyrics');
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();

  await page.goto(`/setlists/${fixture.setlist.id}`);
  await page.getByRole('link', { name: 'Start set', exact: true }).click();
  await expect(page.locator('.sheet-page')).toHaveAttribute('data-view', 'lyrics');

  // Setlist B (same song) still opens on Chart independently.
  await page.goto(`/setlists/${secondSetlist.id}`);
  await page.getByRole('link', { name: 'Start set', exact: true }).click();
  await expect(page.locator('.sheet-page')).toHaveAttribute('data-view', 'chart');

  // Pin Lyrics on Setlist A from Entry options; verify row indicator and axe accessibility.
  await page.goto(`/setlists/${fixture.setlist.id}`);
  await page.getByRole('button', { name: 'Options for song 1', exact: true }).click();
  const entrySheet = page.getByRole('dialog', { name: 'Northbound', exact: true });
  await entrySheet
    .getByRole('group', { name: 'Opening view', exact: true })
    .getByRole('button', { name: 'Lyrics', exact: true })
    .click();
  expect((await new AxeBuilder({ page }).include('dialog[open]').analyze()).violations).toEqual([]);
  await entrySheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.running-view-pin').first()).toContainText('Lyrics');

  // Open in Gig mode: opens on Lyrics, temporarily switch to Chart mid-song, leave and reopen -> still Lyrics (pinned).
  await page.getByRole('link', { name: 'Start set', exact: true }).click();
  await expect(page.locator('.sheet-page')).toHaveAttribute('data-view', 'lyrics');
  await dock.getByRole('button', { name: /Lyrics pinned — Change view/ }).click();
  await expect(dock.getByRole('button', { name: 'Unpin lyrics for this setlist' })).toBeVisible();
  await expect
    .poll(() =>
      dock.locator('[data-panel-id="view"]').evaluate((el) => Number(getComputedStyle(el).opacity)),
    )
    .toBe(1);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await dock.getByRole('button', { name: 'Chart', exact: true }).click();
  await expect(page.locator('.sheet-page')).toHaveAttribute('data-view', 'chart');
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto(`/setlists/${fixture.setlist.id}`);
  await page.getByRole('link', { name: 'Start set', exact: true }).click();
  await expect(page.locator('.sheet-page')).toHaveAttribute('data-view', 'lyrics');

  // Unpin from inside GigDock's View panel -> reopening falls back to last-opened (Chart).
  await dock.getByRole('button', { name: /Lyrics pinned — Change view/ }).click();
  await dock.getByRole('button', { name: 'Unpin lyrics for this setlist', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto(`/setlists/${fixture.setlist.id}`);
  await expect(page.locator('.running-view-pin')).toHaveCount(0);
  await page.getByRole('link', { name: 'Start set', exact: true }).click();
  await expect(page.locator('.sheet-page')).toHaveAttribute('data-view', 'chart');
});

test('single-song view uses one animated toggle button, two-dot page indicator, and safe horizontal swipe', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = setlistFixture();
  await importSetlist(page, fixture);
  await page.goto(`/charts/${fixture.first.chart.id}/edit`);

  // One toggle button announces the destination ("Show lyrics" -> "Show chart").
  const showLyrics = page.getByRole('button', { name: 'Show lyrics', exact: true });
  const showChart = page.getByRole('button', { name: 'Show chart', exact: true });
  await expect(showLyrics).toBeVisible();
  await expect(page.locator('.sheet-page-dots .sheet-page-dot')).toHaveCount(2);
  await expect(page.locator('.sheet-page-dots .sheet-page-dot').nth(0)).toHaveAttribute(
    'data-active',
    'true',
  );
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await showLyrics.click();
  await expect(page.locator('.sheet-page')).toHaveAttribute('data-view', 'lyrics');
  await expect(showChart).toBeVisible();
  await expect(page.locator('.sheet-page-dots .sheet-page-dot').nth(1)).toHaveAttribute(
    'data-active',
    'true',
  );

  // Horizontal swipe right from centre switches back to Chart; edge swipe is ignored.
  await page.evaluate(() => {
    const target = document.querySelector('.sheet-scroll')!;
    // Edge swipe starting at x=10 must be ignored.
    target.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        isPrimary: true,
        pointerType: 'touch',
        clientX: 10,
        clientY: 300,
      }),
    );
    target.dispatchEvent(
      new PointerEvent('pointerup', {
        bubbles: true,
        isPrimary: true,
        pointerType: 'touch',
        clientX: 180,
        clientY: 300,
      }),
    );
  });
  await expect(page.locator('.sheet-page')).toHaveAttribute('data-view', 'lyrics');

  // Central horizontal swipe right returns to Chart.
  await page.evaluate(() => {
    const target = document.querySelector('.sheet-scroll')!;
    target.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        isPrimary: true,
        pointerType: 'touch',
        clientX: 100,
        clientY: 300,
      }),
    );
    target.dispatchEvent(
      new PointerEvent('pointerup', {
        bubbles: true,
        isPrimary: true,
        pointerType: 'touch',
        clientX: 250,
        clientY: 305,
      }),
    );
  });
  await expect(page.locator('.sheet-page')).toHaveAttribute('data-view', 'chart');
  await expect(showLyrics).toBeVisible();

  // Chart-only song disables the toggle button and hides the two-dot indicator.
  const chartOnlyId = fixture.library.charts[2].id;
  await page.goto(`/charts/${chartOnlyId}/edit`);
  await expect(showLyrics).toBeDisabled();
  await expect(page.locator('.sheet-page-dots')).toHaveCount(0);
});

test('Setlist options pin a setlist to Home, named in Settings, and unpin it', async ({ page }) => {
  const { setlist } = await importSetlist(page);
  await page.getByRole('button', { name: 'Setlist options', exact: true }).click();
  await page.getByRole('button', { name: 'Pin to Home', exact: true }).click();
  await expect(page.getByText('Pinned to Home', { exact: true })).toBeVisible();
  await page.goto('/');
  await expect(page.locator('#home-pinned-heading')).toHaveText(setlist.name);
  await page.goto('/settings/home');
  await expect(
    page.getByRole('button', {
      name: new RegExp(`Pinned setlist.*${setlist.name}`),
      pressed: true,
    }),
  ).toBeVisible();
  // The picker names the pinned setlist and chooses another from a sheet.
  const picker = page.locator('#setting-pinned-setlist').getByRole('button');
  await expect(picker).toHaveText(setlist.name);
  for (const choice of ['Latest edited', setlist.name]) {
    await picker.click();
    const sheet = page.getByRole('dialog', { name: 'Pinned setlist' });
    await sheet.getByRole('button', { name: choice, exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await expect(picker).toHaveText(choice);
  }

  await page.goto(`/setlists/${setlist.id}`);
  await page.getByRole('button', { name: 'Setlist options', exact: true }).click();
  await page.getByRole('button', { name: 'Unpin from Home', exact: true }).click();
  await page.goto('/');
  await expect(page.locator('#home-pinned-heading')).toHaveCount(0);

  // The Setlists page pins from each row's menu too, and marks the pinned row.
  await page.goto('/setlists');
  await page.getByRole('button', { name: `Manage ${setlist.name}`, exact: true }).click();
  await page.getByRole('menuitem', { name: 'Pin to Home', exact: true }).click();
  await expect(page.locator('.setlist-cover-list')).toContainText('Pinned');
  await page.goto('/');
  await expect(page.locator('#home-pinned-heading')).toHaveText(setlist.name);
});

test('left-edge swipes are left to the browser while gig song swipes work from the centre', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = setlistFixture();
  await importSetlist(page, fixture);

  // Open a recent song from Home, then swipe right from the left edge:
  // the app must not intercept or navigate (browser owns edge-swipe history).
  await page.goto('/');
  await page.locator('.home-latest-link').click();
  await expect(page).toHaveURL(/\/charts\/[\w-]+\/edit$/);
  await expect(page.locator('.sheet-scroll')).toBeVisible();
  const songUrl = page.url();

  await page.evaluate(() => {
    const target = document.querySelector('.sheet-scroll')!;
    const makeTouch = (clientX: number, clientY: number) =>
      new Touch({ identifier: 1, target, clientX, clientY, pageX: clientX, pageY: clientY });
    const start = makeTouch(8, 320);
    const mid = makeTouch(110, 322);
    const end = makeTouch(240, 324);
    target.dispatchEvent(
      new TouchEvent('touchstart', {
        bubbles: true,
        cancelable: true,
        touches: [start],
        changedTouches: [start],
      }),
    );
    target.dispatchEvent(
      new TouchEvent('touchmove', {
        bubbles: true,
        cancelable: true,
        touches: [mid],
        changedTouches: [mid],
      }),
    );
    target.dispatchEvent(
      new TouchEvent('touchend', {
        bubbles: true,
        cancelable: true,
        touches: [],
        changedTouches: [end],
      }),
    );
  });
  await expect(page).toHaveURL(songUrl);

  // Browser back returns cleanly to Home without jumping to /songs.
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);

  // In setlist gig mode, edge swipes are ignored while central swipes change songs.
  await page.goto(`/setlists/${fixture.setlist.id}/play/${fixture.setlist.entries[1].id}`);
  await expect(page).toHaveURL(new RegExp(`/play/${fixture.setlist.entries[1].id}$`));
  await expect(page.locator('.sheet-scroll')).toBeVisible();

  await page.evaluate(() => {
    const target = document.querySelector('.sheet-scroll')!;
    target.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        isPrimary: true,
        pointerType: 'touch',
        clientX: 10,
        clientY: 300,
      }),
    );
    target.dispatchEvent(
      new PointerEvent('pointerup', {
        bubbles: true,
        isPrimary: true,
        pointerType: 'touch',
        clientX: 200,
        clientY: 302,
      }),
    );
  });
  await expect(page).toHaveURL(new RegExp(`/play/${fixture.setlist.entries[1].id}$`));

  await page.evaluate(() => {
    const target = document.querySelector('.sheet-scroll')!;
    target.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        isPrimary: true,
        pointerType: 'touch',
        clientX: 120,
        clientY: 300,
      }),
    );
    target.dispatchEvent(
      new PointerEvent('pointerup', {
        bubbles: true,
        isPrimary: true,
        pointerType: 'touch',
        clientX: 280,
        clientY: 302,
      }),
    );
  });
  await expect(page).toHaveURL(new RegExp(`/play/${fixture.setlist.entries[0].id}`));
});

test.describe('gig pages under a finger', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test('songs follow the finger, turn or go back, and never leave the stage empty', async ({
    page,
  }) => {
    const fixture = setlistFixture();
    await importSetlist(page, fixture);
    await page.getByRole('link', { name: 'Start set' }).click();
    const [first, second] = fixture.setlist.entries;
    const stage = onStage(page);
    const passing = page.locator('.gig-page[data-standby]');
    const dock = await page.locator('.gig-dock').elementHandle();
    await expect(stage.getByRole('heading', { name: 'Northbound', exact: true })).toBeVisible();

    const session = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y = 400) =>
      session.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: x === undefined ? [] : [{ x, y }],
      });
    const drag = async (from: number, to: number) => {
      await touch('touchStart', from);
      for (let step = 1; step <= 6; step++)
        await touch('touchMove', from + ((to - from) * step) / 6);
    };
    const left = () => stage.evaluate((element) => element.getBoundingClientRect().left);

    // The next song comes in beside the finger, and goes back when the finger does.
    await drag(300, 180);
    await expect(passing).toContainText('Paper Satellites');
    expect(await left()).toBeLessThan(-80);
    await touch('touchMove', 295);
    await touch('touchEnd');
    await expect(passing).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/play/${first.id}`));
    await expect.poll(left).toBe(0);

    // There is nothing before the first song: the page gives a little and returns.
    await drag(100, 300);
    expect(await left()).toBeLessThan(150);
    await touch('touchEnd');
    await expect.poll(left).toBe(0);
    await expect(page).toHaveURL(new RegExp(`/play/${first.id}`));

    // Far enough turns the page. The dock is the same one throughout.
    await drag(320, 120);
    await touch('touchEnd');
    await expect(page).toHaveURL(new RegExp(`/play/${second.id}`));
    await expect(
      stage.getByRole('heading', { name: 'Paper Satellites', exact: true }),
    ).toBeVisible();
    await expect(passing).toHaveCount(0);
    expect(
      await page.locator('.gig-dock').evaluate((element, before) => element === before, dock),
    ).toBe(true);
  });

  test('a keyboard keeps its place in the dock from song to song', async ({ page }) => {
    const fixture = setlistFixture();
    await importSetlist(page, fixture);
    await page.getByRole('link', { name: 'Start set' }).click();
    await page.getByRole('button', { name: 'Next song: Up next Paper Satellites' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Next song: Up next Afterglow' })).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(page).toHaveURL(new RegExp(`/play/${fixture.setlist.entries[0].id}`));
  });
});
