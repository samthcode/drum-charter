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
