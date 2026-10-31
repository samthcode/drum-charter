import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

async function createChart(page: Page) {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Tempo design');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.locator('.editor-title-row h1')).toHaveText('Tempo design');
}

for (const { name, width, theme } of [
  { name: 'desktop-light', width: 1366, theme: 'light' },
  { name: 'desktop-dark', width: 1366, theme: 'dark' },
  { name: 'small-desktop', width: 1024, theme: 'light' },
  { name: 'tablet', width: 800, theme: 'light' },
  { name: 'wrap-boundary', width: 930, theme: 'dark' },
  { name: 'phone-dark', width: 390, theme: 'dark' },
  { name: 'small-phone', width: 320, theme: 'light' },
]) {
  test(`${name}: inline tempo stays compact and anchored while measuring`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript((value) => localStorage.setItem('drumcharter-theme', value), theme);
    await createChart(page);
    const settings = page.locator('#chart-settings');
    await expect(settings.getByLabel('BPM', { exact: true })).toBeVisible();
    await expect(settings.getByRole('button', { name: 'BPM beat unit' })).toBeVisible();
    await expect(settings.locator('.song-preview')).toHaveCount(1);
    await expect(page.locator('.editor-song-heading .song-preview')).toHaveCount(0);
    const tap = settings.getByRole('button', { name: 'Tap BPM', exact: true });
    const before = await tap.boundingBox();
    const start = new Date('2026-10-30T12:00:00Z');
    await page.clock.install({ time: start });
    await page.clock.pauseAt(new Date(start.getTime() + 1000));
    for (let i = 0; i < 4; i++) {
      if (i) await page.clock.runFor(500);
      await tap.press('Space');
    }
    const apply = settings.getByRole('button', { name: 'Use 120 BPM' });
    await expect(apply).toBeVisible();
    await expect(tap).toBeFocused();
    await expect(page.getByRole('dialog', { name: 'Tap tempo' })).toHaveCount(0);
    const after = await tap.boundingBox();
    expect(after!.x).toBe(before!.x);
    expect(after!.y).toBe(before!.y);
    const applyBox = await apply.boundingBox();
    expect(applyBox!.x).toBeGreaterThanOrEqual(after!.x + after!.width);
    expect(applyBox!.y).toBe(after!.y);
    if (width <= 760) {
      expect(after!.height).toBe(32);
      expect(applyBox!.height).toBe(32);
    } else if (width >= 1024) {
      expect((await settings.boundingBox())!.height).toBeLessThan(85);
      const preview = await settings.locator('.song-preview-controls').boundingBox();
      expect(preview!.x).toBeGreaterThan(after!.x + after!.width);
      expect(Math.abs(preview!.y - after!.y)).toBeLessThan(2);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    await page.clock.resume();
    const results = await new AxeBuilder({ page })
      .include('#chart-settings')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
    await page.screenshot({ path: test.info().outputPath(`${name}-tempo.png`) });
  });
}

test('tap onset is immediate, counts once, ignores held keys, and has no global shortcut', async ({
  page,
}) => {
  await createChart(page);
  const start = new Date('2026-10-30T12:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));
  const tap = page.getByRole('button', { name: 'Tap BPM', exact: true });
  const controls = page.getByRole('group', { name: 'Tap tempo', exact: true });
  await tap.hover();
  await page.mouse.down();
  await expect(controls).toContainText('1 of 4 taps');
  await page.clock.runFor(200);
  await page.mouse.up();
  await expect(controls).toContainText('1 of 4 taps');
  await page.clock.runFor(300);
  await tap.focus();
  await page.keyboard.down('Space');
  await expect(controls).toContainText('2 of 4 taps');
  await page.clock.runFor(500);
  await page.keyboard.down('Space'); // repeat, not another beat
  await page.keyboard.up('Space');
  await expect(controls).toContainText('2 of 4 taps');
  await tap.press('Enter');
  await expect(controls).toContainText('3 of 4 taps');
  await page.clock.runFor(500);
  await tap.press('Enter');
  await expect(controls.getByRole('button', { name: 'Use 120 BPM' })).toBeVisible();
  await page.getByRole('button', { name: 'Reset taps' }).click();
  await page.getByRole('button', { name: /^Edit performance notes:/ }).click();
  await page.getByRole('textbox', { name: 'Performance notes', exact: true }).fill('Play');
  await page.keyboard.press('Space');
  await expect(controls).toContainText('Tap 4 beats');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  // AT/programmatic activation without a pointer or keyboard event still works.
  await tap.evaluate((button: HTMLButtonElement) => button.click());
  await expect(controls).toContainText('1 of 4 taps');
});

test('suggestions clear on manual tempo/unit edits, never resurrect, and apply only once', async ({
  page,
}) => {
  await createChart(page);
  const bpm = page.getByLabel('BPM', { exact: true });
  await bpm.fill('90');
  const start = new Date('2026-10-30T12:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));
  const tap = page.getByRole('button', { name: 'Tap BPM', exact: true });
  const controls = page.getByRole('group', { name: 'Tap tempo', exact: true });
  for (let i = 0; i < 4; i++) {
    if (i) await page.clock.runFor(500);
    await tap.press('Space');
  }
  await expect(controls.getByRole('button', { name: 'Use 120 BPM' })).toBeVisible();
  await bpm.fill('80');
  await expect(controls).toContainText('Tap 4 beats');
  await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
  await expect(bpm).toHaveValue('90');
  await expect(controls).toContainText('Tap 4 beats');
  for (let i = 0; i < 4; i++) {
    await page.clock.runFor(500);
    await tap.press('Space');
  }
  await page.getByRole('button', { name: 'BPM beat unit' }).click();
  await page.getByRole('option', { name: 'Dotted quarter' }).click();
  await expect(controls).toContainText('Tap 4 beats');
  for (let i = 0; i < 4; i++) {
    await page.clock.runFor(500);
    await tap.press('Space');
  }
  await controls.getByRole('button', { name: 'Use 120 BPM' }).click();
  const applied = controls.getByRole('button', { name: 'Applied 120 BPM' });
  await expect(applied).toBeFocused();
  await expect(bpm).toHaveValue('120');
  await applied.evaluate((button: HTMLButtonElement) => button.click());
  await page.clock.runFor(500);
  await tap.press('Space');
  await controls.getByRole('button', { name: 'Use 120 BPM' }).click(); // already the chart's BPM
  await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
  await expect(bpm).toHaveValue('90'); // no second no-op history entry
  await expect(controls).toContainText('Tap 4 beats');
});

test('controls share exact edges and stay grouped through continuous resizing', async ({
  page,
}) => {
  await createChart(page);
  const start = new Date('2026-10-30T12:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));
  const tap = page.getByRole('button', { name: 'Tap BPM', exact: true });
  for (let i = 0; i < 4; i++) {
    if (i) await page.clock.runFor(500);
    await tap.press('Space');
  }
  const fields = [
    page.getByLabel('BPM', { exact: true }),
    page.getByRole('button', { name: 'BPM beat unit' }),
    page.getByLabel('Time signature', { exact: true }),
  ];
  for (const width of [
    1440, 1280, 1100, 1024, 1000, 960, 940, 931, 930, 929, 900, 840, 800, 780, 761, 760, 650, 540,
    430, 390, 375, 360, 340, 320,
  ]) {
    await page.setViewportSize({ width, height: 900 });
    const fieldBoxes = await Promise.all(fields.map((field) => field.boundingBox()));
    const tapBox = (await tap.boundingBox())!;
    const applyBox = (await page.getByRole('button', { name: 'Use 120 BPM' }).boundingBox())!;
    const preview = (await page.locator('.song-preview-controls').boundingBox())!;
    const tempo = (await page
      .locator(width <= 760 ? '#chart-settings' : '.chart-tempo')
      .boundingBox())!;
    const expectedHeight = width <= 760 ? 32 : 36;
    for (const box of [...fieldBoxes, tapBox, applyBox, preview]) {
      expect(box!.height, `control height at ${width}px`).toBe(expectedHeight);
      expect(box!.x + box!.width, `right edge at ${width}px`).toBeLessThanOrEqual(width);
    }
    expect(tapBox.y).toBe(applyBox.y);
    expect(tapBox.y).toBe(fieldBoxes[0]!.y);
    expect(tapBox.x).toBeGreaterThan(fieldBoxes[0]!.x + fieldBoxes[0]!.width);
    expect(fieldBoxes[1]!.y).toBe(fieldBoxes[2]!.y);
    if (width > 760) {
      for (const box of fieldBoxes) expect(box!.y).toBe(fieldBoxes[0]!.y);
      expect(tapBox.x).toBeGreaterThan(fieldBoxes[1]!.x);
      expect(tapBox.x + tapBox.width).toBeLessThan(fieldBoxes[2]!.x);
    } else {
      expect(fieldBoxes[1]!.y).toBeGreaterThan(tapBox.y + tapBox.height);
    }
    expect(tapBox.x).toBeGreaterThanOrEqual(tempo.x);
    expect(applyBox.x + applyBox.width).toBeLessThanOrEqual(tempo.x + tempo.width);
    if (width <= 760) {
      expect(preview.y).toBe(fieldBoxes[1]!.y);
    } else if (preview.y < tempo.y + tempo.height) {
      expect(preview.y).toBe(tapBox.y);
    } else {
      expect(preview.x).toBe(tempo.x);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
  }
});

test('recording metadata changes clear a pending tempo suggestion', async ({ page }) => {
  await createChart(page);
  await page.getByRole('button', { name: 'Song details', exact: true }).click();
  const start = new Date('2026-10-30T12:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));
  for (const field of ['Album', 'Version']) {
    for (let i = 0; i < 4; i++) {
      await page.clock.runFor(500);
      await page.getByRole('button', { name: 'Tap BPM', exact: true }).press('Space');
    }
    await expect(page.getByRole('button', { name: 'Use 120 BPM' })).toBeVisible();
    await page.getByLabel(field, { exact: true }).fill('Another recording');
    await expect(page.getByRole('group', { name: 'Tap tempo' })).toContainText('Tap 4 beats');
  }
});

test('touch taps register exactly one beat each without opening a popup', async ({ browser }) => {
  const context = await browser.newContext({
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  try {
    await createChart(page);
    const start = new Date('2026-10-30T12:00:00Z');
    await page.clock.install({ time: start });
    await page.clock.pauseAt(new Date(start.getTime() + 1000));
    const tap = page.getByRole('button', { name: 'Tap BPM', exact: true });
    const controls = page.getByRole('group', { name: 'Tap tempo' });
    for (let i = 0; i < 4; i++) {
      if (i) await page.clock.runFor(500);
      await tap.tap();
      if (i < 3) await expect(controls).toContainText(`${i + 1} of 4 taps`);
    }
    await expect(page.getByRole('button', { name: 'Use 120 BPM' })).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Tap tempo' })).toHaveCount(0);
  } finally {
    await context.close();
  }
});
