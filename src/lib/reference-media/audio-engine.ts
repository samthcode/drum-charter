import { playThroughSilent, volumeIsFixed } from '../audio-session';
import { prepareBuffer, startBuffer, type BufferPlayback } from './buffer-playback';
import type { Range } from './sync';
import type { EngineEvents, MediaEngine } from './player';
import { startStretched } from './stretched-playback';

export const UNREADABLE = 'This browser can’t play that file. MP3, M4A and WAV work everywhere.';

const TRIES = 4;
// WebKit can replay a pending start or seek after a quick Pause.
const RESTART_WINDOW_MS = 250;
/** How long Web Audio may take to be heard before the element plays instead. */
const WAKE_LIMIT = 1000;
/** How often to look for the sound having started, and how often a hidden page is told of it. */
const LOOK_MS = 10;
const BEAT_MS = 250;

type Sound = { time: () => number; setLevel: (level: number) => void; stop: () => void };

/**
 * Open a sound, and say when it can't be. WebKit now and then refuses a good file that it opens
 * on the very next try, so one that has never loaded gets a few.
 */
export function openSound(
  audio: HTMLAudioElement,
  url: string,
  { signal, onError }: { signal: AbortSignal; onError: () => void },
) {
  let tries = 1;
  let loaded = false;
  audio.addEventListener('loadedmetadata', () => (loaded = true), { signal });
  audio.addEventListener(
    'error',
    () => {
      if (loaded || tries++ >= TRIES) onError();
      else audio.src = url;
    },
    { signal },
  );
  audio.src = url;
}

/**
 * Play from memory at 1× when possible, keeping the element for other speeds. An iPhone can't turn
 * an element down, nor may one be sent through Web Audio: Safari plays what it had buffered after
 * every seek, and falls behind (https://bugs.webkit.org/show_bug.cgi?id=294248). So a recording
 * that is turned down there plays from memory at every speed.
 */
export function createAudioEngine(
  blob: Blob,
  events: EngineEvents,
  duration: number,
  getContext: () => AudioContext | null,
): MediaEngine {
  const audio = new Audio();
  const url = URL.createObjectURL(blob);
  const gone = new AbortController();
  const on = (type: string, handle: () => void) =>
    audio.addEventListener(type, handle, { signal: gone.signal });
  let buffer: AudioBuffer | null = null;
  /** What is playing from memory, and the same again if it plays at 1×. */
  let active: Sound | null = null;
  let exact: BufferPlayback | null = null;
  let wakeTimer: ReturnType<typeof setTimeout> | undefined;
  let loop: Range | null = null;
  let rate = 1;
  let level = 1;
  const onPhone = volumeIsFixed();
  /** It can only be muted, as it can't be played from memory. */
  let fixed = false;
  /** Turned down on a phone and not decoded yet, it waits rather than play at full volume. */
  let waiting = false;
  let release: (() => void) | null = null;
  let held = 0;
  let running = false;
  let elementStarted = -Infinity;
  let armFrame = 0;
  let armAnchor: number | null = null;
  let armDeadline = 0;
  let playAnchor: number | null = null;
  let playSeq = 0;
  let armed = false;
  const cancelArm = () => {
    if (armFrame) {
      cancelAnimationFrame(armFrame);
      armFrame = 0;
    }
    armAnchor = null;
  };
  const confirmPlaying = () => {
    cancelArm();
    playAnchor = null;
    if (armed || audio.paused || audio.ended || gone.signal.aborted) return;
    armed = true;
    events.playing();
  };
  const scheduleArmPoll = () => {
    if (armFrame) cancelAnimationFrame(armFrame);
    const poll = () => {
      armFrame = 0;
      if (armed || armAnchor === null || audio.paused || audio.ended || gone.signal.aborted) return;
      if (audio.seeking || audio.currentTime < armAnchor) {
        // Re-anchor while seeking or if the decoder settles slightly backwards / wraps to 0.
        armAnchor = audio.currentTime;
      } else if (audio.currentTime > armAnchor + 0.001) {
        confirmPlaying();
        return;
      }
      if (performance.now() >= armDeadline) {
        confirmPlaying();
        return;
      }
      armFrame = requestAnimationFrame(poll);
    };
    armFrame = requestAnimationFrame(poll);
  };
  // Mobile browsers (notably iOS Safari) often fire `playing` while the audio hardware is still
  // spinning up or finishing a seek, leaving `currentTime` frozen for 100-300 ms. Wait until the
  // clock actually advances forward past its starting point so the playhead never races ahead and
  // snaps backwards once sound begins.
  const waitForAudioStart = () => {
    cancelArm();
    if (armed || audio.paused || audio.ended || gone.signal.aborted) return;
    // If playback already advanced forward between `audio.play()` and `playing`, confirm at once.
    if (!audio.seeking && playAnchor !== null && audio.currentTime > playAnchor + 0.001) {
      confirmPlaying();
      return;
    }
    armAnchor = audio.currentTime;
    armDeadline = performance.now() + 450;
    scheduleArmPoll();
  };

  const turnedDown = () => onPhone && !fixed && level > 0 && level < 1;
  /** One that never woke, and what its clock said. It is left alone until that has moved, unless
   * the element can't stand in for it. */
  let asleep: { context: AudioContext; since: number } | null = null;
  const fromMemory = () => {
    const context = getContext();
    if (!buffer || !context) return false;
    if (asleep?.context !== context || asleep.since !== context.currentTime) asleep = null;
    return turnedDown() || (rate === 1 && !asleep);
  };
  function fix() {
    if (!onPhone || fixed) return;
    fixed = true;
    events.levelFixed();
  }

  // Keep the element ready for immediate cold starts, large files and pitch-preserving
  // speed changes. Never interrupt a take just because decoding has finished in the background.
  let preparing = false;
  function prepare(length: number) {
    if (preparing || !(length > 0)) return;
    preparing = true;
    void prepareBuffer(blob, length, gone.signal).then((decoded) => {
      if (gone.signal.aborted) return;
      buffer = decoded;
      if (!decoded) fix();
      else if (!running) events.ready(decoded.duration);
      if (waiting || (running && !active && buffer && (turnedDown() || (loop && rate === 1))))
        playAt(time());
    });
  }
  prepare(duration);
  const reportDuration = () => {
    prepare(audio.duration);
    if (!buffer || rate !== 1) events.ready(audio.duration);
  };

  // Open with `metadata` so WebKit/GStreamer finishes typefind cleanly, then upgrade to `auto`
  // once metadata is known so local blob audio pre-buffers and seeks stay warm ahead of Play.
  audio.preload = 'metadata';
  audio.preservesPitch = true;
  on('loadedmetadata', () => {
    audio.preload = 'auto';
    reportDuration();
  });
  on('durationchange', reportDuration);
  on('playing', () => {
    // Ignore a stale element restart. In-app Play sets running before getting here.
    if (active || (!running && performance.now() - elementStarted < RESTART_WINDOW_MS))
      return audio.pause();
    if (audio.paused) return;
    // An external Play can resume a take that finished decoding after it began.
    if (!running && fromMemory()) return playAt(held);
    running = true;
    waitForAudioStart();
  });
  on('waiting', () => {
    cancelArm();
    armed = false;
    if (running && !active && !audio.paused) events.waiting();
  });
  // The end pauses it too, and a pause already undone is old news.
  on('pause', () => {
    if (!audio.paused || active || waiting || !running) return;
    cancelArm();
    playAnchor = null;
    armed = false;
    if (!audio.ended) {
      running = false;
      elementStarted = -Infinity;
      held = audio.currentTime;
      events.paused();
    }
  });
  on('ended', () => {
    if (!audio.ended || active || !running) return;
    running = false;
    held = 0;
    cancelArm();
    playAnchor = null;
    armed = false;
    events.ended();
  });
  on('timeupdate', () => {
    if (!running || active) return;
    if (armAnchor !== null) {
      if (audio.seeking || audio.currentTime < armAnchor) armAnchor = audio.currentTime;
      else if (audio.currentTime > armAnchor + 0.001) confirmPlaying();
    }
    events.beat();
  });
  openSound(audio, url, {
    signal: gone.signal,
    onError: () => {
      if (!buffer || rate !== 1) events.failed({ message: UNREADABLE, retry: false });
    },
  });
  let listening: AudioContext | null = null;
  let look: ReturnType<typeof setInterval> | undefined;
  let beat: ReturnType<typeof setInterval> | undefined;
  function interrupted() {
    if (listening && listening.state !== 'running') events.interrupted();
  }
  function stopBuffer() {
    listening?.removeEventListener('statechange', interrupted);
    listening = null;
    waiting = false;
    clearTimeout(wakeTimer);
    clearInterval(look);
    clearInterval(beat);
    active?.stop();
    active = exact = null;
  }
  /** Nothing plays from memory any more. */
  function quiet() {
    stopBuffer();
    release?.();
    release = null;
  }
  // A phone can come back from another app saying that it plays, with its clock stopped.
  document.addEventListener(
    'visibilitychange',
    () => {
      const sound = active;
      if (document.hidden || !sound) return;
      const then = sound.time();
      setTimeout(() => {
        if (active === sound && sound.time() === then) events.interrupted();
      }, WAKE_LIMIT / 2);
    },
    { signal: gone.signal },
  );
  function seekElement(time: number) {
    if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) audio.preload = 'auto';
    if (playAnchor !== null) playAnchor = time;
    if (running) elementStarted = performance.now();
    audio.currentTime = time;
    if (armAnchor !== null) {
      armAnchor = time;
      armDeadline = performance.now() + 450;
      scheduleArmPoll();
    }
  }
  function playAt(time: number) {
    // A speed change or decode can take over between the element passing the
    // cut and the next frame seeking it back. Keep the phase of the new lap.
    if (loop && time >= loop.end) time = loop.start + ((time - loop.end) % (loop.end - loop.start));
    const seq = ++playSeq;
    running = true;
    held = time;
    stopBuffer();
    const context = getContext();
    if (turnedDown() && !buffer) {
      waiting = true;
      audio.pause();
      return events.waiting();
    }
    if (buffer && context && context.state !== 'closed' && fromMemory()) {
      try {
        const ended = () => {
          if (active !== source) return;
          quiet();
          running = false;
          held = 0;
          events.ended();
        };
        release ??= playThroughSilent();
        const began = context.currentTime;
        if (rate === 1) exact = startBuffer(context, buffer, time, loop, level, ended);
        const source: Sound = exact ?? startStretched(context, buffer, time, rate, level, ended);
        active = source;
        cancelArm();
        armed = false;
        playAnchor = null;
        audio.pause();
        const started = () => {
          if (active !== source || listening) return;
          // Listen only after the initial wake. A phone interruption then acts like Pause.
          listening = context;
          context.addEventListener('statechange', interrupted);
          if (context.state !== 'running') return interrupted();
          if (exact) return events.playing();
          // Its place is read as the element's is, so it must be moving when that begins.
          look = setInterval(() => {
            if (source.time() === time) return;
            clearInterval(look);
            events.playing();
            beat = setInterval(events.beat, BEAT_MS);
          }, LOOK_MS);
        };
        // A browser can leave resume() pending indefinitely, or say it is running when it isn't.
        // Only the still-current source may fall back, never one replaced by a seek, pause or
        // another song.
        const fallback = () => {
          if (active !== source || context.currentTime !== began) return;
          if (!turnedDown()) {
            asleep = { context, since: began };
            return playAt(time);
          }
          quiet();
          running = false;
          events.blocked();
        };
        wakeTimer = setTimeout(fallback, WAKE_LIMIT);
        if (context.state === 'running') started();
        else {
          events.waiting();
          void context.resume().then(started, fallback);
        }
        return;
      } catch {
        stopBuffer();
        buffer = null;
        fix();
      }
    }
    quiet();
    // With no Web Audio at all, its own volume is all there is.
    if (turnedDown()) fix();
    audio.muted = !level;
    audio.volume = level;
    if (Math.abs(audio.currentTime - time) > 0.001) seekElement(time);
    audio.preload = 'auto';
    playAnchor = time;
    elementStarted = performance.now();
    audio.play().catch((error: unknown) => {
      if (seq !== playSeq || gone.signal.aborted) return;
      playAnchor = null;
      if (error instanceof Error && error.name === 'AbortError') return;
      running = false;
      if (error instanceof Error && error.name === 'NotAllowedError') events.blocked();
      else events.failed({ message: UNREADABLE, retry: false });
    });
  }
  function time() {
    return (
      exact?.read(performance.now()) ??
      active?.time() ??
      (running && !waiting ? audio.currentTime : held)
    );
  }
  return {
    play: () => playAt(held),
    pause() {
      held = time();
      running = false;
      playSeq++;
      quiet();
      cancelArm();
      playAnchor = null;
      armed = false;
      audio.pause();
    },
    seek(to) {
      held = to;
      // A new level can mean that something else should play it from here on.
      if (running && (active || waiting || fromMemory())) playAt(to);
      else if (running || !buffer || rate !== 1) seekElement(to);
    },
    setRate(next) {
      if (next === rate) return;
      const at = time();
      // A rate change on a playing element can make WebKit undo a subsequent
      // Pause. Change it while paused, even between two element playback rates.
      if (running) {
        events.waiting();
        cancelArm();
        armed = false;
        audio.pause();
      }
      rate = next;
      audio.playbackRate = rate;
      audio.preservesPitch = true;
      if (running) playAt(at);
      else if (rate !== 1 && buffer) seekElement(held);
    },
    setLevel(next) {
      level = next;
      active?.setLevel(next);
      // Turned down on a phone, the element stays as it is until memory takes over: a mute that is
      // taken off must not let it out at full volume.
      if (turnedDown()) {
        if (running && !active && fromMemory()) playAt(time());
        return;
      }
      audio.muted = !next;
      audio.volume = next;
      if (waiting) playAt(held);
    },
    setLoop(next) {
      loop = next;
      if (exact) exact.setLoop(next);
      else if (running && next) {
        if (time() >= next.end) loop = null;
        else if (buffer && rate === 1) playAt(time());
      }
      // The section can already have ended on the render thread while its last
      // beat is still coming through the speakers. Never promise a missed turn.
      if (exact && !exact.progress().loop) loop = null;
      return !!loop;
    },
    buffered: () => exact,
    time,
    destroy() {
      playSeq++;
      running = false;
      quiet();
      buffer = null;
      cancelArm();
      gone.abort();
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
    },
  };
}
