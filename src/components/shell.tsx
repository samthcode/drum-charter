'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  AudioLines,
  Check,
  Download,
  FilePlus2,
  HardDrive,
  LibraryBig,
  ListMusic,
  Monitor,
  Moon,
  Search,
  Settings2,
  Sun,
} from 'lucide-react';
import { createBackup, downloadFile } from '@/lib/storage';
import { useWorkspace } from './workspace';
import { Button } from './ui';

const themeSubscribe = (callback: () => void) => {
  window.addEventListener('drumcharter-theme', callback);
  window.addEventListener('storage', callback);
  return () => {
    window.removeEventListener('drumcharter-theme', callback);
    window.removeEventListener('storage', callback);
  };
};
const getTheme = () => {
  try {
    return localStorage.getItem('drumcharter-theme') || 'system';
  } catch {
    return 'system';
  }
};
function ThemeButton() {
  const theme = useSyncExternalStore(themeSubscribe, getTheme, () => 'system');
  return (
    <Button
      kind="ghost"
      aria-label={`Theme: ${theme}. Change appearance`}
      title={`Theme: ${theme}`}
      onClick={() => {
        const next = theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system';
        try {
          localStorage.setItem('drumcharter-theme', next);
        } catch {}
        document.documentElement.dataset.theme = next;
        window.dispatchEvent(new Event('drumcharter-theme'));
      }}
    >
      {theme === 'dark' ? (
        <Moon size={17} />
      ) : theme === 'light' ? (
        <Sun size={17} />
      ) : (
        <Monitor size={17} />
      )}
      <span className="desktop-only">{theme[0].toUpperCase() + theme.slice(1)}</span>
    </Button>
  );
}
const nav = [
  { href: '/', label: 'Library', icon: LibraryBig },
  { href: '/search', label: 'Find a song', icon: Search },
  { href: '/setlists', label: 'Setlists', icon: ListMusic },
  { href: '/settings', label: 'Settings', icon: Settings2 },
];
export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { library, ready, status, error, reload, retry } = useWorkspace();
  const [reloadError, setReloadError] = useState('');
  const active = path.startsWith('/setlists')
    ? '/setlists'
    : path.startsWith('/settings')
      ? '/settings'
      : path.startsWith('/search')
        ? '/search'
        : '/';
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
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <aside className="sidebar no-print">
        <Link className="brand" href="/">
          <span className="brand-icon">
            <AudioLines size={23} />
          </span>
          <span>
            Drum<span className="brand-light">Charter</span>
            <small>FIND YOUR FORM.</small>
          </span>
        </Link>
        <Link className="button button-primary sidebar-create" href="/new">
          <FilePlus2 size={17} />
          New chart
        </Link>
        <div className="nav-caption">WORKSPACE</div>
        <nav aria-label="Main navigation">
          {nav.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={`nav-link ${active === href ? 'active' : ''}`}
              aria-current={active === href ? 'page' : undefined}
            >
              <Icon size={19} />
              <span>{label}</span>
              {href === '/' && ready && <small aria-hidden="true">{library.songs.length}</small>}
            </Link>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="local-mark">
            <HardDrive size={17} />
            <span>Your music. Your device.</span>
          </div>
          <p>
            No account. No cloud library.
            <br />
            Back up your work regularly.
          </p>
          <Link href="/settings">Manage backups →</Link>
          <span className="build-label">DRUMCHARTER · MVP 0.1</span>
        </div>
      </aside>
      <div className="app-body">
        <header className="topbar no-print">
          <div className="breadcrumb">
            <span>Workspace</span>
            <span>/</span>
            <strong>
              {path.startsWith('/charts')
                ? 'Chart studio'
                : path === '/new'
                  ? 'New chart'
                  : nav.find((n) => n.href === active)?.label}
            </strong>
          </div>
          <div className="button-row">
            <span className={`save-status status-${status}`} role="status">
              <span className="status-dot" />
              {statusLabel}
            </span>
            <span className="topbar-divider" />
            <ThemeButton />
          </div>
        </header>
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
                <Download size={15} />
                Download recovery backup
              </Button>
              {status === 'conflict' ? (
                <Button
                  onClick={async () => {
                    if (
                      !window.confirm(
                        'Download a recovery backup first. Reload the newer saved library and discard unsaved changes in this tab? You can then import the backup as copies.',
                      )
                    )
                      return;
                    try {
                      await reload();
                    } catch {
                      setReloadError(
                        'Reload failed. Keep this tab open and download your recovery backup.',
                      );
                    }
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
        <footer className="app-footer no-print">
          <span>
            <Check size={12} />
            No account required
          </span>
          <span>Built for the song, not the screen.</span>
        </footer>
      </div>
    </div>
  );
}
