import type { BufferPlayback } from './buffer-playback';
import { createSmoothClock } from './clock';
import { clamp, loopIsOver, startPoint, toMedia, type Range } from './sync';

export type MediaSource = 'audio' | 'youtube';

/** What went wrong, in words, and whether trying again could help. */
export type MediaFailure = { message: string; retry: boolean };

/** Whatever makes the sound: a local recording or YouTube’s player. Times are its own seconds. */
export type MediaEngine = {
  play: () => void;
  pause: () => void;
  seek: (time: number) => void;
  setRate: (rate: number) => void;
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
  /** A nudge while playing, for when a hidden page draws no frames. */
  beat: () => void;
};

export type PlayerStatus = 'loading' | 'paused' | 'waiting' | 'playing' | 'ended' | 'error';

export type PlayerState = {
  status: PlayerStatus;
  duration: number;
  rate: number;
  loop: LoopRange | null;
  offset: number;
  blocked: boolean;
  failure: MediaFailure | null;
};

/** The looped section, in song time, so it moves with the offset. */
export type LoopRange = Range & { id: string; label: string };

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
  /** Whether it is, or is about to be, moving. */
  running: () => boolean;
  scrubbing: () => boolean;
  atStart: () => boolean;
  /** Played to its own end, wherever the chart is by then. */
  ended: () => boolean;
  /** A new object each time the clock starts, stops or jumps. */
  run: () => object;
  /** Song seconds to each real one just now: 0 while loading, held or paused. */
  rate: () => number;
  /** Unwrapped song seconds for scheduling clicks on the recording’s audio context. */
  progress: () => ReturnType<BufferPlayback['progress']> | null;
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
    rate: 1,
    loop: null,
    offset,
    blocked: false,
    failure: null,
  };
  /** Asked to play. It stays true while loading holds the sound up. */
  let wanted = false;
  let scrub: { time: number; resume: boolean } | null = null;
  let lastTick = 0;
  let pausedSinceSeek = false;
  let run: object = {};
  let destroyed = false;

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
    newRun();
    set({ ...patch, status }, moving ? 'stop' : 'change');
  }

  function go(target: number, event: PlayerEvent = 'seek') {
    const to = clamp(target, 0, length());
    clock.seek(to, now());
    lastTick = to;
    pausedSinceSeek = false;
    engine?.seek(to);
    newRun(to);
    set(state.status === 'ended' ? { status: 'paused' } : {}, event);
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
      if (scrub || state.status === 'ended' || state.status === 'error') return;
      pausedSinceSeek = true;
      halt('paused');
    },
    ended() {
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
    beat: () => tick(now()),
  };

  function subscribe(listener: (event: PlayerEvent) => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }
  /** Where the recording is, to draw. */
  const time = (at: number) =>
    scrub?.time ?? clamp(buffered()?.read(at) ?? clock.read(at), 0, length());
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
    if (!engine || buffered() || scrub || state.status !== 'playing') return;
    if (clock.observe(engine.time(), at)) newRun();
    const reached = clock.read(at);
    const loop = mediaLoop();
    if (loop && loopIsOver(loop, lastTick, reached)) go(loop.start, 'move');
    else lastTick = reached;
  }

  function play() {
    if (destroyed || state.status === 'error') return;
    if (state.status === 'ended') go(mediaLoop()?.start ?? startPoint(state.offset));
    if (wanted) return;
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
    pausedSinceSeek = true;
    holdBuffer();
    engine?.pause();
    halt(state.status === 'loading' ? 'loading' : 'paused');
  }
  function seek(to: number) {
    // Going outside the loop leaves it.
    const loop = mediaLoop();
    if (loop && (to < loop.start - 0.05 || to >= loop.end)) {
      state = { ...state, loop: null };
      engine?.setLoop?.(null);
    }
    go(to);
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
    },
    detach() {
      generation++;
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
    running: () => wanted,
    play,
    pause,
    toggle: () => (wanted ? pause() : play()),
    seek,
    setDuration(duration: number) {
      if (!state.duration && duration > 0) set({ duration });
    },
    setRate(rate: number) {
      engine?.setRate(rate);
      changeRate(rate);
    },
    setLoop(loop: LoopRange | null) {
      const moved = state.loop !== null && state.loop.id === loop?.id;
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
      scrub = { time: time(now()), resume: wanted };
      holdBuffer();
      if (wanted) engine?.pause();
      clock.stop(now());
      newRun();
    },
    scrubTo(to: number) {
      if (!scrub) return;
      scrub.time = clamp(to, 0, length());
      emit('move');
    },
    scrubEnd(keep = true) {
      if (!scrub) return;
      const { time: to, resume } = scrub;
      scrub = null;
      if (keep) seek(to);
      if (!resume || state.status === 'loading') return emit('change');
      // Not playing again until the engine says so, or a click could sound before its beat.
      set({ status: 'waiting' });
      engine?.play();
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
      running: () => wanted,
      scrubbing: () => scrub !== null,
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
