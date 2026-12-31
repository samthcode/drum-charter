import type { EngineEvents, MediaEngine } from './player';
import { youTubeFailure } from './youtube';

/* The few parts of https://developers.google.com/youtube/iframe_api_reference used here. */
type YTPlayer = {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  cueVideoById: (video: { videoId: string; startSeconds?: number }) => void;
  setPlaybackRate: (rate: number) => void;
  setVolume: (percent: number) => void;
  mute: () => void;
  unMute: () => void;
  getAvailablePlaybackRates: () => number[];
  getCurrentTime: () => number;
  getPlayerState: () => number;
  getDuration: () => number;
  destroy: () => void;
};
type YTEvent = { data: number; target: YTPlayer };
type YTApi = {
  Player: new (
    slot: HTMLElement,
    options: {
      host: string;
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
/** The second script, which the first one adds to the page. */
const API_REST = 'www-widgetapi-script';
/** Where the video itself comes from: YouTube's own address for players that set fewer cookies. */
const FRAME_HOST = 'https://www.youtube-nocookie.com';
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
    const before = page.onYouTubeIframeAPIReady;
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      // The next try starts afresh. Half loaded, the first script would think the second was on its
      // way and never add it again. YouTube declares `YT` with `var`, which can't be deleted.
      document.getElementById(API_REST)?.remove();
      if (!page.YT?.Player) page.YT = undefined;
      page.onYouTubeIframeAPIReady = before;
      api = undefined;
      reject(new Error('YouTube did not load.'));
    };
    const timer = setTimeout(fail, LOAD_LIMIT);
    page.onYouTubeIframeAPIReady = () => {
      before?.();
      clearTimeout(timer);
      resolve(page.YT as YTApi);
    };
    script.src = API;
    script.async = true;
    script.onerror = fail;
    script.onload = () => document.getElementById(API_REST)?.addEventListener('error', fail);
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
  let made: YTPlayer | null = null;
  /** The same, once it is ready. It has none of its controls before then. */
  let player: YTPlayer | null = null;
  let gone = false;
  /** Until it has been played, moving it would start it, so it is cued again instead. */
  let begun = false;
  let cued = 0;
  let previewAt = -Infinity;
  let previewTime: number | null = null;
  let asked = false;
  let rate = 1;
  let level = 1;
  /** YouTube remembers the last volume it had anywhere, so it is always told. */
  const applyLevel = () => {
    if (level) player?.unMute();
    else player?.mute();
    if (level) player?.setVolume(Math.round(level * 100));
  };
  let starting: ReturnType<typeof setTimeout> | undefined;
  let mountFrame = 0;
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
      const mount = () => {
        mountFrame = 0;
        if (gone) return;
        made = new Player(slot, {
          host: FRAME_HOST,
          videoId,
          width: '100%',
          height: '100%',
          playerVars: { playsinline: 1, rel: 0, origin: window.location.origin },
          events: {
            onReady({ target }) {
              if (gone) return;
              player = target;
              applyLevel();
              const frame = host.querySelector('iframe');
              if (frame) frame.title = title;
              events.ready(target.getDuration());
            },
            onStateChange({ data, target }) {
              if (gone) return;
              if (data === STATE.playing) {
                // Cueing it put its speed back.
                if (!begun && rate !== 1) target.setPlaybackRate(rate);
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
            onPlaybackRateChange({ data }) {
              if (gone || !begun) return;
              rate = data;
              events.rate(data);
            },
            onError({ data }) {
              if (!gone) events.failed({ message: youTubeFailure(data), retry: data === 5 });
            },
          },
        });
      };
      // Let the opening drawer paint its first frame before inserting the iframe.
      mountFrame = requestAnimationFrame(mount);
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
    // Let the chart paint every frame. Only ask for the latest video frame a few times a
    // second, without forcing a download. Release always seeks with allowSeekAhead.
    preview(time) {
      if (!begun || time === previewTime || performance.now() - previewAt < 120) return;
      previewAt = performance.now();
      previewTime = time;
      player?.seekTo(time, false);
    },
    seek(time) {
      previewTime = null;
      if (begun) player?.seekTo(time, true);
      else {
        cued = time;
        player?.cueVideoById({ videoId, startSeconds: time });
      }
    },
    rates: () => player?.getAvailablePlaybackRates?.() ?? [1],
    setRate(next) {
      rate = next;
      player?.setPlaybackRate(next);
    },
    setLevel(next) {
      level = next;
      applyLevel();
    },
    isPaused: () => player?.getPlayerState() === STATE.paused,
    hasEnded: () => player?.getPlayerState() === STATE.ended,
    time: () => (begun ? (player?.getCurrentTime() ?? 0) : cued),
    destroy() {
      gone = true;
      cancelAnimationFrame(mountFrame);
      clearInterval(beat);
      clearTimeout(starting);
      made?.destroy();
      host.replaceChildren();
    },
  };
}
