import { expect, test } from '@playwright/test';
import { keyboardFixture, showKeyboard } from './keyboard-fixture';
import { moreAction } from './pill-helpers';

test('quick input hands off scripted sections to the cut page and edits metadata in PillSheet', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await keyboardFixture(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByLabel('Song name').fill('Quick rehearsal');
  await page.getByRole('button', { name: 'Quick input', exact: true }).click();
  const script = page.getByLabel('Arrangement script');
  await script.fill(
    'intro 8 some notes\nchorus 8\nbridge; 4; floor tom | hold, then stop\noutro, 8',
  );
  await showKeyboard(page, 520, 40);
  await page.getByRole('button', { name: 'Open cut page', exact: true }).click();
  await showKeyboard(page, null);
  await expect(page).toHaveURL(/\/cut\?from=quick$/);

  // Edit Intro metadata in the shorter PillSheet
  await page.getByRole('button', { name: 'Edit Intro details' }).click();
  await page.getByLabel('Bar count or expression').fill('4 + 4');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  // Edit Chorus 1 metadata in the shorter PillSheet
  await page.getByRole('button', { name: 'Edit Chorus 1 details' }).click();
  await page.getByRole('button', { name: '16', exact: true }).click();
  await page.getByLabel('Section notes').fill('Open hats');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.locator('.timeline-row')).toHaveCount(4);
  await expect(page.getByText('Open hats', { exact: true })).toBeVisible();
});

test('cut page supports quick input stamp tray, freeform cutting, boundary moves, heading removal and copy/paste', async ({
  page,
}) => {
  const lyrics =
    '[Verse]\nFirst verse line\nSecond verse line\n[Chorus]\nFirst chorus line\nSecond chorus line';
  await page.route('**/api/music?**', (route) => {
    const query = new URL(route.request().url()).searchParams;
    return route.fulfill({
      json: {
        data:
          query.get('action') === 'lyrics'
            ? [
                {
                  id: 1,
                  title: 'Quick song',
                  artist: 'Test Artist',
                  album: 'Test Album',
                  duration: 120,
                  instrumental: false,
                  lyrics,
                  timedLyrics: '',
                },
              ]
            : [
                {
                  id: 'catalog-quick',
                  title: 'Quick song',
                  artist: 'Test Artist',
                  provider: 'itunes',
                  providerId: '456',
                  duration: 120,
                  album: 'Test Album',
                  sourceUrl: '',
                  version: '',
                  instrumental: false,
                  previewMatch: null,
                },
              ],
      },
    });
  });

  await page.goto('/');
  await page
    .getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true })
    .fill('Quick song');
  await page.getByRole('button', { name: /Quick song.*Test Artist/ }).click();

  // Open Quick Input, start from scratch, script two sections, and stamp them on the Cut page
  await moreAction(page, 'Quick input');
  await expect(page.getByText('2 detected sections')).toBeVisible();
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByLabel('Arrangement script').fill('intro 4 guitar\nchorus 8 open hats');
  await page.getByRole('button', { name: 'Cut & assign lyrics', exact: true }).click();
  await expect(page).toHaveURL(/\/cut\?from=quick$/);

  // Stamp Intro as lyric-free, then place Chorus 1 at line 3
  await page.getByRole('button', { name: 'No lyrics', exact: true }).click();
  await page.getByRole('button', { name: /Place Chorus 1 after line 2/ }).click();

  // Standalone freeform cut at line 1 and copy/paste metadata via the PillSheet
  await page.getByRole('button', { name: 'Start section at line 1' }).click();
  await page.getByRole('button', { name: 'Edit Chorus 1 details' }).click();
  await page.getByRole('button', { name: 'Copy Chorus 1 metadata' }).click();
  await page.getByRole('button', { name: 'Paste metadata into Verse 1' }).click();

  // Move boundary and remove heading
  await page.getByRole('button', { name: 'Move Chorus 2 heading down' }).click();
  await page.getByRole('button', { name: 'Remove Chorus 2 heading' }).click();

  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.locator('.timeline-row')).toHaveCount(2);
});

test('set script highlights as you type and persists through reload', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByLabel('Song name').fill('Dance rehearsal');
  await page.getByRole('button', { name: 'Quick input', exact: true }).click();
  const script = page.getByLabel('Arrangement script');
  await script.pressSequentially('intro');
  await expect(page.locator('[aria-hidden="true"] [data-part="role"]')).toHaveText('intro');

  const body =
    'intro | 8 | clean guitar; watch, then | hit\nverse, 16, rim; closed hats\nchorus - 8 - open hats';
  await script.fill(body);
  await expect(page.locator('[aria-hidden="true"] [data-part="bars"]')).toHaveText([
    '8',
    '16',
    '8',
  ]);
  await expect(page.locator('[aria-hidden="true"] [data-part="notes"]').first()).toHaveText(
    'clean guitar; watch, then | hit',
  );
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.locator('.timeline-row')).toHaveCount(3);
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await moreAction(page, 'Quick input');
  await expect(script).toHaveValue(body);
});
