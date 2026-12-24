import type { EngineEvents, MediaEngine } from './player';
import { youTubeFailure } from './youtube';

/* The few parts of https://developers.google.com/youtube/iframe_api_reference used here. */
type YTPlayer = {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  cueVideoById: (video: { videoId: string; startSeconds?: number }) => void;
  setPlaybackRate: (rate: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  destroy: () => void;
};
type YTEvent = { data: number; target: YTPlayer };
type YTApi = {
  Player: new (
    host: HTMLElement,
    options: {
      videoId: string;
      width: string;
      height: string;
      playerVars: Record<string, string | number>;
      events: Record<string, (event: YTEvent) => void>;
    },
  ) => YTPlayer;
};
type YTWindow = Window & { YT?: Partial<YTApi>; onYouTubeIframeAPIReady?: () => void };

const API = 'https://www.youtube.com/iframe_api';
const LOAD_LIMIT = 12_000;
/** How long a press of Play may go unanswered before the video needs one of its own. */
const START_LIMIT = 4000;
const BEAT = 250;
const STATE = { unstarted: -1, ended: 0, playing: 1, paused: 2, buffering: 3 };

let api: Promise<YTApi> | undefined;

/** YouTube's script, fetched the first time a video is opened and never before. */
function loadApi(): Promise<YTApi> {
  const page = window as YTWindow;
  if (page.YT?.Player) return Promise.resolve(page.YT as YTApi);
  api ??= new Promise<YTApi>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      // The next try starts afresh.
      api = undefined;
      reject(new Error('YouTube did not load.'));
    };
    const timer = setTimeout(fail, LOAD_LIMIT);
    const before = page.onYouTubeIframeAPIReady;
    page.onYouTubeIframeAPIReady = () => {
      before?.();
      clearTimeout(timer);
      resolve(page.YT as YTApi);
    };
    script.src = API;
    script.async = true;
    script.onerror = fail;
    document.head.append(script);
  });
  return api;
}

const unreachable = () =>
  navigator.onLine === false
    ? 'You’re offline, and YouTube needs a connection.'
    : 'YouTube couldn’t be reached.';

/** YouTube's own player, inside `host`. It is always shown, as its terms ask. */
export function createYouTubeEngine(
  host: HTMLElement,
  videoId: string,
  title: string,
  events: EngineEvents,
): MediaEngine {
  let player: YTPlayer | null = null;
  let gone = false;
  /** Until it has been played, moving it would start it, so it is cued again instead. */
  let begun = false;
  let cued = 0;
  let asked = false;
  let starting: ReturnType<typeof setTimeout> | undefined;
  const awaitStart = () => {
    clearTimeout(starting);
    starting = setTimeout(() => !gone && !begun && events.blocked(), START_LIMIT);
  };
  const beat = setInterval(() => begun && events.beat(), BEAT);

  // The API replaces the element it is given, which React must not find missing.
  const slot = document.createElement('div');
  host.replaceChildren(slot);

  loadApi().then(
    ({ Player }) => {
      if (gone) return;
      player = new Player(slot, {
        videoId,
        width: '100%',
        height: '100%',
        playerVars: { playsinline: 1, rel: 0, origin: window.location.origin },
        events: {
          onReady({ target }) {
            if (gone) return;
            const frame = host.querySelector('iframe');
            if (frame) frame.title = title;
            events.ready(target.getDuration());
          },
          onStateChange({ data, target }) {
            if (gone) return;
            if (data === STATE.playing) {
              begun = true;
              clearTimeout(starting);
              // Its length is often not known before now.
              events.ready(target.getDuration());
              events.playing();
            } else if (data === STATE.buffering) {
              clearTimeout(starting);
              events.waiting();
            } else if (data === STATE.unstarted) {
              // A phone that refuses to start it goes back here without a word.
              if (asked && !begun) awaitStart();
            } else if (data === STATE.paused) events.paused();
            else if (data === STATE.ended) events.ended();
          },
          onError({ data }) {
            if (!gone) events.failed({ message: youTubeFailure(data), retry: data === 5 });
          },
        },
      });
    },
    () => {
      if (!gone) events.failed({ message: unreachable(), retry: true });
    },
  );

  return {
    play() {
      asked = true;
      if (!begun) awaitStart();
      player?.playVideo();
    },
    pause() {
      asked = false;
      clearTimeout(starting);
      player?.pauseVideo();
    },
    seek(time) {
      if (begun) player?.seekTo(time, true);
      else {
        cued = time;
        player?.cueVideoById({ videoId, startSeconds: time });
      }
    },
    setRate: (rate) => player?.setPlaybackRate(rate),
    time: () => (begun ? (player?.getCurrentTime() ?? 0) : cued),
    destroy() {
      gone = true;
      clearInterval(beat);
      clearTimeout(starting);
      player?.destroy();
      host.replaceChildren();
    },
  };
}
