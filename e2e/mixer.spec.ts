import { expect, test, type Locator, type Page } from '@playwright/test';
import { newDrumSheet } from '../src/lib/drums';
import { emptyLibrary, newChart, newSection, newSong } from '../src/lib/model';
import { moreAction } from './pill-helpers';
import { drumWav } from './reference-fixture';

const PHONE = { width: 360, height: 780 };
const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole('button', { name, exact: true });
const mixerOf = (page: Page) => page.getByRole('dialog', { name: 'Mixer', exact: true });
const fader = (page: Page, name: string) =>
  page.getByRole('slider', { name: `${name} level`, exact: true });
/** Drum sounds started so far. */
const drums = (page: Page) => page.evaluate(() => (window as unknown as { drums: number }).drums);

/** A song whose verse plays a groove, in a library of its own. */
async function open(page: Page, prefs: Record<string, unknown> = {}) {
  await page.addInitScript(() => {
    const heard = window as unknown as { drums: number; audio: HTMLAudioElement[] };
    Object.assign(heard, { drums: 0, audio: [] });
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      heard.drums++;
      return start.apply(this, args);
    };
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this instanceof HTMLAudioElement) heard.audio.push(this);
      return play.call(this);
    };
  });
  const library = emptyLibrary();
  const song = newSong('Northern Lines', 'The Tempos');
  const chart = newChart(song.id);
  const groove = newDrumSheet('4/4');
  groove.bars = [
    groove.bars[0].map((beat, i) => ({
      ...beat,
      hits: [
        { tick: 0, drum: 'hat' as const },
        { tick: 0, drum: i % 2 ? ('snare' as const) : ('kick' as const) },
      ],
    })),
  ];
  chart.content.bpm = 150;
  chart.content.sections = [
    {
      ...newSection('Verse', 'verse'),
      bars: 64,
      sheets: [{ ...groove, playsFrom: { bar: 1, loop: true } }],
    },
  ];
  chart.reviewed = true;
  library.songs.push(song);
  library.charts.push(chart);
  await page.goto('/settings/backup');
  await page.evaluate(
    (prefs) => localStorage.setItem('drumcharter:prefs:v1', JSON.stringify(prefs)),
    { countInLength: 'none', playback: { kit: 'machine' }, ...prefs },
  );
  await page.reload();
  await page.locator('input[type=file]').setInputFiles({
    name: 'mixer.json',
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
  await page.goto(`/charts/${chart.id}/edit`);
  return `/charts/${chart.id}/edit`;
}
async function drag(page: Page, target: Locator, by: number) {
  const box = (await target.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + by, { steps: 8 });
  await page.mouse.up();
}

test('a song follows the defaults until it is given a mix, then keeps it', async ({ page }) => {
  await page.setViewportSize(PHONE);
  const chart = await open(page);
  await button(page, 'Mixer').click();
  const mixer = mixerOf(page);
  await expect(button(mixer, 'Using defaults')).toBeDisabled();
  await expect(button(mixer, 'Mute Drums')).toHaveAttribute('aria-pressed', 'true');
  // Muted drums come in as soon as they are let back, without starting again.
  await button(mixer, 'Play').click();
  await page.waitForTimeout(700);
  expect(await drums(page)).toBe(0);
  await button(mixer, 'Mute Drums').click();
  await expect.poll(() => drums(page), { timeout: 20_000 }).toBeGreaterThan(2);
  await button(mixer, 'Mute Drums').click();
  await button(mixer, 'Use defaults').click();

  // A fader put back before it is let go has changed nothing.
  const box = (await fader(page, 'Snare').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 43, { steps: 8 });
  await expect(button(mixer, 'Use defaults')).toBeEnabled();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 4, { steps: 8 });
  await expect(fader(page, 'Snare')).toHaveAttribute('aria-valuenow', '0');
  await page.mouse.up();
  await expect(button(mixer, 'Using defaults')).toBeDisabled();

  await drag(page, fader(page, 'Snare'), 40);
  await expect(fader(page, 'Snare')).toHaveAttribute('aria-valuenow', /^-\d+$/);
  const snare = (await fader(page, 'Snare').getAttribute('aria-valuenow'))!;
  await expect(button(mixer, 'Use defaults')).toBeEnabled();
  await button(mixer, 'Close mixer').click();

  // New defaults reach other songs, but not this one.
  await page.goto('/settings/mixer');
  await fader(page, 'Snare').press('ArrowUp');
  await fader(page, 'Drums').press('ArrowUp');
  await page.goto(chart);
  await button(page, 'Mixer').click();
  await expect(fader(page, 'Snare')).toHaveAttribute('aria-valuenow', snare);
  await expect(fader(page, 'Drums')).toHaveAttribute('aria-valuenow', '0');

  await button(mixer, 'Use defaults').click();
  await expect(fader(page, 'Snare')).toHaveAttribute('aria-valuenow', '1');
  await expect(fader(page, 'Drums')).toHaveAttribute('aria-valuenow', '1');
  await button(mixer, 'Undo').click();
  await expect(fader(page, 'Snare')).toHaveAttribute('aria-valuenow', snare);
});

test('a song’s drums change kit together or alone, and each step can be undone', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await open(page);
  await button(page, 'Mixer').click();
  const mixer = mixerOf(page);
  const from = (part: string) => mixer.getByRole('button', { name: new RegExp(`^${part} from`) });
  const all = mixer.getByRole('button', { name: /^Kit for every drum/ });
  const choose = (group: string, name: string) =>
    page.getByRole('group', { name: group }).getByRole('button', { name, exact: true }).click();
  await expect(button(mixer, 'Undo')).toBeDisabled();

  await from('Snare').click();
  await choose('Kit for Snare', 'Jazz');
  await expect(all).toHaveAccessibleName(/Mixed kits/);
  await all.click();
  await choose('Kit for every drum', 'Vintage');
  await expect(from('Snare')).toHaveAccessibleName(/Vintage/);
  // A drag is one step, however far it goes.
  await drag(page, fader(page, 'Snare'), 40);
  await expect(fader(page, 'Snare')).not.toHaveAttribute('aria-valuenow', '0');

  await button(mixer, 'Undo').click();
  await expect(fader(page, 'Snare')).toHaveAttribute('aria-valuenow', '0');
  await page.keyboard.press('Control+z');
  await expect(from('Snare')).toHaveAccessibleName(/Jazz/);
  await button(mixer, 'Redo').click();
  await expect(from('Snare')).toHaveAccessibleName(/Vintage/);
  await page.keyboard.press('Control+z');
  await button(mixer, 'Undo').click();
  await expect(button(mixer, 'Using defaults')).toBeDisabled();
  await expect(button(mixer, 'Undo')).toBeDisabled();
});

test('a recording starts alone, and the click and drums can join it', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await open(page, { playClick: true, playback: { kit: 'machine', grooves: true } });
  await button(page, 'Mixer').click();
  const mixer = mixerOf(page);
  const pressed = (name: string) => button(mixer, name);
  await expect(pressed('Mute Click')).toHaveAttribute('aria-pressed', 'false');
  await expect(pressed('Mute Recording')).toHaveCount(0);
  await button(mixer, 'Close mixer').click();

  await moreAction(page, /^Reference audio/);
  const reference = page.getByRole('dialog', { name: 'Reference audio & video' });
  await reference
    .getByLabel('Audio file')
    .setInputFiles(drumWav({ bpm: 150, seconds: 30, lead: 0 }));
  await expect(reference.getByText('rehearsal take.wav')).toBeVisible();
  await reference.getByRole('button', { name: 'Close dialog', exact: true }).click();

  await button(page, 'Mixer').click();
  for (const name of ['Mute Click', 'Mute Drums'])
    await expect(pressed(name)).toHaveAttribute('aria-pressed', 'true');
  await button(mixer, 'Play').click();
  await expect(button(mixer, 'Pause')).toBeVisible();
  await page.waitForTimeout(700);
  expect(await drums(page)).toBe(0);
  await pressed('Mute Drums').click();
  await expect.poll(() => drums(page), { timeout: 20_000 }).toBeGreaterThan(2);

  const recording = () =>
    page.evaluate(() => {
      const { muted, volume } = (window as unknown as { audio: HTMLAudioElement[] }).audio.at(-1)!;
      return { muted, volume };
    });
  await fader(page, 'Recording').press('PageDown');
  await expect.poll(async () => (await recording()).volume).toBeCloseTo(0.5, 1);
  await button(mixer, 'Solo Snare').click();
  await expect.poll(async () => (await recording()).muted).toBe(true);
  await button(mixer, 'Solo Snare').click();
  await expect.poll(async () => (await recording()).muted).toBe(false);

  await button(mixer, 'Pause').click();
  await page.waitForTimeout(500);
  const stopped = await drums(page);
  await page.waitForTimeout(700);
  expect(await drums(page)).toBe(stopped);
});

test('on a phone with a fixed volume, a recording’s first fader move is heard as it is made @safari', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  // An iPhone, where only Web Audio can turn a file down.
  await page.addInitScript(() => {
    const matches = Element.prototype.matches;
    Element.prototype.matches = function (selector) {
      return selector === ':volume-locked' || matches.call(this, selector);
    };
    const routed = { state: '', gain: null as GainNode | null };
    Object.assign(window, { routed });
    const route = AudioContext.prototype.createMediaElementSource;
    AudioContext.prototype.createMediaElementSource = function (element) {
      routed.state = this.state;
      const source = route.call(this, element);
      const connect = source.connect.bind(source) as (to: AudioNode) => AudioNode;
      source.connect = ((to: GainNode) => connect((routed.gain = to))) as typeof source.connect;
      return source;
    };
  });
  await open(page);
  await moreAction(page, /^Reference audio/);
  const reference = page.getByRole('dialog', { name: 'Reference audio & video' });
  await reference
    .getByLabel('Audio file')
    .setInputFiles(drumWav({ bpm: 150, seconds: 30, lead: 0 }));
  await expect(reference.getByText('rehearsal take.wav')).toBeVisible();
  await reference.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await button(page, 'Mixer').click();
  await button(mixerOf(page), 'Play').click();
  await expect(button(mixerOf(page), 'Pause')).toBeVisible();

  const routed = () =>
    page.evaluate(() => {
      const { state, gain } = (window as unknown as { routed: { state: string; gain?: GainNode } })
        .routed;
      return { state, gain: gain?.gain.value ?? 1 };
    });
  // At full volume it plays as any other file does.
  expect(await routed()).toEqual({ state: '', gain: 1 });
  const box = (await fader(page, 'Recording').boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 60, { steps: 8 });
  await expect.poll(async () => (await routed()).gain).toBeLessThan(0.6);
  // Sent through Web Audio before that is running, it would fall silent.
  expect((await routed()).state).toBe('running');
  await page.mouse.up();
});

test('a new score keeps the mix it was written with', async ({ page }) => {
  await page.goto('/sheet-music');
  await button(page, 'New score').first().click();
  const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
  await button(editor, 'Snare').click();
  await button(editor, 'Play').click();
  await button(editor, /^Playback options/).click();
  await button(page.getByRole('dialog', { name: 'Playback', exact: true }), 'Mixer').click();
  await button(mixerOf(page), 'Mute Snare').click();
  // A fader that ends up where it was leaves the rest of the mix alone, though nothing is saved yet.
  await fader(page, 'Snare').press('End');
  await fader(page, 'Snare').press('ArrowUp');
  await expect(fader(page, 'Snare')).toHaveAttribute('aria-valuenow', '6');
  await button(mixerOf(page), 'Undo').click();
  await expect(fader(page, 'Snare')).toHaveAttribute('aria-valuenow', '0');
  await page.keyboard.press('Escape');
  await expect(mixerOf(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await button(editor, 'Save').click();
  await page
    .locator('main')
    .getByRole('button', { name: /^1-bar/ })
    .first()
    .click();
  await expect(button(page, 'Mixer, Snare muted')).toBeVisible();
});

test('every drum changes kit at once, and can change back', async ({ page }) => {
  await page.goto('/settings/mixer');
  const kits = page.getByRole('button', { name: /^Kit for every drum/ });
  const from = (part: string) => page.getByRole('button', { name: new RegExp(`^${part} from`) });
  const choose = (name: string) =>
    page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
  await from('Snare').click();
  await choose('Jazz');
  await expect(kits).toHaveAccessibleName('Kit for every drum, Mixed kits. Change');

  await kits.click();
  await choose('Vintage');
  await expect(kits).toHaveAccessibleName('Kit for every drum, Vintage. Change');
  await expect(from('Snare')).toHaveAccessibleName('Snare from Vintage. Change');

  // The levels are not part of what goes back.
  await fader(page, 'Snare').press('ArrowUp');
  await button(page, 'Undo').click();
  await expect(from('Snare')).toHaveAccessibleName('Snare from Jazz. Change');
  await expect(from('Kick')).toHaveAccessibleName('Kick from Studio. Change');
  await expect(fader(page, 'Snare')).toHaveAttribute('aria-valuenow', '1');
});

test('a kit in Drum sounds is heard and chosen for every drum', async ({ page }) => {
  await page.goto('/settings/mixer');
  await page.getByRole('button', { name: /^Snare from/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Jazz', exact: true }).click();
  await page.goto('/settings/sounds');
  const studio = page.getByRole('button', { name: /^Studio/ });
  const vintage = page.getByRole('button', { name: /^Vintage/ });
  await expect(page.getByText('Mixed kits', { exact: true })).toBeVisible();
  await expect(studio).toHaveAttribute('aria-pressed', 'false');

  // Even the kit that the other drums come from is heard whole.
  await button(page, 'Hear Studio').click();
  await expect(page.getByText('Trying this kit')).toBeVisible();
  await button(page, 'Stop Studio').click();
  await expect(page.getByText('Mixed kits', { exact: true })).toBeVisible();

  await vintage.click();
  await expect(vintage).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Mixed kits', { exact: true })).toBeHidden();
  await button(page, 'Undo').click();
  await expect(page.getByText('Mixed kits', { exact: true })).toBeVisible();
  await expect(vintage).toHaveAttribute('aria-pressed', 'false');
});
