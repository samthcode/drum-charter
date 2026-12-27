import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { newSong, type Library } from '../src/lib/model';
import { setlistFixture } from './setlist-fixture';
import { silentPreview } from './audio-fixture';
import { moreAction, skipOnboarding } from './pill-helpers';

test.beforeEach(({ page }) => skipOnboarding(page));

const recording = (id = 42, title = 'Night Drive', artist = 'Example Artist') => ({
  id,
  title,
  artist,
  album: 'Studio',
  duration: 200,
  version: '',
  link: `https://www.deezer.com/track/${id}`,
});
async function importLibrary(page: Page, library: Library) {
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'audio.json',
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
  await page.goto('/settings/backup');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Back up library', exact: true }).click();
  return JSON.parse(await readFile((await (await download).path())!, 'utf8')) as {
    library: Library;
  };
}

test('creation discovers a recording without blocking the chart or starting audio, then reuses the saved match on reopen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const song = {
    ...newSong('Night Drive', 'Example Artist'),
    provider: 'itunes',
    providerId: '123',
  };
  let pending: Route | undefined,
    searches = 0,
    media = 0;
  await page.route('**/api/music?**', (route) => {
    const action = new URL(route.request().url()).searchParams.get('action');
    if (action === 'preview-search') {
      searches++;
      pending = route;
      return;
    }
    if (action === 'preview') media++;
    return route.fulfill({ json: { data: action === 'search' ? [song] : [] } });
  });
  await page.goto('/');
  await page
    .getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true })
    .fill('Night');
  await page.getByRole('button', { name: /^Night Drive Example Artist/ }).click();
  await expect(page.getByRole('heading', { name: 'Night Drive', exact: true })).toBeVisible();
  await expect.poll(() => searches).toBe(1);
  await page.getByRole('button', { name: /Show preview and tap tempo/ }).click();
  const ribbon = page.locator('.audio-ribbon');
  await expect(
    ribbon.getByRole('button', { name: 'Play 30-second preview', exact: true }),
  ).toBeDisabled();
  expect(media).toBe(0);
  await pending!.fulfill({ json: { data: [{ ...recording(), automatic: true }] } });
  await expect(
    ribbon.getByRole('button', { name: 'Play 30-second preview of Night Drive', exact: true }),
  ).toBeEnabled();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  const url = page.url();
  await page.reload();
  await page.getByRole('button', { name: /Show preview and tap tempo/ }).click();
  await expect(
    ribbon.getByRole('button', { name: 'Play 30-second preview of Night Drive', exact: true }),
  ).toBeEnabled();
  expect(searches).toBe(1);
  expect(media).toBe(0);
  await expect(page.locator('audio')).not.toHaveAttribute('src');
  const exported = await backup(page);
  expect(exported.library.songs[0].previewMatch).toEqual(recording());
  expect(url).toContain('/charts/');
});

test('a late automatic match preserves a user-chosen recording and chart edits made while discovery runs', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = setlistFixture();
  fixture.first.song.provider = 'manual';
  let original: Route | undefined;
  await page.route('**/api/music?**', (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (
      query.get('action') === 'preview-search' &&
      query.get('title') === fixture.first.song.title
    ) {
      original = route;
      return;
    }
    return route.fulfill({
      json: { data: [{ ...recording(84, 'Night Drive Live'), automatic: false }] },
    });
  });
  await importLibrary(page, fixture.library);
  await page.goto(`/charts/${fixture.first.chart.id}/edit`);
  await page.locator('.timeline-row').first().locator('[data-field="notes"]').click();
  const sectionSheet = page.getByRole('dialog');
  await sectionSheet.getByLabel('Section notes').fill('Keep this manual correction');
  await sectionSheet.getByRole('button', { name: 'Save', exact: true }).click();
  await moreAction(page, /^Tempo & preview/);
  const drawer = page.getByRole('dialog', { name: 'Preview & tempo', exact: true });
  await drawer.getByRole('button', { name: 'Change', exact: true }).click();
  const choices = page.getByRole('dialog', { name: 'Choose a song preview', exact: true });
  await choices
    .getByRole('textbox', { name: 'Preview search title', exact: true })
    .fill('Night Drive Live');
  await choices.getByRole('button', { name: 'Search recordings', exact: true }).click();
  await choices.getByRole('button', { name: /^Night Drive Live Example Artist/ }).click();
  await expect(choices).toHaveCount(0);
  await expect.poll(() => !!original).toBe(true);
  await original!.fulfill({ json: { data: [recording(42, fixture.first.song.title)] } });
  await expect(
    drawer.getByRole('button', { name: 'Play 30-second preview of Night Drive Live', exact: true }),
  ).toBeEnabled();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await drawer.getByRole('button', { name: 'Close dialog', exact: true }).click();
  const exported = await backup(page);
  expect(
    exported.library.songs.find((item) => item.id === fixture.first.song.id)!.previewMatch,
  ).toEqual(recording(84, 'Night Drive Live'));
  expect(
    exported.library.charts.find((item) => item.id === fixture.first.chart.id)!.content.sections[0]
      .notes,
  ).toBe('Keep this manual correction');
  expect(exported.library.versions).toEqual(fixture.library.versions);
});

test.describe('touching the chart with Audio open', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 360, height: 780 } });

  test('a cancelled press leaves Audio open and one tap closes it and edits the section', async ({
    page,
  }) => {
    const fixture = setlistFixture();
    await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
    await importLibrary(page, fixture.library);
    await page.goto(`/charts/${fixture.first.chart.id}/edit`);
    const audio = page.getByRole('button', { name: /Show preview and tap tempo/ });
    await audio.tap();
    const back = page.getByRole('button', { name: 'Close preview and tap tempo' });
    await expect(back).toBeVisible();
    const section = page.getByRole('button', { name: 'Edit Verse 1 type', exact: true });
    await section.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true });
    await section.dispatchEvent('pointercancel', { pointerType: 'touch', isPrimary: true });
    await expect(back).toBeVisible();
    await section.tap();
    const editor = page.getByRole('dialog');
    await expect(editor.getByLabel('Bar count or expression')).toBeVisible();
    await editor.getByRole('button', { name: 'Save', exact: true }).tap();
    await expect(audio).toBeVisible();
  });
});

test('Ribbon plays real media, shares tapping with the drawer, arbitrates the click and restores navigation on X or Escape', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const fixture = setlistFixture();
  fixture.first.song.previewMatch = recording(
    42,
    fixture.first.song.title,
    fixture.first.song.artist,
  );
  await page.route('https://test.dzcdn.net/preview.wav', (route) =>
    route.fulfill({ contentType: 'audio/wav', body: silentPreview() }),
  );
  await page.route('**/api/music?**', (route) =>
    route.fulfill({
      json: { data: { url: 'https://test.dzcdn.net/preview.wav', ...recording() } },
    }),
  );
  await importLibrary(page, fixture.library);
  await page.goto(`/charts/${fixture.first.chart.id}/edit`);
  const gate = page.getByRole('button', { name: /Show preview and tap tempo/ });
  await gate.focus();
  await gate.press('Enter');
  const ribbon = page.locator('.audio-ribbon');
  await expect(ribbon.getByRole('button', { name: /^Play 30-second preview/ })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Show lyrics', exact: true })).toHaveCount(0);
  await ribbon.getByRole('button', { name: /^Play 30-second preview/ }).click();
  await expect(
    ribbon.getByRole('button', { name: 'Pause song preview', exact: true }),
  ).toBeVisible();
  for (let i = 0; i < 5; i++) {
    if (i) await page.waitForTimeout(450);
    await ribbon.getByRole('button', { name: /^Tap tempo/ }).click();
  }
  const detected = Number(await ribbon.locator('.tempo-tap strong').innerText());
  expect(detected).toBeGreaterThan(40);
  expect(detected).toBeLessThan(300);
  await ribbon.getByRole('button', { name: /^Preview and tempo details/ }).click();
  const drawer = page.getByRole('dialog', { name: 'Preview & tempo', exact: true });
  await expect(drawer.getByRole('textbox', { name: 'Tempo', exact: true })).toHaveValue(
    String(detected),
  );
  await expect(
    drawer.getByRole('slider', { name: 'Preview playback position', exact: true }),
  ).toHaveAttribute('max', '30');
  await drawer
    .getByRole('button', { name: new RegExp(`Click ${detected} BPM — Start click`) })
    .click();
  await expect(drawer.getByRole('button', { name: /^Play 30-second preview/ })).toBeVisible();
  await drawer.getByRole('button', { name: /^Play 30-second preview/ }).click();
  await expect(
    drawer.getByRole('button', { name: new RegExp(`Click ${detected} BPM — Start click`) }),
  ).toHaveAttribute('aria-pressed', 'false');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await drawer.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(ribbon.getByRole('button', { name: /^Preview and tempo details/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(gate).toBeFocused();
  await expect(page.getByRole('button', { name: 'Show lyrics', exact: true })).toBeVisible();
  await expect(page.locator('audio')).not.toHaveAttribute('src');
  await moreAction(page, 'Undo');
  const exported = await backup(page);
  expect(
    exported.library.charts.find((item) => item.id === fixture.first.chart.id)!.content.bpm,
  ).toBe(fixture.first.chart.content.bpm);
  expect(exported.library.versions).toEqual(fixture.library.versions);
  expect(JSON.stringify(exported)).not.toContain('test.dzcdn.net');
});
