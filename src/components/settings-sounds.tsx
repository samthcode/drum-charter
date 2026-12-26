'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Play, Square } from 'lucide-react';
import { SOUND_CREDITS } from '@/lib/playback/credits';
import { DEMOS } from '@/lib/playback/demos';
import { filesOf, KITS, megabytes, partOf, type KitChoice } from '@/lib/playback/kits';
import { isSaved, savedSounds, saveKit } from '@/lib/playback/offline';
import {
  KIT_IDS,
  KIT_NAMES,
  PART_NAMES,
  PARTS,
  type KitId,
  type PlaybackSettings,
} from '@/lib/playback/settings';
import { kitThroughout, useKitUndo } from './mixer-kits';
import { usePreferences } from './preferences';
import { swingLabel } from './score-player';
import {
  PageLayout,
  RangeSetting,
  Segmented,
  SettingsGroup,
  SwitchSetting,
} from './settings-controls';
import styles from './settings-sounds.module.css';
import { DEFAULTS } from './use-mix';
import { useScorePlayer, type ScorePlayer } from './use-score-player';

/** Names each part as it sounds, to tell which one to change. */
function PartLights({ player }: { player: ScorePlayer }) {
  const row = useRef<HTMLDivElement>(null);
  const { running, position, strokes } = player;
  const read = useRef({ position, strokes });
  useEffect(() => {
    read.current = { position, strokes };
  });
  useEffect(() => {
    if (!running) return;
    let frame = 0;
    let last = -1;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const now = read.current.position()?.time;
      if (now === undefined) return;
      if (now < last) last = -1;
      for (const stroke of read.current.strokes()) {
        if (stroke.time <= last || stroke.time > now) continue;
        row.current?.children[PARTS.indexOf(partOf(stroke.voice))]?.animate(
          [
            { color: 'var(--text)', opacity: 1 },
            { color: 'var(--muted)', opacity: 0.7 },
          ],
          { duration: 260, easing: 'ease-out' },
        );
      }
      last = now;
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [running]);
  return (
    <div ref={row} className={styles.lights} aria-hidden="true">
      {PARTS.filter((part) => part !== 'cowbell').map((part) => (
        <span key={part}>{PART_NAMES[part]}</span>
      ))}
    </div>
  );
}

type Download = { kit: KitId; failed: boolean } | null;

export function SoundsPage() {
  const { prefs, setPref } = usePreferences();
  const { playback } = prefs;
  const set = (patch: Partial<PlaybackSettings>) => setPref('playback', { ...playback, ...patch });
  const [demoId, setDemoId] = useState(DEMOS[0].id);
  const demo = DEMOS.find((d) => d.id === demoId)!;
  /** The kit of every drum, unless they have been mixed in Mixer. */
  const chosenKit = kitThroughout(playback);
  const undo = useKitUndo();
  // The kit being tried from its own button, all of it, which leaves the chosen sounds alone.
  const [trying, setTrying] = useState<KitId | null>(null);
  const player = useScorePlayer({
    owner: 'settings',
    sheet: demo.sheet,
    tempo: demo.tempo,
    mixOwner: DEFAULTS,
    trying: { kit: trying ?? undefined },
  });
  const on = player.active;
  const heard = trying ?? chosenKit;

  const [saved, setSaved] = useState<ReadonlySet<string>>(new Set());
  const [download, setDownload] = useState<Download>(null);
  const { status } = player;
  useEffect(() => {
    let gone = false;
    void savedSounds().then((next) => !gone && setSaved(next));
    return () => {
      gone = true;
    };
  }, [download, status]);

  /** Keep a kit on the device as soon as it is chosen, so it is there with no signal. */
  function keep(choice: KitChoice, kit: KitId) {
    if (isSaved(choice, saved)) return setDownload(null);
    setDownload({ kit, failed: false });
    saveKit(choice).then(
      () => setDownload((now) => (now?.kit === kit ? null : now)),
      () => setDownload((now) => (now?.kit === kit ? { kit, failed: true } : now)),
    );
  }
  function choose(kit: KitId) {
    if (kit !== playback.kit || Object.keys(playback.parts).length) {
      set({ kit, parts: {} });
      if (kit !== chosenKit) undo.offer(kit, playback);
    }
    setTrying(null);
    keep({ kit }, kit);
  }
  /** Start or stop the chosen sounds. */
  function toggle() {
    setTrying(null);
    if (on) player.stop();
    else player.start();
  }
  function tryKit(kit: KitId) {
    if (on && heard === kit) return toggle();
    setTrying(kit);
    if (!on) player.start();
  }
  function about(kit: KitId) {
    const { about: text, recorded } = KITS[kit];
    if (!recorded) return text;
    if (download?.kit === kit)
      return download.failed
        ? `${text} Couldn’t download. Tap to try again.`
        : `${text} Downloading…`;
    const files = filesOf({ kit });
    return isSaved({ kit }, saved)
      ? `${text} On this device.`
      : `${text} ${megabytes(files).toFixed(1)} MB.`;
  }
  return (
    <PageLayout
      picture={
        <div className="settings-tester">
          <div className="settings-tester-head">
            <div>
              <strong>{heard ? KIT_NAMES[heard] : 'Mixed kits'}</strong>
              <span>
                {status === 'loading'
                  ? 'Getting the kit ready…'
                  : trying && trying !== chosenKit
                    ? 'Trying this kit'
                    : chosenKit
                      ? 'Your kit'
                      : 'Chosen in Mixer'}
              </span>
            </div>
            <button
              type="button"
              className="settings-tester-button"
              data-playing={on || undefined}
              onClick={toggle}
            >
              {on ? (
                <Square size={13} fill="currentColor" aria-hidden="true" />
              ) : (
                <Play size={14} fill="currentColor" aria-hidden="true" />
              )}
              {on ? 'Stop' : 'Play'}
            </button>
          </div>
          <PartLights player={player} />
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
        title="Drum kit"
        id="kit"
        footer="Choosing a kit changes every drum. To mix kits, use Mixer. Recorded kits are kept on this device once you choose them, so they play offline."
      >
        {KIT_IDS.map((kit) => {
          const chosen = chosenKit === kit;
          const playing = on && heard === kit;
          return (
            <div key={kit} className={styles.kit}>
              <button
                type="button"
                className={styles.choose}
                aria-pressed={chosen}
                data-setting-focus={kit === (chosenKit ?? KIT_IDS[0]) ? 'kit' : undefined}
                onClick={() => choose(kit)}
              >
                <span className={styles.tick} aria-hidden="true">
                  {chosen && <Check size={18} />}
                </span>
                <span>
                  <strong>{KIT_NAMES[kit]}</strong>
                  <small>{about(kit)}</small>
                </span>
              </button>
              <button
                type="button"
                className={styles.hear}
                aria-label={playing ? `Stop ${KIT_NAMES[kit]}` : `Hear ${KIT_NAMES[kit]}`}
                title={playing ? 'Stop' : 'Hear'}
                data-playing={playing || undefined}
                onClick={() => tryKit(kit)}
              >
                {playing ? (
                  <Square size={14} fill="currentColor" aria-hidden="true" />
                ) : (
                  <Play size={16} fill="currentColor" aria-hidden="true" />
                )}
              </button>
            </div>
          );
        })}
      </SettingsGroup>

      <SettingsGroup title="Sound">
        <RangeSetting
          id="swing"
          label="Swing amount"
          min={50}
          max={75}
          value={playback.swing}
          display={swingLabel(playback.swing)}
          onChange={(swing) => set({ swing })}
        />
      </SettingsGroup>

      <SettingsGroup title="When it plays">
        <SwitchSetting
          id="audition"
          label="Hear notes as you write"
          detail="Each drum sounds as you add it to a score"
          checked={playback.audition}
          onChange={(audition) => set({ audition })}
        />
        <SwitchSetting
          id="play-grooves"
          label="Hear scores when playing charts"
          detail="Scores set to Once or Loop play at their bars, unless a song has a mix of its own"
          checked={playback.grooves}
          onChange={(grooves) => set({ grooves })}
        />
        <SwitchSetting
          id="through-silent"
          label="Play when the phone is silent"
          detail="For the silent switch on an iPhone or iPad"
          checked={playback.throughSilent}
          onChange={(throughSilent) => set({ throughSilent })}
        />
      </SettingsGroup>

      <details className="settings-details" id="setting-sound-credits">
        <summary>Sound credits</summary>
        {SOUND_CREDITS.map((credit) => (
          <p key={credit.source}>
            <strong>
              <a href={credit.href} target="_blank" rel="noreferrer">
                {credit.source}
              </a>
            </strong>
            {credit.by}. {credit.kits}.{' '}
            <a href={credit.licenceHref} target="_blank" rel="noreferrer">
              {credit.licence}
            </a>
          </p>
        ))}
        <p>
          The recordings were mixed, trimmed and levelled for this app, and a few missing sounds
          were made from the same drums. The drum machine is the app’s own.
        </p>
      </details>
    </PageLayout>
  );
}
