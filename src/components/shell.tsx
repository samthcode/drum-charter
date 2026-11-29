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
import { Download, FilePlus2, Home, ListMusic, Menu, Settings2, Sparkles, X } from 'lucide-react';
import { recentSongs } from '@/lib/chart-names';
import { createBackup, downloadFile } from '@/lib/storage';
import { useWorkspace } from './workspace';
import { Button, IconButton, SurfaceItem } from './ui';
import { SongArt } from './song-art';
import { StagePulse } from './stage-pulse';
import { NEW_CHART, FIND_SONG, NewChartDialog } from './new-chart';
import { SongSearch } from './song-search';
import { useOpenChart } from './use-open-chart';

function stagePulse(path: string) {
  return (
    path === '/' ||
    path === '/library' ||
    path === '/search' ||
    path.startsWith('/setlists') ||
    /^\/charts\/[\w-]+\/edit$/.test(path)
  );
}

const links = [
  { href: '/', label: 'Home', icon: Home },
  { href: '/setlists', label: 'Setlists', icon: ListMusic },
  { href: '/settings', label: 'Settings', icon: Settings2 },
];

const ShellMenuContext = createContext<{
  open: boolean;
  openMenu: (trigger: HTMLButtonElement) => void;
} | null>(null);

export function ShellMenuButton({ className = '' }: { className?: string }) {
  const menu = useContext(ShellMenuContext);
  if (!menu) throw new Error('ShellMenuButton must be rendered inside Shell');
  return (
    <IconButton
      label="Open menu"
      className={className}
      aria-haspopup="dialog"
      aria-expanded={menu.open}
      onClick={(event) => menu.openMenu(event.currentTarget)}
    >
      <Menu size={18} aria-hidden="true" />
    </IconButton>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { library, ready, status, error, reload, retry } = useWorkspace();
  const [creating, setCreating] = useState(false);
  const [extraSearch, setExtraSearch] = useState<string | null>(null);
  useEffect(() => {
    const open = () => setCreating(true);
    window.addEventListener(NEW_CHART, open);
    return () => window.removeEventListener(NEW_CHART, open);
  }, []);
  function findSong() {
    const selector =
      'input[aria-label="Search a song to chart"], input[aria-label="Search setlists, songs and more"]';
    // Commit closing/revealing in this gesture so iOS can open the keyboard.
    flushSync(() => {
      setCreating(false);
      if (!document.querySelector(selector)) setExtraSearch(path);
      window.dispatchEvent(new Event(FIND_SONG));
    });
    document.querySelector<HTMLInputElement>(selector)?.focus();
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
  return (
    <ShellMenuContext value={{ open, openMenu }}>
      <div className="app-shell">
        {stagePulse(path) && <StagePulse />}
        <a className="skip-link" href="#main-content">
          Skip to main content
        </a>
        <header className="topbar no-print">
          <div className="topbar-brand">
            <ShellMenuButton />
            <Link href="/" className="wordmark">
              DrumCharter
            </Link>
          </div>
          <IconButton label="New chart" disabled={!ready} onClick={() => setCreating(true)}>
            <FilePlus2 size={18} aria-hidden="true" />
          </IconButton>
        </header>
        <p className="sr-only" role="status">
          {statusLabel}
        </p>
        {open && (
          <Drawer
            statusLabel={statusLabel}
            onClose={closeDrawer}
            onNewChart={() => {
              setOpen(false);
              menuRef.current?.focus();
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
              <Button
                onClick={() =>
                  downloadFile(
                    'drumcharter-recovery.json',
                    JSON.stringify(createBackup(library), null, 2),
                    'application/json',
                  )
                }
              >
                <Download size={15} aria-hidden="true" />
                Download recovery backup
              </Button>
              {status === 'conflict' ? (
                <Button
                  onClick={() => {
                    if (
                      !window.confirm(
                        'Download a recovery backup first. Reload the newer saved library and discard unsaved changes in this tab? You can then import the backup as copies.',
                      )
                    )
                      return;
                    void reload().catch(() =>
                      setReloadError(
                        'Reload failed. Keep this tab open and download your recovery backup.',
                      ),
                    );
                  }}
                >
                  Reload saved library
                </Button>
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
        {creating && <NewChartDialog onClose={() => setCreating(false)} onSearch={findSong} />}
      </div>
    </ShellMenuContext>
  );
}

function Drawer({
  statusLabel,
  onClose,
  onNewChart,
}: {
  statusLabel: string;
  onClose: () => void;
  onNewChart: () => void;
}) {
  const path = usePathname();
  const { library } = useWorkspace();
  const { openSong, demo } = useOpenChart();
  const closeRef = useRef<HTMLButtonElement>(null);
  const active = path.startsWith('/setlists')
    ? '/setlists'
    : path.startsWith('/settings')
      ? '/settings'
      : '/';
  const recent = recentSongs(library.songs, library.charts, 6);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);
  return (
    <div className="drawer-root no-print">
      <button className="drawer-backdrop" aria-label="Close menu" onClick={onClose} />
      <div className="drawer" role="dialog" aria-modal="true" aria-label="Menu">
        <div className="drawer-head">
          <strong>DrumCharter</strong>
          <IconButton ref={closeRef} label="Close menu" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </IconButton>
        </div>
        <nav className="drawer-nav" aria-label="Main">
          <button type="button" className="drawer-link" onClick={onNewChart}>
            <FilePlus2 size={18} aria-hidden="true" />
            New chart
          </button>
          {links.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className="drawer-link"
              aria-current={active === href ? 'page' : undefined}
            >
              <Icon size={18} aria-hidden="true" />
              {label}
            </Link>
          ))}
        </nav>
        <section className="drawer-section" aria-labelledby="drawer-recent">
          <h2 id="drawer-recent">Recent Songs</h2>
          {recent.length === 0 ? (
            <p className="muted small">Songs you chart show up here.</p>
          ) : (
            recent.map(({ song }) => (
              <SurfaceItem
                key={song.id}
                title={song.title}
                meta={song.artist || 'Artist not set'}
                icon={<SongArt song={song} />}
                onClick={() => openSong(song.id)}
              />
            ))
          )}
        </section>
        <Button onClick={demo}>
          <Sparkles size={16} aria-hidden="true" />
          Try the demo
        </Button>
        <p className="drawer-status">{statusLabel}</p>
      </div>
    </div>
  );
}
