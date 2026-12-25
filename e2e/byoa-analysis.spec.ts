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
const placeOf = async (page: Page) => Number(await railOf(page).getAttribute('aria-valuenow'));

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

async function watchAudio(page: Page) {
  await page.addInitScript(() => {
    const made: HTMLAudioElement[] = [];
    Object.assign(window, { madeAudio: made });
    window.Audio = class extends Audio {
      constructor(src?: string) {
        super(src);
        made.push(this);
      }
    };
  });
}

const audioState = (page: Page) =>
  page.evaluate(() => {
    const made = (window as unknown as { madeAudio: HTMLAudioElement[] }).madeAudio;
    const last = made.at(-1);
    return {
      playing: made.filter((audio) => !audio.paused).length,
      time: last?.currentTime ?? 0,
    };
  });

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

test('offers tempo, metre, drummer cues and tap-to-split in the sheet without section guesses @safari', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  const library = emptyLibrary();
  const song = newSong('Waltz Study', 'Three Four');
  const chart = newChart(song.id);
  chart.content.bpm = 108;
  chart.content.meter = '4/4';
  chart.content.sections = [
    { ...newSection('Intro', 'intro'), bars: 6, barsAuto: false, notes: 'Keep manual bars' },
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
        { bars: 12, chords: [262, 330, 392], energy: 0.9, density: 'heavy', stopAtEnd: true },
        { bars: 4, chords: [220, 196], energy: 0.25, density: 'sparse' },
      ],
    }),
    'waltz.wav',
  );
  await sheetOf(page).getByLabel('Audio file').setInputFiles(waltzWav);

  const sheet = sheetOf(page);
  await expect(sheet.getByRole('button', { name: 'Use 3/4' })).toBeVisible({ timeout: 15_000 });
  await expect(sheet.getByText('Drummer cues')).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Tap to split' })).toBeVisible();
  // Automatic section suggestions have been removed.
  await expect(sheet.getByRole('button', { name: 'Build sections from audio' })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: /^Fit .* to audio$/ })).toHaveCount(0);

  await sheet.getByRole('button', { name: 'Use 3/4' }).click();
  await expect(page.locator('.sheet-status-meta')).toHaveText('108 BPM · 3/4');

  // Undo reverts the metre cleanly.
  await sheet.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('.sheet-status-meta')).toHaveText('108 BPM · 4/4');

  await pillAtRest(page);
  expect((await new AxeBuilder({ page }).include('dialog[open]').analyze()).violations).toEqual([]);
});

test('tap-to-split holds current bar start, targets closest boundary, stops on drag, offers inline start and zooms out @safari', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await watchAudio(page);
  const library = emptyLibrary();
  const song = newSong('Split Session', 'The Clicks');
  const chart = newChart(song.id);
  chart.content.bpm = 120;
  chart.content.meter = '4/4';
  chart.content.sections = [
    { ...newSection('Intro', 'intro'), bars: 8, barsAuto: false }, // 0..16s
    { ...newSection('Verse', 'verse'), bars: 8, barsAuto: false }, // 16..32s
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

  // Zoom cycles through zoomed-out 0.25× / 0.5× and zoomed-in 2× / 4× without clipping chips on 360px.
  const zoomBtn = stage.getByRole('button', { name: /^Zoom / });
  for (const next of ['Zoom 2×', 'Zoom 4×', 'Zoom 0.25×', 'Zoom 0.5×', 'Zoom 1×']) {
    await zoomBtn.click();
    await expect(zoomBtn).toHaveText(next);
    await expectControlsInTheClear(page, stage);
  }

  // In normal mode, dragging the waveform while playing keeps playing (even if pointer leaves vertically).
  await stage.getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(async () => (await audioState(page)).playing).toBe(1);
  const tape = page.locator('[data-reference-tape]');
  const tapeBox = (await tape.boundingBox())!;
  await page.mouse.move(tapeBox.x + tapeBox.width * 0.5, tapeBox.y + tapeBox.height * 0.5);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) {
    // Drift vertically off the bottom of the waveform while dragging left.
    await page.mouse.move(
      tapeBox.x + tapeBox.width * 0.5 - i * 24,
      tapeBox.y + tapeBox.height + i * 16,
    );
  }
  await page.mouse.up();
  await expect.poll(async () => (await audioState(page)).playing).toBe(1);
  expect(await placeOf(page)).toBeGreaterThanOrEqual(3);

  // In Split mode, dragging the playhead stops playback immediately for precision work.
  await stage.getByRole('button', { name: 'Split sections' }).click();
  await page.mouse.move(tapeBox.x + tapeBox.width * 0.5, tapeBox.y + tapeBox.height * 0.5);
  await page.mouse.down();
  for (let i = 1; i <= 5; i++) {
    await page.mouse.move(tapeBox.x + tapeBox.width * 0.5 + i * 18, tapeBox.y + tapeBox.height / 2);
  }
  await page.mouse.up();
  await expect.poll(async () => (await audioState(page)).playing).toBe(0);

  // Seek to 5s (bar 2.5 inside 8-bar Intro): paused near the first boundary shows the inline
  // "Set start" prompt right by the playhead without opening the menu!
  await railOf(page).focus();
  await railOf(page).press('Home');
  await railOf(page).press('ArrowRight'); // 5s (closer to bar 1 at 0s than to seam at 16s)
  const startBtn = stage.getByRole('button', { name: /^Set song start \(bar 1\) to / });
  await expect(startBtn).toBeVisible();
  await expectControlsInTheClear(page, stage);
  await startBtn.click();
  await expect(startBtn).toHaveCount(0);
  // Undo toast puts bar 1 back to 0:00 cleanly.
  await page.locator('.pill-dock-stage').getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(startBtn).toBeVisible();

  // Split here at 5s (halfway through bar 3) holds at the start of bar 3 (4s) → 2 bars + 6 bars!
  await stage.getByRole('button', { name: /^Split here/ }).click();
  await expect(page.locator('.timeline-row')).toHaveCount(3);
  await expect(page.locator('.timeline-row').nth(0)).toContainText('2');
  await expect(page.locator('.timeline-row').nth(1)).toContainText('6');
  // Now at 5s we're 1s from the new seam at 4s (closer than bar 1 at 0s), so Start prompt hides.
  await expect(startBtn).toHaveCount(0);

  // Closest boundary is Intro 1 | Intro 2 (at 4s): +1 nudges 2·6 → 3·5.
  await stage
    .getByRole('button', { name: /Move boundary between Intro 1 and Intro 2 1 bar later/ })
    .click();
  await expect(page.locator('.timeline-row').nth(0)).toContainText('3');
  await expect(page.locator('.timeline-row').nth(1)).toContainText('5');

  // Move playhead to 15s (closer to Intro 2 | Verse at 16s than to Intro 1 | Intro 2 at 6s):
  // ±1 and Merge automatically target Intro 2 | Verse!
  await railOf(page).focus();
  await railOf(page).press('ArrowRight'); // 10s
  await railOf(page).press('ArrowRight'); // 15s
  const mergeClosest = stage.getByRole('button', { name: 'Merge Intro 2 and Verse' });
  await expect(mergeClosest).toBeVisible();
  await mergeClosest.click();
  await expect(page.locator('.timeline-row')).toHaveCount(2);
  await stage.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('.timeline-row')).toHaveCount(3);

  // Axe accessibility check in Split mode on narrow phone.
  expect(
    (await new AxeBuilder({ page }).include('[data-reference-stage]').analyze()).violations,
  ).toEqual([]);

  // Keyboard shortcut `Escape` exits Split mode, and Enter preserves focus inside the chip row.
  await page.keyboard.press('Escape');
  await expect(stage.getByRole('button', { name: 'Split sections' })).toBeVisible();
  const splitBtn = stage.getByRole('button', { name: 'Split sections' });
  await splitBtn.focus();
  await page.keyboard.press('Enter');
  await expect(stage.getByRole('button', { name: /^Split here/ })).toBeFocused();
  await stage.getByRole('button', { name: 'Done', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(splitBtn).toBeFocused();

  // Landscape checks: 0px height jump across toast open & close spring, and Hidden → Tap to split
  // opens expanded on 667x375 and 667x331.
  await page.setViewportSize(LANDSCAPE);
  await handleOf(page).waitFor({ state: 'visible' });
  await stage.getByRole('button', { name: 'Split sections' }).click();
  const baseLandscapeHeight = (await stage.boundingBox())!.height;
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

test('reduced-motion tap-to-split and inline start prompt work cleanly without animations', async ({
  page,
}) => {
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
  await expect(
    stageOf(page).getByRole('button', { name: /^Set song start \(bar 1\) to / }),
  ).toBeVisible();
  await page.keyboard.press('s');
  await expect(page.locator('.timeline-row')).toHaveCount(2);
});
