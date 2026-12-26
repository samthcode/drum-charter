'use client';

import { useRef, useState } from 'react';
import { ChevronDown, Play, RotateCcw, Square } from 'lucide-react';
import { DEMOS } from '@/lib/playback/demos';
import { sourceOf } from '@/lib/playback/kits';
import { flip, isPart, withMuted } from '@/lib/playback/mix';
import { saveKit } from '@/lib/playback/offline';
import type { Voice } from '@/lib/playback/performance';
import {
  KIT_IDS,
  KIT_NAMES,
  PART_NAMES,
  PARTS,
  STRIPS,
  type KitId,
  type Part,
  type PlaybackSettings,
} from '@/lib/playback/settings';
import { ChoiceDrawer } from './choice-drawer';
import { MixerConsole } from './mixer';
import { usePreferences } from './preferences';
import { PageLayout, RangeSetting, Segmented, SettingsGroup } from './settings-controls';
import styles from './settings-sounds.module.css';
import { useToast } from './toast';
import { DEFAULTS } from './use-mix';
import { meterPlayer, unmeterPlayer, useScorePlayer } from './use-score-player';

const METERS = { read: meterPlayer, close: unmeterPlayer };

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
const soundOf = (kit: KitId, part: Part) => sourceOf(kit, LEAD[part], 'hit')?.id;
/** The kits with their own sound for a part, so no choice does nothing. */
function kitsFor(part: Part): KitId[] {
  const seen = new Set<string>();
  return KIT_IDS.filter((kit) => {
    const id = soundOf(kit, part);
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** The one kit that every drum sounds like, if there is one. */
const kitThroughout = ({ kit, parts }: Pick<PlaybackSettings, 'kit' | 'parts'>) =>
  [kit, ...KIT_IDS].find((all) =>
    PARTS.every((part) => soundOf(parts[part] ?? kit, part) === soundOf(all, part)),
  );

/** The mix that songs and scores start with. */
export function MixerPage() {
  const { prefs, setPref, updatePrefs } = usePreferences();
  const { showToast, dismissToast } = useToast();
  const { playback, playClick } = prefs;
  const set = (patch: Partial<PlaybackSettings>) => setPref('playback', { ...playback, ...patch });
  const [demoId, setDemoId] = useState(DEMOS[0].id);
  const demo = DEMOS.find((d) => d.id === demoId)!;
  const player = useScorePlayer({
    owner: 'settings-mixer',
    sheet: demo.sheet,
    tempo: demo.tempo,
    mixOwner: DEFAULTS,
    trying: { click: playClick },
  });
  const { mixing, solo, setSolo, active } = player;
  const { mix, change, now } = mixing;
  const [choosing, setChoosing] = useState<Part | 'all' | null>(null);
  const throughout = kitThroughout(mix);
  const kitOf = (part: Part) => KIT_NAMES[mix.parts[part] ?? mix.kit];
  /** The offer to put every drum back, which goes once they have been changed again. */
  const offer = useRef(0);
  function chooseForAll(kit: KitId) {
    const { kit: oldKit, parts: oldParts } = now();
    if (kit === oldKit && !Object.keys(oldParts).length) return;
    change({ ...now(), kit, parts: {} });
    void saveKit({ kit }).catch(() => undefined);
    offer.current = showToast(`All drums: ${KIT_NAMES[kit]}`, {
      action: {
        label: 'Undo',
        // Only the kits go back, and only if none has been chosen since, here or on another page.
        onClick: () =>
          updatePrefs(({ playback }) =>
            playback.kit === kit && !Object.keys(playback.parts).length
              ? { playback: { ...playback, kit: oldKit, parts: oldParts } }
              : {},
          ),
      },
    });
  }
  function chooseKit(part: Part, kit: KitId | 'same') {
    dismissToast(offer.current);
    const parts = { ...now().parts };
    if (kit === 'same') delete parts[part];
    else parts[part] = kit;
    change({ ...now(), parts });
    // Kept on the device at once, so it is there with no signal.
    void saveKit({ kit: mix.kit, parts }).catch(() => undefined);
  }
  const changed = [mix.parts, mix.levels, playback.muted].some((v) => Object.keys(v).length);

  return (
    <PageLayout
      picture={
        <div className="settings-tester">
          <div className="settings-tester-head">
            <div>
              <button
                type="button"
                className={styles.all}
                aria-haspopup="dialog"
                aria-label={`Kit for every drum, ${throughout ? KIT_NAMES[throughout] : 'Mixed kits'}. Change`}
                onClick={() => setChoosing('all')}
              >
                <strong>{throughout ? KIT_NAMES[throughout] : 'Mixed kits'}</strong>
                <ChevronDown size={16} aria-hidden="true" />
              </button>
              <span>{player.status === 'loading' ? 'Getting the kit ready…' : demo.name}</span>
            </div>
            <button
              type="button"
              className="settings-tester-button"
              data-playing={active || undefined}
              onClick={() => (active ? player.stop() : player.start())}
            >
              {active ? (
                <Square size={13} fill="currentColor" aria-hidden="true" />
              ) : (
                <Play size={14} fill="currentColor" aria-hidden="true" />
              )}
              {active ? 'Stop' : 'Play'}
            </button>
          </div>
          <Segmented
            label="What to play"
            wide
            value={demoId}
            options={DEMOS.map((d) => ({ value: d.id, label: d.name }))}
            onChange={setDemoId}
          />
          {player.fallback && (
            <p className={styles.note} role="status">
              That kit couldn’t be downloaded, so the drum machine is playing.
            </p>
          )}
        </div>
      }
    >
      <SettingsGroup
        title="Levels"
        id="kit-parts"
        footer="Songs and scores start with this mix. Change it in a song or score and that one keeps its own."
      >
        <MixerConsole
          control={mixing}
          strips={STRIPS}
          muted={mix.muted.filter((strip) => strip !== 'drums')}
          solo={solo}
          canMute={(strip) => strip !== 'drums'}
          onMute={(strip, on) => change(withMuted(now(), strip, on, false))}
          onSolo={(strip) => setSolo(flip(STRIPS, solo, strip))}
          canSolo={(strip) => strip === 'click' || (isPart(strip) && player.parts.includes(strip))}
          playing={player.running}
          meters={METERS}
          under={(strip) =>
            isPart(strip) && (
              <button
                type="button"
                className={styles.from}
                data-own={mix.parts[strip] ? true : undefined}
                aria-label={`${PART_NAMES[strip]} from ${kitOf(strip)}. Change`}
                onClick={() => setChoosing(strip)}
              >
                {kitOf(strip)}
                <ChevronDown size={12} aria-hidden="true" />
              </button>
            )
          }
        />
        <button
          type="button"
          className={styles.reset}
          disabled={!changed}
          onClick={() =>
            change({
              ...now(),
              parts: {},
              levels: {},
              muted: mix.muted.filter((strip) => strip === 'click' || strip === 'drums'),
            })
          }
        >
          <RotateCcw size={14} aria-hidden="true" />
          Reset the mix
        </button>
      </SettingsGroup>

      <SettingsGroup title="Drums">
        <RangeSetting
          id="room"
          label="Room"
          min={0}
          max={100}
          step={5}
          value={playback.room}
          display={playback.room ? `${playback.room}%` : 'Dry'}
          onChange={(room) => set({ room })}
        />
        <RangeSetting
          id="humanise"
          label="Human feel"
          min={0}
          max={100}
          step={5}
          value={playback.humanise}
          display={playback.humanise ? `${playback.humanise}%` : 'Exact'}
          onChange={(humanise) => set({ humanise })}
        />
      </SettingsGroup>

      {choosing === 'all' && (
        <ChoiceDrawer<KitId | ''>
          title="Every drum"
          groupLabel="Kit for every drum"
          value={throughout ?? ''}
          options={KIT_IDS.map((kit) => ({ value: kit, label: KIT_NAMES[kit] }))}
          onSelect={(kit) => kit && chooseForAll(kit)}
          onClose={() => setChoosing(null)}
        />
      )}
      {choosing && choosing !== 'all' && (
        <ChoiceDrawer<KitId | 'same'>
          title={PART_NAMES[choosing]}
          groupLabel={`Kit for ${PART_NAMES[choosing]}`}
          value={mix.parts[choosing] ?? 'same'}
          options={[
            { value: 'same', label: `Same as the kit (${KIT_NAMES[mix.kit]})` },
            ...kitsFor(choosing)
              .filter((kit) => kit !== mix.kit)
              .map((kit) => ({ value: kit, label: KIT_NAMES[kit] })),
          ]}
          onSelect={(kit) => chooseKit(choosing, kit)}
          onClose={() => setChoosing(null)}
        />
      )}
    </PageLayout>
  );
}
