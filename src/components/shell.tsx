'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  AudioLines,
  Download,
  FilePlus2,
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
import styles from './shell-design.module.css';
import workspacePage from './workspace-page.module.css';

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
  const { library, status, error, reload, retry } = useWorkspace();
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
    <div className={`app-shell ${styles.shell}`}>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <header className="command-bar no-print">
        <Link className="brand" href="/" aria-label="DrumCharter library">
          <AudioLines size={22} />
          <span>
            Drum<span className="brand-light">Charter</span>
          </span>
        </Link>
        <nav className="workspace-nav" aria-label="Main navigation">
          {nav.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={`nav-link ${active === href ? 'active' : ''}`}
              aria-current={active === href ? 'page' : undefined}
            >
              <Icon size={17} />
              <span>{label}</span>
            </Link>
          ))}
        </nav>
        <div className="command-utilities">
          <span className={`save-status status-${status}`} role="status" title={statusLabel}>
            <span className="status-dot" />
            <span className="save-label">{statusLabel}</span>
          </span>
          <ThemeButton />
          <Link className="button button-primary quick-create" href="/new" aria-label="New chart">
            <FilePlus2 size={16} />
            <span>New chart</span>
          </Link>
        </div>
      </header>
      <div className="app-body">
        {error && (
          <div className={`storage-warning no-print ${workspacePage.studio}`} role="alert">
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
      </div>
    </div>
  );
}
