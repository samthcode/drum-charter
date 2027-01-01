import type { BufferPlayback } from './buffer-playback';
import { createSmoothClock, SEEK_WAIT } from './clock';
import type { LoopBounds } from './loop';
import { clamp, loopIsOver, RATES, startPoint, toMedia, type Range } from './sync';

// A section boundary can come back a fraction of a millisecond short of the end.
const END_EPSILON = 0.001;
/** A video can stop this far short of the length it gives. */
const END_SLACK = 0.5;

export type MediaSource = 'audio' | 'youtube';

/** What went wrong, in words, and whether trying again could help. */
export type MediaFailure = { message: string; retry: boolean };

/** Whatever makes the sound: a local recording or YouTube’s player. Times are its own seconds. */
export type MediaEngine = {
  play: () => void;
  pause: () => void;
  seek: (time: number) => void;
  /** Show a frame while dragging, without committing the seek. */
  preview?: (time: number) => void;
  /** Check whether a delayed iframe pause or end really stuck after a seek. */
  isPaused?: () => boolean;
  hasEnded?: () => boolean;
  rates?: () => number[];
  setRate: (rate: number) => void;
  /** How much of its own loudness it plays at, from 0 to 1. */
  setLevel: (level: number) => void;
  time: () => number;
  setLoop?: (loop: Range | null) => boolean;
  buffered?: () => BufferPlayback | null;
  destroy: () => void;
};

export type EngineEvents = {
  ready: (duration: number) => void;
  playing: () => void;
  /** Meant to be playing, and held up by loading. */
  waiting: () => void;
  paused: () => void;
  interrupted: () => void;
  ended: () => void;
  /** The browser would not start it without a press on the video itself. */
  blocked: () => void;
  failed: (failure: MediaFailure) => void;
  /** Its speed was changed from its own controls. */
  rate: (rate: number) => void;
  /** It can be muted, but this device can't turn it down. */
  levelFixed: () => void;
  /** A nudge while playing, for when a hidden page draws no frames. */
  beat: () => void;
};

export type PlayerStatus = 'loading' | 'paused' | 'waiting' | 'playing' | 'ended' | 'error';

export type PlayerState = {
  status: PlayerStatus;
  duration: number;
  /** During sync, playback can run ahead of the point being auditioned. */
  lockedTime: number | null;
  rate: number;
  loop: LoopRange | null;
  offset: number;
  blocked: boolean;
  failure: MediaFailure | null;
  /** Whether it can only be muted, not turned down. */
  levelFixed: boolean;
};

/** The looped span, in song time, so it moves with the offset. */
export type LoopRange = Range & {
  id: string;
  label: string;
  /** Optional musical or time anchors so chart edits keep custom bar/multi-section loops aligned. */
  bounds?: LoopBounds;
};

/**
 * `start` and `stop` are the recording starting and stopping, whoever asked; `seek` is it being
 * sent somewhere else; `move` is it shifting under a drag, a loop or a new offset; `change` is
 * anything else a control shows.
 */
export type PlayerEvent = 'start' | 'stop' | 'seek' | 'move' | 'change';

/** What the chart follows in place of its own timer: a clock in song time, and its controls. */
export type MediaClock = {
  subscribe: (listener: (event: PlayerEvent) => void) => () => void;
  songTime: (now: number) => number;
  songRange: () => Range;
  /** Whether it is, or is about to be, moving. */
  running: () => boolean;
  scrubbing: () => boolean;
  scrubStart: () => void;
  scrubSong: (seconds: number) => void;
  scrubEnd: () => void;
  atStart: () => boolean;
  /** Played to its own end, wherever the chart is by then. */
  ended: () => boolean;
  /** A new object each time the clock starts, stops or jumps. */
  run: () => object;
  /** Song seconds to each real one just now: 0 while loading, held or paused. */
  rate: () => number;
  /** Unwrapped song seconds for scheduling clicks on the recording’s audio context. */
  progress: () => ReturnType<BufferPlayback['progress']> | null;
  /** Active loop range in song seconds, if any, for subtle timeline feedback. */
  loop?: () => Range | null;
  play: () => void;
  pause: () => void;
  restart: () => void;
  seekSong: (seconds: number) => void;
};

export type ReferencePlayer = ReturnType<typeof createReferencePlayer>;

/**
 * One recording beside a chart. It keeps the smooth clock, the loop, the speed and the offset, and
 * drives an engine that `attach` hands over once there is one. Nothing here touches the chart.
 */
export function createReferencePlayer({
  source,
  offset,
  now = () => performance.now(),
}: {
  source: MediaSource;
  offset: number;
  now?: () => number;
}) {
  const clock = createSmoothClock();
  const listeners = new Set<(event: PlayerEvent) => void>();
  let engine: MediaEngine | null = null;
  /** Counts engines, so one that has been replaced is never listened to. */
  let generation = 0;
  let state: PlayerState = {
    status: 'loading',
    duration: 0,
    lockedTime: null,
    rate: 1,
    loop: null,
    offset,
    blocked: false,
    failure: null,
    levelFixed: false,
  };
  /** Asked to play. It stays true while loading holds the sound up. */
  let wanted = false;
  let scrub: { time: number; resume: boolean; touchedEnd: boolean } | null = null;
  // The iframe can echo the preview's play/pause/end after the committed seek. While it settles,
  // hold back a stop that may be stale, then ask the iframe whether it really stopped.
  let videoSeek: { until: number; fromEnd: boolean; deferred?: 'paused' | 'ended' } | null = null;
  const settling = () => (videoSeek && now() < videoSeek.until ? videoSeek : null);
  let lastTick = 0;
  let pausedSinceSeek = false;
  let run: object = {};
  let destroyed = false;
  let level = 1;

  clock.seek(startPoint(offset), now());

  const emit = (event: PlayerEvent) => [...listeners].forEach((listener) => listener(event));
  function set(patch: Partial<PlayerState>, event: PlayerEvent = 'change') {
    state = { ...state, ...patch };
    emit(event);
  }
  const buffered = () => engine?.buffered?.();
  const newRun = (at = buffered()?.time() ?? clock.read(now())) =>
    (run = { base: at - state.offset });
  function holdBuffer() {
    const active = buffered();
    const at = now();
    if (active) clock.seek(active.read(at), at);
  }
  const length = () => state.duration || Infinity;
  const seekTarget = (to: number) => (to >= length() - END_EPSILON ? length() : Math.max(0, to));
  function changeRate(rate: number) {
    clock.setRate(rate, now());
    newRun();
    set({ rate });
  }

  function halt(status: PlayerStatus, patch: Partial<PlayerState> = {}) {
    const moving = wanted;
    wanted = false;
    // Stopped in the middle of a drag, it stays stopped when that is let go.
    if (scrub) scrub.resume = false;
    clock.stop(now());
    // A stop can come from our controls, the end of the file or the video iframe.
    // Only rewind once, even if the engine echoes our pause asynchronously.
    if (moving && state.lockedTime !== null && (status === 'paused' || status === 'ended')) {
      status = 'paused';
      position(state.lockedTime);
    }
    newRun();
    set({ ...patch, status }, moving ? 'stop' : 'change');
  }

  function position(target: number) {
    const to = clamp(target, 0, length());
    clock.seek(to, now());
    lastTick = to;
    pausedSinceSeek = false;
    engine?.seek(to);
    return to;
  }

  function go(target: number, event: PlayerEvent = 'seek') {
    const to = position(target);
    newRun(to);
    set(
      {
        ...(state.status === 'ended' && { status: 'paused' }),
        ...(state.lockedTime !== null && event === 'seek' && { lockedTime: to }),
      },
      event,
    );
  }

  const events: EngineEvents = {
    ready(duration) {
      const known = Number.isFinite(duration) && duration > 0 ? duration : state.duration;
      const first = state.status === 'loading';
      state = {
        ...state,
        duration: known,
        ...(first && { status: wanted ? 'waiting' : 'paused', failure: null }),
      };
      syncLoop();
      emit('change');
      if (!first) return;
      engine?.setRate(state.rate);
      const at = clamp(clock.read(now()), 0, length());
      pausedSinceSeek = false;
      if (at > 0) engine?.seek(at);
      if (wanted && !scrub) engine?.play();
    },
    playing() {
      const pending = settling();
      if (scrub || (!wanted && pending?.fromEnd)) return engine?.pause();
      if (pending) {
        delete pending.deferred;
        if (state.status === 'playing') return;
      }
      // YouTube's own controls can start it, with nothing asked of this player.
      const fresh = !wanted;
      wanted = true;
      const active = buffered();
      if (!active) clock.start(engine!.time(), now());
      // On WebKit the context may have rendered several blocks before resume() resolves.
      // Keep the first beat eligible even though the playhead has already moved past it.
      lastTick = active?.from ?? clock.read(now());
      newRun(lastTick);
      set({ status: 'playing', blocked: false }, fresh ? 'start' : 'change');
    },
    waiting() {
      if (!wanted) return;
      holdBuffer();
      clock.stop(now());
      newRun();
      set({ status: 'waiting' });
    },
    interrupted: pause,
    paused() {
      // A drag holds it quiet for a moment. That is not a pause.
      // The iframe can also echo the drag's pause after we have asked it to play again.
      if (scrub || state.status === 'ended' || state.status === 'error') return;
      const pending = settling();
      if (wanted && pending) {
        pending.deferred = 'paused';
        return;
      }
      pausedSinceSeek = true;
      halt('paused');
    },
    ended() {
      if (scrub) return;
      const pending = settling();
      const nearEnd = clock.read(now()) >= length() - END_SLACK;
      // Paused, it can only have ended if it had just run out by itself.
      if (!wanted && (pending || !nearEnd)) return;
      if (pending?.fromEnd && !nearEnd) {
        pending.deferred = 'ended';
        return;
      }
      videoSeek = null;
      const loop = mediaLoop();
      if (loop && wanted) {
        go(loop.start, 'move');
        engine?.play();
        return;
      }
      if (state.duration) clock.seek(state.duration, now());
      halt('ended');
    },
    blocked() {
      halt('paused', { blocked: true });
    },
    failed(failure) {
      halt('error', { failure });
    },
    rate(rate) {
      if (rate !== state.rate) changeRate(rate);
    },
    levelFixed: () => set({ levelFixed: true }),
    beat: () => tick(now()),
  };

  function subscribe(listener: (event: PlayerEvent) => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }
  /** Where the recording is, to draw. */
  const time = (at: number) => {
    if (scrub) return scrub.time;
    const buffer = buffered();
    const reached = clamp(buffer?.read(at) ?? clock.read(at), 0, length());
    const loop = !buffer && state.status === 'playing' && mediaLoop();
    // It may be read just before `tick` sends it back.
    return loop && loopIsOver(loop, lastTick, reached) ? loop.start : reached;
  };
  const syncTime = (at: number) => scrub?.time ?? state.lockedTime ?? time(at);
  const mediaLoop = () => state.loop && toMedia(state.loop, state.offset, state.duration);

  function syncLoop(moved = false) {
    // A cut, an offset change or a late press can put the end behind us. Carry on
    // without a surprise rewind at the end of the recording.
    const range = mediaLoop();
    const next = moved && range && time(now()) >= range.end ? null : range;
    const accepted = engine?.setLoop?.(next);
    if (state.loop && (!next || accepted === false)) state = { ...state, loop: null };
  }

  /** Once a frame: hear where the media is, and send it back when the loop is over. */
  function tick(at: number) {
    // Native loops never issue corrective seeks, even if a whole lap passed between frames.
    if (!engine || buffered() || scrub) return;
    if (videoSeek && at >= videoSeek.until) {
      const { deferred } = videoSeek;
      videoSeek = null;
      if (wanted && deferred && (engine.hasEnded?.() || engine.time() >= length() - END_EPSILON))
        return events.ended();
      if (wanted && deferred === 'paused' && (engine.isPaused?.() ?? state.status === 'waiting')) {
        // The smooth clock kept moving while the iframe was actually stopped.
        clock.seek(engine.time(), at);
        return events.paused();
      }
    }
    if (state.status !== 'playing') return;
    if (clock.observe(engine.time(), at)) newRun();
    const reached = clock.read(at);
    const loop = mediaLoop();
    if (loop && loopIsOver(loop, lastTick, reached)) go(loop.start, 'move');
    else lastTick = reached;
  }

  function play() {
    if (destroyed || state.status === 'error') return;
    videoSeek = null;
    if (wanted) return;
    if (state.lockedTime !== null) position(state.lockedTime);
    else if (state.status === 'ended') go(mediaLoop()?.start ?? startPoint(state.offset));
    wanted = true;
    lastTick = clock.read(now());
    if (scrub) {
      // It starts when the drag is let go.
      scrub.resume = true;
      emit('start');
      return;
    }
    set({ blocked: false, status: state.status === 'loading' ? 'loading' : 'waiting' }, 'start');
    if (state.status !== 'loading' && engine) {
      // If pausing local audio overran the hardware buffer past where the needle stopped, re-align
      // before Play. Never touch YouTube (whose external controls can scrub while paused).
      if (source === 'audio' && pausedSinceSeek && Math.abs(engine.time() - lastTick) > 0.04)
        engine.seek(lastTick);
      pausedSinceSeek = false;
      engine.play();
    }
  }
  function pause() {
    if (!wanted) return;
    videoSeek = null;
    pausedSinceSeek = true;
    holdBuffer();
    engine?.pause();
    halt(state.status === 'loading' ? 'loading' : 'paused');
  }
  function seek(target: number, release?: { touchedEnd: boolean; resume: boolean }) {
    // Compare the playable position. Bar 1 may fall before the recording starts.
    const to = seekTarget(target);
    // A second seek can overtake the echoes of the first.
    const pending = settling();
    const fromEnd =
      release?.touchedEnd ||
      pending?.fromEnd ||
      (!wanted && (state.status === 'ended' || engine?.hasEnded?.()));
    videoSeek =
      source === 'youtube' && (fromEnd || release?.resume || pending)
        ? { until: now() + SEEK_WAIT, fromEnd: !!fromEnd, deferred: pending?.deferred }
        : null;
    // Going outside the loop leaves it.
    const loop = mediaLoop();
    if (loop && (to < loop.start - 0.05 || to >= loop.end)) {
      state = { ...state, loop: null };
      engine?.setLoop?.(null);
    }
    // Playing an element parked at its exact end would start it over at zero.
    const ended = to >= length() && state.status !== 'loading' && state.status !== 'error';
    if (ended && wanted && state.status === 'playing') engine?.pause();
    go(to);
    if (ended) halt('ended');
    // Seeking a video from its end starts it.
    if (videoSeek?.fromEnd && !wanted) engine?.pause();
  }

  const player = {
    source,
    events: () => {
      const mine = ++generation;
      return Object.fromEntries(
        Object.entries(events).map(([name, handle]) => [
          name,
          (...args: unknown[]) => {
            if (mine === generation && !destroyed)
              (handle as (...args: unknown[]) => void)(...args);
          },
        ]),
      ) as EngineEvents;
    },
    /** Hand over what makes the sound. An earlier engine is let go of. */
    attach(next: MediaEngine) {
      engine?.destroy();
      engine = next;
      engine.setLevel(level);
    },
    detach() {
      generation++;
      videoSeek = null;
      pausedSinceSeek = false;
      engine?.destroy();
      engine = null;
      const at = clock.read(now());
      halt('loading', { failure: null });
      clock.seek(at, now());
    },
    get: () => state,
    subscribe,
    tick,
    time,
    syncTime,
    setSyncLock(locked: boolean) {
      pause();
      set({ lockedTime: locked ? time(now()) : null });
    },
    running: () => wanted,
    play,
    pause,
    toggle: () => (wanted ? pause() : play()),
    seek: (to: number) => seek(to),
    step(milliseconds: number) {
      pause();
      seek((Math.round(time(now()) * 1000) + milliseconds) / 1000);
    },
    setDuration(duration: number) {
      if (!state.duration && duration > 0) set({ duration });
    },
    rates: () => engine?.rates?.() ?? RATES,
    setRate(rate: number) {
      engine?.setRate(rate);
      changeRate(rate);
    },
    setLevel(next: number) {
      if (next === level) return;
      level = next;
      engine?.setLevel(next);
    },
    setLoop(loop: LoopRange | null, options?: { seekIfOutside?: boolean }) {
      const moved = state.loop !== null && state.loop.id === loop?.id;
      if (loop && options?.seekIfOutside) {
        const range = toMedia(loop, state.offset, state.duration);
        if (!range) {
          state = { ...state, loop: null };
          engine?.setLoop?.(null);
          newRun();
          emit('change');
          return;
        }
        const at = time(now());
        const outside = at < range.start - 0.05 || at >= range.end - 0.05;
        if (outside) {
          const fromEnd = !wanted && (state.status === 'ended' || engine?.hasEnded?.());
          if (source === 'youtube' && fromEnd) {
            videoSeek = { until: now() + SEEK_WAIT, fromEnd: true };
          }
          // Clear any previous loop before seeking so audio-engine doesn't wrap against the old range.
          engine?.setLoop?.(null);
          const to = position(range.start);
          state = {
            ...state,
            loop,
            ...(state.status === 'ended' && { status: 'paused' }),
          };
          syncLoop(false);
          if (source === 'youtube' && fromEnd && !wanted) engine?.pause();
          newRun(to);
          emit('move');
          return;
        }
      }
      state = { ...state, loop };
      syncLoop(moved);
      newRun();
      emit('change');
    },
    setOffset(next: number) {
      if (next === state.offset) return;
      state = { ...state, offset: next };
      syncLoop(true);
      newRun();
      emit('move');
    },
    /** Hold the recording and move by hand; `scrubEnd` leaves it there and plays on if it was. */
    scrubStart() {
      if (scrub) return;
      const at = time(now());
      scrub = {
        time: at,
        resume: wanted,
        touchedEnd: state.status === 'ended' || at >= length() - END_EPSILON,
      };
      holdBuffer();
      if (wanted) engine?.pause();
      clock.stop(now());
      newRun();
      emit('move');
    },
    scrubTo(to: number) {
      if (!scrub) return;
      const next = seekTarget(to);
      if (next >= length()) scrub.touchedEnd = true;
      if (scrub.time === next) return;
      scrub.time = next;
      emit('move');
    },
    scrubEnd(keep = true) {
      if (!scrub) return;
      const release = scrub;
      scrub = null;
      // Hold the click and drums even for the seek notification, until sound really starts.
      const restart = release.resume && state.status !== 'loading';
      if (restart) state = { ...state, status: 'waiting' };
      if (keep) seek(release.time, release);
      else emit('change');
      if (restart && wanted) engine?.play();
    },
    destroy() {
      if (destroyed) return;
      if (wanted) pause();
      destroyed = true;
      engine?.destroy();
      engine = null;
      listeners.clear();
    },
    clock: {
      subscribe,
      songTime: (at) => time(at) - state.offset,
      songRange: () => ({ start: -state.offset, end: length() - state.offset }),
      running: () => wanted,
      scrubbing: () => scrub !== null,
      scrubStart: () => player.scrubStart(),
      scrubSong(seconds) {
        player.scrubTo(seconds + state.offset);
        if (scrub) engine?.preview?.(scrub.time);
      },
      scrubEnd: () => player.scrubEnd(),
      atStart: () => time(now()) <= startPoint(state.offset) + 0.05,
      ended: () => state.status === 'ended',
      run: () => run,
      progress() {
        const active = buffered();
        if (!active) return null;
        const { time, origin, loop } = active.progress();
        const { offset } = state;
        return {
          time: time - offset,
          origin: origin + offset,
          loop: loop && { start: loop.start - offset, end: loop.end - offset },
        };
      },
      rate: () => (state.status === 'playing' && !scrub ? state.rate : 0),
      loop: () => state.loop,
      play,
      pause,
      restart() {
        pause();
        go(startPoint(state.offset));
      },
      seekSong: (seconds) => seek(seconds + state.offset),
    } satisfies MediaClock as MediaClock,
  };
  return player;
}
