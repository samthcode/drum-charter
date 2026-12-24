import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { newDrumSheet } from '../src/lib/drums';
import type { Library } from '../src/lib/model';
import { setlistFixture } from './setlist-fixture';

async function importLibrary(page: Page, library: Library) {
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'export-v1.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        format: 'drumcharter-project',
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        library,
      }),
    ),
  });
  await page.getByRole('button', { name: 'Import safely' }).click();
  await saved(page);
}
async function saved(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
}
const preview = (page: Page) => page.getByRole('group', { name: /^Page 1 of/ });

test('a look saves as a preset that can be renamed, made the default, deleted and restored', async ({
  page,
}) => {
  const fixture = setlistFixture();
  await importLibrary(page, fixture.library);
  await page.goto(`/charts/${fixture.first.chart.id}/export`);
  await page.getByRole('button', { name: /^Page & type/ }).click();
  await page.getByRole('button', { name: 'Legible', exact: true }).click();
  await page.getByRole('button', { name: 'All settings' }).click();
  await expect(page.getByText('· edited')).toBeVisible();

  await page.getByRole('button', { name: 'Save as new', exact: true }).click();
  const createDialog = page.getByRole('dialog');
  await expect(createDialog.getByLabel('Name')).toHaveValue('Stand copy');
  await createDialog.getByRole('button', { name: 'Save preset', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stand copy', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByText('· edited')).toHaveCount(0);

  await page.getByRole('button', { name: 'Manage preset Stand copy' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('switch', { name: /Use for new exports/ }).click();
  await sheet.getByLabel('Name').fill('Big room');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  const mine = page.getByRole('button', { name: 'Big room, default', exact: true });
  await expect(mine).toHaveAttribute('aria-pressed', 'true');

  // Duplicating a custom preset works too, even without unsaved edits.
  await page.getByRole('button', { name: 'Manage preset Big room' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Duplicate as custom preset/ })
    .click();
  const dupDialog = page.getByRole('dialog');
  await dupDialog.getByLabel('Name').fill('Big room alt');
  await dupDialog.getByRole('button', { name: 'Save preset', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Big room alt', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // Delete the duplicate from the saved presets list (closes the dialog so Undo is accessible).
  await mine.click();
  await page.getByRole('button', { name: 'Manage preset Big room' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Delete preset Big room alt', exact: true })
    .click();
  await expect(page.getByRole('button', { name: 'Big room alt', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Manage preset Big room' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Delete preset', exact: true })
    .click();
  await expect(mine).toHaveCount(0);
  // With no preset of its own chosen, Stand is the default again.
  await expect(page.getByRole('button', { name: 'Stand, default', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(mine).toHaveAttribute('aria-pressed', 'true');

  await saved(page);
  await page.reload();
  await expect(mine).toHaveAttribute('aria-pressed', 'true');
  // A chart that was never styled opens with the default preset.
  await page.goto(`/setlists/${fixture.setlist.id}/export`);
  await expect(mine).toHaveAttribute('aria-pressed', 'true');
});

for (const reducedMotion of ['no-preference', 'reduce'] as const)
  test(`a sheet reopens from a tap the moment it closes (motion: ${reducedMotion})`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion });
    const fixture = setlistFixture();
    await importLibrary(page, fixture.library);
    await page.goto(`/charts/${fixture.first.chart.id}/export`);
    const manage = page.getByRole('button', { name: /^Manage preset/ });
    await manage.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    // Tap as soon as the page can be tapped, before anything else can run.
    await manage.evaluate((button: HTMLElement) => {
      const open = document.querySelector('dialog[open]')!;
      new MutationObserver((_, observer) => {
        if (open.hasAttribute('open')) return;
        observer.disconnect();
        button.dataset.tapped = 'true';
        button.click();
      }).observe(open, { attributes: true });
    });
    await page.keyboard.press('Escape');
    await expect(manage).toHaveAttribute('data-tapped', 'true');
    await expect(dialog).toBeVisible();
  });

test(
  'on a phone the pages go by one at a time and the settings fold away',
  { tag: '@safari' },
  async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    const fixture = setlistFixture();
    await importLibrary(page, fixture.library);
    await page.goto(`/setlists/${fixture.setlist.id}/export`);
    const pager = page.getByRole('group', { name: 'Preview page' });
    const dot = (n: number) => pager.getByRole('button', { name: `Page ${n}`, exact: true });
    await expect(dot(1)).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('button', { name: 'Previous page' })).toBeHidden();
    await page.getByRole('button', { name: 'Next page' }).click();
    await expect(dot(2)).toHaveAttribute('aria-current', 'page');
    await dot(4).click();
    await expect(dot(4)).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('button', { name: 'Next page' })).toBeHidden();

    const compactPreset = page.getByRole('button', { name: 'Compact', exact: true });
    await page.getByRole('button', { name: 'Hide settings' }).click();
    await expect(compactPreset).toBeHidden();
    await page.getByRole('button', { name: 'Show settings' }).click();
    await expect(compactPreset).toBeVisible();
    // Tapping the page brings hidden settings back with the tapped element's controls.
    await page.getByRole('button', { name: 'Hide settings' }).click();
    await page
      .getByRole('group', { name: /^Page 4 of/ })
      .getByRole('button', { name: 'Title' })
      .click();
    await expect(page.getByRole('button', { name: 'Hide settings' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'All settings' })).toBeVisible();
  },
);

test('held sideways, the settings stay on screen for every format', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 375 });
  const fixture = setlistFixture();
  await importLibrary(page, fixture.library);
  await page.goto(`/charts/${fixture.first.chart.id}/export`);
  for (const format of [/^Text/, /^MD/, /^PDF/]) {
    await page.getByRole('button', { name: format }).click();
    await expect(page.getByRole('button', { name: 'Compact', exact: true })).toBeInViewport({
      ratio: 1,
    });
  }
});

test('tapping a section on the page edits it, for every section or only that one', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const fixture = setlistFixture();
  await importLibrary(page, fixture.library);
  await page.goto(`/charts/${fixture.first.chart.id}/export`);
  await expect(preview(page)).toContainText('Open hats');

  await page.getByRole('button', { name: 'Notes, Chorus 1', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Notes & cues' })).toBeVisible();
  await page
    .getByRole('group', { name: 'Apply to' })
    .getByRole('button', { name: 'Only Chorus 1' })
    .click();
  await page.getByRole('switch', { name: 'Notes', exact: true }).click();
  await expect(preview(page)).not.toContainText('Open hats');
  await expect(preview(page)).toContainText('Original note');

  await page.getByRole('button', { name: 'All settings' }).click();
  const exceptions = page.getByRole('region', { name: 'Section exceptions' });
  await expect(exceptions).toContainText('Chorus 1 · Notes: Hidden');
  await saved(page);
  await page.reload();
  await expect(preview(page)).not.toContainText('Open hats');

  await page.getByRole('button', { name: /^Remove exception: Chorus 1/ }).click();
  await expect(preview(page)).toContainText('Open hats');
  await expect(exceptions).toHaveCount(0);
});

test('Markdown shows the real output and copies it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const fixture = setlistFixture();
  await importLibrary(page, fixture.library);
  await page.goto(`/charts/${fixture.first.chart.id}/export`);
  await page.getByRole('button', { name: 'MD, Markdown', exact: true }).click();
  const output = page.getByLabel('Markdown output');
  await expect(output).toContainText('# Northbound');
  await expect(output).toContainText('Open hats');
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(page.getByText('Markdown copied')).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('# Northbound');
  expect(copied).toContain('Open hats');
});

test(
  'Save PDF downloads the pages as previewed, named after the song',
  { tag: '@safari' },
  async ({ page }) => {
    const fixture = setlistFixture();
    await importLibrary(page, fixture.library);
    await page.goto(`/charts/${fixture.first.chart.id}/export`);
    await expect(preview(page)).toContainText('Northbound');
    await expect(page).toHaveTitle(/^Northbound/);
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Save PDF' }).click();
    const download = await downloading;
    // Playwright's WebKit writes spaces in a file's name as underscores.
    expect(download.suggestedFilename().replaceAll('_', ' ')).toBe(`${await page.title()}.pdf`);
    const bytes = await readFile((await download.path())!);
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  },
);

test('score names stay off chart exports until they are switched on', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const fixture = setlistFixture();
  const score = { ...newDrumSheet('4/4'), name: 'Verse pocket' };
  score.bars[0][0].hits.push({ drum: 'snare', tick: 0 });
  fixture.first.chart.content.sections[1].sheets = [score];
  await importLibrary(page, fixture.library);
  await page.goto(`/charts/${fixture.first.chart.id}/export`);
  await expect(preview(page)).toContainText('Northbound');
  await expect(preview(page)).not.toContainText('Verse pocket');

  await page.getByRole('button', { name: /^Sheet music, Verse 1/ }).click();
  const names = page.getByRole('switch', { name: 'Score names', exact: true });
  await expect(names).toHaveAttribute('aria-checked', 'false');
  await names.click();
  await expect(preview(page)).toContainText('Verse pocket');
  await saved(page);
  await page.reload();
  await expect(preview(page)).toContainText('Verse pocket');
  await page.getByRole('button', { name: 'MD, Markdown', exact: true }).click();
  await expect(page.getByLabel('Markdown output')).toContainText('Verse pocket');
});
