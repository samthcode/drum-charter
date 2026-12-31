import { expect, test, type Page } from '@playwright/test';
import {
  expectSheetView,
  moreAction,
  openMenu,
  openPillSearch,
  pickStartAgain,
  skipOnboarding,
  switchSheetView,
  seeWhatIsThere,
} from './pill-helpers';

test.use({ serviceWorkers: 'allow' });
test.beforeEach(({ page }) => skipOnboarding(page));

async function createBlank(page: Page) {
  await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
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
  await expect(page.getByRole('button', { name: 'Search or create…', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: /sign in|sign up/i })).toHaveCount(0);
  await createBlank(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Untitled song' })).toBeVisible();
  const menu = page.getByRole('button', { name: 'Open menu' });
  await menu.click();
  const menuDialog = page.getByRole('dialog', { name: 'Menu', exact: true });
  await expect(menuDialog).toBeVisible();
  await expect(menuDialog.getByRole('link', { name: 'Home', exact: true })).toBeVisible();
  await expect(
    menuDialog.getByRole('link', { name: 'Setlists', exact: true }),
  ).toHaveAccessibleDescription('None yet');
  await expect(
    menuDialog.getByRole('link', { name: 'Songs', exact: true }),
  ).toHaveAccessibleDescription('1 song');
  await expect(
    menuDialog.getByRole('link', { name: 'Sheet Music', exact: true }),
  ).toHaveAccessibleDescription('None yet');
  await expect(menuDialog.getByRole('link', { name: 'Settings', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  const mainChartUrl = page.url();
  await moreAction(page, /^Browse arrangements/);
  await page.getByRole('button', { name: 'New arrangement' }).click();
  await page
    .getByRole('dialog', { name: 'New arrangement' })
    .getByRole('button', { name: 'Create', exact: true })
    .click();
  await expect(page).not.toHaveURL(mainChartUrl);
  await moreAction(page, /^Browse arrangements/);
  await expect(
    page.getByRole('article', { name: 'Arrangement 2 arrangement', exact: true }),
  ).toContainText('Current');
  await page.getByRole('link', { name: /^Open Main chart chart/ }).click();
  await expect(page).toHaveURL(mainChartUrl);
  await moreAction(page, /^Browse arrangements/);
  await expect(
    page.getByRole('article', { name: 'Main chart arrangement', exact: true }),
  ).toContainText('Current');
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'DrumCharter', exact: true }),
  ).toBeVisible();
  await page.getByRole('link', { name: /Untitled song/ }).click();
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
  let search = await openPillSearch(page);
  await search.fill('Original');
  await page.getByRole('button', { name: /Original Provider Song/ }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Original Provider Song' }),
  ).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  const chartUrl = page.url();
  await page.goto('/');
  search = await openPillSearch(page);
  await search.fill('Original');
  const matches = page.getByRole('region', { name: 'Search matches' });
  await expect(matches.getByText('Your songs')).toBeVisible();
  await expect(matches.getByRole('button', { name: /Original Provider Song/ })).toHaveCount(1);
  await expect(matches.getByText(/No catalogue matches/)).toBeVisible();
  await matches.getByRole('button', { name: /Original Provider Song/ }).click();
  await expect(page).toHaveURL(chartUrl);
  await page.goto('/');
  search = await openPillSearch(page);
  await search.fill('Garage sketch');
  await expect(page.getByRole('button', { name: /Lyrics only/ })).toHaveCount(0);
  await page.getByRole('button', { name: /Blank chart.*Garage sketch/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Garage sketch' })).toBeVisible();
  search = await openPillSearch(page);
  await search.fill('Sunday set');
  await expect(page.getByRole('button', { name: /Blank chart.*Sunday set/ })).toBeVisible();
  await page.getByRole('button', { name: 'Create setlist "Sunday set"' }).click();
  await expect(page).toHaveURL(/\/setlists\/[\w-]+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Sunday set' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
});

test('in-place chart edits and cut page restructuring persist with highlights, bar presets, and cues', async ({
  page,
}) => {
  await page.goto('/');
  await createBlank(page);
  await page.getByRole('button', { name: 'Add first section', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Intro', exact: true }).click();
  await sheet.getByRole('button', { name: '32', exact: true }).click();
  await sheet.getByLabel('Section notes').fill('Count it');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  const rows = () => page.locator('.timeline-row');
  await expect(rows()).toHaveCount(1);
  await expect(page.locator('.timeline-reading').first()).toContainText('Intro');
  await expect(page.locator('.timeline-reading').first()).toContainText('32');
  await expect(page.locator('.timeline-reading').first()).toContainText('Count it');

  // Repurposed pencil opens the Cut page to add sections and cues
  await page.getByRole('button', { name: 'Cut sections', exact: true }).click();
  await expect(page).toHaveURL(/\/cut$/);
  await page.getByRole('button', { name: /Section.*\+ Add/ }).click();
  await page
    .getByRole('dialog', { name: 'Add section or cue' })
    .getByRole('button', { name: 'Verse', exact: true })
    .click();
  await page.getByRole('button', { name: /Section.*\+ Add/ }).click();
  const addDialog = page.getByRole('dialog', { name: 'Add section or cue' });
  await addDialog.getByLabel('Position').selectOption('1');
  await addDialog.getByRole('button', { name: 'Cue', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Cue').fill('Stop on one');
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await seeWhatIsThere(page);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page).toHaveURL(/\/edit$/);

  // Edit Verse bars in place on the chart view
  await page.getByRole('button', { name: /^Edit Verse 1 bars/ }).click();
  await page.getByRole('dialog').getByLabel('Bar count or expression').fill('8 + 8');
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();

  // Highlight belongs to the section editor. A tap on the spine leaves it alone.
  await page.getByRole('button', { name: 'Edit Intro type' }).click();
  await sheet.getByRole('button', { name: 'Highlight: Orchid' }).click();
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await seeWhatIsThere(page);
  await rows().first().locator('.timeline-node').click();
  await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit Intro type' }).click();
  await expect(sheet.getByRole('button', { name: 'Highlight: Orchid' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();

  await expect(page.locator('.timeline-reading')).toContainText(['32', 'Stop on one', '8 + 8']);
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.timeline-reading')).toContainText(['32', 'Stop on one', '8 + 8']);

  // Undo reverts in-place edit cleanly
  await page.getByRole('button', { name: /^Edit Verse 1 notes|^Add note for Verse 1/ }).click();
  await page.getByRole('dialog').getByLabel('Section notes').fill('Ghost notes');
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.timeline-reading')).toContainText(['Ghost notes']);
  await moreAction(page, 'Undo');
  await expect(page.locator('.timeline-reading')).not.toContainText(['Ghost notes']);
  await expect(page.getByRole('dialog', { name: 'More chart actions' })).toHaveCount(0);

  // Edit whole-song lyrics via PillSheet (Show lyrics stays disabled until lyrics exist)
  await expect(page.getByRole('button', { name: 'Show lyrics', exact: true })).toBeDisabled();
  await moreAction(page, /^(Add|Edit) lyrics/);
  await page
    .getByRole('dialog', { name: 'Edit lyrics' })
    .getByRole('textbox', { name: 'Song lyrics', exact: true })
    .fill('Streetlights count the miles\n\nHands on the wheel');
  await page.getByRole('button', { name: 'Save lyrics', exact: true }).click();
  await switchSheetView(page, 'Lyrics');
  await expect(page.locator('.lyric-sheet')).toContainText('Streetlights count the miles');
  await switchSheetView(page, 'Chart');
  await switchSheetView(page, 'Lyrics');
  await expect(page.locator('.lyric-sheet')).toContainText('Streetlights count the miles');
});

test('the drawer click toggles and search expands from the dock', async ({ page }) => {
  await page.goto('/');
  await createBlank(page);
  async function tempo() {
    await moreAction(page, /^Tempo/);
  }
  await tempo();
  const dialog = page.getByRole('dialog', { name: 'Preview & tempo', exact: true });
  const field = dialog.getByRole('textbox', { name: 'Tempo', exact: true });
  await field.fill('116');
  await field.press('Enter');
  await dialog.getByRole('button', { name: /Click 116 BPM — Start click/ }).click();
  await expect(dialog.getByRole('button', { name: /Stop click, 116 BPM/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await dialog.getByRole('button', { name: /Stop click, 116 BPM/ }).click();
  await expect(dialog.getByRole('button', { name: /Click 116 BPM — Start click/ })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await field.fill('128');
  await field.press('Enter');
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(
    page.getByRole('button', { name: /Show preview and tap tempo, 128 BPM/ }),
  ).toBeVisible();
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

test('lyrics on a chart are detected once and the chip stays off afterwards', async ({ page }) => {
  await page.goto('/');
  await createBlank(page);
  await expect(page.getByRole('heading', { name: 'Start your chart', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Find sections' })).toHaveCount(0);
  await moreAction(page, /^(Add|Edit) lyrics/);
  await page
    .getByRole('dialog', { name: 'Edit lyrics' })
    .getByRole('textbox', { name: 'Song lyrics', exact: true })
    .fill('[Intro]\nCold open\n\n[Chorus]\nSing it back\n');
  await page.getByRole('button', { name: 'Save lyrics', exact: true }).click();
  await expect(page.locator('.timeline-reading').getByText('Intro', { exact: true })).toBeVisible();
  await expect(page.locator('.timeline-reading').getByText(/Chorus/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Find sections' })).toHaveCount(0);
  const menu = await openMenu(page, 'Sections and lyrics');
  await expect(menu.getByRole('button', { name: 'Start again', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: /^Add note for Intro/ }).click();
  await page.getByRole('dialog').getByLabel('Section notes').fill('My change');
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.timeline-reading').first()).toContainText('My change');
  await (await pickStartAgain(page, 'Update estimates')).confirm.click();
  await expect(page.locator('.timeline-reading').first()).toContainText('My change');
  const find = await pickStartAgain(page, 'Find sections again');
  await expect(find.ledger).toContainText('2 sections, 1 section note, 2 pins');
  await find.confirm.click();
  await expect(page.locator('.timeline-reading').first()).not.toContainText('My change');
  const pins = page.locator('.timeline-cue-lyric');
  await expect(pins).toHaveText(['Cold open', 'Sing it back']);
  await moreAction(page, /^Unpin all lyrics/);
  await expect(pins).toHaveCount(0);
  const moreAfter = await openMenu(page, 'Sections and lyrics');
  await expect(moreAfter.getByRole('button', { name: /^Unpin all lyrics/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(pins).toHaveText(['Cold open', 'Sing it back']);
  await moreAction(page, 'Undo');
  await expect(page.locator('.timeline-reading').first()).toContainText('My change');
});

test('new chart can open a lyrics-only song', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
  await page.getByLabel('Song name').fill('Garage lyrics');
  await page.getByRole('button', { name: /^Lyrics only/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Garage lyrics' })).toBeVisible();
  await expectSheetView(page, 'Lyrics');
  await expect(page.getByRole('textbox', { name: 'Song lyrics' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add lyrics', exact: true }).click();
  await expect(
    page.getByRole('dialog', { name: 'Edit lyrics' }).getByRole('textbox', { name: 'Song lyrics' }),
  ).toBeVisible();
});

test('a library backup restores into a fresh browser profile', async ({ page, browser }) => {
  await page.goto('/');
  await createBlank(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Untitled song' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  const download = page.waitForEvent('download');
  await moreAction(page, 'Download project');
  const filePath = await (await download).path();
  expect(filePath).toBeTruthy();
  const fresh = await browser.newContext();
  const other = await fresh.newPage();
  await other.goto(new URL('/settings/backup', page.url()).href);
  await other.locator('input[type=file]').setInputFiles(filePath!);
  await expect(other.getByRole('heading', { name: 'Review import' })).toBeVisible();
  await other.getByRole('button', { name: 'Import safely' }).click();
  await expect(other.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await other.goto(new URL('/', page.url()).href);
  await other.getByRole('link', { name: /Untitled song/ }).click();
  await expect(other.getByRole('heading', { level: 1, name: 'Untitled song' })).toBeVisible();
  await fresh.close();
});
