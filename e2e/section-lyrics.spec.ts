import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { emptyLibrary, newChart, newSection, newSong, now, uid } from '../src/lib/model';
import { parseLyrics } from '../src/lib/sectioning';
import { keyboardFixture, showKeyboard } from './keyboard-fixture';

async function openLinkedChart(
  page: Page,
  options: { repeated?: boolean; bridge?: boolean; noSource?: boolean } = {},
) {
  const library = emptyLibrary();
  const song = newSong('Night Drive', 'Example Artist');
  const chart = newChart(
    song.id,
    parseLyrics(
      '[Verse]\nStreetlights count the miles\nWe follow the fading line\n\n[Chorus]\nWe drive into the morning\nKeep the rhythm moving on' +
        (options.repeated ? '\n\nWe drive into the morning\nKeep the rhythm moving on' : ''),
    ),
  );
  chart.content.sections = [
    newSection('Verse 1', 'verse', structuredClone(chart.source.lines.slice(0, 2))),
    newSection('Chorus 1', 'chorus', structuredClone(chart.source.lines.slice(2, 4))),
    newSection(
      'Chorus 2',
      'chorus',
      structuredClone(chart.source.lines.slice(options.repeated ? 4 : 2, options.repeated ? 6 : 4)),
    ),
  ];
  if (options.bridge) chart.content.sections.push(newSection('Bridge', 'bridge'));
  chart.originalSource = structuredClone(chart.source);
  if (options.noSource) chart.source = parseLyrics('');
  chart.reviewed = true;
  library.songs.push(song);
  library.charts.push(chart);
  library.versions.push({
    id: uid(),
    chartId: chart.id,
    song: structuredClone(song),
    number: 1,
    createdAt: now(),
    content: structuredClone(chart.content),
    source: structuredClone(chart.source),
    lyricsPermitted: true,
    attribution: '',
    sourceWarnings: [],
  });
  await page.goto('/settings');
  await page.locator('input[type=file]').setInputFiles({
    name: 'linked-lyrics-v1.json',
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
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto(`/charts/${chart.id}/edit`);
  await expect(page.getByRole('heading', { name: 'Night Drive', exact: true })).toBeVisible();
  return { chart, library };
}

async function projectBackup(page: Page) {
  await page.getByRole('button', { name: 'More chart actions' }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Download project', exact: true }).click();
  const download = await downloading;
  return JSON.parse(await readFile((await download.path())!, 'utf8'));
}

test('copy rows stay editable above the keyboard and save multiple manual cues without changing the source', async ({
  page,
}, testInfo) => {
  await keyboardFixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const { chart, library } = await openLinkedChart(page, { noSource: true });
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Edit Verse 1 lyrics', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Verse 1', exact: true });
  await sheet.getByRole('button', { name: 'Clear section copy', exact: true }).click();
  const first = sheet.getByRole('textbox', { name: 'Verse 1 lyric line 1', exact: true });
  const secondText = 'A second cue with enough words to wrap on a narrow phone';
  await first.fill(`First cue\n${secondText}`);
  await expect(sheet.getByRole('textbox')).toHaveCount(2);
  await first.click();
  await first.press('End');
  await first.press('Enter');
  const second = sheet.getByRole('textbox', { name: 'Verse 1 lyric line 2', exact: true });
  await expect(second).toBeFocused();
  await second.press('Backspace');
  await expect(sheet.getByRole('textbox')).toHaveCount(2);
  await expect(first).toBeFocused();
  for (const height of [780, 700, 620, 540, 460, 400]) {
    await showKeyboard(page, height);
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await expect(first).toBeFocused();
  }
  await showKeyboard(page, 360, 60);
  await expect(first).toBeFocused();
  await sheet.getByRole('button', { name: 'Pin copy line 1: First cue', exact: true }).click();
  await sheet.getByRole('button', { name: `Pin copy line 2: ${secondText}`, exact: true }).click();
  await expect(sheet.getByRole('button', { name: /^Pin copy line/, pressed: true })).toHaveCount(2);
  await page.screenshot({
    path: testInfo.outputPath('copy-lines-keyboard.png'),
    animations: 'disabled',
  });
  await sheet.getByRole('button', { name: 'Save section', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await showKeyboard(page, null);
  const backup = await projectBackup(page);
  const saved = backup.library.charts.find((item: { id: string }) => item.id === chart.id);
  expect(saved.content.sections[0].lines.map((line: { text: string }) => line.text)).toEqual([
    'First cue',
    secondText,
  ]);
  expect(saved.content.sections[0].cueIds).toEqual(
    saved.content.sections[0].lines.map((line: { id: string }) => line.id),
  );
  expect(saved.source).toEqual(chart.source);
  expect(backup.library.versions).toEqual(library.versions);
});

test('phone section cues persist independently and source edits preserve copied lyrics', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openLinkedChart(page);
  await page.getByRole('button', { name: 'Read Chorus 1 lyrics', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Chorus 1 lyrics', exact: true })).toBeVisible();
  const firstCue = page.getByRole('button', {
    name: 'Pin cue: We drive into the morning',
    exact: true,
  });
  await firstCue.click();
  await expect(firstCue).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Next section', exact: true }).click();
  await expect(firstCue).toHaveAttribute('aria-pressed', 'false');
  await page
    .getByRole('button', { name: 'Pin cue: Keep the rhythm moving on', exact: true })
    .click();
  await page.getByRole('tab', { name: 'Chart', exact: true }).click();
  await expect(page.locator('.timeline-row').nth(1)).toContainText('We drive into the morning');
  await expect(page.locator('.timeline-row').nth(2)).toContainText('Keep the rhythm moving on');
  await page.getByRole('tab', { name: 'Lyrics', exact: true }).click();
  await expect(page.locator('.section-lyrics-reader')).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('textbox', { name: 'Lyrics', exact: true }).fill('A new source edition');
  await page.getByRole('button', { name: 'Finish editing', exact: true }).click();
  await expect(page.locator('.lyric-sheet')).toContainText('A new source edition');
  await page.getByRole('tab', { name: 'Chart', exact: true }).click();
  await page.getByRole('button', { name: 'Read Chorus 1 lyrics', exact: true }).click();
  await expect(firstCue).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.getByRole('button', { name: 'Pin cue: Keep the rhythm moving on', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await page.getByRole('tab', { name: 'Chart', exact: true }).click();
  await expect(page.locator('.timeline-row').nth(1)).toContainText('We drive into the morning');
  await expect(page.locator('.timeline-row').nth(2)).toContainText('Keep the rhythm moving on');
});

test('desktop pairs each section with its own lyrics and focus preserves keyboard control', async ({
  page,
}) => {
  await openLinkedChart(page);
  await expect(page.getByRole('tab', { name: 'Both', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const chorus = page.locator('.timeline-row').nth(2);
  await chorus
    .getByRole('button', { name: 'Pin cue: Keep the rhythm moving on', exact: true })
    .click();
  await expect(chorus.locator('.timeline-cue-lyric')).toHaveText('Keep the rhythm moving on');
  await expect(page.locator('.timeline-row').nth(1).locator('.timeline-cue-lyric')).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole('button', { name: 'Focus view', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Open menu', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Search songs', exact: true })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Tempo', exact: true })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Both', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Focus view', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Open menu', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Search songs', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Chart', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Lyrics', exact: true })).toBeFocused();
  await expect(page.getByRole('tab', { name: 'Lyrics', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('phone lyric sheet selects across boundaries, keeps multiple cues and saves only one copy', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { chart, library } = await openLinkedChart(page);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const trigger = page.getByRole('button', { name: 'Edit Verse 1 lyrics', exact: true });
  await trigger.click();
  const sheet = page.getByRole('dialog', { name: 'Verse 1', exact: true });
  await expect(sheet.getByRole('checkbox')).toHaveCount(4);
  await sheet
    .getByRole('button', { name: 'Start range at line 2: We follow the fading line', exact: true })
    .click();
  await sheet
    .getByRole('button', { name: 'End range at line 4: Keep the rhythm moving on', exact: true })
    .click();
  await expect(sheet.getByRole('checkbox', { checked: true })).toHaveCount(3);
  await sheet
    .getByRole('checkbox', { name: 'Include line 3: We drive into the morning', exact: true })
    .uncheck();
  await expect(sheet.getByRole('checkbox', { checked: true })).toHaveCount(2);
  await sheet
    .getByRole('checkbox', { name: 'Include line 3: We drive into the morning', exact: true })
    .check();
  await sheet
    .getByRole('button', { name: 'Pin cue line 2: We follow the fading line', exact: true })
    .click();
  await sheet
    .getByRole('button', { name: 'Pin cue line 4: Keep the rhythm moving on', exact: true })
    .click();
  await sheet.getByRole('tab', { name: 'Edit copy', exact: true }).click();
  const copy = sheet.getByRole('textbox', { name: 'Verse 1 lyric line 1', exact: true });
  await expect(copy).toHaveValue('We follow the fading line');
  await copy.fill('An added pickup\nWe follow the fading line');
  await sheet
    .getByRole('textbox', { name: 'Verse 1 lyric line 3', exact: true })
    .fill('A corrected middle line');
  await sheet.getByRole('tab', { name: 'Choose lines', exact: true }).click();
  await expect(sheet.locator('.section-lyric-source')).not.toContainText('An added pickup');
  await expect(
    sheet.getByRole('checkbox', { name: 'Include line 3: We drive into the morning', exact: true }),
  ).not.toBeChecked();
  await expect(sheet.getByRole('checkbox', { checked: true })).toHaveCount(2);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await sheet.getByRole('button', { name: 'Save section', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await page.getByRole('button', { name: 'Finish editing', exact: true }).click();
  const backup = await projectBackup(page);
  const saved = backup.library.charts.find((item: { id: string }) => item.id === chart.id);
  expect(backup.schemaVersion).toBe(1);
  expect(saved.source).toEqual(chart.source);
  expect(saved.originalSource).toEqual(chart.originalSource);
  expect(saved.content.sections[1]).toEqual(chart.content.sections[1]);
  expect(saved.content.sections[0].cueIds).toEqual([
    chart.source.lines[1].id,
    chart.source.lines[3].id,
  ]);
  expect(backup.library.versions[0].content).toEqual(library.versions[0].content);
  await page.getByRole('button', { name: 'Read Verse 1 lyrics', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Pin cue: We follow the fading line', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.getByRole('button', { name: 'Pin cue: Keep the rhythm moving on', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'Undo', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Pin cue: An added pickup', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'Redo', exact: true }).click();
  await page.getByRole('button', { name: 'Edit section lyrics', exact: true }).click();
  await sheet.getByRole('tab', { name: 'Edit copy', exact: true }).click();
  await copy.fill('Discard this draft');
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Edit section lyrics', exact: true }),
  ).toBeFocused();
  await expect(
    page.getByRole('button', { name: 'Pin cue: An added pickup', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await page.getByRole('tab', { name: 'Chart', exact: true }).click();
  await page.getByRole('button', { name: 'Read Verse 1 lyrics', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Pin cue: An added pickup', exact: true }),
  ).toBeVisible();
});

test('lyric search keeps the full song visible and selects the intended repeated occurrence', async ({
  page,
}) => {
  const { chart } = await openLinkedChart(page, { repeated: true });
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Edit Verse 1 lyrics', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Verse 1', exact: true });
  await sheet.getByRole('searchbox', { name: 'Find in full song' }).fill('morning');
  await expect(sheet.getByText('1/2', { exact: true })).toBeVisible();
  await sheet.getByRole('button', { name: 'Next match', exact: true }).click();
  await expect(sheet.getByText('2/2', { exact: true })).toBeVisible();
  await expect(sheet.getByRole('checkbox')).toHaveCount(6);
  await sheet
    .getByRole('button', { name: 'Start range at line 5: We drive into the morning', exact: true })
    .click();
  await sheet
    .getByRole('button', { name: 'End range at line 6: Keep the rhythm moving on', exact: true })
    .click();
  await sheet.getByRole('button', { name: 'Use 2 lines', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: 'Finish editing', exact: true }).click();
  const backup = await projectBackup(page);
  const saved = backup.library.charts.find((item: { id: string }) => item.id === chart.id);
  expect(saved.content.sections[0].lines.map((line: { id: string }) => line.id)).toEqual(
    chart.source.lines.slice(4).map((line) => line.id),
  );
});

test('chorus and bridge start coloured, and explicit Off survives reload', async ({ page }) => {
  await openLinkedChart(page, { bridge: true });
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  for (const section of ['Chorus 1', 'Bridge']) {
    await page
      .getByRole('button', { name: `Cycle highlight for ${section}: Orchid`, exact: true })
      .click();
    await page
      .getByRole('button', { name: `Cycle highlight for ${section}: Amber`, exact: true })
      .click();
    await page
      .getByRole('button', { name: `Cycle highlight for ${section}: Crimson`, exact: true })
      .click();
    await expect(
      page.getByRole('button', { name: `Cycle highlight for ${section}: Off`, exact: true }),
    ).toBeVisible();
  }
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Cycle highlight for Chorus 1: Off', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Cycle highlight for Bridge: Off', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Cycle highlight for Chorus 2: Orchid', exact: true }),
  ).toBeVisible();
});

test('a narrow phone edits and clears a section without a song source, and Escape only cancels its draft', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openLinkedChart(page, { noSource: true });
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Edit Verse 1 lyrics', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Verse 1', exact: true });
  const copy = sheet.getByRole('textbox', { name: 'Verse 1 lyric line 1', exact: true });
  await expect(sheet.getByRole('tab')).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Clear section copy', exact: true }).click();
  await copy.fill('Only this section changes');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await sheet.getByRole('button', { name: 'Save section', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: 'Focus view', exact: true }).click();
  const trigger = page.getByRole('button', { name: 'Edit Verse 1 lyrics', exact: true });
  await trigger.click();
  await copy.fill('Discard this draft');
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(page.getByRole('button', { name: 'Exit focus view', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Exit focus view', exact: true }).click();
  await page.getByRole('button', { name: 'Finish editing', exact: true }).click();
  await page.getByRole('button', { name: 'Read Verse 1 lyrics', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Pin cue: Only this section changes', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Edit section lyrics', exact: true }).click();
  await copy.fill('');
  await sheet.getByRole('button', { name: 'Clear section lyrics', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Verse 1 lyrics', exact: true })).toContainText(
    'No lyrics in this section.',
  );
});

test('lyric sizing is accessible in whole, section, paired, source and local-copy views without changing lyric data', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  const { chart, library } = await openLinkedChart(page);
  const slider = page.getByRole('slider', { name: 'Text size', exact: true });
  await expect(slider).toBeVisible();
  const initialSize = await slider.inputValue();
  const track = (await slider.boundingBox())!;
  await page.mouse.move(track.x + track.width / 4, track.y + track.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + (track.width * 3) / 4, track.y + track.height / 2, { steps: 10 });
  await page.mouse.up();
  expect(Number(await slider.inputValue())).toBeGreaterThan(Number(initialSize));
  await page.getByRole('button', { name: 'More chart actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Undo', exact: true }).click();
  await expect(slider).toHaveValue(initialSize);
  await page.locator('.sheet-scroll').evaluate((node) => node.scrollTo(0, node.scrollHeight));
  await expect(slider).toBeVisible();
  await slider.press('End');
  await expect(slider).toHaveValue('30');
  await page.getByRole('button', { name: 'Read Chorus 1 lyrics', exact: true }).click();
  await expect(slider).toHaveValue('18');
  await page.getByRole('tab', { name: 'Chart', exact: true }).click();
  await expect(slider).toHaveValue('30');
  await page.getByRole('tab', { name: 'Lyrics', exact: true }).click();
  await expect(page.locator('.section-lyrics-reader')).toHaveCount(0);
  await expect(page.locator('.lyric-sheet')).toContainText('Streetlights count the miles');
  await expect(slider).toHaveValue('18');
  await expect(
    page.getByRole('button', { name: 'Choose different lyrics', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'More chart actions', exact: true }).click();
  await expect(
    page.getByRole('menuitem', { name: 'Choose different lyrics', exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press('Escape');
  await slider.press('Home');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Find lyrics', exact: true }).click();
  const source = page.getByRole('dialog', { name: 'Choose lyrics', exact: true });
  await source.getByRole('button', { name: 'Lyric text size', exact: true }).click();
  await expect(source.getByRole('slider', { name: 'Text size', exact: true })).toHaveValue('14');
  await source.getByRole('slider', { name: 'Text size', exact: true }).press('ArrowRight');
  await page.keyboard.press('Escape');
  await expect(source).toBeVisible();
  await source.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(slider).toHaveValue('15');
  await page.getByRole('tab', { name: 'Chart', exact: true }).click();
  await page.getByRole('button', { name: 'Edit Verse 1 lyrics', exact: true }).click();
  const copy = page.getByRole('dialog', { name: 'Verse 1', exact: true });
  await copy.getByRole('button', { name: 'Lyric text size', exact: true }).click();
  await copy.getByRole('slider', { name: 'Text size', exact: true }).press('ArrowRight');
  await page.keyboard.press('Escape');
  await expect(copy).toBeVisible();
  await copy.getByRole('tab', { name: 'Edit copy', exact: true }).click();
  await copy.getByRole('button', { name: 'Lyric text size', exact: true }).click();
  await expect(copy.getByRole('slider', { name: 'Text size', exact: true })).toHaveValue('16');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.keyboard.press('Escape');
  await copy.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Finish editing', exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('tab', { name: 'Both', exact: true }).click();
  await expect(slider).toHaveValue('30');
  await page.getByRole('button', { name: 'Focus view', exact: true }).click();
  await expect(page.locator('.sheet-reading-tools').getByRole('slider')).toHaveCount(0);
  await page.getByRole('button', { name: 'Lyric text size', exact: true }).click();
  await expect(slider).toHaveValue('16');
  await slider.press('Escape');
  await expect(page.getByRole('button', { name: 'Exit focus view', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Exit focus view', exact: true }).click();
  await expect(slider).toHaveValue('30');
  await page.reload();
  await expect(slider).toHaveValue('30');
  await page.getByRole('tab', { name: 'Lyrics', exact: true }).click();
  await expect(slider).toHaveValue('16');
  const backup = await projectBackup(page);
  const updated = backup.library.charts.find((item: { id: string }) => item.id === chart.id);
  expect(updated.content.lyricSize).toBe(16);
  expect(updated.content.chartSize).toBe(30);
  expect(updated.content.sections).toEqual(chart.content.sections);
  expect(updated.source).toEqual(chart.source);
  expect(updated.originalSource).toEqual(chart.originalSource);
  expect(backup.library.versions).toEqual(library.versions);
});
