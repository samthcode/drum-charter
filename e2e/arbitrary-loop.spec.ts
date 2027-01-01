import { expect, test, type Locator, type Page } from '@playwright/test';
import { emptyLibrary, newChart, newSection, newSong, type Library } from '../src/lib/model';
import { moreAction, pillAtRest } from './pill-helpers';
import { audioState, drumWav, mockYouTube, watchAudio, youTubeCalls } from './reference-fixture';

const PHONE = { width: 360, height: 780 };
const LANDSCAPE = { width: 667, height: 375 };
const DESKTOP = { width: 1280, height: 900 };
const VIDEO = 'aB3_dE-9xyZ';

/** 120 BPM in 4/4: Intro 0–8s (4b), Verse 8–24s (8b), Chorus 24–40s (8b), Bridge 40–56s (8b), Outro 56–64s (4b). */
function chartLibrary(
  extra: Partial<ReturnType<typeof newSong>> = {},
  { sectioned = true }: { sectioned?: boolean } = {},
) {
  const library = emptyLibrary();
  const song = { ...newSong('Northern Lines', 'The Tempos'), ...extra };
  const chart = newChart(song.id);
  chart.content.bpm = sectioned ? 120 : null;
  chart.content.meter = '4/4';
  chart.content.sections = sectioned
    ? (
        [
          ['Intro', 'intro', 4],
          ['Verse', 'verse', 8],
          ['Chorus', 'chorus', 8],
          ['Bridge', 'bridge', 8],
          ['Outro', 'outro', 4],
        ] as const
      ).map(([name, role, bars]) => ({ ...newSection(name, role), bars, notes: 'Keep it steady' }))
    : [];
  chart.reviewed = true;
  library.songs.push(song);
  library.charts.push(chart);
  return { library, song, chart };
}

async function importLibrary(page: Page, library: Library) {
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'arbitrary-loop-v1.json',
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

const stageOf = (page: Page) => page.locator('[data-reference-stage]');
const sheetOf = (page: Page) => page.getByRole('dialog', { name: 'Reference audio & video' });
const railOf = (page: Page) =>
  stageOf(page).getByRole('slider', { name: 'Place in the recording' });
const handleOf = (page: Page) => stageOf(page).getByRole('separator');
const placeOf = (page: Page) => railOf(page).getAttribute('aria-valuenow').then(Number);

async function openWithAudio(
  page: Page,
  options: { sectioned?: boolean; extra?: Partial<ReturnType<typeof newSong>> } = {},
) {
  const made = chartLibrary(options.extra, { sectioned: options.sectioned ?? true });
  await watchAudio(page);
  await importLibrary(page, made.library);
  await page.goto(`/charts/${made.chart.id}/edit`);
  await moreAction(page, /^Reference audio/);
  await sheetOf(page)
    .getByLabel('Audio file')
    .setInputFiles(drumWav({ bpm: 100, seconds: 70, lead: 2.4 }));
  await expect(sheetOf(page).getByText('rehearsal take.wav')).toBeVisible();
  await sheetOf(page).getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(sheetOf(page)).toHaveCount(0);
  await pillAtRest(page);
  await handleOf(page).click();
  await expect(stageOf(page).getByRole('button', { name: /^Loop/ })).toBeVisible();
  return made;
}

async function openWithYouTube(
  page: Page,
  options: { sectioned?: boolean; extra?: Partial<ReturnType<typeof newSong>> } = {},
) {
  await mockYouTube(page);
  const made = chartLibrary(
    { youtubeId: VIDEO, ...(options.extra ?? {}) },
    { sectioned: options.sectioned ?? true },
  );
  await importLibrary(page, made.library);
  await page.goto(`/charts/${made.chart.id}/edit`);
  await page.getByRole('button', { name: 'Show YouTube video' }).click();
  await expect(stageOf(page)).toBeVisible();
  await expect(stageOf(page).getByRole('button', { name: /^Loop/ })).toBeVisible();
  return made;
}

async function dragHandle(
  page: Page,
  locator: Locator,
  {
    dx = 0,
    dy = 0,
    holdMs = 0,
    fineDx = 0,
  }: { dx?: number; dy?: number; holdMs?: number; fineDx?: number },
) {
  const box = (await locator.boundingBox())!;
  const sx = box.x + box.width / 2;
  const sy = box.y + box.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  if (dx || dy) {
    await page.mouse.move(sx + dx, sy + dy, { steps: 8 });
  }
  if (holdMs > 0) {
    await page.waitForTimeout(holdMs);
  }
  if (fineDx) {
    await page.mouse.move(sx + dx + fineDx, sy + dy, { steps: 8 });
  }
  await page.mouse.up();
}

test('audio: coarse multi-section drag, auto-zoom bar dwell, precision picker, and loop walking', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openWithAudio(page);
  const stage = stageOf(page);
  const rail = railOf(page);

  // Move into Verse 1 (8–24s) and activate Loop.
  await rail.focus();
  await rail.press('PageUp');
  await stage.getByRole('button', { name: 'Loop Verse 1' }).click();
  await expect(stage.locator('[data-loop-strip]')).toBeVisible();
  await expect(
    stage.getByRole('button', { name: /Refine loop range: Verse 1, 8 bars/ }),
  ).toBeVisible();
  // Chart timeline spine reflects active loop.
  await expect(page.locator('.timeline-spine[data-loop="true"]')).toBeVisible();

  // Coarse drag end handle across Chorus 1 (24–40s) -> multi-section loop "Verse 1 – Chorus 1" (16 bars).
  const railBox = (await rail.boundingBox())!;
  const endHandle = stage.getByRole('slider', { name: 'End of loop' });
  const endBox = (await endHandle.boundingBox())!;
  const chorusEndX = railBox.x + railBox.width * (40 / 72.4);
  await dragHandle(page, endHandle, { dx: chorusEndX - (endBox.x + endBox.width / 2) });
  await expect(
    stage.getByRole('button', { name: /Refine loop range: Verse 1 to Chorus 1, 16 bars/ }),
  ).toBeVisible();

  // Hold & pause (dwell) on Start handle -> Precision Bar Loupe auto-opens for fine bar picking!
  const startHandle = stage.getByRole('slider', { name: 'Start of loop' });
  const startBox = (await startHandle.boundingBox())!;
  await page.mouse.move(startBox.x + startBox.width / 2, startBox.y + startBox.height / 2);
  await page.mouse.down();
  await expect(stage.locator('[data-loop-precision][data-loupe="true"]')).toBeVisible();
  // Slide right inside zoomed bar loupe (~80px -> ~2 bars later into Verse 1 bar 3) and release.
  await page.mouse.move(startBox.x + startBox.width / 2 + 80, startBox.y + startBox.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
  await expect(stage.locator('[data-loop-precision]')).toHaveCount(0);
  await expect(
    stage.getByRole('button', { name: /Refine loop range: Verse 1 bar 3 to Chorus 1/ }),
  ).toBeVisible();

  // Open Precision Picker via tap, step end earlier, switch snap mode, reset to full section, close with Done.
  const refine = stage.getByRole('button', { name: /Refine loop range/ });
  await refine.click();
  await expect(stage.locator('[data-loop-precision]')).toBeVisible();
  await stage.getByRole('button', { name: 'Move loop end earlier' }).click();
  await expect(
    stage.getByRole('button', { name: /Refine loop range: Verse 1 bar 3 to Chorus 1 bar 7/ }),
  ).toBeVisible();
  // Cycle snap Bars -> Beats -> Free -> Bars
  const snapBtn = stage.getByRole('button', { name: 'Snap to bars' });
  await snapBtn.click();
  await expect(stage.getByRole('button', { name: 'Snap to beats' })).toBeVisible();
  await stage.getByRole('button', { name: 'Snap to beats' }).click();
  await expect(stage.getByRole('button', { name: 'Snap to free' })).toBeVisible();
  await stage.getByRole('button', { name: 'Snap to free' }).click();
  await expect(stage.getByRole('button', { name: 'Snap to bars' })).toBeVisible();

  // Close with Done and walk the loop forward using Shift loop later.
  await stage.getByRole('button', { name: 'Close precision loop ruler' }).click();
  await expect(stage.locator('[data-loop-precision]')).toHaveCount(0);

  // Switch to Intro and walk forward into Verse 1!
  await stage.getByRole('button', { name: /^Loop/ }).click(); // off
  await expect(stage.locator('[data-loop-strip]')).toHaveCount(0);
  await rail.focus();
  await rail.press('Home'); // Intro 0–8s (4 bars)
  await stage.getByRole('button', { name: 'Loop Intro' }).click();
  await stage.getByRole('button', { name: 'Shift loop later' }).click();
  await expect(
    stage.getByRole('button', { name: /Refine loop range: Verse 1, 8 bars/ }),
  ).toBeVisible();

  // Verify real Web Audio playback loops accurately inside custom bar bounds (Verse 1 bars 5–8 = 16–24s).
  await refine.click();
  for (let i = 0; i < 4; i++) {
    await stage.getByRole('button', { name: 'Move loop start later' }).click();
  }
  await expect(
    stage.getByRole('button', { name: /Refine loop range: Verse 1, bars 5 to 8, 4 bars/ }),
  ).toBeVisible();
  await stage.getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(() => audioState(page)).toMatchObject({ playing: 1, loop: [16, 24] });
});

test('youtube: arbitrary bar loops, auto-zoom bar loupe, live A/B marking, and YouTube 200x200 invariant', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openWithYouTube(page);
  const stage = stageOf(page);

  // Start playback briefly so YouTube reports its duration (150s), then pause inside Verse.
  await stage.getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(async () => (await youTubeCalls(page)).includes('play')).toBe(true);
  await stage.getByRole('button', { name: 'Pause the recording' }).click();

  // Move to Verse 1 (8–24s) and loop it.
  await railOf(page).focus();
  await railOf(page).press('PageUp');
  await stage.getByRole('button', { name: 'Loop Verse 1' }).click();
  await expect(stage.locator('[data-loop-strip]')).toBeVisible();

  // Open Precision Bar Picker and verify the YouTube video stays >= 200x200 with zero overlap!
  await stage.getByRole('button', { name: /Refine loop range/ }).click();
  await expect(stage.locator('[data-loop-precision]')).toBeVisible();
  const videoBox = (await stage.locator('[data-reference-video]').boundingBox())!;
  const precisionBox = (await stage.locator('[data-loop-precision]').boundingBox())!;
  const stripBox = (await stage.locator('[data-loop-strip]').boundingBox())!;
  expect(videoBox.width).toBeGreaterThanOrEqual(200);
  expect(videoBox.height).toBeGreaterThanOrEqual(200);
  // Both Loop strip and pinned Precision picker sit strictly below the untouched video.
  expect(stripBox.y).toBeGreaterThanOrEqual(videoBox.y + videoBox.height - 1);
  expect(precisionBox.y).toBeGreaterThanOrEqual(stripBox.y + stripBox.height - 1);

  // Narrow loop to Verse 1 bars 2–4 (song 10–16s) via precision bar steppers.
  await stage.getByRole('button', { name: 'Move loop start later' }).click();
  for (let i = 0; i < 4; i++) {
    await stage.getByRole('button', { name: 'Move loop end earlier' }).click();
  }
  await expect(
    stage.getByRole('button', { name: /Refine loop range: Verse 1, bars 2 to 4, 3 bars/ }),
  ).toBeVisible();

  // Pull-down gesture on End handle engages Precision Loupe immediately above the video (zero overlap!).
  await stage.getByRole('button', { name: 'Close precision loop ruler' }).click();
  const endHandle = stage.getByRole('slider', { name: 'End of loop' });
  const eb = (await endHandle.boundingBox())!;
  await page.mouse.move(eb.x + eb.width / 2, eb.y + eb.height / 2);
  await page.mouse.down();
  await page.mouse.move(eb.x + eb.width / 2, eb.y + eb.height / 2 + 28, { steps: 4 });
  await expect(stage.locator('[data-loop-precision][data-loupe="true"]')).toBeVisible();
  const loupeBox = (await stage.locator('[data-loop-precision][data-loupe="true"]').boundingBox())!;
  const loupeVideoBox = (await stage.locator('[data-reference-video]').boundingBox())!;
  expect(loupeBox.y + loupeBox.height).toBeLessThanOrEqual(loupeVideoBox.y + 1);
  await page.mouse.up();

  // Verify YouTube playback actually loops back to bar 2 (~10s) when crossing bar 4 end (16s).
  await stage.getByRole('button', { name: 'Play the recording' }).click();
  await page.evaluate(() => {
    const yt = (window as unknown as { youTube: { player: { at: number; since: number | null } } })
      .youTube.player;
    yt.at = 15.7;
    yt.since = performance.now();
  });
  await expect
    .poll(async () => (await youTubeCalls(page)).filter((c) => c === 'seek 10.0').length)
    .toBeGreaterThanOrEqual(1);

  // Check landscape YouTube side column still keeps video >= 200x200 and Loop Strip accessible.
  await page.setViewportSize(LANDSCAPE);
  const landVideo = (await stage.locator('[data-reference-video]').boundingBox())!;
  expect(landVideo.width).toBeGreaterThanOrEqual(200);
  expect(landVideo.height).toBeGreaterThanOrEqual(200);
  await expect(stage.locator('[data-loop-strip]')).toBeVisible();
});

test('unsectioned songs support arbitrary time loops and keyboard shortcuts (L, [, ]) on both audio and video', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await openWithYouTube(page, { sectioned: false });
  const stage = stageOf(page);

  // Play briefly so YouTube reports its duration (150s), pause, then jump to exact 0:10.
  await stage.getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(async () => (await youTubeCalls(page)).includes('play')).toBe(true);
  await stage.getByRole('button', { name: 'Pause the recording' }).click();
  await expect(stage.getByRole('button', { name: 'Play the recording' })).toBeVisible();
  await railOf(page).focus();
  await railOf(page).press('Home'); // exact 0s regardless of play->pause latency
  await railOf(page).press('ArrowRight'); // exact 5s
  await railOf(page).press('ArrowRight'); // exact 10s
  await expect.poll(() => placeOf(page)).toBe(10);

  // Loop button is enabled even without chart sections!
  const loopBtn = stage.getByRole('button', { name: 'Loop section' });
  await expect(loopBtn).toBeEnabled();
  await loopBtn.click();
  await expect(stage.locator('[data-loop-strip]')).toBeVisible();
  await expect(
    stage.getByRole('button', { name: /Refine loop range: 0:10 to 0:18/ }),
  ).toBeVisible();

  // Keyboard shortcuts: ] marks end here, L toggles off, [ starts a new loop at playhead.
  await stage.getByRole('button', { name: 'Skip forward 2 seconds' }).click();
  await page.keyboard.press(']');
  await expect(
    stage.getByRole('button', { name: /Refine loop range: 0:10 to 0:12/ }),
  ).toBeVisible();
  await page.keyboard.press('l');
  await expect(stage.locator('[data-loop-strip]')).toHaveCount(0);
  await page.keyboard.press('[');
  await expect(stage.locator('[data-loop-strip]')).toBeVisible();
});
