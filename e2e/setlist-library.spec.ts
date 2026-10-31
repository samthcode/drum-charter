import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('setlist library filters, backs up, deletes and restores without changing pinned charts', async ({
  page,
}) => {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/');
  await page.getByRole('button', { name: /Explore an original demo/ }).click();
  await page.getByRole('button', { name: 'Save version', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto('/setlists');
  await page.getByRole('button', { name: 'New setlist' }).click();
  await page.getByLabel('Setlist name').fill('Friday rehearsal');
  await page.getByRole('button', { name: 'Create setlist' }).click();
  await expect(page.getByRole('heading', { name: 'Friday rehearsal' })).toBeVisible();
  await page.getByRole('button', { name: 'Add chart', exact: true }).click();
  await page.getByRole('button', { name: 'Add v1', exact: true }).click();
  await expect(page.locator('.setlist-entry')).toContainText('Northbound');
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto('/setlists');
  const filter = page.getByLabel('Filter setlists');
  await filter.fill('not here');
  await expect(page.getByRole('heading', { name: 'No setlists match that filter' })).toBeVisible();
  await filter.fill('Friday');
  const trigger = page.getByRole('button', { name: 'Delete setlist Friday rehearsal' });
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    const result = await new AxeBuilder({ page })
      .exclude('nextjs-portal')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(result.violations).toEqual([]);
  }
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Delete setlist?' });
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download setlist backup' }).click();
  const backup = await (await download).path();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await dialog.getByRole('button', { name: 'Delete setlist', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Setlist deleted' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Setlists', exact: true })).toBeFocused();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('table', { name: 'Saved songs and charts' })).toContainText(
    'Northbound',
  );
  await page.goto('/settings');
  await page.locator('input[type=file]').setInputFiles(backup!);
  await page.getByRole('button', { name: 'Import safely' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto('/setlists');
  await page.getByRole('link', { name: /Friday rehearsal/ }).click();
  await expect(page.locator('.setlist-entry')).toContainText('Northbound');
  await expect(page.locator('.setlist-entry')).toContainText('pinned v1');
});
