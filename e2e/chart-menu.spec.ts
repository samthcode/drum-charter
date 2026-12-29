import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { openChart } from './chart-fixture';
import { openMenu, pickStartAgain, pillAtRest, seeWhatIsThere, sideways } from './pill-helpers';

test.use({ viewport: { width: 360, height: 780 } });

const names = '.timeline-reading .timeline-section';

test('the menu keeps the essentials first and its submenus one Back away', async ({ page }) => {
  await openChart(page, false);
  const menu = await openMenu(page);
  for (const name of [/^Edit lyrics/, /^Chart notes/, /^Time signature/, /^Share/, /^Print/])
    await expect(menu.getByRole('button', { name })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Delete arrangement' })).toHaveCount(0);
  // Nothing has been changed yet.
  await expect(menu.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  expect(await sideways(page)).toEqual([0]);

  const song = menu.getByRole('button', { name: 'Song and audio', exact: true });
  await song.click();
  await expect(menu.getByRole('button', { name: 'Delete arrangement' })).toBeVisible();
  await seeWhatIsThere(page);
  expect(await sideways(page)).toEqual([0]);
  await menu.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(song).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
});

test('an empty chart offers lyrics to add, and nothing to start again from', async ({ page }) => {
  await openChart(page, false, (chart) => {
    chart.source = { ...chart.source, raw: '', lines: [], timing: undefined };
    chart.content.sections = [];
  });
  const menu = await openMenu(page);
  await expect(menu.getByRole('button', { name: 'Add lyrics' })).toBeVisible();
  await expect(menu.getByRole('button', { name: /^(Check|Find) sections/ })).toHaveCount(0);
  await menu.getByRole('button', { name: 'Sections and lyrics', exact: true }).click();
  await expect(menu.getByRole('button', { name: /^Quick input/ })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Start again' })).toHaveCount(0);
});

test('Start again says what goes, clears the chart for good, and undoes in one step', async ({
  page,
}) => {
  await openChart(page, false, (chart) => {
    chart.content.sections[1].notes = 'Open hats';
    chart.content.pinnedLines = [0];
  });
  await expect(page.locator(names)).toHaveCount(3);
  const { sheet, ledger, confirm } = await pickStartAgain(page, 'Clear all sections');
  await expect(ledger).toContainText(
    /Keeps3 lyric lines, 100 BPMClears3 sections,.* 1 section note, 1 pin$/,
  );
  await pillAtRest(page);
  expect(await sideways(page)).toEqual([0]);
  expect((await new AxeBuilder({ page }).include('dialog[open]').analyze()).violations).toEqual([]);

  // Back returns to the submenu, with nothing changed.
  await sheet.getByRole('button', { name: 'Back', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'More chart actions', exact: true });
  const again = menu.getByRole('button', { name: 'Start again', exact: true });
  await expect(again).toBeFocused();
  await expect(page.locator(names)).toHaveCount(3);
  await seeWhatIsThere(page);
  await again.click();
  await sheet.getByRole('radio', { name: 'Clear all sections' }).check();
  await seeWhatIsThere(page);
  await confirm.click();

  // Find sections is Automatic, and must leave a chart cleared on purpose alone.
  const empty = page.getByRole('heading', { name: 'Start your chart', exact: true });
  await expect(empty).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeAttached();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator(names)).toHaveCount(3);

  await (await pickStartAgain(page, 'Clear all sections')).confirm.click();
  await expect(empty).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeAttached();
  await page.reload();
  await expect(empty).toBeVisible();
  const menuAfter = await openMenu(page);
  await expect(menuAfter.getByRole('button', { name: /^Find sections/ })).toBeVisible();
});

test('Cut offers the same choices, and finds the sections again', async ({ page }) => {
  const id = await openChart(page, false);
  await page.goto(`/charts/${id}/cut`);
  await page.getByRole('button', { name: 'Start again', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Start again', exact: true });
  await expect(sheet.getByRole('radio')).toHaveCount(3);
  await expect(sheet.getByRole('button', { name: 'Back', exact: true })).toHaveCount(0);
  await sheet.getByRole('radio', { name: 'Update estimates' }).press('ArrowDown');
  await sheet.getByRole('button', { name: 'Find sections again', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText('Found sections again')).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).last().click();
  await expect(page.getByRole('button', { name: /^Edit Verse 2 details/ })).toBeVisible();
});
