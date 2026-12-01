import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { newChart, newSong, type Library } from '../src/lib/model';
import { silentPreview } from './audio-fixture';
import { setlistFixture } from './setlist-fixture';

async function importLibrary(page: Page, library: Library) {
  await page.goto('/settings');
  await page.locator('input[type=file]').setInputFiles({
    name: 'polish-v1.json',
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
  await page.goto('/settings');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Back up library', exact: true }).click();
  return JSON.parse(await readFile((await (await downloading).path())!, 'utf8')) as {
    schemaVersion: number;
    library: Library;
  };
}

test('empty charts offer a first section, and custom titles retain their musical role and explicit Off choice', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const fixture = setlistFixture(),
    song = newSong('A blank page', 'Example Artist'),
    chart = newChart(song.id);
  fixture.library.songs.push(song);
  fixture.library.charts.push(chart);
  await importLibrary(page, fixture.library);
  await page.goto(`/charts/${chart.id}/edit`);
  await expect(page.getByRole('heading', { name: 'Start your chart', exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Auto-detect from lyrics', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Add your first section', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add section', exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('empty-editor-320.png') });
  await page.getByRole('button', { name: 'Finish editing', exact: true }).click();
  await page.getByRole('button', { name: 'Add first section', exact: true }).click();
  await page.getByRole('button', { name: /^Section type:/ }).click();
  await page.getByRole('option', { name: 'Chorus', exact: true }).click();
  await page.getByRole('button', { name: /^Section type:/ }).click();
  await page.getByRole('option', { name: 'Custom title…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Section title', exact: true });
  await dialog.getByRole('textbox', { name: 'Section title', exact: true }).fill('Big hook');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Cycle highlight for Big hook: Orchid', exact: true }),
  ).toBeVisible();
  for (const name of ['Orchid', 'Amber', 'Crimson'])
    await page
      .getByRole('button', { name: `Cycle highlight for Big hook: ${name}`, exact: true })
      .click();
  await expect(
    page.getByRole('button', { name: 'Cycle highlight for Big hook: Off', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: /^Section type:/ }).click();
  await expect(page.getByRole('option', { name: 'Chorus', exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Re-intro', exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Big hook', exact: true })).toBeVisible();
  await page.getByRole('option', { name: 'Custom title…', exact: true }).click();
  await dialog.getByRole('button', { name: 'Use automatic title', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Cycle highlight for Chorus 1: Off', exact: true }),
  ).toBeVisible();
  const exported = await backup(page),
    section = exported.library.charts.find((item) => item.id === chart.id)!.content.sections[0];
  expect(section.role).toBe('chorus');
  expect(section.titleMode).toBe('auto');
  expect(section.highlight).toBe('none');
  expect(exported.library.versions).toEqual(fixture.library.versions);
});

test('whole-song editing and the lyric-size slider save independently of section copies and pinned snapshots', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = setlistFixture(),
    chart = fixture.library.charts.find((item) => item.songId === fixture.lyricSong.id)!;
  await importLibrary(page, fixture.library);
  await page.goto(`/charts/${chart.id}/edit`);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const lyrics = page.getByRole('textbox', { name: 'Lyrics', exact: true });
  await expect(lyrics).toBeEditable();
  await lyrics.fill(chart.source.raw + '\nA final local lyric line');
  await page.getByRole('button', { name: 'More chart actions', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Lyric text size/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Lyric text size', exact: true });
  const slider = dialog.getByRole('slider', { name: 'Text size', exact: true });
  await slider.focus();
  await slider.press('End');
  for (let i = 0; i < 4; i++) await slider.press('ArrowLeft');
  await expect(slider).toHaveValue('26');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await saved(page);
  await page.reload();
  await expect(page.getByText('A final local lyric line', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'More chart actions', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Lyric text size/ }).click();
  await expect(slider).toHaveValue('26');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  const exported = await backup(page),
    edited = exported.library.charts.find((item) => item.id === chart.id)!;
  expect(exported.schemaVersion).toBe(1);
  expect(edited.content.lyricSize).toBe(26);
  expect(edited.content.sections).toEqual(chart.content.sections);
  expect(exported.library.versions).toEqual(fixture.library.versions);
});

test('Home searches setlists and hides songs with no working arrangements while temporary limits retry', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let calls = 0;
  await page.route('**/api/music?**', (route) => {
    calls++;
    return calls === 1
      ? route.fulfill({
          status: 429,
          headers: { 'Retry-After': '0' },
          json: { error: 'Temporary provider limit' },
        })
      : route.fulfill({ json: { data: [] } });
  });
  const fixture = setlistFixture();
  fixture.first.song.title = 'Night Drive';
  await importLibrary(page, fixture.library);
  await page.goto('/');
  const search = page.getByRole('searchbox', {
    name: 'Search songs, setlists or create',
    exact: true,
  });
  await search.fill('Night');
  await expect.poll(() => calls).toBe(2);
  await search.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/setlists/${fixture.setlist.id}$`));
  await page.goto(`/charts/${fixture.first.chart.id}/edit`);
  await page.getByRole('button', { name: 'More chart actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Delete chart', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Delete chart?', exact: true })
    .getByRole('button', { name: 'Delete chart', exact: true })
    .click();
  await search.fill('Night');
  await expect(page.getByRole('button', { name: /^Night Drive/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Friday Night/ })).toBeVisible();
});

test('visible setlist Edit links open the chosen chart, and restored preview controls support tap tempo', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const audio = silentPreview();
  await page.route('https://test.dzcdn.net/preview.wav', (route) =>
    route.fulfill({ contentType: 'audio/wav', body: audio }),
  );
  const fixture = setlistFixture(),
    song = fixture.first.song;
  song.previewMatch = {
    id: 42,
    title: song.title,
    artist: song.artist,
    album: 'Studio',
    duration: 200,
    version: '',
    link: 'https://www.deezer.com/track/42',
  };
  let previewRequests = 0;
  await page.route('**/api/music?**', (route) => {
    if (new URL(route.request().url()).searchParams.get('action') === 'preview') previewRequests++;
    return route.fulfill({
      json: {
        data: {
          url: 'https://test.dzcdn.net/preview.wav',
          title: song.title,
          artist: song.artist,
          link: song.previewMatch!.link,
        },
      },
    });
  });
  await importLibrary(page, fixture.library);
  await page.goto(`/setlists/${fixture.setlist.id}`);
  await page.getByRole('link', { name: `Edit chart for ${song.title}`, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/charts/${fixture.first.chart.id}/edit$`));
  await page.getByRole('button', { name: 'More chart actions', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Tempo & preview/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Preview & tempo', exact: true });
  await dialog.getByRole('button', { name: /^Play 30-second preview/ }).click();
  await expect.poll(() => previewRequests).toBe(1);
  await expect(
    dialog.getByRole('button', { name: 'Pause song preview', exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole('slider', { name: 'Preview playback position', exact: true }),
  ).toHaveAttribute('max', '30');
  for (let i = 0; i < 4; i++) {
    if (i) await page.waitForTimeout(450);
    await dialog.getByRole('button', { name: /^Tap tempo/ }).click();
  }
  const detected = Number((await dialog.locator('output').innerText()).match(/\d+/)![0]);
  expect(detected).toBeGreaterThan(60);
  expect(detected).toBeLessThan(170);
  await expect(dialog.getByRole('textbox', { name: 'Tempo', exact: true })).toHaveValue(
    String(detected),
  );
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(
    page.getByRole('button', { name: new RegExp(`Tap tempo.*${detected}.*BPM`) }),
  ).toBeVisible();
  const exported = await backup(page);
  expect(JSON.stringify(exported)).not.toContain('test.dzcdn.net');
  expect(exported.library.versions).toEqual(fixture.library.versions);
});

test('active routes and legacy bookmarks reach their supported destinations', async ({ page }) => {
  const fixture = setlistFixture();
  await importLibrary(page, fixture.library);
  for (const suffix of ['export', 'look']) {
    await page.goto(`/charts/${fixture.first.chart.id}/${suffix}`);
    await expect(page).toHaveURL(new RegExp(`/charts/${fixture.first.chart.id}/edit$`));
  }
  for (const [path, heading] of [
    ['/library', 'Songs'],
    ['/songs', 'Songs'],
    ['/search', 'Home'],
  ]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
  }
  await page.goto('/settings/look');
  await expect(page).toHaveURL(/\/settings$/);
  await page.goto('/obsolete-page');
  await expect(
    page.getByRole('link', { name: 'Return to your library', exact: true }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Return to your library', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
});
