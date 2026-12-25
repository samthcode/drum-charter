import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { duplicateChart, newSection, newSong, type Library } from '../src/lib/model';
import { parseLyrics } from '../src/lib/sectioning';
import { setlistFixture } from './setlist-fixture';
import { expectSheetView, moreAction, pillAtRest } from './pill-helpers';

function arrangementFixture() {
  const fixture = setlistFixture();
  const { library, first } = fixture;
  first.song.title = 'Night Drive';
  const chart = first.chart;
  chart.content.name = 'Live set';
  chart.automaticName = 'custom';
  chart.reviewed = true;
  chart.source = parseLyrics(
    'Streetlights count the miles\nWe follow the fading line\n\nWe drive into the morning\nKeep the rhythm moving on',
  );
  chart.originalSource = structuredClone(chart.source);
  chart.content.bpm = 112;
  chart.content.sections = [
    newSection('Intro', 'intro'),
    newSection('Verse 1', 'verse', structuredClone(chart.source.lines.slice(0, 2))),
    newSection('Chorus 1', 'chorus', structuredClone(chart.source.lines.slice(2))),
    newSection('Bridge', 'bridge'),
    newSection('Repeat then finish', 'outro'),
  ];
  chart.content.sections.forEach((section) => {
    section.bars = 8;
  });
  chart.content.sections[0].notes = 'Build';
  chart.content.sections[1].expression = '8 + 8';
  chart.content.sections[1].cueIds = chart.source.lines.slice(0, 2).map((line) => line.id);
  chart.content.pinnedLines = [0, 1];
  chart.content.sections[2].highlight = 'none';
  chart.content.sections[4].titleMode = 'custom';
  const pinned = library.versions.find((version) => version.chartId === chart.id)!;
  pinned.content = structuredClone(chart.content);
  pinned.source = structuredClone(chart.source);
  pinned.song = structuredClone(first.song);
  const studio = duplicateChart(chart, 'Studio');
  const candidate = newSection('Hidden candidate', 'verse');
  candidate.candidate = true;
  studio.content.sections.push(candidate);
  const acoustic = duplicateChart(chart, 'Acoustic');
  acoustic.content.bpm = 94;
  library.charts.unshift(acoustic, studio);
  const emptySong = newSong('Uncharted', 'Example Artist');
  library.songs.push(emptySong);
  return { ...fixture, studio, acoustic, emptySong };
}

async function importLibrary(page: Page, library: Library) {
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'arrangements-v1.json',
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

async function saved(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
}

async function backup(page: Page) {
  await saved(page);
  await page.goto('/settings/backup');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Back up library', exact: true }).click();
  return JSON.parse(await readFile((await (await downloading).path())!, 'utf8')) as {
    schemaVersion: number;
    library: Library;
  };
}

test('phone hub shows complete timelines and switches the current arrangement without editing data', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = arrangementFixture();
  await importLibrary(page, fixture.library);
  await page.goto(`/charts/${fixture.first.chart.id}/edit`);
  await moreAction(page, /^Browse arrangements/);
  const live = page.getByRole('article', { name: 'Live set arrangement', exact: true });
  const studio = page.getByRole('article', { name: 'Studio arrangement', exact: true });
  await expect(live).toContainText('Current');
  for (const article of [
    live,
    studio,
    page.getByRole('article', { name: 'Acoustic arrangement', exact: true }),
  ]) {
    await expect(article.getByRole('listitem')).toHaveCount(5);
    await expect(article).toContainText('8 + 8');
    await expect(article).toContainText('Repeat then finish');
    await expect(article).toContainText('Streetlights count the miles · We follow the fading line');
  }
  await expect(studio).not.toContainText('Hidden candidate');
  await expect(page.locator('.song-hub input, .song-hub .timeline-marker button')).toHaveCount(0);
  await pillAtRest(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await studio.getByText(/^112 BPM · 4\/4 · Edited/).click();
  await expect(page).toHaveURL(new RegExp(`/charts/${fixture.studio.id}/edit$`));
  await page.getByRole('heading', { name: 'Night Drive', exact: true }).getByRole('link').click();
  await expect(studio).toContainText('Current');
  await expect(live).not.toContainText('Current');
  await studio.getByRole('link', { name: /^Studio/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/charts/${fixture.studio.id}/edit$`));
  const exported = await backup(page);
  expect(exported.schemaVersion).toBe(1);
  expect(exported.library.charts.find((chart) => chart.id === fixture.first.chart.id)).toEqual(
    fixture.first.chart,
  );
  expect(exported.library.versions).toEqual(fixture.library.versions);
});

test('copies and renames stay local, cancel is inert, and copied section edits preserve sources and snapshots', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = arrangementFixture();
  await importLibrary(page, fixture.library);
  await page.goto(`/songs/${fixture.first.song.id}?current=${fixture.first.chart.id}`);
  await page.getByRole('button', { name: 'New arrangement', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Arrangement name', exact: true })
    .fill('Discarded arrangement');
  await page.keyboard.press('Escape');
  await page
    .getByRole('dialog', { name: 'Discard changes?', exact: true })
    .getByRole('button', { name: 'Discard', exact: true })
    .click();
  await expect(page.getByRole('article')).toHaveCount(3);
  const trigger = page.getByRole('button', { name: 'Manage Studio', exact: true });
  await trigger.click();
  await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
  await page.getByRole('textbox', { name: 'Arrangement name', exact: true }).fill('Studio take');
  await page
    .getByRole('dialog', { name: 'Rename arrangement', exact: true })
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  await expect(page.getByRole('button', { name: 'Manage Studio take', exact: true })).toBeFocused();
  await expect(page.getByRole('menu', { name: 'Manage Studio take', exact: true })).toHaveCount(0);
  await expect(
    page.getByRole('article', { name: 'Live set arrangement', exact: true }),
  ).toContainText('Current');
  await page.getByRole('button', { name: 'Manage Live set', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Make a copy', exact: true }).click();
  await page.getByRole('textbox', { name: 'Arrangement name', exact: true }).fill('Live rehearsal');
  const copying = page.getByRole('dialog', { name: 'New arrangement', exact: true });
  await expect(copying.getByRole('button', { name: /^Copy of Live set/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await copying.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page).toHaveURL(/\/charts\/[\w-]+\/edit$/);
  await page.getByRole('button', { name: 'Edit Verse 1 type', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Edit Verse 1 lyrics', exact: true })
    .click();
  const sheet = page.getByRole('dialog', { name: 'Verse 1', exact: true });
  await sheet.getByRole('tab', { name: 'Edit copy', exact: true }).click();
  await sheet.getByRole('button', { name: 'Clear section copy', exact: true }).click();
  await sheet
    .getByRole('textbox', { name: 'Verse 1 lyric line 1', exact: true })
    .fill('A rehearsal-only pickup');
  await sheet.getByRole('button', { name: 'Save section', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  const exported = await backup(page);
  const copy = exported.library.charts.find((chart) => chart.content.name === 'Live rehearsal')!;
  expect(copy.id).not.toBe(fixture.first.chart.id);
  expect(copy.content.sections[1].lines.map((line) => line.text)).toEqual([
    'A rehearsal-only pickup',
  ]);
  expect(copy.source).toEqual(fixture.first.chart.source);
  expect(copy.originalSource).toEqual(fixture.first.chart.originalSource);
  expect(exported.library.charts.find((chart) => chart.id === fixture.first.chart.id)).toEqual(
    fixture.first.chart,
  );
  expect(exported.library.versions).toEqual(fixture.library.versions);
});

test('a blank arrangement opens at the song’s tempo and leaves the main arrangement where it was', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const fixture = arrangementFixture();
  const { chart, song } = fixture.first;
  song.mainChartId = chart.id;
  await importLibrary(page, fixture.library);
  await page.goto(`/songs/${song.id}`);
  await page.getByRole('button', { name: 'New arrangement', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'New arrangement', exact: true });
  await expect(sheet.getByRole('button', { name: /^Copy of Live set/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await pillAtRest(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await sheet.getByRole('button', { name: /^Blank/ }).click();
  await expect(sheet.getByRole('textbox', { name: 'Arrangement name' })).toHaveValue(
    'Arrangement 4',
  );
  await sheet.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page).toHaveURL(/\/charts\/[\w-]+\/edit$/);
  await expect(page).not.toHaveURL(new RegExp(chart.id));
  await saved(page);
  await page.goto('/songs');
  await page
    .getByRole('article', { name: song.title, exact: true })
    .getByRole('link', { name: /^Open main arrangement/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`/charts/${chart.id}/edit$`));
  const exported = await backup(page);
  const blank = exported.library.charts.find((item) => item.content.name === 'Arrangement 4')!;
  expect(blank.content).toMatchObject({ bpm: 112, meter: chart.content.meter, sections: [] });
});

test('deleting the current arrangement preserves its setlist snapshot and never selects a replacement', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const fixture = arrangementFixture();
  fixture.first.chart.content.sections[0].notes = 'Changed after preparing the set';
  await importLibrary(page, fixture.library);
  const href = `/songs/${fixture.first.song.id}?current=${fixture.first.chart.id}`;
  await page.goto(href);
  await page.getByRole('button', { name: 'Manage Live set', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Delete arrangement', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete arrangement?', exact: true });
  await expect(dialog).toContainText('Used in 1 setlist');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await dialog.getByRole('button', { name: 'Delete arrangement', exact: true }).click();
  await expect(page.getByRole('article')).toHaveCount(2);
  await expect(page.locator('.arrangement-current')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New arrangement', exact: true })).toBeFocused();
  await saved(page);
  await page.reload();
  await expect(page.locator('.arrangement-current')).toHaveCount(0);
  const exported = await backup(page);
  expect(exported.library.charts.some((chart) => chart.id === fixture.first.chart.id)).toBe(false);
  expect(exported.library.setlists).toEqual(fixture.library.setlists);
  expect(exported.library.versions).toEqual(fixture.library.versions);
  await page.goto(`/setlists/${fixture.setlist.id}/play/${fixture.setlist.entries[0].id}/chart`);
  await expect(page.getByText('Build', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Night Drive', exact: true })).toBeVisible();
});

test(
  'Back from a song’s arrangements returns to where it was opened',
  { tag: '@safari' },
  async ({ page }) => {
    const fixture = arrangementFixture();
    await importLibrary(page, fixture.library);
    const back = page.locator('a.pill-anchor');
    await page.goto('/songs');
    await page.locator('.song-hub-shortcut').first().click();
    await expect(page).toHaveURL(/\/songs\/[^/?]+/);
    await expect(back).toHaveAccessibleName('Back to Songs');
    await back.click();
    await expect(page).toHaveURL(/\/songs$/);

    await page.goto(`/charts/${fixture.first.chart.id}/edit`);
    await moreAction(page, /arrangements/i);
    await expect(page).toHaveURL(/\/songs\//);
    await back.click();
    await expect(page).toHaveURL(new RegExp(`/charts/${fixture.first.chart.id}/edit`));
  },
);

test('lyrics-only and empty songs have honest previews and explicit creation', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const fixture = arrangementFixture();
  await importLibrary(page, fixture.library);
  const lyricChart = fixture.library.charts.find((chart) => chart.songId === fixture.lyricSong.id)!;
  await page.goto(`/songs/${fixture.lyricSong.id}?current=${lyricChart.id}`);
  await expect(page.locator('.arrangement-lyrics-preview')).toContainText(
    'Lanterns over empty streets',
  );
  await page.getByRole('link', { name: /^Open Main chart chart/ }).click();
  await expectSheetView(page, 'Lyrics');
  await page.goto(`/songs/${fixture.emptySong.id}`);
  await expect(
    page.getByRole('heading', { name: 'Make an arrangement for this song', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'New arrangement', exact: true }).click();
  await page.getByRole('textbox', { name: 'Arrangement name', exact: true }).fill('First pass');
  await page
    .getByRole('dialog', { name: 'New arrangement', exact: true })
    .getByRole('button', { name: 'Create', exact: true })
    .click();
  await expect(page).toHaveURL(/\/charts\/[\w-]+\/edit$/);
  await saved(page);
  await page.goto(`/songs/${fixture.emptySong.id}`);
  await expect(page.getByRole('article')).toContainText('Empty chart · open to add sections');
  await page.getByRole('button', { name: 'Manage First pass', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Delete arrangement', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Delete arrangement?', exact: true })
    .getByRole('button', { name: 'Delete arrangement', exact: true })
    .click();
  await saved(page);
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Make an arrangement for this song', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(0);
});

test('one arrangement exports on its own from the chart and the song hub', async ({ page }) => {
  const { library, first, acoustic } = arrangementFixture();
  await importLibrary(page, library);
  await page.goto(`/charts/${first.chart.id}/edit`);
  await moreAction(page, 'Print / Export');
  await expect(page).toHaveURL(new RegExp(`/charts/${first.chart.id}/export$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Night Drive' })).toBeVisible();
  // One song, no running-order cover.
  const printed = page.getByRole('group', { name: /^Page 1 of/ });
  await expect(printed).toContainText('Repeat then finish');
  await expect(printed).not.toContainText('Setlist');
  await expect(page.getByRole('button', { name: 'Save PDF' })).toBeEnabled();
  await page.getByRole('link', { name: 'Back to chart' }).click();
  await expect(page).toHaveURL(new RegExp(`/charts/${first.chart.id}/edit$`));

  await page.goto(`/songs/${first.song.id}?current=${first.chart.id}`);
  await page.getByRole('button', { name: 'Manage Acoustic' }).click();
  await page.getByRole('menuitem', { name: 'Print / Export' }).click();
  await expect(page).toHaveURL(new RegExp(`/charts/${acoustic.id}/export`));
  await page.getByRole('button', { name: 'MD, Markdown', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Copy', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download Markdown file' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to arrangements' }).click();
  await expect(page).toHaveURL(new RegExp(`/songs/${first.song.id}`));
});
