import type { EngineEvents, MediaEngine } from './player';

export const UNREADABLE = 'This browser can’t play that file. MP3, M4A and WAV work everywhere.';

const TRIES = 4;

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

let fixed: boolean | undefined;
/** Whether the phone's own buttons are the only volume there is, as on an iPhone. There a sound can
 * still be muted. */
export function volumeIsFixed(): boolean {
  if (fixed === undefined) {
    // Setting a volume and reading it back proves nothing: Safari only puts it back a moment later.
    try {
      fixed = document.createElement('audio').matches(':volume-locked');
    } catch {
      // Only Safari knows the selector.
      fixed = false;
    }
  }
  return fixed;
}

/** Turns a sound down through Web Audio, where its own volume cannot be set. The sound goes nowhere
 * else from then on, so it is left alone until it has to be turned down. Phones only let audio start
 * from a tap, and the end of a drag comes too late or may not count as one: `wake` gets it started
 * ahead of time. */
function createFader(audio: HTMLAudioElement, signal: AbortSignal) {
  let context: AudioContext | null = null;
  let gain: GainNode | null = null;
  let level = 1;
  const route = () => {
    if (gain || !context || signal.aborted || !level || level === 1) return;
    // Until it is running it would silence what is playing.
    if (!audio.paused && context.state !== 'running') return;
    gain = context.createGain();
    gain.gain.value = level;
    context.createMediaElementSource(audio).connect(gain).connect(context.destination);
  };
  const wake = () => {
    if (signal.aborted) return;
    if (!context) {
      context = new AudioContext();
      context.addEventListener('statechange', route, { signal });
    }
    if (context.state !== 'running') void context.resume().catch(() => undefined);
    route();
  };
  const listen = () => {
    for (const type of ['pointerup', 'keydown'])
      window.addEventListener(type, wake, { signal, capture: true });
  };
  signal.addEventListener('abort', () => void context?.close().catch(() => undefined));
  return {
    set(next: number) {
      if (next && next !== 1 && !gain) listen();
      level = next;
      if (gain && context) gain.gain.setTargetAtTime(next, context.currentTime, 0.015);
      else route();
    },
    wake,
    /** Playing at full volume needs none of this. */
    play: () => context && wake(),
  };
}

/** A file on this device, played by an audio element of its own at its own pitch. */
export function createAudioEngine(blob: Blob, events: EngineEvents): MediaEngine {
  const audio = new Audio();
  const url = URL.createObjectURL(blob);
  const gone = new AbortController();
  const on = (type: string, handle: () => void) =>
    audio.addEventListener(type, handle, { signal: gone.signal });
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

  // Open with `metadata` so WebKit/GStreamer finishes typefind cleanly, then upgrade to `auto`
  // once metadata is known so local blob audio pre-buffers and seeks stay warm ahead of Play.
  audio.preload = 'metadata';
  audio.preservesPitch = true;
  on('loadedmetadata', () => {
    audio.preload = 'auto';
    events.ready(audio.duration);
  });
  on('durationchange', () => events.ready(audio.duration));
  on('playing', waitForAudioStart);
  on('waiting', () => {
    cancelArm();
    armed = false;
    if (!audio.paused) events.waiting();
  });
  // The end pauses it too, and a pause already undone is old news.
  on('pause', () => {
    if (!audio.paused) return;
    cancelArm();
    playAnchor = null;
    armed = false;
    if (!audio.ended) events.paused();
  });
  on('ended', () => {
    cancelArm();
    playAnchor = null;
    armed = false;
    events.ended();
  });
  on('timeupdate', () => {
    if (armAnchor !== null) {
      if (audio.seeking || audio.currentTime < armAnchor) armAnchor = audio.currentTime;
      else if (audio.currentTime > armAnchor + 0.001) confirmPlaying();
    }
    events.beat();
  });
  openSound(audio, url, {
    signal: gone.signal,
    onError: () => events.failed({ message: UNREADABLE, retry: false }),
  });
  const fader = volumeIsFixed() ? createFader(audio, gone.signal) : null;
  return {
    play() {
      const seq = ++playSeq;
      audio.preload = 'auto';
      fader?.play();
      playAnchor = audio.currentTime;
      audio.play().catch((error: unknown) => {
        if (seq !== playSeq || gone.signal.aborted) return;
        playAnchor = null;
        const name = error instanceof Error ? error.name : '';
        // AbortError is a pause that overtook the play.
        if (name === 'NotAllowedError') events.blocked();
      });
    },
    pause() {
      playSeq++;
      cancelArm();
      playAnchor = null;
      armed = false;
      audio.pause();
    },
    seek(time) {
      if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) audio.preload = 'auto';
      if (playAnchor !== null) playAnchor = time;
      audio.currentTime = time;
      if (armAnchor !== null) {
        armAnchor = time;
        armDeadline = performance.now() + 450;
        scheduleArmPoll();
      }
    },
    setRate(rate) {
      audio.playbackRate = rate;
      audio.preservesPitch = true;
    },
    setLevel(level) {
      audio.muted = !level;
      if (fader) fader.set(level);
      else audio.volume = level;
    },
    readyLevel: fader?.wake,
    time: () => audio.currentTime,
    destroy() {
      playSeq++;
      cancelArm();
      playAnchor = null;
      armed = false;
      gone.abort();
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
    },
  };
}
