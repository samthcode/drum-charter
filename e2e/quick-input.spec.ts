import { expect, test } from '@playwright/test';
import { keyboardFixture, showKeyboard } from './keyboard-fixture';
import { openMoreOptions } from './pill-helpers';

test('quick input is create-only, hands off scripted sections to the cut page, and edits metadata in the unified PillSheet', async ({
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

  // Edit Intro bars in the unified PillSheet
  await page.getByRole('button', { name: 'Edit Intro details' }).click();
  await page.getByLabel('Bar count or expression').fill('4 + 4');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  // Edit Chorus 1 bars & notes in the unified PillSheet
  await page.getByRole('button', { name: 'Edit Chorus 1 details' }).click();
  await page.getByRole('button', { name: '16', exact: true }).click();
  await page.getByLabel('Section notes').fill('Open hats');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.locator('.timeline-row')).toHaveCount(4);
  await expect(page.getByText('Open hats', { exact: true })).toBeVisible();

  // Quick input is create-only: absent from More and /quick redirects back to /edit
  const more = await openMoreOptions(page);
  for (const name of ['Quick input', 'Cut sections']) {
    // Absent from page 2 and, after going back, page 1.
    await expect(more.getByRole('button', { name })).toHaveCount(0);
  }
  await more.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(more.getByRole('button', { name: 'More options', exact: true })).toBeVisible();
  for (const name of ['Quick input', 'Cut sections']) {
    await expect(more.getByRole('button', { name })).toHaveCount(0);
  }
  await page.keyboard.press('Escape');

  const quickUrl = page.url().replace(/\/edit$/, '/quick');
  await page.goto(quickUrl);
  await expect(page).toHaveURL(/\/edit$/);
});

test('cut page supports freeform cutting, boundary moves, heading removal and copy/paste via repurposed pencil', async ({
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

  // Open Cut page directly via the repurposed pencil button in the bottom pill
  await page.getByRole('button', { name: 'Cut sections', exact: true }).click();
  await expect(page).toHaveURL(/\/cut$/);

  // Start fresh, cut at line 3, copy/paste metadata via unified PillSheet
  await page.getByRole('button', { name: 'Start fresh', exact: true }).click();
  await page.getByRole('button', { name: 'Cut after line 2', exact: true }).click();
  await page
    .getByRole('button', { name: /^Edit .* details/ })
    .nth(1)
    .click();
  await page.getByRole('button', { name: 'Chorus', exact: true }).click();
  await page.getByLabel('Section notes').fill('Open hats');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await page.getByRole('button', { name: 'Edit Chorus 1 details' }).click();
  await page.getByRole('button', { name: 'Copy Chorus 1 metadata' }).click();
  await page
    .getByRole('button', { name: /^Paste metadata into/ })
    .first()
    .click();

  // Move boundary and remove heading
  await page.getByRole('button', { name: 'Move Chorus 2 heading down' }).click();
  await page.getByRole('button', { name: 'Remove Chorus 2 heading' }).click();

  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.locator('.timeline-row')).toHaveCount(1);
});

test('set script highlights as you type and hands off to cut page', async ({ page }) => {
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
  await page.getByRole('button', { name: 'Open cut page', exact: true }).click();
  await expect(page).toHaveURL(/\/cut\?from=quick$/);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.locator('.timeline-row')).toHaveCount(3);
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
});
