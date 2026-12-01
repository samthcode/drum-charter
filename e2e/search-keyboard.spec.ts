import { expect, test, type Page } from '@playwright/test';
import { setlistFixture } from './setlist-fixture';
import { keyboardFixture, showKeyboard } from './keyboard-fixture';

async function setup(page: Page) {
  await keyboardFixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  const fixture = setlistFixture();
  fixture.first.chart.content.sections[1].lines = structuredClone(
    fixture.first.chart.source.lines.slice(0, 2),
  );
  await page.goto('/settings');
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

test('Home, Songs, setlists, chart and revealed search stay operable above a shrinking and panning keyboard viewport', async ({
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
    if (route.startsWith('/charts/'))
      await page.getByRole('button', { name: 'Search songs', exact: true }).click();
    if (route === '/settings') {
      await page.getByRole('button', { name: 'New chart', exact: true }).click();
      await page.getByRole('button', { name: 'Search for a song', exact: true }).click();
    }
    const input = page.getByRole('searchbox', {
      name: 'Search songs, setlists or create',
      exact: true,
    });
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
    if (route === '/songs')
      await page
        .getByRole('article', { name: 'Northbound', exact: true })
        .getByRole('link', { name: /^Open main chart/ })
        .click();
    else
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
  await page.getByRole('button', { name: 'Add songs', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Add songs', exact: true });
  await showKeyboard(page, 400, 20);
  await picker.getByRole('searchbox', { name: 'Find a song or arrangement', exact: true }).click();
  await picker.getByRole('searchbox').fill('Northbound');
  await picker.getByRole('checkbox').first().check();
  await picker.getByRole('button', { name: 'Add 1 song', exact: true }).click();
  await expect(picker).toHaveCount(0);
  await showKeyboard(page, null);

  await page.goto(`/charts/${fixture.first.chart.id}/edit`);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'More chart actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Choose different lyrics', exact: true }).click();
  const source = page.getByRole('dialog', { name: 'Choose lyrics', exact: true });
  await showKeyboard(page, 380, 40);
  await source.getByRole('combobox', { name: 'Song title', exact: true }).click();
  await source.getByRole('combobox', { name: 'Song title', exact: true }).fill('Another title');
  await source.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(source).toHaveCount(0);
  await showKeyboard(page, null);

  await page.getByRole('radio', { name: 'Select Verse 1', exact: true }).check();
  await page.getByRole('button', { name: 'Edit Verse 1 lyrics', exact: true }).click();
  const copy = page.getByRole('dialog', { name: 'Verse 1', exact: true });
  await showKeyboard(page, 360, 60);
  await copy.getByRole('searchbox', { name: 'Find in full song', exact: true }).click();
  await copy.getByRole('searchbox').fill('streetlights');
  await copy.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(copy).toHaveCount(0);
  await showKeyboard(page, null);
});
