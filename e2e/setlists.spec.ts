import { expect, test, type Page } from '@playwright/test';
import { setlistFixture } from './setlist-fixture';

async function importSetlist(page: Page) {
  const fixture = setlistFixture();
  await page.goto('/settings');
  await page.locator('input[type=file]').setInputFiles({
    name: 'legacy-v1.json',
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
  await page.getByRole('button', { name: 'Import safely' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto(`/setlists/${fixture.setlist.id}`);
  return fixture;
}

test('a v1 setlist opens live songs, switches views and navigates through lyrics-only and chart-only songs', async ({
  page,
}) => {
  const { setlist } = await importSetlist(page);
  await page.getByRole('link', { name: 'Start set' }).click();
  await expect(page.getByRole('heading', { name: 'Northbound', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Previous song' })).toBeDisabled();
  await page.getByRole('button', { name: 'Change view', exact: true }).click();
  const dock = await page.locator('.gig-dock').elementHandle();
  await page.getByRole('button', { name: 'Lyrics', exact: true }).click();
  await expect(page.locator('.sheet-page')).toHaveAttribute('data-view', 'lyrics');
  expect(
    await page.locator('.gig-dock').evaluate((element, previous) => element === previous, dock),
  ).toBe(true);
  await expect(page.locator('.lyric-sheet')).toContainText(
    'The streetlights count the miles behind',
  );
  await page.getByRole('button', { name: 'Next song: Paper Satellites' }).click();
  await expect(page.locator('.lyric-sheet')).toContainText('Lanterns over empty streets');
  await expect(
    page.getByRole('button', { name: 'Chart unavailable for this song' }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Previous song' }).click();
  await expect(page.locator('.lyric-sheet')).toContainText(
    'The streetlights count the miles behind',
  );
  await page.getByRole('button', { name: 'Next song: Paper Satellites' }).click();
  await page.getByRole('button', { name: 'Next song: Afterglow' }).click();
  await expect(page.locator('.timeline')).toContainText('Open hats');
  await expect(
    page.getByRole('button', { name: 'Lyrics unavailable for this song' }),
  ).toBeDisabled();
  await expect(page.getByRole('button', { name: 'End of set' })).toBeDisabled();
  await page.goto(`/setlists/${setlist.id}`);
  await page.getByRole('button', { name: 'Reorder', exact: true }).click();
  await page.getByRole('button', { name: 'Move song 1 down' }).click();
  await expect(page.locator('.running-song').first()).toContainText('Paper Satellites');
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.running-song').first()).toContainText('Paper Satellites');
  await expect(page.locator('.running-song').first()).toContainText('Acoustic interlude');
});

test('arrangement edits flow into gig view and print, and drag reordering persists', async ({
  page,
}) => {
  const { first, setlist } = await importSetlist(page);
  await page.goto(`/charts/${first.chart.id}/edit`);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Original note', exact: true }).click();
  await page.getByRole('textbox', { name: 'Notes', exact: true }).fill('New live ending');
  await page.getByRole('button', { name: 'Finish editing', exact: true }).click();
  await expect(page.locator('.timeline')).toContainText('New live ending');
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto(`/setlists/${setlist.id}`);
  await page.getByRole('link', { name: 'Start set' }).click();
  await expect(page.locator('.timeline')).toContainText('New live ending');
  await page.goto(`/setlists/${setlist.id}`);
  await page.getByRole('button', { name: 'Print / Export', exact: true }).click();
  await expect(page.locator('.setlist-print')).toContainText('New live ending');
  await expect(page.locator('.setlist-print')).toContainText('Lanterns over empty streets');
  await page.getByRole('button', { name: 'Back to songs' }).click();
  const handle = page.getByRole('button', { name: 'Reorder Northbound' });
  const target = page.getByRole('button', { name: 'Reorder Afterglow' });
  const start = await handle.boundingBox();
  const end = await target.boundingBox();
  if (!start || !end) throw new Error('Drag controls are unavailable');
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator('.running-song').last()).toContainText('Northbound');
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.running-song').last()).toContainText('Northbound');
});
