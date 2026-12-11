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
import { Download, FilePlus2, Home, Library, ListMusic, Menu, Settings2 } from 'lucide-react';
import { recentSongs } from '@/lib/chart-names';
import { downloadLibraryBackup } from '@/lib/backup';
import { artistLabel } from '@/lib/format';
import { lazyView } from '@/lib/lazy-view';
import { preloadRoute, useAppPathname, useAppRouter } from '@/lib/navigation';
import { FIND_SONG, NEW_CHART } from '@/lib/new-chart-events';
import {
  useWorkspace,
  useWorkspaceActions,
  useWorkspaceReady,
  useWorkspaceStatus,
} from './workspace';
import { useBackupHealth, usePreferences } from './preferences';
import { ToastViewport, useToast } from './toast';
import { Button, PillSheet, SurfaceItem } from './ui';
import { PillAnchorButton, PillHeroButton, PillIconCell, PillPortalContext } from './pill-dock';
import { AppLink } from './app-link';
import { SongArt } from './song-art';
import { StagePulse } from './stage-pulse';

const SEARCH_LABEL = 'Search songs, setlists or create';

const NewChartDialog = lazyView(() => import('./new-chart').then((m) => m.NewChartDialog));
const SongSearch = lazyView(() => import('./song-search').then((m) => m.SongSearch));

function stagePulse(path: string) {
  return (
    path === '/' ||
    path === '/library' ||
    path === '/songs' ||
    path === '/search' ||
    path === '/setlists' ||
    path === '/settings' ||
    /^\/setlists\/[\w-]+$/.test(path) ||
    /^\/songs\/[\w-]+$/.test(path) ||
    /^\/charts\/[\w-]+\/(edit|quick)$/.test(path) ||
    /^\/setlists\/[\w-]+\/play\/[\w-]+(?:\/(chart|lyrics))?$/.test(path)
  );
}

const links = [
  { href: '/', label: 'Home', icon: Home },
  { href: '/songs', label: 'Songs', icon: Library },
  { href: '/setlists', label: 'Setlists', icon: ListMusic },
  { href: '/settings', label: 'Settings', icon: Settings2 },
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
  const ready = useWorkspaceReady();
  const { status, error } = useWorkspaceStatus();
  const { reload, retry, getLibrary } = useWorkspaceActions();
  const { prefs } = usePreferences();
  const { markBackupDone } = useBackupHealth();
  const { showToast } = useToast();
  const [creating, setCreating] = useState(false);
  const [openedFromDrawer, setOpenedFromDrawer] = useState(false);
  const [extraSearch, setExtraSearch] = useState<string | null>(null);
  const [confirmReload, setConfirmReload] = useState(false);

  useEffect(() => {
    const open = () => {
      void NewChartDialog.preload();
      setOpenedFromDrawer(false);
      setCreating(true);
    };
    window.addEventListener(NEW_CHART, open);
    return () => window.removeEventListener(NEW_CHART, open);
  }, []);

  function findSong() {
    const selector = `input[aria-label="${SEARCH_LABEL}"]`;
    // Commit closing/revealing in this gesture so iOS can open the keyboard.
    flushSync(() => {
      setCreating(false);
      setOpenedFromDrawer(false);
      window.dispatchEvent(new Event(FIND_SONG));
      if (!document.querySelector(selector)) {
        void SongSearch.preload();
        setExtraSearch(path);
      }
    });
    document.querySelector<HTMLInputElement>(selector)?.focus({ preventScroll: true });
  }

  const [open, setOpen] = useState(false);
  const [drawerPath, setDrawerPath] = useState(path);
  const [reloadError, setReloadError] = useState('');
  const menuRef = useRef<HTMLButtonElement>(null);
  if (drawerPath !== path) {
    setDrawerPath(path);
    setOpen(false);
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

  const showStagePulse =
    !prefs.oledBlack &&
    prefs.stagePulse !== 'off' &&
    (prefs.stagePulse === 'home' ? path === '/' || path === '/search' : stagePulse(path));

  function downloadRecovery() {
    downloadLibraryBackup(
      getLibrary(),
      'drumcharter-recovery',
      prefs.includePrefsInBackup ? prefs : undefined,
    );
    markBackupDone();
    showToast('Recovery backup downloaded');
  }

  const shellMenuValue = useMemo(() => ({ open, openMenu }), [open, openMenu]);
  const [pillPortal, setPillPortal] = useState<HTMLDivElement | null>(null);

  return (
    <ShellMenuContext value={shellMenuValue}>
      <PillPortalContext value={pillPortal}>
        <div className="app-shell">
          {showStagePulse && <StagePulse />}
          <div className="dock-scrim no-print" aria-hidden="true" />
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
            <div className="storage-warning no-print" role="alert">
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
          <main id="main-content">
            {children}
            <div ref={setPillPortal} className="pill-dock-portal no-print" />
          </main>
          {extraSearch === path && (
            <div className="revealed-song-search">
              <Suspense fallback={null}>
                <SongSearch />
              </Suspense>
            </div>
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
                onSearch={findSong}
              />
            </Suspense>
          )}
          {confirmReload && (
            <PillSheet
              title="Reload saved library?"
              onClose={() => setConfirmReload(false)}
              closeLabel="Cancel"
              initialFocus=".pill-sheet-dismiss"
              actions={
                <>
                  <PillIconCell label="Download recovery backup" divided onClick={downloadRecovery}>
                    <Download size={16} aria-hidden="true" />
                  </PillIconCell>
                  <span className="pill-sheet-context">Discards unsaved tab edits</span>
                  <PillHeroButton
                    kind="danger"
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
  const active = path.startsWith('/setlists')
    ? '/setlists'
    : path.startsWith('/songs') || path === '/library'
      ? '/songs'
      : path.startsWith('/settings')
        ? '/settings'
        : '/';
  const recent = recentSongs(library.songs, library.charts, 6);
  return (
    <PillSheet
      open
      title="DrumCharter"
      subtitle={statusLabel}
      ariaLabel="Menu"
      closeLabel="Close menu"
      className="navigation-pill-sheet no-print"
      onClose={onClose}
      initialFocus=".pill-sheet-dismiss"
      actions={
        <>
          <span className="pill-sheet-context">Navigation</span>
          <PillHeroButton disabled={!ready} onClick={onNewChart}>
            <FilePlus2 size={15} aria-hidden="true" />
            New chart
          </PillHeroButton>
        </>
      }
    >
      <section className="drawer-section" aria-labelledby="drawer-recent">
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
                onClose();
                const href = `/charts/${chart.id}/edit`;
                preloadRoute(href);
                router.push(href);
              }}
            />
          ))
        )}
      </section>
      <nav className="pill-nav-grid" aria-label="Main">
        {links.map(({ href, label, icon: Icon }) => (
          <AppLink
            key={href}
            href={href}
            className="pill-nav-tile"
            aria-current={active === href ? 'page' : undefined}
            onClick={onClose}
          >
            <Icon size={18} aria-hidden="true" />
            <span>{label}</span>
          </AppLink>
        ))}
      </nav>
    </PillSheet>
  );
}
