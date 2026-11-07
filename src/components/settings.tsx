'use client';

import { useRef, useState } from 'react';
import { Download, HardDrive, ShieldCheck, Trash2, Upload } from 'lucide-react';
import { type Backup } from '@/lib/model';
import { ChartLookButton } from './appearance-editor';
import {
  createBackup,
  downloadFile,
  MAX_BACKUP_BYTES,
  mergeBackup,
  parseBackup,
} from '@/lib/storage';
import { useWorkspace } from './workspace';
import { Button, Busy, ErrorMessage, Field } from './ui';
import workspacePage from './workspace-page.module.css';

export function SettingsView() {
  const { library, mutate, status, error, retry } = useWorkspace();
  const input = useRef<HTMLInputElement>(null);
  const [backup, setBackup] = useState<Backup | null>(null),
    [importError, setImportError] = useState(''),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false),
    [deleteText, setDeleteText] = useState('');
  async function readFile(file?: File) {
    if (!file) return;
    setBusy(true);
    setImportError('');
    setBackup(null);
    try {
      if (file.size > MAX_BACKUP_BYTES)
        throw new Error('Choose a project/library backup smaller than 20 MB.');
      setBackup(parseBackup(await file.text()));
    } catch (e) {
      setImportError(
        e instanceof Error ? e.message : 'Could not read backup. Your library is unchanged.',
      );
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }
  return (
    <div className={`page settings-page ${workspacePage.studio}`}>
      <div className="page-heading">
        <div>
          <h1>Settings & backups</h1>
          <p className="muted">
            No accounts. No cloud library. A few good habits to protect your charts.
          </p>
        </div>
      </div>
      <div className="settings-grid">
        <section className="panel">
          <h2>Chart looks & presets</h2>
          <p>
            Choose how your next chart starts. Customize an example section, make counts or notes
            bigger, and save different looks for different gigs.
          </p>
          <ChartLookButton defaultMode />
          <p className="small muted">
            {library.looks?.presets.length ?? 0} saved presets. Looks and preferences are included
            in your library backups. Existing charts and saved versions keep their appearance.
          </p>
        </section>
        <section className="panel">
          <h2>
            <HardDrive size={19} />
            Saved on this device
          </h2>
          <p>
            Your songs, editable charts, versions, and setlists live in this browser profile’s
            IndexedDB. Another device, browser, or profile will not have this library.
          </p>
          <p className="muted">
            Clearing site data, private browsing, device loss, or browser storage eviction can
            remove your work. Local saving is not a backup and is not encrypted from others using
            the same profile.
          </p>
          <div className="local-stats">
            <div>
              <strong>{library.songs.length}</strong>
              <span>songs</span>
            </div>
            <div>
              <strong>{library.charts.length}</strong>
              <span>charts</span>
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
            Storage status: <strong>{status === 'saved' ? 'Saved on this device' : status}</strong>
          </p>
          {error && (
            <>
              <ErrorMessage>{error}</ErrorMessage>
              {status !== 'conflict' && <Button onClick={retry}>Retry local save</Button>}
            </>
          )}
          <Button
            onClick={async () => {
              try {
                if (!navigator.storage?.persist) {
                  setMessage(
                    'This browser does not support persistent-storage requests. Keep a downloaded backup.',
                  );
                  return;
                }
                const granted = await navigator.storage.persist();
                setMessage(
                  granted
                    ? 'Persistent storage granted. It can still be deleted by clearing site data—keep backups.'
                    : 'The browser did not grant persistent storage. Keep downloaded backups.',
                );
              } catch {
                setMessage(
                  'Could not request persistent storage. Download a backup to protect your work.',
                );
              }
            }}
          >
            <ShieldCheck size={16} />
            Request persistent browser storage
          </Button>
        </section>
        <section className="panel">
          <h2>
            <Download size={19} />
            Backup & restore
          </h2>
          <p>
            A library backup contains editable source/configuration, drafts, slicing state, saved
            chart versions, and setlist dependencies—not generated PDFs or audio.
          </p>
          <Button
            kind="primary"
            className="full-width"
            onClick={() => {
              downloadFile(
                `drumcharter-library-${new Date().toISOString().slice(0, 10)}.json`,
                JSON.stringify(createBackup(library), null, 2),
                'application/json',
              );
              setMessage(
                'Backup download requested. Keep the file somewhere safe; DrumCharter cannot verify that you retained it.',
              );
            }}
          >
            <Download size={16} />
            Back up library
          </Button>
          <p className="small muted">
            Backups may contain lyrics and personal notes. Files are not encrypted by default. Keep
            downloaded PDFs separately if you want a fixed visual archive.
          </p>
          <hr />
          <input
            ref={input}
            id="backup-input"
            aria-label="Choose project or library backup"
            type="file"
            accept=".json,application/json"
            className="sr-only"
            onChange={(e) => void readFile(e.target.files?.[0])}
          />
          <Button className="full-width" onClick={() => input.current?.click()} disabled={busy}>
            {busy ? (
              <Busy>Reading backup</Busy>
            ) : (
              <>
                <Upload size={16} />
                Import project or library backup
              </>
            )}
          </Button>
          <ErrorMessage>{importError}</ErrorMessage>
          {backup && (
            <div className="import-summary">
              <h3>Review import</h3>
              <p>
                {backup.library.songs.length} songs · {backup.library.charts.length} charts ·{' '}
                {backup.library.versions.length} versions · {backup.library.setlists.length}{' '}
                setlists
              </p>
              <p className="small muted">
                Identical records are kept once. Conflicting IDs become copies, with chart/setlist
                references remapped together. Current work will not be overwritten.
              </p>
              <div className="button-row">
                <Button onClick={() => setBackup(null)}>Cancel</Button>
                <Button
                  kind="primary"
                  onClick={() => {
                    try {
                      const merged = mergeBackup(library, backup);
                      mutate((lib) => Object.assign(lib, merged));
                      setBackup(null);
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
        </section>
        <section className="panel">
          <h2>Privacy & music sources</h2>
          <p>
            Chart content and automatic sectioning stay on your device. Song/lyrics/preview lookups
            send the relevant title, artist, or recording ID to the selected music providers through
            the host’s API endpoints. No chart notes or whole private projects are uploaded.
          </p>
          <p className="small muted">
            Public API requests may still appear in hosting/provider logs. No analytics, audio
            downloads, user accounts, or cloud synchronization are included. External sheet-music
            links take you to third-party sites.
          </p>
          <p className="small muted">
            LRCLIB is free and requests identify DrumCharter. Provider access and content rights are
            separate; use lyrics you can save/export. Deezer previews depend on host enablement and
            track/territory availability.
          </p>
        </section>
        <section className="panel danger-panel">
          <h2>
            <Trash2 size={19} />
            Delete local library
          </h2>
          <p>
            This removes songs, drafts, versions, setlists, and authoring state held by this app. It
            does not delete files you have downloaded.
          </p>
          <p className="small muted">
            Download a library backup first. Other tabs may still contain older copies; close them
            before deleting.
          </p>
          <Field label="Type DELETE to confirm">
            <input
              value={deleteText}
              autoComplete="off"
              onChange={(e) => setDeleteText(e.target.value)}
            />
          </Field>
          <Button
            kind="danger"
            disabled={deleteText !== 'DELETE'}
            onClick={() => {
              mutate((lib) => {
                lib.songs = [];
                lib.charts = [];
                lib.versions = [];
                lib.setlists = [];
                delete lib.looks;
              });
              setDeleteText('');
              setMessage(
                'Local library cleared in this tab. Wait for the local save status to confirm the deletion.',
              );
            }}
          >
            <Trash2 size={16} />
            Delete local library
          </Button>
        </section>
      </div>
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
    </div>
  );
}
