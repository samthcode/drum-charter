import { expect, test, type Page } from '@playwright/test';
import { moreAction, skipOnboarding } from './pill-helpers';

test.beforeEach(({ page }) => skipOnboarding(page));

async function createBlank(page: Page, title: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByLabel('Song name').fill(title);
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
}

test('the cover opens the song in the default service and the sheet changes it', async ({
  page,
  context,
}) => {
  // Services open in a new tab; answer them locally so the test never leaves the machine.
  await context.route(/^https:\/\/(music\.apple\.com|open\.spotify\.com)\//, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<title>service</title>' }),
  );
  await createBlank(page, 'Hold On');

  const cover = page.getByRole('link', { name: 'Listen on Apple Music', exact: true });
  await expect(cover).toHaveAttribute('href', 'https://music.apple.com/us/search?term=Hold%20On');

  // The context menu (right-click, Shift+F10) offers every service; closing it leaves the
  // cover working from the keyboard.
  await cover.dispatchEvent('contextmenu');
  const sheet = page.getByRole('dialog', { name: 'Listen on', exact: true });
  await expect(sheet.getByRole('link', { name: /^Spotify/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await cover.focus();
  const [apple] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('Enter')]);
  await expect(apple).toHaveURL(/music\.apple\.com\/us\/search\?term=Hold%20On/);
  await apple.close();

  // Holding the cover opens the sheet instead of the service, and the release neither leaves
  // the app nor closes the sheet; a plain click afterwards still opens the service.
  const tabs = context.pages().length;
  await cover.hover();
  await page.mouse.down();
  await expect(sheet).toBeVisible();
  await page.mouse.up();
  await page.waitForTimeout(500);
  await expect(sheet).toBeVisible();
  expect(context.pages()).toHaveLength(tabs);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  const [clicked] = await Promise.all([page.waitForEvent('popup'), cover.click()]);
  await clicked.close();

  // More → Listen on… opens the same sheet; ticking the toggle makes the next choice default.
  await moreAction(page, /^Listen on…/);
  await sheet.getByRole('button', { name: 'Set as default' }).click();
  const [spotify] = await Promise.all([
    page.waitForEvent('popup'),
    sheet.getByRole('link', { name: /^Spotify/ }).click(),
  ]);
  await expect(spotify).toHaveURL('https://open.spotify.com/search/Hold%20On');
  await spotify.close();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Listen on Spotify', exact: true })).toBeVisible();

  // The song hub cover uses the same default service link.
  await page.getByRole('link', { name: 'Hold On', exact: true }).click();
  await expect(page).toHaveURL(/\/songs\//);
  await expect(page.getByRole('link', { name: 'Listen on Spotify', exact: true })).toHaveAttribute(
    'href',
    'https://open.spotify.com/search/Hold%20On',
  );
});

test('Settings chooses and orders the services the sheet lists, and its drum videos', async ({
  page,
}) => {
  await createBlank(page, 'Hold On');
  const chartUrl = page.url();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();

  await page.goto('/settings/listening');
  const services = page.locator('#setting-listen-services');
  for (const name of ['Spotify', 'YouTube', 'Deezer', 'Amazon Music', 'SoundCloud']) {
    await services.getByRole('switch', { name, exact: true }).click();
  }
  // Like a setlist: a numbered handle enters Reorder, whose arrows move a service below the
  // default, which keeps the top.
  await services.getByRole('button', { name: 'Reorder Tidal' }).click();
  await services.getByRole('button', { name: 'Move Tidal up' }).click();
  await expect(services.getByRole('button', { name: 'Move Tidal up' })).toBeDisabled();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.locator('#setting-drum-cams').getByRole('switch').click();

  await page.goto(chartUrl);
  await page
    .getByRole('link', { name: 'Listen on Apple Music', exact: true })
    .dispatchEvent('contextmenu');
  const sheet = page.getByRole('dialog', { name: 'Listen on', exact: true });
  await expect(sheet.locator('.listen-sheet-name')).toHaveText([
    'Apple Music',
    'Tidal',
    'YouTube Music',
  ]);
  await expect(sheet.getByRole('link', { name: 'Drum covers' })).toHaveAttribute(
    'href',
    'https://www.youtube.com/results?search_query=Hold%20On%20drum%20cover',
  );
  await expect(sheet.getByRole('link', { name: 'Drum cams' })).toHaveCount(0);
});

test('tapping the cover art in the Listen on sheet opens the full-screen interactive preview', async ({
  page,
}) => {
  await createBlank(page, 'Rosanna');

  await page
    .getByRole('link', { name: 'Listen on Apple Music', exact: true })
    .dispatchEvent('contextmenu');
  const sheet = page.getByRole('dialog', { name: 'Listen on', exact: true });
  await expect(sheet).toBeVisible();

  const coverButton = sheet.getByRole('button', { name: 'View Rosanna cover art', exact: true });
  await coverButton.click();

  const preview = page.getByRole('dialog', { name: 'Rosanna', exact: true });
  await expect(preview).toBeVisible();

  // Flip toggles between cover art and the liner-note back face.
  const flipBtn = preview.getByRole('button', { name: 'Flip', exact: true });
  await expect(flipBtn).toHaveAttribute('aria-pressed', 'false');
  await flipBtn.click();
  await expect(flipBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(preview.getByText('Side A')).toBeVisible();

  // Escape closes only the full-screen preview, leaving Listen on open underneath.
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  await expect(sheet).toBeVisible();

  // Re-open and dismiss via the close button.
  await coverButton.click();
  await expect(preview).toBeVisible();
  await preview.getByRole('button', { name: 'Close cover preview', exact: true }).click();
  await expect(preview).toHaveCount(0);
  await expect(sheet).toBeVisible();
});
