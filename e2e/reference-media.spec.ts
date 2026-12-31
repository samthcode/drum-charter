import AxeBuilder from '@axe-core/playwright';
import { grabPlayhead } from './playhead';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { newDrumSheet } from '../src/lib/drums';
import {
  emptyLibrary,
  newChart,
  newSection,
  newSong,
  now,
  uid,
  type Library,
} from '../src/lib/model';
import { parseLyrics } from '../src/lib/sectioning';
import { addChartsToSetlist } from '../src/lib/setlists';
import { silentPreview } from './audio-fixture';
import { keyboardFixture, showKeyboard } from './keyboard-fixture';
import { moreAction, pillAtRest, seeWhatIsThere } from './pill-helpers';
import { audioState, watchAudio, drumWav, mockYouTube, youTubeCalls } from './reference-fixture';

const PHONE = { width: 360, height: 780 };
const LANDSCAPE = { width: 667, height: 375 };
const DESKTOP = { width: 1280, height: 900 };
const VIDEO = 'aB3_dE-9xyZ';

/** 120 BPM in 4/4: Intro 0–8s, Verse 8–24s, Chorus 24–40s, Bridge 40–56s, Outro 56–64s. */
function chartLibrary(extra: Partial<ReturnType<typeof newSong>> = {}) {
  const library = emptyLibrary();
  const song = { ...newSong('Northern Lines', 'The Tempos'), ...extra };
  const chart = newChart(song.id);
  chart.content.bpm = 120;
  chart.content.meter = '4/4';
  chart.content.sections = (
    [
      ['Intro', 'intro', 4],
      ['Verse', 'verse', 8],
      ['Chorus', 'chorus', 8],
      ['Bridge', 'bridge', 8],
      ['Outro', 'outro', 4],
    ] as const
  ).map(([name, role, bars]) => ({ ...newSection(name, role), bars, notes: 'Keep it steady' }));
  chart.reviewed = true;
  library.songs.push(song);
  library.charts.push(chart);
  return { library, song, chart };
}

async function importLibrary(page: Page, library: Library) {
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'reference-v1.json',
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

/** Open a chart and give its song a made-up drum track at 100 BPM that starts at 2.4s. */
async function openWithAudio(
  page: Page,
  options: {
    extra?: Parameters<typeof chartLibrary>[0];
    made?: ReturnType<typeof chartLibrary>;
  } = {},
) {
  const made = options.made ?? chartLibrary(options.extra);
  await watchAudio(page);
  await importLibrary(page, made.library);
  await page.goto(`/charts/${made.chart.id}/edit`);
  await moreAction(page, /^Reference audio/);
  await sheetOf(page)
    .getByLabel('Audio file')
    .setInputFiles(drumWav({ bpm: 100, seconds: 70, lead: 2.4 }));
  await expect(sheetOf(page).getByText('rehearsal take.wav')).toBeVisible();
  await expect(sheetOf(page).getByRole('button', { name: 'Use 100 BPM' })).toBeVisible();
  return made;
}
async function closeSheet(page: Page) {
  await sheetOf(page).getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(sheetOf(page)).toHaveCount(0);
  await pillAtRest(page);
}

/** At hand-off the closing copy should meet the pill in both axes. */
async function closeToDock(page: Page, button: Locator) {
  // Measure at the hand-off itself. A slow frame can miss the entire fade.
  const [{ height, offset }] = await Promise.all([
    page.evaluate(
      () =>
        new Promise<{ height: number; offset: number }>((resolve) => {
          const observer = new MutationObserver(() => {
            const copy = document.querySelector('.pill-sheet-ghost[data-landing]');
            const dock = document.querySelector('.pill-dock-stage .pill-dock');
            if (!copy || !dock) return;
            observer.disconnect();
            const a = copy.getBoundingClientRect();
            const b = dock.getBoundingClientRect();
            resolve({
              height: a.height / b.height,
              offset: Math.abs(a.left + a.width / 2 - b.left - b.width / 2),
            });
          });
          observer.observe(document.body, { subtree: true, attributeFilter: ['data-landing'] });
        }),
    ),
    button.click(),
  ]);
  expect(height).toBeLessThan(1.5);
  expect(offset).toBeLessThan(12);
  await pillAtRest(page);
}

const sheetOf = (page: Page) => page.getByRole('dialog', { name: 'Reference audio & video' });
const stageOf = (page: Page) => page.locator('[data-reference-stage]');
const railOf = (page: Page) => page.getByRole('slider', { name: 'Place in the recording' });
const speedOf = (page: Page) => stageOf(page).getByRole('slider', { name: 'Playback speed' });
const handleOf = (page: Page) => page.getByRole('separator');
const transportOf = (page: Page) => page.locator('.play-transport');
const placeOf = async (page: Page) => Number(await railOf(page).getAttribute('aria-valuenow'));
// During the opening slide, Chromium can round the two edges of a bounding box differently.
const heightOf = (locator: Locator) => locator.evaluate((el) => el.getBoundingClientRect().height);

async function drag(page: Page, from: Locator, by: { x?: number; y?: number }, at = 0.5) {
  const box = (await from.boundingBox())!;
  const [x, y] = [box.x + box.width * at, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 8; step++)
    await page.mouse.move(x + ((by.x ?? 0) * step) / 8, y + ((by.y ?? 0) * step) / 8);
  await page.mouse.up();
}

/** Whether a chart row, by its section's name, is all in the clear, `fade` pixels above the dock. */
async function rowInTheClear(page: Page, name: string, fade = 0) {
  const row = (await page.locator('.timeline-row').filter({ hasText: name }).boundingBox())!;
  const stage = (await stageOf(page).boundingBox())!;
  const dock = (await page.locator('.pill-dock-stage').boundingBox())!;
  const covered = stage.x + stage.width > row.x ? stage.y + stage.height : 0;
  return row.y >= covered - 1 && row.y + row.height <= dock.y - fade + 1;
}
/** Every control on the stage is on the screen, whole, and none is under the dock. */
async function expectControlsInTheClear(page: Page) {
  const dock = (await page.locator('.pill-dock-stage').boundingBox())!;
  const { width, height } = page.viewportSize()!;
  for (const control of await stageOf(page).getByRole('button').all()) {
    const box = (await control.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    expect(box.x + box.width <= dock.x || box.y + box.height <= dock.y).toBe(true);
  }
}

/** How the tape looks just now, as one number. */
const tapeLook = (page: Page) =>
  page.locator('[data-reference-tape] canvas').evaluate((element) => {
    const canvas = element as HTMLCanvasElement;
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let hash = 0;
    let drawn = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i]) drawn++;
      hash = (hash * 31 + data[i] + data[i - 1]) | 0;
    }
    return { hash, share: drawn / (data.length / 4) };
  });

for (const [name, viewport] of [
  ['phone', PHONE],
  ['desktop', DESKTOP],
] as const) {
  test(`a local file plays above the chart and the chart follows it (${name})${name === 'phone' ? ' @safari' : ''}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openWithAudio(page);
    await closeSheet(page);
    await expect(stageOf(page)).toBeVisible();
    // Both sound off the same stage: nothing plays before it is asked to.
    expect((await audioState(page)).playing).toBe(0);
    expect((await tapeLook(page)).share).toBeGreaterThan(0.02);

    await stageOf(page).getByRole('button', { name: 'Play the recording' }).click();
    await expect(
      transportOf(page).getByRole('button', { name: 'Pause', exact: true }),
    ).toBeVisible();
    await expect.poll(async () => (await audioState(page)).playing).toBe(1);
    const before = await tapeLook(page);
    await expect.poll(async () => (await tapeLook(page)).hash).not.toBe(before.hash);

    // A press on the rail moves the recording and the chart together.
    const rail = (await railOf(page).boundingBox())!;
    await page.mouse.click(rail.x + rail.width * (30 / 72.4), rail.y + 8);
    await expect(transportOf(page)).toContainText('Chorus');
    expect(Math.abs((await audioState(page)).time - 30)).toBeLessThan(3);
    await expect(railOf(page)).toHaveAttribute('aria-valuetext', /Chorus/);

    // The chart's own Pause and Resume work the recording.
    await transportOf(page).getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(stageOf(page).getByRole('button', { name: 'Play the recording' })).toBeVisible();
    await expect.poll(async () => (await audioState(page)).playing).toBe(0);
    await transportOf(page).getByRole('button', { name: 'Resume', exact: true }).click();
    await expect.poll(async () => (await audioState(page)).playing).toBe(1);
    expect((await audioState(page)).time).toBeGreaterThan(29);

    // The stage covers none of the chart's own header or rows.
    const stage = (await stageOf(page).boundingBox())!;
    const head = (await page.locator('.sheet-head').boundingBox())!;
    expect(stage.width).toBeGreaterThanOrEqual(viewport.width - 1);
    expect(head.y).toBeGreaterThanOrEqual(stage.y + stage.height - 1);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);

    // Putting it away stops the sound and leaves the chart as it always was.
    await stageOf(page).getByRole('button', { name: 'Hide reference audio' }).click();
    await expect(stageOf(page)).toHaveCount(0);
    expect((await audioState(page)).playing).toBe(0);
    await expect(
      transportOf(page).getByRole('button', { name: 'Play', exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Show reference audio' }).click();
    await expect(stageOf(page)).toBeVisible();
  });
}

test('a phone on its side keeps the chart in view beside either kind of recording', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await mockYouTube(page);
  await openWithAudio(page, { extra: { youtubeId: VIDEO } });
  await closeSheet(page);
  await handleOf(page).press('End');
  await expect(handleOf(page)).toHaveAttribute('aria-valuenow', '220');

  // Turned on its side, the waveform gives the chart room.
  await page.setViewportSize(LANDSCAPE);
  const spare = async () => {
    const stage = (await stageOf(page).boundingBox())!;
    return (await page.locator('.pill-dock-stage').boundingBox())!.y - stage.y - stage.height;
  };
  await expect.poll(spare).toBeGreaterThanOrEqual(95);
  const most = await handleOf(page).getAttribute('aria-valuemax');
  await expect(handleOf(page)).toHaveAttribute('aria-valuenow', most!);
  await handleOf(page).press('ArrowDown');
  await drag(page, handleOf(page), { y: 150 });
  await expect(handleOf(page)).toHaveAttribute('aria-valuenow', most!);
  expect(await spare()).toBeGreaterThanOrEqual(95);
  await expectControlsInTheClear(page);
  await stageOf(page).getByRole('button', { name: 'Play the recording' }).click();
  await railOf(page).press('PageUp');
  await railOf(page).press('PageUp');
  await expect(transportOf(page)).toContainText('Chorus');
  await expect.poll(() => rowInTheClear(page, 'Chorus')).toBe(true);
  await stageOf(page).getByRole('button', { name: 'Pause the recording' }).click();

  // The video stands beside the chart, and the dock keeps to the chart's side.
  await stageOf(page).getByRole('button', { name: 'Reference settings' }).click();
  await sheetOf(page).getByRole('button', { name: 'YouTube', exact: true }).click();
  await closeSheet(page);
  const video = page.locator('[data-reference-video] iframe');
  await expect(video).toBeVisible();
  const box = (await video.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(200);
  expect(box.height).toBeGreaterThanOrEqual(200);
  const chart = (await page.locator('.sheet-scroll').boundingBox())!;
  expect(chart.x).toBeGreaterThanOrEqual(box.x + box.width);
  await expectControlsInTheClear(page);
  await stageOf(page).getByRole('button', { name: 'Play the recording' }).click();
  await railOf(page).press('PageUp');
  await expect(transportOf(page)).toContainText('Bridge');
  await expect.poll(() => rowInTheClear(page, 'Bridge')).toBe(true);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);

  // The dock's words fit beside it, and the chart uses the room it has.
  const show = page.locator('.pill-view-toggle-label');
  for (const viewport of [
    { width: 560, height: 320 },
    { width: 568, height: 320 },
    { width: 640, height: 360 },
    LANDSCAPE,
    { width: 932, height: 430 },
    { width: 1280, height: 550 },
  ]) {
    await page.setViewportSize(viewport);
    await pillAtRest(page);
    for (const label of await show.all())
      if (await label.isVisible())
        expect(await label.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(
          0,
        );
    const left = (await stageOf(page).boundingBox())!.width;
    const { width } = (await page.locator('.sheet-scroll').boundingBox())!;
    expect(width).toBeGreaterThanOrEqual(Math.min(700, viewport.width - left - 60));
  }

  // Upright again, the waveform is as tall as it was left.
  await page.setViewportSize(PHONE);
  await stageOf(page).getByRole('button', { name: 'Reference settings' }).click();
  await sheetOf(page).getByRole('button', { name: 'Local audio', exact: true }).click();
  await expect(handleOf(page)).toHaveAttribute('aria-valuenow', '220');
});

/**
 * Where things stand across the page on every frame while something is done. A busy machine can
 * miss most of the recording's slide, so with `slides` that is also held at set points on its way.
 */
async function watch(page: Page, act: () => Promise<void>, { slides = false } = {}) {
  const watching = await page.evaluateHandle((slides) => {
    const seen: (Record<'row' | 'title' | 'dockRight' | 'header', number> &
      Record<'video' | 'sheet' | 'sheetRight', number | null>)[] = [];
    const box = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
    let on = true;
    const note = () => {
      const sheet = box('dialog.pill-sheet[open]:not([data-covered])');
      seen.push({
        video: box('[data-reference-video]')?.right ?? null,
        row: box('[data-section-id]')!.x,
        title: box('.sheet-title')!.x,
        dockRight: box('.pill-dock-stage')!.right,
        sheet: sheet?.left ?? null,
        sheetRight: sheet?.right ?? null,
        // How much of the song's header shows below whatever is pinned above it.
        header: Math.max(
          0,
          box('.sheet-head')!.bottom -
            Math.max(0, box('[data-reference-stage]:has([data-reference-tape])')?.bottom ?? 0),
        ),
      });
    };
    const look = () => {
      note();
      // Once the frame has been laid out in full, as it is seen.
      if (on) requestAnimationFrame(() => setTimeout(look));
    };
    look();
    // Told of the slide as it is set up, before its first frame.
    const slide = new MutationObserver(() => {
      if (!document.querySelector('[data-reference-stage][data-sliding]')) return;
      const motions = document
        .getAnimations()
        .filter((motion) => !(motion instanceof CSSTransition || motion instanceof CSSAnimation));
      for (const motion of motions) motion.pause();
      for (const time of [40, 80, 120]) {
        for (const motion of motions) motion.currentTime = time;
        note();
      }
      for (const motion of motions) {
        motion.currentTime = 0;
        motion.play();
      }
    });
    if (slides) slide.observe(document.body, { subtree: true, attributeFilter: ['data-sliding'] });
    return {
      stop: () => {
        on = false;
        slide.disconnect();
        return seen;
      },
    };
  }, slides);
  await act();
  await page.waitForTimeout(600);
  return watching.evaluate((watcher) => watcher.stop());
}

for (const width of [560, 667, 844])
  test(`beside a ${width}px chart, a video comes and goes as one with the page @safari`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 560 ? 320 : 375 });
    await mockYouTube(page);
    await openWithAudio(page, { extra: { youtubeId: VIDEO } });
    const sheet = sheetOf(page);
    const choose = (name: string) => sheet.getByRole('button', { name, exact: true }).click();

    // The sheet stays under the finger, whichever is chosen and wherever it opened.
    const still = async (names: string[]) => {
      await pillAtRest(page);
      const seen = await watch(page, async () => {
        for (const name of names) await choose(name);
      });
      const places = seen.map(({ sheet }) => sheet!);
      expect(Math.max(...places) - Math.min(...places)).toBeLessThan(1);
    };
    await still(['YouTube', 'Local audio', 'Hidden', 'YouTube']);
    await closeToDock(page, sheet.getByRole('button', { name: 'Close dialog', exact: true }));
    await stageOf(page).getByRole('button', { name: 'Reference settings' }).click();
    await still(['Local audio', 'YouTube', 'Hidden', 'YouTube']);
    await closeSheet(page);
    await pillAtRest(page);

    const right = width - 20;
    const hiding = await watch(
      page,
      () => stageOf(page).getByRole('button', { name: 'Hide YouTube video' }).click(),
      { slides: true },
    );
    const showing = await watch(
      page,
      () => page.getByRole('button', { name: 'Show YouTube video' }).click(),
      { slides: true },
    );
    for (const seen of [hiding, showing]) {
      expect(Math.max(...seen.map(({ dockRight }) => dockRight))).toBeLessThan(right + 1);
      const from = seen[0].row;
      const to = seen.at(-1)!.row;
      expect(Math.abs(to - from)).toBeGreaterThan(150);
      // The chart and its header are always as far along as each other, give or take that a
      // wider screen centres the one under the other.
      for (const { row, title } of seen) {
        const part = (row - from) / (to - from);
        const headerPart = (title - seen[0].title) / (seen.at(-1)!.title - seen[0].title);
        expect(Math.abs(part - headerPart)).toBeLessThan(width < 760 ? 0.02 : 0.15);
      }
      // Nor is the video ever over the chart.
      for (const { video, row } of seen) expect(video ?? 0).toBeLessThan(row + 1);
      expect(seen.some(({ row }) => Math.abs(row - from) > 5 && Math.abs(row - to) > 5)).toBe(true);
    }
    // The chart has all its room back by the time the video has gone.
    const home = hiding.at(-1)!.row;
    for (const { video, row } of hiding) if (video === null) expect(row - home).toBeLessThan(2);

    // With less motion it is all there at once.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const cut = await watch(page, () =>
      stageOf(page).getByRole('button', { name: 'Hide YouTube video' }).click(),
    );
    expect(new Set(cut.map(({ row }) => Math.round(row))).size).toBe(2);
    expect(new Set(cut.map(({ dockRight }) => Math.round(dockRight))).size).toBeLessThanOrEqual(2);
  });

for (const [source, name] of [
  ['YouTube', 'YouTube video'],
  ['Local audio', 'reference audio'],
])
  test(`on a scrolled page the header comes and goes smoothly with ${source} @safari`, async ({
    page,
  }) => {
    await page.setViewportSize(LANDSCAPE);
    await mockYouTube(page);
    await openWithAudio(page, { extra: { youtubeId: VIDEO } });
    await sheetOf(page).getByRole('button', { name: source, exact: true }).click();
    await closeSheet(page);
    await pillAtRest(page);
    const hide = stageOf(page).getByRole('button', { name: `Hide ${name}` });
    const show = page.getByRole('button', { name: `Show ${name}` });
    const scroll = () => page.evaluate(() => window.scrollTo(0, 150));

    await scroll();
    const hiding = await watch(page, () => hide.click(), { slides: true });
    await scroll();
    const showing = await watch(page, () => show.click(), { slides: true });
    // Out of sight, then all there, and back, by way of everything between.
    const heights = [hiding, showing.toReversed()].map((seen) => seen.map(({ header }) => header));
    for (const seen of heights) {
      const full = seen.at(-1)!;
      expect(seen[0]).toBeLessThan(1);
      expect(full).toBeGreaterThan(55);
      expect(seen.filter((height) => height > 1 && height < full - 2).map(Math.round)).not.toEqual(
        [],
      );
    }

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await scroll();
    const cut = await watch(page, () => hide.click());
    expect(cut.every(({ header }) => header < 1 || header > 55)).toBe(true);
  });

test('a tall waveform opens to the height it keeps, and a jump while paused shows its section', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize(PHONE);
  await openWithAudio(page);
  await closeSheet(page);
  await handleOf(page).press('End');
  for (const viewport of [
    LANDSCAPE,
    { width: 568, height: 320 },
    { width: 844, height: 390 },
    { width: 375, height: 667 },
  ]) {
    await page.setViewportSize(viewport);
    await stageOf(page).getByRole('button', { name: 'Hide reference audio' }).click();
    await expect(stageOf(page)).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, 0));
    /** The height it takes as soon as it opens, before the slide finishes. */
    const aim = page.evaluate(
      () =>
        new Promise<number>((done) => {
          const read = () => {
            const stage = document.querySelector('[data-reference-stage]');
            if (!stage) return false;
            done(stage.getBoundingClientRect().height);
            return true;
          };
          if (read()) return;
          const observer = new MutationObserver(() => {
            if (read()) observer.disconnect();
          });
          observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['data-sliding'],
          });
        }),
    );
    await page.getByRole('button', { name: 'Show reference audio' }).click();
    const aimed = await aim;
    await pillAtRest(page);
    expect(Math.abs((await heightOf(stageOf(page))) - aimed)).toBeLessThan(2);

    // Paused at the top, with the header still in view.
    await railOf(page).press('Home');
    await page.evaluate(() => window.scrollTo(0, 0));
    const rail = (await railOf(page).boundingBox())!;
    await page.mouse.click(rail.x + rail.width * (30 / 72.4), rail.y + 8);
    await expect(transportOf(page)).toContainText('Chorus');
    await expect.poll(() => rowInTheClear(page, 'Chorus', 20)).toBe(true);
    // It is still there once the page has stopped.
    await page.waitForTimeout(1000);
    expect(await rowInTheClear(page, 'Chorus', 20)).toBe(true);
    // Sent back to the start, still paused, it brings the first section back with it.
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    if (viewport === LANDSCAPE) await railOf(page).press('Home');
    else await page.mouse.click(rail.x + 1, rail.y + 8);
    await expect(stageOf(page)).toContainText('Intro');
    await expect.poll(() => rowInTheClear(page, 'Intro')).toBe(true);
    await page.waitForTimeout(1000);
    expect(await rowInTheClear(page, 'Intro')).toBe(true);
  }

  // With room for the header above it, a tap just inside the rail shows that whole too.
  await page.setViewportSize(LANDSCAPE);
  await handleOf(page).press('Home');
  await expect.poll(() => heightOf(stageOf(page))).toBeLessThan(90);
  await page.waitForTimeout(400);
  await page.evaluate(() => window.scrollTo(0, 150));
  const rail = (await railOf(page).boundingBox())!;
  await page.mouse.click(rail.x + 10, rail.y + 8);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

test('the stage closes and opens again under the keyboard', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openWithAudio(page);
  await closeSheet(page);
  const hide = stageOf(page).getByRole('button', { name: 'Hide reference audio' });
  const show = page.getByRole('button', { name: 'Show reference audio' });
  const play = stageOf(page).getByRole('button', { name: 'Play the recording' });
  /** The visible bottom edge (and layout height) the stage passes through while moving. */
  const edges = async (act: () => Promise<void>, { slides = false, closing = false } = {}) => {
    const watching = await page.evaluateHandle((slides) => {
      const bottoms: number[] = [];
      const heights: number[] = [];
      let on = true;
      const note = () => {
        const rect = document.querySelector('[data-reference-stage]')?.getBoundingClientRect();
        bottoms.push(rect ? Math.max(0, Math.round(rect.bottom)) : 0);
        if (rect) heights.push(Math.round(rect.height));
      };
      const look = () => {
        note();
        if (on) requestAnimationFrame(look);
      };
      look();
      // Hold the slide at set points on its way so a busy runner can't miss every part-way frame.
      const slide = new MutationObserver(() => {
        if (!document.querySelector('[data-reference-stage][data-sliding]')) return;
        const motions = document
          .getAnimations()
          .filter((motion) => !(motion instanceof CSSTransition || motion instanceof CSSAnimation));
        for (const motion of motions) motion.pause();
        for (const time of [40, 80, 120]) {
          for (const motion of motions) motion.currentTime = time;
          note();
        }
        for (const motion of motions) {
          motion.currentTime = 0;
          motion.play();
        }
      });
      if (slides)
        slide.observe(document.body, { subtree: true, attributeFilter: ['data-sliding'] });
      return {
        stop: () => {
          on = false;
          slide.disconnect();
          note();
          return { bottoms, heights };
        },
      };
    }, slides);
    await act();
    if (closing) await expect(stageOf(page)).toHaveCount(0);
    else {
      await expect(stageOf(page)).toBeVisible();
      await expect(stageOf(page)).not.toHaveAttribute('data-sliding');
    }
    await pillAtRest(page);
    return watching.evaluate((watcher) => watcher.stop());
  };
  const resting = await heightOf(stageOf(page));
  const between = (seen: number[]) =>
    seen.filter((bottom) => bottom > 3 && bottom < resting - 3).length;
  await hide.focus();
  const closed = await edges(() => hide.press('Enter'), { slides: true, closing: true });
  expect(between(closed.bottoms)).toBeGreaterThan(0);
  expect(new Set(closed.heights).size).toBe(1);
  await expect(show).toBeFocused();
  const opened = await edges(() => show.press('Enter'), { slides: true });
  expect(between(opened.bottoms)).toBeGreaterThan(0);
  expect(new Set(opened.heights).size).toBe(1);
  await expect(play).toBeFocused();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await hide.focus();
  const atOnce = await edges(() => hide.press('Enter'), { closing: true });
  expect(between(atOnce.bottoms)).toBe(0);
  await expect(show).toBeFocused();
});

test('the tape and rail move every frame, at the speed of the music', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await openWithAudio(page);
  await closeSheet(page);
  await stageOf(page).getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(async () => (await audioState(page)).time).toBeGreaterThan(1);
  const { steps, seconds } = await page.evaluate(async () => {
    const rail = document.querySelector('[role="slider"][aria-label="Place in the recording"]')!;
    const needle = rail.lastElementChild as HTMLElement;
    const perSecond = rail.clientWidth / Number(rail.getAttribute('aria-valuemax'));
    const at = () => new DOMMatrix(getComputedStyle(needle).transform).e / perSecond;
    const seen: { now: number; at: number }[] = [];
    await new Promise<void>((done) => {
      const look = (now: number) => {
        seen.push({ now, at: at() });
        if (seen.length < 120) requestAnimationFrame(look);
        else done();
      };
      requestAnimationFrame(look);
    });
    return {
      seconds: (seen.at(-1)!.now - seen[0].now) / 1000,
      steps: seen.slice(1).map((frame, i) => frame.at - seen[i].at),
    };
  });
  // Audio itself reports in uneven steps. The tape neither stalls, jumps nor goes back.
  expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
  const travelled = steps.reduce((sum, step) => sum + step, 0);
  expect(travelled / seconds).toBeGreaterThan(0.85);
  expect(travelled / seconds).toBeLessThan(1.15);
  expect(steps.filter((step) => step === 0).length).toBeLessThan(steps.length * 0.1);
});

test('dragging the tape scrubs, and a tap goes there', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openWithAudio(page);
  await closeSheet(page);
  const tape = page.locator('[data-reference-tape]');
  // Pulling the tape left brings later music under the needle.
  await drag(page, tape, { x: -144 });
  await expect.poll(() => placeOf(page)).toBeGreaterThanOrEqual(3);
  const reached = await placeOf(page);
  expect(reached).toBeLessThanOrEqual(5);
  await drag(page, tape, { x: 72 });
  await expect.poll(() => placeOf(page)).toBeLessThan(reached);
  const box = (await tape.boundingBox())!;
  const before = await placeOf(page);
  await page.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.8);
  await expect.poll(() => placeOf(page)).toBeGreaterThan(before);
  // It was never playing, and moving it by hand doesn't start it.
  expect((await audioState(page)).playing).toBe(0);
});

test('the page follows the recording, in the room the stage leaves', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const made = chartLibrary();
  // Two bars, so four seconds, each.
  made.chart.content.sections = Array.from({ length: 18 }, (_, i) => ({
    ...newSection(`Part ${i + 1}`, 'custom'),
    bars: 2,
  }));
  const rowOf = (index: number) =>
    page.locator(`[data-section-id="${made.chart.content.sections[index].id}"]`).first();
  await openWithAudio(page, { made });
  await closeSheet(page);
  const inTheClear = async (index: number) => {
    const row = (await rowOf(index).boundingBox())!;
    const head = (await page.locator('.sheet-head').boundingBox())!;
    const dock = (await page.locator('.pill-dock-stage').boundingBox())!;
    return row.y >= head.y + head.height - 1 && row.y + row.height <= dock.y + 1;
  };
  expect(await inTheClear(14)).toBe(false);
  const rail = (await railOf(page).boundingBox())!;
  // A jump takes the page along, paused or playing.
  await page.mouse.click(rail.x + rail.width * (58 / 72.4), rail.y + 8);
  await expect.poll(() => inTheClear(14)).toBe(true);
  await stageOf(page).getByRole('button', { name: 'Play the recording' }).click();
  await page.mouse.click(rail.x + rail.width * (13 / 72.4), rail.y + 8);
  await expect.poll(() => inTheClear(3)).toBe(true);
  // A scroll by hand still wins.
  await page.mouse.move(180, 400);
  await expect(async () => {
    // A wheel turns more than once.
    await page.mouse.wheel(0, 120);
    await expect(
      transportOf(page).getByRole('button', { name: 'Follow the song', exact: true }),
    ).toBeVisible({ timeout: 300 });
  }).toPass();
  expect((await audioState(page)).playing).toBe(1);
  // From here sends the recording there.
  const from = transportOf(page).getByRole('button', { name: /^Play from/ });
  const before = await placeOf(page);
  await from.click();
  await expect.poll(() => placeOf(page)).not.toBe(before);
  await expect(transportOf(page).getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
});

test('the overview rail works by drag and by keyboard', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await openWithAudio(page);
  await closeSheet(page);
  const rail = railOf(page);
  await drag(page, rail, { x: 400 }, 0.1);
  await expect.poll(() => placeOf(page)).toBeGreaterThan(25);
  await rail.focus();
  await rail.press('Home');
  await expect(rail).toHaveAttribute('aria-valuenow', '0');
  await rail.press('ArrowRight');
  await expect(rail).toHaveAttribute('aria-valuenow', '5');
  await rail.press('PageUp');
  await expect(rail).toHaveAttribute('aria-valuetext', /^0:08, Verse/);
  await rail.press('PageUp');
  await expect(rail).toHaveAttribute('aria-valuetext', /^0:24, Chorus/);
  await rail.press('PageDown');
  await expect(rail).toHaveAttribute('aria-valuetext', /^0:08, Verse/);
  await rail.press('Space');
  await expect(transportOf(page).getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
});

test('the stage resizes by drag, tap and keyboard, and keeps its height @safari', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openWithAudio(page);
  await closeSheet(page);
  const handle = handleOf(page);
  const height = () => handle.getAttribute('aria-valuenow').then(Number);
  const loop = stageOf(page).getByRole('button', { name: /^Loop/ });
  await expect(loop).not.toBeVisible();
  const compact = await heightOf(stageOf(page));

  await handle.click();
  await expect(handle).toHaveAttribute('aria-valuenow', '156');
  await expect(loop).toBeInViewport();
  await expect.poll(() => heightOf(stageOf(page))).toBeGreaterThan(compact + 90);
  await expect
    .poll(async () => {
      const stage = (await stageOf(page).boundingBox())!;
      const head = (await page.locator('.sheet-head').boundingBox())!;
      return Math.abs(head.y - stage.y - stage.height);
    })
    .toBeLessThan(2);

  await drag(page, handle, { y: 500 });
  expect(await height()).toBe(220);
  await drag(page, handle, { y: -60 });
  await expect.poll(height).toBeGreaterThan(150);
  await expect.poll(height).toBeLessThan(170);
  await drag(page, handle, { y: -170 });
  expect(await height()).toBe(48);

  await handle.focus();
  await handle.press('ArrowDown');
  expect(await height()).toBe(64);
  // It never rests with its controls cut in half, and a key press always gets past that.
  await handle.press('ArrowDown');
  await handle.press('ArrowDown');
  expect(await height()).toBe(128);
  await expect(loop).toBeInViewport({ ratio: 1 });
  await drag(page, handle, { y: -12 });
  expect(await height()).toBe(128);
  // Let the grip settle back under the controls before taking its position again.
  await handle.hover();
  await drag(page, handle, { y: -30 });
  expect(await height()).toBe(88);
  await expect(loop).not.toBeVisible();
  await handle.press('ArrowDown');
  expect(await height()).toBe(128);
  await handle.press('ArrowUp');
  expect(await height()).toBe(88);
  await handle.press('Enter');
  await expect(handle).toHaveAttribute('aria-valuenow', '156');

  await page.reload();
  await expect(handleOf(page)).toHaveAttribute('aria-valuenow', '156');
});

test('the skip interval carries through to the waveform and Split mode', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/settings/listening');
  await page.getByLabel('Skip interval').selectOption('10');
  await openWithAudio(page);
  await closeSheet(page);
  await handleOf(page).click();
  const stage = stageOf(page);
  await stage.getByRole('button', { name: 'Skip forward 10 seconds' }).click();
  await expect(railOf(page)).toHaveAttribute('aria-valuenow', '10');
  await stage.getByRole('button', { name: 'Split sections' }).click();
  await expectControlsInTheClear(page);
  await page.setViewportSize({ width: 320, height: 568 });
  await expectControlsInTheClear(page);
  await stage.getByRole('button', { name: 'Restart from bar 1' }).click();
  await expect(railOf(page)).toHaveAttribute('aria-valuenow', '0');
  await stage.getByRole('button', { name: 'Skip forward 10 seconds' }).click();
  await stage.getByRole('button', { name: 'Skip back 10 seconds' }).click();
  await expect(railOf(page)).toHaveAttribute('aria-valuenow', '0');
});

test('a section loops, slowed down at its own pitch', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openWithAudio(page);
  await closeSheet(page);
  await handleOf(page).click();
  const stage = stageOf(page);
  const rail = railOf(page);
  await rail.focus();
  // The section playing changes what the button loops, not where anything is.
  const places = () =>
    stage
      .getByRole('button')
      .evaluateAll((all) => all.map((button) => button.getBoundingClientRect().x));
  await expect(stage.getByRole('button', { name: 'Loop Intro' })).toBeVisible();
  await pillAtRest(page);
  const before = await places();
  await rail.press('PageUp');
  await expect(stage.getByRole('button', { name: 'Loop Verse' })).toBeVisible();
  expect(await places()).toEqual(before);
  await stage.getByRole('button', { name: 'Loop Verse' }).click();
  const speed = speedOf(page);
  await speed.press('Home');
  await expect(speed).toHaveAttribute('aria-valuenow', '0.5');
  expect(await audioState(page)).toMatchObject({ rate: 0.5, keepsPitch: true });
  await drag(page, speed, { x: 60 });
  expect(await audioState(page)).toMatchObject({ rate: 1.25 });
  await speed.click();
  expect(await audioState(page)).toMatchObject({ rate: 1 });
  // From just before its end, it goes back to its start. The verse is 8 to 24 seconds.
  const box = (await rail.boundingBox())!;
  await page.mouse.click(box.x + box.width * (22.5 / 72.4), box.y + 8);
  await expect(stage.getByRole('button', { name: 'Loop Verse' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await stage.getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(() => placeOf(page)).toBeLessThan(12);
  expect(await placeOf(page)).toBeGreaterThanOrEqual(8);
  // Somewhere outside it lets go.
  await rail.press('Home');
  await expect(stage.getByRole('button', { name: /^Loop/ })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
});

test('changing speed keeps one voice and an interruption waits for Play @safari', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openWithAudio(page);
  await closeSheet(page);
  await handleOf(page).click();
  const stage = stageOf(page);
  const play = stage.getByRole('button', { name: 'Play the recording' });
  await play.click();
  await expect.poll(async () => (await audioState(page)).time).toBeGreaterThan(0.3);
  const speed = speedOf(page);
  for (const [key, rate] of [
    ['Home', 0.5],
    ['End', 1.5],
  ] as const) {
    await speed.press(key);
    const changed = await audioState(page);
    expect(changed).toMatchObject({ rate, keepsPitch: true });
    await expect
      .poll(async () => (await audioState(page)).time)
      .toBeGreaterThan(changed.time + 0.3);
  }
  await speed.press('ArrowLeft');
  await speed.press('ArrowLeft');
  await expect(speed).toHaveAttribute('aria-valuenow', '1');
  // WebKit can restart the element asynchronously after a rate change and pause.
  const normal = await audioState(page);
  await expect.poll(async () => (await audioState(page)).time).toBeGreaterThan(normal.time + 0.5);
  expect((await audioState(page)).playing).toBe(1);

  const held = await page.evaluate(async () => {
    const { sources } = window as unknown as { sources: Map<AudioBufferSourceNode, number> };
    const [source, origin] = [...sources][0];
    const context = source.context as AudioContext;
    await context.suspend();
    return context.currentTime - origin;
  });
  await expect(play).toBeVisible();
  expect((await audioState(page)).playing).toBe(0);
  await play.click();
  await expect.poll(async () => (await audioState(page)).time).toBeGreaterThan(held + 0.25);
  expect((await audioState(page)).playing).toBe(1);
});

test('halving a section, repeating it and playing on keeps one continuous source @safari', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await openWithAudio(page);
  await closeSheet(page);
  const stage = stageOf(page);
  await handleOf(page).click();
  const loop = stage.getByRole('button', { name: 'Loop Intro' });
  await loop.click();
  await page.getByRole('button', { name: /^Edit Intro bars: 4/ }).click();
  await page.getByLabel('Bar count or expression').fill('2');
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await stage.getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(() => audioState(page)).toMatchObject({ starts: 1, loop: [0, 4] });
  // The audio clock runs straight through four seconds while the chart returns to the intro.
  await expect.poll(async () => (await audioState(page)).time).toBeGreaterThan(4.3);
  expect(await placeOf(page)).toBeLessThan(3);
  await loop.click();
  await expect(railOf(page)).toHaveAttribute('aria-valuetext', /Verse/);
  expect(await audioState(page)).toMatchObject({ playing: 1, starts: 1, loop: null });
});

test('a file still seeks and resumes when the browser cannot decode it into memory @safari', async ({
  page,
}) => {
  await page.addInitScript(() => {
    OfflineAudioContext.prototype.decodeAudioData = () =>
      Promise.reject(new Error('Cannot decode'));
  });
  await page.setViewportSize(PHONE);
  await openWithAudio(page);
  await closeSheet(page);
  const stage = stageOf(page);
  await stage.getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(async () => (await audioState(page)).time).toBeGreaterThan(0);
  await railOf(page).press('PageUp');
  await expect(railOf(page)).toHaveAttribute('aria-valuetext', /Verse/);
  await stage.getByRole('button', { name: 'Pause the recording' }).click();
  await stage.getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(async () => (await audioState(page)).time).toBeGreaterThan(8.5);
  // A pause and resume from the browser's own controls must also reach the chart.
  const element = await page.evaluateHandle(() =>
    (window as unknown as { madeAudio: HTMLAudioElement[] }).madeAudio.at(-1)!,
  );
  const pause = stage.getByRole('button', { name: 'Pause the recording' });
  await pause.click();
  await element.evaluate((audio) => audio.play());
  await expect(pause).toBeVisible();
  await element.evaluate((audio) => audio.pause());
  await expect(stage.getByRole('button', { name: 'Play the recording' })).toBeVisible();
  await railOf(page).press('PageUp');
  const held = await element.evaluate((audio) => audio.currentTime);
  await element.evaluate((audio) => audio.play());
  await expect(pause).toBeVisible();
  await expect.poll(async () => (await audioState(page)).time).toBeGreaterThan(held + 0.25);
  expect(await audioState(page)).toMatchObject({ starts: 0, playing: 1 });
  await handleOf(page).click();
  await stage.getByRole('button', { name: 'Restart from bar 1' }).click();
  await expect.poll(async () => (await audioState(page)).time).toBeLessThan(held);
  expect(await audioState(page)).toMatchObject({ starts: 0, playing: 1 });
});

test('the click under the song keeps to the recording, and stops with it', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openWithAudio(page);
  await page.evaluate(() => {
    const key = 'drumcharter:prefs:v1';
    const prefs = JSON.parse(localStorage.getItem(key) ?? '{}');
    localStorage.setItem(
      key,
      JSON.stringify({ ...prefs, playClick: true, clickSound: 'silent', countInLength: '2' }),
    );
  });
  await page.reload();
  await handleOf(page).click();
  await speedOf(page).press('Home');
  // It starts out muted, as a recording often has a click or drums of its own.
  await page.getByRole('button', { name: 'Mixer', exact: true }).click();
  const mixer = page.getByRole('dialog', { name: 'Mixer', exact: true });
  await mixer.getByRole('button', { name: 'Mute Click', exact: true }).click();
  await mixer.getByRole('button', { name: 'Close mixer' }).click();
  /** Where the recording was at each flash of the silent click. */
  const flashes = page.evaluate(
    () =>
      new Promise<number[]>((done) => {
        const edge = document.querySelector('.beat-flash-edge')!;
        const seen: number[] = [];
        new MutationObserver(() => {
          if (!edge.hasAttribute('data-beat')) return;
          seen.push(
            (window as unknown as { madeAudio: HTMLAudioElement[] }).madeAudio.at(-1)!.currentTime,
          );
          if (seen.length === 5) done(seen);
        }).observe(edge, { attributes: true, attributeFilter: ['data-beat'] });
      }),
  );
  await transportOf(page).getByRole('button', { name: 'Play', exact: true }).click();
  // No count-in: the recording has its own. At half speed a beat of 120 BPM is still half a
  // second of the recording.
  const heard = await flashes;
  for (const time of heard) expect(Math.abs(time - Math.round(time * 2) / 2)).toBeLessThan(0.2);
  expect(heard[4] - heard[0]).toBeGreaterThan(1.7);
  expect(heard[4] - heard[0]).toBeLessThan(2.3);
  await transportOf(page).getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.locator('.beat-flash-edge[data-beat]')).toHaveCount(0);
});

test('what the analysis finds is only offered, and can be undone', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openWithAudio(page);
  const sheet = sheetOf(page);
  const tempo = page.locator('.sheet-status-meta');
  // Listening to the file has changed nothing.
  await expect(tempo).toHaveText('120 BPM · 4/4');
  await sheet.getByRole('button', { name: 'Use 100 BPM' }).click();
  await expect(tempo).toHaveText('100 BPM · 4/4');
  await expect(sheet.getByText('Matches your chart')).toBeVisible();
  await expect(sheet.getByRole('button', { name: /^(Half|Double) time · \d+ BPM$/ })).toBeVisible();
  await sheet.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(tempo).toHaveText('120 BPM · 4/4');

  await sheet.getByRole('button', { name: 'Set start to 0:02.39' }).click();
  const start = sheet.getByRole('status', { name: 'Bar 1 is at' });
  await expect(start).toHaveText('0:02.39');
  await sheet.getByText('Nudge', { exact: true }).click();
  await sheet.getByRole('button', { name: 'Bar 1 a tenth of a second later' }).click();
  await expect(start).toHaveText('0:02.49');
  await sheet.getByRole('button', { name: 'Bar 1 a tenth of a second earlier' }).click();
  await expect(start).toHaveText('0:02.39');
  await pillAtRest(page);
  expect((await new AxeBuilder({ page }).include('dialog[open]').analyze()).violations).toEqual([]);
  await closeSheet(page);
  await expect(railOf(page)).toHaveAttribute('aria-valuetext', '0:00');
  await railOf(page).press('PageUp');
  await expect(railOf(page)).toHaveAttribute('aria-valuetext', '0:02, Intro');
  expect(
    (await new AxeBuilder({ page }).include('[data-reference-stage]').analyze()).violations,
  ).toEqual([]);
});

test('the chart tape snaps to the nearest beat and changing the beat keeps a hand-placed playhead @safari', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openWithAudio(page);
  const sheet = sheetOf(page);
  const stage = stageOf(page);
  const ruler = sheet.getByRole('slider', { name: 'Chart beat' });
  const find = sheet.getByRole('button', { name: 'Find in waveform' });
  await sheet.getByRole('button', { name: 'Sync to beat' }).click();
  await pillAtRest(page);
  await expect(ruler).toHaveAttribute('aria-valuetext', 'Intro, bar 1, beat 1');
  expect((await new AxeBuilder({ page }).include('dialog[open]').analyze()).violations).toEqual([]);
  // Drag a little over half the distance between two adjacent tick marks.
  const tick = ruler.locator('em').first();
  const next = ruler.locator('em').nth(1);
  const pitch = (await next.boundingBox())!.x - (await tick.boundingBox())!.x;
  await drag(page, ruler, { x: -pitch * 0.6 });
  await expect(ruler).toHaveAttribute('aria-valuetext', 'Intro, bar 1, beat 2');
  await ruler.press('ArrowRight');
  await expect(ruler).toHaveAttribute('aria-valuetext', 'Intro, bar 1, beat 3');
  await find.click();
  const position = stage.getByRole('timer', { name: 'Sync position' });
  await expect(position).toHaveText('0:01.000');
  await stage.getByRole('button', { name: '1 millisecond later', exact: true }).click();
  await expect(position).toHaveText('0:01.001');
  await stage.getByRole('button', { name: 'Change beat' }).click();
  await expect(ruler).toHaveAttribute('aria-valuetext', 'Intro, bar 1, beat 3');
  await sheet.getByRole('button', { name: 'Next section' }).click();
  await expect(ruler).toHaveAttribute('aria-valuetext', 'Verse 1, bar 1, beat 1');
  await find.click();
  await expect(position).toHaveText('0:01.001');
  await stage.getByRole('button', { name: 'Set here' }).click();
  await expect(sheet.getByRole('status', { name: 'Verse 1 bar 1 is at' })).toHaveText('0:01.001');
  await expect(sheet.getByText('so bar 1 is at −0:06.999')).toBeVisible();
  await sheet.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(sheet.getByRole('status', { name: 'Bar 1 is at' })).toHaveText('0:00.00');
});

test('fine-tuning a recording is reversible, even after playing, zooming and dragging', async ({
  page,
}) => {
  await page.setViewportSize(LANDSCAPE);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openWithAudio(page);
  const sheet = sheetOf(page);
  const stage = stageOf(page);
  await sheet.getByRole('button', { name: 'Set start to 0:02.39' }).click();
  await sheet.getByRole('button', { name: 'Fine-tune' }).click();
  await expect(stage.getByRole('timer')).toHaveText('0:02.390');
  expect(
    (await new AxeBuilder({ page }).include('[data-reference-stage]').analyze()).violations,
  ).toEqual([]);
  await stage.getByRole('button', { name: 'Zoom 4×' }).click();
  await stage.getByRole('button', { name: 'Speed 1×' }).click();
  await stage.getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(async () => (await audioState(page)).playing).toBe(1);
  await drag(page, stage.locator('[data-reference-tape]'), { x: 55 });
  await expect.poll(async () => (await audioState(page)).playing).toBe(0);
  await stage.getByRole('button', { name: 'Cancel sync' }).click();
  await expect(sheet.getByRole('status', { name: 'Bar 1 is at' })).toHaveText('0:02.39');
  await expect.poll(async () => (await audioState(page)).rate).toBe(1);
  await expect.poll(async () => (await audioState(page)).time).toBeCloseTo(0, 2);
});

test('a chart with no tempo can still line up bar 1, then choose a beat once it has a tempo', async ({
  page,
}) => {
  const made = chartLibrary();
  made.chart.content.bpm = null;
  await openWithAudio(page, { made });
  const sheet = sheetOf(page);
  await sheet.getByRole('button', { name: 'Set bar 1', exact: true }).click();
  const stage = stageOf(page);
  await stage.getByRole('button', { name: '10 milliseconds later', exact: true }).click();
  await stage.getByRole('button', { name: 'Set here' }).click();
  await expect(sheet.getByRole('status', { name: 'Bar 1 is at' })).toHaveText('0:00.01');
  await sheet.getByRole('button', { name: 'Use 100 BPM' }).click();
  await sheet.getByRole('button', { name: 'Sync to beat' }).click();
  await expect(sheet.getByRole('slider', { name: 'Chart beat' })).toHaveAttribute(
    'aria-valuetext',
    'Intro, bar 1, beat 1',
  );
});

test('entering a time and replaying locked audio keeps a precise sync point @safari', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openWithAudio(page);
  const sheet = sheetOf(page);
  const stage = stageOf(page);
  await sheet.getByRole('button', { name: 'Fine-tune' }).click();
  await stage.getByRole('button', { name: 'Enter time' }).click();
  const editor = page.getByRole('dialog', { name: 'Enter time' });
  const field = editor.getByRole('textbox', { name: 'Time in the recording' });
  const go = editor.getByRole('button', { name: 'Go to time' });
  await expect(field).toBeFocused();
  await field.fill('1:85');
  await expect(go).toBeDisabled();
  await field.fill('1:15');
  await expect(go).toBeDisabled();
  await field.fill('1');
  await editor.getByRole('button', { name: 'Insert minutes separator' }).click();
  await expect(field).toBeFocused();
  await field.pressSequentially('02.345');
  await expect(field).toHaveValue('1:02.345');
  await field.press('ArrowLeft');
  await field.press('Enter');
  await expect(stage.getByRole('timer')).toHaveText('1:02.345');
  const lock = stage.getByRole('button', { name: 'Lock sync time' });
  await lock.click();
  await expect(lock).toHaveAttribute('aria-pressed', 'true');
  await stage.getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(async () => (await audioState(page)).time).toBeGreaterThan(62.55);
  await expect(stage.getByRole('timer')).toHaveText('1:02.345');
  await stage.getByRole('button', { name: 'Pause the recording' }).click();
  await stage.getByRole('button', { name: '1 millisecond later', exact: true }).click();
  await stage.getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(async () => (await audioState(page)).from).toBeCloseTo(62.346, 4);
  await expect.poll(async () => (await audioState(page)).time).toBeGreaterThan(62.55);
  await stage.getByRole('button', { name: 'Set here' }).click();
  await expect(sheet.getByRole('status', { name: 'Bar 1 is at' })).toHaveText('1:02.346');
  await sheet.getByRole('button', { name: 'Fine-tune' }).click();
  await expect(lock).toHaveAttribute('aria-pressed', 'false');
});

test.describe('video sync', () => {
  test('video jumps in seconds and keeps the locked time through a beat change @safari', async ({
    page,
  }) => {
    await page.setViewportSize(LANDSCAPE);
    await mockYouTube(page);
    const { library, chart } = chartLibrary({ youtubeId: VIDEO });
    await importLibrary(page, library);
    await page.goto(`/charts/${chart.id}/edit`);
    await page.getByRole('button', { name: 'Show YouTube video' }).click();
    const sheet = sheetOf(page);
    const stage = stageOf(page);
    await stage.getByRole('button', { name: 'Reference settings' }).click();
    await sheet.getByRole('button', { name: 'Sync to beat' }).click();
    await seeWhatIsThere(page);
    await sheet.getByRole('button', { name: 'Find in video' }).click();
    await stage.getByRole('button', { name: 'Enter time' }).click();
    const editor = page.getByRole('dialog', { name: 'Enter time' });
    await editor.getByRole('textbox').fill('17.003');
    await editor.getByRole('button', { name: 'Go to time' }).click();
    await expect(stage.getByRole('timer')).toHaveText('0:17.003');
    await stage.getByRole('button', { name: '10 seconds later' }).click();
    await stage.getByRole('button', { name: '5 seconds earlier' }).click();
    await stage.getByRole('button', { name: '1 second earlier' }).click();
    await expect(stage.getByRole('timer')).toHaveText('0:21.003');
    await stage.getByRole('button', { name: 'Lock sync time' }).click();
    await stage.getByRole('button', { name: 'Play the recording' }).click();
    await expect.poll(() => placeOf(page)).toBeGreaterThan(21);
    await expect(stage.getByRole('timer')).toHaveText('0:21.003');
    await stage.getByRole('button', { name: 'Change beat' }).click();
    await sheet.getByRole('button', { name: 'Next beat' }).click();
    await sheet.getByRole('button', { name: 'Find in video' }).click();
    await expect(stage.getByRole('timer')).toHaveText('0:21.003');
    await stage.getByRole('button', { name: 'Set here' }).click();
    await expect(sheet.getByRole('status', { name: 'Intro bar 1 beat 2 is at' })).toHaveText(
      '0:21.003',
    );
    expect(await youTubeCalls(page)).not.toContain('destroy');
  });

  test('a video keeps the same embed across sync, supports slow playback and saves the requested millisecond @safari', async ({
    page,
  }) => {
    await page.setViewportSize(LANDSCAPE);
    await mockYouTube(page);
    const { library, chart } = chartLibrary({ youtubeId: VIDEO });
    await importLibrary(page, library);
    await page.goto(`/charts/${chart.id}/edit`);
    await page.getByRole('button', { name: 'Show YouTube video' }).click();
    const sheet = sheetOf(page);
    const stage = stageOf(page);
    await stage.getByRole('button', { name: 'Reference settings' }).click();
    await sheet.getByRole('button', { name: 'Sync to beat' }).click();
    await sheet.getByRole('slider', { name: 'Chart beat' }).press('ArrowRight');
    await pillAtRest(page);
    await sheet.getByRole('button', { name: 'Find in video' }).click();
    await expect(stage.getByRole('timer')).toHaveText('0:00.500');
    await expect(stage.getByRole('separator', { includeHidden: true })).toHaveCount(0);
    await expect(speedOf(page)).toHaveCount(0);
    await stage.getByRole('button', { name: 'Speed 1×' }).click();
    await stage.getByRole('button', { name: 'Play the recording' }).click();
    await expect.poll(async () => await youTubeCalls(page)).toContain('play');
    await expect(stage.getByRole('button', { name: 'Speed 0.75×' })).toBeVisible();
    await stage.getByRole('button', { name: 'Pause the recording' }).click();
    await railOf(page).press('Home');
    await railOf(page).press('ArrowRight');
    await stage.getByRole('button', { name: '1 millisecond earlier', exact: true }).click();
    await expect(stage.getByRole('timer')).toHaveText('0:04.999');
    await stage.getByRole('button', { name: 'Set here' }).click();
    await expect(sheet.getByRole('status', { name: 'Intro bar 1 beat 2 is at' })).toHaveText(
      '0:04.999',
    );
    expect(await youTubeCalls(page)).not.toContain('destroy');
    await page.reload();
    await stage.getByRole('button', { name: 'Reference settings' }).click();
    await expect(sheet.getByRole('status', { name: 'Intro bar 1 beat 2 is at' })).toHaveText(
      '0:04.999',
    );
  });
});

async function alignChorus(page: Page) {
  const sheet = sheetOf(page);
  await sheet.getByRole('button', { name: 'Sync to beat' }).click();
  const tape = sheet.getByRole('slider', { name: 'Chart beat' });
  await expect(tape).toHaveAttribute('aria-valuetext', 'Intro, bar 1, beat 1');
  await tape.press('PageUp');
  await tape.press('PageUp');
  await expect(tape).toHaveAttribute('aria-valuetext', 'Chorus 1, bar 1, beat 1');
  await pillAtRest(page);
  await sheet.getByRole('button', { name: 'Find in waveform' }).click();
  await expect(stageOf(page).getByRole('timer')).toHaveText('0:20.000');
  await stageOf(page).getByRole('button', { name: 'Set here' }).click();
}

test('a recording is lined up by a beat further in, which holds as the chart changes', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openWithAudio(page);
  const sheet = sheetOf(page);
  const chorus = sheet.getByRole('status', { name: 'Chorus 1 bar 1 is at' });
  await closeSheet(page);
  // The chorus is 24 seconds into the chart, and 20 into this recording: bar 1 is before it starts.
  const rail = railOf(page);
  await rail.focus();
  await rail.press('Home');
  for (let step = 0; step < 4; step++) await rail.press('ArrowRight');
  await expect(rail).toHaveAttribute('aria-valuetext', '0:20, Verse 1');
  await moreAction(page, /^Reference audio/);
  await alignChorus(page);
  await expect(chorus).toHaveText('0:20.00');
  await expect(sheet.getByText('so bar 1 is at −0:04.00')).toBeVisible();
  await sheet.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(sheet.getByRole('status', { name: 'Bar 1 is at' })).toHaveText('0:00.00');
  await alignChorus(page);
  await sheet.getByText('Nudge', { exact: true }).click();
  await sheet.getByRole('button', { name: 'Chorus 1 bar 1 a hundredth of a second later' }).click();
  await expect(chorus).toHaveText('0:20.01');
  await pillAtRest(page);
  expect((await new AxeBuilder({ page }).include('dialog[open]').analyze()).violations).toEqual([]);

  // At another tempo the chorus is still where it was heard, and it is the start that moves.
  await sheet.getByRole('button', { name: 'Use 100 BPM' }).click();
  await expect(chorus).toHaveText('0:20.01');
  await expect(sheet.getByText('so bar 1 is at −0:08.79')).toBeVisible();
  await closeSheet(page);
  await page.reload();
  await rail.press('Home');
  await expect(rail).toHaveAttribute('aria-valuetext', '0:00, Intro');
  for (let step = 0; step < 4; step++) await rail.press('ArrowRight');
  await expect(rail).toHaveAttribute('aria-valuetext', '0:20, Verse 1');
  await rail.press('ArrowRight');
  await expect(rail).toHaveAttribute('aria-valuetext', '0:25, Chorus 1');
});

test('merging away the beat used to line up a recording on Cut keeps bar 1 in place', async ({
  page,
}) => {
  const { chart } = await openWithAudio(page);
  await closeSheet(page);
  const rail = railOf(page);
  await rail.press('Home');
  for (let step = 0; step < 4; step++) await rail.press('ArrowRight');
  await moreAction(page, /^Reference audio/);
  await alignChorus(page);
  await closeSheet(page);
  await page.goto('/charts/' + chart.id + '/cut');
  await handleOf(page).press('End');
  await page.getByRole('button', { name: 'Edit Intro details' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Bar count or expression' }).fill('8');
  await page.keyboard.press('Tab');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  // The chorus is now 32 seconds into the chart, still 20 into the recording.
  await page.getByRole('button', { name: 'Edit Verse 1 details' }).click();
  await dialog.getByRole('button', { name: /^Arrange/ }).click();
  await dialog.getByRole('button', { name: /^Merge/ }).click();
  await expect(
    page.getByRole('button', { name: 'Edit Chorus 1 details', includeHidden: true }),
  ).toHaveCount(0);
  await page.keyboard.press('Escape');
  await stageOf(page).getByRole('button', { name: 'Reference settings' }).click();
  await expect(sheetOf(page)).toContainText('−0:12.00');
});

test('moving a boundary on the waveform leaves a recording lined up by a later beat alone', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await openWithAudio(page);
  const sheet = sheetOf(page);
  await closeSheet(page);
  const rail = railOf(page);
  await rail.focus();
  await rail.press('Home');
  for (let step = 0; step < 4; step++) await rail.press('ArrowRight');
  await moreAction(page, /^Reference audio/);
  await alignChorus(page);
  const start = sheet.getByText('so bar 1 is at −0:04.00');
  await expect(start).toBeVisible();
  await sheet.getByRole('button', { name: 'Tap to split' }).click();
  const earlier = 'Move boundary between Verse 1 and Chorus 1 1 bar earlier';
  await stageOf(page).getByRole('button', { name: earlier }).click();
  await expect(rail).toHaveAttribute('aria-valuetext', '0:20, Chorus 1');
  // The beat heard there is the chorus's second bar now.
  await moreAction(page, /^Reference audio/);
  await expect(sheet.getByRole('status', { name: 'Chorus 1 bar 2 is at' })).toHaveText('0:20.00');
  await expect(start).toBeVisible();
  await closeSheet(page);
  await stageOf(page).getByRole('button', { name: 'Undo', exact: true }).click();
  await moreAction(page, /^Reference audio/);
  await expect(sheet.getByRole('status', { name: 'Chorus 1 bar 1 is at' })).toHaveText('0:20.00');
  await expect(start).toBeVisible();

  // Lined up a little better since, it stays there through the edit's Undo.
  await closeSheet(page);
  await stageOf(page).getByRole('button', { name: earlier }).click();
  await moreAction(page, /^Reference audio/);
  await sheet.getByText('Nudge', { exact: true }).click();
  await sheet.getByRole('button', { name: 'Chorus 1 bar 2 a tenth of a second later' }).click();
  await closeSheet(page);
  await stageOf(page).getByRole('button', { name: 'Undo', exact: true }).click();
  await moreAction(page, /^Reference audio/);
  await expect(sheet.getByRole('status', { name: 'Chorus 1 bar 1 is at' })).toHaveText('0:20.10');
  await expect(sheet.getByText('so bar 1 is at −0:03.90')).toBeVisible();

  // Without its section, the rest of the chart is where it was last heard, at the tempo it has now.
  await sheet.getByRole('button', { name: 'Use 100 BPM' }).click();
  await expect(sheet.getByText('so bar 1 is at −0:08.70')).toBeVisible();
  await closeSheet(page);
  await page.getByRole('button', { name: 'Edit Chorus 1 type' }).click();
  await page.getByRole('button', { name: /^Arrange/ }).click();
  await page.getByRole('button', { name: /^Delete section/ }).click();
  await expect(page.getByRole('button', { name: 'Edit Chorus 1 type' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await moreAction(page, /^Reference audio/);
  await expect(sheet.getByRole('status', { name: 'Bar 1 is at' })).toHaveText('−0:08.70');
});

test('a recording lined up between edits stays put as they are undone', async ({ page }) => {
  test.slow();
  await page.setViewportSize(DESKTOP);
  await openWithAudio(page);
  const sheet = sheetOf(page);
  await closeSheet(page);
  await page.getByRole('button', { name: 'Edit Outro type' }).click();
  await page.getByRole('button', { name: /^Arrange/ }).click();
  await page.getByRole('button', { name: /^Delete section/ }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const rail = railOf(page);
  await rail.focus();
  await rail.press('Home');
  for (let step = 0; step < 4; step++) await rail.press('ArrowRight');
  const earlier = 'Move boundary between Verse 1 and Chorus 1 1 bar earlier';
  await moreAction(page, /^Reference audio/);
  await sheet.getByRole('button', { name: 'Tap to split' }).click();
  await stageOf(page).getByRole('button', { name: earlier }).click();
  await moreAction(page, /^Reference audio/);
  await alignChorus(page);
  // Both edits are older than the beat. Neither had anything to do with where it is heard.
  const expectHeld = async () => {
    await moreAction(page, /^Reference audio/);
    await expect(sheet.getByRole('status', { name: 'Verse 1 bar 8 is at' })).toHaveText('0:20.00');
    await expect(sheet.getByText('so bar 1 is at −0:02.00')).toBeVisible();
    await closeSheet(page);
  };
  await closeSheet(page);
  await page.keyboard.press('ControlOrMeta+z');
  await expectHeld();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByRole('button', { name: 'Edit Outro type' })).toBeVisible();
  await expectHeld();

  // Undo outlives the page, and so does what it knows.
  await stageOf(page).getByRole('button', { name: earlier }).click();
  await page.getByRole('link', { name: 'Northern Lines', exact: true }).click();
  await expect(stageOf(page)).toHaveCount(0);
  await page.goBack();
  await expect(stageOf(page)).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expectHeld();
});

test('Cut headings stay against the video as different sections scroll past @safari', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mockYouTube(page);
  const { library, chart } = chartLibrary({ youtubeId: VIDEO });
  chart.source = parseLyrics(Array.from({ length: 40 }, (_, i) => `Step ${i + 1}`).join('\n'));
  chart.content.sections.forEach((section, i) => {
    section.lines = chart.source.lines.slice(i * 8, (i + 1) * 8);
  });
  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/cut`);
  await page.getByRole('button', { name: 'Show YouTube video' }).click();
  await expect(stageOf(page)).toBeVisible();

  for (const role of ['intro', 'verse']) {
    const section = page.locator(`section[data-role="${role}"]`);
    const heading = section.locator('[data-sticky-lock]');
    const gaps = await section.evaluate(async (el) => {
      const player = document.querySelector('[data-reference-stage]')!;
      const label = el.querySelector('[data-sticky-lock]')!;
      // Let any stage resize and its ResizeObserver finish laying out before measuring.
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
      const rect = el.getBoundingClientRect();
      const start = window.scrollY + rect.top - player.getBoundingClientRect().bottom;
      const gaps = [];
      for (const fraction of [0.25, 0.4, 0.5, 0.35]) {
        window.scrollTo(0, start + rect.height * fraction);
        await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
        gaps.push(label.getBoundingClientRect().top - player.getBoundingClientRect().bottom);
      }
      return gaps;
    });
    for (const gap of gaps)
      expect(Math.abs(gap), `section=${role} gaps=${JSON.stringify(gaps)}`).toBeLessThan(1);
    await heading.getByRole('button', { name: /bars/i }).click({ trial: true });
    const previousHeight = await heightOf(stageOf(page));
    await handleOf(page).click();
    await expect.poll(() => heightOf(stageOf(page))).not.toBe(previousHeight);
  }
});

test('Cut and Chart remember the open player per song, without starting playback', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mockYouTube(page);
  const made = chartLibrary();
  const other = chartLibrary({ title: 'Other song', youtubeId: VIDEO });
  made.library.songs.push(other.song);
  made.library.charts.push(other.chart);
  await importLibrary(page, made.library);
  const chart = '/charts/' + made.chart.id;
  await page.goto(chart + '/cut');
  await page.getByRole('button', { name: 'Add reference audio or video' }).click();
  const sheet = sheetOf(page);
  await sheet.getByLabel('Audio file').setInputFiles(drumWav({ bpm: 100, seconds: 70, lead: 2.4 }));
  await expect(sheet.getByText('rehearsal take.wav')).toBeVisible();
  await closeSheet(page);
  const stage = stageOf(page);
  await stage.getByRole('button', { name: 'Play the recording' }).click();
  await stage.getByRole('button', { name: 'Pause the recording' }).click();
  await page.goto(chart + '/edit');
  await expect(stage.getByRole('button', { name: 'Play the recording' })).toBeVisible();
  await handleOf(page).click();
  await stage.getByRole('button', { name: 'Reference settings' }).click();
  await sheet.getByLabel('YouTube link').fill(`https://youtu.be/${VIDEO}`);
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.locator('[data-reference-video] iframe')).toBeVisible();
  await closeSheet(page);
  await page.goto('/charts/' + other.chart.id + '/cut');
  await expect(page.getByRole('button', { name: 'Show YouTube video' })).toBeVisible();
  await page.goto(chart + '/cut');
  await expect(page.locator('[data-reference-video] iframe')).toBeVisible();
  expect(await youTubeCalls(page)).not.toContain('play');
  await stage.getByRole('button', { name: 'Hide YouTube video' }).click();
  await page.reload();
  await expect(page.locator('.sheet-title')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show YouTube video' })).toBeVisible();
  await expect(stage).toHaveCount(0);
});

test('the file stays with its song on this device, outside the library', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openWithAudio(page);
  await sheetOf(page).getByRole('button', { name: 'Set start to 0:02.39' }).click();
  await closeSheet(page);
  await page.reload();
  await expect(stageOf(page).getByRole('button', { name: 'Play the recording' })).toBeVisible();
  await expect(railOf(page)).toHaveAttribute('aria-valuemax', '72');
  const library = await page.evaluate(async () => {
    const names = (await indexedDB.databases()).map(({ name }) => name!);
    let text = '';
    for (const name of names.filter((item) => item !== 'drumcharter-media')) {
      const db = await new Promise<IDBDatabase>((done, fail) => {
        const open = indexedDB.open(name);
        open.onsuccess = () => done(open.result);
        open.onerror = () => fail(open.error);
      });
      for (const store of db.objectStoreNames)
        text += await new Promise<string>((done) => {
          const all = db.transaction(store).objectStore(store).getAll();
          all.onsuccess = () => done(JSON.stringify(all.result));
        });
      db.close();
    }
    return { names, text };
  });
  expect(library.names).toContain('drumcharter-media');
  expect(library.text).toContain('Northern Lines');
  expect(library.text).not.toContain('rehearsal take');
  expect(library.text).not.toContain('peaks');

  await moreAction(page, /^Reference audio/);
  await sheetOf(page).getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(stageOf(page)).toHaveCount(0);
  await sheetOf(page).getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(sheetOf(page).getByText('rehearsal take.wav')).toBeVisible();
  await sheetOf(page).getByRole('button', { name: 'Remove', exact: true }).click();
  await closeSheet(page);
  await page.reload();
  await expect(page.locator('.sheet-title')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show reference audio' })).toHaveCount(0);
});

test('a file that isn’t audio is refused in words', async ({ page }) => {
  await page.setViewportSize(PHONE);
  const { library, chart } = chartLibrary();
  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/edit`);
  await moreAction(page, /^Reference audio/);
  const picker = sheetOf(page).getByLabel('Audio file');
  await picker.setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Hello'),
  });
  await expect(sheetOf(page).getByRole('alert')).toHaveText('That isn’t an audio file.');
  await picker.setInputFiles({
    name: 'broken.mp3',
    mimeType: 'audio/mpeg',
    buffer: Buffer.from('This is not music'),
  });
  await expect(sheetOf(page).getByRole('alert')).toContainText('can’t play that file');
  await closeSheet(page);
  await expect(stageOf(page)).toHaveCount(0);
});

test('the recording and the song preview never play together', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.route('https://test.dzcdn.net/preview.wav', (route) =>
    route.fulfill({ contentType: 'audio/wav', body: silentPreview() }),
  );
  const match = {
    id: 42,
    title: 'Northern Lines',
    artist: 'The Tempos',
    album: 'Studio',
    duration: 64,
    version: '',
    link: 'https://www.deezer.com/track/42',
  };
  await page.route('**/api/music?**', (route) =>
    route.fulfill({
      json: { data: { url: 'https://test.dzcdn.net/preview.wav', ...match } },
    }),
  );
  await openWithAudio(page, { extra: { previewMatch: match } });
  await closeSheet(page);
  await stageOf(page).getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(async () => (await audioState(page)).playing).toBe(1);

  await page.getByRole('button', { name: /Show preview and tap tempo/ }).click();
  const ribbon = page.locator('.audio-ribbon');
  await ribbon.getByRole('button', { name: /^Play 30-second preview/ }).click();
  await expect(ribbon.getByRole('button', { name: 'Pause song preview' })).toBeVisible();
  await expect.poll(async () => (await audioState(page)).playing).toBe(0);
  await expect(stageOf(page).getByRole('button', { name: 'Play the recording' })).toBeVisible();

  await stageOf(page).getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(async () => (await audioState(page)).playing).toBe(1);
  expect(
    await page
      .locator('body audio')
      .evaluateAll((all) => all.filter((audio) => !(audio as HTMLAudioElement).paused)),
  ).toHaveLength(0);

  // Its sheet has a way in too, which takes its place.
  await page.getByRole('button', { name: /Show preview and tap tempo/ }).click();
  await ribbon.getByRole('button', { name: /^Preview and tempo details/ }).click();
  await page.getByRole('button', { name: /^Reference audio & video/ }).click();
  await expect(sheetOf(page)).toBeVisible();
  await expect(page.locator('dialog[open]')).toHaveCount(1);
});

test('playing a score written on the chart pauses the recording', async ({ page }) => {
  await page.setViewportSize(PHONE);
  const made = chartLibrary();
  const score = { ...newDrumSheet('4/4'), name: 'Pocket' };
  score.bars[0][0].hits = [{ tick: 0, drum: 'kick' }];
  made.chart.content.sections[0].sheets = [score];
  await openWithAudio(page, { made });
  await closeSheet(page);
  await stageOf(page).getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(async () => (await audioState(page)).playing).toBe(1);
  await page
    .locator('.sheet-scroll')
    .getByRole('button', { name: /Pocket/ })
    .first()
    .click();
  const preview = page.getByRole('dialog', { name: 'Pocket', exact: true });
  // Only looking at it leaves the recording be.
  await expect(preview).toBeVisible();
  expect((await audioState(page)).playing).toBe(1);
  await preview.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(preview.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect.poll(async () => (await audioState(page)).playing).toBe(0);
});

test('replacing or removing a recording can be undone, but never over a newer one @safari', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await mockYouTube(page);
  await openWithAudio(page);
  const sheet = sheetOf(page);
  const start = sheet.getByRole('status', { name: 'Bar 1 is at' });
  const undo = sheet.getByRole('button', { name: 'Undo', exact: true });
  await sheet.getByRole('button', { name: 'Set start to 0:02.39' }).click();
  await expect(start).toHaveText('0:02.39');
  const second = drumWav({ bpm: 100, seconds: 20 }, 'second take.wav');
  await sheet.getByLabel('Audio file').setInputFiles(second);
  await expect(sheet.getByText('second take.wav')).toBeVisible();
  await expect(start).toHaveText('0:00.00');
  await undo.click();
  await expect(sheet.getByText('rehearsal take.wav')).toBeVisible();
  await expect(start).toHaveText('0:02.39');

  // Undo follows a removal out of the sheet. Another tab has chosen a new file by then, so it does
  // nothing.
  await sheet.getByRole('button', { name: 'Remove', exact: true }).click();
  await closeSheet(page);
  const toast = page.locator('.pill-shelf-toast-action');
  await toast.focus();
  const other = await page.context().newPage();
  await other.goto(page.url());
  await moreAction(other, /^Reference audio/);
  await sheetOf(other).getByLabel('Audio file').setInputFiles(second);
  await expect(sheetOf(other).getByText('second take.wav')).toBeVisible();
  await other.close();
  await toast.press('Enter');
  await expect(toast).toHaveCount(0);
  await page.reload();
  await moreAction(page, /^Reference audio/);
  await expect(sheet.getByText('second take.wav')).toBeVisible();

  // The same video again keeps the place set by hand. A different one starts afresh.
  const link = async (url: string) => {
    await sheet.getByLabel('YouTube link').fill(url);
    await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  };
  await link(`https://youtu.be/${VIDEO}`);
  await sheet.getByText('Nudge', { exact: true }).click();
  await sheet.getByRole('button', { name: 'Bar 1 a tenth of a second later' }).click();
  await expect(start).toHaveText('0:00.10');
  await link(`https://www.youtube.com/watch?v=${VIDEO}`);
  await expect(start).toHaveText('0:00.10');
  await link(`https://youtu.be/${VIDEO}?t=7`);
  await expect(start).toHaveText('0:07.00');
  await undo.click();
  await expect(start).toHaveText('0:00.10');
  await link('https://youtu.be/zzzzzzzzzzz');
  await expect(start).toHaveText('0:00.00');
  await expect(sheet.getByText('youtu.be/zzzzzzzzzzz')).toBeVisible();
  await undo.click();
  await expect(sheet.getByText(`youtu.be/${VIDEO}`)).toBeVisible();
  await expect(start).toHaveText('0:00.10');
});

test('leaving the chart stops the recording, and gig mode can open it cleanly on demand', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await mockYouTube(page);
  const made = chartLibrary({ youtubeId: VIDEO });
  const secondSong = newSong('Second Song', 'The Tempos');
  const secondChart = newChart(secondSong.id);
  secondChart.content.bpm = 110;
  secondChart.content.sections = [{ ...newSection('Intro', 'intro'), bars: 4, notes: '' }];
  secondChart.reviewed = true;
  made.library.songs.push(secondSong);
  made.library.charts.push(secondChart);
  const setlist: Library['setlists'][number] = {
    id: uid(),
    name: 'Soundcheck',
    notes: '',
    updatedAt: now(),
    entries: [],
  };
  made.library.setlists.push(setlist);
  addChartsToSetlist(made.library, setlist.id, [made.chart.id, secondChart.id]);
  const { chart } = await openWithAudio(page, { made });
  await closeSheet(page);
  await stageOf(page).getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(async () => (await audioState(page)).playing).toBe(1);
  await page.getByRole('link', { name: 'Northern Lines', exact: true }).click();
  await expect(stageOf(page)).toHaveCount(0);
  await expect.poll(async () => (await audioState(page)).playing).toBe(0);

  // Entering gig mode does not auto-open the stage, aligns the gig crumb cleanly, and the restore
  // button opens and plays the recording on demand.
  await page.goto(`/charts/${chart.id}/play`);
  await expect(page.locator('.gig-crumb')).toBeVisible();
  await expect(stageOf(page)).toHaveCount(0);
  const align = await page.evaluate(() => {
    const heading = document.querySelector('.sheet-heading')!.getBoundingClientRect();
    const crumb = document.querySelector('.gig-crumb')!.getBoundingClientRect();
    return Math.abs(heading.top + heading.height / 2 - (crumb.top + crumb.height / 2));
  });
  expect(align).toBeLessThan(6);

  await page.getByRole('button', { name: 'Show reference audio' }).click();
  await expect(stageOf(page)).toBeVisible();
  // Opening settings from the stage in gig mode keeps the sheet strictly read-only.
  await handleOf(page).click();
  await stageOf(page).getByRole('button', { name: 'Reference settings' }).click();
  const gigSheet = sheetOf(page);
  await expect(gigSheet.getByRole('button', { name: 'YouTube', exact: true })).toBeVisible();
  await expect(gigSheet.getByRole('button', { name: 'Local audio', exact: true })).toBeVisible();
  await expect(gigSheet.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0);
  await expect(gigSheet.getByRole('button', { name: 'Unlink', exact: true })).toHaveCount(0);
  await expect(gigSheet.getByRole('button', { name: 'Sync to beat', exact: true })).toHaveCount(0);
  await closeSheet(page);
  await stageOf(page).getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(async () => (await audioState(page)).playing).toBe(1);
  await stageOf(page).getByRole('button', { name: 'Hide reference audio' }).click();
  await expect(stageOf(page)).toHaveCount(0);

  // In a setlist gig, touch-dragging horizontally on the waveform scrubs without turning the page,
  // while swiping the chart below turns to song 2 (and pauses playback without jumping the page).
  const touchContext = await page
    .context()
    .browser()!
    .newContext({
      viewport: PHONE,
      hasTouch: true,
      baseURL: new URL(page.url()).origin,
    });
  try {
    const touchPage = await touchContext.newPage();
    await mockYouTube(touchPage);
    await openWithAudio(touchPage, { made });
    await touchPage.goto(`/setlists/${setlist.id}/play/${setlist.entries[0].id}`);
    await expect(touchPage.locator('.gig-crumb')).toContainText('1 / 2');
    await touchPage.getByRole('button', { name: 'Show reference audio' }).click();
    await expect(touchPage.locator('[data-reference-tape]')).toBeVisible();
    await pillAtRest(touchPage);
    const cdp = await touchContext.newCDPSession(touchPage);
    const touchSwipe = async (x1: number, x2: number, y: number) => {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: x1, y }],
      });
      for (let step = 1; step <= 6; step++)
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: x1 + ((x2 - x1) * step) / 6, y }],
        });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const tapeBox = (await touchPage.locator('[data-reference-tape]').boundingBox())!;
    await touchSwipe(
      tapeBox.x + tapeBox.width * 0.8,
      tapeBox.x + tapeBox.width * 0.2,
      tapeBox.y + tapeBox.height / 2,
    );
    await expect(touchPage.locator('.gig-crumb')).toContainText('1 / 2');
    await expect.poll(() => placeOf(touchPage)).toBeGreaterThan(0);

    // Swiping the chart itself still turns to song 2 cleanly.
    const rowBox = (await touchPage.locator('[data-section-id]').first().boundingBox())!;
    await touchSwipe(300, 40, rowBox.y + rowBox.height / 2);
    await expect(touchPage.locator('.gig-page:not([data-standby]) .gig-crumb')).toContainText(
      '2 / 2',
    );
    await expect(touchPage.locator('.gig-page[data-standby]')).toHaveCount(0);

    // In landscape, turning away from an open YouTube video lands song 2 directly at the normal
    // left inset without waiting for the outgoing page to unmount and snapping sideways.
    await touchPage.setViewportSize(LANDSCAPE);
    await touchPage.goto(`/setlists/${setlist.id}/play/${setlist.entries[0].id}`);
    await expect(touchPage.locator('.gig-crumb')).toContainText('1 / 2');
    await touchPage.getByRole('button', { name: 'Show reference audio' }).click();
    await handleOf(touchPage).click();
    await touchPage.getByRole('button', { name: 'Reference settings' }).click();
    await sheetOf(touchPage).getByRole('button', { name: 'YouTube', exact: true }).click();
    await closeSheet(touchPage);
    await pillAtRest(touchPage);
    await touchPage.getByRole('button', { name: /^Next/ }).click();
    const incomingXs = await touchPage.evaluate(
      () =>
        new Promise<number[]>((resolve) => {
          const xs: number[] = [];
          const deadline = performance.now() + 5000;
          const look = () => {
            const row = document.querySelector('.gig-page:not([data-standby]) [data-section-id]');
            if (row) xs.push(Math.round(row.getBoundingClientRect().x));
            const turning = document.querySelector('.gig-page[data-standby]') !== null;
            if ((turning || xs.length === 0) && performance.now() < deadline)
              requestAnimationFrame(look);
            else resolve(xs);
          };
          requestAnimationFrame(look);
        }),
    );
    await expect(touchPage.locator('.gig-page[data-standby]')).toHaveCount(0);
    const settledX = Math.round(
      (await touchPage.locator('[data-section-id]').first().boundingBox())!.x,
    );
    // Never sits at the outgoing page's ~291px video inset while turning.
    expect(Math.max(...incomingXs)).toBeLessThan(settledX + 60);
    expect(Math.abs(incomingXs.at(-1)! - settledX)).toBeLessThanOrEqual(2);
  } finally {
    await touchContext.close();
  }
});

test('the scrolling header glides with the chart and stays pinned behind an open sheet @safari', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await mockYouTube(page);
  const { library, chart } = chartLibrary({ youtubeId: VIDEO });
  for (let i = 0; i < 6; i++)
    chart.content.sections.push({
      ...newSection(`Extra ${i + 1}`, 'verse'),
      bars: 8,
      notes: 'Keep it steady',
    });
  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/edit`);

  // Opening a recording from the sheet while scrolled still pins the stage at the top.
  await page.evaluate(() => window.scrollTo(0, 180));
  await moreAction(page, /^Reference audio/);
  await sheetOf(page).getByRole('button', { name: 'YouTube', exact: true }).click();
  await expect(stageOf(page)).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Math.abs(document.querySelector('[data-reference-stage]')!.getBoundingClientRect().top),
      ),
    )
    .toBeLessThan(2);
  await closeSheet(page);
  await pillAtRest(page);

  // While Play-Follow scrolls the page slowly under the video, the non-sticky header carries the
  // same sub-pixel transform as the chart below it.
  await page.evaluate(() => window.scrollTo(0, 0));
  await railOf(page).press('PageUp');
  await railOf(page).press('PageUp');
  await stageOf(page).getByRole('button', { name: 'Play the recording' }).click();
  const matched = await page.evaluate(
    () =>
      new Promise<{ ok: boolean; body: string; head: string; scrollY: number }>((resolve) => {
        const deadline = performance.now() + 5000;
        let last = { body: '', head: '', scrollY: 0 };
        const tick = () => {
          const head = document.querySelector<HTMLElement>('.sheet-head')!;
          const body = document.querySelector<HTMLElement>('.sheet-scroll')!;
          last = {
            body: body.style.transform,
            head: head.style.transform,
            scrollY: window.scrollY,
          };
          if (body.style.transform && head.style.transform === body.style.transform) {
            resolve({ ok: true, ...last });
            return;
          }
          if (performance.now() > deadline) {
            resolve({ ok: false, ...last });
            return;
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
  );
  expect(matched.ok, JSON.stringify(matched)).toBe(true);
});

test('a YouTube video is only fetched when shown, stays at least 200 pixels tall, and leads the chart', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  const requests = await mockYouTube(page);
  const { library, chart } = chartLibrary();
  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/edit`);
  await moreAction(page, /^Reference audio/);
  const sheet = sheetOf(page);
  await expect(sheet.getByRole('link', { name: 'Drum cams' })).toHaveAttribute(
    'href',
    /youtube\.com\/results/,
  );
  await sheet.getByLabel('YouTube link').fill('https://example.com/watch');
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(sheet.getByRole('alert')).toContainText('Paste a link to a YouTube video');
  expect(requests).toEqual([]);
  await sheet.getByLabel('YouTube link').fill(`https://youtu.be/${VIDEO}?t=5`);
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(sheet.getByRole('status', { name: 'Bar 1 is at' })).toHaveText('0:05.00');
  await closeSheet(page);
  expect(requests).toEqual(['https://www.youtube.com/iframe_api']);

  const video = page.locator('[data-reference-video] iframe');
  await expect(video).toBeVisible();
  expect(await heightOf(video)).toBeGreaterThanOrEqual(200);
  expect((await video.boundingBox())!.width).toBeGreaterThanOrEqual(200);
  // Seek into a named section (bar 1 is at 5s) so the live section label is actually measured.
  await railOf(page).press('PageUp');
  await railOf(page).press('PageUp');
  await railOf(page).press('PageUp');
  await expect(stageOf(page)).toContainText('Chorus');
  const section = stageOf(page).getByText('Chorus', { exact: false });
  expect(await section.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
    true,
  );
  // The grip’s touch target straddles the viewer edge, and all controls stay on a single row.
  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 780 });
    await expectControlsInTheClear(page);
    const stage = stageOf(page);
    const bounds = (await stage.boundingBox())!;
    const handle = (await handleOf(page).boundingBox())!;
    expect(handle.y).toBeLessThan(bounds.y + bounds.height);
    expect(handle.y + handle.height).toBeGreaterThan(bounds.y + bounds.height);
    const speed = (await speedOf(page).boundingBox())!;
    for (const button of await stage.getByRole('button').all()) {
      const box = (await button.boundingBox())!;
      expect(box.y).toBeLessThan(speed.y + speed.height);
      expect(box.y + box.height).toBeGreaterThan(speed.y);
    }
  }
  await page.setViewportSize(PHONE);
  await railOf(page).press('Home');
  await drag(page, handleOf(page), { y: -500 });
  expect(await heightOf(video)).toBeGreaterThanOrEqual(200);
  await handleOf(page).press('Home');
  await handleOf(page).press('ArrowUp');
  expect(await heightOf(video)).toBeGreaterThanOrEqual(200);
  await handleOf(page).press('Enter');
  await expect.poll(() => heightOf(video)).toBeGreaterThanOrEqual(319);

  await stageOf(page).getByRole('button', { name: 'Skip forward 2 seconds' }).click();
  await expect(railOf(page)).toHaveAttribute('aria-valuenow', '2');
  await stageOf(page).getByRole('button', { name: 'Skip back 2 seconds' }).click();
  await expect(railOf(page)).toHaveAttribute('aria-valuenow', '0');

  // Play begins a little before bar 1, and the chart waits for it.
  await transportOf(page).getByRole('button', { name: 'Play', exact: true }).click();
  await expect(stageOf(page).getByRole('button', { name: 'Pause the recording' })).toBeVisible();
  expect(await youTubeCalls(page)).toEqual(
    expect.arrayContaining([`video ${VIDEO}`, 'cue 3.0', 'play']),
  );
  await expect.poll(() => placeOf(page)).toBeGreaterThanOrEqual(5);
  await railOf(page).press('PageUp');
  await expect(transportOf(page)).toContainText('Verse');
  expect(await youTubeCalls(page)).toContain('seek 13.0');

  // The video's own button pauses the chart as well.
  await page.evaluate(() =>
    (
      window as unknown as { youTube: { player: { pauseVideo: () => void } } }
    ).youTube.player.pauseVideo(),
  );
  await expect(
    transportOf(page).getByRole('button', { name: 'Resume', exact: true }),
  ).toBeVisible();
  await speedOf(page).click();
  await expect(speedOf(page)).toHaveAttribute('aria-valuenow', '0.75');
  expect(await youTubeCalls(page)).toContain('rate 0.75');
  // A speed from the video's own menu shows here too.
  await page.evaluate(() =>
    (
      window as unknown as { youTube: { player: { setPlaybackRate: (rate: number) => void } } }
    ).youTube.player.setPlaybackRate(2),
  );
  await expect(speedOf(page)).toHaveAttribute('aria-valuenow', '2');
  await speedOf(page).press('ArrowUp');
  await expect(speedOf(page)).toHaveAttribute('aria-valuenow', '2');
  await drag(page, speedOf(page), { x: -20 });
  await expect(speedOf(page)).toHaveAttribute('aria-valuenow', '1.5');
  await speedOf(page).press('ArrowLeft');
  expect(await youTubeCalls(page)).toContain('rate 1.25');

  await stageOf(page).getByRole('button', { name: 'Hide YouTube video' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Show YouTube video' })).toBeVisible();
  // Coming back to the chart asks YouTube for nothing.
  expect(requests).toHaveLength(1);
  await moreAction(page, /^Reference audio/);
  await sheetOf(page).getByRole('button', { name: 'Unlink' }).click();
  await expect(sheetOf(page).getByText('Linked video')).toHaveCount(0);
  await sheetOf(page).getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(sheetOf(page).getByText('Linked video')).toBeVisible();
});

test('a video that can’t be embedded says so and links to YouTube', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await mockYouTube(page, { error: 150 });
  const { library, chart } = chartLibrary({ youtubeId: VIDEO });
  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/edit`);
  await page.getByRole('button', { name: 'Show YouTube video' }).click();
  const stage = stageOf(page);
  await expect(stage.getByRole('alert')).toContainText(
    'doesn’t let this video play on other sites',
  );
  await expect(stage.getByRole('link', { name: 'Open on YouTube' })).toHaveAttribute(
    'href',
    `https://www.youtube.com/watch?v=${VIDEO}`,
  );
  expect(await heightOf(page.locator('[data-reference-video]'))).toBeGreaterThanOrEqual(200);
  await expect(stage.getByRole('button', { name: /Skip forward/ })).toBeDisabled();
  // The chart still has its own silent timer.
  await transportOf(page).getByRole('button', { name: 'Play', exact: true }).click();
  await expect(
    transportOf(page).getByRole('button', { name: /Pause|Cancel count-in/ }),
  ).toBeVisible();
});

test('without a connection to YouTube it says so, and trying again works', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.route(/youtube\.com/, (route) => route.abort());
  const { library, chart } = chartLibrary({ youtubeId: VIDEO });
  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/edit`);
  await page.getByRole('button', { name: 'Show YouTube video' }).click();
  await expect(stageOf(page).getByRole('alert')).toContainText('YouTube couldn’t be reached');
  await mockYouTube(page);
  await stageOf(page).getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('[data-reference-video] iframe')).toBeVisible();
  await expect(stageOf(page).getByRole('alert')).toHaveCount(0);
});

test('trying again works when only half of YouTube’s player had loaded', async ({ page }) => {
  await page.setViewportSize(PHONE);
  let tries = 0;
  await page.route(/youtube\.com/, (route) => {
    if (!route.request().url().endsWith('/iframe_api')) return route.abort();
    tries++;
    // As YouTube's own does it: once it has begun, it won't add the second script again.
    return route.fulfill({
      contentType: 'text/javascript',
      body: `
        var YT; if (!window['YT']) YT = { loading: 0, loaded: 0 };
        if (!YT.loading) {
          YT.loading = 1;
          const script = document.createElement('script');
          script.id = 'www-widgetapi-script';
          script.src = 'https://www.youtube.com/s/player/x/www-widgetapi.js?' + ${tries};
          document.head.append(script);
        }`,
    });
  });
  const { library, chart } = chartLibrary({ youtubeId: VIDEO });
  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/edit`);
  await page.getByRole('button', { name: 'Show YouTube video' }).click();
  const retry = stageOf(page).getByRole('button', { name: 'Try again' });
  await expect(retry).toBeVisible();
  const second = page.waitForRequest(/www-widgetapi\.js\?2$/);
  await retry.click();
  await second;
  await expect(retry).toBeVisible();
  await mockYouTube(page);
  await retry.click();
  await expect(page.locator('[data-reference-video] iframe')).toBeVisible();
});

test('a song with both can switch between them', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await mockYouTube(page);
  await openWithAudio(page, { extra: { youtubeId: VIDEO, youtubeOffset: 3 } });
  const sheet = sheetOf(page);
  await sheet.getByRole('button', { name: 'YouTube', exact: true }).click();
  await expect(sheet.getByRole('status', { name: 'Bar 1 is at' })).toHaveText('0:03.00');
  await expect(page.locator('[data-reference-video] iframe')).toHaveCount(1);
  await sheet.getByRole('button', { name: 'Local audio', exact: true }).click();
  await expect(sheet.getByRole('status', { name: 'Bar 1 is at' })).toHaveText('0:00.00');
  await expect(page.locator('[data-reference-video]')).toHaveCount(0);
  await expect(page.locator('[data-reference-tape]')).toHaveCount(1);

  // Hidden is chosen at once, not when the stage has finished closing.
  const hidden = sheet.getByRole('button', { name: 'Hidden', exact: true });
  const during = await hidden.evaluate(
    (button: HTMLElement) =>
      new Promise<{ stage: boolean; chosen: (string | null)[] }>((resolve) => {
        const read = () => ({
          stage: document.querySelector('[data-reference-stage]') !== null,
          chosen: [...button.parentElement!.children].map((item) =>
            item.getAttribute('aria-pressed'),
          ),
        });
        const observer = new MutationObserver(() => {
          if (button.getAttribute('aria-pressed') !== 'true') return;
          observer.disconnect();
          resolve(read());
        });
        observer.observe(button, { attributes: true, attributeFilter: ['aria-pressed'] });
        button.click();
      }),
  );
  expect(during).toEqual({ stage: true, chosen: ['false', 'false', 'true'] });

  // The one hidden last is the one the header brings back.
  await sheet.getByRole('button', { name: 'YouTube', exact: true }).click();
  await closeSheet(page);
  await stageOf(page).getByRole('button', { name: 'Hide YouTube video' }).click();
  await page.getByRole('button', { name: 'Show YouTube video' }).click();
  await expect(page.locator('[data-reference-video] iframe')).toBeVisible();
  await moreAction(page, /^Reference audio/);
  await sheet.getByRole('button', { name: 'Local audio', exact: true }).click();
  await closeSheet(page);
  await stageOf(page).getByRole('button', { name: 'Hide reference audio' }).click();
  await expect(page.getByRole('button', { name: 'Show reference audio' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show YouTube video' })).toHaveCount(0);
});

test('with reduced motion the tape turns like a page under a moving needle', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openWithAudio(page);
  await closeSheet(page);
  await handleOf(page).click();
  // Straight to its new height.
  expect(
    await stageOf(page).evaluate((stage) => stage.getAnimations({ subtree: true }).length),
  ).toBe(0);
  await stageOf(page).getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(async () => (await audioState(page)).time).toBeGreaterThan(0.3);
  /** The columns that differ between two moments a little apart. */
  const changed = await page.locator('[data-reference-tape] canvas').evaluate(async (element) => {
    const canvas = element as HTMLCanvasElement;
    const read = () =>
      canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.slice();
    const diff = (first: Uint8ClampedArray, second: Uint8ClampedArray) => {
      const columns = new Set<number>();
      for (let i = 0; i < first.length; i++)
        if (first[i] !== second[i]) columns.add(((i / 4) | 0) % canvas.width);
      return columns.size / canvas.width;
    };
    const first = read();
    const deadline = performance.now() + 2000;
    let share = 0;
    while (performance.now() < deadline) {
      await new Promise((done) => setTimeout(done, 150));
      share = diff(first, read());
      if (share > 0) break;
    }
    return share;
  });
  expect(changed).toBeGreaterThan(0);
  expect(changed).toBeLessThan(0.1);
  await drag(page, page.locator('[data-reference-tape]'), { x: 100 }, 0.3);
  await expect(transportOf(page).getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
});

test('without a recording the chart has no stage, and Play is the silent timer', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  const { library, chart } = chartLibrary();
  await importLibrary(page, library);
  // Watch the header BPM pill from first paint to confirm reserving the slot prevents any jump.
  await page.addInitScript(() => {
    const xs: number[] = [];
    (window as unknown as { __metaXs?: number[] }).__metaXs = xs;
    const record = () => {
      const el = document.querySelector('.sheet-status-meta');
      if (el) xs.push(Math.round(el.getBoundingClientRect().left));
      if (xs.length < 40) requestAnimationFrame(record);
    };
    requestAnimationFrame(record);
  });
  await page.goto(`/charts/${chart.id}/edit`);
  await expect(page.locator('.sheet-title')).toBeVisible();
  await expect(stageOf(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Show reference/ })).toHaveCount(0);
  const add = page.getByRole('button', { name: 'Add reference audio or video' });
  await expect(add).toBeVisible();
  const metaXs = await page.evaluate(
    () => (window as unknown as { __metaXs?: number[] }).__metaXs ?? [],
  );
  expect(metaXs.length).toBeGreaterThan(0);
  expect(new Set(metaXs).size).toBe(1);

  // Attach then remove inside a header-opened sheet returns focus to the header button on close.
  await add.focus();
  await add.press('Enter');
  await expect(sheetOf(page)).toBeVisible();
  await sheetOf(page)
    .locator('input[type="file"]')
    .setInputFiles(drumWav({ bpm: 120, seconds: 6 }));
  await expect(stageOf(page)).toBeVisible();
  await sheetOf(page).getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(stageOf(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await pillAtRest(page);
  await expect(add).toBeFocused();

  // Keyboard attach from the header hands focus to the stage once the sheet closes.
  await add.press('Enter');
  await expect(sheetOf(page)).toBeVisible();
  await sheetOf(page)
    .locator('input[type="file"]')
    .setInputFiles(drumWav({ bpm: 120, seconds: 6 }));
  await expect(stageOf(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await pillAtRest(page);
  await expect(stageOf(page).getByRole('button', { name: 'Play the recording' })).toBeFocused();

  // Remove again so Play runs as the silent timer and gig mode stays quiet.
  await moreAction(page, /^Reference audio/);
  await sheetOf(page).getByRole('button', { name: 'Remove', exact: true }).click();
  await closeSheet(page);
  await pillAtRest(page);
  await expect(add).toBeVisible();

  await transportOf(page).getByRole('button', { name: 'Play', exact: true }).click();
  await expect(transportOf(page)).toContainText(/Count-in|Intro/);
  // Read-only gig mode keeps the header quiet when no recording is attached.
  await page.goto(`/charts/${chart.id}/play`);
  await expect(page.locator('.gig-crumb')).toBeVisible();
  await expect(page.locator('.gig-pill-dock')).toBeVisible();
  await page.evaluate(
    (songId) =>
      new Promise<void>((done) => {
        const req = indexedDB.open('drumcharter-media');
        const finish = () => requestAnimationFrame(() => requestAnimationFrame(() => done()));
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('details')) {
            db.close();
            finish();
            return;
          }
          const get = db.transaction('details', 'readonly').objectStore('details').get(songId);
          get.onsuccess = get.onerror = () => {
            db.close();
            finish();
          };
        };
        req.onerror = finish;
      }),
    chart.songId,
  );
  await expect(add).toHaveCount(0);
});

test('changing the beat still suggests its time when bar 1 falls before the recording', async ({
  page,
}) => {
  await openWithAudio(page);
  const sheet = sheetOf(page);
  const stage = stageOf(page);
  const find = sheet.getByRole('button', { name: 'Find in waveform' });
  await sheet.getByText('Nudge', { exact: true }).click();
  await sheet.getByRole('button', { name: 'Bar 1 a tenth of a second earlier' }).click();
  await sheet.getByRole('button', { name: 'Sync to beat' }).click();
  await seeWhatIsThere(page); // Find in waveform replaces Sync to beat under the finger.
  await find.click();
  await expect(stage.getByRole('timer')).toHaveText('0:00.000');
  await stage.getByRole('button', { name: 'Change beat' }).click();
  await sheet.getByRole('button', { name: 'Next beat' }).click();
  await find.click();
  await expect(stage.getByRole('timer')).toHaveText('0:00.400');
  await stage.getByRole('button', { name: 'Change beat' }).click();
  await sheet.getByRole('button', { name: 'Back to reference settings' }).click();
  await expect(sheet.getByRole('status', { name: 'Bar 1 is at' })).toHaveText('−0:00.10');
  await expect.poll(async () => (await audioState(page)).time).toBeCloseTo(0, 2);
});

async function writeScore(page: Page) {
  await page.locator('.timeline-row [data-field="notes"]').first().click();
  await page.getByRole('button', { name: 'Add sheet music', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Write sheet music' });
  await expect(editor.getByRole('group', { name: 'Reference playback' })).toBeVisible();
  await pillAtRest(page);
  return editor;
}

test('restart leaves a later loop and returns both audio transports to the aligned downbeat', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openWithAudio(page);
  await sheetOf(page).getByRole('button', { name: 'Set start to 0:02.39' }).click();
  await closeSheet(page);
  await handleOf(page).click();
  const stage = stageOf(page);
  await railOf(page).press('PageUp');
  await railOf(page).press('PageUp');
  await stage.getByRole('button', { name: /Loop Verse/ }).click();
  await stage.getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(async () => (await audioState(page)).loop).not.toBeNull();
  await stage.getByRole('button', { name: 'Restart from bar 1' }).click();
  await expect.poll(() => audioState(page)).toMatchObject({ playing: 1, loop: null });
  expect((await audioState(page)).from).toBeCloseTo(2.39, 2);
  await expect(stage.getByRole('button', { name: 'Loop Intro' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await stage.getByRole('button', { name: 'Pause the recording' }).click();
  const editor = await writeScore(page);
  const rail = editor.getByRole('slider', { name: 'Place in the recording' });
  await rail.press('PageUp');
  await editor.getByRole('button', { name: 'Restart from bar 1' }).click();
  await expect(rail).toHaveAttribute('aria-valuenow', '2.4');
  expect((await audioState(page)).playing).toBe(0);
  await editor.getByRole('button', { name: 'Waveform' }).click();
  const strip = (await rail.boundingBox())!;
  const skip = (await editor
    .getByRole('button', { name: 'Skip forward 2 seconds' })
    .boundingBox())!;
  expect(strip.y + strip.height).toBeLessThan(skip.y);
  await page.setViewportSize({ width: 320, height: 568 });
  const toggle = editor.getByRole('button', { name: 'Waveform' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  const narrow = (await rail.boundingBox())!;
  expect(narrow.x + narrow.width).toBeLessThan((await toggle.boundingBox())!.x);
  await toggle.click();
  await expect(editor.locator('[data-reference-tape] canvas')).toBeVisible();
});

test('landscape restart stays with Play and keeps an intro loop when bar 1 precedes the recording', async ({
  page,
}) => {
  await page.setViewportSize(LANDSCAPE);
  await mockYouTube(page);
  const { library, chart } = chartLibrary({ youtubeId: VIDEO, youtubeOffset: -2 });
  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/edit`);
  await page.getByRole('button', { name: 'Show YouTube video' }).click();
  const stage = stageOf(page);
  const button = (name: string) => stage.getByRole('button', { name, exact: true });
  await button('Skip forward 2 seconds').click();
  await button('Loop Intro').click();
  const restart = button('Restart from bar 1');
  const box = (await restart.boundingBox())!;
  for (const name of ['Play the recording', 'Skip back 2 seconds']) {
    const other = (await button(name).boundingBox())!;
    expect(box.y).toBeLessThan(other.y + other.height);
    expect(box.y + box.height).toBeGreaterThan(other.y);
  }
  await restart.click();
  await expect(railOf(page)).toHaveAttribute('aria-valuenow', '0');
  await expect(button('Loop Intro')).toHaveAttribute('aria-pressed', 'true');
});

test('chart and editor restart YouTube at bar 1 calculated from a later sync beat', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await mockYouTube(page);
  const { library, chart, song } = chartLibrary({ youtubeId: VIDEO, youtubeOffset: 2 });
  song.youtubeAnchor = {
    id: uid(),
    section: chart.content.sections[1].id,
    bar: 1,
    beat: 1,
    time: 13,
  };
  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/edit`);
  await page.getByRole('button', { name: 'Show YouTube video' }).click();
  await railOf(page).press('End');
  await stageOf(page).getByRole('button', { name: 'Restart from bar 1' }).click();
  await expect(railOf(page)).toHaveAttribute('aria-valuenow', '5');
  await expect.poll(() => youTubeCalls(page)).toContain('cue 5.0');
  const editor = await writeScore(page);
  const button = (name: string) => editor.getByRole('button', { name, exact: true });
  await button('Show score and pause video').click();
  const skip = (await button('Skip forward 2 seconds').boundingBox())!;
  const strip = (await editor.getByRole('slider').boundingBox())!;
  expect(skip.x + skip.width).toBeLessThan(strip.x);
  expect(strip.x + strip.width).toBeLessThanOrEqual((await button('Show video').boundingBox())!.x);
  await editor.getByRole('slider').press('PageUp');
  await button('Play the recording').click();
  await expect.poll(() => youTubeCalls(page)).toContain('play');
  await expect(editor.getByRole('slider')).toHaveAttribute('aria-valuetext', /Verse/);
  await button('Restart from bar 1').click();
  await expect.poll(() => youTubeCalls(page)).toContain('seek 5.0');
  await expect(button('Pause the recording')).toBeVisible();
  await expect(editor.getByRole('slider')).toHaveAttribute('aria-valuetext', /Intro/);
});

test('the score editor borrows closed audio without reopening it on the chart', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openWithAudio(page);
  await closeSheet(page);
  await stageOf(page).getByRole('button', { name: 'Hide reference audio' }).click();
  await expect(stageOf(page)).toHaveCount(0);
  const shelf = (name: string) => transportOf(page).getByRole('button', { name, exact: true });
  await shelf('Play').click();
  await shelf('Pause').click();
  await expect(shelf('Resume')).toBeVisible();
  const editor = await writeScore(page);
  await expect(editor.locator('[data-reference-tape] canvas')).toBeVisible();
  await editor.getByRole('button', { name: 'Close sheet music' }).click();
  await expect(stageOf(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show reference audio' })).toBeVisible();
  await page
    .getByRole('dialog', { name: 'Intro' })
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  await expect(shelf('Resume')).toBeVisible();
});

test('switching recordings in the score editor leaves the chart on its own source', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await mockYouTube(page);
  await openWithAudio(page, { extra: { youtubeId: VIDEO } });
  await closeSheet(page);
  const editor = await writeScore(page);
  const choose = async (name: string) => {
    await editor.getByRole('button', { name: /^Score details/ }).click();
    await editor.getByRole('button', { name, exact: true }).click();
    await expect(editor.getByRole('button', { name: /^Score details/ })).toBeFocused();
  };
  await choose('Video');
  await expect(editor.locator('iframe')).toBeVisible();
  await choose('Audio');
  await expect(editor.locator('[data-reference-tape] canvas')).toBeVisible();
  await choose('Video');
  await editor.getByRole('button', { name: 'Close sheet music' }).click();
  await expect(stageOf(page)).toHaveAttribute('data-source', 'audio');
  await expect(page.locator('iframe')).toHaveCount(0);
});

test('a closed video waits for a tap in the score editor', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await mockYouTube(page);
  const { library, chart } = chartLibrary({ youtubeId: VIDEO });
  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/edit`);
  await page.locator('.timeline-row [data-field="notes"]').first().click();
  await page.getByRole('button', { name: 'Add sheet music', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Write sheet music' });
  await expect(editor.getByLabel('Sheet name')).toBeVisible();
  await expect(page.locator('iframe')).toHaveCount(0);
  await editor.getByRole('button', { name: 'Video', exact: true }).click();
  await expect(editor.locator('iframe')).toBeVisible();
  await editor.getByRole('button', { name: 'Close sheet music' }).click();
  await expect(stageOf(page)).toHaveCount(0);
});

test('the score editor shares the recording, switches scrubbers and keeps score playback separate @safari', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openWithAudio(page);
  await closeSheet(page);
  await railOf(page).press('PageUp');
  const editor = await writeScore(page);
  const slider = editor.getByRole('slider', { name: 'Place in the recording' });
  const button = (name: string) => editor.getByRole('button', { name, exact: true });
  await expect(slider).toHaveAttribute('aria-valuenow', '8');
  await button('Skip forward 2 seconds').click();
  await expect(slider).toHaveAttribute('aria-valuenow', '10');
  const pad = editor.locator('[data-sheet-gesture="pad"]');
  const before = await heightOf(pad);
  await expect(button('Waveform')).toHaveAttribute('aria-pressed', 'true');
  await expect(editor.locator('[data-reference-tape] canvas')).toBeVisible();
  await expect(slider).toHaveAttribute('aria-valuenow', '10');
  await slider.press('ArrowLeft');
  await expect(slider).toHaveAttribute('aria-valuenow', '9.9');
  await button('Skip back 2 seconds').click();
  await expect(slider).toHaveAttribute('aria-valuenow', '7.9');
  await drag(page, slider, { x: -30 });
  await expect
    .poll(async () => Number(await slider.getAttribute('aria-valuenow')))
    .toBeGreaterThan(7.9);
  await slider.press('s');
  await expect(editor.getByText(/^Bar 1, beat 1,/)).toContainText('Snare');
  await button('Score details, 4/4').click();
  expect(await heightOf(pad)).toBe(before);
  await editor.getByLabel('Sheet name').fill('Quiet verse');
  await page.keyboard.press('Escape');
  await expect(button('Score details, 4/4')).toBeFocused();
  await expect(button('Waveform')).toHaveAttribute('aria-pressed', 'true');
  expect(await heightOf(pad)).toBe(before);
  await button('Play the recording').click();
  await expect.poll(async () => (await audioState(page)).playing).toBe(1);
  // Space belongs to the recording transport while it has keyboard focus.
  await button('Pause the recording').press('Space');
  await expect(button('Play the recording')).toBeVisible();
  await expect(button('Play')).toBeVisible();
  await button('Play the recording').press('Space');
  await button('Waveform').click();
  await expect(button('Pause the recording')).toBeVisible();
  await button('Play').click();
  await expect(button('Pause')).toBeVisible();
  await expect.poll(async () => (await audioState(page)).playing).toBe(0);
  await button('Play the recording').click();
  await expect(button('Play')).toBeVisible();
  await expect.poll(async () => (await audioState(page)).playing).toBe(1);
  await button('Insert + Save to Sheet Music').click();
  await expect(editor).toHaveCount(0);
  await expect.poll(async () => (await audioState(page)).playing).toBe(0);
  await expect(page.getByText('Quiet verse', { exact: true }).first()).toBeVisible();
});

test('video stays visible in the score editor and returns to the chart at the same place', async ({
  page,
}) => {
  await keyboardFixture(page);
  await page.setViewportSize(PHONE);
  await mockYouTube(page);
  const { library, chart } = chartLibrary({ youtubeId: VIDEO });
  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/edit`);
  await page.getByRole('button', { name: 'Show YouTube video' }).click();
  await railOf(page).press('PageUp');
  const editor = await writeScore(page);
  await expect(editor.getByRole('button', { name: 'Waveform' })).toHaveCount(0);
  const frame = editor.locator('iframe');
  await expect(frame).toBeVisible();
  const button = (name: string) => editor.getByRole('button', { name, exact: true });
  await button('Kick').click();
  const pad = editor.locator('[data-sheet-gesture="pad"]');
  const position = await pad.boundingBox();
  await button('Score details, 4/4').click();
  await expect(editor.getByLabel('Sheet name')).toBeFocused();
  await button('Close score details').click();
  expect(await pad.boundingBox()).toEqual(position);
  await button('Play the recording').click();
  await expect(button('Pause the recording')).toBeVisible();
  for (const [size, height, reducedMotion] of [
    [PHONE, 440, 'reduce'],
    [{ width: 375, height: 553 }, 290, 'no-preference'],
    [LANDSCAPE, 190, 'no-preference'],
  ] as const) {
    await page.emulateMedia({ reducedMotion });
    await page.setViewportSize(size);
    await button('Kick').scrollIntoViewIfNeeded();
    const beforeKeyboard = await pad.boundingBox();
    await button('Score details, 4/4').click();
    const name = editor.getByLabel('Sheet name');
    await expect(name).toBeFocused();
    await showKeyboard(page, height);
    await expect(frame).toBeHidden();
    await name.click({ trial: true });
    await button('Insert + Save to Sheet Music').click({ trial: true });
    await name.press('Enter');
    await showKeyboard(page, null);
    await expect(frame).toBeVisible();
    await button('Close score details').click();
    await expect(button('Play the recording')).toBeVisible();
    await expect.poll(() => pad.boundingBox()).toEqual(beforeKeyboard);
  }
  // If the drummer scrolls while the video is tucked away, keep the new place.
  await page.setViewportSize({ ...LANDSCAPE, height: 287 });
  await expect(frame).toBeHidden();
  const body = editor.locator('.pill-sheet-body');
  const scrolled = await body.evaluate((el) => {
    el.scrollTop = (el.scrollHeight - el.clientHeight) / 2;
    return el.scrollTop;
  });
  await page.setViewportSize(LANDSCAPE);
  await expect(frame).toBeVisible();
  expect(await body.evaluate((el) => el.scrollTop)).toBe(scrolled);
  for (const size of [PHONE, LANDSCAPE, DESKTOP]) {
    await page.setViewportSize(size);
    await pillAtRest(page);
    await expect(frame).toBeInViewport({ ratio: 0.99 });
    await expect(button('Play the recording')).toBeInViewport({ ratio: 0.99 });
  }
  await button('Play the recording').click();
  await expect.poll(async () => (await youTubeCalls(page)).at(-1)).toBe('play');
  await button('Play full screen').click();
  await expect.poll(async () => (await youTubeCalls(page)).at(-1)).toBe('pause');
  await page.getByRole('button', { name: 'Close full screen' }).click();
  await expect(page).toHaveURL(`/charts/${chart.id}/edit`);
  await editor.getByRole('slider').press('Home');
  await editor.getByRole('slider').press('PageUp');
  await button('Skip forward 2 seconds').click();
  await expect(editor.getByRole('slider')).toHaveAttribute('aria-valuenow', '10');
  await button('Insert + Save to Sheet Music').click();
  await expect(stageOf(page).locator('iframe')).toBeVisible();
  await expect(railOf(page)).toHaveAttribute('aria-valuenow', '10');
});

test.describe('video in the phone score editor', () => {
  async function openLandscapeSection(page: Page) {
    await page.setViewportSize(LANDSCAPE);
    await mockYouTube(page);
    const { library, chart } = chartLibrary({ youtubeId: VIDEO });
    await importLibrary(page, library);
    await page.goto(`/charts/${chart.id}/edit`);
    await page.getByRole('button', { name: 'Show YouTube video' }).click();
    await expect(stageOf(page).locator('iframe')).toBeVisible();
    await pillAtRest(page);
    await page.locator('.timeline-row [data-field="notes"]').first().click();
    await pillAtRest(page);
    await expect(page.locator('dialog.pill-sheet[data-morphing]')).toHaveCount(0);
  }

  test('a pull during the landscape score editor’s opening slide leaves it centred', async ({
    page,
  }) => {
    await openLandscapeSection(page);
    // Watch before clicking so the pull catches the very first frame of the slide.
    await Promise.all([
      page.evaluate(
        () =>
          new Promise<void>((resolve, reject) => {
            const deadline = setTimeout(
              () => reject(new Error('Opening slide did not start in time')),
              10_000,
            );
            const tryGrab = () => {
              const sheet = document.querySelector(
                'dialog[data-morphing="true"]:not([data-covered])',
              );
              const bar = sheet?.querySelector('.pill-sheet-bar');
              if (!sheet || !bar || sheet.getBoundingClientRect().left <= innerWidth / 4)
                return false;
              const touch = (type: string, clientY: number) => {
                const point = new Touch({ identifier: 1, target: bar, clientY });
                bar.dispatchEvent(
                  new TouchEvent(type, {
                    bubbles: true,
                    cancelable: true,
                    touches: [point],
                    changedTouches: [point],
                  }),
                );
              };
              const y = bar.getBoundingClientRect().top;
              touch('touchstart', y);
              touch('touchmove', y + 12);
              const grabbed = sheet.hasAttribute('data-dragging');
              touch('touchcancel', y + 12);
              return grabbed;
            };
            const observer = new MutationObserver(() => {
              if (!tryGrab()) return;
              clearTimeout(deadline);
              observer.disconnect();
              resolve();
            });
            observer.observe(document.body, {
              childList: true,
              subtree: true,
              attributes: true,
              attributeFilter: ['data-morphing', 'data-covered'],
            });
          }),
      ),
      page.getByRole('button', { name: 'Add sheet music', exact: true }).click(),
    ]);
    const editor = page.getByRole('dialog', { name: 'Write sheet music' });
    await expect
      .poll(async () => {
        const box = (await editor.boundingBox())!;
        return Math.abs(box.x + box.width / 2 - LANDSCAPE.width / 2);
      })
      .toBeLessThan(1);
    await expect(editor).toBeInViewport({ ratio: 0.99 });
  });

  test('the landscape score editor moves smoothly between the video and section sheets @safari', async ({
    page,
  }) => {
    await openLandscapeSection(page);

    // The section sits beside the video. The editor takes it in and centres itself.
    // The surface must travel between the two positions without jumping or clipping.
    const swap = async (button: Locator) => {
      const frames = await watch(page, async () => {
        await button.click();
        await pillAtRest(page);
      });
      const bounds = frames.flatMap(({ sheet, sheetRight }) =>
        sheet === null || sheetRight === null ? [] : [{ left: sheet, right: sheetRight }],
      );
      expect(bounds.length).toBeGreaterThan(0);
      expect(Math.min(...bounds.map((b) => b.left))).toBeGreaterThanOrEqual(0);
      expect(Math.max(...bounds.map((b) => b.right))).toBeLessThanOrEqual(LANDSCAPE.width);
      const centres = bounds.map((b) => (b.left + b.right) / 2);
      const distance = Math.max(...centres) - Math.min(...centres);
      expect(distance).toBeGreaterThan(20);
      const steps = centres.slice(1).map((x, i) => Math.abs(x - centres[i]));
      expect(Math.max(...steps), `centres=${JSON.stringify(centres.map(Math.round))}`).toBeLessThan(
        distance * 0.75,
      );
    };
    const add = page.getByRole('button', { name: 'Add sheet music', exact: true });
    await swap(add);
    const editor = page.getByRole('dialog', { name: 'Write sheet music' });
    await editor.getByRole('button', { name: 'Kick', exact: true }).click();
    await expect(editor.locator('iframe')).toBeInViewport({ ratio: 0.99 });
    await editor.getByRole('button', { name: 'Repeats', exact: true }).click();
    const repeats = page.getByRole('dialog', { name: 'Repeats', exact: true });
    await pillAtRest(page);
    await expect(repeats.getByRole('button', { name: 'Select', exact: true })).toBeInViewport({
      ratio: 0.99,
    });
    await repeats.getByRole('button', { name: 'Back to the score' }).click();
    await pillAtRest(page);
    await editor.getByRole('button', { name: 'Close sheet music' }).click();
    const warning = page.getByRole('dialog', { name: 'Keep this score?' });
    await pillAtRest(page);
    const box = (await warning.boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - LANDSCAPE.width / 2)).toBeLessThan(1);
    await swap(warning.getByRole('button', { name: 'Discard', exact: true }));
    await swap(add);
    await editor.getByRole('button', { name: 'Kick', exact: true }).click();
    await swap(editor.getByRole('button', { name: 'Insert + Save to Sheet Music' }));
  });

  test('closing the score editor with video shrinks all the way to the dock', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await mockYouTube(page);
    const { library, chart } = chartLibrary({ youtubeId: VIDEO });
    const score = { ...newDrumSheet('4/4'), name: 'Pocket' };
    score.bars[0][0].hits = [{ tick: 0, drum: 'kick' }];
    chart.content.sections[0].sheets = [score];
    await importLibrary(page, library);
    await page.goto(`/charts/${chart.id}/edit`);
    await page.getByRole('button', { name: 'Show YouTube video' }).click();
    for (const size of [PHONE, LANDSCAPE]) {
      await page
        .getByRole('button', { name: /^Preview Pocket/ })
        .first()
        .click();
      const preview = page.getByRole('dialog', { name: 'Pocket', exact: true });
      await preview.getByRole('button', { name: 'Edit', exact: true }).click();
      const editor = page.getByRole('dialog', { name: 'Write sheet music' });
      await expect(editor.locator('iframe')).toBeVisible();
      await page.setViewportSize(size);
      await pillAtRest(page);

      await closeToDock(page, editor.getByRole('button', { name: 'Close sheet music' }));
      await expect(stageOf(page).locator('iframe')).toBeVisible();
    }
  });

  async function editWithVideo(page: Page, score: ReturnType<typeof newDrumSheet>) {
    await page.setViewportSize(PHONE);
    await mockYouTube(page);
    const { library, chart } = chartLibrary({ youtubeId: VIDEO });
    chart.content.sections[0].sheets = [score];
    await importLibrary(page, library);
    await page.goto(`/charts/${chart.id}/edit`);
    await page.getByRole('button', { name: 'Show YouTube video' }).click();
    await page.locator('.timeline-row [data-field="notes"]').first().click();
    await page.locator('[data-attachment]').last().click();
    const editor = page.getByRole('dialog', { name: 'Write sheet music' });
    await expect(editor).toBeVisible();
    await pillAtRest(page);
    return editor;
  }

  test('the final two-bar repeat has one stave and writes out with the counts in view @safari', async ({
    page,
  }) => {
    const score = newDrumSheet('4/4');
    score.bars = Array.from({ length: 10 }, () => newDrumSheet('4/4').bars[0]);
    for (const i of [6, 8]) score.bars[i][0].hits.push({ drum: 'kick', tick: 0 });
    score.signs = [{ bar: 8, kind: 'two' }];
    const editor = await editWithVideo(page, score);
    const button = (name: string) => editor.getByRole('button', { name, exact: true });
    const beats = editor.getByRole('group', { name: 'Select beat' });
    const pair = button('Bars 9–10, two-bar repeat');
    await expect(button('Bar 10')).toHaveCount(0);
    await button('Bar 1').press('End');
    await expect(pair).toBeInViewport({ ratio: 0.99 });
    await expect(pair.locator('svg path').first()).toBeVisible();
    await expect(button('Bar 8')).toBeInViewport({ ratio: 0.99 });
    await expect(button('Bar 7')).not.toBeInViewport();
    await button('Duplicate bars 9–10').click();
    await expect(button('Bar 11')).toHaveAttribute('aria-pressed', 'true');
    await expect(button('Bar 12')).toBeInViewport({ ratio: 0.99 });
    await expect(button('Kick')).toHaveAttribute('aria-pressed', 'true');
    await button('Undo hit or change').click();
    await expect(pair).toBeInViewport({ ratio: 0.99 });
    await expect(beats).toHaveCount(0);
    await button('Write out').click();
    await expect(beats).toBeInViewport({ ratio: 0.99 });
    await button('Bar 10').click();
    await expect(beats).toBeInViewport({ ratio: 0.99 });
    await button('Undo hit or change').click();
    await expect(pair).toBeInViewport({ ratio: 0.99 });
    await expect(beats).toHaveCount(0);
    await button('Redo hit or change').click();
    await expect(beats).toBeInViewport({ ratio: 0.99 });
  });

  test('writing out a linked last bar keeps all its beats visible through Undo and Redo', async ({
    page,
  }) => {
    const score = newDrumSheet('5/4');
    score.bars = Array.from({ length: 4 }, () => newDrumSheet('5/4').bars[0]);
    for (const i of [2, 3]) score.bars[i][0].hits.push({ drum: 'kick', tick: 0 });
    score.signs = [{ bar: 3, kind: 'one' }];
    const editor = await editWithVideo(page, score);
    const button = (name: string) => editor.getByRole('button', { name, exact: true });
    await button('Bar 1').press('End');
    await expect(button('Bar 4')).toBeInViewport({ ratio: 0.99 });
    await button('Write out').click();
    await expect(button('Beat 5')).toBeInViewport({ ratio: 0.99 });
    await expect(button('Beat 1')).toBeInViewport({ ratio: 0.99 });
    await button('Undo hit or change').click();
    await expect(button('Beat 1')).toHaveCount(0);
    await button('Redo hit or change').click();
    await expect(button('Beat 5')).toBeInViewport({ ratio: 0.99 });
    await button('Beat 5').click();
    await button('Snare').click();
    await expect(editor.getByText(/^Bar 4, beat 5,/)).toContainText('Snare');
  });

  test('a jump along a long score never shows a bar without its stave', async ({ page }) => {
    const score = newDrumSheet('4/4');
    score.bars = Array.from({ length: 40 }, () => newDrumSheet('4/4').bars[0]);
    const editor = await editWithVideo(page, score);
    const button = (name: string) => editor.getByRole('button', { name, exact: true });
    const bars = editor.getByRole('group', { name: 'Bars', exact: true });
    for (const [key, name] of [
      ['End', 'Bar 40'],
      ['Home', 'Bar 1'],
      ['Shift+End', 'Bar 40'],
    ]) {
      const blanks = bars.evaluate(async (rail) => {
        let count = 0;
        for (let frame = 0; frame < 45; frame++) {
          await new Promise(requestAnimationFrame);
          const view = rail.getBoundingClientRect();
          for (const tab of rail.querySelectorAll(':scope > button')) {
            const box = tab.getBoundingClientRect();
            if (box.bottom > view.top + 1 && box.top < view.bottom - 1 && !tab.querySelector('svg'))
              count++;
          }
        }
        return count;
      });
      await bars.locator('[aria-pressed="true"]').first().press(key);
      expect(await blanks).toBe(0);
      await expect(button(name)).toBeInViewport({ ratio: 0.99 });
    }
  });

  test.describe('touch selection', () => {
    test.use({ hasTouch: true });

    test('a touch bar drag leaves the very next beat tap available', async ({ page }) => {
      const score = newDrumSheet('8/4');
      score.bars[0][0].hits.push({ drum: 'kick', tick: 0 });
      score.bars.push(newDrumSheet('8/4').bars[0]);
      const editor = await editWithVideo(page, score);
      const button = (name: string) => editor.getByRole('button', { name, exact: true });
      const cdp = await page.context().newCDPSession(page);
      const centre = async (name: string) => {
        const box = (await button(name).boundingBox())!;
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      };
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [await centre('Bar 1')],
      });
      await expect(button('Bar 1')).toHaveAttribute('data-selected-range', 'true');
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [await centre('Bar 2')],
      });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect(button('Bar 2')).toHaveAttribute('data-selected-range', 'true');
      await button('Beat 2').tap();
      await expect(button('Beat 2')).toHaveAttribute('aria-pressed', 'true');

      // Drag from beat 3 back to beat 2. The counts should only
      // scroll when the pointer approaches an edge, never to centre the anchor.
      const beats = editor.getByRole('group', { name: 'Select beat' });
      const start = await centre('Beat 3');
      const end = await centre('Beat 2');
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(end.x, end.y);
      await expect(button('Beat 2')).toHaveAttribute('data-selected-range', 'true');
      await expect(button('Beat 1')).toBeInViewport({ ratio: 0.99 });
      await page.mouse.up();
      await beats.evaluate((row) => (row.scrollLeft = row.scrollWidth));
      await button('Beat 8').tap();
      await expect(button('Beat 8')).toHaveAttribute('aria-pressed', 'true');
    });
  });

  test('edit a whole bar alongside video, including split beats and rests @safari', async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mockYouTube(page);
    const { library, chart } = chartLibrary({ youtubeId: VIDEO });
    await importLibrary(page, library);
    await page.goto(`/charts/${chart.id}/edit`);
    await page.getByRole('button', { name: 'Show YouTube video' }).click();
    const editor = await writeScore(page);
    const button = (name: string) => editor.getByRole('button', { name, exact: true });
    const beats = editor.getByRole('group', { name: 'Select beat' });
    const bars = editor.getByRole('group', { name: 'Bars', exact: true });
    await button('Add bar').click();
    await button('Add bar').click();
    await button('Bar 1').press('Home');
    await button('Play the recording').click();
    await expect(button('Pause the recording')).toBeVisible();
    await expect(button('Bar 1')).toBeInViewport({ ratio: 0.99 });
    await expect(button('Bar 2')).toBeInViewport({ ratio: 0.99 });
    await expect(button('Bar 3')).not.toBeInViewport();
    const frame = (await editor.locator('iframe').boundingBox())!;
    expect(Math.min(frame.width, frame.height)).toBeGreaterThanOrEqual(200);
    for (const name of ['Bar 1', 'Bar 2']) {
      // The stave has engraved glyphs even before the first hit is written.
      await expect(button(name).locator('svg path').first()).toBeVisible();
      const stave = (await button(name).locator('svg').boundingBox())!;
      expect(stave.x).toBeGreaterThanOrEqual(frame.x + frame.width);
    }
    await page.setViewportSize({ width: 320, height: 568 });
    await expect(button('Beat 4')).toBeInViewport({ ratio: 0.99 });
    await expect(button('Beat 1')).toBeInViewport({ ratio: 0.99 });
    await page.setViewportSize(PHONE);
    // Moving the counts must not change the next tab's place in the list, or its stave.
    const place = (name: string) =>
      button(name).evaluate((tab: HTMLElement) => {
        const stave = tab.querySelector('svg')!.getBoundingClientRect();
        const top = stave.top - tab.getBoundingClientRect().top;
        return { tab: tab.offsetTop, top, width: stave.width, height: stave.height };
      });
    for (const width of [412, PHONE.width]) {
      await page.setViewportSize({ width, height: PHONE.height });
      await button('Bar 1').click();
      const before = [await place('Bar 1'), await place('Bar 2')];
      await button('Bar 2').click();
      await expect(button('Bar 2')).toHaveAttribute('aria-pressed', 'true');
      expect([await place('Bar 1'), await place('Bar 2')]).toEqual(before);
    }
    await expect(bars.getByRole('group', { name: 'Select beat' })).toHaveCount(1);
    const active = (await button('Bar 2').boundingBox())!;
    const counts = (await beats.boundingBox())!;
    expect(counts.y).toBeGreaterThanOrEqual(active.y + active.height);
    expect(counts.y + counts.height).toBeLessThanOrEqual((await button('Bar 3').boundingBox())!.y);
    for (let i = 1; i <= 4; i++) {
      await button(`Beat ${i}`).click();
      await button(i % 2 ? 'Kick' : 'Snare').click();
      await expect(editor.getByText(new RegExp(`^Bar 2, beat ${i},`))).toContainText(
        i % 2 ? 'Kick' : 'Snare',
      );
    }
    await button('Beat 4').press('Control+ArrowLeft');
    await expect(button('Beat 3')).toBeFocused();
    await expect(button('Kick')).toHaveAttribute('aria-pressed', 'true');
    await expect(button('Pause the recording')).toBeVisible();
    await button('Show score and pause video').click();
    await button('Split beat').click();
    await button('Show video').click();
    await expect(button('Beat 1')).toBeInViewport({ ratio: 0.99 });
    await expect(button('Beat 4')).toBeInViewport({ ratio: 0.99 });
    await button('Beat 3, second quaver').click();
    await button('Snare').click();
    await expect(editor.getByText(/^Bar 2, beat 3,/)).toContainText('second quaver');
    await button('Bar 3').click();
    await button('Multi-bar rest').click();
    await expect(beats).toHaveCount(0);
    await button('Write out').click();
    await expect(beats).toBeInViewport({ ratio: 0.99 });
    await expect(editor.locator('iframe')).toBeVisible();
  });

  test('the phone score editor can scrub and change bars beside the playing video @safari', async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await mockYouTube(page);
    const { library, chart } = chartLibrary({ youtubeId: VIDEO });
    await importLibrary(page, library);
    await page.goto(`/charts/${chart.id}/edit`);
    await page.getByRole('button', { name: 'Show YouTube video' }).click();
    const editor = await writeScore(page);
    const button = (name: string) => editor.getByRole('button', { name, exact: true });
    const frame = editor.locator('iframe');
    const slider = editor.getByRole('slider');
    const pad = editor.locator('[data-sheet-gesture="pad"]');
    await expect(frame).toBeInViewport({ ratio: 0.99 });
    // Compare the two views once the opening spring has settled.
    await expect(editor).not.toHaveAttribute('data-morphing', 'true');
    const player = (await frame.boundingBox())!;
    const bars = (await editor.getByRole('group', { name: 'Bars', exact: true }).boundingBox())!;
    const seek = (await slider.boundingBox())!;
    const skip = (await button('Skip forward 2 seconds').boundingBox())!;
    // The scrubber spans both columns. No control overlaps the playing video.
    expect(skip.y + skip.height).toBeLessThanOrEqual(player.y);
    expect(bars.x).toBeGreaterThanOrEqual(player.x + player.width);
    expect(seek.y).toBeGreaterThanOrEqual(player.y + player.height);
    expect(seek.width).toBeGreaterThanOrEqual(player.width + bars.width);
    expect((await button('Add bar').boundingBox())!.y).toBeGreaterThanOrEqual(seek.y + seek.height);
    await drag(page, slider, { x: seek.width / 2 }, 0.1);
    await expect
      .poll(async () => Number(await slider.getAttribute('aria-valuenow')))
      .toBeGreaterThan(0);
    const before = await pad.boundingBox();
    await button('Kick').click();
    // The beat summary is also announced beside the video.
    await expect(editor.getByText(/^Bar 1, beat 1,.*Kick/)).toBeVisible();
    await button('Play the recording').click();
    await expect(button('Pause the recording')).toBeVisible();
    await button('Duplicate bar').click();
    await button('Add bar').click();
    await button('Bar 1').click();
    await button('Bar 1').press('ArrowDown');
    await expect(button('Bar 2')).toHaveAttribute('aria-pressed', 'true');
    await expect(button('Pause the recording')).toBeVisible();
    await button('Show score and pause video').click();
    await expect(frame).toBeHidden();
    await expect.poll(async () => (await youTubeCalls(page)).at(-1)).toBe('pause');
    await expect(editor.getByText(/^Bar 2, beat 1,/)).toContainText('Kick');
    await expect.poll(() => pad.boundingBox()).toEqual(before);
    await button('Play the recording').click();
    await expect(frame).toBeVisible();
    await expect(button('Pause the recording')).toBeVisible();
    await expect(button('Bar 2')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => pad.boundingBox()).toEqual(before);
  });
});

for (const speed of [1, 0.5]) {
  test(`the chart dot holds local audio quiet and resumes the waveform at ${speed}×`, async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await openWithAudio(page);
    await closeSheet(page);
    const stage = stageOf(page);
    if (speed !== 1) {
      await handleOf(page).click();
      await speedOf(page).press('Home');
      await expect(speedOf(page)).toHaveAttribute('aria-valuenow', String(speed));
    }
    await stage.getByRole('button', { name: 'Play the recording' }).click();
    await expect.poll(async () => (await audioState(page)).playing).toBe(1);
    const dot = await grabPlayhead(page);
    await dot.row(1);
    await expect(transportOf(page)).toContainText('Verse');
    await expect.poll(() => placeOf(page)).toBeGreaterThan(14);
    await expect.poll(async () => (await audioState(page)).playing).toBe(0);
    await dot.row(2);
    await expect(railOf(page)).toHaveAttribute('aria-valuetext', /Chorus/);
    const reached = await placeOf(page);
    await page.mouse.up();
    await expect.poll(async () => (await audioState(page)).time).toBeGreaterThanOrEqual(reached);
    await expect.poll(() => placeOf(page)).toBeGreaterThan(reached);
    await expect(transportOf(page)).toContainText('Chorus');
    const audio = await audioState(page);
    expect(audio).toMatchObject({ playing: 1, rate: speed });
    if (speed === 1) expect(audio.starts).toBeGreaterThan(0);
    else expect(audio.starts).toBe(0);
    await stage.getByRole('button', { name: 'Pause the recording' }).click();
    const paused = await grabPlayhead(page);
    await paused.row(1);
    await expect(railOf(page)).toHaveAttribute('aria-valuetext', /Verse/);
    await page.mouse.up();
    await expect(
      transportOf(page).getByRole('button', { name: 'Resume', exact: true }),
    ).toBeVisible();
    expect((await audioState(page)).playing).toBe(0);
  });
}

test('the chart dot previews a landscape video and commits the latest position on blur', async ({
  page,
}) => {
  await page.setViewportSize(LANDSCAPE);
  await mockYouTube(page);
  const { library, chart } = chartLibrary({ youtubeId: VIDEO });
  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/edit`);
  await page.getByRole('button', { name: 'Show YouTube video' }).click();
  const stage = stageOf(page);
  await expect(stage).not.toHaveAttribute('data-sliding');
  await stage.getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(() => placeOf(page)).toBeGreaterThan(0);
  const dot = await grabPlayhead(page);
  await dot.row(1, 0.25);
  await expect(transportOf(page)).toContainText('Verse');
  await expect.poll(() => youTubeCalls(page)).toContainEqual(expect.stringMatching(/^seek /));
  await dot.row(1, 0.65);
  await expect.poll(() => placeOf(page)).toBeGreaterThan(15);
  await expect(dot.label).toHaveText(/Verse 1 · bar/);
  await expect(dot.label).toBeInViewport({ ratio: 1 });
  const dropped = await placeOf(page);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.mouse.move(10, 10);
  await page.mouse.up();
  await expect(dot.label).toBeHidden();
  await expect.poll(() => placeOf(page)).toBeGreaterThan(dropped);
  await expect(transportOf(page)).toContainText('Verse');
  const calls = await youTubeCalls(page);
  expect(calls.slice(-2)).toEqual([expect.stringMatching(/^seek /), 'play']);
  expect(calls.filter((c) => c === 'pause')).toHaveLength(1);
});

test('a paused chart dot stops scrolling at the offset video end and reverses immediately', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await mockYouTube(page);
  const { library, chart } = chartLibrary({ youtubeId: VIDEO, youtubeOffset: 10 });
  chart.content.sections = Array.from({ length: 36 }, (_, i) => ({
    ...newSection(`Part ${i + 1}`, 'verse'),
    bars: 4,
    notes: 'Keep it steady',
  }));
  await importLibrary(page, library);
  await page.goto(`/charts/${chart.id}/edit`);
  await page.getByRole('button', { name: 'Show YouTube video' }).click();
  const stage = stageOf(page);
  await expect(stage).not.toHaveAttribute('data-sliding');
  await stage.getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(() => placeOf(page)).toBeGreaterThan(8);
  await stage.getByRole('button', { name: 'Pause the recording' }).click();
  const dot = await grabPlayhead(page);
  const dock = (await page.locator('.pill-dock-stage').boundingBox())!;
  await dot.move(dock.y + dock.height / 2);
  await expect.poll(() => placeOf(page)).toBe(150);
  // Keep holding past the end. The rest of the chart has no recording.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let frames = 30;
        const frame = () => (--frames ? requestAnimationFrame(frame) : resolve());
        requestAnimationFrame(frame);
      }),
  );
  await expect(dot.label).toHaveText(/Verse 18 · bar/);
  await expect(dot.label).toBeInViewport({ ratio: 1 });
  const video = (await stage.boundingBox())!;
  const label = (await dot.label.boundingBox())!;
  expect(label.y).toBeGreaterThan(video.y + video.height);
  expect(label.y + label.height).toBeLessThan(dock.y);
  await dot.move((dock.y + video.y + video.height) / 2);
  await expect.poll(() => placeOf(page)).toBeLessThan(150);
  await page.mouse.up();
  await expect(stage.getByRole('button', { name: 'Play the recording' })).toBeVisible();
});

// Adding the offset to the section's start and taking it off again lands just short of it in one
// and just past it in the other.
for (const { offset, bars } of [
  { offset: 0.7, bars: 4 },
  { offset: 2.8, bars: 3 },
]) {
  test(`a paused drop among cues stays put with a recording ${offset}s ahead`, async ({ page }) => {
    await page.setViewportSize(PHONE);
    await mockYouTube(page);
    const { library, chart } = chartLibrary({ youtubeId: VIDEO, youtubeOffset: offset });
    chart.content.sections[0].bars = bars;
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
    await page.goto(`/charts/${chart.id}/edit`);
    await page.getByRole('button', { name: 'Show YouTube video' }).click();
    const stage = stageOf(page);
    await expect(stage).not.toHaveAttribute('data-sliding');
    await stage.getByRole('button', { name: 'Play the recording' }).click();
    await expect.poll(() => placeOf(page)).toBeGreaterThan(offset);
    await stage.getByRole('button', { name: 'Pause the recording' }).click();
    await page.getByRole('slider', { name: 'Chart position' }).press('Home');
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    const dot = await grabPlayhead(page);
    await dot.row(4);
    await expect(dot.label).toHaveText(/Verse 1 · bar 1$/);
    const held = (await dot.head.boundingBox())!;
    await page.mouse.up();
    await expect(dot.label).toBeHidden();
    await expect(dot.head).toHaveAttribute('aria-valuetext', /^Verse 1/);
    await expect(dot.head).toBeInViewport({ ratio: 1 });
    expect(Math.abs((await dot.head.boundingBox())!.y - held.y)).toBeLessThan(2);
  });
}

test('a loop going round brings the page back while a low drop is still gliding', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const made = chartLibrary();
  // Sixteen seconds of Verse, several screens tall.
  made.chart.content.sections[1].notes = 'Keep it steady and leave room for the vocal. '.repeat(35);
  await openWithAudio(page, { made });
  await closeSheet(page);
  const stage = stageOf(page);
  const dot = page.getByRole('slider', { name: 'Chart position' });
  await stage.getByRole('button', { name: 'Play the recording' }).click();
  await expect.poll(async () => (await audioState(page)).playing).toBe(1);
  await dot.press('PageDown');
  await handleOf(page).click();
  await stage.getByRole('button', { name: 'Loop Verse' }).click();
  await dot.press('PageDown');
  await expect.poll(() => placeOf(page)).toBeGreaterThan(19);
  const held = await grabPlayhead(page);
  const dock = (await page.locator('.pill-dock-stage').boundingBox())!;
  await held.move(dock.y - 90);
  await expect(held.label).toBeVisible();
  const scrolled = await page.evaluate(() => scrollY);
  await page.mouse.up();
  await expect.poll(() => placeOf(page), { intervals: [50] }).toBeLessThan(12);
  expect((await audioState(page)).starts).toBeGreaterThan(0);
  await expect(dot).toBeInViewport({ timeout: 500 });
  expect(await page.evaluate(() => scrollY)).toBeLessThan(scrolled);
});
