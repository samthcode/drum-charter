import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('library desk shows real chart data and keeps empty and filtered states usable', async ({
  page,
}) => {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'No songs yet' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Explore an original demo/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Recently edited' })).toHaveCount(0);
  await page.getByRole('button', { name: /Explore an original demo/ }).click();
  await expect(page).toHaveURL(/\/charts\/[^/]+\/edit/);
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto('/');
  const recent = page.getByRole('region', { name: 'Northbound' });
  await expect(recent).toContainText('Recently edited');
  await expect(recent).toContainText('Rehearsal roadmap');
  await expect(recent).toContainText('112 BPM');
  await expect(recent).toContainText('4/4');
  await expect(
    recent.getByRole('list', { name: /Chart sections/ }).getByRole('listitem'),
  ).toHaveCount(8);
  await expect(recent).toContainText('Verse 1');
  await expect(recent).toContainText('8 bars');
  const sections = recent.getByRole('list', { name: /Chart sections/ });
  await sections.focus();
  await expect(sections).toBeFocused();
  expect(await sections.evaluate((element) => getComputedStyle(element).outlineStyle)).not.toBe(
    'none',
  );
  await page.getByLabel('Filter your library').fill('no match');
  await expect(page.getByRole('heading', { name: 'No songs match that filter' })).toBeVisible();
  await page.getByLabel('Filter your library').fill('');
  await recent.getByRole('link', { name: 'Open chart' }).click();
  await expect(page).toHaveURL(/\/charts\/[^/]+\/edit/);
});

test('new blank chart does not imply an arrangement or tempo', async ({ page }) => {
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('A blank chart');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page).toHaveURL(/\/charts\/[^/]+\/edit/);
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto('/');
  const recent = page.getByRole('region', { name: 'A blank chart' });
  await expect(recent).toContainText('Tempo');
  await expect(recent).toContainText('Not set');
  await expect(recent).toContainText('No sections yet');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
  const accessibility = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(accessibility.violations).toEqual([]);
});
