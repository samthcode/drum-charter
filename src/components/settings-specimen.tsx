'use client';

import { useMemo, useRef, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { recentSongs } from '@/lib/chart-names';
import type { DrumSheet } from '@/lib/drums';
import {
  newSection,
  newSong,
  type LyricCue,
  type LyricSource,
  type Section,
  type Song,
} from '@/lib/model-core';
import { chartRowPaddingPx, resolvedSheetLines, sheetDisplayRole } from '@/lib/sheet';
import { isUntouchedLyricStart } from '@/lib/slicing-state';
import type { SettingsPageId } from '@/lib/settings-catalogue';
import { prefersReducedMotion } from '@/lib/motion';
import { InlineMusic, MusicSpecimen, MusicSummary } from './sheet-music';
import { ChartTimeline } from './chart-timeline';
import { usePreferences } from './preferences';
import { SongArt } from './song-art';
import { useClaimTouch } from './use-claim-touch';
import { useWorkspace } from './workspace';

export type SpecimenMode = 'chart' | 'lyrics';

type Specimen = {
  song: Song;
  bpm: number | null;
  meter: string;
  sections: Section[];
  source?: LyricSource;
  lyricCues?: readonly LyricCue[];
  /** Lyric stanzas for the lyrics view, one array of lines per stanza. */
  stanzas: string[][];
  demo: boolean;
};

const SPECIMEN_SECTIONS = 6;
const SPECIMEN_LINES = 12;

/** Classic 1-bar groove shown in the Settings specimen when the sample song has no attached sheet. */
const SPECIMEN_GROOVE: DrumSheet = {
  revision: 1,
  id: 'specimen-groove',
  name: 'Chorus groove',
  meter: '4/4',
  bars: [
    [
      {
        division: 2,
        hits: [
          { tick: 0, drum: 'hat' },
          { tick: 0, drum: 'kick' },
          { tick: 24, drum: 'hat' },
        ],
      },
      {
        division: 2,
        hits: [
          { tick: 0, drum: 'hat' },
          { tick: 0, drum: 'snare' },
          { tick: 24, drum: 'hat' },
        ],
      },
      {
        division: 2,
        hits: [
          { tick: 0, drum: 'hat' },
          { tick: 0, drum: 'kick' },
          { tick: 24, drum: 'hat' },
          { tick: 24, drum: 'kick' },
        ],
      },
      {
        division: 2,
        hits: [
          { tick: 0, drum: 'hat' },
          { tick: 0, drum: 'snare' },
          { tick: 24, drum: 'open' },
        ],
      },
    ],
  ],
};

function demoSections(): Section[] {
  return [
    {
      ...newSection('Verse 1', 'verse', [
        { id: 'pv-v1-1', text: 'Midnight traffic fades along the avenue', stanza: 0, time: null },
        { id: 'pv-v1-2', text: 'Low lights humming in the rear-view', stanza: 0, time: null },
      ]),
      id: 'pv-verse',
      bars: 8,
      notes: 'Rim click on 4, dry kick',
    },
    {
      ...newSection('Chorus 1', 'chorus', [
        { id: 'pv-c1-1', text: 'Hold the streetlights through the rain', stanza: 1, time: null },
        { id: 'pv-c1-2', text: 'Keep the backbeat driving straight', stanza: 1, time: null },
      ]),
      id: 'pv-chorus',
      bars: 16,
      notes: 'Open hats, crash on 1',
      cueIds: ['pv-c1-1'],
    },
    {
      ...newSection('Cue', 'unknown', []),
      id: 'pv-cue',
      cue: true,
      expression: 'Stop on 3 · tom build',
    },
    {
      ...newSection('Bridge', 'bridge', [
        { id: 'pv-b1-1', text: 'Everything slows before the drop', stanza: 2, time: null },
      ]),
      id: 'pv-bridge',
      bars: 8,
      notes: 'Half-time, ride bell',
    },
    {
      ...newSection('Chorus 2', 'chorus', [
        { id: 'pv-c2-1', text: 'Hold the streetlights through the rain', stanza: 3, time: null },
        { id: 'pv-c2-2', text: 'Bring it home and hold the line', stanza: 3, time: null },
      ]),
      id: 'pv-chorus-2',
      bars: 16,
      notes: 'Full kit, crash out',
    },
    {
      ...newSection('Outro', 'outro', []),
      id: 'pv-outro',
      bars: 4,
      notes: 'Let it ring',
    },
  ];
}

function stanzasOf(sections: readonly Section[], source?: LyricSource): string[][] {
  const fromSections = sections
    .map((section) => section.lines.map((line) => line.text).filter(Boolean))
    .filter((lines) => lines.length);
  const fromSource: string[][] = [];
  let stanza: number | null = null;
  for (const line of source?.lines ?? []) {
    if (!line.text) continue;
    if (line.stanza !== stanza) fromSource.push([]);
    stanza = line.stanza;
    fromSource.at(-1)!.push(line.text);
  }
  const stanzas = fromSections.length ? fromSections : fromSource;
  const trimmed: string[][] = [];
  let left = SPECIMEN_LINES;
  for (const stanza of stanzas) {
    if (left <= 0) break;
    trimmed.push(stanza.slice(0, left));
    left -= stanza.length;
  }
  return trimmed;
}

/** The sample for each view: a chart, and lyrics (from the same song when it has them). */
type Specimens = { chart: Specimen; lyrics: Specimen };

/**
 * A few rows of the most recently edited chart with sections, starting just before its first
 * chorus so highlights show, preferring one with lyrics. The lyrics sample is that song's
 * lyrics, else the latest song with any lyrics. A short demo song stands in for either.
 */
export function useSpecimen(): Specimens {
  const { library } = useWorkspace();
  const demoSong = useMemo(() => newSong('Midnight Drive', 'The Night Shifts'), []);
  return useMemo(() => {
    const recent = recentSongs(library.songs, library.charts, Infinity);
    // Each song's latest charted arrangement, so a newer lyrics-only one does not hide it.
    const charted = recentSongs(
      library.songs,
      library.charts.filter(
        (item) =>
          !isUntouchedLyricStart(item) && resolvedSheetLines(item.content.sections).length > 0,
      ),
      Infinity,
    );
    let chart: Specimen | null = null;
    for (const { song, chart: item } of charted) {
      const sections = resolvedSheetLines(item.content.sections);
      const chorus = sections.findIndex((section) => sheetDisplayRole(section.role) === 'chorus');
      const start = chorus > 0 ? chorus - 1 : 0;
      const slice = sections.slice(start, start + SPECIMEN_SECTIONS);
      const specimen: Specimen = {
        song,
        bpm: item.content.bpm || null,
        meter: item.content.meter,
        sections: slice,
        source: item.source,
        lyricCues: item.content.lyricCues,
        stanzas: stanzasOf(slice, item.source),
        demo: false,
      };
      chart ??= specimen;
      if (slice.some((section) => section.lines.length)) {
        chart = specimen;
        break;
      }
    }
    const demoParts = demoSections();
    const demo: Specimen = {
      song: demoSong,
      bpm: 120,
      meter: '4/4',
      sections: demoParts,
      stanzas: stanzasOf(demoParts),
      demo: true,
    };
    chart ??= demo;
    let lyrics: Specimen | null = !chart.demo && chart.stanzas.length ? chart : null;
    for (const { song, chart: item } of recent) {
      if (lyrics) break;
      const stanzas = stanzasOf([], item.source);
      if (stanzas.length)
        lyrics = {
          song,
          bpm: item.content.bpm || null,
          meter: item.content.meter,
          sections: [],
          stanzas,
          demo: false,
        };
    }
    return { chart, lyrics: lyrics ?? demo };
  }, [demoSong, library.charts, library.songs]);
}

/** Where a tap on part of the specimen leads: the page and row that change that part. */
export type SpecimenTarget = { page: SettingsPageId; row?: string };

function targetOf(element: Element | null): SpecimenTarget {
  if (element?.closest('.settings-specimen-head .song-art'))
    return { page: 'listening', row: 'listen' };
  if (element?.closest('[data-specimen-music]')) return { page: 'sheet', row: 'sheet-music-size' };
  if (element?.closest('.timeline-cue-lyric, .timeline-lyric-cues'))
    return { page: 'sheet', row: 'cues' };
  if (element?.closest('.timeline-section, .timeline-cue, .timeline-marker-slot, .timeline-node'))
    return { page: 'colours', row: 'palette' };
  return { page: 'sheet', row: 'chart-size' };
}

const SWIPE_PX = 48;

/**
 * The live sample sheet. It reads every sheet and colour setting the way a real chart does.
 * Taps find the setting behind the part tapped (`onPick`); horizontal swipes call `onSwipe`.
 * It is a picture to assistive technology: the rows below hold the same settings.
 */
export function SettingsSpecimen({
  specimen,
  mode = 'chart',
  showSheetMusic = false,
  label,
  onPick,
  onSwipe,
  toolbar,
}: {
  specimen: Specimen;
  mode?: SpecimenMode;
  /** Always render an inline stave in the specimen so Sheet music scaling has live feedback. */
  showSheetMusic?: boolean;
  label: string;
  onPick?: (target: SpecimenTarget) => void;
  onSwipe?: (direction: 1 | -1) => void;
  toolbar?: ReactNode;
}) {
  const { prefs } = usePreferences();
  const stageRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ id: number; x: number; y: number; horizontal: boolean | null } | null>(
    null,
  );
  const frameRef = useRef<HTMLDivElement>(null);
  useClaimTouch(frameRef, () => Boolean(onSwipe && gesture.current?.horizontal));
  const size = prefs.defaultChartScale;
  const interactive = Boolean(onPick || onSwipe);

  const stageStyle = {
    '--reading-scale': size / 18,
    '--lyric-size': `${prefs.defaultLyricSize}px`,
    '--row-pad': `${chartRowPaddingPx(size, prefs.chartDensity)}px`,
  } as CSSProperties;

  const drag = (dx: number) => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.style.translate = `${dx * 0.35}px 0`;
    stage.style.opacity = String(1 - Math.min(0.5, Math.abs(dx) / 400));
  };
  const settle = (direction: 1 | -1 | 0) => {
    const stage = stageRef.current;
    if (!stage) return;
    const from = { translate: stage.style.translate || '0 0', opacity: stage.style.opacity || '1' };
    stage.style.translate = '';
    stage.style.opacity = '';
    if (prefersReducedMotion()) return;
    if (direction) {
      stage.animate(
        [
          { translate: `${-direction * 28}px 0`, opacity: 0.3 },
          { translate: '0 0', opacity: 1 },
        ],
        { duration: 260, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' },
      );
    } else {
      stage.animate([from, { translate: '0 0', opacity: 1 }], {
        duration: 200,
        easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
      });
    }
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!interactive || !event.isPrimary) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, horizontal: null };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = gesture.current;
    if (!current || current.id !== event.pointerId) return;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    if (current.horizontal === null && Math.hypot(dx, dy) > 10) {
      // Mostly sideways is a swipe, as on the scrub tiles below.
      current.horizontal = Math.abs(dx) > Math.abs(dy);
      if (current.horizontal && onSwipe) event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (current.horizontal && onSwipe) drag(dx);
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const current = gesture.current;
    gesture.current = null;
    if (!current || current.id !== event.pointerId) return;
    const dx = event.clientX - current.x;
    if (current.horizontal && onSwipe) {
      const direction = Math.abs(dx) >= SWIPE_PX ? (dx < 0 ? 1 : -1) : 0;
      if (direction) onSwipe(direction);
      settle(direction);
      return;
    }
    if (current.horizontal === null && onPick) {
      onPick(targetOf(document.elementFromPoint(event.clientX, event.clientY)));
    }
  };
  const onPointerCancel = () => {
    if (gesture.current?.horizontal) settle(0);
    gesture.current = null;
  };

  const { song } = specimen;
  const meta = [specimen.bpm ? `${specimen.bpm} BPM` : '', specimen.meter]
    .filter(Boolean)
    .join(' · ');
  const chartSections = useMemo(() => {
    if (!showSheetMusic || !specimen.sections.length) return specimen.sections;
    // Lead with the Chorus row carrying one compact 1-bar groove so the full stave stays clear
    // of the fixed-height frame fade at 360px–1280px up to 120%, without misrepresenting
    // user sheets that already carry a per-placement scale.
    const ownOneBar = specimen.sections
      .flatMap((section) => section.sheets ?? [])
      .find((sheet) => !sheet.hidden && sheet.scale === undefined && sheet.bars.length === 1);
    const sampleSheet = ownOneBar ?? SPECIMEN_GROOVE;
    const chorusIndex = specimen.sections.findIndex(
      (section) => !section.cue && sheetDisplayRole(section.role) === 'chorus',
    );
    const start = chorusIndex >= 0 ? chorusIndex : 0;
    return specimen.sections.slice(start).map((section, i) => ({
      ...section,
      sheets: i === 0 ? [sampleSheet] : undefined,
    }));
  }, [showSheetMusic, specimen.sections]);
  const chartLyricCues = useMemo(() => {
    if (!showSheetMusic || !specimen.lyricCues?.length) return specimen.lyricCues;
    return specimen.lyricCues.map((cue) => (cue.sheets ? { ...cue, sheets: undefined } : cue));
  }, [showSheetMusic, specimen.lyricCues]);
  const lyricSampleSheet = useMemo(() => {
    if (!showSheetMusic) return null;
    const existing = specimen.lyricCues
      ?.flatMap((cue) => cue.sheets ?? [])
      .find((sheet) => !sheet.hidden && sheet.scale === undefined && sheet.bars.length === 1);
    return existing ?? SPECIMEN_GROOVE;
  }, [showSheetMusic, specimen.lyricCues]);
  const musicScale = prefs.defaultSheetMusicScale / 100;

  return (
    <div className="settings-specimen" data-interactive={interactive || undefined}>
      <div
        ref={frameRef}
        className="settings-specimen-frame"
        role="img"
        aria-label={label}
        data-swipe={onSwipe ? 'true' : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        <div
          ref={stageRef}
          className="settings-specimen-stage"
          data-density={prefs.chartDensity}
          data-reading-roomy={size > 24}
          data-mode={mode}
          style={stageStyle}
        >
          <div className="settings-specimen-head">
            <SongArt song={song} />
            <div>
              <strong>{song.title}</strong>
              <span className="settings-specimen-meta">
                {song.artist && <span>{song.artist}</span>}
                {meta && <span>{meta}</span>}
              </span>
            </div>
          </div>
          {mode === 'lyrics' ? (
            <MusicSpecimen scale={prefs.defaultLyricSize / 18} musicScale={musicScale}>
              <div className="lyric-sheet settings-specimen-lyrics">
                {specimen.stanzas.length ? (
                  specimen.stanzas.map((lines, index) => (
                    <div key={index} className="lyric-stanza">
                      {lines.map((line, lineIndex) => (
                        <div key={lineIndex} className="lyric-line-block">
                          <span className="lyric-line-text">{line}</span>
                          {index === 0 && lineIndex === 0 && lyricSampleSheet && (
                            <InlineMusic sheets={[lyricSampleSheet]} owner="Sample lyric cue" />
                          )}
                        </div>
                      ))}
                    </div>
                  ))
                ) : (
                  <p className="muted">This song has no lyrics yet.</p>
                )}
              </div>
            </MusicSpecimen>
          ) : showSheetMusic ? (
            <MusicSpecimen scale={size / 18} musicScale={musicScale}>
              <ChartTimeline
                sections={chartSections}
                songBpm={specimen.bpm}
                meter={specimen.meter}
                source={specimen.source}
                lyricCues={chartLyricCues}
              />
            </MusicSpecimen>
          ) : (
            <MusicSummary hidden={song.hideSheetMusic}>
              <ChartTimeline
                sections={specimen.sections}
                songBpm={specimen.bpm}
                meter={specimen.meter}
                source={specimen.source}
                lyricCues={specimen.lyricCues}
              />
            </MusicSummary>
          )}
        </div>
      </div>
      {toolbar && <div className="settings-specimen-toolbar">{toolbar}</div>}
    </div>
  );
}
