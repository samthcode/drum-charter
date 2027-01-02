import { expect, test } from '@playwright/test';
import { importMessyLibrary } from './messy-library';
import { auditLayout } from './ui-audit';

test.describe('PillActionGroup & semantic pill actions', () => {
  test('safety guards pair danger/secondary left of a primary Keep editing pill', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    const { longChart } = await importMessyLibrary(page);
    await page.goto(`/charts/${longChart.id}/edit`);

    await page.locator('.timeline-row').first().locator('[data-field="notes"]').click();
    const sectionSheet = page.getByRole('dialog').filter({ has: page.getByLabel('Section notes') });
    await expect(sectionSheet).toBeVisible();
    await sectionSheet.getByLabel('Section notes').fill('Unsaved test note');
    await sectionSheet.locator('.pill-sheet-dismiss').click();

    const discardSheet = page.getByRole('dialog', { name: 'Discard changes?', exact: true });
    await expect(discardSheet).toBeVisible();

    const discardBtn = discardSheet.getByRole('button', { name: 'Discard', exact: true });
    const keepBtn = discardSheet.getByRole('button', { name: 'Keep editing', exact: true });
    await expect(discardBtn).toHaveAttribute('data-tone', 'danger');
    await expect(keepBtn).toHaveAttribute('data-tone', 'primary');

    const [discardBox, keepBox] = await Promise.all([
      discardBtn.boundingBox(),
      keepBtn.boundingBox(),
    ]);
    expect(discardBox).not.toBeNull();
    expect(keepBox).not.toBeNull();
    // Danger action sits left of the safe rightmost primary pill and cradles into it.
    expect(discardBox!.x).toBeLessThan(keepBox!.x);
    expect(await auditLayout(page)).toEqual([]);

    // Keep editing returns to the dirty form cleanly.
    await keepBtn.click();
    await expect(discardSheet).toBeHidden();
    await expect(sectionSheet.getByLabel('Section notes')).toHaveValue('Unsaved test note');
  });

  test('primary Copy link morphs into an accessible tick circle and back, and Export morphs PDF to Markdown', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width: 360, height: 780 });
    const { longChart } = await importMessyLibrary(page);
    await page.goto(`/charts/${longChart.id}/export`);

    const savePdf = page.getByRole('button', { name: 'Save PDF', exact: true });
    await expect(savePdf).toBeVisible();
    await expect(savePdf).toHaveAttribute('data-tone', 'primary');

    // Switching format to Markdown introduces the cradled Download action beside Copy.
    await page.getByRole('button', { name: 'MD, Markdown', exact: true }).click();
    const downloadBtn = page.getByRole('button', { name: 'Download Markdown file', exact: true });
    const copyBtn = page.getByRole('button', { name: 'Copy', exact: true });
    await expect(downloadBtn).toBeVisible();
    await expect(downloadBtn).toHaveAttribute('data-tone', 'secondary');
    await expect(copyBtn).toBeVisible();
    await expect(copyBtn).toHaveAttribute('data-tone', 'primary');

    const [dlBox, copyBox] = await Promise.all([downloadBtn.boundingBox(), copyBtn.boundingBox()]);
    expect(dlBox!.x).toBeLessThan(copyBox!.x);

    // Copying opens the one-time lyric notice (secondary + primary cradled pair), then triggers the tick morph.
    await copyBtn.click();
    const notice = page.getByRole('dialog', { name: 'A quick note on lyrics', exact: true });
    await expect(notice).toBeVisible();
    await expect(
      notice.getByRole('button', { name: 'Without lyrics', exact: true }),
    ).toHaveAttribute('data-tone', 'secondary');
    const continueBtn = notice.getByRole('button', { name: 'Continue', exact: true });
    await expect(continueBtn).toHaveAttribute('data-tone', 'primary');
    await continueBtn.click();
    await expect(notice).toBeHidden();

    const copiedBtn = page.getByRole('button', { name: 'Copied', exact: true });
    await expect(copiedBtn).toHaveAttribute('data-succeeded', 'true');
    await expect(copiedBtn.locator('.pill-hero-tick')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Copy', exact: true })).toBeVisible({
      timeout: 4000,
    });
  });

  test('dynamic actions fit cleanly across 320px narrow phone and desktop without clipping', async ({
    page,
  }) => {
    const { setlist } = await importMessyLibrary(page);
    await page.goto(`/setlists/${setlist.id}`);

    for (const [width, height] of [
      [320, 568],
      [360, 780],
      [667, 375],
      [1280, 800],
    ] as const) {
      await page.setViewportSize({ width, height });
      const addBtn = page.getByRole('button', { name: 'Add songs', exact: true });
      const startLink = page.getByRole('link', { name: 'Start set', exact: true });
      await expect(addBtn).toHaveAttribute('data-tone', 'secondary');
      await expect(startLink).toHaveAttribute('data-tone', 'primary');
      await expect(addBtn).toBeVisible();
      await expect(startLink).toBeVisible();
      const faults = await auditLayout(page);
      expect(faults, `layout faults at ${width}x${height}`).toEqual([]);
    }
  });

  test('reduced motion preserves accessible success state and action changes cleanly', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 360, height: 780 });
    const { longChart } = await importMessyLibrary(page);
    await page.goto(`/charts/${longChart.id}/export`);

    await page.getByRole('button', { name: 'MD, Markdown', exact: true }).click();
    await page.getByRole('button', { name: 'Copy', exact: true }).click();
    const notice = page.getByRole('dialog', { name: 'A quick note on lyrics', exact: true });
    await expect(notice).toBeVisible();
    await notice.getByRole('button', { name: 'Continue', exact: true }).click();
    const copied = page.getByRole('button', { name: 'Copied', exact: true });
    await expect(copied).toHaveAttribute('data-succeeded', 'true');
    await expect(copied.locator('.pill-hero-tick')).toBeVisible();
  });
});
