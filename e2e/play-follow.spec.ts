import { expect, test, type Page } from '@playwright/test';
import { grabPlayhead } from './playhead';
import { emptyLibrary, newChart, newSection, newSong, type Library } from '../src/lib/model';
import { attachLyricTiming, parseLyrics } from '../src/lib/sectioning';
import { setlistFixture } from './setlist-fixture';

async function importLibrary(page: Page, library: Library) {
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'play-follow-v1.json',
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

/** A 120 BPM 4/4 chart: Intro 4 bars (8s), then 4- and 8-bar sections. */
function timedLibrary(bpm: number | null = 120, repeat = 1) {
  const library = emptyLibrary();
  const song = newSong('Northern Lines', 'The Tempos');
  const chart = newChart(song.id);
  chart.content.bpm = bpm;
  chart.content.meter = '4/4';
  chart.content.sections = [
    ['Intro', 'intro', 4],
    ['Verse 1', 'verse', 8],
    ['Pre-chorus', 'pre-chorus', 4],
    ['Chorus 1', 'chorus', 8],
    ['Verse 2', 'verse', 8],
    ['Pre-chorus', 'pre-chorus', 4],
    ['Chorus 2', 'chorus', 8],
    ['Bridge', 'bridge', 8],
    ['Chorus 3', 'chorus', 8],
    ['Outro', 'outro', 4],
  ]
    .flatMap((row) => Array.from({ length: repeat }, () => row))
    .map(([name, role, bars]) => ({
      ...newSection(name as string, role as never),
      bars: bars as number,
      notes: 'Keep it steady',
    }));
  chart.reviewed = true;
  library.songs.push(song);
  library.charts.push(chart);
  return { library, chart };
}

async function setPrefs(page: Page, values: Record<string, unknown>) {
  await page.evaluate((values) => {
    const key = 'drumcharter:prefs:v1';
    const prefs = JSON.parse(localStorage.getItem(key) ?? '{}');
    localStorage.setItem(key, JSON.stringify({ ...prefs, ...values }));
  }, values);
}

async function skipCountIn(page: Page) {
  // No count-in, so the timer starts on the tap.
  await setPrefs(page, { countInLength: 'none' });
}

test('Play in gig mode counts time into bars and sections, pauses, and stops', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  const { library, chart } = timedLibrary();
  await importLibrary(page, library);
  await skipCountIn(page);
  await page.goto(`/charts/${chart.id}/play`);
  const shelf = page.locator('.pill-shelf');
  const play = shelf.getByRole('button', { name: /^Play 120 BPM$/ });
  await expect(play).toBeVisible();
  await play.click();

  await expect(shelf).toContainText('Intro');
  // At 120 BPM in 4/4 the 4-bar intro lasts 8 seconds.
  await page.clock.runFor(9_000);
  await expect(shelf).toContainText('Verse 1');
  await expect(shelf).toContainText('bar 1');
  await page.clock.runFor(16_000);
  await expect(shelf).toContainText('Pre-chorus');

  await shelf.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(shelf.getByRole('button', { name: 'Resume', exact: true })).toBeFocused();
  await page.clock.runFor(20_000);
  await expect(shelf).toContainText('Pre-chorus');

  await shelf.getByRole('button', { name: 'Start again' }).click();
  await expect(shelf.getByRole('button', { name: /^Play 120 BPM$/ })).toBeFocused();
});

test('the end of the song stops at the end and Done returns to idle', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  const { library, chart } = timedLibrary();
  await importLibrary(page, library);
  await skipCountIn(page);
  await page.goto(`/charts/${chart.id}/play`);
  const shelf = page.locator('.pill-shelf');
  await shelf.getByRole('button', { name: /^Play 120 BPM$/ }).click();
  // 64 bars at 120 BPM in 4/4 last 2:08.
  // Jump the clock rather than simulate every frame of the song.
  await page.clock.fastForward(200_000);
  await page.clock.runFor(100);
  await expect(shelf).toContainText('End');
  await expect(shelf).toContainText('2:08');
  await shelf.getByRole('button', { name: 'Done, back to the start' }).click();
  await expect(shelf.getByRole('button', { name: /^Play 120 BPM$/ })).toBeFocused();
});

test('scrolling by hand pauses following, Resume jumps back, and From here restarts at the scrolled section', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  const { library, chart } = timedLibrary(120, 3);
  await importLibrary(page, library);
  await skipCountIn(page);
  await page.goto(`/charts/${chart.id}/play`);
  const shelf = page.locator('.pill-shelf');
  await shelf.getByRole('button', { name: /^Play/ }).click();
  await page.clock.runFor(2_000);
  await page.mouse.move(200, 400);
  await page.mouse.wheel(0, 600);
  // Land well away from the Intro, as a long fling would.
  await page.evaluate(() => window.scrollTo({ top: 1200, behavior: 'instant' }));
  await expect(shelf.getByRole('button', { name: 'Follow the song' })).toBeVisible();
  await expect(shelf.getByRole('button', { name: /^Play from / })).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
  await shelf.getByRole('button', { name: 'Follow the song' }).click();
  await expect(shelf.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  // Resume goes straight back to the estimated point (the Intro) in one move.
  for (let i = 0; i < 10; i++) await page.clock.runFor(100);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(150);

  // Scrolling away again and picking From here restarts at that scrolled section.
  await page.mouse.move(200, 400);
  await page.mouse.wheel(0, 600);
  await page.evaluate(() => window.scrollTo({ top: 1200, behavior: 'instant' }));
  await page.clock.runFor(500);
  const from = shelf.getByRole('button', { name: /^Play from / });
  await expect(from).toBeVisible();
  const name = (await from.getAttribute('aria-label'))!.replace('Play from ', '');
  expect(name).not.toBe('Intro');
  await from.click();
  await expect(shelf.locator('.play-transport-name')).toHaveText(name);
  await expect(shelf).toContainText('bar 1');
});

test('the count-in pedal pauses and resumes Play instead of clicking over it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  const { library, chart } = timedLibrary();
  await importLibrary(page, library);
  await skipCountIn(page);
  await page.goto(`/charts/${chart.id}/play`);
  const shelf = page.locator('.pill-shelf');
  await shelf.getByRole('button', { name: /^Play/ }).click();
  await expect(shelf.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  // The default pedal is Space, pressed with nothing focused.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Space');
  await expect(shelf.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
  await expect(shelf.getByRole('button', { name: 'Cancel count-in' })).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect(shelf.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  // Still following: the pedal is not a hand scroll.
  await expect(shelf.getByRole('button', { name: 'Follow the song' })).toHaveCount(0);
});

test('a chart without a BPM does not start and points to the tempo controls', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { library, chart } = timedLibrary(null);
  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/edit`);
  const shelf = page.locator('.pill-shelf');
  await shelf.getByRole('button', { name: 'Play (needs a tempo)' }).click();
  await expect(shelf).toContainText('No BPM');
  await shelf.getByRole('button', { name: 'Set tempo', exact: true }).click();
  await expect(page.getByRole('dialog', { name: /Preview & tempo/ })).toBeVisible();
});

test('moving to the next song in a gig stops playback', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { library, setlist } = setlistFixture();
  library.charts[0].content.bpm = 120;
  await importLibrary(page, library);
  await skipCountIn(page);
  await page.goto(`/setlists/${setlist.id}/play/${setlist.entries[0].id}`);
  const shelf = page.locator('.pill-shelf');
  await shelf.getByRole('button', { name: /^Play/ }).click();
  await expect(shelf.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Next song/ }).click();
  await expect(page.getByRole('heading', { name: 'Paper Satellites' })).toBeVisible();
  await expect(shelf.getByRole('button', { name: 'Pause', exact: true })).toHaveCount(0);
});

test('the page follows the song down the chart', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  // Thirty two-bar sections at 240 BPM: a new row every two seconds, so the follow starts
  // within seconds. Every simulated second costs real time on a slow runner.
  const { library, chart } = timedLibrary(240, 3);
  for (const section of chart.content.sections) section.bars = 2;
  await importLibrary(page, library);
  await skipCountIn(page);
  await page.goto(`/charts/${chart.id}/play`);
  const shelf = page.locator('.pill-shelf');
  await shelf.getByRole('button', { name: /^Play 240 BPM$/ }).click();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  // Advance in small steps so each animation frame sees steady time. The follow scrolls
  // inside those frames, so the page is already there: no waiting on the wall clock.
  // Stop once it has followed far enough, within the same 30-second budget.
  const scrollY = () => page.evaluate(() => window.scrollY);
  for (let i = 0; i < 30 && (await scrollY()) <= 100; i++) await page.clock.runFor(1_000);
  expect(await scrollY()).toBeGreaterThan(100);
});

test('Play counts in 1 … 2 … 1 2 3 4 before the timer starts', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  const { library, chart } = timedLibrary();
  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/play`);
  const shelf = page.locator('.pill-shelf');
  const beat = shelf.locator('.play-transport-beat');
  // Hold the page's time still, so a slow runner can't carry the count-in past a beat
  // between steps. Play starts once its click can sound: step on until it is counting.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
  await shelf.getByRole('button', { name: /^Play 120 BPM$/ }).click();
  await expect
    .poll(async () => {
      await page.clock.runFor(16);
      return shelf.textContent();
    })
    .toContain('Count-in');
  await expect(shelf.getByRole('button', { name: 'Cancel count-in' })).toBeVisible();
  // Beats are half a second at 120 BPM: calls on beats 1 and 3, then a full bar.
  await expect(beat).toHaveText('1');
  await page.clock.runFor(1_100);
  await expect(beat).toHaveText('2');
  await page.clock.runFor(1_000);
  await expect(beat).toHaveText('1');
  await page.clock.runFor(1_500);
  await expect(beat).toHaveText('4');
  await page.clock.runFor(800);
  await expect(shelf).toContainText('Intro');
  await expect(shelf.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
});

test('every count-in beat sounds when the click audio is slow to wake', async ({ page }) => {
  // A fresh audio context on a phone can take a moment to start after the tap. Mimic that,
  // and record each click's start time against the audio clock when it was scheduled.
  await page.addInitScript(() => {
    const clicks: { when: number; now: number }[] = [];
    (window as unknown as { clicks: typeof clicks }).clicks = clicks;
    const Base = window.AudioContext;
    const resume = Base.prototype.resume;
    window.AudioContext = class extends Base {
      constructor(options?: AudioContextOptions) {
        super(options);
        void super.suspend();
      }
      resume() {
        return new Promise<void>((done) => setTimeout(done, 250)).then(() => resume.call(this));
      }
    };
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (when = 0) {
      clicks.push({ when, now: this.context.currentTime });
      return start.call(this, when);
    };
  });
  await page.setViewportSize({ width: 390, height: 844 });
  const { library, chart } = timedLibrary();
  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/play`);
  const shelf = page.locator('.pill-shelf');
  await shelf.getByRole('button', { name: /^Play 120 BPM$/ }).click();
  await expect(shelf).toContainText('Count-in');
  await expect(shelf.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  // A called count-in in 4/4 clicks 1 … 2 … then 1 2 3 4: six clicks, none already past.
  const clicks = await page.evaluate(() => (window as unknown as { clicks: [] }).clicks);
  expect(clicks).toHaveLength(6);
  for (const { when, now } of clicks as { when: number; now: number }[]) {
    expect(when).toBeGreaterThanOrEqual(now);
  }
});

test('a Silent click still counts in, with the screen edges keeping time', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  const { library, chart } = timedLibrary();
  await importLibrary(page, library);
  await setPrefs(page, { clickSound: 'silent', countInLength: '1bar' });
  await page.goto(`/charts/${chart.id}/play`);
  const shelf = page.locator('.pill-shelf');
  await shelf.getByRole('button', { name: /^Play 120 BPM$/ }).click();
  await expect(shelf).toContainText('Count-in');
  await expect(page.locator('.beat-flash-edge[data-beat]')).toHaveCount(1);
  await page.clock.runFor(2_500);
  await expect(shelf).toContainText('Intro');
});

test('Click during Play keeps the beat under the song until it pauses', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  const { library, chart } = timedLibrary();
  await importLibrary(page, library);
  // Silent, so the beat shows as the screen-edge flash.
  await setPrefs(page, { clickSound: 'silent', countInLength: 'none', playClick: true });
  await page.goto(`/charts/${chart.id}/play`);
  const shelf = page.locator('.pill-shelf');
  const flash = page.locator('.beat-flash-edge[data-beat]');
  await shelf.getByRole('button', { name: /^Play 120 BPM$/ }).click();
  // Well past any count-in, every beat still flashes.
  await page.clock.runFor(10_000);
  await expect(flash).toHaveCount(1);
  await page.clock.runFor(500);
  await expect(flash).toHaveCount(1);
  await shelf.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.clock.runFor(1_000);
  await expect(flash).toHaveCount(0);
});

test('Click in the Audio pill runs until stopped, even after Play has ended', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  const { library, chart } = timedLibrary();
  chart.content.sections = chart.content.sections.slice(0, 1);
  await importLibrary(page, library);
  await setPrefs(page, { clickSound: 'silent', countInLength: 'none' });
  await page.goto(`/charts/${chart.id}/edit`);
  const shelf = page.locator('.pill-shelf');
  await shelf.getByRole('button', { name: /^Play/ }).click();
  // The 4-bar intro is 8 seconds.
  await page.clock.runFor(9_000);
  await expect(shelf.getByRole('button', { name: 'Play again from the start' })).toBeVisible();
  await page.getByRole('button', { name: /Show preview and tap tempo/ }).click();
  const ribbon = page.locator('.audio-ribbon');
  await ribbon.getByRole('button', { name: 'Start click, 120 BPM', exact: true }).click();
  const stop = ribbon.getByRole('button', { name: 'Stop click, 120 BPM', exact: true });
  await expect(stop).toHaveAttribute('aria-pressed', 'true');
  // Far past any count-in it is still going, counting beats.
  await page.clock.runFor(6_000);
  await expect(stop).toHaveAttribute('aria-pressed', 'true');
  await expect(stop).toHaveText(/Click\s*[1-4]/);
  await stop.click();
  await expect(
    ribbon.getByRole('button', { name: 'Start click, 120 BPM', exact: true }),
  ).toHaveAttribute('aria-pressed', 'false');
});

test('a lyrics-only song with timestamps follows its timed lines', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  const library = emptyLibrary();
  const song = newSong('Paper Lanterns', 'Mira Vale');
  const lines = [
    'Lanterns over empty streets',
    'Footsteps falling into time',
    'Paper in the morning',
  ];
  const source = attachLyricTiming(
    parseLyrics(lines.join('\n'), 'lrclib'),
    '[00:04.00]Lanterns over empty streets\n[00:08.00]Footsteps falling into time\n[00:12.00]Paper in the morning',
    20,
  );
  const chart = newChart(song.id, source);
  chart.content.sections = [];
  chart.view = 'lyrics';
  chart.reviewed = true;
  library.songs.push(song);
  library.charts.push(chart);
  await importLibrary(page, library);
  await skipCountIn(page);
  await page.goto(`/charts/${chart.id}/play`);
  const shelf = page.locator('.pill-shelf');
  await shelf.getByRole('button', { name: /^Play/ }).click();
  const current = page.locator('[data-follow-current="true"]');
  await expect(shelf).toContainText('Line 1');
  await expect(current).toHaveText('Lanterns over empty streets');
  await page.clock.runFor(9_000);
  await expect(shelf).toContainText('Line 2');
  await expect(current).toHaveText('Footsteps falling into time');
});

/** A 120 BPM chart whose two sections own the lyric lines of a untimed source. */
function lyricLibrary() {
  const library = emptyLibrary();
  const song = newSong('Harbour Lights', 'The Tempos');
  const source = parseLyrics(
    'Ropes along the harbour\nLights across the bay\nHold on to the evening\nDo not drift away',
    'manual',
  );
  const chart = newChart(song.id, source);
  chart.content.bpm = 120;
  chart.content.meter = '4/4';
  chart.content.sections = [
    { ...newSection('Verse', 'verse', structuredClone(source.lines.slice(0, 2))), bars: 8 },
    { ...newSection('Chorus', 'chorus', structuredClone(source.lines.slice(2))), bars: 8 },
  ];
  chart.reviewed = true;
  library.songs.push(song);
  library.charts.push(chart);
  return { library, chart };
}

test("a section's lyrics stop following, and Resume returns to the whole song", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  const { library, chart } = lyricLibrary();
  await importLibrary(page, library);
  await skipCountIn(page);
  await page.goto(`/charts/${chart.id}/play`);
  const shelf = page.locator('.pill-shelf');
  await shelf.getByRole('button', { name: /^Play/ }).click();
  await page.getByRole('button', { name: /^Read Chorus/ }).click();
  await expect(shelf.getByRole('button', { name: 'Follow the song' })).toBeVisible();
  await shelf.getByRole('button', { name: 'Follow the song' }).click();
  await expect(shelf.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  // The whole song's lyrics are back, with the current section's lines marked.
  await expect(page.getByText('Ropes along the harbour')).toBeVisible();
  await expect(page.locator('[data-follow-current="true"]').first()).toHaveText(
    'Ropes along the harbour',
  );
});

test('editing cues pauses playback', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { library, chart } = lyricLibrary();
  chart.view = 'lyrics';
  await importLibrary(page, library);
  await skipCountIn(page);
  await page.goto(`/charts/${chart.id}/edit`);
  const shelf = page.locator('.pill-shelf');
  await shelf.getByRole('button', { name: /^Play/ }).click();
  await expect(shelf.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Edit cues' }).click();
  await page.getByRole('button', { name: /^Done/ }).first().click();
  await expect(shelf.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
});

test('the playing dot follows a drag through Both and releases without losing the new beat', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { library, chart } = lyricLibrary();
  await importLibrary(page, library);
  await skipCountIn(page);
  await page.goto(`/charts/${chart.id}/edit`);
  await expect(page.locator('.timeline[data-paired="true"]')).toBeVisible();
  const shelf = page.locator('.pill-shelf');
  await shelf.getByRole('button', { name: 'Play', exact: true }).click();
  const dot = await grabPlayhead(page);
  const samples: number[] = [];
  for (const row of [0, 1]) {
    for (const progress of [0.25, 0.5, 0.75]) {
      await dot.row(row, progress);
      await expect.poll(dot.time).toBeGreaterThanOrEqual(row * 16 + progress * 16 - 1);
      samples.push(await dot.time());
    }
  }
  expect(samples.every((time, i) => !i || time > samples[i - 1])).toBe(true);
  await expect(page.locator('.timeline-row[aria-current="step"]')).toContainText('Chorus');
  await expect(shelf).toContainText('Chorus');
  await expect(shelf).toContainText(/bar [67]/);
  await expect(dot.label).toHaveText(/Chorus 1 · bar [67]/);
  await expect(dot.label).toBeInViewport({ ratio: 1 });
  const landed = await dot.time();
  await page.mouse.up();
  await expect(dot.label).toBeHidden();
  await expect(shelf.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect.poll(dot.time).toBeGreaterThan(landed);
  await expect(shelf).toContainText('Chorus');
});

test('a stationary finger at either edge keeps scrubbing a paused gig chart until released', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { library, chart } = timedLibrary(120, 4);
  await importLibrary(page, library);
  await skipCountIn(page);
  await page.goto(`/charts/${chart.id}/play`);
  const shelf = page.locator('.pill-shelf');
  await shelf.getByRole('button', { name: /^Play/ }).click();
  await shelf.getByRole('button', { name: 'Pause', exact: true }).click();
  const dot = await grabPlayhead(page);
  const dock = (await page.locator('.pill-dock-stage').boundingBox())!;
  const header = (await page.locator('.sheet-head').boundingBox())!;
  await dot.move(dock.y + dock.height / 2);
  await expect(dot.label).toBeVisible();
  await expect(shelf.getByRole('button', { name: 'Start again' })).toBeVisible();
  const label = (await dot.label.boundingBox())!;
  expect(label.y + label.height).toBeLessThan(dock.y);
  await expect(dot.label).toBeInViewport({ ratio: 1 });
  const scroll = () => page.evaluate(() => scrollY);
  await expect.poll(scroll).toBeGreaterThan(0);
  const midway = await scroll();
  await expect.poll(scroll).toBeGreaterThan(midway);
  await expect(page.locator('.timeline-row').last()).toHaveAttribute('aria-current', 'step');
  const down = await dot.time();
  await dot.move(header.y + header.height + 5);
  await expect.poll(scroll).toBeLessThan(midway);
  await expect.poll(dot.time).toBeLessThan(down);
  expect((await dot.label.boundingBox())!.y).toBeGreaterThan(header.y + header.height);
  await dot.row(1);
  await expect(shelf).toContainText('Intro');
  await page.mouse.up();
  await expect(shelf.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
  const landed = await dot.time();
  await dot.head.press('Home');
  await expect.poll(dot.time).toBe(0);
  expect(landed).toBeGreaterThan(0);
  await dot.head.press('ArrowDown');
  await expect.poll(dot.time).toBe(1);
  await shelf.getByRole('button', { name: 'Start again' }).click();
  await expect(dot.head).toHaveCount(0);
});

test('a long press picks up the live beat and a low release glides back into follow', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install();
  const { library, chart } = timedLibrary(120, 4);
  await importLibrary(page, library);
  await skipCountIn(page);
  await page.goto(`/charts/${chart.id}/edit`);
  await page.locator('.pill-shelf').getByRole('button', { name: 'Play', exact: true }).click();
  const dot = await grabPlayhead(page);
  const initial = (await dot.head.boundingBox())!;
  await page.clock.runFor(2500);
  const beat = await dot.time();
  await dot.move(initial.y + initial.height);
  await page.clock.runFor(50);
  await expect(dot.label).toBeVisible();
  expect(await dot.time()).toBeGreaterThanOrEqual(beat);
  const dock = (await page.locator('.pill-dock-stage').boundingBox())!;
  await dot.move(dock.y / 2);
  await page.evaluate(() => window.scrollBy(0, innerHeight));
  const scrolled = await page.evaluate(() => window.scrollY);
  await dot.move(dock.y + dock.height / 2);
  await page.clock.runFor(200);
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(scrolled);
  await page.mouse.up();
  await page.clock.runFor(150);
  await expect(dot.label).toBeHidden();
  expect((await dot.head.boundingBox())!.y).toBeGreaterThan(dock.y / 2);
});

test('a paused chart dot stays visible through untimed cues and accepts small trackpad steps', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install();
  const { library, chart } = timedLibrary(120, 3);
  const sections = chart.content.sections;
  Object.assign(sections[7], { titleMode: 'custom', name: 'Half-time breakdown' });
  Object.assign(sections[8], { barsAuto: true, barsConfident: false });
  sections.splice(
    8,
    0,
    ...Array.from({ length: 20 }, () => ({
      ...newSection(),
      cue: true,
      expression: 'Wait for the next downbeat',
    })),
  );
  await importLibrary(page, library);
  await skipCountIn(page);
  await page.goto(`/charts/${chart.id}/edit`);
  const shelf = page.locator('.pill-shelf');
  await shelf.getByRole('button', { name: 'Play', exact: true }).click();
  await shelf.getByRole('button', { name: 'Pause', exact: true }).click();
  const resume = shelf.getByRole('button', { name: 'Resume', exact: true });
  const initial = (await resume.boundingBox())!;
  const dot = await grabPlayhead(page);
  await dot.row(6);
  const readout = shelf.locator('.play-transport-readout');
  await expect(readout).toHaveText('Pre-chorus 1');
  expect(await readout.locator('strong').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await dot.row(7);
  await expect(dot.label).toContainText('Half-time breakdown');
  await expect(dot.label).toBeInViewport({ ratio: 1 });
  const name = dot.label.locator('span').first();
  expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const head = (await dot.head.boundingBox())!;
  const caption = (await dot.label.boundingBox())!;
  expect(caption.x).toBeGreaterThan(head.x + head.width);
  // It covers the name underneath from its first letter.
  const title = page.locator('.timeline-row').nth(7).getByText('Half-time breakdown');
  const letters = await title.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect().x;
  });
  expect(caption.x).toBeLessThanOrEqual(letters);
  expect((await resume.boundingBox())!.x).toBe(initial.x);

  // Cue rows share the time of the next downbeat, which is still off screen.
  const dock = (await page.locator('.pill-dock-stage').boundingBox())!;
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await dot.move(dock.y + dock.height / 2);
  await page.clock.runFor(100);
  await expect(dot.label).toHaveText(/Pre-chorus 2 · ~bar 1/);
  const boundary = await dot.time();
  const label = (await dot.label.boundingBox())!;
  expect(label.y + label.height).toBeLessThan(dock.y);
  await expect(page.locator('.timeline-row[aria-current="step"]')).not.toBeInViewport();
  // Near the gentle end of the ramp, each two-pixel nudge adds to the glide.
  await dot.move(dock.y - 72);
  await page.clock.runFor(32);
  const start = await page.evaluate(() => scrollY);
  for (let i = 0; i < 10; i++) {
    await page.evaluate(() => window.scrollBy(0, 2));
    await page.clock.runFor(16);
  }
  expect(await page.evaluate(() => scrollY)).toBeGreaterThanOrEqual(start + 20);
  expect(await dot.time()).toBe(boundary);
  await page.mouse.up();
  await page.clock.runFor(50);
  await expect(dot.head).toBeInViewport({ ratio: 1 });
  await expect(dot.label).toBeHidden();
});

for (const width of [360, 430, 1280]) {
  test(`the shelf controls hold still on Pause, Resume and a paused drag at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const { library, chart } = timedLibrary();
    const long = 'Half-time instrumental before the last chorus';
    Object.assign(chart.content.sections[2], { titleMode: 'custom', name: long });
    await importLibrary(page, library);
    await skipCountIn(page);
    await page.goto(`/charts/${chart.id}/edit`);
    const shelf = page.locator('.pill-shelf');
    const button = (name: string) => shelf.getByRole('button', { name, exact: true });
    await button('Play').click();
    const left = async (name: string) => (await button(name).boundingBox())!.x;
    const pause = await left('Pause');
    const mixer = await left('Mixer');
    await button('Pause').click();
    const start = (await button('Start again').boundingBox())!;
    const dot = await grabPlayhead(page);
    for (const [row, name] of [
      [1, 'Verse 1'],
      [2, long],
      [3, 'Chorus 1'],
    ] as const) {
      await dot.row(row);
      await expect(shelf.locator('.play-transport-name')).toHaveText(name);
      expect(await left('Resume')).toBe(pause);
      expect(await button('Start again').boundingBox()).toEqual(start);
      expect(await left('Mixer')).toBe(mixer);
      if (name !== long || width < 1280) continue;
      const label = dot.label.locator('span').first();
      expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    await page.mouse.up();
    await button('Resume').click();
    expect(await left('Pause')).toBe(pause);
    expect(await left('Mixer')).toBe(mixer);
  });
}

test('a playing drop among untimed cues brings the next section straight into view', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install();
  const { library, chart } = timedLibrary();
  chart.content.sections.splice(
    1,
    0,
    ...Array.from({ length: 30 }, () => ({
      ...newSection(),
      cue: true,
      expression: 'Wait for the next downbeat',
    })),
  );
  await importLibrary(page, library);
  await skipCountIn(page);
  await page.goto(`/charts/${chart.id}/edit`);
  await page.locator('.pill-shelf').getByRole('button', { name: 'Play', exact: true }).click();
  const dot = await grabPlayhead(page);
  await dot.row(4);
  await page.clock.runFor(50);
  await expect(dot.label).toContainText('Verse 1');
  const current = page.locator('.timeline-row[aria-current="step"]');
  await expect(current).not.toBeInViewport();
  await page.mouse.up();
  await page.clock.runFor(500);
  await expect(current).toContainText('Verse 1');
  await expect(current).toBeInViewport();
  await expect(dot.head).toBeInViewport({ ratio: 1 });
});
