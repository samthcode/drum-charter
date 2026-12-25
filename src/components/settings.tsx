'use client';

import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import {
  ChevronLeft,
  ChevronRight,
  Drum,
  FilePlus2,
  Footprints,
  HardDrive,
  Headphones,
  House,
  ListMusic,
  Palette,
  RotateCcw,
  Rows3,
  Search,
  SlidersVertical,
  Volume2,
  X,
} from 'lucide-react';
import { pushUrl, replaceUrl } from '@/lib/navigation';
import { FIND_SONG } from '@/lib/new-chart-events';
import { prefersReducedMotion } from '@/lib/motion';
import { levelLabel, levelWords } from '@/lib/playback/mix';
import { OFF, topOf } from '@/lib/playback/settings';
import { undoReset, type Preferences, type SettingsPreset } from '@/lib/preferences-core';
import {
  SETTINGS_PAGES,
  TEXT_SIZE_MAX,
  TEXT_SIZE_MIN,
  chartScalePercent,
  groupSummary,
  listeningSummary,
  mixerSummary,
  SETTINGS_INDEX,
  resizeTogether,
  searchSettings,
  settingsHref,
  settingsPageTitle,
  settingsRowPage,
  type SettingsIndexEntry,
  type SettingsPageId,
} from '@/lib/settings-catalogue';
import { AppLink } from './app-link';
import { useBackupHealth, usePreferences } from './preferences';
import { useToast } from './toast';
import { PillSheet, usedKeyboardLast } from './ui';
import { PillAnchorLink, PillDock, PillHeroButton, PillIconCell } from './pill-dock';
import { PillMenuButton } from './shell';
import { PillSearchBar, usePillSearch } from './song-search';
import { PageLayout, ScrubTile, SettingsModeBarContext, SwitchTile } from './settings-controls';
import { PresetBar, PresetSheet, usePresets } from './settings-presets';
import { SettingsSpecimen, useSpecimen, type SpecimenTarget } from './settings-specimen';
import {
  ClickPage,
  ColoursPage,
  GigPage,
  HomePage,
  NewSongsPage,
  SheetPage,
} from './settings-pages';
import { BackupPage, backupDateLabel } from './settings-backup';
import { SoundsPage } from './settings-sounds';
import { ListeningPage } from './settings-listen';
import { MixerPage } from './settings-mixer';
import { focusInPlace } from './use-visual-viewport';

const PAGE_ICONS: Record<SettingsPageId, ReactNode> = {
  sheet: <Rows3 size={18} aria-hidden="true" />,
  colours: <Palette size={18} aria-hidden="true" />,
  click: <Drum size={18} aria-hidden="true" />,
  sounds: <Volume2 size={18} aria-hidden="true" />,
  mixer: <SlidersVertical size={18} aria-hidden="true" />,
  listening: <Headphones size={18} aria-hidden="true" />,
  gig: <Footprints size={18} aria-hidden="true" />,
  'new-songs': <FilePlus2 size={18} aria-hidden="true" />,
  home: <House size={18} aria-hidden="true" />,
  backup: <HardDrive size={18} aria-hidden="true" />,
};

const PAGE_BODIES: Record<SettingsPageId, () => ReactNode> = {
  sheet: SheetPage,
  colours: ColoursPage,
  click: ClickPage,
  sounds: SoundsPage,
  mixer: MixerPage,
  listening: ListeningPage,
  gig: GigPage,
  'new-songs': NewSongsPage,
  home: HomePage,
  backup: BackupPage,
};

/** How long the page slide takes before a linked row can be found and flashed. */
const ROUTE_SETTLE_MS = 380;
const FLASH_MS = 1600;

/** In order of preference; each is tried in turn, since one selector list matches in page order. */
const ROW_CONTROLS = [
  'summary',
  '[aria-pressed="true"]',
  'input:not(.sr-only), select, [role="slider"], [role="switch"]',
  'button',
];

/** The control a keyboard jump to `row` should land on: its marked control, else the chosen one. */
function rowControl(element: HTMLElement, row: string): HTMLElement | null {
  for (const selector of [`[data-setting-focus="${row}"]`, ...ROW_CONTROLS]) {
    const control = element.querySelector<HTMLElement>(selector);
    if (control) return control;
  }
  return null;
}

/**
 * Scrolls a row to the middle of the screen and flashes it once. A row that only shows in
 * some states (the pinned setlist) falls back to the row that reveals it. Arriving by
 * keyboard focuses the row's control; after a tap the row itself takes focus quietly, so
 * the next Tab starts there without a focus ring competing with the flash.
 */
function flashRow(row: string) {
  const parent = SETTINGS_INDEX.find((entry) => entry.id === row)?.parent;
  const element =
    document.getElementById(`setting-${row}`) ??
    (parent ? document.getElementById(`setting-${parent}`) : null);
  if (!element) return;
  if (element instanceof HTMLDetailsElement) element.open = true;
  element.scrollIntoView({
    block: 'center',
    behavior: prefersReducedMotion() ? 'instant' : 'smooth',
  });
  element.dataset.flash = 'true';
  window.setTimeout(() => delete element.dataset.flash, FLASH_MS);
  const control = usedKeyboardLast() ? rowControl(element, row) : null;
  if (control) return control.focus({ preventScroll: true });
  if (!element.hasAttribute('tabindex')) {
    element.tabIndex = -1;
    element.addEventListener('blur', () => element.removeAttribute('tabindex'), { once: true });
  }
  element.focus({ preventScroll: true });
}

function SettingsHome({ onReset }: { onReset: () => void }) {
  const { prefs, updatePrefs, setPref } = usePreferences();
  const { backupHealth, backupReminder } = useBackupHealth();
  const presets = usePresets();
  const specimen = useSpecimen().chart;
  const [editing, setEditing] = useState<SettingsPreset | null | undefined>(undefined);

  const pick = ({ page, row }: SpecimenTarget) => pushUrl(settingsHref(page, row));
  const lastBackup = backupDateLabel(backupHealth.lastBackupAt);
  const percent = chartScalePercent(prefs.defaultChartScale);

  const sizeGap = useRef(prefs.defaultLyricSize - prefs.defaultChartScale);
  function resize(next: number) {
    const sizes = resizeTogether(
      prefs.defaultChartScale,
      prefs.defaultLyricSize,
      next,
      sizeGap.current,
    );
    sizeGap.current = sizes.gap;
    updatePrefs({ defaultChartScale: sizes.chart, defaultLyricSize: sizes.lyric });
  }

  const summaries: Record<SettingsPageId, string> = {
    sheet: groupSummary('sheet', prefs),
    colours: groupSummary('colours', prefs),
    click: groupSummary('click', prefs),
    sounds: groupSummary('sounds', prefs),
    mixer: mixerSummary(prefs),
    listening: listeningSummary(prefs),
    gig: groupSummary('gig', prefs),
    'new-songs': groupSummary('new-songs', prefs),
    home: groupSummary('home', prefs),
    backup: lastBackup ? `Backed up ${lastBackup}` : 'Not backed up yet',
  };

  // Laid out like a page: on wide screens the sample stays where each page shows its own.
  const hero = (
    <div className="settings-hero">
      <SettingsSpecimen
        specimen={specimen}
        label={`${specimen.demo ? 'Sample song' : specimen.song.title} with your settings`}
        onPick={pick}
        onSwipe={presets.presets.length ? presets.step : undefined}
      />
      <p className="settings-hint" aria-hidden="true">
        {presets.presets.length > 1
          ? 'Tap to change · swipe for presets'
          : 'Tap a part to change it'}
      </p>
      <PresetBar controller={presets} onEdit={setEditing} onNew={() => setEditing(null)} />
    </div>
  );

  return (
    <>
      <PageLayout picture={hero}>
        <div className="settings-tiles" role="group" aria-label="Quick settings">
          <ScrubTile
            label="Text size"
            value={prefs.defaultChartScale}
            min={TEXT_SIZE_MIN}
            max={TEXT_SIZE_MAX}
            display={`${percent}%`}
            valueText={`Chart ${percent}%, lyrics ${prefs.defaultLyricSize} pixels`}
            onChange={resize}
          />
          <ScrubTile
            label="Volume"
            name="Click volume"
            value={prefs.clickLevel}
            min={OFF}
            max={topOf('click')}
            pxPerStep={6}
            display={prefs.clickSound === 'silent' ? 'Silent' : levelLabel(prefs.clickLevel)}
            valueText={
              prefs.clickSound === 'silent'
                ? `Silent, volume ${levelWords(prefs.clickLevel)}`
                : levelWords(prefs.clickLevel)
            }
            onChange={(value) => setPref('clickLevel', value)}
          />
          <SwitchTile
            label="True black"
            checked={prefs.oledBlack}
            onChange={(value) => setPref('oledBlack', value)}
          />
        </div>

        <nav aria-label="Settings pages">
          <ul className="settings-index">
            {SETTINGS_PAGES.map((page) => {
              const due = page.id === 'backup' && backupReminder.due;
              return (
                <li key={page.id}>
                  <AppLink href={settingsHref(page.id)} className="settings-index-row">
                    <span className="settings-index-icon">{PAGE_ICONS[page.id]}</span>
                    <span className="settings-index-copy">
                      <strong>{page.title}</strong>
                      <span>{summaries[page.id]}</span>
                    </span>
                    {due && <span className="settings-index-badge">Due</span>}
                    <ChevronRight size={18} className="settings-index-chevron" aria-hidden="true" />
                  </AppLink>
                </li>
              );
            })}
          </ul>
        </nav>

        <button type="button" className="settings-reset" onClick={onReset}>
          <RotateCcw size={14} aria-hidden="true" />
          Reset settings
        </button>
      </PageLayout>

      {editing !== undefined && (
        <PresetSheet preset={editing} onClose={() => setEditing(undefined)} />
      )}
    </>
  );
}

function SearchResults({
  query,
  results,
  onOpen,
}: {
  query: string;
  results: readonly SettingsIndexEntry[];
  onOpen: (event: MouseEvent<HTMLAnchorElement>, page: SettingsPageId, row: string) => void;
}) {
  return (
    <section className="settings-results-section" aria-labelledby="settings-results-title">
      <h2 id="settings-results-title" className="settings-group-title">
        {results.length ? 'Matching settings' : 'No matches'}
      </h2>
      {!results.length && <p className="settings-empty">Nothing matches “{query.trim()}”.</p>}
      <ul className="settings-index settings-results">
        {results.map((result) => (
          <li key={`${result.page}:${result.id}`}>
            <AppLink
              href={settingsHref(result.page, result.id)}
              className="settings-index-row"
              onClick={(event) => onOpen(event, result.page, result.id)}
            >
              <span className="settings-index-copy">
                <strong>{result.label}</strong>
                <span>{settingsPageTitle(result.page)}</span>
              </span>
              <ChevronRight size={18} className="settings-index-chevron" aria-hidden="true" />
            </AppLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function SettingsView({ page }: { page?: SettingsPageId }) {
  const { prefs, updatePrefs, resetAllPrefs } = usePreferences();
  const { showToast } = useToast();
  const [query, setQuery] = useState('');
  const [dockPanel, setDockPanel] = useState<'idle' | 'search'>('idle');
  const [modeBar, setModeBar] = useState<ReactNode>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const settingsSearchRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const search = usePillSearch();
  const trimmed = query.trim();
  const Body = page ? PAGE_BODIES[page] : null;

  // A link to a row (`/settings/sheet#lyric-size`) scrolls to it and flashes it once.
  useEffect(() => {
    const row = window.location.hash.slice(1);
    // Row ids are plain words; anything else (a stray or malformed hash) is left alone.
    if (!/^[\w-]+$/.test(row)) return;
    const home = page && settingsRowPage(page, row);
    if (home && home !== page) return replaceUrl(settingsHref(home, row));
    const timer = window.setTimeout(() => {
      flashRow(row);
      replaceUrl(window.location.pathname + window.location.search, { scroll: false });
    }, ROUTE_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [page]);

  /** Leaves search for a setting: on this page it flashes in place, otherwise its page opens. */
  const goToSetting = useCallback(
    (target: SettingsPageId, row: string) => {
      settingsSearchRef.current?.blur();
      flushSync(() => setQuery(''));
      if (target === page) flashRow(row);
      else pushUrl(settingsHref(target, row));
    },
    [page],
  );

  const openResult = useCallback(
    (event: MouseEvent<HTMLAnchorElement>, target: SettingsPageId, row: string) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      event.preventDefault();
      goToSetting(target, row);
    },
    [goToSetting],
  );

  const openSongSearch = useCallback(() => {
    flushSync(() => setDockPanel('search'));
    focusInPlace(searchInputRef.current);
  }, []);

  const closeSongSearch = useCallback(() => {
    search.clear();
    searchInputRef.current?.blur();
    setDockPanel('idle');
  }, [search]);

  useEffect(() => {
    window.addEventListener(FIND_SONG, openSongSearch);
    return () => window.removeEventListener(FIND_SONG, openSongSearch);
  }, [openSongSearch]);

  function reset() {
    const before: Preferences = structuredClone(prefs);
    resetAllPrefs();
    setResetOpen(false);
    // Reset keeps presets, so Undo leaves them too, including any saved since.
    showToast('Settings reset', {
      action: {
        label: 'Undo',
        onClick: () => updatePrefs((current) => undoReset(before, current)),
      },
    });
  }

  const results = trimmed ? searchSettings(query) : [];
  const announcement = !trimmed
    ? ''
    : results.length === 1
      ? '1 setting'
      : results.length
        ? `${results.length} settings`
        : 'No settings match';

  return (
    <div className="settings-page" data-page={page ?? 'root'}>
      <header className="setlists-heading settings-heading">
        <h1 tabIndex={-1}>{page ? settingsPageTitle(page) : 'Settings'}</h1>
      </header>
      <p className="sr-only" role="status">
        {announcement}
      </p>

      {trimmed ? (
        <SearchResults query={query} results={results} onOpen={openResult} />
      ) : Body ? (
        <SettingsModeBarContext.Provider value={setModeBar}>
          <Body />
        </SettingsModeBarContext.Provider>
      ) : (
        <SettingsHome onReset={() => setResetOpen(true)} />
      )}

      <PillDock
        modeBar={modeBar ?? undefined}
        activePanel={dockPanel}
        onClosePanel={closeSongSearch}
        above={dockPanel === 'search' ? search.results : undefined}
        anchor={
          page ? (
            <PillAnchorLink href="/settings" label="Back to Settings">
              <ChevronLeft size={20} aria-hidden="true" />
            </PillAnchorLink>
          ) : (
            <PillMenuButton />
          )
        }
        idle={
          <>
            <form
              className="pill-search-form"
              role="search"
              onSubmit={(event) => {
                event.preventDefault();
                const [first] = results;
                if (first) goToSetting(first.page, first.id);
              }}
            >
              <Search size={15} className="pill-search-icon" aria-hidden="true" />
              <input
                ref={settingsSearchRef}
                type="search"
                enterKeyHint="go"
                aria-label="Search settings"
                placeholder="Search settings"
                value={query}
                onChange={(event) => {
                  if (!query && event.target.value.trim() && window.scrollY > 0) {
                    window.scrollTo({ top: 0, behavior: 'instant' });
                  }
                  setQuery(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && !event.nativeEvent.isComposing && query) {
                    event.preventDefault();
                    setQuery('');
                  }
                }}
              />
              {query && (
                <button
                  type="button"
                  className="pill-search-clear"
                  aria-label="Clear search"
                  onClick={() => {
                    setQuery('');
                    focusInPlace(settingsSearchRef.current);
                  }}
                >
                  <X size={15} aria-hidden="true" />
                </button>
              )}
            </form>
            {!page && (
              <PillIconCell label="Search songs" divided onClick={openSongSearch}>
                <ListMusic size={17} aria-hidden="true" />
              </PillIconCell>
            )}
          </>
        }
        panels={[
          {
            id: 'search',
            content: (
              <PillSearchBar search={search} inputRef={searchInputRef} onEscape={closeSongSearch} />
            ),
          },
        ]}
      />

      {resetOpen && (
        <PillSheet
          title="Reset settings?"
          onClose={() => setResetOpen(false)}
          closeLabel="Cancel"
          actions={
            <>
              <span className="pill-sheet-context">You can undo</span>
              <PillHeroButton kind="danger" onClick={reset}>
                <RotateCcw size={14} aria-hidden="true" />
                Reset
              </PillHeroButton>
            </>
          }
        >
          <p>Every setting goes back to how it started. Your presets and library stay.</p>
        </PillSheet>
      )}
    </div>
  );
}
