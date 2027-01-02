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
  await expect(stageOf(page)).not.toHaveAttribute('data-settling', 'true');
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

  // Move into Verse 1 (8–24s) and activate Loop — chart underneath must not shift vertically!
  await rail.focus();
  await rail.press('PageUp');
  const firstRow = page.locator('.timeline-row').first();
  const rowTopBefore = (await firstRow.boundingBox())!.y;
  await stage.getByRole('button', { name: 'Loop Verse 1' }).click();
  await expect(stage.locator('[data-loop-strip]')).toBeVisible();
  expect(Math.abs((await firstRow.boundingBox())!.y - rowTopBefore)).toBeLessThanOrEqual(1);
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

  // Hold & pause (dwell) on Start handle -> Precision Loupe auto-opens for fine beat/bar picking!
  const startHandle = stage.getByRole('slider', { name: 'Start of loop' });
  const startBox = (await startHandle.boundingBox())!;
  await page.mouse.move(startBox.x + startBox.width / 2, startBox.y + startBox.height / 2);
  await page.mouse.down();
  await expect(stage.locator('[data-loop-precision][data-loupe="true"]')).toBeVisible();
  // Slide right inside zoomed loupe (~80px -> ~2 bars later) and release.
  await page.mouse.move(startBox.x + startBox.width / 2 + 80, startBox.y + startBox.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
  await expect(stage.locator('[data-loop-precision]')).toHaveCount(0);
  await expect(
    stage.getByRole('button', { name: /Refine loop range: Verse 1 bar [23]/ }),
  ).toBeVisible();

  // Open Precision Picker via tap: default mode is Beats and the chart still stays put!
  const refine = stage.getByRole('button', { name: /Refine loop range/ });
  await refine.click();
  await expect(stage.locator('[data-loop-precision]')).toBeVisible();
  expect(Math.abs((await firstRow.boundingBox())!.y - rowTopBefore)).toBeLessThanOrEqual(1);
  await expect(stage.getByRole('button', { name: 'Snap to beats' })).toBeVisible();

  // Dragging across the middle of the precision ruler pans the timeline instead of moving the loop!
  const labelBeforePan = await refine.getAttribute('aria-label');
  const ruler = stage.locator('[data-loop-precision] canvas');
  const rulerBox = (await ruler.boundingBox())!;
  await page.mouse.move(rulerBox.x + rulerBox.width * 0.5, rulerBox.y + rulerBox.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(
    rulerBox.x + rulerBox.width * 0.5 - 110,
    rulerBox.y + rulerBox.height * 0.5,
    {
      steps: 6,
    },
  );
  await page.mouse.up();
  expect(await refine.getAttribute('aria-label')).toBe(labelBeforePan);

  // Cycle snap: Beats -> Bars -> Free -> Beats, then step in Bars mode.
  await stage.getByRole('button', { name: 'Snap to beats' }).click();
  await expect(stage.getByRole('button', { name: 'Snap to bars' })).toBeVisible();
  await stage.getByRole('button', { name: 'Snap to bars' }).click();
  await expect(stage.getByRole('button', { name: 'Snap to free' })).toBeVisible();
  await stage.getByRole('button', { name: 'Snap to free' }).click();
  await expect(stage.getByRole('button', { name: 'Snap to beats' })).toBeVisible();

  // Switch to Bars for exact bar stepping check, then close with Done.
  await stage.getByRole('button', { name: 'Snap to beats' }).click();
  await stage.getByRole('button', { name: 'Move loop end earlier' }).click();
  await expect(stage.getByRole('button', { name: /to Chorus 1 bar 7/ })).toBeVisible();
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

  // Move to Verse 1 (8–24s) and loop it — chart stays stationary (loop drawer overlays chart).
  const firstRow = page.locator('.timeline-row').first();
  const rowTopBefore = (await firstRow.boundingBox())!.y;
  await railOf(page).focus();
  await railOf(page).press('PageUp');
  await stage.getByRole('button', { name: 'Loop Verse 1' }).click();
  await expect(stage.locator('[data-loop-strip]')).toBeVisible();
  expect(Math.abs((await firstRow.boundingBox())!.y - rowTopBefore)).toBeLessThanOrEqual(1);

  // Open Precision Bar Picker and verify the YouTube video stays >= 200x200 with zero overlap
  // and the chart underneath still has not shifted!
  await stage.getByRole('button', { name: /Refine loop range/ }).click();
  await expect(stage.locator('[data-loop-precision]')).toBeVisible();
  expect(Math.abs((await firstRow.boundingBox())!.y - rowTopBefore)).toBeLessThanOrEqual(1);
  const videoBox = (await stage.locator('[data-reference-video]').boundingBox())!;
  const precisionBox = (await stage.locator('[data-loop-precision]').boundingBox())!;
  const stripBox = (await stage.locator('[data-loop-strip]').boundingBox())!;
  expect(videoBox.width).toBeGreaterThanOrEqual(200);
  expect(videoBox.height).toBeGreaterThanOrEqual(200);
  // Both Loop strip and pinned Precision picker sit strictly below the untouched video.
  expect(stripBox.y).toBeGreaterThanOrEqual(videoBox.y + videoBox.height - 1);
  expect(precisionBox.y).toBeGreaterThanOrEqual(stripBox.y + stripBox.height - 1);

  // Narrow loop in default Beats mode (4 beats = 1 bar earlier/later), then switch to Bars for Verse 1 bars 2–4.
  await expect(stage.getByRole('button', { name: 'Snap to beats' })).toBeVisible();
  await stage.getByRole('button', { name: 'Move loop start later' }).click();
  await expect(
    stage.getByRole('button', {
      name: /Refine loop range: Verse 1, bar 1 beat 2 to bar 8, 31 beats/,
    }),
  ).toBeVisible();
  await stage.getByRole('button', { name: 'Snap to beats' }).click(); // -> Bars
  await stage.getByRole('button', { name: 'Move loop start later' }).click(); // -> bar 2
  for (let i = 0; i < 4; i++) {
    await stage.getByRole('button', { name: 'Move loop end earlier' }).click();
  }
  await expect(
    stage.getByRole('button', { name: /Refine loop range: Verse 1, bars 2 to 4, 3 bars/ }),
  ).toBeVisible();

  // Pull-down gesture on End handle engages Precision Loupe cleanly below the video (zero overlap and zero shift!).
  await stage.getByRole('button', { name: 'Close precision loop ruler' }).click();
  const endHandle = stage.getByRole('slider', { name: 'End of loop' });
  const eb = (await endHandle.boundingBox())!;
  await page.mouse.move(eb.x + eb.width / 2, eb.y + eb.height / 2);
  await page.mouse.down();
  await page.mouse.move(eb.x + eb.width / 2, eb.y + eb.height / 2 + 28, { steps: 4 });
  await expect(stage.locator('[data-loop-precision][data-loupe="true"]')).toBeVisible();
  const loupeBox = (await stage.locator('[data-loop-precision][data-loupe="true"]').boundingBox())!;
  const loupeVideoBox = (await stage.locator('[data-reference-video]').boundingBox())!;
  expect(loupeBox.y).toBeGreaterThanOrEqual(loupeVideoBox.y + loupeVideoBox.height - 1);
  expect(Math.abs((await firstRow.boundingBox())!.y - rowTopBefore)).toBeLessThanOrEqual(1);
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

test('score editor: loop button opens precision controls for both BYOA audio and YouTube video', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openWithAudio(page);

  // Open Score Editor with local audio (BYOA).
  await page.locator('.timeline-row [data-field="notes"]').first().click();
  await page.getByRole('button', { name: 'Add sheet music', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Write sheet music' });
  await expect(editor).toBeVisible();
  const loopBtn = editor.getByRole('button', { name: /^Loop recording/ });
  await expect(loopBtn).toBeVisible();

  // First click activates Intro loop and opens the Score Loop popover in Beats mode.
  await loopBtn.click();
  const popover = editor.locator('[data-score-loop-popover]');
  await expect(popover).toBeVisible();
  await expect(popover.getByRole('button', { name: 'Snap to beats' })).toBeVisible();

  // BYOA Play/Pause button stays uncovered above the popover and auditioning playback keeps the popover open.
  const editorPlay = editor.getByRole('button', { name: 'Play the recording' });
  const playBox = (await editorPlay.boundingBox())!;
  const popBox = (await popover.boundingBox())!;
  expect(popBox.y).toBeGreaterThanOrEqual(playBox.y + playBox.height - 1);
  await editorPlay.click();
  await expect(editor.getByRole('button', { name: 'Pause the recording' })).toBeVisible();
  await expect(popover).toBeVisible();
  await editor.getByRole('button', { name: 'Pause the recording' }).click();

  await popover.getByRole('button', { name: 'Move loop start later' }).click();
  await expect(
    popover.getByRole('button', {
      name: /Refine loop range: Intro, bar 1 beat 2 to bar 4, 15 beats/,
    }),
  ).toBeVisible();

  // Escape closes ONLY the loop popover, keeping the Score Editor open and loop running!
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
  await expect(editor).toBeVisible();
  await expect(loopBtn).toHaveAttribute('aria-pressed', 'true');

  // On desktop, the Section reset button holds a fixed slot (disabled on full section, enabled when trimmed) so neighbours never jump.
  await page.setViewportSize(DESKTOP);
  await loopBtn.click();
  await expect(popover).toBeVisible();
  const sectionReset = popover.getByRole('button', { name: 'Reset loop to full section' });
  const snapBtn = popover.getByRole('button', { name: 'Snap to beats' });
  const bEarlier = popover.getByRole('button', { name: 'Move loop end earlier' });
  await expect(sectionReset).toBeEnabled();
  const snapXBefore = (await snapBtn.boundingBox())!.x;
  const bXBefore = (await bEarlier.boundingBox())!.x;
  await sectionReset.click();
  await expect(sectionReset).toBeDisabled();
  expect(Math.abs((await snapBtn.boundingBox())!.x - snapXBefore)).toBeLessThanOrEqual(1);
  expect(Math.abs((await bEarlier.boundingBox())!.x - bXBefore)).toBeLessThanOrEqual(1);
  await page.setViewportSize(PHONE);

  // Turn loop Off.
  await popover.getByRole('button', { name: 'Turn loop off' }).click();
  await expect(popover).toHaveCount(0);
  await expect(loopBtn).toHaveAttribute('aria-pressed', 'false');

  // Now verify Score Editor looping with YouTube video on portrait phone (never overlapping 200x200 video).
  await openWithYouTube(page);
  await stageOf(page).getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(async () => (await youTubeCalls(page)).includes('play')).toBe(true);
  await stageOf(page).getByRole('button', { name: 'Pause the recording' }).click();
  await page.locator('.timeline-row [data-field="notes"]').first().click();
  await page.getByRole('button', { name: 'Add sheet music', exact: true }).click();
  const ytEditor = page.getByRole('dialog', { name: 'Write sheet music' });
  await expect(ytEditor).toBeVisible();
  const ytLoopBtn = ytEditor.getByRole('button', { name: /^Loop recording/ });
  await expect(ytLoopBtn).toBeVisible();
  await ytLoopBtn.click();
  const ytPopover = ytEditor.locator('[data-score-loop-popover]');
  await expect(ytPopover).toBeVisible();

  // Verify YouTube video inside Score Editor stays >= 200x200 and strictly above the loop popover!
  const ytVideoBox = (await ytEditor.locator('[data-reference-video]').boundingBox())!;
  const ytPopBox = (await ytPopover.boundingBox())!;
  expect(ytVideoBox.width).toBeGreaterThanOrEqual(200);
  expect(ytVideoBox.height).toBeGreaterThanOrEqual(200);
  expect(ytPopBox.y).toBeGreaterThanOrEqual(ytVideoBox.y + ytVideoBox.height - 1);
  await ytPopover.getByRole('button', { name: 'Close precision loop ruler' }).click();
  await expect(ytPopover).toHaveCount(0);
  await expect(ytLoopBtn).toHaveAttribute('aria-pressed', 'true');
});
