import { expect, type Page } from '@playwright/test';

/** Start a fresh isolated draft and explicitly replace the chart for editing tests. */
export async function replaceWithRawSlices(page: Page, cuts: number[] = []) {
  await page.getByRole('button', { name: 'Slice original lyrics', exact: true }).click();
  const draft = page.getByRole('dialog', { name: 'Slice original lyrics', exact: true });
  await expect(draft.getByRole('status')).toHaveText('1 section');
  for (const line of cuts)
    await draft.getByRole('button', { name: `Cut after lyric line ${line}`, exact: true }).click();
  await draft.getByRole('button', { name: 'Replace current sections', exact: true }).click();
}

export const performanceNotesButton = (page: Page) =>
  page.getByRole('button', { name: /^Edit performance notes:/ });

export async function setPerformanceNotes(page: Page, notes: string) {
  await performanceNotesButton(page).click();
  const dialog = page.getByRole('dialog', { name: 'Performance notes', exact: true });
  await dialog.getByRole('textbox', { name: 'Performance notes', exact: true }).fill(notes);
  await dialog.getByRole('button', { name: 'Save notes', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

export async function readPerformanceNotes(page: Page) {
  await performanceNotesButton(page).click();
  const dialog = page.getByRole('dialog', { name: 'Performance notes', exact: true });
  const notes = await dialog
    .getByRole('textbox', { name: 'Performance notes', exact: true })
    .inputValue();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  return notes;
}
