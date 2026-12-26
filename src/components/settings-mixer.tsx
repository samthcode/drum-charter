'use client';

import { useRef, useState } from 'react';
import { ChevronDown, Play, RotateCcw, Square } from 'lucide-react';
import { DEMOS } from '@/lib/playback/demos';
import { flip, isPart, withMuted } from '@/lib/playback/mix';
import { KIT_NAMES, STRIPS, type PlaybackSettings } from '@/lib/playback/settings';
import { MixerConsole } from './mixer';
import { useMixerKits } from './mixer-kits';
import { usePreferences } from './preferences';
import { PageLayout, RangeSetting, Segmented, SettingsGroup } from './settings-controls';
import styles from './settings-sounds.module.css';
import { useToast } from './toast';
import { DEFAULTS } from './use-mix';
import { meterPlayer, unmeterPlayer, useScorePlayer } from './use-score-player';

const METERS = { read: meterPlayer, close: unmeterPlayer };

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
  /** The offer to put every drum back, which goes once one of them has been changed again. */
  const offer = useRef(0);
  const kits = useMixerKits({
    control: mixing,
    onOne: () => dismissToast(offer.current),
    onAll: (kit, before) => {
      offer.current = showToast(`All drums: ${KIT_NAMES[kit]}`, {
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
  });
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
                aria-label={kits.all['aria-label']}
                onClick={kits.all.onClick}
              >
                <strong>{kits.all.name}</strong>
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
          under={kits.under}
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

      {kits.drawer}
    </PageLayout>
  );
}
