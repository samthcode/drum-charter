import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';

async function demo(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /Explore an original demo/ }).click();
  await expect(page.locator('.editor-title-row h1')).toHaveText('Northbound');
}
async function saved(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
}
async function confirmEditorDeletion(page: Page) {
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete chart', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete chart?' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('editor deletion can be cancelled, backed up, persisted, and restored', async ({ page }) => {
  await demo(page);
  const chartUrl = page.url();
  let dialog = await confirmEditorDeletion(page);
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'More chart actions' })).toBeFocused();
  await expect(page).toHaveURL(chartUrl);
  dialog = await confirmEditorDeletion(page);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  dialog = await confirmEditorDeletion(page);
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download project backup' }).click();
  const backup = await (await download).path();
  expect(backup).not.toBeNull();
  await expect(dialog).toBeVisible(); // Downloading is not consent to delete.
  await dialog.getByRole('button', { name: 'Delete chart', exact: true }).click();
  await expect(page).toHaveURL('/');
  await expect(page.locator('.song-row')).toContainText('Northbound');
  await expect(page.locator('.chart-links')).toContainText('No charts yet');
  await saved(page);
  await page.reload();
  await expect(page.locator('.chart-links')).toContainText('No charts yet');
  await page.goto(chartUrl);
  await expect(page.getByRole('heading', { name: 'Chart not found on this device' })).toBeVisible();
  await page.goto('/settings');
  await page.locator('input[type=file]').setInputFiles(backup!);
  await page.getByRole('button', { name: 'Import safely' }).click();
  await saved(page);
  await page.goto(chartUrl);
  await expect(page.locator('.editor-title-row h1')).toHaveText('Northbound');
  await expect(page.locator('.arrangement-list > li')).toHaveCount(8);
});

test('library deletion targets one variant, has an accessible mobile confirmation, and restores focus', async ({
  page,
}) => {
  await demo(page);
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'Duplicate chart', exact: true }).click();
  await expect(page.getByRole('button', { name: /Edit chart variant name/ })).toHaveAccessibleName(
    /Rehearsal roadmap \(copy\)/,
  );
  await saved(page);
  await page.goto('/');
  await page.setViewportSize({ width: 390, height: 844 });
  const trigger = page.getByRole('button', {
    name: 'Delete chart Rehearsal roadmap (copy) for Northbound',
    exact: true,
  });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Delete chart?' });
  await expect(dialog).toContainText('Rehearsal roadmap (copy)');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const theme of ['light', 'dark']) {
    await page.evaluate(
      (value) => document.documentElement.setAttribute('data-theme', value),
      theme,
    );
    const a11y = await new AxeBuilder({ page })
      .exclude('nextjs-portal')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(a11y.violations).toEqual([]);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(trigger).toBeFocused();
  await expect(page.locator('.chart-links a')).toHaveCount(2);
  await trigger.click();
  await dialog.getByRole('button', { name: 'Delete chart', exact: true }).click();
  await expect(page.locator('.chart-links a')).toHaveCount(1);
  await expect(page.locator('.chart-links a')).toHaveText('Rehearsal roadmap');
  await expect(page.getByLabel('Filter your library')).toBeFocused();
  await expect(page.getByRole('status').filter({ hasText: 'Chart deleted.' })).toBeVisible();
  await saved(page);
  await page.reload();
  await expect(page.locator('.chart-links a')).toHaveText('Rehearsal roadmap');
});

test('deleting the current chart opens the next sibling, wraps, and returns to the library after the last', async ({
  page,
}) => {
  await demo(page);
  await expect(page).toHaveURL(/\/charts\/[\w-]+\/edit$/);
  const original = page.url();
  await page.getByRole('button', { name: 'New chart for this song', exact: true }).click();
  await expect(page).not.toHaveURL(original);
  const middle = page.url();
  await expect(page.getByLabel('BPM', { exact: true })).toHaveValue('');
  await page.getByRole('button', { name: 'New chart for this song', exact: true }).click();
  await expect(page).not.toHaveURL(middle);
  const first = page.url();
  await saved(page);
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Keep another song');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.locator('.editor-title-row h1')).toHaveText('Keep another song');
  await saved(page);
  await page.goto(middle);
  let dialog = await confirmEditorDeletion(page);
  await dialog.getByRole('button', { name: 'Delete chart', exact: true }).click();
  await expect(page).toHaveURL(first);
  await expect(page.getByLabel('BPM', { exact: true })).toHaveValue('');
  dialog = await confirmEditorDeletion(page);
  await dialog.getByRole('button', { name: 'Delete chart', exact: true }).click();
  await expect(page).toHaveURL(original);
  await expect(page.getByRole('button', { name: 'Chart', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Edit chart variant name/ })).toHaveCSS(
    'justify-content',
    'flex-start',
  );
  dialog = await confirmEditorDeletion(page);
  await dialog.getByRole('button', { name: 'Delete chart', exact: true }).click();
  await expect(page).toHaveURL('/');
  await saved(page);
  await page.reload();
  const song = page.locator('.song-row').filter({ hasText: 'Northbound' });
  await expect(song).toContainText('No charts yet');
  await expect(
    page.locator('.song-row').filter({ hasText: 'Keep another song' }).locator('.chart-links a'),
  ).toHaveCount(1);
});

test('removing a song confirms all variants, keeps other songs, and allows backup restoration', async ({
  page,
}) => {
  await demo(page);
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('menuitem', { name: 'Duplicate chart', exact: true }).click();
  await expect(page.getByRole('button', { name: /Edit chart variant name/ })).toHaveAccessibleName(
    /Rehearsal roadmap \(copy\)/,
  );
  await saved(page);
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Keep this song');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.locator('.editor-title-row h1')).toHaveText('Keep this song');
  await saved(page);
  await page.goto('/');
  const remove = page.getByRole('button', {
    name: 'Remove song Northbound from library',
    exact: true,
  });
  await remove.click();
  const dialog = page.getByRole('dialog', { name: 'Remove song?' });
  await expect(dialog).toContainText('all 2 of its chart variants');
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(remove).toBeFocused();
  await expect(page.locator('.song-row')).toHaveCount(2);
  await remove.click();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download library backup' }).click();
  const backup = await (await download).path();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Remove song', exact: true }).click();
  await expect(page.locator('.song-row')).toHaveCount(1);
  await expect(page.locator('.song-row')).toContainText('Keep this song');
  await expect(page.getByLabel('Filter your library')).toBeFocused();
  await saved(page);
  await page.reload();
  await expect(page.locator('.song-row')).toHaveCount(1);
  await page.goto('/settings');
  await page.locator('input[type=file]').setInputFiles(backup!);
  await page.getByRole('button', { name: 'Import safely' }).click();
  await saved(page);
  await page.goto('/');
  await expect(page.locator('.song-row')).toHaveCount(2);
  await expect(
    page.locator('.song-row').filter({ hasText: 'Northbound' }).locator('.chart-links a'),
  ).toHaveCount(2);
});

test('deleting a chart and its song preserves pinned setlist content and portable project exports', async ({
  page,
  browser,
}) => {
  await demo(page);
  const chartUrl = page.url();
  await page.getByRole('button', { name: 'Save version', exact: true }).click();
  await page.getByRole('link', { name: 'Setlists', exact: true }).click();
  await page.getByRole('button', { name: 'New setlist', exact: true }).click();
  await page.getByLabel('Setlist name', { exact: true }).fill('Keep this show');
  await page.getByRole('button', { name: 'Create setlist', exact: true }).click();
  await expect(page).toHaveURL(/\/setlists\/[\w-]+$/);
  const setlistUrl = page.url();
  await page.getByRole('button', { name: 'Add chart', exact: true }).click();
  await page.getByRole('button', { name: 'Add v1', exact: true }).click();
  await saved(page);
  await page.goto(chartUrl);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page
    .locator('.section-details')
    .getByLabel('Section notes', { exact: false })
    .fill('UNPINNED VERSION TO REMOVE');
  await page.getByRole('button', { name: 'Save version', exact: true }).click();
  const dialog = await confirmEditorDeletion(page);
  await expect(dialog).toContainText('used by 1 setlist will be kept');
  await dialog.getByRole('button', { name: 'Delete chart', exact: true }).click();
  await saved(page);
  await page
    .getByRole('button', { name: 'Remove song Northbound from library', exact: true })
    .click();
  const removeSong = page.getByRole('dialog', { name: 'Remove song?' });
  await expect(removeSong).toContainText('used by 1 setlist will be kept');
  await removeSong.getByRole('button', { name: 'Remove song', exact: true }).click();
  await expect(page.locator('.song-row')).toHaveCount(0);
  await saved(page);
  await page.goto(setlistUrl);
  await expect(page.locator('.setlist-entries')).toContainText('Northbound');
  await expect(page.getByRole('button', { name: /Newer version available/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Preview / Export', exact: true }).click();
  await expect(page.locator('.setlist-print')).toContainText(
    'Tight hats, light kick. Leave space.',
  );
  await expect(page.locator('.setlist-print')).not.toContainText('UNPINNED VERSION TO REMOVE');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const path = await (await download).path();
  const project = JSON.parse(await readFile(path!, 'utf8'));
  expect(project.library.charts).toEqual([]);
  expect(project.library.versions).toHaveLength(1);
  expect(project.library.versions[0].number).toBe(1);
  const fresh = await browser.newContext();
  try {
    const restored = await fresh.newPage();
    await restored.goto(new URL('/settings', page.url()).href);
    await restored.locator('input[type=file]').setInputFiles(path!);
    await restored.getByRole('button', { name: 'Import safely' }).click();
    await saved(restored);
    await restored.goto(setlistUrl);
    await restored.getByRole('button', { name: 'Preview / Export', exact: true }).click();
    await expect(restored.locator('.setlist-print')).toContainText(
      'Tight hats, light kick. Leave space.',
    );
    await expect(restored.getByRole('button', { name: 'Print / Save as PDF' })).toBeEnabled();
  } finally {
    await fresh.close();
  }
});
