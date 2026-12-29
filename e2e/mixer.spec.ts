import { expect, test, type Locator, type Page } from '@playwright/test';
import { newDrumSheet } from '../src/lib/drums';
import { emptyLibrary, newChart, newSection, newSong } from '../src/lib/model';
import { moreAction } from './pill-helpers';
import { RATE } from '../src/lib/reference-media/test-audio';
import { drumWav, samplesToWav } from './reference-fixture';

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
    const heard = window as unknown as {
      drums: number;
      recording: GainNode | null;
      struck: Map<AudioNode, number>;
    };
    Object.assign(heard, { drums: 0, recording: null, struck: new Map() });
    const sources = AudioBufferSourceNode.prototype;
    const start = sources.start;
    const through = new WeakMap<AudioNode, AudioNode>();
    sources.start = function (...args) {
      // A recording is far longer than any drum.
      if (this.buffer!.duration > 20) heard.recording = through.get(this) as GainNode;
      else {
        heard.drums++;
        heard.struck.set(this, args[0] ?? 0);
      }
      return start.apply(this, args);
    };
    const stop = sources.stop;
    sources.stop = function (...args) {
      // Taken back before it sounded.
      if (!args.length) heard.struck.delete(this);
      return stop.apply(this, args);
    };
    const connect = sources.connect as (to: AudioNode) => AudioNode;
    sources.connect = function (this: AudioNode, to: AudioNode) {
      through.set(this, to);
      return connect.call(this, to);
    } as typeof sources.connect;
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

  // Sent back to a section, it has the drums on the very first beat.
  await button(mixer, 'Close mixer').click();
  await page.setViewportSize({ ...PHONE, height: 240 });
  await page.mouse.move(180, 100);
  await page.mouse.wheel(0, 100);
  await button(page, 'Play from Verse 1').waitFor();
  const restartedAt = await page.evaluate(() => {
    const { struck } = window as unknown as { struck: Map<AudioNode, number> };
    const now = [...struck.keys()].at(-1)!.context.currentTime;
    struck.clear();
    document.querySelector<HTMLElement>('[aria-label="Play from Verse 1"]')!.click();
    return now;
  });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const { struck } = window as unknown as { struck: Map<AudioNode, number> };
        return struck.size;
      }),
    )
    .toBeGreaterThanOrEqual(2);
  // At 150 BPM beat 2 is 0.4s away, so two hits before +0.35s prove beat 1 itself sounded.
  const onBeat = await page.evaluate((now) => {
    const { struck } = window as unknown as { struck: Map<AudioNode, number> };
    return [...struck.values()].filter((at) => at < now + 0.35).length;
  }, restartedAt);
  expect(onBeat).toBe(2);
  await page.setViewportSize(PHONE);
  await button(page, 'Mixer').click();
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
    page.evaluate(() => (window as unknown as { recording: GainNode }).recording.gain.value);
  await fader(page, 'Recording').press('PageDown');
  await expect.poll(recording).toBeCloseTo(0.5, 1);
  await button(mixer, 'Solo Snare').click();
  await expect.poll(recording).toBeCloseTo(0, 2);
  await button(mixer, 'Solo Snare').click();
  await expect.poll(recording).toBeCloseTo(0.5, 1);

  // Sent to a downbeat as it plays, it has the drums on that beat.
  await button(mixer, 'Close mixer').click();
  const soughtAt = await page.evaluate(() => {
    const { struck, recording } = window as unknown as {
      struck: Map<AudioNode, number>;
      recording: GainNode;
    };
    struck.clear();
    const now = recording.context.currentTime;
    document
      .querySelector('[aria-label="Place in the recording"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    return now;
  });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const { struck } = window as unknown as { struck: Map<AudioNode, number> };
        return struck.size;
      }),
    )
    .toBeGreaterThanOrEqual(2);
  // At 150 BPM beat 2 is 0.4s away, so two hits before +0.35s prove beat 1 itself sounded.
  const onBeat = await page.evaluate((now) => {
    const { struck } = window as unknown as { struck: Map<AudioNode, number> };
    return [...struck.values()].filter((at) => at < now + 0.35).length;
  }, soughtAt);
  expect(onBeat).toBe(2);
  await button(page, 'Mixer').click();

  await button(mixer, 'Pause').click();
  await page.waitForTimeout(500);
  const stopped = await drums(page);
  await page.waitForTimeout(700);
  expect(await drums(page)).toBe(stopped);

  // It is lined up by ear, so a mix that leaves it out can't keep it silent there.
  await button(mixer, 'Solo Click').click();
  await button(mixer, 'Close mixer').click();
  await moreAction(page, /^Reference audio/);
  await button(reference, 'Fine-tune').click();
  await button(page, 'Play the recording').click();
  await expect.poll(recording).toBeCloseTo(0.5, 1);
  await button(page, 'Cancel sync').click();
  await expect(reference.getByText('Muted in the mixer')).toBeVisible();
  await button(reference, 'Play the recording').click();
  await expect.poll(recording).toBeCloseTo(0, 2);
  await button(reference, 'Unmute').click();
  await expect.poll(recording).toBeCloseTo(0.5, 1);
});

test('on a phone with a fixed volume, a recording turned down is heard from where it is @safari', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  // An iPhone, where only Web Audio can turn a file down. What it sends to the speaker is kept.
  await page.addInitScript(() => {
    const matches = Element.prototype.matches;
    Element.prototype.matches = function (selector) {
      return selector === ':volume-locked' || matches.call(this, selector);
    };
    const speakers = new Map<BaseAudioContext, AnalyserNode>();
    const connect = AudioNode.prototype.connect as (to: AudioNode) => AudioNode;
    AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode) {
      if (to instanceof AudioDestinationNode) {
        if (!speakers.has(this.context)) speakers.set(this.context, this.context.createAnalyser());
        connect.call(this, speakers.get(this.context)!);
      }
      return connect.call(this, to);
    } as typeof AudioNode.prototype.connect;
    /** How loud it is, and which second of the recording its pitch says it is. */
    const hear = () => {
      for (const [context, speaker] of speakers) {
        // Its last moment stays in the analyser, though nothing sounds.
        if (dead.has(context)) continue;
        const wave = new Float32Array(speaker.fftSize);
        speaker.getFloatTimeDomainData(wave);
        const peak = Math.max(...wave);
        if (peak < 0.01) continue;
        const rises: number[] = [];
        for (let i = 1; i < wave.length; i++)
          if (wave[i - 1] < 0 && wave[i] >= 0) rises.push(i - wave[i] / (wave[i] - wave[i - 1]));
        // Mostly silence, just before it starts.
        if (rises.length < 5) continue;
        const cycle = (rises.at(-1)! - rises[0]) / (rises.length - 1);
        return { peak, place: (context.sampleRate / cycle - 200) / 50 };
      }
      return { peak: 0, place: -1 };
    };
    // A phone that has been in another app can come back with sound that never starts again: it
    // stays interrupted, or says it runs while its clock stands still.
    const dead = new WeakMap<BaseAudioContext, { state: string; time: number }>();
    const contexts = BaseAudioContext.prototype;
    const read = (name: 'state' | 'currentTime') =>
      Object.getOwnPropertyDescriptor(contexts, name)!.get!;
    const [state, time] = [read('state'), read('currentTime')];
    Object.defineProperty(contexts, 'state', {
      get(this: BaseAudioContext) {
        return dead.get(this)?.state ?? state.call(this);
      },
    });
    Object.defineProperty(contexts, 'currentTime', {
      get(this: BaseAudioContext) {
        return dead.get(this)?.time ?? time.call(this);
      },
    });
    const resume = AudioContext.prototype.resume;
    AudioContext.prototype.resume = function () {
      return dead.has(this) ? new Promise(() => {}) : resume.call(this);
    };
    let away = false;
    Object.defineProperty(document, 'hidden', { get: () => away });
    const leave = (state: string) => {
      for (away of [true, false]) {
        if (away)
          for (const context of speakers.keys()) {
            if (dead.has(context)) continue;
            dead.set(context, { state, time: context.currentTime });
            void (context as AudioContext).suspend();
            context.dispatchEvent(new Event('statechange'));
          }
        document.dispatchEvent(new Event('visibilitychange'));
      }
    };
    Object.assign(window, { hear, leave });
  });
  type Heard = { peak: number; place: number };
  const hear = () => page.evaluate(() => (window as unknown as { hear: () => Heard }).hear());
  /** Wait for enough live readings of what sounds and where the rail says it is. */
  const listen = (
    samples = 12,
    { maxMs = 5000, nearStart = false }: { maxMs?: number; nearStart?: boolean } = {},
  ) =>
    page.evaluate(
      ({ samples, maxMs, nearStart }) =>
        new Promise<(Heard & { rail: number })[]>((done) => {
          const rail = document.querySelector('[aria-label="Place in the recording"]')!;
          const { hear } = window as unknown as { hear: () => Heard };
          const all: (Heard & { rail: number })[] = [];
          const deadline = performance.now() + maxMs;
          let started = !nearStart;
          const timer = setInterval(() => {
            const sample = { ...hear(), rail: Number(rail.getAttribute('aria-valuenow')) };
            if (sample.peak > 0) {
              // Wait until the analyser has flushed audio from before a seek to the start.
              if (!started && sample.rail < 2 && sample.place < 2) started = true;
              if (started) all.push(sample);
            }
            if (all.length >= samples || performance.now() >= deadline) {
              clearInterval(timer);
              done(all);
            }
          }, 25);
        }),
      { samples, maxMs, nearStart },
    );
  const expectInStep = (heard: Awaited<ReturnType<typeof listen>>) => {
    expect(heard.length).toBeGreaterThan(10);
    for (const { place, rail } of heard) {
      // The rail shows whole seconds, and a busy machine draws it late.
      expect(place).toBeGreaterThan(rail - 0.6);
      expect(place).toBeLessThan(rail + 1.6);
    }
  };

  await open(page);
  await moreAction(page, /^Reference audio/);
  const reference = page.getByRole('dialog', { name: 'Reference audio & video' });
  // A tone that climbs 50 Hz a second, so each moment has a pitch of its own.
  const tone = Float32Array.from({ length: 30 * RATE }, (_, i) => {
    const t = i / RATE;
    return 0.8 * Math.sin(2 * Math.PI * (200 * t + 25 * t * t));
  });
  await reference.getByLabel('Audio file').setInputFiles(samplesToWav(tone));
  await expect(reference.getByText('rehearsal take.wav')).toBeVisible();
  await reference.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await button(page, 'Mixer').click();
  await button(mixerOf(page), 'Play').click();
  await expect(button(mixerOf(page), 'Pause')).toBeVisible();
  // The fader is heard before it is let go.
  const box = (await fader(page, 'Recording').boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 40, { steps: 8 });
  await expect.poll(async () => (await hear()).peak).toBeGreaterThan(0.05);
  const before = (await hear()).peak;
  await page.mouse.move(x, y + 80, { steps: 8 });
  await expect.poll(async () => (await hear()).peak).toBeLessThan(before * 0.8);
  await page.mouse.up();
  await button(mixerOf(page), 'Close mixer').click();
  expectInStep(await listen(12));

  // Moved while paused, it plays from there and nothing of where it was.
  const stage = page.locator('[data-reference-stage]');
  const rail = page.getByRole('slider', { name: 'Place in the recording' });
  await stage.getByRole('button', { name: /^Pause/ }).click();
  await rail.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  const resumed = listen(12);
  await stage.getByRole('button', { name: /^Play/ }).click();
  expectInStep(await resumed);
  // And moved while playing.
  const moved = listen(12, { nearStart: true });
  await rail.focus();
  await page.keyboard.press('Home');
  expectInStep(await moved);
  // At any speed, it keeps its pitch as well as its place.
  await page.getByRole('separator').click();
  const speed = stage.getByRole('slider', { name: 'Playback speed' });
  for (const key of ['End', 'Home']) {
    await speed.press(key);
    // Let the stretched buffer swap finish before sampling pitch against the rail.
    await expect.poll(async () => (await hear()).peak).toBeGreaterThan(0);
    await page.waitForTimeout(200);
    expectInStep(await listen(12));
  }
  // Dragged to its very end, it is over, at any speed.
  const dragToEnd = async () => {
    const track = (await rail.boundingBox())!;
    await page.mouse.move(track.x + track.width / 2, track.y + track.height / 2);
    await page.mouse.down();
    await page.mouse.move(track.x + track.width, track.y + track.height / 2, { steps: 4 });
    await page.mouse.up();
    await expect(stage.getByRole('button', { name: /^Play/ })).toBeVisible();
  };
  await dragToEnd();
  for (let i = 0; i < 2; i++) await speed.press('ArrowRight');
  await expect(speed).toHaveAttribute('aria-valuenow', '1');
  await rail.press('Home');
  await stage.getByRole('button', { name: /^Play/ }).click();
  await expect.poll(async () => (await hear()).peak).toBeGreaterThan(0);
  await dragToEnd();

  // Back from another app, Play still works, whether it was left playing or paused.
  await rail.focus();
  await page.keyboard.press('Home');
  for (const state of ['interrupted', 'running']) {
    await page.evaluate(
      (state) => (window as unknown as { leave: (state: string) => void }).leave(state),
      state,
    );
    // Sound that says it runs is only found out once its clock has stood still for a while.
    const returned = listen(12, { maxMs: 7000 });
    await stage.getByRole('button', { name: /^Play/ }).click();
    expectInStep(await returned);
  }
});

test('the click keeps time under a recording while another app is in front', async ({ page }) => {
  await page.setViewportSize(PHONE);
  // A page that is hidden has its timers slowed to one a second. Every click that sounds is kept.
  await page.addInitScript(() => {
    let slow = false;
    const every = window.setInterval;
    window.setInterval = ((run: () => void, ms: number) => {
      let last = performance.now();
      return every(() => {
        if (slow && performance.now() - last < 1000) return;
        last = performance.now();
        run();
      }, ms);
    }) as typeof window.setInterval;
    const clicks: number[] = [];
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (when = 0) {
      this.addEventListener('ended', () => clicks.push(when));
      return start.call(this, when);
    };
    const hide = (on: boolean) => {
      slow = on;
      document.dispatchEvent(new Event('visibilitychange'));
    };
    Object.defineProperty(document, 'hidden', { get: () => slow });
    Object.assign(window, { clicks, hide });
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
  await button(mixerOf(page), 'Mute Click').click();
  await button(mixerOf(page), 'Play').click();
  const clicks = () => page.evaluate(() => (window as unknown as { clicks: number[] }).clicks);
  await expect.poll(async () => (await clicks()).length).toBeGreaterThan(1);
  await page.evaluate(() => (window as unknown as { hide: (on: boolean) => void }).hide(true));
  await page.waitForTimeout(5000);
  const times = (await clicks()).slice(1);
  expect(times.length).toBeGreaterThan(10);
  // One every 0.4 seconds, with none missed and none twice.
  for (const [i, time] of times.slice(1).entries()) expect(time - times[i]).toBeCloseTo(0.4, 1);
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
