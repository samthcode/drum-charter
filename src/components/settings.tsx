'use client';

import { useRef, useState } from 'react';
import { Download, HardDrive, ShieldCheck, Trash2, Upload } from 'lucide-react';
import { type Backup } from '@/lib/model';
import { MAX_BACKUP_BYTES, mergeBackup, parseBackup } from '@/lib/storage';
import { downloadLibraryBackup } from '@/lib/backup';
import { pluralize } from '@/lib/format';
import { useWorkspace } from './workspace';
import { useToast } from './toast';
import { Button, Busy, ErrorMessage, Field, Modal, PageHeader } from './ui';

export function SettingsView() {
  const { library, mutate, status, error, retry } = useWorkspace();
  const { showToast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [backup, setBackup] = useState<Backup | null>(null);
  const [importError, setImportError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteText, setDeleteText] = useState('');

  const workingSongs = library.songs.filter((song) =>
    library.charts.some((chart) => chart.songId === song.id),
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

  function closeDelete() {
    setDeleteOpen(false);
    setDeleteText('');
  }

  return (
    <div className="setlists-page settings-page">
      <PageHeader
        title="Settings & backups"
        subtitle="No accounts. No cloud library. A few good habits to protect your charts."
      />
      {message && (
        <p className="notice settings-notice" role="status">
          {message}
        </p>
      )}
      <div className="settings-sections">
        <section className="settings-section">
          <h2>
            <HardDrive size={18} aria-hidden="true" />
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
              <ShieldCheck size={16} aria-hidden="true" />
              Request persistent browser storage
            </Button>
          </div>
        </section>

        <section className="settings-section">
          <h2>
            <Download size={18} aria-hidden="true" />
            Backup & restore
          </h2>
          <p>
            A library backup contains editable source/configuration, drafts, saved chart versions,
            and setlist dependencies—not generated PDFs or audio.
          </p>
          <div className="button-row">
            <Button
              kind="primary"
              onClick={() => {
                downloadLibraryBackup(library);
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
            Backups may contain lyrics and personal notes. Files are not encrypted by default. Keep
            downloaded PDFs separately if you want a fixed visual archive.
          </p>
          <ErrorMessage>{importError}</ErrorMessage>
          {backup && (
            <div className="import-summary">
              <h3>Review import</h3>
              <p>
                {pluralize(backup.library.songs.length, 'song')} ·{' '}
                {pluralize(backup.library.charts.length, 'arrangement')} ·{' '}
                {pluralize(backup.library.versions.length, 'version')} ·{' '}
                {pluralize(backup.library.setlists.length, 'setlist')}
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
        </section>

        <section className="settings-section">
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

        <section className="settings-section settings-danger">
          <h2>
            <Trash2 size={18} aria-hidden="true" />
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
          <div className="button-row">
            <Button kind="danger" onClick={() => setDeleteOpen(true)}>
              <Trash2 size={16} aria-hidden="true" />
              Delete local library
            </Button>
          </div>
        </section>
      </div>

      {deleteOpen && (
        <Modal title="Delete local library?" onClose={closeDelete} initialFocus="input">
          <p>
            This permanently clears all songs, arrangements, saved versions, and setlists stored in
            this browser profile.
          </p>
          <p className="muted small">
            There is no undo. Download a library backup first if you may want to restore your work.
          </p>
          <Button
            onClick={() => {
              downloadLibraryBackup(library);
              showToast('Library backup downloaded');
            }}
          >
            <Download size={16} aria-hidden="true" />
            Back up library first
          </Button>
          <form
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
            <div className="button-row end">
              <Button onClick={closeDelete}>Cancel</Button>
              <Button type="submit" kind="danger" disabled={deleteText !== 'DELETE'}>
                <Trash2 size={16} aria-hidden="true" />
                Delete local library
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
