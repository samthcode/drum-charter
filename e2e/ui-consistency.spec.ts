import { expect, test, type Locator, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

async function flatSurface(surface: Locator, dark: boolean) {
  await expect(surface).toHaveCSS('border-top-width', '2px');
  await expect(surface).toHaveCSS('border-top-style', 'solid');
  await expect(surface).toHaveCSS('border-radius', '0px');
  await expect(surface).toHaveCSS('box-shadow', 'none');
  await expect(surface).toHaveCSS(
    'background-color',
    dark ? 'rgb(34, 46, 51)' : 'rgb(255, 255, 255)',
  );
  await expect(surface).toHaveCSS('color', dark ? 'rgb(233, 239, 241)' : 'rgb(32, 44, 49)');
}

async function fitsViewport(page: Page, locator: Locator) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  const viewport = page.viewportSize()!;
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
}

for (const appearance of [
  { theme: 'light', colorScheme: 'light', width: 1366 },
  { theme: 'dark', colorScheme: 'light', width: 390 },
  { theme: 'light', colorScheme: 'dark', width: 320 },
  { theme: 'system', colorScheme: 'dark', width: 390 },
] as const) {
  test(`missing pages and library dialogs use the current UI: ${appearance.theme}, ${appearance.colorScheme} OS, ${appearance.width}px`, async ({
    page,
  }) => {
    const dark = appearance.theme === 'dark' || appearance.theme === 'system';
    await page.setViewportSize({ width: appearance.width, height: 844 });
    await page.emulateMedia({ colorScheme: appearance.colorScheme, reducedMotion: 'reduce' });
    await page.addInitScript((theme) => {
      localStorage.setItem('drumcharter-theme', theme);
    }, appearance.theme);

    for (const { path, title } of [
      { path: '/charts/missing-chart/edit', title: 'Chart not found on this device' },
      { path: '/charts/missing-chart/export', title: 'Chart not found on this device' },
      { path: '/setlists/missing-setlist', title: 'Setlist not found on this device' },
      { path: '/missing-page', title: 'That page isn’t in the set.' },
    ]) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
      const panel = page.getByRole('region', { name: title });
      await flatSurface(panel, dark);
      await fitsViewport(page, panel);
      if (path.endsWith('/edit'))
        await page.screenshot({ path: test.info().outputPath('missing-chart.png') });
      const home = panel.getByRole('link', { name: 'Return to your library' });
      await expect(home).toHaveCSS('border-radius', '0px');
      if (appearance.width < 760) await expect(home).toHaveCSS('min-height', '44px');
      if (path !== '/missing-page') {
        await panel.getByRole('link', { name: /Import/ }).click();
        await expect(page).toHaveURL('/settings');
      }
    }

    await page.getByRole('link', { name: 'Return to your library' }).click();
    await flatSurface(page.locator('.empty-state'), dark);
    await expect(page.locator('.empty-icon')).toHaveCSS('border-radius', '0px');
    await page.getByRole('button', { name: /Explore an original demo/ }).click();
    await expect(page.locator('.editor-title-row h1')).toHaveText('Northbound');
    await expect(
      page.getByRole('status').filter({ hasText: 'Saved on this device' }),
    ).toBeVisible();
    await page.goto('/');
    const trigger = page.getByRole('button', {
      name: 'Remove song Northbound from library',
      exact: true,
    });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Remove song?' });
    await flatSurface(dialog, dark);
    await fitsViewport(page, dialog);
    const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
    await expect(cancel).toBeFocused();
    await expect(cancel).toHaveCSS('border-radius', '0px');
    await expect(cancel).toHaveCSS('border-top-width', '2px');
    await fitsViewport(page, dialog.getByRole('button', { name: 'Remove song', exact: true }));
    await page.screenshot({ path: test.info().outputPath('remove-song.png') });
    const accessibility = await new AxeBuilder({ page })
      .exclude('nextjs-portal')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(accessibility.violations).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();

    await page.goto('/setlists');
    await page.getByRole('button', { name: 'New setlist', exact: true }).click();
    const createDialog = page.getByRole('dialog', { name: 'New setlist' });
    await flatSurface(createDialog, dark);
    await expect(createDialog.getByLabel('Setlist name', { exact: true })).toHaveCSS(
      'border-radius',
      '0px',
    );
    await page.keyboard.press('Escape');
  });
}
