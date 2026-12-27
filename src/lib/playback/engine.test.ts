import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DrumSheet } from '../drums';
import { writeBars } from './demos';
import { createMixer } from './mixer';
import { createPlayer, type PlaySettings, type SoundSettings } from './player';
import { randomFrom, realise, type Hit } from './realise';
import { fakeBrowser, FakeContext, fakeTakes } from './test-audio';

let browser: ReturnType<typeof fakeBrowser>;
beforeEach(() => {
  vi.useFakeTimers();
  browser = fakeBrowser();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const sound: SoundSettings = {
  kit: 'machine',
  levels: {},
  muted: [],
  solo: [],
  room: 0,
  humanise: 0,
  clickSound: 'beep',
  throughSilent: false,
};
const play: PlaySettings = {
  tempo: 120,
  speed: 1,
  loop: false,
  swing: 2 / 3,
  click: false,
  countIn: 'none',
};
const quarters = { snare: 'x x x x' };
const four = writeBars('4/4', [quarters, quarters, quarters, quarters]);
/** A cymbal swell through the first bar and on into the second. */
const roll: DrumSheet = {
  ...writeBars('4/4', [{ crash: 'x . . .' }, { crash: 'x . . .' }]),
  expressions: [
    {
      kind: 'swell',
      drum: 'crash',
      at: { bar: 0, beat: 0, tick: 0 },
      end: { bar: 1, beat: 0, tick: 0 },
    },
  ],
};

describe('a choke', () => {
  const kit = () => {
    const context = new FakeContext();
    const mixer = createMixer(context as unknown as BaseAudioContext, {
      takes: fakeTakes(context),
      load: async () => {},
      keep() {},
    });
    const strike = (hit: Partial<Hit>, at: number) =>
      mixer.strike(
        { offset: 0, voice: 'crash', sound: 'hit', velocity: 0.8, ...hit },
        at,
        randomFrom(1),
      );
    return { context, mixer, strike };
  };
  it('stops a cymbal that was already ringing, and no other', () => {
    const { context, strike } = kit();
    strike({}, 0);
    strike({ voice: 'ride' }, 0);
    strike({ damp: 0.2 }, 1);
    const [crash, ride, choked] = context.heard();
    expect(crash.ends).toBeLessThan(1.6);
    expect(choked.ends).toBeLessThan(1.6);
    expect(ride.ends).toBeGreaterThan(4);
  });
  it('stops a stroke that was already giving way slowly', () => {
    const { context, strike } = kit();
    for (let i = 0; i < 12; i++) strike({}, i * 0.05);
    strike({ damp: 0.2 }, 0.65);
    for (const { ends } of context.heard()) expect(ends).toBeLessThan(1.3);
  });
  it('lets the cymbal ring if the choked stroke is taken back', () => {
    const { context, mixer, strike } = kit();
    strike({}, 0);
    context.currentTime = 0.5;
    strike({ damp: 0.2 }, 1);
    mixer.cancelFrom(0.6);
    expect(context.heard()).toHaveLength(1);
    expect(context.heard()[0].ends).toBeGreaterThan(4);
  });
});

describe('human feel', () => {
  const takesHeard = (humanise: number) => {
    const context = new FakeContext();
    const mixer = createMixer(context as unknown as BaseAudioContext, {
      takes: (source) =>
        [0.4, 0.55, 0.65, 0.7].map((strength) => ({
          ...fakeTakes(context)(source)[0],
          buffer: context.createBuffer(1, 5000, 1000, `${strength}`) as unknown as AudioBuffer,
          strength,
        })),
      load: async () => {},
      keep() {},
    });
    const random = randomFrom(1);
    for (let i = 0; i < 24; i++) {
      const stroke = { time: i, voice: 'kick', sound: 'hit', velocity: 0.64, weight: 0 } as const;
      for (const hit of realise(stroke, { humanise, random })) mixer.strike(hit, i + 1, random);
    }
    return new Set(context.heard().map((d) => d.buffer.name));
  };
  it('plays equal strokes with the same recording when exact, and varies them otherwise', () => {
    expect([...takesHeard(0)]).toEqual(['0.65']);
    expect(takesHeard(0.4).size).toBeGreaterThan(2);
  });
});

describe('changes while playing', () => {
  it('carries a swell on through any change', async () => {
    for (const change of [
      { play: { ...play, click: true } },
      { play: { ...play, tempo: 60, speed: 1.1 } },
      { play: { ...play, loop: true } },
      { sheet: { ...roll, name: 'Renamed' } },
    ]) {
      const player = createPlayer();
      const slow = { ...play, tempo: 60 };
      player.play('a', { sheet: roll, play: slow, sound });
      await browser.pass(1.5);
      player.update({ ...change, ...(change.play && { play: { ...change.play, tempo: 60 } }) });
      const now = browser.context().currentTime;
      await browser.pass(1);
      const next = browser.context().heard(now, now + 2);
      expect(next.length).toBeGreaterThan(20);
      const gaps = next.slice(1).map((d, i) => d.at - next[i].at);
      expect(Math.max(...gaps)).toBeLessThan(0.15);
      player.stop();
    }
  });

  it('joins a swell that is under way when it starts from a later bar', async () => {
    const long: DrumSheet = {
      ...writeBars('4/4', [{ crash: 'x . . .' }, {}, { crash: 'x . . .' }]),
      expressions: [
        {
          kind: 'swell',
          drum: 'crash',
          at: { bar: 0, beat: 0, tick: 0 },
          end: { bar: 2, beat: 0, tick: 0 },
        },
      ],
    };
    const player = createPlayer();
    player.play('a', { sheet: long, play, sound, bar: 1 });
    await browser.pass(1);
    expect(browser.context().heard(0, 2).length).toBeGreaterThan(20);
  });

  it('leaves the music alone when only the click changes', async () => {
    const player = createPlayer();
    player.play('a', { sheet: four, play, sound });
    await browser.pass(1);
    const music = player.music();
    player.update({ play: { ...play, click: true } });
    expect(player.music()).toBe(music);
    await browser.pass(2);
    expect(browser.context().clicks.length).toBeGreaterThan(2);
    player.update({ play });
    const clicks = browser.context().clicks.length;
    await browser.pass(2);
    expect(browser.context().clicks).toHaveLength(clicks);
  });

  it('counts in again to the same bar when the tempo changes during the count', async () => {
    const counted = { ...play, countIn: '1bar' as const };
    const player = createPlayer();
    player.play('a', { sheet: four, play: counted, sound, bar: 3 });
    await browser.pass(1);
    expect(player.state().status).toBe('counting');
    expect(player.position()!.bar).toBe(3);
    player.update({ play: { ...counted, tempo: 100 } });
    await browser.pass(0.5);
    expect(player.state().status).toBe('counting');
    expect(player.position()!.bar).toBe(3);
    // The click has nothing to do with where the music is, so the count simply goes on.
    const clicks = browser.context().clicks.length;
    player.update({ play: { ...counted, tempo: 100, click: true } });
    expect(browser.context().clicks).toHaveLength(clicks);
    await browser.pass(2.5);
    expect(player.state().status).toBe('playing');
    expect(player.position()!.bar).toBe(3);
  });

  it('knows one time through a bar from another after a D.C.', async () => {
    const sheet: DrumSheet = {
      ...four,
      jumps: [
        { bar: 1, kind: 'fine' },
        { bar: 3, kind: 'da-capo', until: 'fine' },
      ],
    };
    const player = createPlayer();
    player.play('a', { sheet, play, sound, bar: 1, index: 5 });
    await browser.pass(0.5);
    expect(player.position()).toMatchObject({ bar: 1, index: 5 });
    player.update({ play: { ...play, tempo: 100 } });
    await browser.pass(0.2);
    expect(player.position()).toMatchObject({ bar: 1, index: 5 });
    player.seek(0, 4);
    await browser.pass(0.2);
    expect(player.position()).toMatchObject({ bar: 0, index: 4 });
  });

  it('starts at the chosen bar when the score changes while its kit loads', async () => {
    browser.network.delay = 500;
    const player = createPlayer();
    player.play('a', { sheet: four, play, sound: { ...sound, kit: 'studio' }, bar: 2 });
    await browser.pass(0.1);
    player.update({ sheet: { ...four, name: 'Renamed' } });
    await browser.pass(1);
    expect(player.state().status).toBe('playing');
    expect(player.position()!.bar).toBe(2);
  });

  it('starts at a bar chosen while its kit loads, the first time and after a pause', async () => {
    browser.network.delay = 500;
    const player = createPlayer();
    player.play('a', { sheet: four, play, sound: { ...sound, kit: 'studio' } });
    await browser.pass(0.1);
    player.seek(2);
    expect(player.state().status).toBe('loading');
    await browser.pass(1);
    expect(player.state().status).toBe('playing');
    expect(player.position()!.bar).toBe(2);

    player.pause();
    player.update({ sound: { ...sound, kit: 'jazz' } });
    player.resume();
    player.seek(0);
    expect(player.position()!.bar).toBe(0);
    player.pause();
    expect(player.state().status).toBe('paused');
    expect(player.position()!.bar).toBe(0);
  });

  it('goes back to the chosen speed when speeding up is turned off', async () => {
    const bar = writeBars('4/4', [quarters]);
    const climbing = { ...play, loop: true, climb: { by: 0.05, every: 1, to: 1.3 } };
    const player = createPlayer();
    player.play('a', { sheet: bar, play: climbing, sound });
    await browser.pass(7);
    expect(player.state().speed).toBeGreaterThan(1.05);
    player.update({ play: { ...play, loop: true } });
    expect(player.state().speed).toBe(1);
    const now = browser.context().currentTime + 0.1;
    await browser.pass(3);
    const beats = browser.context().heard(now, now + 2.5);
    const gaps = beats.slice(1).map((d, i) => d.at - beats[i].at);
    for (const gap of gaps) expect(gap).toBeCloseTo(0.5, 3);
  });
});

describe('kits', () => {
  it('says it is loading when a kit is changed as it starts', async () => {
    const player = createPlayer();
    player.play('a', { sheet: four, play, sound });
    await browser.pass(0.5);
    player.stop();
    browser.network.delay = 1000;
    player.play('a', { sheet: four, play, sound });
    player.update({ sound: { ...sound, kit: 'jazz' } });
    await browser.pass(0.2);
    expect(player.state().status).toBe('loading');
    await browser.pass(2);
    expect(player.state().status).toBe('playing');
    expect(browser.context().heard().at(-1)!.buffer.name).toMatch(/^jazz/);
  });

  it('steps in for a drum added with no signal, and says so', async () => {
    browser.network.missing = ['vintage/china', 'china'];
    const player = createPlayer();
    const recorded = { ...sound, kit: 'vintage' as const };
    const looped = { ...play, loop: true };
    const bar = writeBars('4/4', [quarters]);
    player.play('a', { sheet: bar, play: looped, sound: recorded });
    await browser.pass(1);
    expect(player.state().fallback).toBe(false);
    player.update({ sheet: writeBars('4/4', [{ ...quarters, china: 'x x x x' }]) });
    await browser.pass(1);
    expect(player.state().fallback).toBe(true);
    const now = browser.context().currentTime;
    await browser.pass(2);
    expect(browser.context().heard(now, now + 1.9).length).toBeGreaterThanOrEqual(6);
  });

  it('keeps the sounds that stand in for missing ones, so single hits answer at once', async () => {
    browser.network.missing = ['china'];
    browser.network.drawing = 400;
    const player = createPlayer();
    const recorded = { ...sound, kit: 'vintage' as const };
    for (let i = 0; i < 3; i++)
      for (const drum of ['snare', 'china'] as const) {
        const before = browser.context()?.drums.length ?? 0;
        void player.audition([{ tick: 0, drum }], recorded);
        await browser.pass(0.5);
        // The first time it is still being drawn, and would answer too late.
        if (i) expect(browser.context().drums.length, `${drum} ${i}`).toBe(before + 1);
      }
  });
});

describe('memory', () => {
  it('decodes only the drums that are struck, and lets go of them once idle', async () => {
    const decoded: string[] = [];
    const player = createPlayer();
    const recorded = { ...sound, kit: 'studio' as const };
    // Opens the speaker with a kit that decodes nothing.
    await player.audition([{ tick: 0, drum: 'snare' }], sound);
    const context = browser.context();
    const { decodeAudioData } = context;
    context.decodeAudioData = async (data) => {
      const buffer = await decodeAudioData(data);
      decoded.push(buffer.name);
      return buffer;
    };
    void player.audition([{ tick: 0, drum: 'snare' }], recorded);
    await browser.pass(5);
    expect(decoded).toHaveLength(1);
    void player.audition([{ tick: 0, drum: 'snare' }], recorded);
    await browser.pass(1);
    expect(decoded).toHaveLength(1);
    await browser.pass(90);
    void player.audition([{ tick: 0, drum: 'snare' }], recorded);
    await browser.pass(1);
    expect(decoded).toHaveLength(2);
  });
});
