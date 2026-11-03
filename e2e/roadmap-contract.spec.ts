import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { emptyLibrary, newChart, newSection, newSong, now, uid, type Role } from '../src/lib/model';

async function openRoadmap(page: Page) {
  const song = {
    ...newSong('Northbound — full rehearsal', 'Original fixture'),
    provider: 'demo' as const,
  };
  const chart = newChart(song.id);
  chart.reviewed = true;
  chart.content.bpm = 112;
  const roles: Role[] = [
    'intro',
    'verse',
    'pre-chorus',
    'chorus',
    'interlude',
    'verse',
    'pre-chorus',
    'chorus',
    'post-chorus',
    're-intro',
    'bridge',
    'solo',
    'chorus',
    'chorus',
    'interlude',
    'outro',
  ];
  chart.content.sections = roles.map((role, index) => ({
    ...newSection('', role, [
      {
        id: uid(),
        stanza: index,
        time: null,
        text: [
          'Lights across the water',
          'Every turn brings us closer',
          'Northbound into the morning',
          'Keep a little time alive',
        ][index % 4],
      },
    ]),
    bars: index === 14 ? null : role === 'pre-chorus' ? 4 : 8,
    locked: true,
    notes: [
      'Soft mallets; count in 2 bars',
      'Tight hats, light kick',
      'Build on toms',
      'Open hats; fill last 2 bars',
    ][index % 4],
  }));
  chart.content.sections[10].meter = '6/8';
  chart.content.sections[12].bpm = 118;
  chart.content.sections[11].changes = [
    { id: uid(), bar: 5, bpm: null, meter: '', note: 'Half-time; build to chorus' },
  ];
  const library = { ...emptyLibrary(), songs: [song], charts: [chart] };
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/settings');
  await page.locator('input[type=file]').setInputFiles({
    name: 'original-roadmap.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        format: 'drumcharter-project',
        schemaVersion: 1,
        exportedAt: now(),
        library,
      }),
    ),
  });
  await page.getByRole('button', { name: 'Import safely', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto(`/charts/${chart.id}/edit`);
  await expect(page.locator('.roadmap-row')).toHaveCount(16);
}

test('sixteen-section editable roadmap fits a 16:10 display without scrolling', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openRoadmap(page);
  await expect(page.locator('.section-details')).toHaveCount(0);
  await expect(page.locator('.live-preview')).toHaveCount(0);
  const geometry = await page.evaluate(() => ({
    height: document.documentElement.scrollHeight,
    width: document.documentElement.scrollWidth,
    lastSection: document.querySelector('.roadmap-row:last-child')!.getBoundingClientRect().bottom,
    addControls: document.querySelector('.add-section')!.getBoundingClientRect().bottom,
  }));
  expect(geometry.height).toBeLessThanOrEqual(900);
  expect(geometry.width).toBeLessThanOrEqual(1440);
  expect(geometry.lastSection).toBeLessThanOrEqual(900);
  expect(geometry.addControls).toBeLessThanOrEqual(900);
  await expect(page.locator('.roadmap-bars').nth(14)).toHaveValue('');
  await expect(page.locator('.roadmap-row').nth(10)).toContainText('6/8');
  await expect(page.locator('.roadmap-row').nth(11)).toContainText(
    'Bar 5: Half-time; build to chorus',
  );
  await expect(page.locator('.roadmap-row').nth(12)).toContainText('118 BPM');
  await page.screenshot({ path: test.info().outputPath('after-desktop-16-sections.png') });

  const liveToggle = page.getByRole('button', { name: 'Live preview', exact: true });
  await liveToggle.click();
  const dock = page.getByRole('complementary', { name: 'Live document preview' });
  await expect(dock).toBeVisible();
  await expect(liveToggle).toHaveAttribute('aria-pressed', 'true');
  const arrangement = await page.locator('.arrangement').boundingBox();
  const preview = await dock.boundingBox();
  expect(preview!.x).toBeGreaterThanOrEqual(arrangement!.x + arrangement!.width);
  expect(preview!.y + preview!.height).toBeLessThanOrEqual(900);
  expect(await dock.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(900);
  await page.screenshot({ path: test.info().outputPath('after-desktop-live-preview.png') });

  const verse = page.locator('.roadmap-row').nth(1);
  await verse.locator('.roadmap-bars').fill('12');
  await verse.locator('.roadmap-notes').fill('Two-bar fill into the chorus');
  await expect(dock).toContainText('Two-bar fill into the chorus');
  await liveToggle.click();
  await expect(page.locator('.docked-preview')).toHaveCount(0);
  await expect(page.locator('.section-details')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
  await expect(verse.locator('.roadmap-notes')).toHaveValue('Tight hats, light kick');
  await page.getByRole('button', { name: 'Redo chart edit', exact: true }).click();
  await expect(verse.locator('.roadmap-notes')).toHaveValue('Two-bar fill into the chorus');
  await verse.locator('.arrangement-item').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Section inspector' })).toBeFocused();
  await expect(page.getByRole('checkbox', { name: 'Section type reviewed' })).toHaveCount(0);
  await expect(page.locator('.section-details').getByLabel('Bars', { exact: true })).toHaveValue(
    '12',
  );
  await page.getByRole('button', { name: 'Close section inspector' }).click();
  await expect(verse.locator('.arrangement-item')).toBeFocused();
  await verse.getByRole('button', { name: 'Move Verse 1 down', exact: true }).click();
  await expect(page.locator('.arrangement-item strong').nth(2)).toHaveText('Verse 1');
  await page.getByRole('status').filter({ hasText: 'Saved on this device' }).waitFor();
  await page.reload();
  await expect(page.locator('.roadmap-bars').nth(2)).toHaveValue('12');
  await expect(page.locator('.roadmap-notes').nth(2)).toHaveValue('Two-bar fill into the chorus');
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(page.locator('.live-preview')).toContainText('Two-bar fill into the chorus');
  await page.getByRole('link', { name: 'Preview / Export' }).click();
  await expect(page.locator('.export-preview')).toContainText('Two-bar fill into the chorus');
  expect(errors).toEqual([]);
});

test('phone roadmap, inspector and bottom navigation stay usable in both themes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRoadmap(page);
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
      await page.evaluate(() => window.scrollTo(0, 0));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      const navigation = await page
        .getByRole('navigation', { name: 'Main navigation' })
        .boundingBox();
      expect(navigation!.y + navigation!.height).toBeLessThanOrEqual(844);
      expect(navigation!.y).toBeGreaterThan(700);
      for (const control of await page
        .locator('.workspace-nav a, .editor-primary-actions .button, .roadmap-bars')
        .all()) {
        const navigationControl = await control.evaluate(
          (element) => !!element.closest('.workspace-nav'),
        );
        expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(
          navigationControl ? 44 : 32,
        );
      }
      const accessibility = await new AxeBuilder({ page })
        .exclude('nextjs-portal')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(accessibility.violations).toEqual([]);
      await page.screenshot({ path: test.info().outputPath(`after-mobile-${width}-${theme}.png`) });
    }
    await page.locator('.arrangement-item').last().click();
    const inspector = page.getByRole('region', { name: 'Section inspector' });
    await expect(inspector).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Section type reviewed' })).toHaveCount(0);
    await expect(page.locator('.section-details-heading h2')).toHaveText('Outro');
    const done = page.getByRole('button', { name: 'Close section inspector' });
    const box = await done.boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThan(844);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await done.click();
    await expect(page.locator('.arrangement-item').last()).toBeFocused();
  }
});
