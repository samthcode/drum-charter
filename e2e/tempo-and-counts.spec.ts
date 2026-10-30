import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

async function saved(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
}
async function createChart(page: Page, lyrics = '') {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Tempo and counts');
  if (lyrics) await page.getByLabel('Lyrics or outline (optional)').fill(lyrics);
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.locator('.editor-title-row h1')).toHaveText('Tempo and counts');
}

test('new charts default to 4/4 and retain a changed or cleared meter', async ({ page }) => {
  await createChart(page);
  const settings = page.getByRole('button', { name: 'Chart settings', exact: true });
  await expect(page.locator('.chart-settings-summary')).toContainText('4/4');
  await settings.click();
  const meter = page.locator('#chart-settings').getByLabel('Time signature', { exact: true });
  await expect(meter).toHaveValue('4/4');
  await meter.fill('6/8');
  await saved(page);
  await page.reload();
  await settings.click();
  await expect(meter).toHaveValue('6/8');
  await meter.clear();
  await saved(page);
  await page.reload();
  await expect(page.locator('.chart-settings-summary')).toContainText('Meter unset');
  await settings.click();
  await expect(meter).toHaveValue('');
});

test('a compact tap button detects and applies tempo without opening a dialog', async ({
  page,
}) => {
  await createChart(page);
  await page.getByRole('button', { name: 'Chart settings', exact: true }).click();
  const bpm = page.locator('#chart-settings').getByLabel('BPM', { exact: true });
  await bpm.fill('90');
  await saved(page);
  const start = new Date('2026-10-30T12:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));
  const quick = page.getByRole('group', { name: 'Quick tap tempo', exact: true });
  for (let i = 0; i < 4; i++) {
    if (i) await page.clock.runFor(500);
    await quick.getByRole('button', { name: 'Tap BPM', exact: true }).press('Space');
  }
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(quick.getByRole('status')).toHaveText('120 BPM');
  let previousError = 0;
  for (const error of [
    25, -20, 30, -25, 10, -15, 18, -10, 5, 0, 25, -20, 30, -25, 10, -15, 18, 0,
  ]) {
    await page.clock.runFor(500 + error - previousError);
    await quick.getByRole('button', { name: 'Tap BPM', exact: true }).press('Space');
    await expect(quick.getByRole('status')).toHaveText('120 BPM');
    previousError = error;
  }
  await expect(bpm).toHaveValue('90');
  await quick.getByRole('button', { name: 'Apply 120 BPM to chart', exact: true }).click();
  await expect(bpm).toHaveValue('120');
  await expect(quick.getByRole('status')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
  await expect(bpm).toHaveValue('90');
  await page.getByRole('button', { name: 'Redo chart edit', exact: true }).click();
  await expect(bpm).toHaveValue('120');
  await page.clock.runFor(600);
  await quick.getByRole('button', { name: 'Tap BPM', exact: true }).click();
  await expect(quick.getByRole('status')).toHaveText('1/4 taps');
  await quick.getByRole('button', { name: 'Reset quick taps', exact: true }).click();
  await expect(quick.getByRole('status')).toHaveCount(0);
  await expect(quick.getByRole('button', { name: 'Tap BPM', exact: true })).toBeFocused();
  await saved(page);
  await page.reload();
  await expect(page.locator('.chart-settings-summary')).toContainText('120 BPM');
});

test('the expanded tap dialog has an inline, user-initiated song preview with one shared audio player', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(HTMLMediaElement.prototype, 'currentSrc', {
      configurable: true,
      get() {
        return this.getAttribute('src') ?? '';
      },
    });
    Object.defineProperty(HTMLMediaElement.prototype, 'duration', {
      configurable: true,
      get() {
        return 30;
      },
    });
    HTMLMediaElement.prototype.load = function () {};
    HTMLMediaElement.prototype.pause = function () {};
    HTMLMediaElement.prototype.play = function () {
      this.dispatchEvent(new Event('loadedmetadata'));
      return Promise.resolve();
    };
  });
  await createChart(page);
  let requests = 0;
  await page.route('**/api/music?**', (route) => {
    const match = {
      id: 123,
      title: 'Tempo and counts',
      artist: 'Test artist',
      album: 'Studio',
      duration: 180,
      version: '',
      link: 'https://www.deezer.com/track/123',
      automatic: true,
    };
    if (new URL(route.request().url()).searchParams.get('action') === 'preview-search')
      return route.fulfill({ json: { data: [match] } });
    requests++;
    return route.fulfill({
      json: { data: { ...match, url: 'https://cdnt-preview.dzcdn.net/test.mp3' } },
    });
  });
  await page.getByRole('button', { name: 'Chart settings', exact: true }).click();
  await page.getByRole('button', { name: 'Open tap tempo dialog', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Tap tempo', exact: true });
  const play = dialog.getByRole('button', {
    name: 'Play 30-second preview of Tempo and counts',
    exact: true,
  });
  await expect(play).toBeEnabled();
  expect(requests).toBe(0);
  await expect(page.locator('audio')).not.toHaveAttribute('src', /./);
  const dialogPosition = dialog.getByLabel('Preview playback position');
  expect(await dialogPosition.getAttribute('id')).not.toBe(
    await page.locator('.editor-song-heading input[type=range]').getAttribute('id'),
  );
  await play.click();
  await expect(
    dialog.getByRole('button', { name: 'Pause song preview', exact: true }),
  ).toBeVisible();
  expect(requests).toBe(1);
  await expect(page.locator('audio')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Tap the beat', exact: true }).click();
  await expect(dialog).toContainText('1 recent taps');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('audio')).not.toHaveAttribute('src', /./);
});

test('tap tempo applies only on confirmation, supports keyboard/reset/pause, and is undoable and persistent', async ({
  page,
}) => {
  await createChart(page);
  await page.getByLabel('New section bars', { exact: true }).fill('8');
  await page
    .locator('.add-section')
    .getByRole('button', { name: 'Add section', exact: true })
    .click();
  await page.locator('.musical-overrides > summary').click();
  await page.getByLabel('Section BPM', { exact: false }).fill('90');
  await page.getByRole('button', { name: 'Chart settings', exact: true }).click();
  const bpm = page.locator('#chart-settings').getByLabel('BPM', { exact: true });
  await bpm.fill('112');
  await page.getByLabel('BPM beat unit', { exact: true }).selectOption('dotted-quarter');
  await page.getByRole('button', { name: 'Save version', exact: true }).click();
  await saved(page);
  await page.getByRole('button', { name: 'Open tap tempo dialog', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Tap tempo', exact: true });
  const tap = dialog.getByRole('button', { name: 'Tap the beat', exact: true });
  await expect(tap).toBeFocused();
  await expect(dialog.getByLabel('Each tap represents')).toHaveValue('dotted-quarter');
  await expect(dialog.getByRole('button', { name: 'Apply to chart' })).toBeDisabled();
  const start = new Date('2026-10-30T12:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));
  for (let i = 0; i < 4; i++) {
    if (i) await page.clock.runFor(500);
    await tap.press('Space');
  }
  await expect(dialog.locator('.tempo-readout')).toHaveText('120 BPM');
  await expect(bpm).toHaveValue('112');
  await dialog.getByRole('button', { name: 'Apply to chart' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(bpm).toHaveValue('120');
  await expect(page.getByLabel('BPM beat unit', { exact: true })).toHaveValue('dotted-quarter');
  await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
  await expect(bpm).toHaveValue('112');
  await page.getByRole('button', { name: 'Redo chart edit', exact: true }).click();
  await expect(bpm).toHaveValue('120');
  await page.clock.runFor(600);
  await saved(page);
  await page.getByRole('button', { name: 'Open tap tempo dialog', exact: true }).click();
  await expect(dialog.locator('.tempo-readout')).toHaveText('Waiting for four taps');
  for (let i = 0; i < 4; i++) {
    if (i) await page.clock.runFor(1000);
    await tap.click();
  }
  await expect(dialog.locator('.tempo-readout')).toHaveText('60 BPM');
  await page.clock.runFor(3500);
  await tap.click();
  await expect(dialog.locator('.tempo-readout')).toHaveText('Waiting for four taps');
  await expect(dialog.getByRole('button', { name: 'Apply to chart' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Reset taps' }).click();
  await expect(dialog).toContainText('0 recent taps');
  await expect(dialog.getByRole('button', { name: 'Reset taps' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('button', { name: 'Open tap tempo dialog', exact: true }),
  ).toBeFocused();
  await expect(bpm).toHaveValue('120');
  await page.reload();
  await expect(page.locator('.chart-settings-summary')).toContainText('120 dotted quarter BPM');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByLabel('Section BPM', { exact: false })).toHaveValue('90');
  await page.getByRole('link', { name: 'Preview / Export' }).click();
  await expect(page.locator('.export-preview .paper-metadata')).toContainText(
    '120 dotted-quarter BPM',
  );
  const savedId = await page
    .getByLabel('Content version')
    .locator('option')
    .nth(1)
    .getAttribute('value');
  await page.getByLabel('Content version').selectOption(savedId!);
  await expect(page.locator('.export-preview .paper-metadata')).toContainText(
    '112 dotted-quarter BPM',
  );
});

test('new section bar counts are entered during creation and remain unknown unless supplied', async ({
  page,
}) => {
  await createChart(page);
  await page.getByLabel('New section bars', { exact: true }).fill('8');
  await page
    .locator('.add-section')
    .getByRole('button', { name: 'Add section', exact: true })
    .click();
  await expect(page.locator('.section-details').getByLabel('Bars', { exact: true })).toHaveValue(
    '8',
  );
  await expect(page.getByLabel('New section bars', { exact: true })).toHaveValue('');
  await page.getByLabel('New section type').selectOption('chorus');
  await page.getByLabel('New section bars', { exact: true }).fill('16');
  await page
    .locator('.add-section')
    .getByRole('button', { name: 'Add section', exact: true })
    .click();
  await page.getByLabel('New section type').selectOption('bridge');
  await page
    .locator('.add-section')
    .getByRole('button', { name: 'Add section', exact: true })
    .click();
  await expect(page.locator('.arrangement-item small')).toHaveText([
    '8 bars',
    '16 bars',
    'Bars unknown',
  ]);
  await saved(page);
  await page.reload();
  await expect(page.locator('.arrangement-item small')).toHaveText([
    '8 bars',
    '16 bars',
    'Bars unknown',
  ]);
  await page.getByRole('link', { name: 'Preview / Export' }).click();
  await expect(page.locator('.export-preview')).toContainText('Bar total incomplete');
  await expect(page.locator('.export-preview .paper-count')).toHaveText([
    '8 bars',
    '16 bars',
    '? bars',
  ]);
  await expect(page.locator('.export-preview .paper-musical')).toHaveText([
    ' · 4/4',
    ' · 4/4',
    ' · 4/4',
  ]);
});

test('slicing accepts explicit counts, cancellation and validation, preserves history, and counts lyric-free additions', async ({
  page,
}) => {
  await createChart(
    page,
    'First line\nSecond line\nThird line\nFourth line\nFifth line\nSixth line',
  );
  await expect(page.locator('.slice-block')).toHaveCount(3);
  await page.getByRole('button', { name: 'Slice lyrics myself', exact: true }).click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Start with uncut lyrics', exact: true }).click();
  await page.getByLabel('Section 1 bars', { exact: true }).fill('12');
  const cut = page.getByRole('button', { name: 'Split Section 1 after line 2', exact: true });
  await cut.click();
  const split = page.getByRole('dialog', { name: 'Split section', exact: true });
  await expect(split).toContainText('Original section: 12 bars');
  await expect(split.getByLabel('First section bars', { exact: false })).toHaveValue('');
  await expect(split.getByLabel('Second section bars', { exact: false })).toHaveValue('');
  await split.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(cut).toBeFocused();
  await expect(page.locator('.slice-block')).toHaveCount(1);
  await expect(page.getByLabel('Section 1 bars', { exact: true })).toHaveValue('12');
  await cut.click();
  await split.getByLabel('First section bars', { exact: false }).fill('0');
  await split.getByRole('button', { name: 'Split section', exact: true }).click();
  await expect(split).toBeVisible();
  await expect(page.locator('.slice-block')).toHaveCount(1);
  await split.getByLabel('First section bars', { exact: false }).fill('4');
  await split.getByLabel('Second section bars', { exact: false }).fill('8');
  await split.getByRole('button', { name: 'Split section', exact: true }).click();
  await expect(page.getByLabel('Section 1 bars', { exact: true })).toHaveValue('4');
  await expect(page.getByLabel('Section 2 bars', { exact: true })).toHaveValue('8');
  await expect(page.getByLabel('Section 1 bars', { exact: true })).toBeFocused();
  await expect(page.locator('.slicing-count-summary')).toContainText(
    '12 bars entered · 0 counts unknown',
  );
  await page
    .getByRole('button', { name: 'Move boundary after Section 1 down one line', exact: true })
    .click();
  await expect(page.getByLabel('Section 1 bars', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Section 2 bars', { exact: true })).toHaveValue('');
  await page.getByRole('button', { name: 'Undo slicing edit', exact: true }).click();
  await expect(page.getByLabel('Section 1 bars', { exact: true })).toHaveValue('4');
  await expect(page.getByLabel('Section 2 bars', { exact: true })).toHaveValue('8');
  await page.getByRole('button', { name: 'Undo slicing edit', exact: true }).click();
  await expect(page.locator('.slice-block')).toHaveCount(1);
  await expect(page.getByLabel('Section 1 bars', { exact: true })).toHaveValue('12');
  await page.getByRole('button', { name: 'Redo slicing edit', exact: true }).click();
  await page.getByRole('button', { name: 'Add lyric-free section at end' }).click();
  await page.getByLabel('Section 3 type', { exact: true }).selectOption('re-intro');
  await page.getByLabel('Section 3 bars', { exact: true }).fill('2');
  await expect(page.getByLabel('Section 3 bars', { exact: true })).toHaveValue('2');
  await expect(page.locator('.slicing-count-summary')).toContainText(
    '14 bars entered · 0 counts unknown',
  );
  await saved(page);
  await page.reload();
  await expect(page.getByLabel('Section 1 bars', { exact: true })).toHaveValue('4');
  await expect(page.getByLabel('Section 2 bars', { exact: true })).toHaveValue('8');
  await expect(page.getByLabel('Section 3 bars', { exact: true })).toHaveValue('2');
  await page.getByRole('button', { name: 'Use these sections', exact: true }).click();
  await expect(page.locator('.arrangement-item small')).toHaveText(['4 bars', '8 bars', '2 bars']);
  await page.getByRole('link', { name: 'Preview / Export' }).click();
  await expect(page.locator('.export-preview .paper-metadata')).toContainText('14 bars');
});

test('lyric-free sections can be inserted at boundaries and between lyric lines', async ({
  page,
}) => {
  await createChart(
    page,
    'First line\nSecond line\nThird line\nFourth line\nFifth line\nSixth line',
  );
  await expect(page.locator('.slice-block')).toHaveCount(3);
  await page.getByRole('button', { name: 'Slice lyrics myself', exact: true }).click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Start with uncut lyrics', exact: true }).click();
  await page.getByLabel('Section 1 bars', { exact: true }).fill('12');

  const insert = page.getByRole('button', {
    name: 'Add lyric-free section in Section 1 after line 2',
    exact: true,
  });
  await insert.click();
  const dialog = page.getByRole('dialog', { name: 'Insert lyric-free section' });
  await expect(dialog).toContainText('Original section: 12 bars');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(insert).toBeFocused();
  await expect(page.locator('.slice-block')).toHaveCount(1);
  await insert.click();
  await dialog.getByLabel('First section bars', { exact: false }).fill('4');
  await dialog.getByLabel('Second section bars', { exact: false }).fill('8');
  await dialog.getByRole('button', { name: 'Insert section', exact: true }).click();
  await expect(page.locator('.slice-block')).toHaveCount(3);
  await expect(page.getByLabel('Section 2 type', { exact: true })).toBeFocused();
  await expect(page.getByLabel('Section 1 bars', { exact: true })).toHaveValue('4');
  await expect(page.getByLabel('Section 3 bars', { exact: true })).toHaveValue('8');
  await expect(page.locator('.slice-block').nth(0)).toContainText('Second line');
  await expect(page.locator('.slice-block').nth(1)).toContainText('no lyric lines');
  await expect(page.locator('.slice-block').nth(2)).toContainText('Third line');
  await page.getByRole('button', { name: 'Undo slicing edit' }).click();
  await expect(page.locator('.slice-block')).toHaveCount(1);
  await expect(page.getByLabel('Section 1 bars', { exact: true })).toHaveValue('12');
  await page.getByRole('button', { name: 'Redo slicing edit' }).click();
  await page.getByRole('button', { name: 'Add lyric-free section before section 3' }).click();
  await expect(page.locator('.slice-block').nth(2)).toContainText('no lyric lines');
  await expect(page.locator('.slice-block').nth(3)).toContainText('Third line');
  await page.getByRole('button', { name: 'Undo slicing edit' }).click();
  await page.getByLabel('Section 2 type', { exact: true }).selectOption('verse');
  await page.getByLabel('Section 2 bars', { exact: true }).fill('2');
  await page.getByRole('button', { name: 'Add lyric-free section before section 1' }).click();
  await page.getByLabel('Section 1 type', { exact: true }).selectOption('chorus');
  await page.getByRole('button', { name: 'Add lyric-free section at end' }).click();
  await expect(page.locator('.slice-block')).toHaveCount(5);
  await saved(page);
  await page.reload();
  await expect(page.getByLabel('Section 1 type', { exact: true })).toHaveValue('chorus');
  await expect(page.getByLabel('Section 3 type', { exact: true })).toHaveValue('verse');
  await expect(page.getByLabel('Section 3 bars', { exact: true })).toHaveValue('2');
  await page.getByRole('button', { name: 'Use these sections', exact: true }).click();
  await expect(page.locator('.arrangement-item')).toHaveCount(5);
});

test('tap and split dialogs remain accessible and fit a phone viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await createChart(page, '[Verse]\nFirst lyric line\nSecond lyric line');
  await page.getByRole('button', { name: 'Chart settings', exact: true }).click();
  await page.getByRole('button', { name: 'Tap BPM', exact: true }).click();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    for (const button of await page.locator('.tempo-inline .button').all()) {
      const box = await button.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const quickA11y = await new AxeBuilder({ page })
    .exclude('nextjs-portal')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(quickA11y.violations).toEqual([]);
  await page.getByRole('button', { name: 'Open tap tempo dialog', exact: true }).click();
  for (const theme of ['light', 'dark']) {
    await page.evaluate(
      (value) => document.documentElement.setAttribute('data-theme', value),
      theme,
    );
    const result = await new AxeBuilder({ page })
      .exclude('nextjs-portal')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(result.violations).toEqual([]);
  }
  await page.keyboard.press('Escape');
  await expect(page.locator('.slice-block')).toHaveCount(3);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const insert = page.getByRole('button', {
      name: 'Add lyric-free section in Verse 1 after line 1',
      exact: true,
    });
    const box = await insert.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Split Verse 1 after line 1', exact: true }).click();
  const result = await new AxeBuilder({ page })
    .exclude('nextjs-portal')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(result.violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
  await page.screenshot({
    path: test.info().outputPath('split-with-counts-mobile.png'),
    fullPage: true,
  });
});
