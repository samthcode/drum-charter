import { expect, test, type Locator, type Page } from '@playwright/test';
import { grabPlayhead } from './playhead';
import { newDrumSheet, type DrumSheet } from '../src/lib/drums';
import {
  emptyLibrary,
  newChart,
  newSection,
  newSong,
  now,
  uid,
  type SetlistEntryRecord as Entry,
} from '../src/lib/model';
import { dragDown, sideways } from './pill-helpers';

const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole('button', { name, exact: true });
const editorOf = (page: Page) =>
  page.getByRole('dialog', { name: 'Write sheet music', exact: true });

/** Count the drums and clicks the page has asked the browser to sound. */
async function listen(page: Page) {
  await page.addInitScript(() => {
    const heard = { drums: 0 };
    const out: { meter?: AnalyserNode } = {};
    Object.assign(window, { heard, out });
    const connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode) => AudioNode;
    AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode) {
      if (to === this.context.destination) {
        out.meter = this.context.createAnalyser();
        connect.call(this, out.meter);
      }
      return connect.call(this, to);
    } as typeof AudioNode.prototype.connect;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      heard.drums++;
      return start.apply(this, args);
    };
  });
}
const drums = (page: Page) =>
  page.evaluate(() => (window as unknown as { heard: { drums: number } }).heard.drums);
/** Whether anything new is sounded over the next while. */
async function sounding(page: Page) {
  const before = await drums(page);
  await page.waitForTimeout(900);
  return (await drums(page)) > before;
}

/** The loudest sample that really leaves the page over the next while. */
async function loudest(page: Page) {
  return page.evaluate(async () => {
    const { out } = window as unknown as { out: { meter?: AnalyserNode } };
    let peak = 0;
    for (let i = 0; i < 40; i++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      const samples = new Float32Array(2048);
      out.meter?.getFloatTimeDomainData(samples);
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
    }
    return peak;
  });
}

/** Four bars with a drum on every beat, so there is always something to hear. */
function groove(name: string): DrumSheet {
  const sheet = { ...newDrumSheet('4/4'), name };
  const [bar] = sheet.bars;
  sheet.bars = Array.from({ length: 4 }, () =>
    bar.map((beat, i) => ({
      ...beat,
      hits: [
        { tick: 0, drum: 'hat' as const },
        { tick: 0, drum: i % 2 ? ('snare' as const) : ('kick' as const) },
      ],
    })),
  );
  return sheet;
}
/** One song with a groove in it. As a set, it is played twice. */
async function library(
  page: Page,
  prefs: Record<string, unknown> = {},
  { asSet = false, placed = true } = {},
) {
  const library = emptyLibrary();
  const song = newSong('Northern Lines', 'The Tempos');
  const chart = newChart(song.id);
  const sheet = groove('Pocket');
  chart.content.bpm = 150;
  chart.content.sections = [
    {
      ...newSection('Verse', 'verse'),
      bars: 8,
      sheets: [
        {
          ...sheet,
          id: `${sheet.id}-placed`,
          ...(placed && { playsFrom: { bar: 1, loop: true } }),
        },
      ],
    },
    { ...newSection('Chorus', 'chorus'), bars: 8 },
  ];
  chart.reviewed = true;
  library.songs.push(song);
  library.charts.push(chart);
  const plain = { ...newDrumSheet('4/4'), name: 'Backbeat' };
  plain.bars = [plain.bars[0].map((beat) => ({ ...beat, hits: [{ tick: 0, drum: 'snare' }] }))];
  library.sheetMusic = [sheet, plain];
  const setlist = {
    id: uid(),
    name: 'Friday',
    notes: '',
    updatedAt: now(),
    entries: [] as Entry[],
  };
  if (asSet) {
    setlist.entries = [0, 1].map(() => ({
      id: uid(),
      versionId: uid(),
      chartId: chart.id,
      note: '',
    }));
    library.versions = setlist.entries.map(({ versionId }, i) => ({
      id: versionId,
      chartId: chart.id,
      song: structuredClone(song),
      number: i + 1,
      createdAt: now(),
      content: structuredClone(chart.content),
      lyricsPermitted: true,
      attribution: '',
      sourceWarnings: [],
    }));
    library.setlists.push(setlist);
  }
  await page.goto('/settings/backup');
  await page.evaluate(
    (prefs) => localStorage.setItem('drumcharter:prefs:v1', JSON.stringify(prefs)),
    prefs,
  );
  await page.reload();
  await page.locator('input[type=file]').setInputFiles({
    name: 'playback.json',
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
  await button(page, 'Import safely').click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  return asSet ? setlist.id : chart.id;
}
async function preview(page: Page, name = 'Pocket') {
  await page.goto('/sheet-music');
  return open(page, name);
}
async function open(page: Page, name: string) {
  await page
    .getByRole('button', { name: new RegExp(`^${name}`) })
    .first()
    .click();
  return page.getByRole('dialog', { name, exact: true });
}
const AT_ONCE = { player: { tempo: 160, countIn: 'none' } };

test.beforeEach(({ page }) => listen(page));

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test(
    'a score plays from its preview, follows its bars and stops when it is closed',
    { tag: '@safari' },
    async ({ page }) => {
      await library(page, AT_ONCE);
      const sheet = await preview(page);
      expect(await sideways(page)).toEqual([0]);
      await button(sheet, 'Play').tap();
      await expect(sheet.getByText('Bar 2', { exact: true })).toBeVisible({ timeout: 10_000 });
      expect(await sideways(page)).toEqual([0]);
      expect(await sounding(page)).toBe(true);

      await button(sheet, 'Pause').tap();
      const at = await drums(page);
      await page.waitForTimeout(600);
      expect(await drums(page)).toBe(at);

      await button(sheet, 'Play').tap();
      await expect(button(sheet, 'Pause')).toBeVisible();
      await sheet.getByRole('button', { name: /^Close/ }).tap();
      await expect(sheet).toBeHidden();
      expect(await sounding(page)).toBe(false);
    },
  );

  test(
    'the player keeps its place below the music, however far that scrolls',
    { tag: '@safari' },
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 460 });
      await library(page, AT_ONCE);
      const sheet = await preview(page);
      const player = sheet.getByRole('group', { name: 'Playback' });
      const music = sheet.locator('.pill-sheet-body');
      const ends = () =>
        music.evaluate((el) => ({ end: el.getBoundingClientRect().bottom, at: el.scrollTop }));
      await expect(sheet.getByRole('button', { name: 'Play', exact: true })).toBeFocused();
      const { end, at } = await ends();
      expect(at).toBe(0);
      const { y } = (await player.boundingBox())!;
      // Within the scrolling part it would bounce with the music at the end, on a phone.
      expect(y).toBeGreaterThanOrEqual(end);
      await music.evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }));
      expect((await ends()).at).toBeGreaterThan(0);
      expect((await player.boundingBox())!.y).toBe(y);

      // It is part of the sheet, so pulling it down closes that.
      await dragDown(player, [60, 120, 180, 240]);
      await expect(sheet).toBeHidden();
    },
  );

  test('a range of bars goes round until it is stopped', async ({ page }) => {
    await library(page, AT_ONCE);
    const sheet = await preview(page);
    await button(sheet, 'Loop, off').tap();
    await sheet.getByRole('group', { name: 'Loop', exact: true }).getByText('Bars').tap();
    await button(sheet, 'To bar, later').tap();
    await expect(button(sheet, 'Loop, bars 1 to 2')).toBeVisible();
    await button(sheet, 'Play').tap();
    for (const bar of ['Bar 2', 'Bar 1', 'Bar 2'])
      await expect(sheet.getByText(bar, { exact: true })).toBeVisible({ timeout: 15_000 });
  });

  test(
    'the score being written plays, with changes heard as they are made',
    { tag: '@safari' },
    async ({ page }) => {
      await page.goto('/sheet-music');
      await button(page, 'New score').first().tap();
      const editor = editorOf(page);
      await expect(button(editor, 'Play')).toBeDisabled();
      await button(editor, 'Snare').tap();
      await button(editor, 'Add bar').tap();
      await button(editor, 'Kick').tap();
      await button(editor, 'Bar 1').tap();

      await button(editor, 'Play').tap();
      const second = button(editor, 'Bar 2');
      await expect(second).toHaveAttribute('data-playing', '', { timeout: 10_000 });
      // The music shows the bar it has reached, until something is written.
      await expect(second).toHaveAttribute('aria-pressed', 'true');
      await expect(button(editor, 'Bar 1')).toHaveAttribute('data-playing', '', {
        timeout: 10_000,
      });
      await button(editor, 'Hi-hat').tap();
      await expect(button(editor, 'Pause')).toBeVisible();
      expect(await sideways(page)).toEqual([0]);

      await button(editor, 'Loop, whole score').tap();
      await expect(button(editor, 'Loop, this bar')).toBeVisible();
      await button(editor, 'Stop').tap();
      await expect(button(editor, 'Play')).toBeVisible();
      expect(await sounding(page)).toBe(false);
    },
  );

  test('a hit sounds as it is written, unless Settings turns that off', async ({ page }) => {
    await page.goto('/sheet-music');
    await button(page, 'New score').first().tap();
    const editor = editorOf(page);
    await button(editor, 'Snare').tap();
    // The first tap may only have time to fetch the sounds.
    await expect(async () => {
      const before = await drums(page);
      await button(editor, 'Kick').tap();
      await page.waitForTimeout(300);
      expect(await drums(page)).toBeGreaterThan(before);
    }).toPass({ timeout: 20_000 });
    // Taking a hit away is silent.
    if ((await button(editor, 'Kick').getAttribute('aria-pressed')) !== 'true')
      await button(editor, 'Kick').tap();
    await page.waitForTimeout(300);
    const before = await drums(page);
    await button(editor, 'Kick').tap();
    await page.waitForTimeout(300);
    expect(await drums(page)).toBe(before);

    await library(page, { playback: { audition: false } });
    await page.goto('/sheet-music');
    await button(page, 'New score').first().tap();
    const quiet = await drums(page);
    await button(editor, 'Snare').tap();
    await button(editor, 'Kick').tap();
    await page.waitForTimeout(600);
    expect(await drums(page)).toBe(quiet);
  });
});

test('a solo is shown while it lasts, and never silences another score', async ({ page }) => {
  await library(page, { player: { tempo: 160, countIn: 'none', loop: true } });
  let sheet = await preview(page);
  await button(sheet, 'Mixer').click();
  const mixer = page.getByRole('dialog', { name: 'Mixer', exact: true });
  await button(mixer, 'Solo Hi-hat').click();
  await button(mixer, 'Close mixer').click();
  await expect(button(sheet, /^Mixer, Hi-hat soloed$/)).toBeVisible();
  await sheet.getByRole('button', { name: /^Close/ }).click();

  sheet = await open(page, 'Backbeat');
  await expect(button(sheet, 'Mixer')).toBeVisible();
  await button(sheet, 'Play').click();
  await expect.poll(() => loudest(page), { timeout: 20_000 }).toBeGreaterThan(0.02);
});

test('a solo is let go of when its drum is taken out of the score', async ({ page }) => {
  await page.goto('/sheet-music');
  await button(page, 'New score').first().click();
  const editor = editorOf(page);
  await button(editor, 'Snare').click();
  await button(editor, 'Kick').click();
  await button(editor, 'Play').click();
  await button(editor, /^Playback options/).click();
  const options = page.getByRole('dialog', { name: 'Playback', exact: true });
  await button(options, 'Mixer').click();
  const mixer = page.getByRole('dialog', { name: 'Mixer', exact: true });
  await button(mixer, 'Solo Kick').click();
  await button(mixer, 'Close mixer').click();
  // A second press on the same × at once would count as a double tap.
  await page.keyboard.press('Escape');
  await expect(options).toHaveCount(0);
  await expect(button(editor, /^Playback options, .* Kick soloed$/)).toBeVisible();
  await button(editor, 'Kick').click();
  await expect(button(editor, /soloed$/)).toHaveCount(0);
  await expect.poll(() => loudest(page), { timeout: 20_000 }).toBeGreaterThan(0.02);
});

test('Space plays and pauses, and still presses a control the keyboard is on', async ({ page }) => {
  await library(page, AT_ONCE);
  const sheet = await preview(page);
  await page.keyboard.press('Space');
  await expect(button(sheet, 'Pause')).toBeVisible();
  await button(sheet, /^Tempo/).click();
  await page.keyboard.press('Space');
  await expect(button(sheet, 'Play')).toBeVisible();
  // Moving there by keyboard makes it the button's own key.
  await page.keyboard.press('Tab');
  await expect(button(sheet, 'Loop, off')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(button(sheet, 'Loop, off')).toHaveAttribute('aria-expanded', 'true');
  await expect(button(sheet, 'Play')).toBeVisible();
});

test('a kit that cannot be downloaded gives way to the drum machine', async ({ page }) => {
  await library(page, AT_ONCE);
  await page.route('**/sounds/**', (route) => route.abort());
  const sheet = await preview(page);
  await button(sheet, 'Play').click();
  await expect(sheet.getByText(/couldn’t be downloaded, so the drum machine/)).toBeVisible({
    timeout: 20_000,
  });
  expect(await sounding(page)).toBe(true);
});

test('a kit that has been played plays again with no connection', async ({ page }) => {
  await library(page, AT_ONCE);
  const sheet = await preview(page);
  const fetched: string[] = [];
  await page.route('**/sounds/**', (route) => {
    fetched.push(route.request().url());
    return route.continue();
  });
  await button(sheet, 'Play').click();
  await expect(sheet.getByText('Bar 2', { exact: true })).toBeVisible({ timeout: 20_000 });
  expect(fetched.length).toBeGreaterThan(0);

  await page.route('**/sounds/**', (route) => route.abort());
  await preview(page);
  await button(sheet, 'Play').click();
  await expect(sheet.getByText('Bar 2', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(sheet.getByText(/couldn’t be downloaded/)).toHaveCount(0);
});

test('a kit that fails to download after it was tried leaves the chosen one playing', async ({
  page,
}) => {
  await page.goto('/settings/sounds');
  const failed: Promise<void>[] = [];
  let fail = () => {};
  const late = new Promise<void>((resolve) => (fail = resolve));
  await page.route('**/sounds/vintage/**', (route) => {
    failed.push(late.then(() => route.abort()));
  });
  await button(page, 'Play').click();
  await expect.poll(() => sounding(page), { timeout: 20_000 }).toBe(true);
  await button(page, 'Hear Vintage').click();
  await expect.poll(() => failed.length).toBeGreaterThan(0);
  await button(page, 'Stop Vintage').click();
  await button(page, 'Play').click();
  await expect(button(page, 'Stop Studio')).toBeVisible();
  fail();
  await Promise.all(failed);
  // Long enough for the failure to reach the player.
  await page.waitForTimeout(500);
  await expect(page.getByText(/couldn’t be downloaded/)).toHaveCount(0);
});

test('Settings tries kits, keeps the chosen one and mixes in parts of others', async ({ page }) => {
  await page.goto('/settings/sounds');
  await button(page, 'Hear Drum machine').click();
  await expect(page.getByText('Trying this kit')).toBeVisible();
  await expect.poll(() => sounding(page), { timeout: 20_000 }).toBe(true);
  // Trying a kit does not choose it.
  await expect(button(page, /^Studio /)).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Stop Drum machine').click();

  await button(page, /^Drum machine /).click();
  await page.goto('/settings/mixer');
  await button(page, 'Snare from Drum machine. Change').click();
  await page.getByRole('dialog').getByText('Studio', { exact: true }).click();
  await expect(button(page, 'Snare from Studio. Change')).toBeVisible();
  await page.reload();
  await expect(button(page, 'Kick from Drum machine. Change')).toBeVisible();
  await expect(button(page, 'Snare from Studio. Change')).toBeVisible();
});

test('a section’s score sounds under Play only when it is asked to', async ({ page }) => {
  const id = await library(page, { countInLength: 'none' });
  await page.goto(`/charts/${id}/play`);
  const play = page.locator('.pill-shelf').getByRole('button', { name: /^Play 150 BPM$/ });
  await play.click();
  await page.waitForTimeout(1500);
  expect(await drums(page)).toBe(0);

  await page.evaluate(() =>
    localStorage.setItem(
      'drumcharter:prefs:v1',
      JSON.stringify({ countInLength: 'none', playback: { grooves: true } }),
    ),
  );
  await page.reload();
  await play.click();
  await expect.poll(() => drums(page), { timeout: 20_000 }).toBeGreaterThan(0);
});

test('a score with no place in its section stays silent under Play', async ({ page }) => {
  const id = await library(
    page,
    { countInLength: 'none', playback: { grooves: true } },
    { placed: false },
  );
  await page.goto(`/charts/${id}/play`);
  await page.getByRole('button', { name: /^Play 150 BPM$/ }).click();
  await page.waitForTimeout(1500);
  expect(await drums(page)).toBe(0);
});

test('a song’s scores go quiet as the gig moves to the next song', async ({ page }) => {
  const id = await library(
    page,
    { countInLength: 'none', playback: { grooves: true } },
    { asSet: true },
  );
  await page.goto(`/setlists/${id}`);
  await page.getByRole('link', { name: 'Start set' }).click();
  await page.getByRole('button', { name: /^Play 150 BPM$/ }).click();
  await expect.poll(() => drums(page), { timeout: 20_000 }).toBeGreaterThan(0);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('status').filter({ hasText: 'song 2 of 2' })).toBeAttached();
  await page.waitForTimeout(300);
  expect(await sounding(page)).toBe(false);
});

test('a dot drag holds Click and Hear scores until release', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    const probe = Object.assign(window, { clicks: 0 });
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...args) {
      probe.clicks++;
      return start.apply(this, args);
    };
  });
  const clicks = () => page.evaluate(() => (window as unknown as { clicks: number }).clicks);
  const id = await library(page, {
    countInLength: 'none',
    playClick: true,
    playback: { grooves: true },
  });
  await page.goto(`/charts/${id}/play`);
  await button(page, 'Play 150 BPM').click();
  await expect.poll(() => drums(page)).toBeGreaterThan(0);
  await expect.poll(clicks).toBeGreaterThan(0);
  const dot = await grabPlayhead(page);
  await dot.row(0, 0.55);
  await expect.poll(dot.time).toBeGreaterThanOrEqual(6);
  const held = await clicks();
  expect(await sounding(page)).toBe(false);
  expect(await clicks()).toBe(held);
  await page.mouse.up();
  await expect.poll(clicks).toBeGreaterThan(held);
  expect(await sounding(page)).toBe(true);
});
