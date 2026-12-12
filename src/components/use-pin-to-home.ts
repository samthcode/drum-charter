'use client';

import { homePinnedSetlist } from '@/lib/home';
import { usePreferences } from './preferences';
import { useToast } from './toast';
import { useWorkspace } from './workspace';

/**
 * Pin to Home for Setlist options and the Setlists page. `pinnedId` is the setlist Home shows
 * in its pinned card; toggling it pins or unpins with an Undo toast.
 */
export function usePinToHome() {
  const { library } = useWorkspace();
  const { prefs, updatePrefs } = usePreferences();
  const { showToast } = useToast();
  const pinnedId = homePinnedSetlist(library.setlists, prefs)?.id ?? null;

  function togglePinned(id: string) {
    const unpin = pinnedId === id;
    const before = { homeOrder: prefs.homeOrder, pinnedSetlistId: prefs.pinnedSetlistId };
    updatePrefs(
      unpin
        ? { homeOrder: 'setlists-first', pinnedSetlistId: null }
        : { homeOrder: 'pinned-first', pinnedSetlistId: id },
    );
    showToast(unpin ? 'Unpinned from Home' : 'Pinned to Home', {
      action: { label: 'Undo', onClick: () => updatePrefs(before) },
    });
  }

  return { pinnedId, togglePinned };
}
