import { playThroughSilent, wakeContext } from '../audio-session';
import { createDecodedSound, type DecodedSound } from './decoded-sound';
import type { EngineEvents, MediaEngine } from './player';

/** Decoded, ten minutes of stereo take about 220 MB, so a longer recording is never turned down. */
const LONGEST = 10 * 60;
/** How long a phone may take to start Web Audio before it is taken as a no. */
const WAKE_LIMIT = 2000;
/** How long decoding may take before it is given up. */
const DECODE_LIMIT = 30_000;
const BEAT = 250;
/** How often to look for the sound having started. */
const LOOK = 10;

/**
 * A file on an iPhone, where only Web Audio can turn a sound down. Sending the audio element
 * itself through there is no use: Safari plays what it had buffered after every seek, and then
 * falls behind (https://bugs.webkit.org/show_bug.cgi?id=294248). So the element plays until the
 * level first changes, and from then on the decoded file does, from the same place.
 */
export function createPhoneEngine(
  blob: Blob,
  events: EngineEvents,
  createElement: (blob: Blob, events: EngineEvents) => MediaEngine,
): MediaEngine {
  const gone = new AbortController();
  const { signal } = gone;
  let context: AudioContext | null = null;
  let buffer: AudioBuffer | null = null;
  let decoding = false;
  let duration: number | null = null;
  let fixed = false;
  let sound: DecodedSound | null = null;
  let level = 1;
  let rate = 1;
  /** Asked to play. */
  let wanted = false;
  let elementPlaying = false;
  /** Where it was last sent or left. */
  let place = 0;
  let release: (() => void) | null = null;
  let beat = 0;
  let limit = 0;
  let look = 0;

  /** The element's own news, until the decoded file takes over from it. */
  const heard = <A extends unknown[]>(tell: (...args: A) => void) => {
    return (...args: A) => {
      if (!sound) tell(...args);
    };
  };
  const stopped = (tell: () => void) =>
    heard(() => {
      wanted = elementPlaying = false;
      place = element.time();
      tell();
    });
  const element: MediaEngine = createElement(blob, {
    ...events,
    ready: heard((length) => {
      duration = length;
      events.ready(length);
      prepare();
    }),
    playing: heard(events.playing),
    waiting: heard(events.waiting),
    paused: stopped(events.paused),
    ended: stopped(events.ended),
    blocked: stopped(events.blocked),
    failed: heard(events.failed),
    beat: heard(events.beat),
  });

  const turnedDown = () => level > 0 && level < 1 && !fixed;

  /** Phones only start Web Audio from a tap. The end of a drag comes too late or may not count as
   * one, so every tap is taken. */
  function wake() {
    if (signal.aborted) return;
    try {
      const woken = wakeContext(context);
      if (!woken) return fix();
      if (woken === context) return;
      context = woken;
      woken.addEventListener('statechange', () => woken === context && changed(), { signal });
      if (sound) lay(sound.time());
    } catch {
      fix();
    }
  }
  /** Put the decoded file in place, to play from there. */
  function lay(at: number) {
    sound?.stop();
    sound = createDecodedSound(context!, buffer!, () => {
      wanted = false;
      rest();
      events.ended();
    });
    sound.setLevel(level, false);
    sound.setRate(rate);
    sound.seek(at);
  }
  /** Decode it, which takes a phone a second or so. */
  function prepare() {
    // Its length comes first, as a long one is not worth the memory.
    if (decoding || fixed || signal.aborted || duration === null) return;
    if (duration > LONGEST) return fix();
    if (!context) {
      if (!turnedDown()) return;
      wake();
    }
    if (!context) return;
    decoding = true;
    const decoder = context;
    const giveUp = window.setTimeout(fix, DECODE_LIMIT);
    blob
      .arrayBuffer()
      .then((bytes) => decoder.decodeAudioData(bytes))
      .then(
        (decoded) => {
          if (signal.aborted) return;
          buffer = decoded;
          takeOver();
        },
        () => !signal.aborted && fix(),
      )
      .finally(() => window.clearTimeout(giveUp));
  }
  /** It stays with the element, at the phone's own volume. */
  function fix() {
    if (fixed || sound || signal.aborted) return;
    fixed = true;
    events.levelFixed();
    element.setLevel(level && 1);
    if (wanted && !elementPlaying) playElement();
  }
  function playElement() {
    elementPlaying = true;
    element.play();
  }
  function takeOver() {
    if (sound || !buffer || !context || !turnedDown()) return;
    // Until Web Audio is running it would only go quiet.
    if (elementPlaying && context.state !== 'running') return;
    lay(elementPlaying ? element.time() : place);
    element.destroy();
    elementPlaying = false;
    if (wanted) start();
  }
  function changed() {
    takeOver();
    if (!sound || !context) return;
    if (context.state === 'running') {
      if (wanted && !sound.playing()) start();
    } else if (sound.playing()) {
      // A call, Siri or another app took the speaker.
      halt();
      events.paused();
    }
  }
  function start() {
    if (!sound || !context) return;
    window.clearTimeout(limit);
    limit = window.setTimeout(() => {
      halt();
      events.blocked();
    }, WAKE_LIMIT);
    if (context.state !== 'running') return;
    release ??= playThroughSilent();
    const from = sound.time();
    sound.play();
    window.clearInterval(beat);
    beat = window.setInterval(events.beat, BEAT);
    // The speaker can take a moment to wake after it says it is running, and the click must not
    // set off before it.
    window.clearInterval(look);
    look = window.setInterval(() => {
      if (!sound || sound.time() === from) return;
      window.clearInterval(look);
      window.clearTimeout(limit);
      events.playing();
    }, LOOK);
  }
  function rest() {
    window.clearTimeout(limit);
    window.clearInterval(beat);
    window.clearInterval(look);
    release?.();
    release = null;
  }
  function halt() {
    wanted = false;
    rest();
    sound?.stop();
  }

  for (const type of ['pointerup', 'keydown'])
    window.addEventListener(type, () => turnedDown() && wake(), { signal, capture: true });

  return {
    play() {
      wanted = true;
      if (sound || turnedDown()) wake();
      if (sound) start();
      // Turned down and not decoded yet, it waits rather than start at full volume.
      else if (turnedDown()) {
        prepare();
        takeOver();
      } else playElement();
    },
    pause() {
      if (!sound) {
        if (elementPlaying) place = element.time();
        elementPlaying = false;
        element.pause();
      }
      halt();
    },
    seek(time) {
      place = time;
      if (sound) sound.seek(time);
      else element.seek(time);
    },
    setRate(next) {
      rate = next;
      if (sound) sound.setRate(next);
      else element.setRate(next);
    },
    setLevel(next) {
      level = next;
      if (sound) return sound.setLevel(next);
      // On its way to a level the element can't play at, it stays as it is: a mute that is taken
      // off must not let it out at full volume.
      if (!turnedDown()) element.setLevel(next && 1);
      prepare();
      takeOver();
      // It was waiting to be decoded, and no longer needs to be.
      if (!sound && wanted && !elementPlaying && !turnedDown()) playElement();
    },
    readyLevel() {
      wake();
      prepare();
    },
    time: () => (sound ?? element).time(),
    destroy() {
      gone.abort();
      halt();
      if (!sound) element.destroy();
      buffer = null;
      void context?.close().catch(() => undefined);
    },
  };
}
