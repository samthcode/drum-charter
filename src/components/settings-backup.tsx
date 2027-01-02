'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Download, ShieldCheck, Trash2, Upload } from 'lucide-react';
import { dateLabel } from '@/lib/dates';
import { checkOffline, serviceWorkers } from '@/lib/offline';
import { type Backup } from '@/lib/model';
import { MAX_BACKUP_BYTES } from '@/lib/library-store';
import { downloadLibraryBackup } from '@/lib/backup';
import { useRecoveryFiles } from './recovery-files';
import { pluralize } from '@/lib/format';
import { backupMusic } from '@/lib/drums';
import { clearCopies, DISMISSED_TIMING, LEGACY_SCORE_DRAFTS } from '@/lib/kept';
import { clearAudio } from '@/lib/reference-media/media-store';
import { MAX_PRESETS, mergePresets, parsePreferences } from '@/lib/preferences-core';
import { AppLink } from './app-link';
import { useWorkspace, useWorkspaceStatus } from './workspace';
import { useBackupHealth, usePreferences } from './preferences';
import { useToast } from './toast';
import { useBackupCheck } from './use-backup-check';
import { Button, Busy, ErrorMessage, Field, PillSheet } from './ui';
import { PillActionGroup, PillHeroButton } from './pill-dock';
import { ChoiceSetting, PageLayout, SettingsGroup, SwitchSetting } from './settings-controls';
import checkbox from './checkbox.module.css';

/** "12 Dec 2026", or null before the first backup on this device. */
export function backupDateLabel(iso: string | null): string | null {
  return (iso && dateLabel(iso)) || null;
}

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
  const state = storageProblem
    ? 'problem'
    : ready === undefined
      ? 'checking'
      : ready
        ? 'ready'
        : 'unavailable';
  return (
    <p ref={label} role="status" className="settings-status" data-state={state}>
      {state === 'problem'
        ? 'Check local storage before going offline. Changes may be unsaved.'
        : state === 'checking'
          ? 'Preparing for offline use…'
          : state === 'ready'
            ? 'Ready for offline use on this device.'
            : 'Offline setup unavailable. Reopen online to retry.'}
    </p>
  );
}

export function BackupPage() {
  const { library, mutate, retry, forgetUnsaved } = useWorkspace();
  const { status, error, leftBehind } = useWorkspaceStatus();
  const { prefs, setPref, replacePrefs } = usePreferences();
  const { backupHealth, markBackupDone, forgetLibraryEdits } = useBackupHealth();
  const { showToast } = useToast();
  const { reportBackup, outcome } = useBackupCheck();

  const input = useRef<HTMLInputElement>(null);
  const [backup, setBackup] = useState<Backup | null>(null);
  const [restorePrefs, setRestorePrefs] = useState(true);
  const [importError, setImportError] = useState('');
  const [busy, setBusy] = useState(false);
  const [storageMessage, setStorageMessage] = useState('');
  const storageFeedback = useRef<HTMLParagraphElement>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteText, setDeleteText] = useState('');
  const deleteFormId = useId();

  const songCount = useMemo(
    () =>
      library.songs.filter((song) => library.charts.some((chart) => chart.songId === song.id))
        .length,
    [library.songs, library.charts],
  );
  const lastBackup = backupDateLabel(backupHealth.lastBackupAt);
  const scoreCount = useMemo(() => (backup ? backupMusic(backup.library).length : 0), [backup]);

  const recovery = useRecoveryFiles();
  function backUp() {
    const downloaded = downloadLibraryBackup(
      library,
      'drumcharter-library',
      prefs.includePrefsInBackup ? prefs : undefined,
    );
    if (!downloaded) {
      recovery.offer(library, prefs.includePrefsInBackup ? prefs : undefined);
      return;
    }
    void reportBackup(
      downloaded,
      'Backup downloaded. Keep the file somewhere safe.',
      markBackupDone,
    );
  }

  async function readFile(file?: File) {
    if (!file) return;
    setBusy(true);
    setImportError('');
    setBackup(null);
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new Error('Choose a backup smaller than 20 MB.');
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

  async function importBackup() {
    if (!backup) return;
    let droppedPresets = 0;
    try {
      const { mergeBackupWithIds } = await import('@/lib/storage');
      const { library: merged, setlistIds } = mergeBackupWithIds(library, backup);
      mutate((lib) => Object.assign(lib, merged));
      if (backup.preferences && restorePrefs) {
        // Presets saved here stay; the backup's are added beside them, up to the limit.
        const incoming = parsePreferences(backup.preferences);
        const presets = mergePresets(prefs.presets, incoming.presets);
        // A setlist that clashed with one here was imported under a new ID; pin that copy.
        const pinned = incoming.pinnedSetlistId;
        replacePrefs({
          ...incoming,
          presets: presets.presets,
          pinnedSetlistId: pinned ? (setlistIds.get(pinned) ?? pinned) : pinned,
        });
        droppedPresets = presets.dropped;
      }
      setBackup(null);
      showToast(
        droppedPresets
          ? `Backup imported. ${pluralize(droppedPresets, 'preset')} left out: you can keep ${MAX_PRESETS}.`
          : 'Backup imported',
      );
    } catch (e) {
      setImportError(e instanceof Error ? e.message : 'Import failed.');
    }
  }

  async function requestPersistence() {
    const show = (text: string) => {
      flushSync(() => setStorageMessage(text));
      storageFeedback.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    };
    try {
      if (!navigator.storage?.persist) {
        show('This browser can’t keep storage permanently. Keep a downloaded backup.');
        return;
      }
      const granted = await navigator.storage.persist();
      show(
        granted
          ? 'Storage kept. Clearing site data still removes it, so keep backups.'
          : 'The browser declined. Keep downloaded backups.',
      );
    } catch {
      show('Couldn’t ask the browser. Download a backup to protect your work.');
    }
  }

  function closeDelete() {
    setDeleteOpen(false);
    setDeleteText('');
  }

  const saveLabel =
    status === 'saved'
      ? 'Saved'
      : status === 'saving'
        ? 'Saving…'
        : status === 'loading'
          ? 'Opening…'
          : status === 'conflict'
            ? 'Another tab has changes'
            : 'Can’t save';

  return (
    <>
      {recovery.dialog}
      <PageLayout>
        <SettingsGroup
          id="back-up"
          title="Backup"
          footer="A backup holds your songs, arrangements, saved versions, sheet music, setlists and Recently deleted. It may include lyrics and notes, and is not encrypted."
        >
          <div className="settings-backup">
            <p className="settings-backup-state" data-due={!lastBackup || undefined}>
              {lastBackup ? `Backed up ${lastBackup}` : 'Not backed up on this device yet'}
              {lastBackup && backupHealth.editsSinceBackup > 0 && (
                <span> · {pluralize(backupHealth.editsSinceBackup, 'edit')} since</span>
              )}
            </p>
            <div className="settings-backup-actions" id="setting-restore">
              <Button kind="primary" onClick={backUp} data-setting-focus="back-up">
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
                tabIndex={-1}
                onChange={(event) => void readFile(event.target.files?.[0])}
              />
              <Button
                onClick={() => input.current?.click()}
                disabled={busy}
                data-setting-focus="restore"
              >
                {busy ? (
                  <Busy>Reading backup</Busy>
                ) : (
                  <>
                    <Upload size={16} aria-hidden="true" />
                    Restore from a backup
                  </>
                )}
              </Button>
            </div>
            <ErrorMessage>{importError}</ErrorMessage>
            {backup && (
              <div className="settings-import">
                <h3>Review import</h3>
                <p>
                  {pluralize(backup.library.songs.length, 'song')} ·{' '}
                  {pluralize(backup.library.charts.length, 'arrangement')} ·{' '}
                  {pluralize(backup.library.setlists.length, 'setlist')}
                  {backup.library.deleted?.length
                    ? ' · ' + backup.library.deleted.length + ' recently deleted'
                    : ''}
                  {scoreCount ? ' · ' + pluralize(scoreCount, 'drum sheet') : ''}
                </p>
                <p className="settings-import-note">
                  Added beside your library. Nothing here is overwritten; clashes become copies.
                </p>
                {backup.preferences && (
                  <label className="settings-check">
                    <input
                      type="checkbox"
                      className={checkbox.checkbox}
                      checked={restorePrefs}
                      onChange={(event) => setRestorePrefs(event.target.checked)}
                    />
                    <span>Also restore its settings</span>
                  </label>
                )}
                <div className="settings-backup-actions">
                  <Button onClick={() => setBackup(null)}>Cancel</Button>
                  <Button kind="primary" onClick={() => void importBackup()}>
                    Import safely
                  </Button>
                </div>
              </div>
            )}
          </div>
          <ChoiceSetting
            id="reminder"
            label="Backup reminder"
            value={prefs.backupReminder}
            stacked
            options={[
              { value: 'edits10', label: '10 edits' },
              { value: 'monthly', label: 'Monthly' },
              { value: 'quarterly', label: '3 months' },
              { value: 'never', label: 'Never' },
            ]}
            onChange={(value) => setPref('backupReminder', value)}
          />
          <SwitchSetting
            id="include-settings"
            label="Include settings and presets"
            checked={prefs.includePrefsInBackup}
            onChange={(value) => setPref('includePrefsInBackup', value)}
          />
        </SettingsGroup>

        <SettingsGroup
          id="offline"
          title="Install DrumCharter"
          footer="Saved charts and sets work offline. Search, lyrics, tempo, artwork and previews need a connection."
        >
          <div className="settings-prose">
            <OfflineStatus />
          </div>
          <details className="settings-details" data-inline="true">
            <summary>How to install</summary>
            <p>
              <strong>iPhone or iPad</strong> In Safari, Share → Add to Home Screen, with Open as
              Web App on.
            </p>
            <p>
              <strong>Android or computer</strong> Install from the browser menu. On a Mac in
              Safari, File → Add to Dock.
            </p>
            <p>
              Open the installed app online once. If it opens empty, back up here and restore the
              file there. Before a gig, try your setlist in aeroplane mode.
            </p>
          </details>
        </SettingsGroup>

        <SettingsGroup
          id="storage"
          title="Storage on this device"
          footer="Only this browser has your library. Clearing site data or private browsing can remove it."
        >
          <div className="settings-prose">
            <dl className="settings-counts">
              <div>
                <dt>Songs</dt>
                <dd>{songCount}</dd>
              </div>
              <div>
                <dt>Arrangements</dt>
                <dd>{library.charts.length}</dd>
              </div>
              <div>
                <dt>Versions</dt>
                <dd>{library.versions.length}</dd>
              </div>
              <div>
                <dt>Setlists</dt>
                <dd>{library.setlists.length}</dd>
              </div>
              <div>
                <dt>Sheet Music</dt>
                <dd>{library.sheetMusic?.length ?? 0}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>{saveLabel}</dd>
              </div>
            </dl>
            {error && (
              <div className="settings-backup-actions">
                <ErrorMessage>{error}</ErrorMessage>
                {status !== 'conflict' && <Button onClick={retry}>Retry local save</Button>}
              </div>
            )}
            <div className="settings-backup-actions">
              <Button onClick={() => void requestPersistence()}>
                <ShieldCheck size={16} aria-hidden="true" />
                Keep library on this device
              </Button>
            </div>
            {storageMessage && (
              <p ref={storageFeedback} role="status" className="settings-status">
                {storageMessage}
              </p>
            )}
          </div>
        </SettingsGroup>

        <details className="settings-details" id="setting-privacy">
          <summary>Privacy and music sources</summary>
          <p>
            Charts and section detection stay on this device. Looking up a song, its lyrics or a
            preview sends the title, artist or recording ID to music services through this site. No
            notes or whole projects are uploaded.
          </p>
          <p>
            Requests may appear in hosting and provider logs. There are no accounts, analytics or
            cloud sync. Lyrics from LRCLIB, previews from Deezer where available, tempo analysis by
            FreqBlog.
          </p>
        </details>

        <SettingsGroup id="deleted" title="Recently deleted">
          <AppLink className="pill-nav-tile" href="/recently-deleted">
            <Trash2 size={16} />
            Recently deleted · {library.deleted?.length ?? 0}
          </AppLink>
        </SettingsGroup>
        <SettingsGroup id="delete" title="Delete library">
          <div className="settings-prose">
            <p>
              Permanently clears this browser’s library, including Recently deleted. Files you have
              downloaded stay.
            </p>
            <div className="settings-backup-actions">
              <Button kind="danger" onClick={() => setDeleteOpen(true)}>
                <Trash2 size={16} aria-hidden="true" />
                Delete local library
              </Button>
            </div>
          </div>
        </SettingsGroup>
      </PageLayout>

      {deleteOpen && (
        <PillSheet
          title="Delete local library?"
          onClose={closeDelete}
          closeLabel="Cancel"
          initialFocus="input"
          actions={
            <PillActionGroup>
              <PillHeroButton
                kind="secondary"
                iconOnly
                aria-label="Back up library first"
                title="Back up library first"
                onClick={backUp}
              >
                <Download size={15} aria-hidden="true" />
              </PillHeroButton>
              <PillHeroButton
                type="submit"
                form={deleteFormId}
                kind="danger"
                icon={<Trash2 size={14} />}
                disabled={deleteText !== 'DELETE'}
              >
                Delete local library
              </PillHeroButton>
            </PillActionGroup>
          }
        >
          <p>
            This clears all songs, arrangements, saved versions, sheet music, setlists and audio
            files in this browser, including Recently deleted. This is permanent. Close other tabs
            first.
          </p>
          {leftBehind.length > 0 && <p>The unsaved edits kept from earlier are deleted too.</p>}
          {outcome}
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
                delete lib.sheetMusic;
                delete lib.scoreFolders;
                delete lib.scoreMixes;
                delete lib.deleted;
                delete lib.looks;
              });
              clearAudio().catch(() => {});
              forgetUnsaved();
              clearCopies(LEGACY_SCORE_DRAFTS);
              clearCopies(DISMISSED_TIMING);
              forgetLibraryEdits();
              closeDelete();
              showToast('Local library cleared');
            }}
          >
            <Field label="Type DELETE to confirm">
              <input
                value={deleteText}
                autoComplete="off"
                onChange={(event) => setDeleteText(event.target.value)}
              />
            </Field>
          </form>
        </PillSheet>
      )}
    </>
  );
}
