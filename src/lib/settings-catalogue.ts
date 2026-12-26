import { levelLabel } from './playback/mix';
import { KIT_NAMES } from './playback/settings';
import { LISTEN_PROVIDER_NAMES, listenOrder } from './listen';
import type { Preferences, SettingsGroup } from './preferences-core';

/**
 * Settings pages in the order the root lists them. Each preset group is one page. The mixer sets
 * what Click and Drum sounds hold, so it is in their presets. Listening and Backup hold personal
 * choices and records, which presets never touch.
 */
export const SETTINGS_PAGES = [
  { id: 'sheet', title: 'Sheet' },
  { id: 'colours', title: 'Colours & motion' },
  { id: 'click', title: 'Click' },
  { id: 'sounds', title: 'Drum sounds' },
  { id: 'mixer', title: 'Mixer' },
  { id: 'listening', title: 'Listening' },
  { id: 'gig', title: 'Gig' },
  { id: 'new-songs', title: 'New songs' },
  { id: 'home', title: 'Home' },
  { id: 'backup', title: 'Backup & storage' },
] as const satisfies readonly {
  id: SettingsGroup | 'mixer' | 'listening' | 'backup';
  title: string;
}[];

export type SettingsPageId = (typeof SETTINGS_PAGES)[number]['id'];

export function isSettingsPageId(value: string): value is SettingsPageId {
  return SETTINGS_PAGES.some((page) => page.id === value);
}

export function settingsPageTitle(id: SettingsPageId): string {
  return SETTINGS_PAGES.find((page) => page.id === id)!.title;
}

/** A page link; `row` names a setting to scroll to and flash once the page opens. */
export function settingsHref(page: SettingsPageId, row?: string): string {
  return `/settings/${page}${row ? `#${row}` : ''}`;
}

export type SettingsIndexEntry = {
  /** Row ID on its page; also the hash that flashes it. */
  id: string;
  page: SettingsPageId;
  label: string;
  keywords: string;
  /** Row to flash instead when this one is hidden, e.g. the pinned setlist under Home order. */
  parent?: string;
};

/**
 * Where a row's link should lead: the page it was made for, or the row's own page if it has
 * moved since. Saved links and other pages' links to a moved row keep working.
 */
export function settingsRowPage(page: SettingsPageId, row: string): SettingsPageId {
  const pages = SETTINGS_INDEX.filter((entry) => entry.id === row).map((entry) => entry.page);
  return !pages.length || pages.includes(page) ? page : pages[0];
}

/** Every setting row, for Settings search. Keywords hold other words people use for it. */
export const SETTINGS_INDEX: readonly SettingsIndexEntry[] = [
  {
    id: 'opens-in',
    page: 'sheet',
    label: 'Songs open in',
    keywords: 'default view smart chart lyrics start',
  },
  {
    id: 'chart-size',
    page: 'sheet',
    label: 'Chart text size',
    keywords: 'scale font zoom bigger smaller percent',
  },
  {
    id: 'lyric-size',
    page: 'sheet',
    label: 'Lyric text size',
    keywords: 'font words zoom bigger smaller pixels',
  },
  {
    id: 'sheet-music-size',
    page: 'sheet',
    label: 'Sheet music size',
    keywords: 'scale score stave notation drum width bigger smaller percent',
  },
  {
    id: 'row-spacing',
    page: 'sheet',
    label: 'Row spacing',
    keywords: 'density compact standard padding dividers columns',
  },
  {
    id: 'side-by-side',
    page: 'sheet',
    label: 'Chart and lyrics side by side',
    keywords: 'wide screen layout paired both desktop tablet',
  },
  {
    id: 'cues',
    page: 'sheet',
    label: 'Lyric cues in chart',
    keywords: 'pinned lines written cues hide show',
  },
  {
    id: 'numbering',
    page: 'sheet',
    label: 'Section numbers',
    keywords: 'verse 1 chorus 2 numbering labels',
  },
  {
    id: 'sheet-music-paste',
    page: 'sheet',
    label: 'Sheet music paste',
    keywords:
      'copy clipboard drum editor score notation steps subdivisions beats bars new bar overwrite replace',
  },
  {
    id: 'cross-stick',
    page: 'sheet',
    label: 'Cross-stick notehead',
    keywords: 'rim click side stick snare drum notation symbol x circled sheet music score',
  },
  {
    id: 'timing-inspector',
    page: 'sheet',
    label: 'Timing inspector',
    keywords: 'debug diagnostics estimates bars confidence bpm lyrics sections',
  },
  {
    id: 'palette',
    page: 'colours',
    label: 'Section colours',
    keywords: 'palette orchid high-vis mono highlight theme bright stage outdoor',
  },
  {
    id: 'highlight',
    page: 'colours',
    label: 'Highlight automatically',
    keywords: 'chorus bridge highlight default marker',
  },
  {
    id: 'true-black',
    page: 'colours',
    label: 'True black',
    keywords: 'oled dark background black glare stage',
  },
  {
    id: 'motion',
    page: 'colours',
    label: 'Reduce motion',
    keywords: 'animation movement accessibility',
  },
  {
    id: 'sound',
    page: 'click',
    label: 'Click sound',
    keywords: 'metronome woodblock rim beep silent',
  },
  { id: 'volume', page: 'click', label: 'Click volume', keywords: 'loud quiet metronome level' },
  {
    id: 'count-in',
    page: 'click',
    label: 'Count-in',
    keywords: 'call-in bars none off length 1 2 3 4 play',
  },
  {
    id: 'play-click',
    page: 'click',
    label: 'Click during Play',
    keywords: 'metronome continuous click track follow auto scroll',
  },
  { id: 'accent', page: 'click', label: 'Accent beat 1', keywords: 'downbeat emphasis' },
  {
    id: 'flash',
    page: 'click',
    label: 'Flash screen edges',
    keywords: 'visual beat pulse light silent',
  },
  {
    id: 'tap-tempo',
    page: 'click',
    label: 'Taps to set tempo',
    keywords: 'bpm tap tempo smoothing',
  },
  {
    id: 'stop-audio',
    page: 'click',
    label: 'Stop when Audio closes',
    keywords: 'preview recording ribbon playback',
  },
  {
    id: 'kit',
    page: 'sounds',
    label: 'Drum kit',
    keywords:
      'playback play score sheet music audio samples studio heavy jazz vintage brushes electronic machine 808',
  },
  {
    id: 'kit-parts',
    page: 'mixer',
    label: 'Mix levels and kits',
    keywords:
      'instrument swap snare kick cymbals hi-hat toms ride cowbell mixer balance quieter louder volume playback drums click recording fader mute',
  },
  { id: 'room', page: 'mixer', label: 'Room', keywords: 'reverb ambience echo space dry wet' },
  {
    id: 'humanise',
    page: 'mixer',
    label: 'Human feel',
    keywords: 'humanise humanize timing loose robotic machine tight groove',
  },
  {
    id: 'swing',
    page: 'sounds',
    label: 'Swing amount',
    keywords: 'shuffle triplet feel jazz straight',
  },
  {
    id: 'audition',
    page: 'sounds',
    label: 'Hear notes as you write',
    keywords: 'audition preview tap drum pad editor sound mute silent',
  },
  {
    id: 'play-grooves',
    page: 'sounds',
    label: 'Hear scores when playing charts',
    keywords: 'grooves with the chart follow sections backing attached sheet music',
  },
  {
    id: 'through-silent',
    page: 'sounds',
    label: 'Play when the phone is silent',
    keywords: 'iphone ipad mute ring switch silent mode',
  },
  {
    id: 'sound-credits',
    page: 'sounds',
    label: 'Sound credits',
    keywords: 'licence license samples recordings attribution drumgizmo karoryfer',
  },
  {
    id: 'listen',
    page: 'listening',
    label: 'Tap to listen on',
    keywords:
      'listen on open in play cover art default apple music spotify youtube deezer tidal amazon soundcloud service streaming',
  },
  {
    id: 'listen-services',
    page: 'listening',
    label: 'Listen on services',
    keywords:
      'hold for cover art sheet show hide choose order reorder apple music spotify youtube deezer tidal amazon soundcloud streaming',
  },
  {
    id: 'reference-skip',
    page: 'listening',
    label: 'Skip interval',
    keywords: 'reference audio video youtube playback seconds jump forward back rewind',
  },
  {
    id: 'drum-videos',
    page: 'listening',
    label: 'Drum videos',
    keywords: 'drum covers drum cams drummer youtube videos playthrough listen on',
  },
  {
    id: 'screen-awake',
    page: 'gig',
    label: 'Keep screen awake',
    keywords: 'wake lock sleep lock dim',
  },
  {
    id: 'focus',
    page: 'gig',
    label: 'Start gigs in Focus',
    keywords: 'focus mode hide chrome full screen',
  },
  {
    id: 'swipe',
    page: 'gig',
    label: 'Swipe between songs',
    keywords: 'gesture navigation next previous',
  },
  {
    id: 'same-size',
    page: 'gig',
    label: 'Same text size for every song',
    keywords: 'uniform scale consistent',
  },
  { id: 'up-next', page: 'gig', label: 'Show up next', keywords: 'next song peek' },
  {
    id: 'estimates',
    page: 'gig',
    label: 'Mark estimated bars',
    keywords: 'question mark uncertain guess bar count',
  },
  {
    id: 'pedals',
    page: 'gig',
    label: 'Pedals and keys',
    keywords:
      'foot pedal bluetooth keyboard airturn pageflip page down up space bindings shortcut count-in play',
  },
  {
    id: 'start-with',
    page: 'new-songs',
    label: 'Start new songs with',
    keywords: 'new chart flow search blank quick input lyrics only create',
  },
  {
    id: 'meter',
    page: 'new-songs',
    label: 'Time signature',
    keywords: 'meter 4/4 3/4 6/8 12/8 default',
  },
  {
    id: 'find-sections',
    page: 'new-songs',
    label: 'Find sections in lyrics',
    keywords: 'auto-detect structure detection analyse',
  },
  {
    id: 'song-search',
    page: 'new-songs',
    label: 'Song search',
    keywords: 'catalogue provider apple itunes musicbrainz',
  },
  {
    id: 'auto-fetch',
    page: 'new-songs',
    label: 'Find preview and BPM',
    keywords: 'audio recording tempo lookup automatic fetch',
  },
  {
    id: 'home-order',
    page: 'home',
    label: 'Home order',
    keywords: 'setlists songs first pinned layout',
  },
  {
    id: 'pinned-setlist',
    page: 'home',
    label: 'Pinned setlist',
    keywords: 'pin gig card',
    parent: 'home-order',
  },
  { id: 'recent', page: 'home', label: 'Recent songs', keywords: 'recents rows count limit grid' },
  {
    id: 'covers-open',
    page: 'home',
    label: 'Covers open',
    keywords: 'main arrangement crown latest edit',
  },
  {
    id: 'back-up',
    page: 'backup',
    label: 'Back up library',
    keywords: 'download export save json backup',
  },
  {
    id: 'restore',
    page: 'backup',
    label: 'Restore from a backup',
    keywords: 'import open file json project',
  },
  { id: 'reminder', page: 'backup', label: 'Backup reminder', keywords: 'nudge monthly edits' },
  {
    id: 'include-settings',
    page: 'backup',
    label: 'Include settings and presets',
    keywords: 'preferences presets',
  },
  {
    id: 'offline',
    page: 'backup',
    label: 'Install DrumCharter',
    keywords: 'install app home screen pwa aeroplane airplane offline dock',
  },
  {
    id: 'storage',
    page: 'backup',
    label: 'Storage on this device',
    keywords: 'indexeddb persistent browser saved',
  },
  {
    id: 'privacy',
    page: 'backup',
    label: 'Privacy and music sources',
    keywords: 'lrclib deezer freqblog data credits',
  },
  {
    id: 'deleted',
    page: 'backup',
    label: 'Recently deleted',
    keywords: 'trash restore recover bin',
  },
  {
    id: 'delete',
    page: 'backup',
    label: 'Delete library',
    keywords: 'erase clear remove everything',
  },
];

/**
 * Rows whose label, keywords or page title contain every word of the query. Rows whose label
 * starts with the query come first, then labels with a word starting with it, so Enter opens
 * the row people mean.
 */
export function searchSettings(query: string): SettingsIndexEntry[] {
  const needle = query.trim().toLowerCase();
  const tokens = needle.split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const rank = (entry: SettingsIndexEntry) => {
    const label = entry.label.toLowerCase();
    if (label.startsWith(needle)) return 0;
    if (label.split(/[\s/-]+/).some((word) => word.startsWith(tokens[0]))) return 1;
    return 2;
  };
  return SETTINGS_INDEX.filter((entry) => {
    const haystack =
      `${entry.label} ${entry.keywords} ${settingsPageTitle(entry.page)}`.toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  })
    .map((entry, index) => ({ entry, index, rank: rank(entry) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ entry }) => entry);
}

export const VIEW_LABELS: Record<Preferences['defaultView'], string> = {
  smart: 'Smart',
  chart: 'Chart',
  lyrics: 'Lyrics',
};
export const PALETTE_LABELS: Record<Preferences['highlightPalette'], string> = {
  orchid: 'Orchid',
  highvis: 'High-vis',
  minimal: 'Mono',
};
export const SOUND_LABELS: Record<Preferences['clickSound'], string> = {
  woodblock: 'Woodblock',
  rim: 'Rim',
  beep: 'Beep',
  silent: 'Silent',
};
export const COUNT_IN_LABELS: Record<Preferences['countInLength'], string> = {
  none: 'None',
  call: 'Call-in',
  '1bar': '1 bar',
  '2bars': '2 bars',
};
export const AWAKE_LABELS: Record<Preferences['keepAwake'], string> = {
  gig: 'In gigs',
  sheets: 'Always',
  off: 'Off',
};
export const FLOW_LABELS: Record<Preferences['newChartFlow'], string> = {
  search: 'Search',
  blank: 'Blank chart',
  quick: 'Quick input',
  lyrics: 'Lyrics only',
};
export const HOME_ORDER_LABELS: Record<Preferences['homeOrder'], string> = {
  'setlists-first': 'Setlists first',
  'songs-first': 'Songs first',
  'pinned-first': 'Pinned setlist',
};

/** Chart scale reads as a percentage of the 18px original. */
export function chartScalePercent(size: number): number {
  return Math.round((size / 18) * 100);
}

export const TEXT_SIZE_MIN = 14;
export const TEXT_SIZE_MAX = 30;
const clampTextSize = (size: number) => Math.max(TEXT_SIZE_MIN, Math.min(TEXT_SIZE_MAX, size));

/**
 * The Text size tile moves chart and lyric size together. `gap` is the lyric size less the
 * chart size as the user last set them. It survives a clamp at either end, so sliding to the
 * smallest size and back puts both where they were; a gap that no longer matches (a preset
 * or the Sheet page changed one size) is read afresh.
 */
export function resizeTogether(chart: number, lyric: number, next: number, gap: number) {
  const kept = clampTextSize(chart + gap) === lyric ? gap : lyric - chart;
  return { chart: next, lyric: clampTextSize(next + kept), gap: kept };
}

/** The mixer's line in the root list. */
export function mixerSummary({ playback, clickLevel }: Preferences): string {
  return `Drums ${levelLabel(playback.levels.drums ?? 0)} · Click ${levelLabel(clickLevel)}`;
}

/** Listening's line in the root list. It has no preset, so it is not a group. */
export function listeningSummary(prefs: Preferences): string {
  const services = listenOrder(prefs).length;
  return `${LISTEN_PROVIDER_NAMES[prefs.listenProvider]} · ${services} ${services === 1 ? 'service' : 'services'}`;
}

/** A short reading of a page's current values, for the root list and the preset sheet. */
export function groupSummary(group: SettingsGroup, prefs: Preferences): string {
  switch (group) {
    case 'sheet':
      return [
        VIEW_LABELS[prefs.defaultView],
        `${chartScalePercent(prefs.defaultChartScale)}%`,
        prefs.defaultSheetMusicScale !== 100 ? `Music ${prefs.defaultSheetMusicScale}%` : '',
        prefs.chartDensity === 'compact' ? 'Compact' : '',
      ]
        .filter(Boolean)
        .join(' · ');
    case 'colours':
      return [PALETTE_LABELS[prefs.highlightPalette], prefs.oledBlack ? 'True black' : '']
        .filter(Boolean)
        .join(' · ');
    case 'click':
      return prefs.clickSound === 'silent'
        ? 'Silent'
        : `${SOUND_LABELS[prefs.clickSound]} · ${levelLabel(prefs.clickLevel)}`;
    case 'sounds':
      return [
        Object.keys(prefs.playback.parts).length ? 'Mixed kits' : KIT_NAMES[prefs.playback.kit],
        prefs.playback.grooves ? 'With charts' : '',
      ]
        .filter(Boolean)
        .join(' · ');
    case 'gig':
      return [
        prefs.keepAwake === 'off'
          ? 'Screen may sleep'
          : prefs.keepAwake === 'sheets'
            ? 'Always awake'
            : 'Awake in gigs',
        prefs.gigStartFocus ? 'Focus' : '',
      ]
        .filter(Boolean)
        .join(' · ');
    case 'new-songs':
      return `${FLOW_LABELS[prefs.newChartFlow]} · ${prefs.defaultMeter || 'No meter'}`;
    case 'home':
      return HOME_ORDER_LABELS[prefs.homeOrder];
  }
}
