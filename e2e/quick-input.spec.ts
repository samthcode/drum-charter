import { expect, test } from '@playwright/test';
import { keyboardFixture, showKeyboard } from './keyboard-fixture';

test('quick input saves reviewed notes, cues and custom lyric pins with the arrangement', async ({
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
  await expect(page.getByRole('button', { name: 'Script', exact: true })).toHaveCount(0);
  await script.fill(
    'intro 8 some notes\nchorus 8\nbridge; 4; floor tom | hold, then stop\noutro, 8',
  );
  await showKeyboard(page, 520, 40);
  await page.getByRole('button', { name: 'Review sections', exact: true }).click();
  await showKeyboard(page, null);
  await expect(page.getByRole('heading', { name: 'Intro', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Script', exact: true })).toBeVisible();
  await page.getByLabel('Bar count or expression').fill('4 + 4');
  await page.getByRole('button', { name: 'Save & next' }).click();

  await page.getByRole('button', { name: '16', exact: true }).click();
  await page.getByLabel('Section notes').fill('Open hats');
  await page.getByLabel('Cue after section').fill('Watch the cutoff');
  await page.getByLabel('Custom lyrics', { exact: true }).fill('Sing it back');
  await page.getByRole('button', { name: 'Pin custom lyrics' }).click();
  await expect(page.getByRole('button', { name: 'Sing it back' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Pin custom lyrics' }).scrollIntoViewIfNeeded();
  const saveNext = page.getByRole('button', { name: 'Save & next', exact: true });
  await expect(saveNext).toBeInViewport();
  await showKeyboard(page, 520, 40);
  await saveNext.click({ trial: true });
  await showKeyboard(page, null);
  await page.getByRole('button', { name: 'Script', exact: true }).click();
  await expect(script).toHaveValue(/chorus 16 Open hats/);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.locator('.timeline-row')).toHaveCount(5);
  await expect(page.getByText('Watch the cutoff', { exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'Quick input' }).click();
  const savedScript = await script.inputValue();
  await script.fill('');
  await script.fill(savedScript.replace('Open hats', 'Ride cymbal'));
  await page.getByRole('button', { name: 'Review sections' }).click();
  await page.getByRole('button', { name: 'Save & next' }).click();
  await expect(page.getByLabel('Cue after section')).toHaveValue('Watch the cutoff');
  await expect(page.getByRole('button', { name: 'Sing it back' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('catalog quick input can clear the guess and match repeated sections to the source', async ({
  page,
}) => {
  const lyrics =
    '[Verse]\nFirst verse line\n[Chorus]\nFirst chorus line\n[Verse]\nSecond verse line\n[Chorus]\nSecond chorus line';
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
    .getByRole('searchbox', { name: /Search (?:a song to chart|setlists, songs and more)/ })
    .fill('Quick song');
  await page.getByRole('button', { name: /Quick song.*Test Artist/ }).click();
  await page.getByRole('link', { name: 'Quick input' }).click();
  await expect(page.getByText('4 detected sections')).toBeVisible();
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByRole('button', { name: 'Restore detected sections' }).click();
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByLabel('Arrangement script').fill('chorus 8\nchorus 16');
  await page.getByRole('button', { name: 'Review sections' }).click();
  await expect(page.getByRole('button', { name: /First chorus line.*Best match/ })).toBeVisible();
  await page.getByRole('button', { name: 'Save & next' }).click();
  const line = page.getByRole('button', { name: /Second chorus line.*Best match/ });
  await line.click();
  await expect(line).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.locator('.timeline-row')).toHaveCount(2);
  await page.getByRole('tab', { name: 'Lyrics', exact: true }).click();
  await expect(page.getByText('First verse line', { exact: true })).toBeVisible();
});

test('set script highlights as you type and stays in sync through review and reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByLabel('Song name').fill('Dance rehearsal');
  await page.getByRole('button', { name: 'Quick input', exact: true }).click();
  const script = page.getByLabel('Arrangement script');
  await script.pressSequentially('intro');
  await expect(page.locator('[aria-hidden="true"] [data-part="role"]')).toHaveText('intro');
  const longScript = Array.from(
    { length: 16 },
    (_, index) => `verse - 8 - ${index + 1} cross-stick | keep it quiet, wait for the handoff`,
  ).join('\n');
  await script.fill(longScript);
  await script.press('Control+Home');
  const highlight = page.locator('[aria-hidden="true"] [data-part="notes"]').last();
  await expect(highlight).not.toBeInViewport();
  await script.press('Control+End');
  await script.pressSequentially(' - cut');
  await expect(highlight).toHaveText('16 cross-stick | keep it quiet, wait for the handoff - cut');
  await expect(highlight).toBeInViewport();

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
  await page.getByRole('button', { name: 'Review sections' }).click();
  await expect(page.getByLabel('Section notes')).toHaveValue('clean guitar; watch, then | hit');
  await page.getByRole('button', { name: 'Save & next' }).click();
  await expect(page.getByLabel('Bar count or expression')).toHaveValue('16');
  const barPicker = page.getByRole('group', { name: 'Bars', exact: true });
  await barPicker.getByRole('button', { name: '24', exact: true }).click();
  await expect(barPicker.getByLabel('Bar count or expression')).toHaveValue('24');
  await page.getByLabel('Section notes').fill('Cross-stick | stay back; wait, then build');
  await page.getByRole('button', { name: 'Script', exact: true }).click();
  const updated = body.replace(
    'verse, 16, rim; closed hats',
    'verse, 24, Cross-stick | stay back; wait, then build',
  );
  await expect(script).toHaveValue(updated);

  await script.fill(updated.replace('chorus - 8 -', 'chorus - 12 -'));
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.locator('.timeline-row')).toHaveCount(3);
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'Quick input' }).click();
  await expect(script).toHaveValue(updated.replace('chorus - 8 -', 'chorus - 12 -'));
  const arrangement = page.getByRole('region', { name: 'All sections' });
  const row = arrangement.getByRole('button', { name: 'Edit Chorus 1', exact: true });
  await row.click();
  await expect(page.getByLabel('Bar count or expression')).toHaveValue('12');
});
