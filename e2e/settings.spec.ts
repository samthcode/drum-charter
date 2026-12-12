import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { SETTINGS_INDEX, SETTINGS_PAGES } from '../src/lib/settings-catalogue';

test('Settings drills into pages, saves and switches presets, and searches to a setting', async ({
  page,
}) => {
  await page.goto('/settings');
  await page.getByRole('link', { name: /^Click / }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Click' })).toBeVisible();
  const rim = page.getByRole('button', { name: 'Rim', exact: true });
  await rim.click();
  await expect(rim).toHaveAttribute('aria-pressed', 'true');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole('link', { name: 'Back to Settings', exact: true }).click();
  await expect(page.getByRole('link', { name: /^Click Rim · 75%/ })).toBeVisible();

  // A preset keeps only the pages it was saved with.
  await page.getByRole('button', { name: 'Save as preset', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Save as preset', exact: true });
  await sheet.getByRole('textbox', { name: 'Name', exact: true }).fill('Quiet room');
  await sheet.getByRole('checkbox', { name: /^Sheet/ }).uncheck();
  await expect(sheet.getByText('3 of 6 pages', { exact: true })).toBeVisible();
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  const editPreset = page.getByRole('button', { name: 'Edit preset Quiet room', exact: true });
  await expect(editPreset).toBeVisible();

  const trueBlack = page.getByRole('switch', { name: 'True black', exact: true });
  await trueBlack.click();
  await expect(page.getByText('Custom', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Use Quiet room', exact: true }).click();
  await expect(trueBlack).toHaveAttribute('aria-checked', 'false');
  await expect(editPreset).toBeVisible();
  // Changing a setting it holds marks it edited; saving keeps the change in the preset.
  await trueBlack.click();
  // The edited state outlasts a visit to another Settings page.
  await page.getByRole('link', { name: /^Colours / }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Colours' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to Settings', exact: true }).click();
  await page
    .getByRole('button', { name: 'Update preset Quiet room with these settings', exact: true })
    .click();
  await page
    .getByRole('dialog', { name: 'Edit preset', exact: true })
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  await expect(editPreset).toBeVisible();
  await expect(trueBlack).toHaveAttribute('aria-checked', 'true');

  // Resetting settings keeps presets.
  await page.getByRole('button', { name: 'Reset settings', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Reset settings?', exact: true })
    .getByRole('button', { name: 'Reset', exact: true })
    .click();
  await expect(page.getByRole('link', { name: /^Click Woodblock/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use Quiet room', exact: true })).toBeVisible();

  const search = page.getByRole('searchbox', { name: 'Search settings', exact: true });
  await search.fill('pedal');
  await page.getByRole('link', { name: /^Pedals and keys/ }).click();
  await expect(page).toHaveURL(/\/settings\/gig$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Gig' })).toBeVisible();
  await expect(search).toHaveValue('');
});

test('the last applied preset shows as edited while another preset still matches', async ({
  page,
}) => {
  await page.goto('/settings');
  for (const [name, keep] of [
    ['Big text', 'Sheet'],
    ['Loud', 'Click'],
  ]) {
    await page.getByRole('button', { name: /^Save as (a new )?preset$/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Save as preset', exact: true });
    await sheet.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
    for (const group of ['Sheet', 'Colours', 'Click', 'Gig'])
      if (group !== keep)
        await sheet.getByRole('checkbox', { name: new RegExp(`^${group}`) }).uncheck();
    await sheet.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(sheet).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'Use Loud, in use', exact: true }).click();
  await page.getByRole('button', { name: 'Use Big text, in use', exact: true }).click();
  await page.getByRole('slider', { name: 'Text size', exact: true }).press('ArrowRight');
  await expect(
    page.getByRole('button', { name: 'Update preset Big text with these settings', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use Loud, in use', exact: true })).toBeVisible();
});

test('deleting the last preset leaves focus on Save as preset', async ({ page }) => {
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Save as preset', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Save as preset', exact: true });
  await sheet.getByRole('textbox', { name: 'Name', exact: true }).fill('Solo');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  // Closing over the saved list never calls the new preset a duplicate of itself.
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit preset Solo', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Edit preset', exact: true })
    .getByRole('button', { name: 'Delete Solo', exact: true })
    .click();
  await expect(page.getByRole('button', { name: 'Save as preset', exact: true })).toBeFocused();
});

test('every searchable setting has a row on its page', async ({ page }) => {
  for (const { id: pageId } of SETTINGS_PAGES) {
    await page.goto(`/settings/${pageId}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    for (const entry of SETTINGS_INDEX.filter((item) => item.page === pageId)) {
      const row = page.locator(`#setting-${entry.id}`);
      const target = entry.parent ? row.or(page.locator(`#setting-${entry.parent}`)) : row;
      await expect(target.first(), entry.id).toBeAttached();
    }
  }
});

test('tapping the sample opens the setting behind that part and flashes it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/settings');
  await page.locator('.settings-specimen .timeline-section').first().click();
  await expect(page).toHaveURL(/\/settings\/colours/);
  await expect(page.locator('#setting-palette')).toHaveAttribute('data-flash', 'true');
  await expect(page).toHaveURL(/\/settings\/colours$/);
});

test('a missing chart sends Import to the restore button', async ({ page }) => {
  await page.goto('/charts/missing-chart/edit');
  // By keyboard, the restore button takes focus; a tap only flashes its row.
  await page.getByRole('link', { name: 'Import project' }).press('Enter');
  await expect(page).toHaveURL(/\/settings\/backup/);
  await expect(page.getByRole('button', { name: 'Restore from a backup' })).toBeFocused();
});

test('searching for a backup focuses Back up, not Restore', async ({ page }) => {
  await page.goto('/settings');
  const search = page.getByRole('searchbox', { name: 'Search settings', exact: true });
  await search.fill('back up');
  await search.press('Enter');
  await expect(page).toHaveURL(/\/settings\/backup/);
  await expect(page.getByRole('button', { name: 'Back up library' })).toBeFocused();

  // A keyboard jump lands on the chosen option, not the first one in the row.
  await page.goto('/settings/click');
  await page.getByRole('button', { name: 'Rim', exact: true }).click();
  await page.getByRole('link', { name: 'Back to Settings', exact: true }).click();
  await search.fill('click sound');
  await search.press('Enter');
  await expect(page.getByRole('button', { name: 'Rim', exact: true })).toBeFocused();
});

test('preset dots are one tab stop that arrow keys move along', async ({ page }) => {
  await page.goto('/settings');
  await page.evaluate(() => {
    const presets = ['Quiet', 'Loud', 'Rim'].map((name, index) => ({
      id: `p${index}`,
      name,
      groups: ['click'],
      values: { clickVolume: 20 + index * 30 },
    }));
    localStorage.setItem('drumcharter:prefs:v1', JSON.stringify({ presets }));
  });
  await page.reload();
  const dots = page.getByRole('toolbar', { name: 'Presets' }).getByRole('button');
  await expect(dots).toHaveCount(3);
  await dots.first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(dots.nth(1)).toBeFocused();
  await page.keyboard.press('End');
  await expect(dots.nth(2)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(dots.first()).toBeFocused();
  // One Tab leaves the dots for the first quick tile.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('slider', { name: 'Text size' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Edit preset Loud', exact: true })).toBeVisible();
});
