import { expect, test, type Page } from '@playwright/test';
import { setlistFixture } from './setlist-fixture';
import { keyboardFixture, showKeyboard } from './keyboard-fixture';
import { moreAction, openPillSearch } from './pill-helpers';

async function setup(page: Page) {
  await keyboardFixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  const fixture = setlistFixture();
  fixture.first.chart.content.sections[1].lines = structuredClone(
    fixture.first.chart.source.lines.slice(0, 2),
  );
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'keyboard.json',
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
  await page.getByRole('button', { name: 'Import safely', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  return fixture;
}

test('Home, Songs, setlists, chart and Settings pill search stay operable above a shrinking and panning keyboard viewport', async ({
  page,
}) => {
  const fixture = await setup(page);
  for (const route of [
    '/',
    '/songs',
    '/setlists',
    `/charts/${fixture.first.chart.id}/edit`,
    '/settings',
  ]) {
    await page.goto(route);
    const input = await openPillSearch(page);
    await expect(input).toHaveAttribute('placeholder', 'Search songs, setlists or create…');
    await input.click();
    await showKeyboard(page, 400);
    await input.click();
    await expect(input).toBeFocused();
    await input.fill('Northbound');
    await showKeyboard(page, 320, 80);
    await input.click();
    // A full pan can leave zero bottom inset while the visible area is still short.
    await showKeyboard(page, 320, 524);
    await input.click();
    await page
      .getByRole('region', { name: /^(Search|Song) matches$/ })
      .getByRole('button', { name: /^Northbound / })
      .click();
    await expect(page.getByRole('heading', { name: 'Northbound', exact: true })).toBeVisible();
    await showKeyboard(page, null);
  }
});

test('search pills in song picking, lyric discovery and section copying remain usable above the keyboard', async ({
  page,
}) => {
  const fixture = await setup(page);
  await page.goto(`/setlists/${fixture.setlist.id}`);
  await page
    .locator('.pill-dock')
    .getByRole('button', { name: /Add songs/ })
    .click();
  const picker = page.getByRole('dialog', { name: 'Add songs', exact: true });
  await showKeyboard(page, 400, 20);
  await picker.getByRole('searchbox', { name: 'Find a song or arrangement', exact: true }).click();
  await picker.getByRole('searchbox').fill('Northbound');
  await picker.getByRole('checkbox').first().check();
  await picker.getByRole('button', { name: 'Add 1 song', exact: true }).click();
  await expect(picker).toHaveCount(0);
  await showKeyboard(page, null);

  await page.goto(`/charts/${fixture.first.chart.id}/edit`);
  await moreAction(page, 'Find lyrics');
  const source = page.getByRole('dialog', { name: 'Choose lyrics', exact: true });
  await showKeyboard(page, 380, 40);
  await source.getByRole('combobox', { name: 'Song title', exact: true }).click();
  await source.getByRole('combobox', { name: 'Song title', exact: true }).fill('Another title');
  await source.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(source).toHaveCount(0);
  await showKeyboard(page, null);

  await page.getByRole('button', { name: 'Edit Verse 1 type', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Edit Verse 1 lyrics', exact: true })
    .click();
  const copy = page.getByRole('dialog', { name: 'Verse 1', exact: true });
  await showKeyboard(page, 360, 60);
  const search = copy.getByRole('searchbox', { name: 'Find in full song', exact: true });
  // Hold through the keyboard resize so the release lands outside the raised sheet.
  await search.click({ delay: 100 });
  await expect(search).toBeFocused();
  await search.fill('streetlights');
  await copy.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(copy).toHaveCount(0);
  await showKeyboard(page, null);
});

test('empty-state Add songs keeps New chart reachable above the mobile keyboard and scrolls long lists without scrolling the page', async ({
  page,
}) => {
  await keyboardFixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/setlists');
  await page.getByRole('button', { name: 'New setlist', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'New setlist', exact: true });
  await create.getByLabel('Setlist name').fill('Empty gig');
  await create.getByRole('button', { name: 'Create setlist', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Empty gig', exact: true })).toBeVisible();

  await page.locator('.pill-dock').getByRole('button', { name: 'Add songs', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Add songs', exact: true });
  await picker.getByRole('searchbox', { name: 'Find a song or arrangement', exact: true }).click();
  for (const height of [720, 560, 420, 380]) {
    await showKeyboard(page, height);
    await page.evaluate(() => new Promise(requestAnimationFrame));
  }
  await showKeyboard(page, 360, 20);
  const newChart = picker.getByRole('button', { name: 'New chart', exact: true });
  await expect(newChart).toBeVisible();
  await newChart.click();
  await expect(page.getByRole('dialog', { name: 'New chart', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await showKeyboard(page, null);

  // Also verify a long song list scrolls inside the picker while the background page stays locked.
  const fixture = setlistFixture();
  for (let i = 1; i <= 15; i++) {
    const songId = `extra-song-${i}`;
    const chartId = `extra-chart-${i}`;
    fixture.library.songs.push({
      ...fixture.first.song,
      id: songId,
      title: `Track ${String(i).padStart(2, '0')}`,
      artist: 'Stage Band',
    });
    fixture.library.charts.push({
      ...fixture.first.chart,
      id: chartId,
      songId,
      content: { ...fixture.first.chart.content, name: 'Main' },
    });
  }
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'long-picker.json',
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
  await page.getByRole('button', { name: 'Import safely', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();

  await page.goto(`/setlists/${fixture.setlist.id}`);
  await page
    .locator('.pill-dock')
    .getByRole('button', { name: /Add songs/ })
    .click();
  const longPicker = page.getByRole('dialog', { name: 'Add songs', exact: true });
  await showKeyboard(page, 400, 0);
  const lastTrack = longPicker.getByRole('checkbox', { name: /Track 15/ });
  await lastTrack.scrollIntoViewIfNeeded();
  await lastTrack.check();
  await expect(page.evaluate(() => window.scrollY)).resolves.toBe(0);
  await longPicker.getByRole('button', { name: 'Add 1 song', exact: true }).click();
  await expect(longPicker).toHaveCount(0);
  await showKeyboard(page, null);
});

test('Safari toolbar resizing leaves the pill still unless a text field raises the keyboard', async ({
  page,
}) => {
  await setup(page);
  await page.goto('/songs');
  const stage = page.locator('.pill-dock-stage');
  await expect(stage).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  // No focused field: a toolbar-sized viewport change is not a keyboard and is not a move.
  const layoutHeight = await page.evaluate(() => innerHeight);
  await showKeyboard(page, layoutHeight - 60);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));
  await expect(stage).not.toHaveAttribute('data-keyboard', 'true');
  await expect(stage).not.toHaveAttribute('data-keyboard-moving', 'true');
  await showKeyboard(page, null);

  const input = await openPillSearch(page);
  await input.click();
  await showKeyboard(page, 400);
  await expect(stage).toHaveAttribute('data-keyboard', 'true');
  await showKeyboard(page, null);
});
