import { expect, type Page } from '@playwright/test';

/** Open Chart Sheet's More PillSheet and click an action button inside it. */
export async function moreAction(page: Page, name: string | RegExp) {
  await page.getByRole('button', { name: 'More chart actions', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'More chart actions', exact: true });
  await dialog
    .getByRole('button', typeof name === 'string' ? { name, exact: true } : { name })
    .click();
}

/** Switch Chart Sheet view via the Shape-shifter View pill (or Edit mode's direct toggle). */
export async function switchSheetView(page: Page, target: 'Chart' | 'Lyrics' | 'Both') {
  const editToggle = page.getByRole('button', { name: new RegExp(`Switch to ${target}$`) });
  const viewTrigger = page.getByRole('button', { name: /Change view$/ });
  const group = page.getByRole('group', { name: 'Song view', exact: true });
  await expect(viewTrigger.or(editToggle).or(group)).toBeVisible();
  if (await editToggle.isVisible()) {
    await editToggle.click();
    return;
  }
  if (await viewTrigger.isVisible()) {
    await viewTrigger.click();
  }
  await group.getByRole('button', { name: target, exact: true }).click();
  const inFocus = await page
    .getByRole('button', { name: 'Exit focus view', exact: true })
    .isVisible();
  if (!inFocus) {
    await expect(viewTrigger).toBeVisible();
  }
}

/** Assert the Chart Sheet pill currently displays the expected view. */
export async function expectSheetView(page: Page, expected: 'Chart' | 'Lyrics' | 'Both') {
  await expect(
    page.getByRole('button', { name: `View ${expected} — Change view`, exact: true }),
  ).toBeVisible();
}

/** Open the inline Search panel on Songs, Setlists, Chart, or Settings and return the searchbox. */
export async function openPillSearch(page: Page) {
  const searchbox = page.getByRole('searchbox', {
    name: 'Search songs, setlists or create',
    exact: true,
  });
  const trigger = page.getByRole('button', {
    name: /^(Search songs|Search songs or setlists|Library Find song|Find song)/,
  });
  await expect(searchbox.or(trigger.first())).toBeVisible();
  if (!(await searchbox.isVisible())) {
    await trigger.first().click();
  }
  await expect(searchbox).toBeVisible();
  return searchbox;
}
