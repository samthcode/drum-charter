import { expect, test } from '@playwright/test';

test('inline section editing and docked preview coexist, with selectable lyric cues and optional musical overrides', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/');
  await page.getByRole('button', { name: /Explore an original demo/ }).click();
  await page.getByRole('button', { name: 'Live preview', exact: true }).click();
  await page.locator('.arrangement-item.role-verse').first().click();
  const inspector = page.getByRole('region', { name: 'Section inspector' });
  const preview = page.locator('.docked-preview');
  await expect(inspector).toBeVisible();
  await expect(preview).toBeVisible();
  await expect(
    page.locator('.roadmap-row.selected .inline-inspector-slot .section-details'),
  ).toHaveCount(1);
  const row = await page.locator('.roadmap-row.selected > .arrangement-item').boundingBox();
  const edit = await inspector.boundingBox();
  const dock = await preview.boundingBox();
  expect(edit!.y).toBeGreaterThan(row!.y + row!.height);
  expect(edit!.x + edit!.width).toBeLessThanOrEqual(dock!.x);
  const cues = inspector.getByRole('group', { name: 'Lyrics visible in preview' });
  const first = cues.getByRole('button', {
    name: 'The streetlights count the miles behind',
    exact: true,
  });
  const second = cues.getByRole('button', { name: 'A little rhythm on my mind', exact: true });
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect(second).toHaveAttribute('aria-pressed', 'false');
  await second.click();
  await expect(preview.locator('.paper-section').first().locator('.paper-lyrics p')).toHaveText([
    'The streetlights count the miles behind',
    'A little rhythm on my mind',
  ]);
  await first.click();
  await expect(preview.locator('.paper-section').first().locator('.paper-lyrics p')).toHaveText([
    'A little rhythm on my mind',
  ]);
  await page.screenshot({ path: test.info().outputPath('after-inline-editor-preview.png') });
  await second.click();
  await expect(preview.locator('.paper-section').first().locator('.paper-lyrics p')).toHaveCount(0);
  await expect(page.locator('.roadmap-row.selected .roadmap-lyric')).toHaveText('—');
  await cues.getByRole('button', { name: 'All lines', exact: true }).click();
  await expect(preview.locator('.paper-section').first().locator('.paper-lyrics p')).toHaveCount(4);
  const bpm = inspector.getByLabel('Section BPM', { exact: false });
  await expect(bpm).toBeHidden();
  await inspector.locator('.musical-overrides > summary').click();
  await expect(bpm).toBeVisible();
  await bpm.fill('113');
  await expect(preview.locator('.paper-section').first()).toContainText('113 BPM');
  await page.getByRole('status').filter({ hasText: 'Saved on this device' }).waitFor();
  await page.reload();
  await page.locator('.arrangement-item.role-verse').first().click();
  await expect(page.locator('.lyric-line-toggle[aria-pressed="true"]')).toHaveCount(4);
});
