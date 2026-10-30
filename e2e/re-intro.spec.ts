import { expect, test, type Page } from '@playwright/test';

async function saved(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
}

test('re-intros can be added, numbered, changed, saved, reloaded, and exported', async ({
  page,
}) => {
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Return to the opening groove');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await page.getByLabel('New section type').selectOption({ label: 'Re-Intro' });
  await page
    .locator('.add-section')
    .getByRole('button', { name: 'Add section', exact: true })
    .click();
  await expect(page.locator('.section-details h2')).toHaveText('Re-Intro');
  await expect(page.getByLabel('Section type', { exact: true })).toHaveValue('re-intro');
  await page
    .locator('.add-section')
    .getByRole('button', { name: 'Add section', exact: true })
    .click();
  await expect(page.locator('.arrangement-item strong')).toHaveText(['Re-Intro 1', 'Re-Intro 2']);
  await page.getByLabel('Section type', { exact: true }).selectOption('intro');
  await expect(page.locator('.arrangement-item strong')).toHaveText(['Re-Intro', 'Intro']);
  await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
  await expect(page.locator('.arrangement-item strong')).toHaveText(['Re-Intro 1', 'Re-Intro 2']);
  await page.getByRole('button', { name: 'Save version', exact: true }).click();
  await saved(page);
  await page.reload();
  await expect(page.locator('.arrangement-item strong')).toHaveText(['Re-Intro 1', 'Re-Intro 2']);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByLabel('Section type', { exact: true })).toHaveValue('re-intro');
  await page.getByRole('link', { name: 'Preview / Export' }).click();
  await expect(page.locator('.export-preview .section-heading h2')).toHaveText([
    'Re-Intro 1',
    'Re-Intro 2',
  ]);
  const versionId = await page
    .getByLabel('Content version')
    .locator('option')
    .nth(1)
    .getAttribute('value');
  await page.getByLabel('Content version').selectOption(versionId!);
  await expect(page.locator('.export-preview .section-heading h2')).toHaveText([
    'Re-Intro 1',
    'Re-Intro 2',
  ]);
});

test('explicit re-intro headings are recognized by structure review and remain editable', async ({
  page,
}) => {
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Explicit re-intro');
  await page
    .getByLabel('Lyrics or outline (optional)')
    .fill(
      '[Intro]\n[Verse]\nOpening words\nAnother line\n[Re-intro]\n[Chorus]\nThe hook returns\n[Outro]',
    );
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.locator('.slice-block')).toHaveCount(5);
  await expect(page.getByLabel('Section 3 type', { exact: true })).toHaveValue('re-intro');
  await expect(page.locator('.slice-block').nth(2).locator('.slice-title strong')).toHaveText(
    'Re-Intro',
  );
  await page.getByLabel('Section 3 type', { exact: true }).selectOption('interlude');
  await page.getByLabel('Section 3 type', { exact: true }).selectOption({ label: 'Re-Intro' });
  await page.getByRole('button', { name: 'Use these sections', exact: true }).click();
  await expect(page.locator('.arrangement-item strong')).toHaveText([
    'Intro',
    'Verse 1',
    'Re-Intro',
    'Chorus 1',
    'Outro',
  ]);
  await saved(page);
  await page.reload();
  await page.locator('.arrangement-item').nth(2).click();
  await expect(page.getByLabel('Section type', { exact: true })).toHaveValue('re-intro');
});
