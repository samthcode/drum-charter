import { expect, test } from '@playwright/test';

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

test('blank chart opens in the editor and alternate arrangements stay in the menu', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('searchbox', { name: 'Search a song to chart' })).toBeVisible();
  await expect(page.getByRole('link', { name: /sign in|sign up/i })).toHaveCount(0);
  await page.getByRole('button', { name: 'New blank chart' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Untitled song' })).toBeVisible();
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'New arrangement' }).click();
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Arrangement 2' })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await page.getByRole('menuitem', { name: 'Main chart', exact: true }).click();
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Main chart', exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await page.getByRole('link', { name: 'Back to home' }).click();
  await page.getByRole('button', { name: /Untitled song/ }).click();
  await expect(page).toHaveURL(/\/charts\/[\w-]+\/edit$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Untitled song' })).toBeVisible();
});

test('search opens a saved or catalog song and can start a blank chart from the query', async ({
  page,
}) => {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [recording] } }));
  await page.goto('/');
  const search = page.getByRole('searchbox', { name: 'Search a song to chart' });
  await search.fill('Original');
  await page.getByRole('button', { name: /Original Provider Song/ }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Original Provider Song' }),
  ).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  const chartUrl = page.url();
  await page.goto('/');
  await search.fill('Original');
  const matches = page.getByRole('region', { name: 'Song matches' });
  await expect(matches.getByText('Your songs')).toBeVisible();
  await expect(matches.getByRole('button', { name: /Original Provider Song/ })).toHaveCount(1);
  await expect(matches.getByText('No catalog matches.')).toBeVisible();
  await matches.getByRole('button', { name: /Original Provider Song/ }).click();
  await expect(page).toHaveURL(chartUrl);
  await page.goto('/');
  await search.fill('Garage sketch');
  await page.getByRole('button', { name: 'Create a blank chart for "Garage sketch"' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Garage sketch' })).toBeVisible();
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

test('a chart sheet accepts sections, cues, and a stage view', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New blank chart' }).click();
  await page.getByRole('button', { name: 'Edit' }).click();
  const types = () => page.getByRole('group', { name: 'Section types' });
  await types().getByRole('button', { name: 'Intro' }).click();
  await page.getByRole('textbox', { name: 'Bars' }).fill('8');
  await page.getByRole('textbox', { name: 'Notes' }).fill('Count it');
  await page.keyboard.press('Enter');
  await types().getByRole('button', { name: 'Verse' }).click();
  await page.getByRole('textbox', { name: 'Bars' }).fill('8 + 8');
  await page.keyboard.press('Enter');
  await types().getByRole('button', { name: 'Cue' }).click();
  await page.getByRole('textbox', { name: 'Cue' }).fill('1 - bang bang');
  await page.keyboard.press('Enter');
  await page.getByRole('textbox', { name: 'Bars' }).fill('who cares');
  await expect(page.getByRole('button', { name: 'Intro section' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Verse 1 section' })).toBeVisible();
  await expect(page.getByText('8 + 8')).toBeVisible();
  await expect(page.getByText('bang bang')).toBeVisible();
  await page.getByRole('button', { name: 'Finish editing' }).click();
  await expect(types()).toHaveCount(0);
  await expect(page.getByText('8 + 8')).toBeVisible();
  await expect(page.getByText('who cares')).toBeVisible();
  await expect(page.getByText('bang bang')).toBeVisible();
  await expect(page.getByText('Count it')).toBeVisible();
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('tab', { name: 'Lyrics' }).click();
  await page
    .getByRole('textbox', { name: 'Lyrics' })
    .fill('Streetlights count the miles\n\nHands on the wheel');
  await page.getByRole('tab', { name: 'Chart' }).click();
  await page.getByRole('tab', { name: 'Lyrics' }).click();
  await expect(page.getByRole('textbox', { name: 'Lyrics' })).toHaveValue(
    /Streetlights count the miles/,
  );
});

test('the count-in toggles and search expands from the dock', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New blank chart' }).click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('textbox', { name: 'Tempo' }).fill('116');
  await page.getByRole('textbox', { name: 'Tempo' }).press('Enter');
  const count = page.getByRole('button', { name: /count-in/ });
  await count.click();
  await expect(page.getByRole('button', { name: 'Stop count-in, 116 BPM' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Stop count-in, 116 BPM' }).click();
  await expect(page.getByRole('button', { name: 'Play count-in, 116 BPM' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await page.getByRole('button', { name: 'Search songs' }).click();
  const search = page.getByRole('searchbox', { name: 'Search a song to chart' });
  await expect(search).toBeVisible();
  await search.fill('Night');
  await page.getByRole('button', { name: 'Close search' }).click();
  await page.mouse.move(0, 0);
  await expect(search).toBeHidden();
});

test('lyrics on a chart are detected once and the chip stays off afterwards', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New blank chart' }).click();
  await expect(page.getByRole('button', { name: 'Auto-detect from lyrics' })).toBeVisible();
  await page.getByRole('tab', { name: 'Lyrics' }).click();
  await page
    .getByRole('textbox', { name: 'Lyrics' })
    .fill('[Intro]\nCold open\n\n[Chorus]\nSing it back\n');
  await page.getByRole('tab', { name: 'Chart' }).click();
  await expect(page.getByText('Intro', { exact: true })).toBeVisible();
  await expect(page.getByText(/Chorus/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Auto-detect from lyrics' })).toHaveCount(0);
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Re-detect from lyrics' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Revert to detected structure' })).toBeVisible();
});

test('a search can open a lyrics-only song', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('searchbox', { name: 'Search a song to chart' }).fill('Garage lyrics');
  await page.getByRole('button', { name: 'Lyrics only for "Garage lyrics"' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Garage lyrics' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Lyrics', selected: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Lyrics' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Intro section' })).toHaveCount(0);
});

test('a library backup restores into a fresh browser profile', async ({ page, browser }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New blank chart' }).click();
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
