import { describe, expect, it } from 'vitest';
import { createReferencePlayer, type EngineEvents, type PlayerEvent } from './player';

/** A recording that plays by the test's own clock and does as it is told at once. */
function setUp({
  source = 'audio',
  offset = 0,
  duration = 100,
  lag = 0,
}: {
  source?: 'audio' | 'youtube';
  offset?: number;
  duration?: number;
  lag?: number;
} = {}) {
  let now = 0;
  /** What it says of itself stays `lag` milliseconds behind a seek. */
  let stale: { time: number; until: number } | null = null;
  const calls: string[] = [];
  const heard: PlayerEvent[] = [];
  const media = { time: 0, playing: false, ended: false, rate: 1, level: 0 };
  const player = createReferencePlayer({ source, offset, now: () => now });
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
      if (lag) stale = { time: media.time, until: now + lag };
      media.time = time;
    },
    setRate: (rate) => (media.rate = rate),
    setLevel: (level) => (media.level = level),
    isPaused: () => !media.playing,
    hasEnded: () => media.ended,
    time: () => (stale && now < stale.until ? stale.time : media.time),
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

  it.each(['audio', 'youtube'] as const)(
    'seeks %s to bar 1 without the lead-in or a change of playback state',
    (source) => {
      const { player, ready, media, run, events } = setUp({ source, offset: 5, lag: 250 });
      ready();
      player.seek(18);
      player.setLoop({ id: 'verse', label: 'Verse', start: 8, end: 24 });
      player.play();
      player.setOffset(6.125);
      player.clock.seekSong(0);
      expect(player.get().loop).toBeNull();
      expect(media).toMatchObject({ time: 6.125, playing: true });
      run(1);
      expect(media.time).toBeCloseTo(7.125);

      player.pause();
      const intro = { id: 'intro', label: 'Intro', start: 0, end: 8 };
      player.setLoop(intro);
      player.clock.seekSong(0);
      expect(player.get().loop).toBe(intro);
      expect(media).toMatchObject({ time: 6.125, playing: false });

      player.setLoop(null);
      events.ended();
      player.setOffset(-2);
      player.clock.seekSong(0);
      expect(player.get().status).toBe('paused');
      expect(media.time).toBe(0);

      player.setLoop(intro);
      player.seek(3);
      player.clock.seekSong(0);
      expect(player.get().loop).toBe(intro);
      expect(media.time).toBe(0);
    },
  );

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

  it('is not fooled by an engine slow to say it has moved', () => {
    const { player, ready, run, at, media } = setUp({ lag: 250 });
    ready();
    player.play();
    run(5);
    player.scrubStart();
    player.scrubTo(60);
    player.scrubEnd();
    expect(at()).toBeCloseTo(60, 1);
    run(0.1);
    expect(at()).toBeCloseTo(60.1, 1);
    run(1);
    expect(at()).toBeCloseTo(media.time, 1);

    // Round a loop, too, it goes back once and carries on from there.
    player.setLoop({ id: 'a', label: 'Verse', start: 10, end: 14 });
    player.seek(13.5);
    const places: number[] = [];
    for (let i = 0; i < 100; i++) {
      run(0.01);
      places.push(at());
    }
    expect(places.filter((place, i) => i && place < places[i - 1])).toHaveLength(1);
    expect(at()).toBeCloseTo(10.5, 1);
  });

  it.each([-1, 1])(
    'keeps both rapid %ss skips while YouTube still reports the old time',
    (step) => {
      const { player, ready, run, at, media } = setUp({ source: 'youtube', lag: 250 });
      ready();
      player.setRate(1.5);
      player.play();
      run(10);
      player.seek(at() + step);
      run(0.12);
      player.seek(at() + step);
      expect(media.time).toBeCloseTo(15.18 + 2 * step);
      run(0.3);
      expect(at()).toBeCloseTo(media.time);
    },
  );

  it('holds the audible position when a turn is already queued, and refuses a missed turn', () => {
    const { player, events, ready, at } = setUp();
    const verse = { id: 'a', label: 'Verse', start: 0, end: 8 };
    let playing = false;
    const buffer = {
      from: 0,
      read: () => 7.85,
      time: () => 0.05,
      progress: () => ({ time: 8.05, origin: 0, loop: verse }),
      setLoop() {},
      setLevel() {},
      stop() {},
    };
    player.attach({
      play() {
        playing = true;
        events.playing();
      },
      pause() {
        playing = false;
      },
      buffered: () => (playing ? buffer : null),
      setLoop: () => !playing,
      time: buffer.time,
      seek() {},
      setRate() {},
      setLevel() {},
      destroy() {},
    });
    ready();
    player.setLoop(verse);
    player.play();
    player.pause();
    expect(at()).toBeCloseTo(7.85);
    player.setLoop(null);
    player.play();
    player.setLoop(verse);
    expect(player.get().loop).toBeNull();
  });

  it('plays on when a cut puts the end of the loop behind the playhead', () => {
    const { player, ready, run, at } = setUp({ offset: 2 });
    ready();
    const verse = { id: 'a', label: 'Verse', start: 8, end: 16 };
    player.setLoop(verse);
    player.seek(15);
    player.play();
    player.setLoop({ ...verse, end: 12 });
    expect(player.get().loop).toBeNull();
    run(1);
    expect(at()).toBeCloseTo(16);
  });

  it.each(['audio', 'youtube'] as const)(
    'keeps an edited custom loop alive and seeks inside it when seekIfOutside is set (%s)',
    (source) => {
      const { player, ready, run, at, media, calls } = setUp({ source, offset: 2 });
      ready();
      const first = { id: 'custom', label: 'Verse b.1–4', start: 8, end: 16 };
      player.seek(12); // media 12 -> inside [10, 18]
      player.setLoop(first, { seekIfOutside: true });
      player.play();
      run(1);
      expect(at()).toBeCloseTo(13, 1);

      // Expanding the loop while playhead stays inside never interrupts or seeks.
      calls.length = 0;
      const wider = { id: 'custom', label: 'Verse b.1–6', start: 8, end: 20 };
      player.setLoop(wider, { seekIfOutside: true });
      expect(player.get().loop).toEqual(wider);
      expect(calls).toEqual([]);

      // Shrinking end behind playhead jumps cleanly to loop start and keeps looping.
      const shorter = { id: 'custom', label: 'Verse b.1–2', start: 8, end: 10 };
      player.setLoop(shorter, { seekIfOutside: true });
      expect(player.get().loop).toEqual(shorter);
      expect(at()).toBeCloseTo(10, 1);
      expect(media.playing).toBe(true);

      // Shifting to a later span jumps to the new start and keeps looping cleanly.
      const next = { id: 'custom', label: 'Chorus b.1–4', start: 24, end: 32 };
      player.setLoop(next, { seekIfOutside: true });
      expect(player.get().loop).toEqual(next);
      expect(at()).toBeCloseTo(26, 1);
      run(7);
      // 26 + 7 = 33 -> wrapped at 34 -> still playing inside [26, 34].
      expect(at()).toBeCloseTo(33, 1);
      run(2);
      // Wrapped at 34 -> ~27.
      expect(at()).toBeGreaterThanOrEqual(26);
      expect(at()).toBeLessThan(29);
    },
  );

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

  it('scrubs in song seconds and only drops the loop when released outside it', () => {
    const { player, ready, at, media } = setUp({ offset: 2.5 });
    ready();
    player.seek(14);
    const loop = { id: 'a', label: 'Verse', start: 10, end: 14 };
    player.setLoop(loop);
    const { clock } = player;
    clock.scrubStart();
    clock.scrubSong(20);
    expect(at()).toBe(22.5);
    clock.scrubSong(11);
    clock.scrubEnd();
    expect(player.get().loop).toEqual(loop);
    expect(media).toMatchObject({ time: 13.5, playing: false });
    clock.scrubStart();
    clock.scrubSong(14);
    clock.scrubEnd();
    expect(player.get().loop).toBeNull();
    expect(media).toMatchObject({ time: 16.5, playing: false });
  });

  it.each([true, false])(
    'ends a short recording on release and replays on demand (playing %s)',
    (playing) => {
      const { player, ready, at, media } = setUp({ duration: 10, offset: 3 });
      ready();
      expect(player.clock.songRange()).toEqual({ start: -3, end: 7 });
      if (playing) player.play();
      player.clock.scrubStart();
      player.clock.scrubSong(20);
      player.clock.scrubEnd();
      expect(at()).toBe(10);
      expect(player.clock.ended()).toBe(true);
      expect(media.playing).toBe(false);
      player.play();
      expect(media).toMatchObject({ time: 1, playing: true });
      expect(at()).toBe(1);
    },
  );

  it.each([true, false])(
    'ignores late video notifications from an end preview (playing %s)',
    (playing) => {
      const { player, ready, at, media, events, run } = setUp({ source: 'youtube', lag: 500 });
      ready();
      if (playing) player.play();
      player.clock.scrubStart();
      player.clock.scrubSong(105);
      media.time = 100;
      player.clock.scrubSong(20);
      player.clock.scrubEnd();
      run(0.1);
      events.ended();
      events.playing();
      run(0.6);
      expect(player.get().status).toBe(playing ? 'playing' : 'paused');
      expect(media.playing).toBe(playing);
      expect(at()).toBeCloseTo(playing ? 20.7 : 20);
      run(2);
      events.playing();
      expect(player.running()).toBe(true);
      events.ended();
      expect(player.clock.ended()).toBe(true);
    },
  );

  it.each(['drag', 'keyboard'])(
    'stays paused when moving away from an ended video by %s',
    (method) => {
      const { player, ready, events, at, media } = setUp({ source: 'youtube' });
      ready();
      player.play();
      events.ended();
      if (method === 'drag') {
        player.clock.scrubStart();
        player.clock.scrubSong(40);
        player.clock.scrubEnd();
      } else player.clock.seekSong(40);
      events.playing();
      events.ended();
      expect(media.playing).toBe(false);
      expect(player.get().status).toBe('paused');
      expect(at()).toBe(40);
      player.play();
      events.ended();
      expect(player.clock.ended()).toBe(true);
    },
  );

  it('stays paused through several seeks away from an ended video', () => {
    const { player, ready, events, at, media, run } = setUp({ source: 'youtube' });
    ready();
    player.play();
    events.ended();
    expect(player.clock.ended()).toBe(true);
    for (const to of [99, 98]) {
      player.clock.seekSong(to);
      // Seeking an ended iframe starts it, and its last end can still be on its way.
      media.playing = true;
      run(0.1);
      events.playing();
      events.ended();
      expect(media.playing).toBe(false);
      expect(player.get().status).toBe('paused');
      expect(at()).toBe(to);
    }
    // Two seeks before the iframe answers either of them.
    player.clock.seekSong(99);
    player.clock.seekSong(98);
    events.playing();
    run(2);
    expect(player.running()).toBe(false);
    expect(at()).toBe(98);
  });

  it('takes an end that the video reports just after pausing itself', () => {
    const { player, ready, events, run, media } = setUp({ source: 'youtube' });
    ready();
    player.seek(98);
    player.play();
    run(1.8);
    media.playing = false;
    events.paused();
    events.ended();
    expect(player.clock.ended()).toBe(true);
  });

  it.each([1, 1.5, 2])('never loses the real end of a video at %s×', (rate) => {
    for (const from of [96.5, 97.9, 99]) {
      const { player, ready, events, run, media } = setUp({ source: 'youtube' });
      ready();
      player.setRate(rate);
      player.play();
      player.scrubStart();
      player.scrubTo(100);
      player.scrubTo(from);
      player.scrubEnd();
      // It can stop well short of the length it gave, with buffering holding the clock back.
      events.waiting();
      run((99.3 - from) / rate);
      Object.assign(media, { playing: false, ended: true });
      events.ended();
      run(1.6);
      expect(player.clock.ended()).toBe(true);
      expect(player.running()).toBe(false);
    }
  });

  it('plays on when an end left over from the drag arrives after the drop', () => {
    const { player, ready, events, run } = setUp({ source: 'youtube' });
    ready();
    player.setRate(2);
    player.play();
    player.scrubStart();
    player.scrubTo(100);
    player.scrubTo(98.6);
    player.scrubEnd();
    events.ended();
    expect(player.running()).toBe(true);
    events.playing();
    run(0.2);
    expect(player.get().status).toBe('playing');
  });

  it('keeps playing through a pause echoed after an ordinary drag', () => {
    const { player, ready, events, run, media, at, heard } = setUp({ source: 'youtube' });
    ready();
    player.play();
    player.scrubStart();
    player.scrubTo(25);
    player.scrubEnd();
    player.seek(30);
    heard.length = 0;
    events.playing();
    events.paused();
    events.playing();
    run(2);
    expect(heard).not.toContain('stop');
    expect(player.get().status).toBe('playing');
    expect(at()).toBeCloseTo(32);
    // Once it has settled, a pause pressed on the video counts at once.
    media.playing = false;
    events.paused();
    expect(player.get().status).toBe('paused');
  });

  it('allows a real end immediately after a preview near the end of a video', () => {
    const { player, ready, events, run } = setUp({ source: 'youtube' });
    ready();
    player.play();
    player.scrubStart();
    player.scrubTo(100);
    player.scrubTo(99.6);
    player.scrubEnd();
    run(0.1);
    events.ended();
    expect(player.clock.ended()).toBe(true);
    expect(player.running()).toBe(false);
  });

  it('keeps playing through an echoed pause, then honours the actual iframe state', () => {
    const { player, ready, events, run, media, at } = setUp({ source: 'youtube' });
    ready();
    player.play();
    player.scrubStart();
    player.scrubTo(100);
    player.scrubTo(25);
    player.scrubEnd();
    events.playing();
    events.paused();
    expect(player.running()).toBe(true);
    events.playing();
    run(0.2);
    expect(at()).toBeCloseTo(25.2);
    media.playing = false;
    events.paused();
    run(2);
    expect(player.get().status).toBe('paused');
    expect(player.running()).toBe(false);
    expect(at()).toBeCloseTo(media.time);
  });

  it('reconciles a deferred end with the settled video and clears the guard on a new seek', () => {
    const { player, ready, events, run, media } = setUp({ source: 'youtube' });
    ready();
    player.play();
    for (const seekAgain of [false, true]) {
      player.scrubStart();
      player.scrubTo(100);
      player.scrubTo(22);
      player.scrubEnd();
      if (seekAgain) player.seek(99.6);
      Object.assign(media, { time: 100, ended: true });
      events.ended();
      if (!seekAgain) run(2);
      expect(player.clock.ended()).toBe(true);
      media.ended = false;
      player.play();
    }
  });

  it('snaps rounding errors at the recording boundary and preserves failures', () => {
    const { player, ready, events, at } = setUp({ duration: 120 });
    ready();
    player.scrubStart();
    player.scrubTo(119.99999999999997);
    expect(at()).toBe(120);
    player.scrubEnd();
    expect(player.clock.ended()).toBe(true);
    events.failed({ message: 'Unavailable', retry: true });
    player.seek(120);
    expect(player.get().status).toBe('error');
  });

  it('ignores stale video time on resuming a drag and holds the beat until playback', () => {
    const { player, ready, run, at } = setUp({ source: 'youtube', lag: 500 });
    ready();
    player.play();
    run(2);
    const { clock } = player;
    clock.scrubStart();
    clock.scrubSong(30);
    expect(clock.rate()).toBe(0);
    let seekRate: number | undefined;
    clock.subscribe((event) => {
      if (event === 'seek') seekRate = clock.rate();
    });
    clock.scrubEnd();
    expect(seekRate).toBe(0);
    run(0.25);
    expect(at()).toBeCloseTo(30.25);
    run(0.5);
    expect(at()).toBeCloseTo(30.75);
  });

  it('hands its level to whatever makes the sound', () => {
    const { player, media } = setUp();
    expect(media.level).toBe(1);
    player.setLevel(0.5);
    expect(media.level).toBe(0.5);
    const next = { level: 0 };
    player.attach({
      play() {},
      pause() {},
      seek() {},
      setRate() {},
      setLevel: (level) => (next.level = level),
      time: () => 0,
      destroy() {},
    });
    expect(next.level).toBe(0.5);
  });

  it('holds the beat after a drag until the sound is really back', () => {
    const { player, ready, media, events } = setUp();
    ready();
    player.play();
    const quiet = { ...media };
    player.attach({
      play() {},
      pause() {},
      seek: (time) => (quiet.time = time),
      setRate() {},
      setLevel() {},
      time: () => quiet.time,
      destroy() {},
    });
    player.scrubStart();
    player.scrubTo(30);
    player.scrubEnd();
    expect(player.get().status).toBe('waiting');
    expect(player.clock.rate()).toBe(0);
    events.playing();
    expect(player.clock.rate()).toBe(1);
  });

  it('stays paused when paused in the middle of a drag', () => {
    const { player, ready, run, media } = setUp();
    ready();
    player.play();
    run(1);
    player.scrubStart();
    player.pause();
    player.scrubTo(50);
    player.scrubEnd();
    expect(media).toMatchObject({ playing: false, time: 50 });
    expect(player.running()).toBe(false);
    // And the other way about.
    player.scrubStart();
    player.play();
    expect(media.playing).toBe(false);
    player.scrubEnd();
    expect(media.playing).toBe(true);
  });

  it('begins a new run when the media turns out to be somewhere else', () => {
    const { player, ready, run, media, at } = setUp();
    ready();
    player.play();
    run(20);
    const before = player.clock.run();
    run(1);
    expect(player.clock.run()).toBe(before);
    media.time = 5;
    run(0.02);
    expect(at()).toBeCloseTo(5, 1);
    expect(player.clock.run()).not.toBe(before);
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

  it('goes at a speed chosen in YouTube’s own menu', () => {
    const { player, ready, events, media, run, at } = setUp();
    ready();
    player.play();
    run(1);
    media.rate = 1.5;
    events.rate(1.5);
    expect(player.get().rate).toBe(1.5);
    expect(player.clock.rate()).toBe(1.5);
    run(4);
    expect(at()).toBeCloseTo(7, 1);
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

  it('re-aligns local audio on Play after pause overrun, but never re-seeks after seek/ready or on YouTube', () => {
    // Local audio: pause overrun past where the needle stopped re-seeks back before Play.
    const audio = setUp({ source: 'audio' });
    audio.ready();
    audio.player.play();
    audio.run(5);
    audio.player.pause();
    audio.media.time = 5.12; // 120 ms hardware buffer overrun during pause
    audio.calls.length = 0;
    audio.player.play();
    expect(audio.calls).toEqual(['seek 5.00', 'play']);

    // Local audio: explicit seek clears pausedSinceSeek so a lagging engine is never re-sought.
    const sought = setUp({ source: 'audio', lag: 500 });
    sought.ready();
    sought.player.play();
    sought.run(5);
    sought.player.pause();
    sought.player.seek(20);
    sought.calls.length = 0;
    sought.player.play();
    expect(sought.calls).toEqual(['play']);

    // Local audio: initial ready() with offset > 2 does not re-seek on first Play.
    const withOffset = setUp({ source: 'audio', offset: 30, lag: 500 });
    withOffset.ready();
    withOffset.calls.length = 0;
    withOffset.player.play();
    expect(withOffset.calls).toEqual(['play']);

    // YouTube: never seeks on Play after pause or external iframe scrub.
    const yt = setUp({ source: 'youtube' });
    yt.ready();
    yt.player.play();
    yt.run(5);
    yt.player.pause();
    yt.media.time = 42; // scrubbed inside YouTube iframe while paused
    yt.calls.length = 0;
    yt.player.play();
    expect(yt.calls).toEqual(['play']);
  });
});

describe('listening from a locked sync point', () => {
  it.each(['audio', 'youtube'] as const)(
    'holds the point across play, pause and replay on %s',
    (source) => {
      const { player, ready, run, at, events, media } = setUp({ source });
      ready();
      player.seek(12.345);
      player.setSyncLock(true);
      player.play();
      run(2);
      expect(at()).toBeCloseTo(14.345);
      expect(player.get().lockedTime).toBe(12.345);
      player.pause();
      expect(at()).toBe(12.345);
      expect(media.time).toBe(12.345);
      player.play();
      run(1);
      player.step(-1);
      expect(at()).toBe(12.344);
      expect(player.get().lockedTime).toBe(12.344);
      events.paused();
      expect(at()).toBe(12.344);
      player.setSyncLock(false);
      player.play();
      run(1);
      player.pause();
      expect(at()).toBeCloseTo(13.344);
      expect(player.get().lockedTime).toBeNull();
    },
  );

  it('returns to zero at the end, then follows a deliberate drag and an external pause', () => {
    const { player, ready, run, at, events } = setUp();
    ready();
    player.setSyncLock(true);
    player.play();
    run(1);
    events.ended();
    expect(at()).toBe(0);
    expect(player.get().status).toBe('paused');
    player.scrubStart();
    player.scrubTo(13);
    expect(player.syncTime(0)).toBe(13);
    player.scrubEnd();
    player.play();
    run(2);
    events.paused();
    expect(at()).toBe(13);
  });
});
