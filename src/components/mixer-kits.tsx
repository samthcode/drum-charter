'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { sourceOf } from '@/lib/playback/kits';
import { isPart, type Mix } from '@/lib/playback/mix';
import { saveKit } from '@/lib/playback/offline';
import type { Voice } from '@/lib/playback/performance';
import {
  KIT_IDS,
  KIT_NAMES,
  PART_NAMES,
  PARTS,
  type KitId,
  type Part,
  type Strip,
} from '@/lib/playback/settings';
import { ChoiceDrawer } from './choice-drawer';
import styles from './mixer.module.css';
import { usePreferences } from './preferences';
import { useToast } from './toast';
import type { MixControl } from './use-mix';

/** The drum that shows whether two kits really differ in a part. */
const LEAD: Record<Part, Voice> = {
  kick: 'kick',
  snare: 'snare',
  hat: 'hat',
  toms: 'high',
  ride: 'ride',
  cymbals: 'crash',
  cowbell: 'cowbell',
};
/** One line under a strip. */
const shortName = (kit: KitId) => (kit === 'machine' ? 'Machine' : KIT_NAMES[kit]);
const soundOf = (kit: KitId, part: Part) => sourceOf(kit, LEAD[part], 'hit')?.id;
/** The other kits with a sound of their own for a part, so no choice does nothing. */
function othersFor(part: Part, kit: KitId): KitId[] {
  const seen = new Set([soundOf(kit, part)]);
  return KIT_IDS.filter((other) => {
    const id = soundOf(other, part);
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
/** The one kit that all of these drums sound like, if there is one. */
export const kitThroughout = (
  { kit, parts }: Pick<Mix, 'kit' | 'parts'>,
  among: readonly Part[] = PARTS,
) =>
  [kit, ...KIT_IDS].find((all) =>
    among.every((part) => soundOf(parts[part] ?? kit, part) === soundOf(all, part)),
  );

/** The last offer, which another page may have made. */
let offered = 0;
/** Offers to take back a kit chosen for every drum in the defaults. */
export function useKitUndo() {
  const { updatePrefs } = usePreferences();
  const { showToast, dismissToast } = useToast();
  return {
    offer(kit: KitId, before: Pick<Mix, 'kit' | 'parts'>) {
      offered = showToast(`All drums: ${KIT_NAMES[kit]}`, {
        action: {
          label: 'Undo',
          // Only the kits go back, and only if none has been chosen since, here or on another page.
          onClick: () =>
            updatePrefs(({ playback }) =>
              playback.kit === kit && !Object.keys(playback.parts).length
                ? { playback: { ...playback, kit: before.kit, parts: before.parts } }
                : {},
            ),
        },
      });
    },
    withdraw: () => dismissToast(offered),
  };
}

/** Chooses where the drums in a mix come from, all at once or one by one. */
export function useMixerKits({
  control,
  parts = PARTS,
  onAll,
  onOne,
}: {
  control: MixControl;
  /** The drums that are shown. */
  parts?: readonly Part[];
  /** Every drum has just changed to a kit, from what they were. */
  onAll?: (kit: KitId, before: Mix) => void;
  onOne?: () => void;
}) {
  const { mix, change, now } = control;
  const [choosing, setChoosing] = useState<Part | 'all' | null>(null);
  const throughout = kitThroughout(mix, parts);
  /** What each drum is compared with. Drums changed one by one can come to share another kit. */
  const main = throughout ?? mix.kit;
  const ownKit = (part: Part) => {
    const kit = mix.parts[part] ?? mix.kit;
    return soundOf(kit, part) !== soundOf(main, part) ? kit : undefined;
  };
  function choose(kits: Pick<Mix, 'kit' | 'parts'>) {
    change({ ...now(), ...kits });
    // Kept on the device at once, so it is there with no signal.
    void saveKit(kits).catch(() => undefined);
  }
  function chooseAll(kit: KitId) {
    const before = now();
    if (kit === before.kit && !Object.keys(before.parts).length) return;
    choose({ kit, parts: {} });
    onAll?.(kit, before);
  }
  function chooseOne(part: Part, choice: KitId | 'same') {
    if (choice === (ownKit(part) ?? 'same')) return;
    onOne?.();
    const before = now();
    const from = Object.fromEntries(
      PARTS.map((other) => [other, before.parts[other] ?? before.kit]),
    ) as Record<Part, KitId>;
    from[part] = choice === 'same' ? main : choice;
    // A kit they now share becomes the kit, and any drum that is not shown keeps its own.
    const kit = kitThroughout({ kit: main, parts: from }, parts) ?? main;
    const own = PARTS.filter((other) => soundOf(from[other], other) !== soundOf(kit, other));
    choose({ kit, parts: Object.fromEntries(own.map((other) => [other, from[other]])) });
  }
  const name = throughout ? KIT_NAMES[throughout] : 'Mixed kits';
  return {
    /** For the button that changes every drum. */
    all: {
      name,
      'aria-label': `Kit for every drum, ${name}. Change`,
      onClick: () => setChoosing('all'),
    },
    /** For under the strip of a drum. */
    under: (strip: Strip) =>
      isPart(strip) && (
        <button
          type="button"
          className={styles.from}
          data-own={ownKit(strip) ? true : undefined}
          aria-haspopup="dialog"
          aria-label={`${PART_NAMES[strip]} from ${KIT_NAMES[ownKit(strip) ?? main]}. Change`}
          onClick={() => setChoosing(strip)}
        >
          <span>{shortName(ownKit(strip) ?? main)}</span>
          <ChevronDown size={12} aria-hidden="true" />
        </button>
      ),
    drawer:
      choosing === 'all' ? (
        <ChoiceDrawer<KitId | ''>
          title="Every drum"
          groupLabel="Kit for every drum"
          value={throughout ?? ''}
          options={KIT_IDS.map((kit) => ({ value: kit, label: KIT_NAMES[kit] }))}
          onSelect={(kit) => kit && chooseAll(kit)}
          onClose={() => setChoosing(null)}
        />
      ) : (
        choosing && (
          <ChoiceDrawer<KitId | 'same'>
            title={PART_NAMES[choosing]}
            groupLabel={`Kit for ${PART_NAMES[choosing]}`}
            value={ownKit(choosing) ?? 'same'}
            options={[
              { value: 'same', label: `Same as the kit (${KIT_NAMES[main]})` },
              ...othersFor(choosing, main).map((kit) => ({
                value: kit,
                label: KIT_NAMES[kit],
              })),
            ]}
            onSelect={(kit) => chooseOne(choosing, kit)}
            onClose={() => setChoosing(null)}
          />
        )
      ),
  };
}
