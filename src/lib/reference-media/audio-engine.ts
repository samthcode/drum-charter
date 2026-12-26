import { prepareBuffer, startBuffer, type BufferPlayback } from './buffer-playback';
import type { Range } from './sync';
import type { EngineEvents, MediaEngine } from './player';

export const UNREADABLE = 'This browser can’t play that file. MP3, M4A and WAV work everywhere.';

const TRIES = 4;
// WebKit can replay a pending start or seek after a quick Pause.
const RESTART_WINDOW_MS = 250;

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

/** Play locally at full speed from memory when possible, keeping the element for slow practice. */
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
  let active: BufferPlayback | null = null;
  let wakeTimer: ReturnType<typeof setTimeout> | undefined;
  let loop: Range | null = null;
  let rate = 1;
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

  // Keep the element ready for immediate cold starts, large files and pitch-preserving slow
  // practice. Never interrupt a take just because decoding has finished in the background.
  void prepareBuffer(blob, duration, gone.signal).then((decoded) => {
    if (!decoded || gone.signal.aborted) return;
    buffer = decoded;
    if (!running) events.ready(decoded.duration);
    else if (loop && rate === 1 && !active) playAt(audio.currentTime);
  });
  const reportDuration = () => {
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
    if (!running && buffer && rate === 1 && getContext()) return playAt(held);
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
    if (!audio.paused || active || !running) return;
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
  function interrupted() {
    if (listening && listening.state !== 'running') events.interrupted();
  }
  function stopBuffer() {
    listening?.removeEventListener('statechange', interrupted);
    listening = null;
    clearTimeout(wakeTimer);
    active?.stop();
    active = null;
  }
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
    if (buffer && rate === 1 && context && context.state !== 'closed') {
      try {
        const source = startBuffer(context, buffer, time, loop, () => {
          if (active !== source) return;
          stopBuffer();
          running = false;
          held = 0;
          events.ended();
        });
        active = source;
        cancelArm();
        armed = false;
        playAnchor = null;
        audio.pause();
        const started = () => {
          if (active !== source) return;
          clearTimeout(wakeTimer);
          // Listen only after the initial wake. A phone interruption then acts like Pause.
          listening = context;
          context.addEventListener('statechange', interrupted);
          if (context.state === 'running') events.playing();
          else interrupted();
        };
        if (context.state === 'running') started();
        else {
          events.waiting();
          // A browser can leave resume() pending indefinitely. Only the still-current
          // source may fall back, never one replaced by a seek, pause or another song.
          const fallback = () => {
            if (active !== source) return;
            buffer = null;
            playAt(time);
          };
          wakeTimer = setTimeout(fallback, 1000);
          void context.resume().then(started, fallback);
        }
        return;
      } catch {
        stopBuffer();
        buffer = null;
      }
    }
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
  const time = () => active?.read(performance.now()) ?? (running ? audio.currentTime : held);
  return {
    play: () => playAt(held),
    pause() {
      held = time();
      running = false;
      playSeq++;
      stopBuffer();
      cancelArm();
      playAnchor = null;
      armed = false;
      audio.pause();
    },
    seek(to) {
      held = to;
      if (running && buffer && rate === 1 && getContext()) playAt(to);
      else if (running || !buffer || rate !== 1) seekElement(to);
    },
    setRate(next) {
      if (next === rate) return;
      const at = time();
      // A rate change on a playing element can make WebKit undo a subsequent
      // Pause. Change it while paused, even between two slow speeds.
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
    setLoop(next) {
      loop = next;
      if (active) active.setLoop(next);
      else if (running && next) {
        if (audio.currentTime >= next.end) loop = null;
        else if (buffer && rate === 1) playAt(audio.currentTime);
      }
      // The section can already have ended on the render thread while its last
      // beat is still coming through the speakers. Never promise a missed turn.
      if (active && !active.progress().loop) loop = null;
      return !!loop;
    },
    buffered: () => active,
    time,
    destroy() {
      playSeq++;
      stopBuffer();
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
