'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Check, ChevronDown, Play, RotateCcw, Square } from 'lucide-react';
import { SOUND_CREDITS } from '@/lib/playback/credits';
import { DEMOS } from '@/lib/playback/demos';
import { filesOf, KITS, megabytes, partOf, sourceOf, type KitChoice } from '@/lib/playback/kits';
import { isSaved, savedSounds, saveKit } from '@/lib/playback/offline';
import type { Voice } from '@/lib/playback/performance';
import {
  KIT_IDS,
  KIT_NAMES,
  LEVEL_RANGE,
  PART_NAMES,
  PARTS,
  type KitId,
  type Part,
  type PlaybackSettings,
} from '@/lib/playback/settings';
import { ChoiceDrawer } from './choice-drawer';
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
import { useScorePlayer, type ScorePlayer } from './use-score-player';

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
/** The kits with their own sound for a part, so no choice does nothing. */
function kitsFor(part: Part): KitId[] {
  const seen = new Set<string>();
  return KIT_IDS.filter((kit) => {
    const id = sourceOf(kit, LEAD[part], 'hit')?.id;
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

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
  // The kit being tried from its own button, which leaves the chosen one alone.
  const [trying, setTrying] = useState<KitId | null>(null);
  const player = useScorePlayer({
    owner: 'settings',
    sheet: demo.sheet,
    tempo: demo.tempo,
    trying: { kit: trying ?? undefined },
  });
  const on = player.active;
  const heard = trying ?? playback.kit;

  const [saved, setSaved] = useState<ReadonlySet<string>>(new Set());
  const [download, setDownload] = useState<Download>(null);
  const [mixing, setMixing] = useState<Part | null>(null);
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
    set({ kit });
    setTrying(null);
    keep({ kit, parts: playback.parts }, kit);
  }
  function tryKit(kit: KitId) {
    if (on && heard === kit) {
      player.stop();
      return;
    }
    setTrying(kit === playback.kit ? null : kit);
    if (!on) player.start();
  }
  function mixKit(part: Part, kit: KitId | 'same') {
    const parts = { ...playback.parts };
    if (kit === 'same' || kit === playback.kit) delete parts[part];
    else {
      parts[part] = kit;
      keep({ kit: playback.kit, parts }, kit);
    }
    set({ parts });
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
  const mixed = Object.keys(playback.parts).length + Object.keys(playback.levels).length > 0;

  return (
    <PageLayout
      picture={
        <div className="settings-tester">
          <div className="settings-tester-head">
            <div>
              <strong>{KIT_NAMES[heard]}</strong>
              <span>
                {status === 'loading'
                  ? 'Getting the kit ready…'
                  : trying
                    ? 'Trying this kit'
                    : Object.keys(playback.parts).length
                      ? 'With parts from other kits'
                      : 'Your kit'}
              </span>
            </div>
            <button
              type="button"
              className="settings-tester-button"
              data-playing={on || undefined}
              onClick={() => (on ? player.stop() : player.start())}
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
              That kit couldn’t be downloaded, so the built-in one is playing.
            </p>
          )}
        </div>
      }
    >
      <SettingsGroup
        title="Drum kit"
        id="kit"
        footer="Recorded kits are kept on this device once you choose them, so they play offline."
      >
        {KIT_IDS.map((kit) => {
          const chosen = playback.kit === kit;
          const playing = on && heard === kit;
          return (
            <div key={kit} className={styles.kit}>
              <button
                type="button"
                className={styles.choose}
                aria-pressed={chosen}
                data-setting-focus={chosen ? 'kit' : undefined}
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

      <SettingsGroup title="Mix kits and levels" id="kit-parts">
        {PARTS.map((part) => {
          const kit = playback.parts[part];
          const level = playback.levels[part] ?? 0;
          const [min, max] = LEVEL_RANGE;
          const display = level > 0 ? `+${level}` : String(level).replace('-', '−');
          return (
            <div
              key={part}
              className={`${styles.part} settings-range`}
              role="group"
              aria-label={PART_NAMES[part]}
            >
              <span>{PART_NAMES[part]}</span>
              <input
                type="range"
                aria-label={`${PART_NAMES[part]} level`}
                aria-valuetext={`${display} decibels`}
                min={min}
                max={max}
                value={level}
                style={
                  { '--range-fill': `${((level - min) / (max - min)) * 100}%` } as CSSProperties
                }
                onChange={(event) => {
                  const next = Number(event.target.value);
                  const levels = { ...playback.levels, [part]: next };
                  if (!next) delete levels[part];
                  set({ levels });
                }}
              />
              <output>{display} dB</output>
              <button
                type="button"
                data-own={kit ? true : undefined}
                aria-label={`${PART_NAMES[part]} from ${KIT_NAMES[kit ?? playback.kit]}. Change`}
                onClick={() => setMixing(part)}
              >
                {KIT_NAMES[kit ?? playback.kit]}
                <ChevronDown size={14} aria-hidden="true" />
              </button>
            </div>
          );
        })}
        {mixed && (
          <button
            type="button"
            className={styles.reset}
            onClick={() => set({ parts: {}, levels: {} })}
          >
            <RotateCcw size={14} aria-hidden="true" />
            Reset the mix
          </button>
        )}
      </SettingsGroup>

      <SettingsGroup title="Sound">
        <RangeSetting
          id="score-volume"
          label="Playback volume"
          min={0}
          max={100}
          step={5}
          value={playback.volume}
          display={`${playback.volume}%`}
          onChange={(volume) => set({ volume })}
        />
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
        <RangeSetting
          id="swing"
          label="Swing amount"
          min={50}
          max={75}
          value={playback.swing}
          display={swingLabel(playback.swing)}
          onChange={(swing) => set({ swing })}
        />
        <RangeSetting
          id="score-click-volume"
          label="Click volume with scores"
          min={10}
          max={100}
          step={5}
          value={playback.clickVolume}
          display={`${playback.clickVolume}%`}
          onChange={(clickVolume) => set({ clickVolume })}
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
          label="Play scores with the chart"
          detail="In Play, scores placed in a section sound at their own bars. The rest stay silent"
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
          were made from the same drums. Modelled and Drum machine are the app’s own.
        </p>
      </details>

      {mixing && (
        <ChoiceDrawer<KitId | 'same'>
          title={PART_NAMES[mixing]}
          groupLabel={`Kit for ${PART_NAMES[mixing]}`}
          value={playback.parts[mixing] ?? 'same'}
          options={[
            { value: 'same', label: `Same as the kit (${KIT_NAMES[playback.kit]})` },
            ...kitsFor(mixing)
              .filter((kit) => kit !== playback.kit)
              .map((kit) => ({ value: kit, label: KIT_NAMES[kit] })),
          ]}
          onSelect={(kit) => mixKit(mixing, kit)}
          onClose={() => setMixing(null)}
        />
      )}
    </PageLayout>
  );
}
