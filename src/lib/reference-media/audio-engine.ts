import { createPhoneEngine } from './phone-engine';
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

/** A file on this device, played by an audio element of its own at its own pitch. */
function createElementEngine(blob: Blob, events: EngineEvents): MediaEngine {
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
  return {
    play() {
      const seq = ++playSeq;
      audio.preload = 'auto';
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
      audio.volume = level;
    },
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

/** A file on this device, at any level. */
export const createAudioEngine = (blob: Blob, events: EngineEvents): MediaEngine =>
  volumeIsFixed()
    ? createPhoneEngine(blob, events, createElementEngine)
    : createElementEngine(blob, events);
