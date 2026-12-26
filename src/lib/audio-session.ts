let holders = 0;

/**
 * Sound with an iPhone's silent switch on, as music does, until the function this returns is
 * called. More than one thing can be playing, so the last to stop lets go.
 */
export function playThroughSilent(): () => void {
  const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
  if (!session) return () => {};
  holders++;
  session.type = 'playback';
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    if (!--holders) session.type = 'auto';
  };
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

/** How long a context may take to get going before it is doubted. */
const START_LIMIT = 1500;
const contexts = new Set<AudioContext>();
/** Contexts that may never sound again, and what their clocks said when that was noticed. */
const doubted = new WeakMap<AudioContext, number>();
const doubt = (context: AudioContext) => doubted.set(context, context.currentTime);

/** It is only known to work once its clock has moved. */
function works(context: AudioContext) {
  const then = doubted.get(context);
  if (then === undefined) return true;
  if (context.state !== 'running' || context.currentTime === then) return false;
  doubted.delete(context);
  return true;
}

/**
 * Wake an audio context, or make the first one. Call it inside a tap, as phones ask.
 *
 * After a while in another app, an iPhone can leave a page's contexts dead: interrupted for good, or
 * said to be running with their clocks stopped (https://bugs.webkit.org/show_bug.cgi?id=273511).
 * Only a new one, made in a tap, brings the sound back. So this may return another context than it
 * was given, with the old one closed, and whatever played through that has to be made again.
 */
export function wakeContext(
  current: AudioContext | null,
  options?: AudioContextOptions,
): AudioContext | null {
  const phone = volumeIsFixed();
  let context = current;
  if (context && phone && !works(context)) {
    contexts.delete(context);
    void context.close().catch(() => undefined);
    context = null;
  }
  if (!context) {
    const Context =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Context) return null;
    context = new Context(options);
    if (phone) {
      document.addEventListener('visibilitychange', doubtAll);
      contexts.add(context);
    }
  }
  if (context.state !== 'running') {
    void context.resume().catch(() => undefined);
    const woken = context;
    const from = woken.currentTime;
    if (phone)
      window.setTimeout(() => {
        if (woken.currentTime === from) doubt(woken);
      }, START_LIMIT);
  }
  return context;
}
function doubtAll() {
  if (document.hidden) return;
  for (const context of contexts)
    if (context.state === 'closed') contexts.delete(context);
    else doubt(context);
}
