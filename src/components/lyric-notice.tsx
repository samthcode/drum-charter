'use client';

import { useRef, useState, type ReactNode } from 'react';
import { Check, EyeOff } from 'lucide-react';
import type { LyricUse } from '@/lib/render';
import { PillActionGroup, PillHeroButton } from './pill-dock';
import { usePreferences } from './preferences';
import { PillSheet, type PillSheetHandle } from './ui';

type Action = (omitLyrics: boolean) => void;

/**
 * The one-time note about lyric rights, before anything with lyrics leaves the app. Pass an
 * export or share through `gate` and render `sheet`: it runs at once when no lyrics go out or the
 * note has been accepted, and otherwise from the tap on the note's own button, so it may still
 * share or copy. Called with `omitLyrics`, the action must hand over a version made without them.
 */
export function useLyricNotice({
  mode,
  lyrics,
}: {
  mode: 'export' | 'share';
  /** What goes out now (`lyricUse`). */
  lyrics: LyricUse;
}): { gate: (action: Action) => void; open: boolean; sheet: ReactNode } {
  const { prefs, setPref } = usePreferences();
  const [waiting, setWaiting] = useState<{ action: Action } | null>(null);
  const handle = useRef<PillSheetHandle>(null);

  function gate(action: Action) {
    if (prefs.lyricsNoticeSeen || !lyrics.included) action(false);
    else setWaiting({ action });
  }
  // The sheet closes within the click, so the action still runs from the tap.
  const leave = (then: () => void) => handle.current?.close({ onAfterClose: then });

  const sheet = waiting && (
    <PillSheet
      sheetRef={handle}
      title="A quick note on lyrics"
      initialFocus=".pill-sheet-dismiss"
      closeLabel="Cancel"
      onClose={() => setWaiting(null)}
      actions={
        <PillActionGroup>
          {lyrics.omittable && (
            <PillHeroButton
              kind="secondary"
              icon={<EyeOff size={14} />}
              onClick={() => leave(() => waiting.action(true))}
            >
              Without lyrics
            </PillHeroButton>
          )}
          <PillHeroButton
            icon={<Check size={15} />}
            onClick={() =>
              leave(() => {
                setPref('lyricsNoticeSeen', true);
                waiting.action(false);
              })
            }
          >
            Continue
          </PillHeroButton>
        </PillActionGroup>
      }
    >
      <p>
        DrumCharter doesn’t license song lyrics — they stay on your device for personal use. Only
        print, export or share lyrics where you have permission.
        {lyrics.omittable ? ` You can always ${mode} a chart without lyrics.` : ''}
      </p>
    </PillSheet>
  );

  return { gate, open: waiting !== null, sheet };
}
