'use client';

import Link from 'next/link';
import { flushSync } from 'react-dom';
import { usePathname } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Download, FilePlus2, Home, Library, ListMusic, Menu, Settings2 } from 'lucide-react';
import { recentSongs } from '@/lib/chart-names';
import { downloadLibraryBackup } from '@/lib/backup';
import { artistLabel } from '@/lib/format';
import { useWorkspace } from './workspace';
import { usePreferences } from './preferences';
import { ToastViewport, useToast } from './toast';
import { Button, PillSheet, SurfaceItem } from './ui';
import { PillAnchorButton, PillHeroButton, PillIconCell } from './pill-dock';
import { SongArt } from './song-art';
import { StagePulse } from './stage-pulse';
import { NEW_CHART, FIND_SONG, NewChartDialog } from './new-chart';
import { SEARCH_LABEL, SongSearch } from './song-search';
import { useOpenChart } from './use-open-chart';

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
  const path = usePathname();
  const { library, ready, status, error, reload, retry } = useWorkspace();
  const { prefs, markBackupDone } = usePreferences();
  const { showToast } = useToast();
  const [creating, setCreating] = useState(false);
  const [openedFromDrawer, setOpenedFromDrawer] = useState(false);
  const [extraSearch, setExtraSearch] = useState<string | null>(null);
  const [confirmReload, setConfirmReload] = useState(false);

  useEffect(() => {
    const open = () => {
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
      if (!document.querySelector(selector)) setExtraSearch(path);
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
      library,
      'drumcharter-recovery',
      prefs.includePrefsInBackup ? prefs : undefined,
    );
    markBackupDone();
    showToast('Recovery backup downloaded');
  }

  return (
    <ShellMenuContext value={{ open, openMenu }}>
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
        <NavigationSheet
          open={open}
          ready={ready}
          statusLabel={statusLabel}
          onClose={closeDrawer}
          onNewChart={() => {
            setOpen(false);
            setOpenedFromDrawer(true);
            setCreating(true);
          }}
        />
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
        <main id="main-content">{children}</main>
        {extraSearch === path && (
          <div className="revealed-song-search">
            <SongSearch />
          </div>
        )}
        {creating && (
          <NewChartDialog
            onClose={() => {
              const returnToMenu = openedFromDrawer;
              setCreating(false);
              setOpenedFromDrawer(false);
              if (returnToMenu) requestAnimationFrame(() => menuRef.current?.focus());
            }}
            onSearch={findSong}
          />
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
              Download a recovery backup first if you want to import your edits as copies afterward.
            </p>
          </PillSheet>
        )}
        <ToastViewport />
      </div>
    </ShellMenuContext>
  );
}

function NavigationSheet({
  open,
  ready,
  statusLabel,
  onClose,
  onNewChart,
}: {
  open: boolean;
  ready: boolean;
  statusLabel: string;
  onClose: () => void;
  onNewChart: () => void;
}) {
  const path = usePathname();
  const { library } = useWorkspace();
  const { openSong } = useOpenChart();
  const active = path.startsWith('/setlists')
    ? '/setlists'
    : path.startsWith('/songs') || path === '/library'
      ? '/songs'
      : path.startsWith('/settings')
        ? '/settings'
        : '/';
  const recent = recentSongs(library.songs, library.charts, 6);
  if (!open) return null;
  return (
    <PillSheet
      open={open}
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
      <nav className="pill-nav-grid" aria-label="Main">
        {links.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            className="pill-nav-tile"
            aria-current={active === href ? 'page' : undefined}
            onClick={onClose}
          >
            <Icon size={18} aria-hidden="true" />
            <span>{label}</span>
          </Link>
        ))}
      </nav>
      <section className="drawer-section" aria-labelledby="drawer-recent">
        <h3 id="drawer-recent" className="pill-sheet-group-label">
          Recent Songs
        </h3>
        {recent.length === 0 ? (
          <p className="muted small">Songs you chart show up here.</p>
        ) : (
          recent.map(({ song }) => (
            <SurfaceItem
              key={song.id}
              title={song.title}
              meta={artistLabel(song.artist)}
              icon={<SongArt song={song} />}
              onClick={() => {
                onClose();
                openSong(song.id);
              }}
            />
          ))
        )}
      </section>
    </PillSheet>
  );
}
