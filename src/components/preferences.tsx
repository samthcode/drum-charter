'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  DEFAULT_BACKUP_HEALTH,
  DEFAULT_PREFERENCES,
  isBackupReminderDue,
  PREFS_STORAGE_KEY,
  readBackupHealth,
  readPreferences,
  resetPreferences,
  writeBackupHealth,
  writePreferences,
  type BackupHealth,
  type Preferences,
} from '@/lib/preferences-core';
import { setCrossStick } from '@/lib/drum-style';
import { useWorkspaceHasData } from './workspace';

type PreferencesContextValue = {
  prefs: Preferences;
  setPref: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;
  /** A patch, or a function of the current preferences for updates that land later (Undo). */
  updatePrefs: (
    patch: Partial<Preferences> | ((current: Preferences) => Partial<Preferences>),
  ) => void;
  replacePrefs: (next: Preferences) => void;
  resetPref: <K extends keyof Preferences>(key: K) => void;
  resetAllPrefs: () => void;
};

type BackupHealthContextValue = {
  backupHealth: BackupHealth;
  backupReminder: { due: boolean; reason: string };
  recordLibraryEdit: () => void;
  markBackupDone: () => void;
  /** Clears the edit count without claiming a backup, e.g. after the library is deleted. */
  forgetLibraryEdits: () => void;
  dismissBackupNudge: () => void;
};

const PreferencesContext = createContext<PreferencesContextValue | null>(null);
const BackupHealthContext = createContext<BackupHealthContextValue | null>(null);

export const BACKUP_EDIT_EVENT = 'drumcharter:library-edit';

function applyDocumentAttributes(prefs: Preferences) {
  if (typeof document === 'undefined') return;
  setCrossStick(prefs.crossStick);
  const root = document.documentElement;
  if (prefs.oledBlack) root.dataset.oled = 'true';
  else delete root.dataset.oled;

  if (prefs.highlightPalette !== 'orchid') root.dataset.palette = prefs.highlightPalette;
  else delete root.dataset.palette;

  if (prefs.reduceMotion === 'always') root.dataset.motion = 'reduced';
  else delete root.dataset.motion;

  if (!prefs.showPinnedCues) root.dataset.pinnedCues = 'hidden';
  else delete root.dataset.pinnedCues;

  const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (themeMeta) themeMeta.content = prefs.oledBlack ? '#000000' : '#08080c';
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const hasData = useWorkspaceHasData();
  const [prefs, setPrefs] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [backupHealth, setBackupHealth] = useState<BackupHealth>(DEFAULT_BACKUP_HEALTH);
  const [hydrated, setHydrated] = useState(false);

  // Hydrate from localStorage on client mount so SSR and initial hydration stay identical.
  useEffect(() => {
    const loaded = readPreferences();
    const health = readBackupHealth();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- client-only localStorage hydration
    setPrefs(loaded);
    setBackupHealth(health);
    applyDocumentAttributes(loaded);
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    applyDocumentAttributes(prefs);
  }, [hydrated, prefs]);

  // Listen to storage changes from other tabs.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === PREFS_STORAGE_KEY || event.key?.startsWith('drumcharter:sort:v1:')) {
        const next = readPreferences();
        setPrefs(next);
        applyDocumentAttributes(next);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const recordLibraryEdit = useCallback(() => {
    setBackupHealth((prev) => {
      const next: BackupHealth = { ...prev, editsSinceBackup: prev.editsSinceBackup + 1 };
      writeBackupHealth(next);
      return next;
    });
  }, []);

  useEffect(() => {
    window.addEventListener(BACKUP_EDIT_EVENT, recordLibraryEdit);
    return () => window.removeEventListener(BACKUP_EDIT_EVENT, recordLibraryEdit);
  }, [recordLibraryEdit]);

  const commit = useCallback((updater: (current: Preferences) => Preferences) => {
    setPrefs((prev) => {
      const next = updater(prev);
      writePreferences(next);
      applyDocumentAttributes(next);
      return next;
    });
  }, []);

  const setPref = useCallback(
    <K extends keyof Preferences>(key: K, value: Preferences[K]) => {
      commit((current) => ({ ...current, [key]: value }));
    },
    [commit],
  );

  const updatePrefs = useCallback(
    (patch: Partial<Preferences> | ((current: Preferences) => Partial<Preferences>)) => {
      commit((current) => ({
        ...current,
        ...(typeof patch === 'function' ? patch(current) : patch),
      }));
    },
    [commit],
  );

  const replacePrefs = useCallback(
    (next: Preferences) => {
      commit(() => next);
    },
    [commit],
  );

  const resetPref = useCallback(
    <K extends keyof Preferences>(key: K) => {
      commit((current) => ({ ...current, [key]: structuredClone(DEFAULT_PREFERENCES[key]) }));
    },
    [commit],
  );

  const resetAllPrefs = useCallback(() => {
    commit(resetPreferences);
  }, [commit]);

  const markBackupDone = useCallback(() => {
    const next: BackupHealth = {
      lastBackupAt: new Date().toISOString(),
      editsSinceBackup: 0,
      dismissedAt: null,
    };
    setBackupHealth(next);
    writeBackupHealth(next);
  }, []);

  const forgetLibraryEdits = useCallback(() => {
    setBackupHealth((prev) => {
      const next: BackupHealth = { ...prev, editsSinceBackup: 0, dismissedAt: null };
      writeBackupHealth(next);
      return next;
    });
  }, []);

  const dismissBackupNudge = useCallback(() => {
    setBackupHealth((prev) => {
      const next: BackupHealth = { ...prev, dismissedAt: new Date().toISOString() };
      writeBackupHealth(next);
      return next;
    });
  }, []);

  const backupReminder = useMemo(
    () =>
      hydrated ? isBackupReminderDue(prefs, backupHealth, hasData) : { due: false, reason: '' },
    [hydrated, prefs, backupHealth, hasData],
  );

  const value = useMemo<PreferencesContextValue>(
    () => ({
      prefs,
      setPref,
      updatePrefs,
      replacePrefs,
      resetPref,
      resetAllPrefs,
    }),
    [prefs, setPref, updatePrefs, replacePrefs, resetPref, resetAllPrefs],
  );

  const backupValue = useMemo<BackupHealthContextValue>(
    () => ({
      backupHealth,
      backupReminder,
      recordLibraryEdit,
      markBackupDone,
      forgetLibraryEdits,
      dismissBackupNudge,
    }),
    [
      backupHealth,
      backupReminder,
      recordLibraryEdit,
      markBackupDone,
      forgetLibraryEdits,
      dismissBackupNudge,
    ],
  );

  return (
    <PreferencesContext value={value}>
      <BackupHealthContext value={backupValue}>{children}</BackupHealthContext>
    </PreferencesContext>
  );
}

export function usePreferences(): PreferencesContextValue {
  const ctx = useContext(PreferencesContext);
  if (!ctx) throw new Error('PreferencesProvider missing');
  return ctx;
}

export function useBackupHealth(): BackupHealthContextValue {
  const ctx = useContext(BackupHealthContext);
  if (!ctx) throw new Error('PreferencesProvider missing');
  return ctx;
}
