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

/** A file on this device, played by an audio element of its own at its own pitch. */
export function createAudioEngine(blob: Blob, events: EngineEvents): MediaEngine {
  const audio = new Audio();
  const url = URL.createObjectURL(blob);
  const gone = new AbortController();
  const on = (type: string, handle: () => void) =>
    audio.addEventListener(type, handle, { signal: gone.signal });
  audio.preload = 'metadata';
  audio.preservesPitch = true;
  on('loadedmetadata', () => events.ready(audio.duration));
  on('durationchange', () => events.ready(audio.duration));
  on('playing', () => events.playing());
  on('waiting', () => !audio.paused && events.waiting());
  // The end pauses it too, and a pause already undone is old news.
  on('pause', () => audio.paused && !audio.ended && events.paused());
  on('ended', () => events.ended());
  on('timeupdate', () => events.beat());
  openSound(audio, url, {
    signal: gone.signal,
    onError: () => events.failed({ message: UNREADABLE, retry: false }),
  });
  return {
    play() {
      audio.play().catch((error: unknown) => {
        const name = error instanceof Error ? error.name : '';
        // AbortError is a pause that overtook the play.
        if (name === 'NotAllowedError' && !gone.signal.aborted) events.blocked();
      });
    },
    pause: () => audio.pause(),
    seek(time) {
      audio.currentTime = time;
    },
    setRate(rate) {
      audio.playbackRate = rate;
      audio.preservesPitch = true;
    },
    time: () => audio.currentTime,
    destroy() {
      gone.abort();
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
    },
  };
}
