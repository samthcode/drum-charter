import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { emptyLibrary, newChart, newSection, newSong, type Library } from '../src/lib/model';
import { structuredSong } from '../src/lib/reference-media/test-audio';
import { moreAction, pillAtRest } from './pill-helpers';
import { samplesToWav } from './reference-fixture';

const PHONE = { width: 360, height: 780 };
const LANDSCAPE = { width: 667, height: 375 };
const DESKTOP = { width: 1280, height: 800 };

const sheetOf = (page: Page) => page.getByRole('dialog', { name: 'Reference audio & video' });
const stageOf = (page: Page) => page.locator('[data-reference-stage]');
const handleOf = (page: Page) => page.getByRole('separator', { name: 'Waveform height' });
const railOf = (page: Page) => page.getByRole('slider', { name: 'Place in the recording' });

function multiSectionWav() {
  return samplesToWav(
    structuredSong({
      bpm: 120,
      sections: [
        { bars: 4, chords: [196, 220], energy: 0.25, density: 'sparse' },
        { bars: 8, chords: [220, 247, 196, 220], energy: 0.48, density: 'groove', fillAtEnd: true },
        { bars: 8, chords: [330, 392, 440, 392], energy: 0.95, density: 'heavy' },
        { bars: 8, chords: [220, 247, 196, 220], energy: 0.48, density: 'groove', stopAtEnd: true },
        { bars: 8, chords: [330, 392, 440, 392], energy: 0.95, density: 'heavy' },
        { bars: 4, chords: [196, 165], energy: 0.22, density: 'sparse' },
      ],
    }),
    'full-song.wav',
  );
}

async function importLibrary(page: Page, library: Library) {
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'byoa-v1.json',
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
  await page.getByRole('button', { name: 'Import safely', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
}

async function expectControlsInTheClear(page: Page, container: Locator) {
  const { width, height } = page.viewportSize()!;
  for (const control of await container.getByRole('button').all()) {
    if (!(await control.isVisible())) continue;
    const box = (await control.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
    expect(box.y + box.height).toBeLessThanOrEqual(height + 0.5);
  }
}

test('builds sections on an empty chart from on-device audio analysis and undoes cleanly @safari', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  const library = emptyLibrary();
  const song = newSong('Blank Groove', 'Studio Session');
  const chart = newChart(song.id);
  chart.reviewed = true;
  library.songs.push(song);
  library.charts.push(chart);

  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/edit`);
  await moreAction(page, /^Reference audio/);
  await sheetOf(page).getByLabel('Audio file').setInputFiles(multiSectionWav());

  const sheet = sheetOf(page);
  await expect(sheet.getByRole('button', { name: 'Build sections from audio' })).toBeVisible({
    timeout: 15_000,
  });
  // Drummer cues (lifts/drops/stops) appear cleanly in the sheet.
  await expect(sheet.getByText('Drummer cues')).toBeVisible();
  await sheet.getByRole('button', { name: 'Build sections from audio' }).click();

  await expect(
    sheet.getByRole('status').filter({ hasText: /Built \d+ sections from audio/ }),
  ).toBeVisible();
  await expect(page.locator('.timeline-row')).toHaveCount(6);
  await expect(page.locator('.sheet-status-meta')).toHaveText('120 BPM · 4/4');

  // Undo reverts every section and the adopted tempo cleanly.
  await sheet.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('.timeline-row')).toHaveCount(0);

  await pillAtRest(page);
  expect((await new AxeBuilder({ page }).include('dialog[open]').analyze()).violations).toEqual([]);
});

test('offers non-destructive bar fitting and metre suggestions on an existing chart', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  const library = emptyLibrary();
  const song = newSong('Waltz Study', 'Three Four');
  const chart = newChart(song.id);
  chart.content.bpm = 108;
  chart.content.meter = '4/4';
  chart.content.sections = [
    { ...newSection('Intro', 'intro'), bars: 6, barsAuto: false, notes: 'Keep manual bars' },
    { ...newSection('Verse', 'verse'), bars: null },
  ];
  chart.reviewed = true;
  library.songs.push(song);
  library.charts.push(chart);

  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/edit`);
  await moreAction(page, /^Reference audio/);

  const waltzWav = samplesToWav(
    structuredSong({
      bpm: 108,
      meter: '3/4',
      sections: [
        { bars: 4, chords: [220, 262], energy: 0.3, density: 'sparse' },
        { bars: 12, chords: [262, 330, 392], energy: 0.85, density: 'heavy' },
      ],
    }),
    'waltz.wav',
  );
  await sheetOf(page).getByLabel('Audio file').setInputFiles(waltzWav);

  const sheet = sheetOf(page);
  await expect(sheet.getByRole('button', { name: 'Use 3/4' })).toBeVisible({ timeout: 15_000 });
  await sheet.getByRole('button', { name: 'Use 3/4' }).click();
  await expect(page.locator('.sheet-status-meta')).toHaveText('108 BPM · 3/4');

  // Auto/unset bars can be fitted without touching the manual 6-bar Intro!
  const fitBtn = sheet.getByRole('button', { name: /^Fit \d+ bar counts? to audio$/ });
  await expect(fitBtn).toBeVisible();
  await fitBtn.click();
  await expect(page.locator('.timeline-row').first()).toContainText('6');
  await expect(page.locator('.timeline-row').first()).toContainText('Keep manual bars');
});

test('tap-to-split carves, nudges, merges and undoes on phone and desktop with zero height jump @safari', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  const library = emptyLibrary();
  const song = newSong('Split Session', 'The Clicks');
  const chart = newChart(song.id);
  chart.content.bpm = 120;
  chart.content.meter = '4/4';
  chart.content.sections = [
    { ...newSection('Intro', 'intro'), bars: 8, barsAuto: false },
    { ...newSection('Verse', 'verse'), bars: 8, barsAuto: false },
  ];
  chart.reviewed = true;
  library.songs.push(song);
  library.charts.push(chart);

  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/edit`);
  await moreAction(page, /^Reference audio/);
  await sheetOf(page).getByLabel('Audio file').setInputFiles(multiSectionWav());
  await expect(sheetOf(page).getByRole('button', { name: 'Tap to split' })).toBeVisible({
    timeout: 15_000,
  });

  // Launching Tap to split from the sheet closes the sheet, expands the tape, and opens Split mode!
  await sheetOf(page).getByRole('button', { name: 'Tap to split' }).click();
  await expect(sheetOf(page)).toHaveCount(0);
  const stage = stageOf(page);
  await expect(stage.getByRole('button', { name: /^Split/ })).toBeVisible();
  await expect(stage).not.toHaveAttribute('data-sliding');
  await expectControlsInTheClear(page, stage);

  // Toggling Done ↔ Split holds the exact same stage height (zero single-frame layout jump).
  const splitHeight = (await stage.boundingBox())!.height;
  await stage.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(stage.getByRole('button', { name: 'Split sections' })).toBeVisible();
  const normalHeight = (await stage.boundingBox())!.height;
  expect(Math.abs(normalHeight - splitHeight)).toBeLessThanOrEqual(1);
  await expectControlsInTheClear(page, stage);

  // Re-enter Split mode, seek to 8s (bar 4 of the 8-bar Intro at 120 BPM = 2s/bar), and tap Split here!
  await stage.getByRole('button', { name: 'Split sections' }).click();
  await railOf(page).focus();
  await railOf(page).press('ArrowRight'); // 5s → bar 2.5 → snaps to bar 3
  await stage.getByRole('button', { name: /^Split/ }).click();
  await expect(page.locator('.timeline-row')).toHaveCount(3);
  await expect(page.locator('.timeline-row').nth(0)).toContainText('3');
  await expect(page.locator('.timeline-row').nth(1)).toContainText('5');

  // Nudge the boundary +1 bar (3·5 → 4·4).
  await stage.getByRole('button', { name: /Move boundary .* 1 bar later/ }).click();
  await expect(page.locator('.timeline-row').nth(0)).toContainText('4');
  await expect(page.locator('.timeline-row').nth(1)).toContainText('4');

  // Merge restores 2 sections, Undo brings 3 back!
  await stage.getByRole('button', { name: /^Merge/ }).click();
  await expect(page.locator('.timeline-row')).toHaveCount(2);
  await stage.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('.timeline-row')).toHaveCount(3);

  // Axe accessibility check in Split mode on narrow phone.
  expect(
    (await new AxeBuilder({ page }).include('[data-reference-stage]').analyze()).violations,
  ).toEqual([]);

  // Keyboard shortcut `Escape` exits Split mode.
  await page.keyboard.press('Escape');
  await expect(stage.getByRole('button', { name: 'Split sections' })).toBeVisible();

  // Keyboard focus stays inside the chip row when switching Split ↔ Done via Enter.
  const splitBtn = stage.getByRole('button', { name: 'Split sections' });
  await splitBtn.focus();
  await page.keyboard.press('Enter');
  await expect(stage.getByRole('button', { name: /^Split here/ })).toBeFocused();
  await stage.getByRole('button', { name: 'Done', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(splitBtn).toBeFocused();

  // Check landscape viewport too: Split bar stays open with 0px height jump across toast open AND
  // close spring, and launching Tap to split from Hidden opens expanded on 667x375 and 667x331!
  await page.setViewportSize(LANDSCAPE);
  await handleOf(page).waitFor({ state: 'visible' });
  await stage.getByRole('button', { name: 'Split sections' }).click();
  const baseLandscapeHeight = (await stage.boundingBox())!.height;
  // Sample stage height every rAF while a toast opens and is dismissed to catch closing-spring jumps.
  const sampling = page.evaluate(
    () =>
      new Promise<number[]>((resolve) => {
        const heights: number[] = [];
        const start = performance.now();
        const step = () => {
          const el = document.querySelector('[data-reference-stage]');
          if (el) heights.push(Math.round(el.getBoundingClientRect().height));
          if (performance.now() - start < 700) requestAnimationFrame(step);
          else resolve(heights);
        };
        requestAnimationFrame(step);
      }),
  );
  await stage.getByRole('button', { name: /Move boundary .* 1 bar later/ }).click();
  const dismiss = page.getByRole('button', { name: 'Dismiss' });
  if (await dismiss.isVisible().catch(() => false)) await dismiss.click();
  const sampledHeights = await sampling;
  for (const h of sampledHeights)
    expect(Math.abs(h - Math.round(baseLandscapeHeight))).toBeLessThanOrEqual(0);
  await expect(stage.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
  await expectControlsInTheClear(page, stage);

  // Collapse to compact, hide stage, then launch Tap to split from the sheet on both 667x375
  // and short landscape 667x331 (verifying Split controls open visible and in the clear).
  for (const viewport of [LANDSCAPE, { width: 667, height: 331 }]) {
    await page.setViewportSize(viewport);
    await stage.getByRole('button', { name: 'Done', exact: true }).click();
    await handleOf(page).focus();
    await handleOf(page).press('Home');
    await stage.getByRole('button', { name: 'Hide reference audio' }).click();
    await expect(stage).toHaveCount(0);
    await moreAction(page, /^Reference audio/);
    await sheetOf(page).getByRole('button', { name: 'Tap to split' }).click();
    await expect(sheetOf(page)).toHaveCount(0);
    await expect(stage.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
    await expect(stage).not.toHaveAttribute('data-sliding');
    await expectControlsInTheClear(page, stage);
  }
});

test('reduced-motion tap-to-split works cleanly without animations', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize(DESKTOP);
  const library = emptyLibrary();
  const song = newSong('Reduced Motion', 'Calm');
  const chart = newChart(song.id);
  chart.content.bpm = 120;
  chart.content.meter = '4/4';
  chart.content.sections = [{ ...newSection('Verse', 'verse'), bars: 8, barsAuto: false }];
  chart.reviewed = true;
  library.songs.push(song);
  library.charts.push(chart);

  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/edit`);
  await moreAction(page, /^Reference audio/);
  await sheetOf(page).getByLabel('Audio file').setInputFiles(multiSectionWav());
  await expect(sheetOf(page).getByRole('button', { name: 'Tap to split' })).toBeVisible({
    timeout: 15_000,
  });
  await sheetOf(page).getByRole('button', { name: 'Tap to split' }).click();

  await railOf(page).focus();
  await railOf(page).press('ArrowRight');
  await page.keyboard.press('s');
  await expect(page.locator('.timeline-row')).toHaveCount(2);
});
