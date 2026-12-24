import { describe, expect, it } from 'vitest';
import { createReferencePlayer, type EngineEvents, type PlayerEvent } from './player';

/** A recording that plays by the test's own clock and does as it is told at once. */
function setUp({ offset = 0, duration = 100 } = {}) {
  let now = 0;
  const calls: string[] = [];
  const heard: PlayerEvent[] = [];
  const media = { time: 0, playing: false, rate: 1 };
  const player = createReferencePlayer({ source: 'audio', offset, now: () => now });
  const events: EngineEvents = player.events();
  player.attach({
    play() {
      calls.push('play');
      media.playing = true;
      events.playing();
    },
    pause() {
      calls.push('pause');
      media.playing = false;
      events.paused();
    },
    seek(time) {
      calls.push(`seek ${time.toFixed(2)}`);
      media.time = time;
    },
    setRate: (rate) => (media.rate = rate),
    time: () => media.time,
    destroy: () => calls.push('destroy'),
  });
  player.subscribe((event) => heard.push(event));
  return {
    player,
    events,
    media,
    calls,
    heard,
    ready: () => events.ready(duration),
    at: () => player.time(now),
    run(seconds: number) {
      for (let left = seconds; left > 1e-9; left -= 0.01) {
        now += 10;
        if (media.playing) media.time += 0.01 * media.rate;
        player.tick(now);
      }
    },
  };
}

describe('a recording beside a chart', () => {
  it('plays once it is ready when Play came first', () => {
    const it = setUp();
    it.player.play();
    expect(it.calls).toEqual([]);
    expect(it.player.running()).toBe(true);
    // Meant to play is not yet moving, so nothing should sound along with it.
    expect(it.player.clock.rate()).toBe(0);
    it.ready();
    expect(it.player.get().status).toBe('playing');
    it.run(2);
    expect(it.at()).toBeCloseTo(2, 1);
  });

  it('keeps song time behind by the offset, and starts just before bar 1', () => {
    const { player, ready, media, run, at } = setUp({ offset: 30 });
    ready();
    expect(media.time).toBe(28);
    expect(player.clock.atStart()).toBe(true);
    player.play();
    run(4);
    expect(at()).toBeCloseTo(32, 1);
    player.setOffset(31);
    player.clock.seekSong(8);
    expect(media.time).toBe(39);
  });

  it.each([0.5, 0.75] as const)('keeps time at %s×', (rate) => {
    const { player, ready, run, at } = setUp();
    ready();
    player.setRate(rate);
    player.play();
    run(8);
    expect(at()).toBeCloseTo(8 * rate, 1);
    expect(player.clock.rate()).toBe(rate);
  });

  it('goes round a loop, which moves with the offset', () => {
    const { player, ready, run, at, heard } = setUp({ offset: 2 });
    ready();
    player.setLoop({ id: 'a', label: 'Verse', start: 10, end: 14 });
    player.seek(15);
    player.play();
    heard.length = 0;
    run(1.5);
    expect(at()).toBeGreaterThan(12);
    expect(at()).toBeLessThan(13);
    // Going round is not somebody asking to be somewhere else.
    expect(heard).toContain('move');
    expect(heard).not.toContain('seek');
  });

  it('leaves the loop when sent outside it', () => {
    const { player, ready } = setUp();
    ready();
    const loop = { id: 'a', label: 'Verse', start: 10, end: 14 };
    player.setLoop(loop);
    player.seek(12);
    expect(player.get().loop).toBe(loop);
    player.seek(30);
    expect(player.get().loop).toBeNull();
  });

  it('goes quiet for a drag and plays on from where it is dropped', () => {
    const { player, ready, run, media, at, heard } = setUp();
    ready();
    player.play();
    run(1);
    heard.length = 0;
    player.scrubStart();
    expect(media.playing).toBe(false);
    player.scrubTo(50);
    expect(at()).toBe(50);
    expect(player.running()).toBe(true);
    player.scrubEnd();
    expect(media.playing).toBe(true);
    expect(media.time).toBe(50);
    // A drag is neither a pause nor a fresh start.
    expect(heard).not.toContain('stop');
    expect(heard).not.toContain('start');
  });

  it('puts a cancelled drag back, and never leaves the recording', () => {
    const { player, ready, media, at } = setUp();
    ready();
    player.seek(20);
    player.scrubStart();
    player.scrubTo(500);
    expect(at()).toBe(100);
    player.scrubEnd(false);
    expect(at()).toBe(20);
    expect(media.time).toBe(20);
  });

  it('hears about YouTube’s own controls', () => {
    const { player, ready, events, heard } = setUp();
    ready();
    heard.length = 0;
    events.playing();
    expect(heard).toEqual(['start']);
    events.paused();
    expect(heard).toEqual(['start', 'stop']);
    expect(player.get().status).toBe('paused');
  });

  it('plays from the start again after the end', () => {
    const { player, ready, events, media } = setUp();
    ready();
    player.play();
    events.ended();
    expect(player.get().status).toBe('ended');
    expect(player.clock.ended()).toBe(true);
    player.play();
    expect(media.time).toBe(0);
    expect(player.get().status).toBe('playing');
  });

  it('stops for an error, and ignores an engine that has been replaced', () => {
    const { player, ready, events, calls } = setUp();
    ready();
    player.play();
    events.failed({ message: 'No', retry: true });
    expect(player.running()).toBe(false);
    expect(player.get().failure?.message).toBe('No');
    player.detach();
    expect(calls.at(-1)).toBe('destroy');
    expect(player.get()).toMatchObject({ status: 'loading', failure: null });
    events.playing();
    expect(player.get().status).toBe('loading');
  });

  it('is silent once destroyed', () => {
    const { player, ready, media, calls, heard } = setUp();
    ready();
    player.play();
    player.destroy();
    expect(media.playing).toBe(false);
    expect(heard).toContain('stop');
    expect(calls.at(-1)).toBe('destroy');
    player.play();
    expect(calls.at(-1)).toBe('destroy');
  });
});
