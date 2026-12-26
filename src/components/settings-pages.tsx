'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronRight, Play, Square, X } from 'lucide-react';
import { levelLabel } from '@/lib/playback/mix';
import { OFF, topOf } from '@/lib/playback/settings';
import { beatsPerBar, setClickLevel, startClickLoop } from '@/lib/count-in';
import { SHEET_MUSIC_SCALE_MAX, SHEET_MUSIC_SCALE_MIN, SHEET_MUSIC_SCALE_STEP } from '@/lib/drums';
import { formatKeyCode, RECENT_ROWS, type Preferences } from '@/lib/preferences-core';
import { homePinnedSetlist } from '@/lib/home';
import {
  AWAKE_LABELS,
  COUNT_IN_LABELS,
  FLOW_LABELS,
  HOME_ORDER_LABELS,
  PALETTE_LABELS,
  SOUND_LABELS,
  TEXT_SIZE_MAX,
  TEXT_SIZE_MIN,
  VIEW_LABELS,
  chartScalePercent,
} from '@/lib/settings-catalogue';
import {
  ChoiceSetting,
  PageLayout,
  PictureChoice,
  RangeSetting,
  Segmented,
  SettingRow,
  SettingsGroup,
  SwitchSetting,
  type PictureOption,
} from './settings-controls';
import {
  ClickSoundPictogram,
  CrossStickPicture,
  HomeOrderDiagram,
  NewSongPicture,
  PaletteSwatch,
  ViewWireframe,
} from './settings-pictures';
import { SettingsSpecimen, useSpecimen, type SpecimenMode } from './settings-specimen';
import { ChoiceDrawer } from './choice-drawer';
import { usePreferences } from './preferences';
import { useToast } from './toast';
import { useWorkspace } from './workspace';
import { recentSongs } from '@/lib/chart-names';

/** What the sample shows, for assistive technology, since the picture itself is an image. */
function specimenLabel(prefs: Preferences, mode: SpecimenMode, demo: boolean): string {
  const sample = demo ? 'Sample song' : 'Your latest song';
  return mode === 'lyrics'
    ? `${sample} as lyrics at ${prefs.defaultLyricSize}px, sheet music at ${prefs.defaultSheetMusicScale}%`
    : `${sample} as a chart at ${chartScalePercent(prefs.defaultChartScale)}%, sheet music at ${prefs.defaultSheetMusicScale}%, ${PALETTE_LABELS[prefs.highlightPalette]} colours`;
}

/* ── Sheet ─────────────────────────────────────────────────────────── */

const VIEW_CAPTIONS: Record<Preferences['defaultView'], string> = {
  smart: 'Lyrics until charted',
  chart: 'Always the chart',
  lyrics: 'Always the lyrics',
};

const PASTE_CAPTIONS: Record<Preferences['drumPasteMode'], string> = {
  overwrite:
    'Beats and steps overwrite from the selected step. Whole bars go into new bars unless a range is selected',
  'new-bar': 'Adds pasted music in new bars unless a range is selected',
};

export function SheetPage() {
  const { prefs, setPref } = usePreferences();
  const samples = useSpecimen();
  const [mode, setMode] = useState<SpecimenMode>('chart');
  const specimen = samples[mode];

  const viewOptions: PictureOption<Preferences['defaultView']>[] = (
    ['smart', 'chart', 'lyrics'] as const
  ).map((value) => ({
    value,
    label: VIEW_LABELS[value],
    caption: VIEW_CAPTIONS[value],
    picture: <ViewWireframe kind={value} />,
  }));

  return (
    <PageLayout
      picture={
        <SettingsSpecimen
          specimen={specimen}
          mode={mode}
          showSheetMusic
          label={specimenLabel(prefs, mode, specimen.demo)}
          toolbar={
            <Segmented
              label="Preview"
              value={mode}
              options={[
                { value: 'chart', label: 'Chart' },
                { value: 'lyrics', label: 'Lyrics' },
              ]}
              onChange={setMode}
            />
          }
        />
      }
    >
      <SettingsGroup
        title="Size"
        footer="New songs start here. Aa changes one song’s text; hold a sheet to scale it."
      >
        <RangeSetting
          id="chart-size"
          label="Chart text"
          min={TEXT_SIZE_MIN}
          max={TEXT_SIZE_MAX}
          value={prefs.defaultChartScale}
          display={`${chartScalePercent(prefs.defaultChartScale)}%`}
          onChange={(value) => {
            setMode('chart');
            setPref('defaultChartScale', value);
          }}
        />
        <RangeSetting
          id="lyric-size"
          label="Lyrics text"
          min={TEXT_SIZE_MIN}
          max={TEXT_SIZE_MAX}
          value={prefs.defaultLyricSize}
          display={`${prefs.defaultLyricSize}px`}
          valueText={`${prefs.defaultLyricSize} pixels`}
          onChange={(value) => {
            setMode('lyrics');
            setPref('defaultLyricSize', value);
          }}
        />
        <RangeSetting
          id="sheet-music-size"
          label="Sheet music"
          min={SHEET_MUSIC_SCALE_MIN}
          max={SHEET_MUSIC_SCALE_MAX}
          step={SHEET_MUSIC_SCALE_STEP}
          value={prefs.defaultSheetMusicScale}
          display={`${prefs.defaultSheetMusicScale}%`}
          valueText={`${prefs.defaultSheetMusicScale} percent`}
          onChange={(value) => setPref('defaultSheetMusicScale', value)}
        />
      </SettingsGroup>
      <PictureChoice
        id="opens-in"
        title="Songs open in"
        value={prefs.defaultView}
        options={viewOptions}
        onChange={(value) => setPref('defaultView', value)}
        footer="Each song then remembers the view you last used."
      />
      <SettingsGroup title="Layout">
        <ChoiceSetting
          id="row-spacing"
          label="Row spacing"
          value={prefs.chartDensity}
          options={[
            { value: 'standard', label: 'Standard' },
            { value: 'compact', label: 'Compact' },
          ]}
          onChange={(value) => {
            setMode('chart');
            setPref('chartDensity', value);
          }}
        />
        <ChoiceSetting
          id="numbering"
          label="Section numbers"
          value={prefs.sectionNumbering}
          options={[
            { value: 'auto', label: 'Smart' },
            { value: 'always', label: 'Always' },
            { value: 'never', label: 'Never' },
          ]}
          onChange={(value) => {
            setMode('chart');
            setPref('sectionNumbering', value);
          }}
        />
        <SwitchSetting
          id="cues"
          label="Lyric cues in chart"
          checked={prefs.showPinnedCues}
          onChange={(value) => {
            setMode('chart');
            setPref('showPinnedCues', value);
          }}
        />
        <SwitchSetting
          id="side-by-side"
          label="Chart and lyrics side by side"
          detail="On wide screens"
          checked={prefs.wideLayout === 'both'}
          onChange={(value) => setPref('wideLayout', value ? 'both' : 'single')}
        />
      </SettingsGroup>
      <PictureChoice
        id="cross-stick"
        title="Cross-stick notehead"
        value={prefs.crossStick}
        options={[
          { value: 'cross', label: 'X', picture: <CrossStickPicture kind="cross" /> },
          {
            value: 'circled',
            label: 'Circled x',
            picture: <CrossStickPicture kind="circled" />,
          },
        ]}
        onChange={(value) => setPref('crossStick', value)}
        footer="Used in every score and PDF. A circled x also marks an open hi-hat, above the stave."
      />
      <SettingsGroup title="Drum editor">
        <ChoiceSetting
          id="sheet-music-paste"
          label="Sheet music paste"
          detail={PASTE_CAPTIONS[prefs.drumPasteMode]}
          stacked
          value={prefs.drumPasteMode}
          options={[
            { value: 'overwrite', label: 'Overwrite from step' },
            { value: 'new-bar', label: 'New bar' },
          ]}
          onChange={(value) => setPref('drumPasteMode', value)}
        />
      </SettingsGroup>
      <SettingsGroup title="Diagnostics">
        <SwitchSetting
          id="timing-inspector"
          label="Timing inspector"
          detail="See bar estimates and lyric timing in More"
          checked={prefs.timingInspector}
          onChange={(value) => setPref('timingInspector', value)}
        />
      </SettingsGroup>
    </PageLayout>
  );
}

/* ── Colours & motion ─────────────────────────────────────────────────── */

const PALETTE_CAPTIONS: Record<Preferences['highlightPalette'], string> = {
  orchid: 'Editorial',
  highvis: 'Bright stages',
  minimal: 'Low distraction',
};

export function ColoursPage() {
  const { prefs, setPref } = usePreferences();
  const specimen = useSpecimen().chart;
  const paletteOptions: PictureOption<Preferences['highlightPalette']>[] = (
    ['orchid', 'highvis', 'minimal'] as const
  ).map((value) => ({
    value,
    label: PALETTE_LABELS[value],
    caption: PALETTE_CAPTIONS[value],
    picture: <PaletteSwatch kind={value} />,
  }));

  return (
    <PageLayout
      picture={
        <SettingsSpecimen
          specimen={specimen}
          label={specimenLabel(prefs, 'chart', specimen.demo)}
        />
      }
    >
      <PictureChoice
        id="palette"
        title="Section colours"
        value={prefs.highlightPalette}
        options={paletteOptions}
        onChange={(value) => setPref('highlightPalette', value)}
      />
      <SettingsGroup
        title="Highlights"
        footer="Sections you’ve coloured by hand keep their colour."
      >
        <ChoiceSetting
          id="highlight"
          label="Highlight automatically"
          value={prefs.defaultHighlights}
          stacked
          options={[
            { value: 'chorus-bridge', label: 'Chorus & bridge' },
            { value: 'chorus-only', label: 'Chorus' },
            { value: 'none', label: 'None' },
          ]}
          onChange={(value) => setPref('defaultHighlights', value)}
        />
      </SettingsGroup>
      <SettingsGroup title="Screen">
        <SwitchSetting
          id="true-black"
          label="True black"
          detail="Darker background for OLED screens"
          checked={prefs.oledBlack}
          onChange={(value) => setPref('oledBlack', value)}
        />
        <SwitchSetting
          id="motion"
          label="Reduce motion"
          detail="When off, follows your device"
          checked={prefs.reduceMotion === 'always'}
          onChange={(value) => setPref('reduceMotion', value ? 'always' : 'system')}
        />
      </SettingsGroup>
    </PageLayout>
  );
}

/* ── Click ─────────────────────────────────────────────────────────── */

const TEST_BPM = 120;

/**
 * Plays the count-in with the current settings, then keeps clicking until stopped, as the
 * click does everywhere outside Play; changes apply while it runs.
 */
function ClickTester() {
  const { prefs } = usePreferences();
  const [playing, setPlaying] = useState(false);
  const [beat, setBeat] = useState<number | null>(null);
  const [pulse, setPulse] = useState<'downbeat' | 'beat' | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const stopLoop = useRef<(() => void) | null>(null);
  const pulseTimer = useRef<number | null>(null);
  const meter = prefs.defaultMeter || '4/4';
  const beats = beatsPerBar(meter);
  const flashes = prefs.visualBeatFlash || prefs.clickSound === 'silent';

  const stop = useCallback(() => {
    stopLoop.current?.();
    stopLoop.current = null;
    if (pulseTimer.current !== null) window.clearTimeout(pulseTimer.current);
    pulseTimer.current = null;
    setPlaying(false);
    setBeat(null);
    setPulse(null);
  }, []);

  useEffect(() => {
    if (!playing) return;
    stopLoop.current?.();
    stopLoop.current = startClickLoop({
      audio: audio.current,
      bpm: TEST_BPM,
      options: {
        sound: prefs.clickSound,
        accentBeatOne: prefs.accentBeatOne,
        countIn: prefs.countInLength,
        meter,
      },
      onBeat: (index, downbeat) => {
        setBeat(index);
        if (!flashes) return;
        setPulse(downbeat ? 'downbeat' : 'beat');
        if (pulseTimer.current !== null) window.clearTimeout(pulseTimer.current);
        pulseTimer.current = window.setTimeout(() => setPulse(null), 150);
      },
    });
    return () => {
      stopLoop.current?.();
      stopLoop.current = null;
    };
  }, [playing, flashes, meter, prefs.accentBeatOne, prefs.clickSound, prefs.countInLength]);

  useEffect(() => {
    if (audio.current) setClickLevel(audio.current, prefs.clickLevel);
  }, [playing, prefs.clickLevel]);

  // A click left running in a background tab stops.
  useEffect(() => {
    if (!playing) return;
    const onHide = () => {
      if (document.visibilityState === 'hidden') stop();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [playing, stop]);

  useEffect(
    () => () => {
      stopLoop.current?.();
      if (pulseTimer.current !== null) window.clearTimeout(pulseTimer.current);
      void audio.current?.close().catch(() => {});
      audio.current = null;
    },
    [],
  );

  async function toggle() {
    if (playing) {
      stop();
      return;
    }
    // Made on every Try, even when Silent, so choosing a sound while it runs is heard at once.
    if (!audio.current) {
      const Context =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      try {
        audio.current = Context ? new Context() : null;
      } catch {
        audio.current = null;
      }
    }
    if (audio.current?.state === 'suspended') {
      await audio.current.resume().catch(() => {});
    }
    setPlaying(true);
  }

  return (
    <div
      className="settings-tester"
      data-playing={playing || undefined}
      data-pulse={pulse ?? undefined}
    >
      <div className="settings-tester-head">
        <div>
          <strong>
            {TEST_BPM} BPM · {meter}
          </strong>
          <span>
            {SOUND_LABELS[prefs.clickSound]} ·{' '}
            {prefs.countInLength === 'none' ? 'No count-in' : COUNT_IN_LABELS[prefs.countInLength]}
          </span>
        </div>
        <button
          type="button"
          className="settings-tester-button"
          data-playing={playing || undefined}
          onClick={() => void toggle()}
        >
          {playing ? (
            <Square size={14} aria-hidden="true" />
          ) : (
            <Play size={14} aria-hidden="true" />
          )}
          {playing ? 'Stop' : 'Try it'}
        </button>
      </div>
      <div className="settings-tester-beats" aria-hidden="true">
        {Array.from({ length: beats }, (_, index) => (
          <span
            key={index}
            data-lit={(playing && beat === index) || undefined}
            data-accent={(index === 0 && prefs.accentBeatOne) || undefined}
          >
            {index + 1}
          </span>
        ))}
      </div>
    </div>
  );
}

export function ClickPage() {
  const { prefs, setPref } = usePreferences();
  const soundOptions: PictureOption<Preferences['clickSound']>[] = (
    ['woodblock', 'rim', 'beep', 'silent'] as const
  ).map((value) => ({
    value,
    label: SOUND_LABELS[value],
    picture: <ClickSoundPictogram kind={value} />,
  }));

  return (
    <PageLayout picture={<ClickTester />}>
      <PictureChoice
        id="sound"
        title="Click sound"
        value={prefs.clickSound}
        options={soundOptions}
        onChange={(value) => setPref('clickSound', value)}
        footer={
          prefs.clickSound === 'silent' ? 'Silent flashes the screen edges instead.' : undefined
        }
      />
      <SettingsGroup>
        <RangeSetting
          id="volume"
          label="Click volume"
          min={OFF}
          max={topOf('click')}
          value={prefs.clickLevel}
          display={levelLabel(prefs.clickLevel)}
          onChange={(value) => setPref('clickLevel', value)}
        />
        <ChoiceSetting
          id="count-in"
          label="Count-in"
          value={prefs.countInLength}
          options={(['none', 'call', '1bar', '2bars'] as const).map((value) => ({
            value,
            label: COUNT_IN_LABELS[value],
          }))}
          detail={
            prefs.countInLength === 'call'
              ? '1 … 2 … 1 2 3 4 before Play'
              : prefs.countInLength === 'none'
                ? 'Play starts at once'
                : 'Before Play'
          }
          onChange={(value) => setPref('countInLength', value)}
        />
        <SwitchSetting
          id="play-click"
          label="Click during Play"
          detail="Keeps the beat under the song"
          checked={prefs.playClick}
          onChange={(value) => setPref('playClick', value)}
        />
        <SwitchSetting
          id="accent"
          label="Accent beat 1"
          checked={prefs.accentBeatOne}
          onChange={(value) => setPref('accentBeatOne', value)}
        />
        <SwitchSetting
          id="flash"
          label="Flash screen edges"
          // Silent always flashes; the stored choice returns with a sound.
          detail={prefs.clickSound === 'silent' ? 'Always on while Silent' : undefined}
          checked={prefs.clickSound === 'silent' || prefs.visualBeatFlash}
          disabled={prefs.clickSound === 'silent'}
          onChange={(value) => setPref('visualBeatFlash', value)}
        />
      </SettingsGroup>
      <SettingsGroup title="Tempo">
        <ChoiceSetting
          id="tap-tempo"
          label="Taps to set tempo"
          value={prefs.tapCount}
          options={[
            { value: 3, label: '3' },
            { value: 4, label: '4' },
            { value: 8, label: '8' },
          ]}
          onChange={(value) => setPref('tapCount', value)}
        />
      </SettingsGroup>
      <SettingsGroup title="Audio">
        <SwitchSetting
          id="stop-audio"
          label="Stop when Audio closes"
          detail="Stops the recording and click"
          checked={prefs.stopAudioOnCollapse}
          onChange={(value) => setPref('stopAudioOnCollapse', value)}
        />
      </SettingsGroup>
    </PageLayout>
  );
}

/* ── Gig ───────────────────────────────────────────────────────────── */

type PedalKey = 'pedalNext' | 'pedalPrev' | 'pedalCountIn' | 'pedalToggleView';

const PEDALS: readonly { key: PedalKey; label: string; short: string }[] = [
  { key: 'pedalPrev', label: 'Previous song', short: 'Prev' },
  { key: 'pedalToggleView', label: 'Chart / Lyrics', short: 'View' },
  { key: 'pedalCountIn', label: 'Count-in and Play', short: 'Play' },
  { key: 'pedalNext', label: 'Next song', short: 'Next' },
];
/** The order a setlist gig checks bindings in (chart-sheet.tsx), so a shared key lights the action it takes there. */
const PEDAL_PRIORITY: readonly PedalKey[] = [
  'pedalNext',
  'pedalPrev',
  'pedalToggleView',
  'pedalCountIn',
];

const MODIFIER_CODES = new Set([
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
]);

const noopSubscribe = () => () => {};
const readWakeLock = () => 'wakeLock' in navigator;
const readWakeLockServer = () => true;

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
  );
}

/** A small gig screen. Pressing a bound pedal or key lights the action it would take. */
function GigPicture({ capturing }: { capturing: boolean }) {
  const { prefs } = usePreferences();
  const { library } = useWorkspace();
  // The two latest songs play the current and next song; demo titles fill any gap.
  const recent = recentSongs(library.songs, library.charts, 2).map(({ song }) => song.title);
  const [current = 'Midnight Drive', next = 'Harbour Lights'] = recent;
  const [lit, setLit] = useState<PedalKey | null>(null);
  const timer = useRef<number | null>(null);
  const pictureRef = useRef<HTMLDivElement>(null);
  const inView = useRef(true);

  useEffect(() => {
    const picture = pictureRef.current;
    if (!picture || typeof IntersectionObserver === 'undefined') return;
    // Mostly on screen, so the lit dock row is actually visible.
    const observer = new IntersectionObserver(
      ([entry]) => {
        inView.current = entry.isIntersecting;
      },
      { threshold: 0.5 },
    );
    observer.observe(picture);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (capturing) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || isTyping(event.target)) return;
      const pedal = PEDAL_PRIORITY.find((key) => prefs[key] && prefs[key] === event.code);
      if (!pedal) return;
      // A bound key lights the picture. While the picture is on screen it holds the key back
      // so the light stays in view; once scrolled away (or on a control) keys work as usual,
      // and unbound keys such as the arrows always scroll.
      const onControl =
        event.target instanceof Element &&
        event.target.closest('button, a, [role="slider"], [role="switch"], summary');
      if (!onControl && inView.current) event.preventDefault();
      setLit(pedal);
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setLit(null), 420);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [capturing, prefs]);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const litLabel = PEDALS.find((item) => item.key === lit)?.label;

  return (
    <div ref={pictureRef} className="settings-gig" data-focus={prefs.gigStartFocus || undefined}>
      <div className="settings-gig-screen" aria-hidden="true">
        {!prefs.gigStartFocus && (
          <div className="settings-gig-head">
            <span>Gig mode</span>
            <strong>{current}</strong>
          </div>
        )}
        <div className="settings-gig-rows">
          <span data-role="verse" />
          <span data-role="chorus" />
          <span data-role="verse" />
          <span data-role="bridge" />
        </div>
        {prefs.gigShowUpNext && <span className="settings-gig-next">Next · {next}</span>}
        <div className="settings-gig-dock">
          {PEDALS.map((pedal) => (
            <span key={pedal.key} data-lit={lit === pedal.key || undefined}>
              {pedal.short}
            </span>
          ))}
        </div>
      </div>
      <p className="settings-gig-caption" aria-live="polite">
        {litLabel ?? 'Press a pedal or key to try it'}
      </p>
    </div>
  );
}

function PedalRows({
  capturing,
  setCapturing,
}: {
  capturing: PedalKey | null;
  setCapturing: (key: PedalKey | null) => void;
}) {
  const { prefs, setPref } = usePreferences();
  const { showToast } = useToast();

  useEffect(() => {
    if (!capturing) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // Tab moves on as usual, so a keyboard user never binds it by leaving the row.
      if (event.code === 'Tab') {
        setCapturing(null);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.code === 'Escape') {
        setCapturing(null);
        return;
      }
      if (event.code === 'Backspace' || event.code === 'Delete') {
        setPref(capturing, '');
        setCapturing(null);
        return;
      }
      if (MODIFIER_CODES.has(event.code)) return;
      setPref(capturing, event.code);
      setCapturing(null);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('.settings-keycap')) {
        setCapturing(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [capturing, setCapturing, setPref]);

  const sharedWith = useMemo(() => {
    const owners = new Map<string, string[]>();
    for (const pedal of PEDALS) {
      const code = prefs[pedal.key];
      if (code) owners.set(code, [...(owners.get(code) ?? []), pedal.label]);
    }
    return owners;
  }, [prefs]);

  return (
    <SettingsGroup
      id="pedals"
      title="Pedals and keys"
      footer="Choose an action, then press the pedal. Esc cancels; Backspace clears."
    >
      {PEDALS.map((pedal) => {
        const code = prefs[pedal.key];
        const others = (sharedWith.get(code) ?? []).filter((label) => label !== pedal.label);
        const active = capturing === pedal.key;
        return (
          <SettingRow
            key={pedal.key}
            id={`pedal-${pedal.key}`}
            label={pedal.label}
            detail={
              others.length ? (
                <span className="settings-row-warning">Also {others.join(' and ')}</span>
              ) : undefined
            }
          >
            <button
              type="button"
              className="settings-keycap"
              aria-pressed={active}
              aria-label={
                active
                  ? `${pedal.label}: press a key`
                  : `${pedal.label}: ${code ? formatKeyCode(code) : 'no key'}. Change`
              }
              data-unbound={!code || undefined}
              data-capturing={active || undefined}
              onClick={() => setCapturing(active ? null : pedal.key)}
            >
              {active ? 'Press a key…' : code ? formatKeyCode(code) : 'None'}
            </button>
            {code && !active ? (
              <button
                type="button"
                className="settings-keycap-clear"
                aria-label={`Clear key for ${pedal.label}`}
                onClick={() => {
                  setPref(pedal.key, '');
                  showToast(`${pedal.label} has no key`, {
                    action: { label: 'Undo', onClick: () => setPref(pedal.key, code) },
                  });
                }}
              >
                <X size={14} aria-hidden="true" />
              </button>
            ) : (
              <span className="settings-keycap-clear" aria-hidden="true" />
            )}
          </SettingRow>
        );
      })}
    </SettingsGroup>
  );
}

export function GigPage() {
  const { prefs, setPref } = usePreferences();
  const [capturing, setCapturing] = useState<PedalKey | null>(null);
  const wakeLock = useSyncExternalStore(noopSubscribe, readWakeLock, readWakeLockServer);

  return (
    <PageLayout picture={<GigPicture capturing={capturing !== null} />}>
      <SettingsGroup title="On stage">
        <ChoiceSetting
          id="screen-awake"
          label="Keep screen awake"
          detail={wakeLock ? undefined : 'This browser can’t keep the screen awake'}
          value={prefs.keepAwake}
          options={(['gig', 'sheets', 'off'] as const).map((value) => ({
            value,
            label: AWAKE_LABELS[value],
          }))}
          onChange={(value) => setPref('keepAwake', value)}
        />
        <SwitchSetting
          id="focus"
          label="Start gigs in Focus"
          checked={prefs.gigStartFocus}
          onChange={(value) => setPref('gigStartFocus', value)}
        />
        <SwitchSetting
          id="swipe"
          label="Swipe between songs"
          checked={prefs.gigSwipeNav}
          onChange={(value) => setPref('gigSwipeNav', value)}
        />
        <SwitchSetting
          id="up-next"
          label="Show up next"
          checked={prefs.gigShowUpNext}
          onChange={(value) => setPref('gigShowUpNext', value)}
        />
        <SwitchSetting
          id="estimates"
          label="Mark estimated bars"
          detail="Shows “?” beside bar counts you haven’t confirmed"
          checked={prefs.gigShowEstimates}
          onChange={(value) => setPref('gigShowEstimates', value)}
        />
        <SwitchSetting
          id="same-size"
          label="Same text size for every song"
          detail="Uses your Sheet sizes instead of each song’s own"
          checked={prefs.gigUniformScale}
          onChange={(value) => setPref('gigUniformScale', value)}
        />
      </SettingsGroup>
      <PedalRows capturing={capturing} setCapturing={setCapturing} />
    </PageLayout>
  );
}

/* ── New songs ─────────────────────────────────────────────────────── */

const FLOW_CAPTIONS: Record<Preferences['newChartFlow'], string> = {
  search: 'Find it first',
  blank: 'Empty chart',
  quick: 'Type sections',
  lyrics: 'Paste lyrics',
};

export function NewSongsPage() {
  const { prefs, setPref } = usePreferences();
  const flowOptions: PictureOption<Preferences['newChartFlow']>[] = (
    ['search', 'blank', 'quick', 'lyrics'] as const
  ).map((value) => ({
    value,
    label: FLOW_LABELS[value],
    caption: FLOW_CAPTIONS[value],
    picture: <NewSongPicture kind={value} />,
  }));

  return (
    <PageLayout>
      <PictureChoice
        id="start-with"
        title="Start new songs with"
        value={prefs.newChartFlow}
        options={flowOptions}
        onChange={(value) => setPref('newChartFlow', value)}
      />
      <SettingsGroup title="Chart">
        <ChoiceSetting
          id="meter"
          label="Time signature"
          value={prefs.defaultMeter}
          options={[
            { value: '4/4', label: '4/4' },
            { value: '3/4', label: '3/4' },
            { value: '6/8', label: '6/8' },
            { value: '12/8', label: '12/8' },
            { value: '', label: 'None' },
          ]}
          onChange={(value) => setPref('defaultMeter', value)}
        />
        <ChoiceSetting
          id="find-sections"
          label="Find sections in lyrics"
          detail={prefs.autoDetectLyrics === 'chip' ? 'Offers an Auto-detect button' : undefined}
          value={prefs.autoDetectLyrics}
          options={[
            { value: 'auto', label: 'Automatically' },
            { value: 'chip', label: 'Ask' },
            { value: 'manual', label: 'Never' },
          ]}
          onChange={(value) => setPref('autoDetectLyrics', value)}
        />
      </SettingsGroup>
      <SettingsGroup title="Online">
        <ChoiceSetting
          id="song-search"
          label="Song search"
          value={prefs.searchProvider}
          options={[
            { value: 'itunes', label: 'Apple Music' },
            { value: 'musicbrainz', label: 'MusicBrainz' },
          ]}
          onChange={(value) => setPref('searchProvider', value)}
        />
        <SwitchSetting
          id="auto-fetch"
          label="Find preview and BPM"
          detail="When a song is created or opened"
          checked={prefs.autoFetchPreview}
          onChange={(value) => setPref('autoFetchPreview', value)}
        />
      </SettingsGroup>
    </PageLayout>
  );
}

/* ── Home ──────────────────────────────────────────────────────────── */

export function HomePage() {
  const { prefs, setPref } = usePreferences();
  const { library } = useWorkspace();
  const [choosing, setChoosing] = useState(false);
  const orderOptions: PictureOption<Preferences['homeOrder']>[] = (
    ['setlists-first', 'songs-first', 'pinned-first'] as const
  ).map((value) => ({
    value,
    label: HOME_ORDER_LABELS[value],
    // Which setlist this choice pins: the one picked below, or one pinned from its options.
    caption:
      value === 'pinned-first'
        ? homePinnedSetlist(library.setlists, { ...prefs, homeOrder: value })?.name
        : undefined,
    picture: <HomeOrderDiagram kind={value} />,
  }));
  const chosen = library.setlists.find((setlist) => setlist.id === prefs.pinnedSetlistId);

  return (
    <PageLayout>
      <PictureChoice
        id="home-order"
        title="Home order"
        value={prefs.homeOrder}
        options={orderOptions}
        onChange={(value) => setPref('homeOrder', value)}
      />
      <SettingsGroup>
        {prefs.homeOrder === 'pinned-first' && (
          <SettingRow
            id="pinned-setlist"
            stacked
            label="Pinned setlist"
            detail={library.setlists.length ? undefined : 'Make a setlist to pin it'}
          >
            {/* A button rather than a select, so a long setlist name wraps instead of clipping. */}
            <button
              type="button"
              className="settings-picker"
              aria-label={`Choose pinned setlist, ${chosen?.name ?? 'Latest edited'}`}
              aria-haspopup="dialog"
              disabled={!library.setlists.length}
              onClick={() => setChoosing(true)}
            >
              <span>{chosen?.name ?? 'Latest edited'}</span>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </SettingRow>
        )}
        <ChoiceSetting
          id="recent"
          label="Recent songs"
          detail="Rows of covers"
          value={prefs.recentRows}
          options={RECENT_ROWS.map((rows) => ({ value: rows, label: String(rows) }))}
          onChange={(value) => setPref('recentRows', value)}
        />
        <ChoiceSetting
          id="covers-open"
          label="Covers open"
          value={prefs.homeSongTarget}
          options={[
            { value: 'latest', label: 'Latest edit' },
            { value: 'main', label: 'Main' },
          ]}
          onChange={(value) => setPref('homeSongTarget', value)}
        />
      </SettingsGroup>
      {choosing && (
        <ChoiceDrawer
          title="Pinned setlist"
          groupLabel="Setlists"
          value={chosen?.id ?? ''}
          options={[
            { value: '', label: 'Latest edited' },
            ...library.setlists.map((setlist) => ({ value: setlist.id, label: setlist.name })),
          ]}
          onSelect={(value) => setPref('pinnedSetlistId', value || null)}
          onClose={() => setChoosing(false)}
        />
      )}
    </PageLayout>
  );
}
