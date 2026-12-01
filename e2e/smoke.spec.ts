import { expect, test, type Page } from '@playwright/test';

async function createBlank(page: Page) {
  await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByLabel('Song name').fill('Untitled song');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Untitled song', exact: true })).toBeVisible();
}

const recording = {
  id: 'provider-song',
  title: 'Original Provider Song',
  artist: 'Example Artist',
  album: 'Example album',
  duration: 200,
  provider: 'itunes',
  providerId: '42',
  sourceUrl: 'https://music.apple.com/us/song/example/42',
  version: 'Studio',
  instrumental: false,
  previewMatch: null,
};

test('blank chart opens in the editor and the song hub switches arrangements', async ({ page }) => {
  await page.goto('/');
  await expect(
    page.getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: /sign in|sign up/i })).toHaveCount(0);
  await createBlank(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Untitled song' })).toBeVisible();
  const menu = page.getByRole('button', { name: 'Open menu' });
  await menu.click();
  await expect(page.getByRole('dialog', { name: 'Menu', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  const mainChartUrl = page.url();
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: /^Browse arrangements/ }).click();
  await page.getByRole('button', { name: 'New arrangement' }).click();
  await page
    .getByRole('dialog', { name: 'New arrangement' })
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  await page.getByRole('link', { name: /^Open Arrangement 2 chart/ }).click();
  await expect(page).not.toHaveURL(mainChartUrl);
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: /^Browse arrangements/ }).click();
  await expect(
    page.getByRole('article', { name: 'Arrangement 2 arrangement', exact: true }),
  ).toContainText('Current');
  await page.getByRole('link', { name: /^Open Main chart chart/ }).click();
  await expect(page).toHaveURL(mainChartUrl);
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: /^Browse arrangements/ }).click();
  await expect(
    page.getByRole('article', { name: 'Main chart arrangement', exact: true }),
  ).toContainText('Current');
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Home', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Untitled song/ }).click();
  await expect(page).toHaveURL(/\/charts\/[\w-]+\/edit$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Untitled song' })).toBeVisible();
});

test('search opens a saved or catalog song and can create an empty chart or setlist from the query', async ({
  page,
}) => {
  await page.route('**/api/music?**', (route) =>
    route.fulfill({
      json: {
        data:
          new URL(route.request().url()).searchParams.get('action') === 'lyrics' ? [] : [recording],
      },
    }),
  );
  await page.goto('/');
  const search = page.getByRole('searchbox', {
    name: 'Search songs, setlists or create',
    exact: true,
  });
  await search.fill('Original');
  await page.getByRole('button', { name: /Original Provider Song/ }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Original Provider Song' }),
  ).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  const chartUrl = page.url();
  await page.goto('/');
  await search.fill('Original');
  const matches = page.getByRole('region', { name: 'Search matches' });
  await expect(matches.getByText('Your songs')).toBeVisible();
  await expect(matches.getByRole('button', { name: /Original Provider Song/ })).toHaveCount(1);
  await expect(matches.getByText('No catalog matches.')).toBeVisible();
  await matches.getByRole('button', { name: /Original Provider Song/ }).click();
  await expect(page).toHaveURL(chartUrl);
  await page.goto('/');
  await search.fill('Garage sketch');
  await expect(page.getByRole('button', { name: /Lyrics only/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Create empty chart "Garage sketch"' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Garage sketch' })).toBeVisible();
  await page.getByRole('button', { name: 'Search songs', exact: true }).click();
  await search.fill('Sunday set');
  await expect(page.getByRole('button', { name: 'Create empty chart "Sunday set"' })).toBeVisible();
  await page.getByRole('button', { name: 'Create setlist "Sunday set"' }).click();
  await expect(page).toHaveURL(/\/setlists\/[\w-]+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Sunday set' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
});

test('setlists can be created from the menu and opened from home', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('link', { name: 'Setlists', exact: true }).click();
  await page.getByRole('button', { name: 'New setlist' }).click();
  await page.getByLabel('Setlist name').fill('Friday night');
  await page.getByRole('button', { name: 'Create setlist' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Friday night' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto('/');
  await page.getByRole('link', { name: /Friday night/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Friday night' })).toBeVisible();
});

test('Selection cap edits persist, with colour markers, bar suggestions and precise insertion', async ({
  page,
}) => {
  await page.goto('/');
  await createBlank(page);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Add section', exact: true }).click();
  const rows = () => page.locator('.timeline-row');
  const chooseType = async (index: number, type: string) => {
    await rows()
      .nth(index)
      .getByRole('button', { name: /^Section type:/ })
      .click();
    await page.getByRole('option', { name: type, exact: true }).click();
  };
  await chooseType(0, 'Intro');
  await rows().first().getByRole('textbox', { name: 'Bars', exact: true }).click();
  await page.getByRole('button', { name: 'Use 32 bars', exact: true }).click();
  await expect(rows().first().getByRole('textbox', { name: 'Bars', exact: true })).toHaveValue(
    '32',
  );
  await rows().first().getByRole('textbox', { name: 'Notes', exact: true }).fill('Count it');
  await page.getByRole('button', { name: 'Add below Intro', exact: true }).click();
  await chooseType(1, 'Verse');
  await rows().nth(1).getByRole('textbox', { name: 'Bars', exact: true }).fill('8 + 8');
  await page.getByRole('radio', { name: 'Select Verse 1', exact: true }).check();
  await page.getByRole('button', { name: 'Add above Verse 1', exact: true }).click();
  await chooseType(1, 'Cue');
  await rows().nth(1).getByRole('textbox', { name: 'Cue', exact: true }).fill('Stop on one');
  await page.getByRole('radio', { name: 'Select Verse 1', exact: true }).check();
  await rows()
    .first()
    .getByRole('button', { name: /^Cycle highlight/ })
    .click();
  await expect(
    rows()
      .first()
      .getByRole('button', { name: /^Cycle highlight/ }),
  ).toHaveAttribute('aria-label', 'Cycle highlight for Intro: Orchid');
  await expect(page.getByRole('radio', { name: 'Select Verse 1', exact: true })).toBeChecked();
  await page.getByRole('button', { name: 'Finish editing', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Bars', exact: true })).toHaveCount(0);
  await expect(page.locator('.timeline-reading')).toContainText(['32', 'Stop on one', '8 + 8']);
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.timeline-reading')).toContainText(['32', 'Stop on one', '8 + 8']);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('radio', { name: 'Select Verse 1', exact: true }).check();
  await page.getByRole('button', { name: 'Delete selected section', exact: true }).click();
  await expect(rows()).toHaveCount(2);
  await expect(page.getByRole('radio', { name: 'Select Cue', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'Undo', exact: true }).click();
  await expect(rows()).toHaveCount(3);
  await expect(page.getByRole('menu', { name: 'More chart actions' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Lyrics', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Lyrics', exact: true })
    .fill('Streetlights count the miles\n\nHands on the wheel');
  await page.getByRole('tab', { name: 'Chart', exact: true }).click();
  await page.getByRole('tab', { name: 'Lyrics', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Lyrics', exact: true })).toHaveValue(
    /Streetlights count the miles/,
  );
});

test('the drawer count-in toggles and search expands from the dock', async ({ page }) => {
  await page.goto('/');
  await createBlank(page);
  const more = page.getByRole('button', { name: 'More chart actions', exact: true });
  async function tempo() {
    await more.click();
    await page.getByRole('menuitem', { name: /^Tempo/ }).click();
  }
  await tempo();
  const dialog = page.getByRole('dialog', { name: 'Preview & tempo', exact: true });
  const field = dialog.getByRole('textbox', { name: 'Tempo', exact: true });
  await field.fill('116');
  await field.press('Enter');
  await dialog.getByRole('button', { name: 'Play count-in, 116 BPM', exact: true }).click();
  await expect(
    dialog.getByRole('button', { name: 'Stop count-in, 116 BPM', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('button', { name: 'Stop count-in, 116 BPM', exact: true }).click();
  await expect(
    dialog.getByRole('button', { name: 'Play count-in, 116 BPM', exact: true }),
  ).toHaveAttribute('aria-pressed', 'false');
  await field.fill('128');
  await field.press('Enter');
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(page.getByRole('button', { name: /Tap tempo.*128.*BPM/ })).toBeVisible();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('button', { name: /Tap tempo.*128.*BPM/ })).toBeVisible();
  await tempo();
  await field.fill('');
  await field.press('Enter');
  await expect(field).toHaveValue('');
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await tempo();
  await expect(field).toHaveValue('');
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.getByRole('button', { name: 'Close preview and tap tempo', exact: true }).click();
  await page.getByRole('button', { name: 'Search songs', exact: true }).click();
  const search = page.getByRole('searchbox', {
    name: 'Search songs, setlists or create',
    exact: true,
  });
  await search.fill('Night');
  await page.getByRole('button', { name: 'Close search', exact: true }).click();
  await page.mouse.move(0, 0);
  await expect(search).toBeHidden();
});

test('phone taps apply bar presets and open chart search', async ({ browser, baseURL }) => {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await page.goto('/');
  await createBlank(page);
  const menu = page.getByRole('button', { name: 'Open menu' });
  await menu.tap();
  await page
    .getByRole('dialog', { name: 'Menu', exact: true })
    .getByRole('button', { name: 'New chart', exact: true })
    .tap();
  await expect(page.getByRole('dialog', { name: 'New chart', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog' }).tap();
  await expect(menu).toBeFocused();
  await page.getByRole('button', { name: 'Edit', exact: true }).tap();
  await page.getByRole('button', { name: 'Add section', exact: true }).tap();
  const bars = page.getByRole('textbox', { name: 'Bars', exact: true });
  await bars.tap();
  for (const count of [16, 32, 8]) {
    await page.getByRole('button', { name: `Use ${count} bars`, exact: true }).tap();
    await expect(bars).toHaveValue(String(count));
  }
  await page.getByRole('textbox', { name: 'Notes', exact: true }).tap();
  await expect(page.getByRole('group', { name: 'Common bar lengths' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Finish editing', exact: true }).tap();
  await page.getByRole('button', { name: 'Search songs', exact: true }).tap();
  await page
    .getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true })
    .fill('Night');
  await page.getByRole('button', { name: 'Close search', exact: true }).tap();
  await expect(page.getByRole('tab', { name: 'Chart', selected: true })).toBeVisible();
  await context.close();
});

test('lyrics on a chart are detected once and the chip stays off afterwards', async ({ page }) => {
  await page.goto('/');
  await createBlank(page);
  await expect(page.getByRole('heading', { name: 'Start your chart', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Auto-detect from lyrics' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Lyrics' }).click();
  await expect(page.getByRole('textbox', { name: 'Lyrics' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Lyrics' })
    .fill('[Intro]\nCold open\n\n[Chorus]\nSing it back\n');
  await page.getByRole('button', { name: 'Finish editing', exact: true }).click();
  await page.getByRole('tab', { name: 'Chart' }).click();
  await expect(page.locator('.timeline-reading').getByText('Intro', { exact: true })).toBeVisible();
  await expect(page.locator('.timeline-reading').getByText(/Chorus/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Auto-detect from lyrics' })).toHaveCount(0);
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Re-detect from lyrics' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Revert to detected structure' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Revert to original' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.locator('.timeline-edit-lyric')).toContainText('Cold open');
  await expect(
    page.getByRole('button', { name: 'Unpin first lyric for Intro', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Unpin first lyric for Intro', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Pin first lyric for Intro', exact: true }),
  ).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Pin first lyric for Intro', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Unpin first lyric for Intro', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('textbox', { name: 'Notes', exact: true }).first().fill('My change');
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'Re-detect from lyrics' }).click();
  await expect(page.getByRole('textbox', { name: 'Notes', exact: true }).first()).toHaveValue('');
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'Undo', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Notes', exact: true }).first()).toHaveValue(
    'My change',
  );
});

test('new chart can open a lyrics-only song', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
  await page.getByRole('button', { name: 'Start from scratch', exact: true }).click();
  await page.getByLabel('Song name').fill('Garage lyrics');
  await page.getByRole('button', { name: 'Lyrics only', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Garage lyrics' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Lyrics', selected: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Lyrics' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Find lyrics', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Lyrics' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Intro section' })).toHaveCount(0);
});

test('a library backup restores into a fresh browser profile', async ({ page, browser }) => {
  await page.goto('/');
  await createBlank(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Untitled song' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'Download project', exact: true }).click();
  const filePath = await (await download).path();
  expect(filePath).toBeTruthy();
  const fresh = await browser.newContext();
  const other = await fresh.newPage();
  await other.goto(new URL('/settings', page.url()).href);
  await other.locator('input[type=file]').setInputFiles(filePath!);
  await expect(other.getByRole('heading', { name: 'Review import' })).toBeVisible();
  await other.getByRole('button', { name: 'Import safely' }).click();
  await expect(other.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await other.goto(new URL('/', page.url()).href);
  await other.getByRole('button', { name: /Untitled song/ }).click();
  await expect(other.getByRole('heading', { level: 1, name: 'Untitled song' })).toBeVisible();
  await fresh.close();
});
