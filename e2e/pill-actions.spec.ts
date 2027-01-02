import { expect, test } from '@playwright/test';
import { importMessyLibrary } from './messy-library';
import { skipOnboarding } from './pill-helpers';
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
    await expect(discardSheet).not.toHaveAttribute('data-morphing', /.+/);
    await expect(discardBtn).not.toHaveAttribute('data-swap-morph', /.+/);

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

  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    test(`Export morphs PDF to Markdown and Copy shows accessible tick (${reducedMotion})`, async ({
      page,
      context,
    }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.emulateMedia({ reducedMotion });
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

      const [dlBox, copyBox] = await Promise.all([
        downloadBtn.boundingBox(),
        copyBtn.boundingBox(),
      ]);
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

      if (reducedMotion === 'no-preference') {
        // Switching output format clears stale "Copied" feedback immediately.
        await page.getByRole('button', { name: 'Text, Plain text', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Copy', exact: true })).toBeVisible();
      }
    });
  }

  test('double-tapping Save during tick flash cannot click a cradled Delete button underneath', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await skipOnboarding(page);
    await page.goto('/settings');

    await page.getByRole('button', { name: 'Save as preset', exact: true }).click();
    const createSheet = page.getByRole('dialog', { name: 'Save as preset', exact: true });
    await createSheet.getByRole('textbox', { name: 'Name', exact: true }).fill('Quiet room');
    await createSheet.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(createSheet).toHaveCount(0);

    await page.getByRole('button', { name: 'Edit preset Quiet room', exact: true }).click();
    const editSheet = page.getByRole('dialog', { name: 'Edit preset', exact: true });
    const saveBtn = editSheet.getByRole('button', { name: 'Save', exact: true });
    await expect(saveBtn).toBeVisible();

    // Tap the left side of Save, then tap the exact same coordinates 160 ms later while
    // Save has shrunk to a 42 px tick circle and Delete has slid underneath that point.
    const box = await saveBtn.boundingBox();
    expect(box).not.toBeNull();
    const tapX = box!.x + 12;
    const tapY = box!.y + box!.height / 2;
    await page.mouse.click(tapX, tapY);
    await page.waitForTimeout(160);
    await page.mouse.click(tapX, tapY);

    await expect(editSheet).toHaveCount(0);
    await page.reload();
    await expect(
      page.getByRole('button', { name: 'Edit preset Quiet room', exact: true }),
    ).toBeVisible();
  });

  test('freshly opened New chart sheet fits cradled actions inside 320px viewport without clipping', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await importMessyLibrary(page);
    await page.goto('/');

    await page.getByRole('button', { name: 'New chart', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'New chart', exact: true });
    await expect(sheet).toBeVisible();
    await expect(sheet).not.toHaveAttribute('data-morphing', /.+/);

    const group = sheet.locator('.pill-action-group');
    await expect(group).toHaveAttribute('data-fit', /.+/);
    // Let the bar's entrance translate settle so boundingBox checks resting geometry.
    await page.waitForTimeout(350);

    const [sheetBox, primaryBox, railMetrics] = await Promise.all([
      sheet.boundingBox(),
      sheet.locator('.pill-action-group > .pill-hero:last-child').boundingBox(),
      sheet
        .locator('.pill-sheet-actions')
        .evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth })),
    ]);
    expect(sheetBox).not.toBeNull();
    expect(primaryBox).not.toBeNull();
    expect(primaryBox!.x + primaryBox!.width).toBeLessThanOrEqual(sheetBox!.x + sheetBox!.width);
    expect(primaryBox!.x + primaryBox!.width).toBeLessThanOrEqual(320);
    expect(railMetrics.scrollWidth).toBeLessThanOrEqual(railMetrics.clientWidth + 1);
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
});
