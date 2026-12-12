'use client';

import { LISTEN_PROVIDER_NAMES, LISTEN_PROVIDERS } from '@/lib/listen';
import { checkOffline, serviceWorkers } from '@/lib/offline';
import { EXPORT_LAYOUTS } from '@/lib/export';
import '../app/preferences.css';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import {
  ArrowLeftRight,
  Check,
  Download,
  Footprints,
  HardDrive,
  Home,
  Keyboard,
  Layers,
  PenLine,
  Play,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import { type Backup, type Section } from '@/lib/model';
import { toggleLyricCue } from '@/lib/lyric-links';
import { MAX_BACKUP_BYTES } from '@/lib/library-store';
import { downloadLibraryBackup } from '@/lib/backup';
import { pluralize } from '@/lib/format';
import { COLLECTION_SORTS } from '@/lib/collection-sort';
import { beatsPerBar, startCountInLoop } from '@/lib/count-in';
import {
  BAR_SUGGESTION_OPTIONS,
  DEFAULT_PREFERENCES,
  STAGE_PROFILES,
  formatKeyCode,
  type Preferences,
  type StageProfileId,
} from '@/lib/preferences-core';
import { useWorkspace, useWorkspaceStatus } from './workspace';
import { useBackupHealth, usePreferences } from './preferences';
import { useToast } from './toast';
import { Button, Busy, ErrorMessage, Field, PillSheet, type PillSheetHandle, Switch } from './ui';
import { PillCell, PillDock, PillHeroButton, PillIconCell } from './pill-dock';
import { PillMenuButton } from './shell';
import { FIND_SONG } from '@/lib/new-chart-events';
import { PillSearchBar, usePillSearch } from './song-search';
import {
  CompactPreviewDock,
  createPreviewSections,
  PreferencesPreview,
  type PreviewMode,
} from './preferences-preview';

type CategoryId = 'all' | 'reading' | 'editing' | 'audio' | 'gig' | 'library' | 'print' | 'data';

const CATEGORIES: readonly { id: CategoryId; label: string; shortLabel: string }[] = [
  { id: 'all', label: 'All', shortLabel: 'All' },
  { id: 'reading', label: 'Sheet', shortLabel: 'Sheet' },
  { id: 'editing', label: 'Editor', shortLabel: 'Editor' },
  { id: 'audio', label: 'Audio & BPM', shortLabel: 'Audio' },
  { id: 'gig', label: 'Gig & Pedals', shortLabel: 'Gig' },
  { id: 'library', label: 'Home & Sort', shortLabel: 'Home' },
  { id: 'print', label: 'Print', shortLabel: 'Print' },
  { id: 'data', label: 'Install, Storage & Backups', shortLabel: 'Storage' },
];

type PedalPrefKey = 'pedalNext' | 'pedalPrev' | 'pedalCountIn' | 'pedalToggleView';

const PEDAL_ROWS: readonly {
  key: PedalPrefKey;
  label: string;
  hint: string;
  presets: readonly string[];
}[] = [
  {
    key: 'pedalNext',
    label: 'Next song',
    hint: 'Advance in gig running order',
    presets: ['PageDown', 'ArrowRight', 'ArrowDown', 'Enter'],
  },
  {
    key: 'pedalPrev',
    label: 'Previous song',
    hint: 'Step back in gig running order',
    presets: ['PageUp', 'ArrowLeft', 'ArrowUp', 'Backspace'],
  },
  {
    key: 'pedalCountIn',
    label: 'Toggle count-in',
    hint: 'Start or stop the live click',
    presets: ['Space', 'KeyC', 'KeyM', ''],
  },
  {
    key: 'pedalToggleView',
    label: 'Switch Chart / Lyrics',
    hint: 'Flip between timeline and lyric sheet',
    presets: ['KeyV', 'KeyL', 'KeyB', ''],
  },
];

const IGNORED_CAPTURE_CODES = new Set([
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
]);

const PANEL_META = {
  sheet: {
    category: 'reading' as const,
    keywords:
      'sheet typography default view smart chart lyrics last wide layout paired both single scale size font density compact standard padding spacing pinned cues inline',
  },
  atmosphere: {
    category: 'reading' as const,
    keywords:
      'stage atmosphere colour color tokens highlight palette orchid high-vis minimal mono chorus bridge manual oled black canvas reduce motion animation',
  },
  authoring: {
    category: 'editing' as const,
    keywords:
      'authoring editor new chart flow search catalog blank quick script lyrics auto-detect chip manual meter 4/4 3/4 6/8 12/8 time signature beat unit bar count chips 4 8 12 16 24 32 section numbering',
  },
  audio: {
    category: 'audio' as const,
    keywords:
      'tempo audio bpm freqblog count-in metronome deck 120 click sound woodblock rim electronic silent visual only accent beat one flash length 1 bar 2 bars continuous volume tap tempo ribbon collapse listen on open in apple music spotify youtube deezer tidal amazon soundcloud service provider streaming cover art',
  },
  gig: {
    category: 'gig' as const,
    keywords:
      'gig mode stage keep awake screen wake lock focus swipe navigation uniform scale up next peek foot pedal keyboard binding bluetooth airturn pageflip page down up space',
  },
  library: {
    category: 'library' as const,
    keywords:
      'home library discovery order songs setlists pinned recent limit crown main chart latest edited sort name date arrangements search provider itunes musicbrainz preview auto-fetch',
  },
  print: {
    category: 'print' as const,
    keywords:
      'print pdf setlist paper size a4 us letter aspect lyrics opening line pinned cues density comfortable compact monochrome ink saver',
  },
  data: {
    category: 'data' as const,
    keywords:
      'install installed drumcharter app pwa offline ready readiness use setup mode aeroplane airplane add to home screen open as web app safari iphone ipad android chrome desktop mac dock storage saved device indexeddb persistent browser backup restore download json import export reminder edits monthly preferences privacy music sources lrclib deezer freqblog credit danger zone delete local library clear',
  },
};

function subscribeNoop() {
  return () => {};
}

function getWakeLockSupport(): boolean | null {
  if (typeof navigator === 'undefined') return null;
  return 'wakeLock' in navigator;
}

function getWakeLockServer(): boolean | null {
  return null;
}

function formatBackupDate(iso: string | null): string {
  if (!iso) return 'Never backed up on this device';
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return 'Last backup recorded';
  try {
    return `Last backup ${new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(parsed))}`;
  } catch {
    return `Last backup ${iso.slice(0, 10)}`;
  }
}

function countDiffs(prefs: Preferences, keys: readonly (keyof Preferences)[]): number {
  let count = 0;
  for (const key of keys) {
    if (JSON.stringify(prefs[key]) !== JSON.stringify(DEFAULT_PREFERENCES[key])) count++;
  }
  return count;
}

/* ── Compact Reusable Inspector Controls ─────────────────────────── */

function SwitchRow({
  label,
  hint,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  const labelId = useId();
  const hintId = useId();
  return (
    <div className="prefs-switch-row" data-disabled={disabled ? 'true' : undefined}>
      <div className="prefs-switch-copy">
        <span id={labelId} className="prefs-control-label">
          {label}
        </span>
        {hint && (
          <span id={hintId} className="prefs-control-hint">
            {hint}
          </span>
        )}
      </div>
      <Switch
        checked={checked}
        aria-labelledby={labelId}
        aria-describedby={hint ? hintId : undefined}
        disabled={disabled}
        onChange={onChange}
      />
    </div>
  );
}

function SegmentedControl<T extends string | number>({
  label,
  hint,
  value,
  options,
  onChange,
  compact = false,
}: {
  label: string;
  hint?: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (next: T) => void;
  compact?: boolean;
}) {
  const labelId = useId();
  return (
    <div className="prefs-control">
      <div className="prefs-control-head">
        <span id={labelId} className="prefs-control-label">
          {label}
        </span>
        {hint && <span className="prefs-control-hint">{hint}</span>}
      </div>
      <div
        className={`prefs-seg${compact ? ' prefs-seg-compact' : ''}`}
        role="group"
        aria-labelledby={labelId}
      >
        {options.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={String(opt.value)}
              type="button"
              className="prefs-seg-btn"
              aria-pressed={active}
              data-active={active ? 'true' : undefined}
              onClick={() => onChange(opt.value)}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function RangeRow({
  label,
  hint,
  min,
  max,
  step = 1,
  value,
  display,
  onChange,
}: {
  label: string;
  hint?: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  display: string;
  onChange: (next: number) => void;
}) {
  const id = useId();
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return (
    <div className="prefs-range">
      <div className="prefs-range-head">
        <label htmlFor={id} className="prefs-control-label">
          {label}
        </label>
        <output htmlFor={id} className="prefs-range-value">
          {display}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ '--range-fill': `${pct}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {hint && <span className="prefs-control-hint">{hint}</span>}
    </div>
  );
}

function PanelHeader({
  icon,
  title,
  subtitle,
  modified = 0,
}: {
  icon: ReactNode;
  title: string;
  subtitle: string;
  modified?: number;
}) {
  return (
    <div className="prefs-card-head">
      <div className="prefs-card-top">
        <span className="prefs-card-icon" aria-hidden="true">
          {icon}
        </span>
        {modified > 0 && (
          <span className="prefs-mod-pill" aria-label={`${modified} customised in ${title}`}>
            {modified} customised
          </span>
        )}
      </div>
      <div className="prefs-card-title">
        <h2>{title}</h2>
        <p className="prefs-card-sub">{subtitle}</p>
      </div>
    </div>
  );
}

/* ── Pictographic Mini-Diagrams ─────────────────────────────────── */

function ProfileIcon({ id }: { id: StageProfileId }) {
  if (id === 'rehearsal') {
    return (
      <svg viewBox="0 0 24 24" className="prefs-picto" aria-hidden="true">
        <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <circle cx="12" cy="12" r="3" fill="currentColor" />
        <path d="M12 4v2M12 18v2M4 12h2M18 12h2" stroke="currentColor" strokeWidth="1.4" />
      </svg>
    );
  }
  if (id === 'gig') {
    return (
      <svg viewBox="0 0 24 24" className="prefs-picto" aria-hidden="true">
        <path
          d="M13 3L5.5 13h5.5l-1 8 8.5-10h-5.5L13 3z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className="prefs-picto" aria-hidden="true">
      <rect
        x="4"
        y="4"
        width="16"
        height="16"
        rx="3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path
        d="M8 9h8M8 13h5M8 17h7"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ViewWireframe({ kind }: { kind: Preferences['defaultView'] }) {
  if (kind === 'smart') {
    return (
      <svg viewBox="0 0 64 42" className="prefs-wire-svg" aria-hidden="true">
        <line
          x1="12"
          y1="6"
          x2="12"
          y2="36"
          stroke="currentColor"
          strokeOpacity="0.35"
          strokeWidth="1.2"
        />
        <circle cx="12" cy="12" r="2.2" fill="#a9c5b8" />
        <circle cx="12" cy="22" r="3" fill="none" stroke="#b997e8" strokeWidth="1.4" />
        <circle cx="12" cy="22" r="1.2" fill="#b997e8" />
        <rect
          x="18"
          y="10"
          width="16"
          height="3.5"
          rx="1.5"
          fill="currentColor"
          fillOpacity="0.65"
        />
        <rect x="18" y="20" width="18" height="3.5" rx="1.5" fill="#b997e8" fillOpacity="0.85" />
        <line
          x1="41"
          y1="7"
          x2="41"
          y2="35"
          stroke="currentColor"
          strokeOpacity="0.18"
          strokeDasharray="2 2"
        />
        <rect x="45" y="11" width="12" height="2.4" rx="1" fill="currentColor" fillOpacity="0.55" />
        <rect x="45" y="16" width="10" height="2.4" rx="1" fill="currentColor" fillOpacity="0.35" />
        <rect x="45" y="23" width="13" height="2.4" rx="1" fill="#b997e8" fillOpacity="0.7" />
        <rect x="45" y="28" width="9" height="2.4" rx="1" fill="currentColor" fillOpacity="0.35" />
      </svg>
    );
  }
  if (kind === 'chart') {
    return (
      <svg viewBox="0 0 64 42" className="prefs-wire-svg" aria-hidden="true">
        <line
          x1="13"
          y1="6"
          x2="13"
          y2="36"
          stroke="currentColor"
          strokeOpacity="0.38"
          strokeWidth="1.2"
        />
        <circle cx="13" cy="11" r="2.2" fill="#a9c5b8" />
        <rect x="20" y="9" width="15" height="3.5" rx="1.5" fill="currentColor" fillOpacity="0.7" />
        <rect x="40" y="9" width="14" height="3.5" rx="1.5" fill="currentColor" fillOpacity="0.3" />
        <circle cx="13" cy="21" r="3.2" fill="none" stroke="#b997e8" strokeWidth="1.4" />
        <circle cx="13" cy="21" r="1.2" fill="#b997e8" />
        <rect x="20" y="19" width="34" height="4" rx="2" fill="#b997e8" fillOpacity="0.28" />
        <rect x="20" y="19.4" width="16" height="3.2" rx="1.5" fill="#b997e8" />
        <rect
          x="10.8"
          y="29"
          width="4.4"
          height="4.4"
          rx="0.8"
          transform="rotate(45 13 31.2)"
          fill="#ec8da6"
        />
        <rect x="20" y="29.5" width="26" height="3.2" rx="1.5" fill="#ec8da6" fillOpacity="0.7" />
      </svg>
    );
  }
  if (kind === 'lyrics') {
    return (
      <svg viewBox="0 0 64 42" className="prefs-wire-svg" aria-hidden="true">
        <rect x="10" y="8" width="18" height="3" rx="1.5" fill="#b997e8" fillOpacity="0.85" />
        <rect
          x="10"
          y="14"
          width="42"
          height="2.6"
          rx="1.2"
          fill="currentColor"
          fillOpacity="0.65"
        />
        <rect
          x="10"
          y="19.5"
          width="36"
          height="2.6"
          rx="1.2"
          fill="currentColor"
          fillOpacity="0.45"
        />
        <rect
          x="10"
          y="26.5"
          width="44"
          height="2.6"
          rx="1.2"
          fill="currentColor"
          fillOpacity="0.65"
        />
        <rect
          x="10"
          y="32"
          width="31"
          height="2.6"
          rx="1.2"
          fill="currentColor"
          fillOpacity="0.4"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 64 42" className="prefs-wire-svg" aria-hidden="true">
      <circle
        cx="32"
        cy="21"
        r="12"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.5"
        strokeWidth="1.5"
      />
      <path
        d="M32 14v7l5 3"
        fill="none"
        stroke="#b997e8"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M20 14l-2 4 4-1"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.6"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ClickSoundPictogram({ kind }: { kind: Preferences['clickSound'] }) {
  if (kind === 'woodblock') {
    return (
      <svg viewBox="0 0 40 28" className="prefs-sound-svg" aria-hidden="true">
        <rect
          x="6"
          y="7"
          width="28"
          height="14"
          rx="4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        />
        <line
          x1="11"
          y1="14"
          x2="29"
          y2="14"
          stroke="#f2cd84"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (kind === 'rim') {
    return (
      <svg viewBox="0 0 40 28" className="prefs-sound-svg" aria-hidden="true">
        <ellipse
          cx="20"
          cy="16"
          rx="13"
          ry="6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        />
        <path d="M12 6l12 8" stroke="#b997e8" strokeWidth="2" strokeLinecap="round" />
        <circle cx="25" cy="14.5" r="2" fill="#b997e8" />
      </svg>
    );
  }
  if (kind === 'beep') {
    return (
      <svg viewBox="0 0 40 28" className="prefs-sound-svg" aria-hidden="true">
        <path
          d="M5 18h6V8h8v12h8V10h8"
          fill="none"
          stroke="#a9c5b8"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 40 28" className="prefs-sound-svg" aria-hidden="true">
      <rect
        x="6"
        y="5"
        width="28"
        height="18"
        rx="5"
        fill="none"
        stroke="#b997e8"
        strokeWidth="1.8"
        strokeDasharray="4 2.5"
      />
      <circle cx="20" cy="14" r="3.5" fill="#b997e8" />
    </svg>
  );
}

function HomeOrderDiagram({ kind }: { kind: Preferences['homeOrder'] }) {
  if (kind === 'songs-first') {
    return (
      <svg viewBox="0 0 64 42" className="prefs-wire-svg" aria-hidden="true">
        <rect x="8" y="6" width="48" height="7" rx="3" fill="currentColor" fillOpacity="0.28" />
        <rect x="8" y="15" width="48" height="7" rx="3" fill="currentColor" fillOpacity="0.2" />
        <rect x="8" y="27" width="22" height="9" rx="3" fill="#b997e8" fillOpacity="0.4" />
        <rect x="34" y="27" width="22" height="9" rx="3" fill="#b997e8" fillOpacity="0.22" />
      </svg>
    );
  }
  if (kind === 'setlists-first') {
    return (
      <svg viewBox="0 0 64 42" className="prefs-wire-svg" aria-hidden="true">
        <rect x="8" y="6" width="22" height="11" rx="3" fill="#b997e8" fillOpacity="0.48" />
        <rect x="34" y="6" width="22" height="11" rx="3" fill="#b997e8" fillOpacity="0.26" />
        <rect x="8" y="22" width="48" height="6" rx="2.5" fill="currentColor" fillOpacity="0.26" />
        <rect x="8" y="30" width="48" height="6" rx="2.5" fill="currentColor" fillOpacity="0.18" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 64 42" className="prefs-wire-svg" aria-hidden="true">
      <rect
        x="8"
        y="5"
        width="48"
        height="14"
        rx="4"
        fill="#b997e8"
        fillOpacity="0.25"
        stroke="#b997e8"
        strokeWidth="1.2"
      />
      <rect x="13" y="9" width="20" height="3" rx="1.2" fill="#b997e8" />
      <rect x="39" y="9" width="12" height="6" rx="3" fill="#f4f4f6" fillOpacity="0.85" />
      <rect x="8" y="24" width="48" height="5.5" rx="2" fill="currentColor" fillOpacity="0.22" />
      <rect x="8" y="31.5" width="48" height="5.5" rx="2" fill="currentColor" fillOpacity="0.15" />
    </svg>
  );
}

/* ── Main Settings & Preferences Hub ─────────────────────────────── */

function OfflineStatus() {
  const { status } = useWorkspaceStatus();
  const storageProblem = status === 'error' || status === 'conflict';
  const [ready, setReady] = useState<boolean>();
  const label = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    let version = 0;
    let pending: number | undefined;
    const refresh = () => {
      const current = ++version;
      clearTimeout(pending);
      pending = window.setTimeout(() => setReady(undefined), 300);
      void checkOffline().then((result) => {
        if (current !== version) return;
        clearTimeout(pending);
        setReady(result);
      });
    };
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting || !version) refresh();
    });
    if (label.current) observer.observe(label.current);
    serviceWorkers?.addEventListener('controllerchange', refresh);
    const events = ['online', 'offline', 'focus', 'pageshow'];
    events.forEach((event) => window.addEventListener(event, refresh));
    return () => {
      version++;
      clearTimeout(pending);
      serviceWorkers?.removeEventListener('controllerchange', refresh);
      observer.disconnect();
      events.forEach((event) => window.removeEventListener(event, refresh));
    };
  }, []);
  return (
    <p
      ref={label}
      role="status"
      className="prefs-offline-status"
      data-ready={storageProblem ? false : ready}
    >
      {storageProblem
        ? 'Check local storage before going offline. Changes may be unsaved.'
        : ready === undefined
          ? 'Preparing for offline use…'
          : ready
            ? 'Ready for offline use on this device.'
            : 'Offline setup unavailable. Reopen online to retry.'}
    </p>
  );
}

export function SettingsView() {
  const { library, mutate, retry } = useWorkspace();
  const { status, error } = useWorkspaceStatus();
  const {
    prefs,
    setPref,
    replacePrefs,
    resetAllPrefs,
    applyProfile,
    activeProfile,
    modifiedCount,
  } = usePreferences();
  const { backupHealth, markBackupDone } = useBackupHealth();
  const { showToast } = useToast();

  const [category, setCategory] = useState<CategoryId>('all');
  const [query, setQuery] = useState('');
  const [dockPanel, setDockPanel] = useState<'idle' | 'search'>('idle');
  const [changingSection, setChangingSection] = useState(false);
  const categorySheet = useRef<PillSheetHandle>(null);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(true);
  const [previewMode, setPreviewMode] = useState<PreviewMode>('chart');
  const [previewSections, setPreviewSections] = useState<Section[]>(createPreviewSections);
  const [compactDockReady, setCompactDockReady] = useState(false);
  const [dockDismissed, setDockDismissed] = useState(false);

  const inlinePreviewRef = useRef<HTMLDivElement>(null);
  const sheetCardRef = useRef<HTMLElement>(null);
  const atmosphereCardRef = useRef<HTMLElement>(null);
  const authoringCardRef = useRef<HTMLElement>(null);

  const isDesktopSplitViewport = useSyncExternalStore(
    (notify) => {
      if (typeof window === 'undefined') return () => {};
      const media = window.matchMedia('(min-width: 1024px)');
      media.addEventListener('change', notify);
      return () => media.removeEventListener('change', notify);
    },
    () =>
      typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : false,
    () => false,
  );

  const handleTogglePreviewCue = useCallback((sectionId: string, lineId: string) => {
    setPreviewSections((current) =>
      current.map((section) => {
        if (section.id !== sectionId) return section;
        const copy = structuredClone(section);
        toggleLyricCue(copy, lineId);
        return copy;
      }),
    );
  }, []);

  const setVisualPref = useCallback(
    <K extends keyof Preferences>(key: K, value: Preferences[K], modeHint?: PreviewMode) => {
      setPref(key, value);
      if (modeHint) setPreviewMode(modeHint);
      setDockDismissed(false);
    },
    [setPref],
  );

  // Backup / import / delete state
  const input = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [backup, setBackup] = useState<Backup | null>(null);
  const [restorePrefs, setRestorePrefs] = useState(true);
  const [importError, setImportError] = useState('');
  const [message, setMessage] = useState('');
  const [storageMessage, setStorageMessage] = useState('');
  const storageFeedback = useRef<HTMLParagraphElement>(null);
  function showStorageResult(text: string) {
    flushSync(() => setStorageMessage(text));
    storageFeedback.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }
  const [busy, setBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteText, setDeleteText] = useState('');
  const deleteFormId = useId();
  const search = usePillSearch();

  const filterScrollGuardRef = useRef<(() => void) | null>(null);

  const stopFilterScrollGuard = useCallback(() => {
    filterScrollGuardRef.current?.();
    filterScrollGuardRef.current = null;
  }, []);

  const preserveFilterScroll = useCallback(() => {
    if (filterScrollGuardRef.current || typeof window === 'undefined') return;
    const lockedY = window.scrollY;
    const timers: number[] = [];
    const restore = () => {
      if (Math.abs(window.scrollY - lockedY) > 1) {
        window.scrollTo({ top: lockedY, behavior: 'instant' });
      }
    };
    const cancelOnUserScroll = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('.pill-dock-stage')) return;
      cleanup();
    };
    const cleanup = () => {
      for (const id of timers) window.clearTimeout(id);
      timers.length = 0;
      window.removeEventListener('scroll', restore);
      window.visualViewport?.removeEventListener('resize', restore);
      window.visualViewport?.removeEventListener('scroll', restore);
      window.removeEventListener('touchstart', cancelOnUserScroll, true);
      window.removeEventListener('wheel', cancelOnUserScroll, true);
      if (filterScrollGuardRef.current === cleanup) filterScrollGuardRef.current = null;
    };
    filterScrollGuardRef.current = cleanup;
    window.addEventListener('scroll', restore, { passive: true });
    window.visualViewport?.addEventListener('resize', restore);
    window.visualViewport?.addEventListener('scroll', restore);
    window.addEventListener('touchstart', cancelOnUserScroll, { capture: true, passive: true });
    window.addEventListener('wheel', cancelOnUserScroll, { capture: true, passive: true });
    for (const delay of [0, 60, 160, 320]) {
      timers.push(window.setTimeout(restore, delay));
    }
    timers.push(window.setTimeout(cleanup, 480));
  }, []);

  useEffect(() => stopFilterScrollGuard, [stopFilterScrollGuard]);

  const openSongSearch = useCallback(() => {
    stopFilterScrollGuard();
    flushSync(() => setDockPanel('search'));
    searchInputRef.current?.focus({ preventScroll: true });
  }, [stopFilterScrollGuard]);

  const closeSongSearch = useCallback(() => {
    search.clear();
    searchInputRef.current?.blur();
    setDockPanel('idle');
  }, [search]);

  useEffect(() => {
    window.addEventListener(FIND_SONG, openSongSearch);
    return () => window.removeEventListener(FIND_SONG, openSongSearch);
  }, [openSongSearch]);

  // Interactive 120 BPM count-in tester state
  const [testingCountIn, setTestingCountIn] = useState(false);
  const [activeBeat, setActiveBeat] = useState<number | null>(null);
  const [beatPulseKind, setBeatPulseKind] = useState<'downbeat' | 'beat' | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const stopLoopRef = useRef<(() => void) | null>(null);
  const flashTimerRef = useRef<number | null>(null);

  // Foot-pedal capture state
  const [capturingKey, setCapturingKey] = useState<PedalPrefKey | null>(null);

  const wakeLockSupported = useSyncExternalStore(
    subscribeNoop,
    getWakeLockSupport,
    getWakeLockServer,
  );

  const stopTester = useCallback(() => {
    stopLoopRef.current?.();
    stopLoopRef.current = null;
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = null;
    }
    setTestingCountIn(false);
    setActiveBeat(null);
    setBeatPulseKind(null);
  }, []);

  const startTesterWithPrefs = useCallback(
    (audio: AudioContext | null) => {
      stopLoopRef.current?.();
      stopLoopRef.current = startCountInLoop({
        audio,
        bpm: 120,
        options: {
          sound: prefs.clickSound,
          accentBeatOne: prefs.accentBeatOne,
          length: prefs.countInLength,
          volume: prefs.clickVolume,
          meter: prefs.defaultMeter || '4/4',
        },
        onBeat: (beatIndex, isDownbeat) => {
          setActiveBeat(beatIndex);
          if (prefs.visualBeatFlash || prefs.clickSound === 'silent') {
            setBeatPulseKind(isDownbeat ? 'downbeat' : 'beat');
            if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
            flashTimerRef.current = window.setTimeout(() => {
              setBeatPulseKind(null);
            }, 150);
          } else {
            setBeatPulseKind(null);
          }
        },
        onComplete: () => {
          stopLoopRef.current = null;
          setTestingCountIn(false);
          setActiveBeat(null);
          setBeatPulseKind(null);
        },
      });
    },
    [
      prefs.clickSound,
      prefs.accentBeatOne,
      prefs.countInLength,
      prefs.clickVolume,
      prefs.defaultMeter,
      prefs.visualBeatFlash,
    ],
  );

  // Restart live tester immediately when sound/meter/volume/accent prefs change while active.
  useEffect(() => {
    if (!testingCountIn) return;
    startTesterWithPrefs(audioCtxRef.current);
    return () => {
      stopLoopRef.current?.();
      stopLoopRef.current = null;
    };
  }, [testingCountIn, startTesterWithPrefs]);

  // Clean up audio tester on unmount.
  useEffect(() => {
    return () => {
      stopLoopRef.current?.();
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
      void audioCtxRef.current?.close().catch(() => {});
      audioCtxRef.current = null;
    };
  }, []);

  async function toggleCountInTester() {
    if (testingCountIn) {
      stopTester();
      return;
    }
    let ctx = audioCtxRef.current;
    if (!ctx && typeof window !== 'undefined' && prefs.clickSound !== 'silent') {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtor) {
        try {
          ctx = new AudioCtor();
          audioCtxRef.current = ctx;
        } catch {
          ctx = null;
        }
      }
    }
    if (ctx && ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        /* Fallback to visual-only if audio resume is blocked. */
      }
    }
    setTestingCountIn(true);
  }

  // Foot-pedal key capture listener (Esc cancels, Backspace/Delete unbinds, outside click cancels).
  useEffect(() => {
    if (!capturingKey) return;
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.code === 'Escape') {
        setCapturingKey(null);
        return;
      }
      if (event.code === 'Backspace' || event.code === 'Delete') {
        setPref(capturingKey, '');
        setCapturingKey(null);
        showToast('Key binding cleared');
        return;
      }
      if (IGNORED_CAPTURE_CODES.has(event.code)) return;
      setPref(capturingKey, event.code);
      setCapturingKey(null);
      showToast(`Bound to ${formatKeyCode(event.code)}`);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('.prefs-pedal-controls')) {
        setCapturingKey(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [capturingKey, setPref, showToast]);

  const duplicatePedalCodes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of PEDAL_ROWS) {
      const code = prefs[row.key];
      if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    return new Set([...counts.entries()].filter(([, n]) => n > 1).map(([code]) => code));
  }, [prefs]);

  const workingSongs = useMemo(
    () => library.songs.filter((song) => library.charts.some((chart) => chart.songId === song.id)),
    [library.songs, library.charts],
  );

  const statusLabel =
    status === 'saved'
      ? 'Saved on this device'
      : status === 'saving'
        ? 'Saving locally…'
        : status === 'loading'
          ? 'Opening local library…'
          : status === 'conflict'
            ? 'Another tab has changes'
            : 'Local save unavailable';

  const normalizedQuery = query.trim().toLowerCase();

  const matchesPanel = (panel: keyof typeof PANEL_META): boolean => {
    const meta = PANEL_META[panel];
    if (normalizedQuery) {
      return normalizedQuery.split(/\s+/).every((token) => meta.keywords.includes(token));
    }
    return category === 'all' || category === meta.category;
  };

  const showProfiles =
    normalizedQuery === ''
      ? category === 'all'
      : 'stage profiles rehearsal live gig charting desk preset'.includes(normalizedQuery) ||
        STAGE_PROFILES.some(
          (p) =>
            p.name.toLowerCase().includes(normalizedQuery) ||
            p.tagline.toLowerCase().includes(normalizedQuery),
        );

  const showPreview =
    normalizedQuery === ''
      ? category === 'all' || category === 'reading' || category === 'editing'
      : matchesPanel('sheet') || matchesPanel('atmosphere') || matchesPanel('authoring');

  const visiblePanels = {
    sheet: matchesPanel('sheet'),
    atmosphere: matchesPanel('atmosphere'),
    authoring: matchesPanel('authoring'),
    audio: matchesPanel('audio'),
    gig: matchesPanel('gig'),
    library: matchesPanel('library'),
    print: matchesPanel('print'),
    data: matchesPanel('data'),
  };

  const anyVisible = showProfiles || Object.values(visiblePanels).some(Boolean);
  const desktopSheetSplit =
    isDesktopSplitViewport && showPreview && category === 'reading' && normalizedQuery === '';
  const compactDockVisible =
    !desktopSheetSplit && showPreview && previewOpen && compactDockReady && !dockDismissed;

  useEffect(() => {
    if (desktopSheetSplit || !showPreview || !previewOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- sync dock visibility when mode hides inline preview
      setCompactDockReady(false);
      return;
    }
    let frame = 0;
    const measure = () => {
      frame = 0;
      const previewEl = inlinePreviewRef.current;
      if (!previewEl) {
        setCompactDockReady(false);
        return;
      }
      const previewRect = previewEl.getBoundingClientRect();
      const threshold = window.innerWidth >= 1024 ? 28 : 20;
      const previewPassed = previewRect.bottom < threshold;
      if (!previewPassed) {
        setCompactDockReady(false);
        setDockDismissed(false);
        return;
      }
      // Stay docked only while at least one visual card (Sheet, Atmosphere, Authoring)
      // still occupies the main reading area beneath the compact dock.
      const dockBottomClearance = window.innerWidth >= 1024 ? 220 : 180;
      const cards = [sheetCardRef.current, atmosphereCardRef.current, authoringCardRef.current];
      const inVisualZone = cards.some((card) => {
        if (!card) return false;
        const rect = card.getBoundingClientRect();
        return rect.top < window.innerHeight - 50 && rect.bottom > dockBottomClearance;
      });
      setCompactDockReady(inVisualZone);
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [desktopSheetSplit, showPreview, previewOpen, category, normalizedQuery]);

  async function readFile(file?: File) {
    if (!file) return;
    setBusy(true);
    setImportError('');
    setBackup(null);
    try {
      if (file.size > MAX_BACKUP_BYTES)
        throw new Error('Choose a project/library backup smaller than 20 MB.');
      const [{ parseBackup }, text] = await Promise.all([import('@/lib/storage'), file.text()]);
      const parsed = parseBackup(text);
      setBackup(parsed);
      setRestorePrefs(Boolean(parsed.preferences));
    } catch (e) {
      setImportError(
        e instanceof Error ? e.message : 'Could not read backup. Your library is unchanged.',
      );
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  function closeDelete() {
    setDeleteOpen(false);
    setDeleteText('');
  }

  function toggleBarSuggestion(bar: (typeof BAR_SUGGESTION_OPTIONS)[number]) {
    const has = prefs.barSuggestions.includes(bar);
    if (has && prefs.barSuggestions.length <= 1) {
      showToast('Keep at least one bar-count suggestion active');
      return;
    }
    const next = has
      ? prefs.barSuggestions.filter((item) => item !== bar)
      : BAR_SUGGESTION_OPTIONS.filter(
          (option) => option === bar || prefs.barSuggestions.includes(option),
        );
    setPref('barSuggestions', next);
  }

  function cyclePedalPreset(row: (typeof PEDAL_ROWS)[number]) {
    const current = prefs[row.key];
    const index = row.presets.indexOf(current);
    const next = row.presets[(index + 1) % row.presets.length];
    setPref(row.key, next);
    setCapturingKey(null);
    showToast(`${row.label}: ${formatKeyCode(next)}`);
  }

  const testerBeatCount = beatsPerBar(prefs.defaultMeter || '4/4');
  const scalePercent = Math.round((prefs.defaultChartScale / 18) * 100);
  const activeCategoryLabel = CATEGORIES.find((item) => item.id === category)?.shortLabel ?? 'All';

  return (
    <div
      className="setlists-page settings-page prefs-hub"
      data-changing-section={categoryOpen && changingSection}
    >
      <header className="prefs-header">
        <div className="prefs-header-copy">
          <h1>Settings &amp; Preferences</h1>
          <p className="muted">
            Tune your sheet typography, stage click, foot-pedal controls, and local backups.
          </p>
        </div>
        {modifiedCount > 0 && (
          <span className="prefs-modified-badge">
            {activeProfile !== 'custom' && activeProfile !== 'rehearsal'
              ? `${STAGE_PROFILES.find((p) => p.id === activeProfile)?.name} profile`
              : pluralize(modifiedCount, 'customised setting')}
          </span>
        )}
      </header>

      {message && (
        <p className="notice settings-notice" role="status">
          {message}
        </p>
      )}

      {/* One-Tap Stage Profiles */}
      {showProfiles && (
        <section className="prefs-profiles-section" aria-label="One-tap stage profiles">
          <div className="prefs-strip-head">
            <h2>
              <Sparkles size={15} aria-hidden="true" />
              One-tap Stage Profiles
            </h2>
            <span className="prefs-strip-hint">
              {activeProfile === 'custom'
                ? 'Customised setup'
                : `${STAGE_PROFILES.find((p) => p.id === activeProfile)?.name} active`}
            </span>
          </div>

          <div className="prefs-profiles-grid" role="group" aria-label="Stage profile presets">
            {STAGE_PROFILES.map((profile) => {
              const isActive = activeProfile === profile.id;
              return (
                <button
                  key={profile.id}
                  type="button"
                  className="prefs-profile-card"
                  data-accent={profile.accent}
                  data-active={isActive ? 'true' : undefined}
                  aria-pressed={isActive}
                  onClick={() => {
                    applyProfile(profile.id);
                    showToast(`${profile.name} profile applied`);
                  }}
                >
                  <div className="prefs-profile-top">
                    <span className="prefs-profile-icon">
                      <ProfileIcon id={profile.id} />
                    </span>
                    <span className="prefs-profile-status">
                      {isActive ? (
                        <span className="prefs-profile-check">
                          <Check size={12} aria-hidden="true" />
                          Active
                        </span>
                      ) : (
                        <span className="prefs-profile-dot" aria-hidden="true" />
                      )}
                    </span>
                  </div>
                  <strong className="prefs-profile-name">{profile.name}</strong>
                  <span className="prefs-profile-tag">{profile.tagline}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Auto-docking 2-row compact live preview slice while scrolling through visual controls */}
      {showPreview && !desktopSheetSplit && (
        <CompactPreviewDock
          prefs={prefs}
          sections={previewSections}
          mode={previewMode}
          visible={compactDockVisible}
          onModeChange={setPreviewMode}
          onDismiss={() => setDockDismissed(true)}
        />
      )}

      {/* Crucial Live Interactive Sheet Preview (inline on All/mobile; side-by-side split on Desktop Sheet tab) */}
      {showPreview && !desktopSheetSplit && (
        <div ref={inlinePreviewRef} className="prefs-preview-anchor">
          <PreferencesPreview
            prefs={prefs}
            activeProfile={activeProfile}
            sections={previewSections}
            mode={previewMode}
            onModeChange={setPreviewMode}
            onToggleCue={handleTogglePreviewCue}
            open={previewOpen}
            onToggleOpen={() => setPreviewOpen((v) => !v)}
          />
        </div>
      )}

      {!anyVisible && (
        <div className="prefs-empty">
          <p>No preferences match “{query}”.</p>
          <Button
            kind="secondary"
            className="button-compact"
            onClick={() => {
              setQuery('');
              setCategory('all');
            }}
          >
            Clear filter
          </Button>
        </div>
      )}

      {/* Responsive Inspector Bento Grid (or Desktop Sheet Side-by-Side Split) */}
      {anyVisible && (
        <div className={desktopSheetSplit ? 'prefs-sheet-split' : undefined}>
          <div className={desktopSheetSplit ? 'prefs-split-controls' : 'prefs-bento'}>
            {/* 1. Sheet & Typography */}
            {visiblePanels.sheet && (
              <section ref={sheetCardRef} className="prefs-card">
                <PanelHeader
                  icon={<SlidersHorizontal size={16} />}
                  title="Sheet & Typography"
                  subtitle="Default view, paired wide layout, and reading sizes."
                  modified={countDiffs(prefs, [
                    'defaultView',
                    'wideLayout',
                    'defaultChartScale',
                    'defaultLyricSize',
                    'chartDensity',
                    'showPinnedCues',
                  ])}
                />

                <div className="prefs-control">
                  <span className="prefs-control-label">Default song view</span>
                  <div className="prefs-wire-grid" role="group" aria-label="Default song view">
                    {(
                      [
                        { value: 'smart', label: 'Smart', caption: 'Auto-pick' },
                        { value: 'chart', label: 'Chart', caption: 'Timeline' },
                        { value: 'lyrics', label: 'Lyrics', caption: 'Lyric sheet' },
                        { value: 'last', label: 'Last', caption: 'Remember' },
                      ] as const
                    ).map((item) => {
                      const active = prefs.defaultView === item.value;
                      return (
                        <button
                          key={item.value}
                          type="button"
                          className="prefs-wire-card"
                          aria-pressed={active}
                          data-active={active ? 'true' : undefined}
                          onClick={() =>
                            setVisualPref(
                              'defaultView',
                              item.value,
                              item.value === 'lyrics' ? 'lyrics' : 'chart',
                            )
                          }
                        >
                          <ViewWireframe kind={item.value} />
                          <strong>{item.label}</strong>
                          <span>{item.caption}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <SegmentedControl
                  label="Wide-screen layout"
                  hint="Show aligned lyrics beside timeline rows on wide monitors"
                  value={prefs.wideLayout}
                  options={[
                    { value: 'both', label: 'Paired (Both)' },
                    { value: 'single', label: 'Single view' },
                  ]}
                  onChange={(val) => setVisualPref('wideLayout', val, 'chart')}
                />

                <RangeRow
                  label="Default chart scale"
                  hint="100% keeps DrumCharter’s original 15px section / 13px notes."
                  min={14}
                  max={30}
                  value={prefs.defaultChartScale}
                  display={`${scalePercent}%`}
                  onChange={(val) => setVisualPref('defaultChartScale', val, 'chart')}
                />

                <RangeRow
                  label="Default lyric size"
                  hint="Applies to new charts and lyric readers without a per-chart override."
                  min={14}
                  max={30}
                  value={prefs.defaultLyricSize}
                  display={`${prefs.defaultLyricSize}px`}
                  onChange={(val) => setVisualPref('defaultLyricSize', val, 'lyrics')}
                />

                <SegmentedControl
                  label="Chart padding"
                  hint="Compact tightens row spacing with no dividers and uses two columns in mobile gig mode."
                  value={prefs.chartDensity}
                  options={[
                    { value: 'standard', label: 'Standard' },
                    { value: 'compact', label: 'Compact' },
                  ]}
                  onChange={(val) => setVisualPref('chartDensity', val, 'chart')}
                />

                <SwitchRow
                  label="Show pinned lyric cues inline"
                  hint="Display pinned cue phrases directly beneath chart sections."
                  checked={prefs.showPinnedCues}
                  onChange={(val) => setVisualPref('showPinnedCues', val, 'chart')}
                />
              </section>
            )}

            {/* 2. Stage Atmosphere & Colour Tokens */}
            {visiblePanels.atmosphere && (
              <section ref={atmosphereCardRef} className="prefs-card">
                <PanelHeader
                  icon={<Layers size={16} />}
                  title="Stage Atmosphere & Colour Tokens"
                  subtitle="Highlight palette, spotlight defaults, OLED canvas, and motion."
                  modified={countDiffs(prefs, [
                    'highlightPalette',
                    'defaultHighlights',
                    'oledBlack',
                    'reduceMotion',
                  ])}
                />

                <div className="prefs-control">
                  <span className="prefs-control-label">Highlight palette</span>
                  <div className="prefs-palette-grid" role="group" aria-label="Highlight palette">
                    {(
                      [
                        {
                          value: 'orchid',
                          label: 'Orchid',
                          caption: 'Editorial',
                          dots: ['#b997e8', '#e2bb75', '#ec8da6'],
                        },
                        {
                          value: 'highvis',
                          label: 'High-Vis Stage',
                          caption: 'Outdoor / bright',
                          dots: ['#38bdf8', '#fbbf24', '#fb7185'],
                        },
                        {
                          value: 'minimal',
                          label: 'Minimal Mono',
                          caption: 'Low distraction',
                          dots: ['#f4f4f6', '#b8b8c2', '#787884'],
                        },
                      ] as const
                    ).map((item) => {
                      const active = prefs.highlightPalette === item.value;
                      return (
                        <button
                          key={item.value}
                          type="button"
                          className="prefs-palette-card"
                          aria-pressed={active}
                          data-active={active ? 'true' : undefined}
                          onClick={() => setVisualPref('highlightPalette', item.value, 'chart')}
                        >
                          <span className="prefs-palette-dots" aria-hidden="true">
                            {item.dots.map((hex) => (
                              <span key={hex} style={{ backgroundColor: hex }} />
                            ))}
                          </span>
                          <span
                            className="prefs-palette-bar"
                            aria-hidden="true"
                            style={{
                              background: `linear-gradient(90deg, ${item.dots[0]}, ${item.dots[1]} 55%, ${item.dots[2]})`,
                            }}
                          />
                          <strong>{item.label}</strong>
                          <span>{item.caption}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <SegmentedControl
                  label="Default section highlights"
                  hint="Automatic highlight anchor for newly created sections"
                  value={prefs.defaultHighlights}
                  options={[
                    { value: 'chorus-bridge', label: 'Chorus & Bridge' },
                    { value: 'chorus-only', label: 'Chorus only' },
                    { value: 'none', label: 'Manual' },
                  ]}
                  onChange={(val) => setVisualPref('defaultHighlights', val, 'chart')}
                />

                <SwitchRow
                  label="Pure OLED black canvas"
                  hint="Replaces #08080c with true #000000 to cut glare on dark stages."
                  checked={prefs.oledBlack}
                  onChange={(val) => setVisualPref('oledBlack', val)}
                />

                <SegmentedControl
                  label="Reduced motion"
                  value={prefs.reduceMotion}
                  options={[
                    { value: 'system', label: 'Follow system' },
                    { value: 'always', label: 'Always reduced' },
                  ]}
                  onChange={(val) => setPref('reduceMotion', val)}
                />
              </section>
            )}

            {/* 3. Authoring & Input Inspector */}
            {visiblePanels.authoring && (
              <section ref={authoringCardRef} className="prefs-card">
                <PanelHeader
                  icon={<PenLine size={16} />}
                  title="Authoring & Input Inspector"
                  subtitle="New chart flow, default time signature, bar chips, and numbering."
                  modified={countDiffs(prefs, [
                    'newChartFlow',
                    'autoDetectLyrics',
                    'defaultMeter',
                    'defaultBeatUnit',
                    'barSuggestions',
                    'sectionNumbering',
                  ])}
                />

                <div className="prefs-select-row">
                  <Field label="New chart starting flow">
                    <select
                      value={prefs.newChartFlow}
                      onChange={(e) =>
                        setPref('newChartFlow', e.target.value as Preferences['newChartFlow'])
                      }
                    >
                      <option value="search">Search catalog first</option>
                      <option value="blank">Blank timeline</option>
                      <option value="quick">Quick script</option>
                      <option value="lyrics">Lyrics only</option>
                    </select>
                  </Field>

                  <Field label="Default beat unit">
                    <select
                      value={prefs.defaultBeatUnit}
                      onChange={(e) =>
                        setPref('defaultBeatUnit', e.target.value as Preferences['defaultBeatUnit'])
                      }
                    >
                      <option value="quarter">Quarter note (♩)</option>
                      <option value="dotted-quarter">Dotted quarter (♩.)</option>
                      <option value="eighth">Eighth note (♪)</option>
                      <option value="half">Half note</option>
                    </select>
                  </Field>
                </div>

                <SegmentedControl
                  label="Lyrics structure detection"
                  hint="When pasting or importing song lyrics into an empty chart"
                  value={prefs.autoDetectLyrics}
                  options={[
                    { value: 'auto', label: 'Auto-detect' },
                    { value: 'chip', label: 'Offer chip' },
                    { value: 'manual', label: 'Manual' },
                  ]}
                  onChange={(val) => setPref('autoDetectLyrics', val)}
                />

                <SegmentedControl
                  label="Default time signature"
                  value={prefs.defaultMeter}
                  compact
                  options={[
                    { value: '4/4', label: '4/4' },
                    { value: '3/4', label: '3/4' },
                    { value: '6/8', label: '6/8' },
                    { value: '12/8', label: '12/8' },
                    { value: '', label: 'Unset' },
                  ]}
                  onChange={(val) => setVisualPref('defaultMeter', val, 'chart')}
                />

                <div className="prefs-control">
                  <div className="prefs-control-head">
                    <span className="prefs-control-label">Bar-count quick chips</span>
                    <span className="prefs-control-hint">
                      Shown when editing bar counts ({prefs.barSuggestions.length} selected)
                    </span>
                  </div>
                  <div className="prefs-bar-chips" role="group" aria-label="Bar-count quick chips">
                    {BAR_SUGGESTION_OPTIONS.map((bar) => {
                      const active = prefs.barSuggestions.includes(bar);
                      return (
                        <button
                          key={bar}
                          type="button"
                          className="prefs-bar-chip"
                          aria-pressed={active}
                          data-active={active ? 'true' : undefined}
                          onClick={() => toggleBarSuggestion(bar)}
                        >
                          {bar}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <SegmentedControl
                  label="Section numbering"
                  hint="Smart numbers repeated sections (Verse 1, Verse 2) and leaves singles clean"
                  value={prefs.sectionNumbering}
                  options={[
                    { value: 'auto', label: 'Smart' },
                    { value: 'always', label: 'Always' },
                    { value: 'never', label: 'Never' },
                  ]}
                  onChange={(val) => setVisualPref('sectionNumbering', val, 'chart')}
                />
              </section>
            )}

            {/* 4. Tempo, Audio & Count-in Deck */}
            {visiblePanels.audio && (
              <section className="prefs-card">
                <PanelHeader
                  icon={<Volume2 size={16} />}
                  title="Tempo, Audio & Count-in Deck"
                  subtitle="Click timbre, visual beat pulse, tap-BPM smoothing, and ribbon audio."
                  modified={countDiffs(prefs, [
                    'clickSound',
                    'accentBeatOne',
                    'visualBeatFlash',
                    'countInLength',
                    'clickVolume',
                    'tapCount',
                    'stopAudioOnCollapse',
                    'listenProvider',
                  ])}
                />

                {/* Interactive 120 BPM Count-in Tester */}
                <div
                  className="prefs-tester"
                  data-playing={testingCountIn ? 'true' : 'false'}
                  data-beat={beatPulseKind ?? undefined}
                >
                  <div
                    className="prefs-beat-flash"
                    data-beat={beatPulseKind ?? undefined}
                    aria-hidden="true"
                  />
                  <div className="prefs-tester-row">
                    <div className="prefs-tester-copy">
                      <span className="prefs-tester-kicker">Interactive Count-in Tester</span>
                      <strong>
                        120 BPM · {prefs.defaultMeter || '4/4'} ·{' '}
                        {prefs.clickSound === 'silent'
                          ? 'Visual only'
                          : prefs.clickSound === 'woodblock'
                            ? 'Woodblock'
                            : prefs.clickSound === 'rim'
                              ? 'Rim click'
                              : 'Electronic'}
                      </strong>
                    </div>
                    <Button
                      kind={testingCountIn ? 'primary' : 'secondary'}
                      className="button-compact prefs-tester-btn"
                      onClick={() => void toggleCountInTester()}
                    >
                      {testingCountIn ? (
                        <>
                          <Square size={13} aria-hidden="true" />
                          Stop
                        </>
                      ) : (
                        <>
                          <Play size={13} aria-hidden="true" />
                          {prefs.countInLength === 'call'
                            ? 'Test 120 BPM (call-in)'
                            : prefs.countInLength === '1bar'
                              ? 'Test 120 BPM (1 bar)'
                              : prefs.countInLength === '2bars'
                                ? 'Test 120 BPM (2 bars)'
                                : 'Test 120 BPM'}
                        </>
                      )}
                    </Button>
                  </div>

                  <div
                    className="prefs-beat-dots"
                    role="status"
                    aria-live="off"
                    aria-label="Count-in beat indicator"
                  >
                    {Array.from({ length: testerBeatCount }, (_, idx) => {
                      const isLit = testingCountIn && activeBeat === idx;
                      const isDownbeat = idx === 0 && prefs.accentBeatOne;
                      return (
                        <span
                          key={idx}
                          className="prefs-beat-dot"
                          data-lit={isLit ? 'true' : undefined}
                          data-accent={isDownbeat ? 'true' : undefined}
                        >
                          {idx + 1}
                        </span>
                      );
                    })}
                  </div>
                </div>

                <div className="prefs-control">
                  <span className="prefs-control-label">Click timbre</span>
                  <div className="prefs-sound-grid" role="group" aria-label="Click sound">
                    {(
                      [
                        { value: 'woodblock', label: 'Woodblock', caption: 'Warm knock' },
                        { value: 'rim', label: 'Rim Click', caption: 'Crisp stick' },
                        { value: 'beep', label: 'Electronic', caption: 'Classic pulse' },
                        { value: 'silent', label: 'Visual Only', caption: 'Silent pulse' },
                      ] as const
                    ).map((item) => {
                      const active = prefs.clickSound === item.value;
                      return (
                        <button
                          key={item.value}
                          type="button"
                          className="prefs-sound-card"
                          aria-pressed={active}
                          data-active={active ? 'true' : undefined}
                          onClick={() => setPref('clickSound', item.value)}
                        >
                          <ClickSoundPictogram kind={item.value} />
                          <strong>{item.label}</strong>
                          <span>{item.caption}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <SwitchRow
                  label="Accent beat 1"
                  hint="Raises pitch and pulse emphasis on the downbeat of each bar."
                  checked={prefs.accentBeatOne}
                  onChange={(val) => setPref('accentBeatOne', val)}
                />

                <SwitchRow
                  label="Visual edge beat flash"
                  hint={
                    prefs.clickSound === 'silent'
                      ? 'Always active while Visual Only click is selected.'
                      : 'Pulses a quiet perimeter glow in time with count-in beats.'
                  }
                  checked={prefs.clickSound === 'silent' ? true : prefs.visualBeatFlash}
                  disabled={prefs.clickSound === 'silent'}
                  onChange={(val) => setPref('visualBeatFlash', val)}
                />

                <SegmentedControl
                  label="Count-in length"
                  hint="Call-in counts 1 … 2 … then 1 2 3 4. Play uses it in place of Continuous."
                  value={prefs.countInLength}
                  options={[
                    { value: 'call', label: 'Call-in' },
                    { value: '1bar', label: '1 bar' },
                    { value: '2bars', label: '2 bars' },
                    { value: 'continuous', label: 'Continuous' },
                  ]}
                  onChange={(val) => setPref('countInLength', val)}
                />

                <RangeRow
                  label="Click volume"
                  min={10}
                  max={100}
                  step={5}
                  value={prefs.clickVolume}
                  display={`${prefs.clickVolume}%`}
                  onChange={(val) => setPref('clickVolume', val)}
                />

                <SegmentedControl
                  label="Tap-BPM smoothing window"
                  hint="Steady taps needed before applying a new BPM"
                  value={prefs.tapCount}
                  compact
                  options={[
                    { value: 3, label: '3 taps' },
                    { value: 4, label: '4 taps' },
                    { value: 8, label: '8 taps' },
                  ]}
                  onChange={(val) => setPref('tapCount', val)}
                />

                <SwitchRow
                  label="Stop audio when ribbon collapses"
                  hint="Closing the sheet audio ribbon stops preview playback and count-in."
                  checked={prefs.stopAudioOnCollapse}
                  onChange={(val) => setPref('stopAudioOnCollapse', val)}
                />

                <Field
                  label="Listen on"
                  hint="A song's cover art opens it here. Press and hold (or right-click) the cover for other services."
                >
                  <select
                    value={prefs.listenProvider}
                    onChange={(e) =>
                      setPref('listenProvider', e.target.value as Preferences['listenProvider'])
                    }
                  >
                    {LISTEN_PROVIDERS.map((provider) => (
                      <option key={provider} value={provider}>
                        {LISTEN_PROVIDER_NAMES[provider]}
                      </option>
                    ))}
                  </select>
                </Field>
              </section>
            )}

            {/* 5. Gig Mode & Foot-Pedal Bindings */}
            {visiblePanels.gig && (
              <section className="prefs-card">
                <PanelHeader
                  icon={<Footprints size={16} />}
                  title="Gig Mode & Foot-Pedal Bindings"
                  subtitle="Hands-free navigation, Wake Lock, focus startup, and pedal keys."
                  modified={countDiffs(prefs, [
                    'keepAwake',
                    'gigStartFocus',
                    'gigSwipeNav',
                    'gigUniformScale',
                    'gigShowUpNext',
                    'pedalNext',
                    'pedalPrev',
                    'pedalCountIn',
                    'pedalToggleView',
                  ])}
                />

                <SegmentedControl
                  label="Keep screen awake"
                  hint={
                    wakeLockSupported === false
                      ? 'Screen Wake Lock is not available in this browser.'
                      : 'Uses the browser Screen Wake Lock API while playing.'
                  }
                  value={prefs.keepAwake}
                  options={[
                    { value: 'gig', label: 'Gig mode' },
                    { value: 'sheets', label: 'All sheets' },
                    { value: 'off', label: 'Off' },
                  ]}
                  onChange={(val) => setPref('keepAwake', val)}
                />

                <SwitchRow
                  label="Start gigs in Focus mode"
                  hint="Hides navigation chrome automatically when opening Start set."
                  checked={prefs.gigStartFocus}
                  onChange={(val) => setPref('gigStartFocus', val)}
                />

                <SwitchRow
                  label="Horizontal swipe navigation"
                  hint="Swipe left or right in gig view to move through the running order."
                  checked={prefs.gigSwipeNav}
                  onChange={(val) => setPref('gigSwipeNav', val)}
                />

                <SwitchRow
                  label="Uniform chart scale across songs"
                  hint="Carries your default stage scale consistently across the setlist."
                  checked={prefs.gigUniformScale}
                  onChange={(val) => setPref('gigUniformScale', val)}
                />

                <SwitchRow
                  label="Show Up Next peek"
                  hint="Displays the upcoming song title and BPM quietly above the gig dock."
                  checked={prefs.gigShowUpNext}
                  onChange={(val) => setPref('gigShowUpNext', val)}
                />

                <div className="prefs-control">
                  <div className="prefs-control-head">
                    <span className="prefs-control-label">
                      <Keyboard size={14} aria-hidden="true" /> Foot-pedal &amp; keyboard matrix
                    </span>
                    <span className="prefs-control-hint">
                      Click a keycap and press your Bluetooth pedal or keyboard key (Esc cancels,
                      Backspace clears).
                    </span>
                  </div>

                  <div className="prefs-pedal-list">
                    {PEDAL_ROWS.map((row) => {
                      const isCapturing = capturingKey === row.key;
                      const bound = prefs[row.key];
                      const isDuplicate = Boolean(bound && duplicatePedalCodes.has(bound));
                      return (
                        <div
                          key={row.key}
                          className="prefs-pedal-row"
                          data-conflict={isDuplicate ? 'true' : undefined}
                        >
                          <div className="prefs-pedal-copy">
                            <strong>
                              {row.label}
                              {isDuplicate && (
                                <span className="prefs-pedal-conflict">Duplicate key</span>
                              )}
                            </strong>
                            <span>{row.hint}</span>
                          </div>
                          <div className="prefs-pedal-controls">
                            <button
                              type="button"
                              className="prefs-keycap"
                              data-capturing={isCapturing ? 'true' : undefined}
                              data-unbound={!bound ? 'true' : undefined}
                              data-conflict={isDuplicate ? 'true' : undefined}
                              aria-pressed={isCapturing}
                              onClick={() => setCapturingKey(isCapturing ? null : row.key)}
                            >
                              {isCapturing ? 'Press a key…' : formatKeyCode(bound)}
                            </button>
                            <button
                              type="button"
                              className="prefs-pedal-cycle"
                              aria-label={`Cycle preset key for ${row.label}`}
                              title="Cycle common pedal presets"
                              onClick={() => cyclePedalPreset(row)}
                            >
                              <RefreshCw size={13} aria-hidden="true" />
                            </button>
                            {bound && (
                              <button
                                type="button"
                                className="prefs-pedal-cycle"
                                aria-label={`Unbind key for ${row.label}`}
                                title="Unbind key"
                                onClick={() => {
                                  setPref(row.key, '');
                                  setCapturingKey(null);
                                  showToast(`${row.label} unbound`);
                                }}
                              >
                                <X size={13} aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </section>
            )}

            {/* 6. Home, Library & Discovery */}
            {visiblePanels.library && (
              <section className="prefs-card">
                <PanelHeader
                  icon={<Home size={16} />}
                  title="Home, Library & Discovery"
                  subtitle="Home layout priority, default collection sorting, and catalog lookups."
                  modified={countDiffs(prefs, [
                    'homeOrder',
                    'pinnedSetlistId',
                    'recentLimit',
                    'homeSongTarget',
                    'songsSort',
                    'setlistsSort',
                    'arrangementsSort',
                    'searchProvider',
                    'autoFetchPreview',
                  ])}
                />

                <div className="prefs-control">
                  <span className="prefs-control-label">Home section order</span>
                  <div className="prefs-input-grid" role="group" aria-label="Home section order">
                    {(
                      [
                        { value: 'songs-first', label: 'Songs → Setlists', caption: 'Recent work' },
                        {
                          value: 'setlists-first',
                          label: 'Setlists → Songs',
                          caption: 'Gig ready',
                        },
                        {
                          value: 'pinned-first',
                          label: 'Pinned Setlist',
                          caption: 'Pinned card',
                        },
                      ] as const
                    ).map((item) => {
                      const active = prefs.homeOrder === item.value;
                      return (
                        <button
                          key={item.value}
                          type="button"
                          className="prefs-wire-card"
                          aria-pressed={active}
                          data-active={active ? 'true' : undefined}
                          onClick={() => setPref('homeOrder', item.value)}
                        >
                          <HomeOrderDiagram kind={item.value} />
                          <strong>{item.label}</strong>
                          <span>{item.caption}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {prefs.homeOrder === 'pinned-first' && (
                  <Field
                    label="Pinned gig setlist"
                    hint={
                      library.setlists.length === 0
                        ? 'Create a setlist first to pin a specific gig to Home.'
                        : 'Appears at the top of Home with a direct Start set button.'
                    }
                  >
                    <select
                      value={prefs.pinnedSetlistId ?? ''}
                      onChange={(e) => setPref('pinnedSetlistId', e.target.value || null)}
                    >
                      <option value="">Latest edited setlist</option>
                      {library.setlists.map((setlist) => (
                        <option key={setlist.id} value={setlist.id}>
                          {setlist.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}

                <div className="prefs-dual-seg">
                  <SegmentedControl
                    label="Recent items on Home"
                    value={prefs.recentLimit}
                    compact
                    options={[
                      { value: 5, label: '5' },
                      { value: 8, label: '8' },
                      { value: 12, label: '12' },
                    ]}
                    onChange={(val) => setPref('recentLimit', val)}
                  />

                  <SegmentedControl
                    label="Home song link opens"
                    value={prefs.homeSongTarget}
                    compact
                    options={[
                      { value: 'latest', label: 'Latest edited' },
                      { value: 'main', label: 'Main (Crown)' },
                    ]}
                    onChange={(val) => setPref('homeSongTarget', val)}
                  />
                </div>

                <div className="prefs-sort-grid">
                  <Field label="Songs sort">
                    <select
                      value={prefs.songsSort}
                      onChange={(e) =>
                        setPref('songsSort', e.target.value as Preferences['songsSort'])
                      }
                    >
                      {COLLECTION_SORTS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </Field>

                  <Field label="Setlists sort">
                    <select
                      value={prefs.setlistsSort}
                      onChange={(e) =>
                        setPref('setlistsSort', e.target.value as Preferences['setlistsSort'])
                      }
                    >
                      {COLLECTION_SORTS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </Field>

                  <Field label="Arrangements sort">
                    <select
                      value={prefs.arrangementsSort}
                      onChange={(e) =>
                        setPref(
                          'arrangementsSort',
                          e.target.value as Preferences['arrangementsSort'],
                        )
                      }
                    >
                      <option value="original">Original order</option>
                      {COLLECTION_SORTS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>

                <SegmentedControl
                  label="Catalog search provider"
                  value={prefs.searchProvider}
                  options={[
                    { value: 'itunes', label: 'iTunes' },
                    { value: 'musicbrainz', label: 'MusicBrainz' },
                  ]}
                  onChange={(val) => setPref('searchProvider', val)}
                />

                <SwitchRow
                  label="Auto-fetch audio preview & BPM"
                  hint="Look up recording previews automatically when opening a chart without one."
                  checked={prefs.autoFetchPreview}
                  onChange={(val) => setPref('autoFetchPreview', val)}
                />
              </section>
            )}

            {/* 7. Print & PDF Defaults */}
            {visiblePanels.print && (
              <section className="prefs-card prefs-card-wide">
                <PanelHeader
                  icon={<Printer size={16} />}
                  title="Print & PDF Defaults"
                  subtitle="Paper, lyric excerpts, density, layout, cues and ink-saver monochrome for setlists and single songs."
                  modified={countDiffs(prefs, [
                    'printPaper',
                    'printLyrics',
                    'printDensity',
                    'printMonochrome',
                    'printLayout',
                    'printCues',
                  ])}
                />

                <div className="prefs-print-grid">
                  <div className="prefs-control">
                    <span className="prefs-control-label">Paper format</span>
                    <div className="prefs-paper-grid" role="group" aria-label="Paper format">
                      {(
                        [
                          {
                            value: 'A4',
                            label: 'A4',
                            dims: '210 × 297 mm',
                            ratio: 'a4',
                          },
                          {
                            value: 'Letter',
                            label: 'US Letter',
                            dims: '8.5 × 11 in',
                            ratio: 'letter',
                          },
                        ] as const
                      ).map((item) => {
                        const active = prefs.printPaper === item.value;
                        return (
                          <button
                            key={item.value}
                            type="button"
                            className="prefs-paper-card"
                            aria-pressed={active}
                            data-active={active ? 'true' : undefined}
                            onClick={() => setPref('printPaper', item.value)}
                          >
                            <span
                              className="prefs-paper-sheet"
                              data-ratio={item.ratio}
                              data-mono={prefs.printMonochrome ? 'true' : undefined}
                              aria-hidden="true"
                            >
                              <span className="prefs-paper-head" />
                              <span className="prefs-paper-line" />
                              <span className="prefs-paper-line short" />
                              <span className="prefs-paper-line" />
                            </span>
                            <span className="prefs-paper-meta">
                              <strong>{item.label}</strong>
                              <span>{item.dims}</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="prefs-print-controls">
                    <Field label="Printed lyrics per section">
                      <select
                        value={prefs.printLyrics}
                        onChange={(e) =>
                          setPref('printLyrics', e.target.value as Preferences['printLyrics'])
                        }
                      >
                        <option value="opening">Opening line</option>
                        <option value="selected">Pinned cues</option>
                        <option value="all">All lyrics</option>
                        <option value="none">None (chart only)</option>
                      </select>
                    </Field>

                    <SegmentedControl
                      label="Print density"
                      value={prefs.printDensity}
                      options={[
                        { value: 'comfortable', label: 'Comfortable' },
                        { value: 'compact', label: 'Compact' },
                      ]}
                      onChange={(val) => setPref('printDensity', val)}
                    />

                    <SegmentedControl
                      label="Layout"
                      value={prefs.printLayout}
                      options={EXPORT_LAYOUTS.map(({ value, label }) => ({ value, label }))}
                      onChange={(val) => setPref('printLayout', val)}
                    />

                    <SwitchRow
                      label="Print cue rows"
                      hint="Includes standalone cue sections such as stops and hits."
                      checked={prefs.printCues}
                      onChange={(val) => setPref('printCues', val)}
                    />

                    <SwitchRow
                      label="Monochrome ink-saver print"
                      hint="Uses high-contrast grayscale borders and labels for black-and-white printers."
                      checked={prefs.printMonochrome}
                      onChange={(val) => setPref('printMonochrome', val)}
                    />
                  </div>
                </div>
              </section>
            )}

            {/* 8. Saved on this device, Backup & Restore, Privacy & Danger Zone */}
            {visiblePanels.data && (
              <section className="prefs-card prefs-card-wide prefs-data-card">
                <PanelHeader
                  icon={<HardDrive size={16} />}
                  title="Saved on this device & Backups"
                  subtitle="No accounts. No cloud library. Local IndexedDB storage, portable JSON backups, and privacy."
                  modified={countDiffs(prefs, ['backupReminder', 'includePrefsInBackup'])}
                />

                <div className="prefs-data-block">
                  <h3>Install DrumCharter</h3>
                  <OfflineStatus />
                  <p>
                    <strong>iPhone or iPad</strong> · In Safari, tap Share → Add to Home Screen. If
                    shown, turn on Open as Web App, then tap Add.
                  </p>
                  <p>
                    <strong>Android or desktop</strong> · Look for Install or Add to Home Screen in
                    the browser menu. In Safari on Mac, choose File → Add to Dock.
                  </p>
                  <p>
                    Open the installed app online first. If it opens empty, use Backup &amp; restore
                    in your original browser to download your library, then import the file in the
                    installed app. Before a gig, try reopening your setlist in aeroplane mode.
                  </p>
                  <p className="small muted">
                    Edit saved charts and play sets offline. Catalogue searches, lyric and tempo
                    lookups, artwork and audio previews need a connection.
                  </p>
                </div>

                <div className="prefs-data-grid">
                  <div className="prefs-data-block">
                    <h3>Local storage</h3>
                    <p>
                      Your songs, editable charts, versions, and setlists live in this browser
                      profile’s IndexedDB. Another device, browser, or profile will not have this
                      library.
                    </p>
                    <p className="small muted">
                      Clearing site data, private browsing, device loss, or browser storage eviction
                      can remove your work. Local saving is not a backup and is not encrypted from
                      others using the same profile.
                    </p>

                    <div className="local-stats prefs-local-stats">
                      <div>
                        <strong>{workingSongs.length}</strong>
                        <span>songs</span>
                      </div>
                      <div>
                        <strong>{library.charts.length}</strong>
                        <span>arrangements</span>
                      </div>
                      <div>
                        <strong>{library.versions.length}</strong>
                        <span>versions</span>
                      </div>
                      <div>
                        <strong>{library.setlists.length}</strong>
                        <span>setlists</span>
                      </div>
                    </div>

                    <p className="small">
                      Storage status: <strong>{statusLabel}</strong>
                    </p>
                    {error && (
                      <div className="button-row">
                        <ErrorMessage>{error}</ErrorMessage>
                        {status !== 'conflict' && <Button onClick={retry}>Retry local save</Button>}
                      </div>
                    )}

                    <div className="button-row">
                      <Button
                        onClick={async () => {
                          try {
                            if (!navigator.storage?.persist) {
                              showStorageResult(
                                'This browser does not support persistent-storage requests. Keep a downloaded backup.',
                              );
                              return;
                            }
                            const granted = await navigator.storage.persist();
                            showStorageResult(
                              granted
                                ? 'Persistent storage granted. It can still be deleted by clearing site data—keep backups.'
                                : 'The browser did not grant persistent storage. Keep downloaded backups.',
                            );
                          } catch {
                            showStorageResult(
                              'Could not request persistent storage. Download a backup to protect your work.',
                            );
                          }
                        }}
                      >
                        <ShieldCheck size={16} aria-hidden="true" />
                        Request persistent browser storage
                      </Button>
                    </div>
                    {storageMessage && (
                      <p ref={storageFeedback} role="status" className="small prefs-storage-result">
                        {storageMessage}
                      </p>
                    )}
                  </div>

                  <div className="prefs-data-block">
                    <h3>Backup &amp; restore</h3>
                    <p>
                      A library backup contains editable source/configuration, drafts, saved chart
                      versions, and setlist dependencies—not generated PDFs or audio.
                    </p>

                    <SegmentedControl
                      label="Backup reminder"
                      value={prefs.backupReminder}
                      compact
                      options={[
                        { value: 'edits10', label: '10 edits' },
                        { value: 'monthly', label: 'Monthly' },
                        { value: 'quarterly', label: '3 months' },
                        { value: 'never', label: 'Never' },
                      ]}
                      onChange={(val) => setPref('backupReminder', val)}
                    />

                    <SwitchRow
                      label="Include preferences in backup JSON"
                      hint="Bundles your sheet, click, pedal, and print preferences alongside your library."
                      checked={prefs.includePrefsInBackup}
                      onChange={(val) => setPref('includePrefsInBackup', val)}
                    />

                    <p className="small muted prefs-backup-health">
                      {formatBackupDate(backupHealth.lastBackupAt)} ·{' '}
                      {pluralize(backupHealth.editsSinceBackup, 'local edit')} since last backup
                    </p>

                    <div className="button-row">
                      <Button
                        kind="primary"
                        onClick={() => {
                          downloadLibraryBackup(
                            library,
                            'drumcharter-library',
                            prefs.includePrefsInBackup ? prefs : undefined,
                          );
                          markBackupDone();
                          showToast('Library backup downloaded');
                          setMessage(
                            'Backup download requested. Keep the file somewhere safe; DrumCharter cannot verify that you retained it.',
                          );
                        }}
                      >
                        <Download size={16} aria-hidden="true" />
                        Back up library
                      </Button>
                      <input
                        ref={input}
                        id="backup-input"
                        aria-label="Choose project or library backup"
                        type="file"
                        accept=".json,application/json"
                        className="sr-only"
                        onChange={(e) => void readFile(e.target.files?.[0])}
                      />
                      <Button onClick={() => input.current?.click()} disabled={busy}>
                        {busy ? (
                          <Busy>Reading backup</Busy>
                        ) : (
                          <>
                            <Upload size={16} aria-hidden="true" />
                            Import project or library backup
                          </>
                        )}
                      </Button>
                    </div>

                    <p className="small muted">
                      Backups may contain lyrics and personal notes. Files are not encrypted by
                      default. Keep downloaded PDFs separately if you want a fixed visual archive.
                    </p>
                    <ErrorMessage>{importError}</ErrorMessage>

                    {backup && (
                      <div className="import-summary prefs-import-box">
                        <h4>Review import</h4>
                        <p>
                          {pluralize(backup.library.songs.length, 'song')} ·{' '}
                          {pluralize(backup.library.charts.length, 'arrangement')} ·{' '}
                          {pluralize(backup.library.versions.length, 'version')} ·{' '}
                          {pluralize(backup.library.setlists.length, 'setlist')}
                        </p>
                        <p className="small muted">
                          Identical records are kept once. Conflicting IDs become copies, with
                          chart/setlist references remapped together. Current work will not be
                          overwritten.
                        </p>
                        {backup.preferences && (
                          <label className="prefs-restore-check">
                            <input
                              type="checkbox"
                              checked={restorePrefs}
                              onChange={(e) => setRestorePrefs(e.target.checked)}
                            />
                            <span>Also restore saved preferences</span>
                          </label>
                        )}
                        <div className="button-row">
                          <Button onClick={() => setBackup(null)}>Cancel</Button>
                          <Button
                            kind="primary"
                            onClick={async () => {
                              try {
                                const { mergeBackup } = await import('@/lib/storage');
                                const merged = mergeBackup(library, backup);
                                mutate((lib) => Object.assign(lib, merged));
                                if (backup.preferences && restorePrefs) {
                                  replacePrefs(backup.preferences);
                                }
                                setBackup(null);
                                showToast('Backup imported');
                                setMessage(
                                  'Imported into your working library. Check the local save status before closing this tab.',
                                );
                              } catch (e) {
                                setImportError(e instanceof Error ? e.message : 'Import failed.');
                              }
                            }}
                          >
                            Import safely
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="prefs-data-footer">
                  <div className="prefs-privacy-block">
                    <h3>Privacy &amp; music sources</h3>
                    <p>
                      Chart content and automatic sectioning stay on your device.
                      Song/lyrics/preview lookups send the relevant title, artist, or recording ID
                      to the selected music providers through the host’s API endpoints. No chart
                      notes or whole private projects are uploaded.
                    </p>
                    <p className="small muted">
                      Public API requests may still appear in hosting/provider logs. No analytics,
                      audio downloads, user accounts, or cloud synchronization are included. LRCLIB
                      is free and requests identify DrumCharter; Deezer previews depend on host
                      enablement and territory availability. Audio analysis by FreqBlog.
                    </p>
                  </div>

                  <div className="prefs-danger-block">
                    <h3>
                      <Trash2 size={16} aria-hidden="true" />
                      Delete local library
                    </h3>
                    <p>
                      This removes songs, drafts, versions, setlists, and authoring state held by
                      this app. It does not delete files you have downloaded.
                    </p>
                    <p className="small muted">
                      Download a library backup first. Other tabs may still contain older copies;
                      close them before deleting.
                    </p>
                    <div className="button-row">
                      <Button kind="danger" onClick={() => setDeleteOpen(true)}>
                        <Trash2 size={16} aria-hidden="true" />
                        Delete local library
                      </Button>
                    </div>
                  </div>
                </div>
              </section>
            )}
          </div>
          {desktopSheetSplit && (
            <div className="prefs-split-preview">
              <PreferencesPreview
                prefs={prefs}
                activeProfile={activeProfile}
                sections={previewSections}
                mode={previewMode}
                onModeChange={setPreviewMode}
                onToggleCue={handleTogglePreviewCue}
                split
              />
            </div>
          )}
        </div>
      )}

      <PillDock
        activePanel={dockPanel}
        onClosePanel={closeSongSearch}
        above={dockPanel === 'search' ? search.results : undefined}
        anchor={<PillMenuButton />}
        idle={
          <>
            <div className="pill-search-form">
              <SlidersHorizontal size={15} className="pill-search-icon" aria-hidden="true" />
              <input
                type="search"
                aria-label="Filter preferences"
                placeholder="Filter settings…"
                value={query}
                onPointerDown={preserveFilterScroll}
                onFocus={preserveFilterScroll}
                onBlur={stopFilterScrollGuard}
                onChange={(event) => {
                  const next = event.target.value;
                  if (!query && next.trim()) {
                    stopFilterScrollGuard();
                    if (window.scrollY > 120) window.scrollTo({ top: 0, behavior: 'instant' });
                  }
                  setQuery(next);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && query) {
                    event.preventDefault();
                    setQuery('');
                  }
                }}
              />
              {query && (
                <button
                  type="button"
                  className="pill-search-clear"
                  aria-label="Clear filter"
                  onClick={() => setQuery('')}
                >
                  <X size={15} aria-hidden="true" />
                </button>
              )}
            </div>
            <PillCell
              kicker="Section"
              value={normalizedQuery ? 'Filtered' : activeCategoryLabel}
              icon={<ArrowLeftRight size={13} aria-hidden="true" />}
              divided
              aria-haspopup="dialog"
              aria-expanded={categoryOpen}
              srHint="— Choose settings section"
              onClick={() => setCategoryOpen(true)}
            />
            <PillIconCell label="Search songs" onClick={openSongSearch}>
              <Search size={16} aria-hidden="true" />
            </PillIconCell>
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

      {categoryOpen && (
        <PillSheet
          sheetRef={categorySheet}
          title="Settings section"
          subtitle={
            modifiedCount > 0
              ? `${pluralize(modifiedCount, 'customised setting')}`
              : 'Jump to a group of preferences.'
          }
          onClose={() => {
            setChangingSection(false);
            setCategoryOpen(false);
          }}
          initialFocus="[aria-pressed='true']"
          actions={
            modifiedCount > 0 ? (
              <PillHeroButton
                kind="secondary"
                onClick={() => {
                  resetAllPrefs();
                  setCategoryOpen(false);
                  showToast('Preferences reset to defaults');
                }}
              >
                <RotateCcw size={14} aria-hidden="true" />
                Reset defaults
              </PillHeroButton>
            ) : undefined
          }
        >
          <div className="pill-sheet-list" role="group" aria-label="Preference categories">
            {CATEGORIES.map((item) => {
              const active = !normalizedQuery && category === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className="pill-sheet-item"
                  aria-pressed={active}
                  onClick={() => {
                    if (changingSection) return;
                    setChangingSection(true);
                    categorySheet.current?.close({
                      onAfterClose: () => {
                        // Commit the sheet cleanup (including scroll restoration) first.
                        flushSync(() => {
                          setCategory(item.id);
                          setQuery('');
                        });
                        window.scrollTo({ top: 0, behavior: 'instant' });
                      },
                    });
                  }}
                >
                  <span>{item.label}</span>
                  {active && <Check size={16} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </PillSheet>
      )}

      {deleteOpen && (
        <PillSheet
          title="Delete local library?"
          onClose={closeDelete}
          closeLabel="Cancel"
          initialFocus="input"
          actions={
            <>
              <PillIconCell
                label="Back up library first"
                divided
                onClick={() => {
                  downloadLibraryBackup(
                    library,
                    'drumcharter-library',
                    prefs.includePrefsInBackup ? prefs : undefined,
                  );
                  markBackupDone();
                  showToast('Library backup downloaded');
                }}
              >
                <Download size={16} aria-hidden="true" />
              </PillIconCell>
              <span className="pill-sheet-context">Type DELETE above</span>
              <PillHeroButton
                type="submit"
                form={deleteFormId}
                kind="danger"
                disabled={deleteText !== 'DELETE'}
              >
                <Trash2 size={15} aria-hidden="true" />
                Delete local library
              </PillHeroButton>
            </>
          }
        >
          <p>
            This permanently clears all songs, arrangements, saved versions, and setlists stored in
            this browser profile.
          </p>
          <p className="muted small">
            There is no undo. Download a library backup first if you may want to restore your work.
          </p>
          <form
            id={deleteFormId}
            className="delete-chart-confirm"
            onSubmit={(event) => {
              event.preventDefault();
              if (deleteText !== 'DELETE') return;
              mutate((lib) => {
                lib.songs = [];
                lib.charts = [];
                lib.versions = [];
                lib.setlists = [];
                delete lib.looks;
              });
              markBackupDone();
              closeDelete();
              showToast('Local library cleared');
              setMessage(
                'Local library cleared in this tab. Wait for the local save status to confirm the deletion.',
              );
            }}
          >
            <Field label="Type DELETE to confirm">
              <input
                value={deleteText}
                autoComplete="off"
                onChange={(e) => setDeleteText(e.target.value)}
              />
            </Field>
          </form>
        </PillSheet>
      )}
    </div>
  );
}
