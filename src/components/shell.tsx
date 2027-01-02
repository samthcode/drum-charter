'use client';

import { flushSync } from 'react-dom';
import {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Download,
  FilePlus2,
  Home,
  Library,
  ListMusic,
  Menu,
  Music,
  RotateCcw,
  Settings2,
  Trash2,
} from 'lucide-react';
import { recentSongs } from '@/lib/chart-names';
import { downloadLibraryBackup } from '@/lib/backup';
import { useRecoveryFiles } from './recovery-files';
import { artistLabel, pluralize } from '@/lib/format';
import { lazyView } from '@/lib/lazy-view';
import { preloadRoute, useAppPathname, useAppRouter, usePlayingPath } from '@/lib/navigation';
import { FIND_SONG, NEW_CHART, type FindSongDetail } from '@/lib/new-chart-events';
import {
  useWorkspace,
  useWorkspaceActions,
  useWorkspaceReady,
  useWorkspaceStatus,
} from './workspace';
import { useBackupHealth, usePreferences } from './preferences';
import { ToastViewport } from './toast';
import { useBackupCheck } from './use-backup-check';
import { Button, PillSheet, SurfaceItem, type PillSheetHandle } from './ui';
import { PillActionGroup, PillAnchorButton, PillHeroButton, PillPortalContext } from './pill-dock';
import { AppLink } from './app-link';
import { KeptWork } from './left-behind';
import { SongArt } from './song-art';
import { SearchSheet } from './song-search';
import { focusInPlace } from './use-visual-viewport';

const NewChartDialog = lazyView(() => import('./new-chart').then((m) => m.NewChartDialog));

const navLinks = [
  { href: '/', label: 'Home', icon: Home, kind: 'home' as const },
  { href: '/setlists', label: 'Setlists', icon: ListMusic, kind: 'setlists' as const },
  { href: '/songs', label: 'Songs', icon: Library, kind: 'songs' as const },
  { href: '/sheet-music', label: 'Sheet Music', icon: Music, kind: 'sheetMusic' as const },
];

const ShellMenuContext = createContext<{
  open: boolean;
  openMenu: (trigger: HTMLButtonElement) => void;
} | null>(null);

export function useShellMenu() {
  const menu = useContext(ShellMenuContext);
  if (!menu) throw new Error('useShellMenu must be rendered inside Shell');
  return menu;
}

/** Universal bottom-left Menu anchor for PillDock. */
export function PillMenuButton({
  divided = true,
  className = '',
}: {
  divided?: boolean;
  className?: string;
}) {
  const menu = useShellMenu();
  return (
    <PillAnchorButton
      label="Open menu"
      divided={divided}
      className={className}
      aria-haspopup="dialog"
      aria-expanded={menu.open}
      onClick={(event) => menu.openMenu(event.currentTarget)}
    >
      <Menu size={18} aria-hidden="true" />
    </PillAnchorButton>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const path = useAppPathname();
  const playing = usePlayingPath();
  const ready = useWorkspaceReady();
  const { status, error } = useWorkspaceStatus();
  const { reload, retry, getLibrary } = useWorkspaceActions();
  const { prefs } = usePreferences();
  const { markBackupDone } = useBackupHealth();
  const { reportBackup } = useBackupCheck();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [openedFromDrawer, setOpenedFromDrawer] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchPrioritizeSetlists, setSearchPrioritizeSetlists] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);

  const openSearch = useCallback(
    (detail?: FindSongDetail) => {
      const prioritize =
        detail?.prioritizeSetlists ??
        (path === '/' || path === '/setlists' || path.startsWith('/setlists/'));
      // Commit opening in this gesture so iOS raises the keyboard on the search input immediately.
      flushSync(() => {
        setCreating(false);
        setOpenedFromDrawer(false);
        setOpen(false);
        setSearchPrioritizeSetlists(prioritize);
        setSearchOpen(true);
      });
      focusInPlace(document.querySelector<HTMLInputElement>('[data-search-input]'));
    },
    [path],
  );

  useEffect(() => {
    const open = () => {
      void NewChartDialog.preload();
      setSearchOpen(false);
      setOpenedFromDrawer(false);
      setCreating(true);
    };
    window.addEventListener(NEW_CHART, open);
    return () => window.removeEventListener(NEW_CHART, open);
  }, []);

  useEffect(() => {
    const onFind = (event: Event) => {
      const detail =
        event instanceof CustomEvent ? (event.detail as FindSongDetail | undefined) : undefined;
      openSearch(detail);
    };
    window.addEventListener(FIND_SONG, onFind);
    return () => window.removeEventListener(FIND_SONG, onFind);
  }, [openSearch]);

  // Global desktop search shortcuts: ⌘K / Ctrl+K or `/` outside text fields, modals, and stage views.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented) return;
      if (playing || path.includes('/play')) return;
      const isCmdK =
        (event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k';
      const isSlash = event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey;
      if (!isCmdK && !isSlash) return;

      const target = event.target instanceof Element ? event.target : null;
      const inField = Boolean(
        target?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'),
      );
      if (isSlash && inField) return;

      // Toggle closed if SearchSheet is already open and user presses ⌘K / Ctrl+K.
      if (searchOpen && isCmdK) {
        event.preventDefault();
        setSearchOpen(false);
        return;
      }

      // Never hijack another open modal dialog, first-visit onboarding, or an unsaved draft page.
      if (document.querySelector('dialog[open], .onboarding, [data-draft-dirty="true"]')) return;
      if (isCmdK && inField && !target?.closest('[data-search-input]')) return;

      event.preventDefault();
      openSearch();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openSearch, path, playing, searchOpen]);

  const [drawerPath, setDrawerPath] = useState(path);
  const [reloadError, setReloadError] = useState('');
  const menuRef = useRef<HTMLButtonElement>(null);
  if (drawerPath !== path) {
    setDrawerPath(path);
    setOpen(false);
    setSearchOpen(false);
  }
  const closeDrawer = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => menuRef.current?.focus());
  }, []);
  const openMenu = useCallback((trigger: HTMLButtonElement) => {
    menuRef.current = trigger;
    void NewChartDialog.preload();
    preloadRoute('/');
    preloadRoute('/songs');
    preloadRoute('/setlists');
    preloadRoute('/sheet-music');
    preloadRoute('/settings');
    setOpen(true);
  }, []);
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

  const recovery = useRecoveryFiles();
  function downloadRecovery() {
    const downloaded = downloadLibraryBackup(
      getLibrary(),
      'drumcharter-recovery',
      prefs.includePrefsInBackup ? prefs : undefined,
    );
    if (!downloaded) {
      recovery.offer(getLibrary(), prefs.includePrefsInBackup ? prefs : undefined);
      return;
    }
    void reportBackup(downloaded, 'Recovery backup downloaded', markBackupDone);
  }

  const shellMenuValue = useMemo(() => ({ open, openMenu }), [open, openMenu]);
  const [pillPortal, setPillPortal] = useState<HTMLDivElement | null>(null);

  return (
    <ShellMenuContext value={shellMenuValue}>
      <PillPortalContext value={pillPortal}>
        <div className="app-shell">
          <div className="dock-scrim" aria-hidden="true" />
          <nav aria-label="Skip navigation">
            <a className="skip-link" href="#main-content">
              Skip to main content
            </a>
          </nav>
          <p className="sr-only" role="status">
            {statusLabel}
          </p>
          {open && (
            <NavigationSheet
              ready={ready}
              statusLabel={statusLabel}
              onClose={closeDrawer}
              onNewChart={() => {
                setOpen(false);
                setOpenedFromDrawer(true);
                setCreating(true);
              }}
            />
          )}
          {error && (
            <div className="storage-warning" role="alert">
              <div>
                <strong>
                  {status === 'conflict'
                    ? 'Your edits are protected in this tab.'
                    : 'Protect your work with a download.'}
                </strong>
                <p>{error}</p>
                {reloadError && <p>{reloadError}</p>}
              </div>
              <div className="button-row">
                <Button onClick={downloadRecovery}>
                  <Download size={16} aria-hidden="true" />
                  Download recovery backup
                </Button>
                {status === 'conflict' ? (
                  <Button onClick={() => setConfirmReload(true)}>Reload saved library</Button>
                ) : (
                  <Button onClick={retry}>Retry save</Button>
                )}
              </div>
            </div>
          )}
          <KeptWork />
          <main id="main-content">
            {children}
            <div ref={setPillPortal} className="pill-dock-portal" />
          </main>
          {searchOpen && (
            <SearchSheet
              prioritizeSetlists={searchPrioritizeSetlists}
              onClose={() => setSearchOpen(false)}
            />
          )}
          {creating && (
            <Suspense fallback={null}>
              <NewChartDialog
                onClose={() => {
                  const returnToMenu = openedFromDrawer;
                  setCreating(false);
                  setOpenedFromDrawer(false);
                  if (returnToMenu) requestAnimationFrame(() => menuRef.current?.focus());
                }}
                onSearch={() => openSearch()}
              />
            </Suspense>
          )}
          {recovery.dialog}
          {confirmReload && (
            <PillSheet
              title="Reload saved library?"
              onClose={() => setConfirmReload(false)}
              closeLabel="Cancel"
              initialFocus=".pill-sheet-dismiss"
              actions={
                <>
                  <span className="pill-sheet-context">Discards unsaved tab edits</span>
                  <PillActionGroup>
                    <PillHeroButton
                      kind="secondary"
                      iconOnly
                      aria-label="Download recovery backup"
                      title="Download recovery backup"
                      onClick={downloadRecovery}
                    >
                      <Download size={15} aria-hidden="true" />
                    </PillHeroButton>
                    <PillHeroButton
                      kind="danger"
                      icon={<RotateCcw size={14} />}
                      onClick={() => {
                        setConfirmReload(false);
                        void reload().catch(() =>
                          setReloadError(
                            'Reload failed. Keep this tab open and download your recovery backup.',
                          ),
                        );
                      }}
                    >
                      Reload library
                    </PillHeroButton>
                  </PillActionGroup>
                </>
              }
            >
              <p>
                Reloading loads the newer library saved in another tab and discards unsaved edits in
                this tab.
              </p>
              <p className="muted small">
                Download a recovery backup first if you want to import your edits as copies
                afterward.
              </p>
            </PillSheet>
          )}
          <ToastViewport />
        </div>
      </PillPortalContext>
    </ShellMenuContext>
  );
}

function NavigationSheet({
  ready,
  statusLabel,
  onClose,
  onNewChart,
}: {
  ready: boolean;
  statusLabel: string;
  onClose: () => void;
  onNewChart: () => void;
}) {
  const path = useAppPathname();
  const router = useAppRouter();
  const { library } = useWorkspace();
  const sheetRef = useRef<PillSheetHandle>(null);
  // A link to the page already showing keeps that page, so the sheet plays its own close.
  // Another page replaces it at once, and the sheet's detached copy closes over it.
  function closeFor(href: string) {
    if (new URL(href, window.location.href).pathname === window.location.pathname) {
      sheetRef.current?.close();
    } else {
      onClose();
    }
  }
  const active = path.startsWith('/setlists')
    ? '/setlists'
    : path.startsWith('/songs') || path === '/library'
      ? '/songs'
      : path === '/recently-deleted'
        ? path
        : path.startsWith('/sheet-music')
          ? '/sheet-music'
          : path.startsWith('/settings')
            ? '/settings'
            : '/';
  const recent = recentSongs(library.songs, library.charts, 6);
  const chartSongIds = new Set(library.charts.map((chart) => chart.songId));
  const songCount = library.songs.filter((song) => chartSongIds.has(song.id)).length;
  const sheetCount = library.sheetMusic?.length ?? 0;
  function countLabel(kind: (typeof navLinks)[number]['kind']): string | undefined {
    if (!ready || kind === 'home') return undefined;
    if (kind === 'setlists')
      return library.setlists.length ? pluralize(library.setlists.length, 'setlist') : 'None yet';
    if (kind === 'songs') return songCount ? pluralize(songCount, 'song') : 'None yet';
    return sheetCount ? pluralize(sheetCount, 'score') : 'None yet';
  }
  return (
    <PillSheet
      open
      title="DrumCharter"
      subtitle={statusLabel}
      ariaLabel="Menu"
      closeLabel="Close menu"
      className="navigation-pill-sheet"
      onClose={onClose}
      sheetRef={sheetRef}
      initialFocus=".pill-sheet-dismiss"
      actions={
        <>
          <AppLink
            href="/settings"
            className="pill-nav-bar-link"
            aria-current={active === '/settings' ? 'page' : undefined}
            onClick={() => closeFor('/settings')}
          >
            <Settings2 size={16} aria-hidden="true" />
            <span>Settings</span>
          </AppLink>
          <PillHeroButton icon={<FilePlus2 size={14} />} disabled={!ready} onClick={onNewChart}>
            New chart
          </PillHeroButton>
        </>
      }
    >
      <section className="drawer-section" aria-labelledby="drawer-recent" data-morph-lock="">
        <h3 id="drawer-recent" className="pill-sheet-group-label">
          Recent Songs
        </h3>
        {recent.length === 0 ? (
          <p className="muted small">Songs you chart show up here.</p>
        ) : (
          recent.map(({ song, chart }) => (
            <SurfaceItem
              key={song.id}
              title={song.title}
              meta={artistLabel(song.artist)}
              icon={<SongArt song={song} />}
              onClick={() => {
                const href = `/charts/${chart.id}/edit`;
                closeFor(href);
                preloadRoute(href);
                router.push(href);
              }}
            />
          ))
        )}
        <AppLink
          className="pill-nav-tile"
          href="/recently-deleted"
          aria-current={active === '/recently-deleted' ? 'page' : undefined}
          aria-label="Recently deleted"
          onClick={() => closeFor('/recently-deleted')}
        >
          <Trash2 size={16} aria-hidden="true" />
          Recently deleted <small className="muted">{library.deleted?.length || ''}</small>
        </AppLink>
      </section>
      <nav className="pill-nav-grid" aria-label="Main">
        {navLinks.map(({ href, label, icon: Icon, kind }) => {
          const meta = countLabel(kind);
          const labelId = `pill-nav-label-${kind}`;
          const metaId = `pill-nav-meta-${kind}`;
          return (
            <AppLink
              key={href}
              href={href}
              className="pill-nav-tile"
              aria-labelledby={labelId}
              aria-describedby={meta ? metaId : undefined}
              aria-current={active === href ? 'page' : undefined}
              onClick={() => closeFor(href)}
            >
              <span className="pill-nav-icon" aria-hidden="true">
                <Icon size={17} />
              </span>
              <span className="pill-nav-copy">
                <span id={labelId} className="pill-nav-name">
                  {label}
                </span>
                {meta && (
                  <span id={metaId} className="pill-nav-meta">
                    {meta}
                  </span>
                )}
              </span>
            </AppLink>
          );
        })}
      </nav>
    </PillSheet>
  );
}
