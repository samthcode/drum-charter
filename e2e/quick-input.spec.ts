import { expect, test } from '@playwright/test';
import { keyboardFixture, showKeyboard } from './keyboard-fixture';
import { openChart } from './chart-fixture';
import { openMenu, seeWhatIsThere, skipOnboarding } from './pill-helpers';

test.beforeEach(({ page }) => skipOnboarding(page));

test('quick input starts a chart, hands off scripted sections to the cut page, and edits metadata in the unified PillSheet', async ({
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

  await seeWhatIsThere(page);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.locator('.timeline-row')).toHaveCount(4);
  await expect(page.getByText('Open hats', { exact: true })).toBeVisible();
});

test('quick input adds to a chart that has sections, leaves them alone, and undoes in one step', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openChart(page, false, (chart) => {
    chart.content.bpmAuto = false;
    for (const section of chart.content.sections)
      Object.assign(section, { bars: 8, barsAuto: false });
  });
  const names = page.locator('.timeline-reading .timeline-section');
  await expect(names).toHaveText(['Intro', 'Verse 1', 'Verse 2']);
  const more = await openMenu(page, 'Sections and lyrics');
  await more.getByRole('button', { name: /^Quick input/ }).click();
  await expect(page).toHaveURL(/\/quick$/);
  await page.getByLabel('Add after').selectOption({ label: 'Intro' });
  await page.getByLabel('Arrangement script').fill('Ch 16, Br 8 7/8 toms');
  // The preview numbers the sections as the chart will.
  await expect(names).toHaveText(['Chorus 1', 'Bridge']);
  await page.getByRole('button', { name: 'Add 2 sections' }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(names).toHaveText(['Intro', 'Chorus 1', 'Bridge', 'Verse 1', 'Verse 2']);
  await expect(page.locator('.timeline-reading').nth(2)).toContainText('7/8');
  await expect(page.locator('.timeline-reading').nth(3)).toContainText('4/4');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(names).toHaveText(['Intro', 'Verse 1', 'Verse 2']);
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

  // Start again from bare lyrics, cut at line 3, copy/paste metadata via unified PillSheet
  await page.getByRole('button', { name: 'Start again', exact: true }).click();
  const again = page.getByRole('dialog', { name: 'Start again', exact: true });
  await again.getByRole('radio', { name: 'Clear all sections' }).check();
  await again.getByRole('button', { name: 'Clear all sections', exact: true }).click();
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
