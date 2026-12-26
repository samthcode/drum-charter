'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type SetStateAction,
} from 'react';
import {
  emptyLibrary,
  newVersion,
  now,
  renumberChartNames,
  type Chart,
  type ChartVersion,
  type Library,
} from '@/lib/model-core';
import {
  closeHistory,
  openHistory,
  readHistory,
  subscribeHistory,
  writeHistory,
} from '@/lib/chart-history';
import { settleMainCharts } from '@/lib/chart-names';
import { preserveRemovedMusic, relinkMusic } from '@/lib/drums';
import {
  ConflictError,
  consumePreloadedLibrary,
  preloadLibrary,
  readLibrary,
  saveLibrary,
} from '@/lib/library-store';
import { onPageLeave } from '@/lib/page-leave';
import { uid } from '@/lib/uid';
import { clearUnsaved, dropUnsaved, keepUnsaved, type Unsaved } from '@/lib/unsaved';
import { recoverUnsaved } from '@/lib/unsaved-recovery';

// Overlap IndexedDB open + read with JS execution and React hydration on page load.
if (typeof window !== 'undefined') {
  void preloadLibrary().catch(() => {
    /* Handled in WorkspaceProvider mount effect. */
  });
}

/** Names this page load in its saves, and in any edits it leaves behind. */
const PAGE = uid();

function tidyLibrary(library: Library) {
  renumberChartNames(library.charts);
  settleMainCharts(library);
}

type SaveStatus = 'loading' | 'saved' | 'saving' | 'error' | 'conflict';
type WorkspaceActions = {
  mutate: (fn: (library: Library) => void) => void;
  editChart: (id: string, fn: (chart: Chart) => void) => void;
  saveVersion: (id: string) => ChartVersion | undefined;
  reload: () => Promise<void>;
  retry: () => void;
  getLibrary: () => Library;
  /** Someone else's library, which `mutate` cannot change. */
  readOnly?: boolean;
  /** Let go of edits an earlier page left behind. */
  /** Let go of the edits one earlier page left behind, or of all of them. */
  forgetUnsaved: (page?: string) => void;
};
type WorkspaceValue = WorkspaceActions & {
  library: Library;
  ready: boolean;
};
type WorkspaceStatusValue = {
  status: SaveStatus;
  error: string;
  /** Edits from earlier pages that could not go back into the library, newest first. */
  leftBehind: Unsaved[];
};

const WorkspaceContext = createContext<WorkspaceValue | null>(null);
const WorkspaceStatusContext = createContext<WorkspaceStatusValue | null>(null);
const WorkspaceReadyContext = createContext<boolean>(false);
const WorkspaceHasDataContext = createContext<boolean>(false);
const WorkspaceActionsContext = createContext<WorkspaceActions | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [library, setLibrary] = useState<Library>(emptyLibrary);
  const [status, setStatus] = useState<SaveStatus>('loading');
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [leftBehind, setLeftBehind] = useState<Unsaved[]>([]);
  const current = useRef(library),
    revision = useRef(0),
    generation = useRef(0),
    dirty = useRef(false);
  const paused = useRef(false),
    saving = useRef(false),
    statusRef = useRef<SaveStatus>('loading'),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const mounted = useRef(false);
  const flush = useRef<() => Promise<void>>(async () => {});
  const kept = useRef(false);

  // Edits made close together share a save, except once the page is hidden: a phone may never
  // run the timer.
  const saveSoon = useCallback((delay: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (document.visibilityState === 'hidden') void flush.current();
    else timer.current = setTimeout(() => void flush.current(), delay);
  }, []);

  const updateStatus = useCallback((next: SaveStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const publish = useCallback((value: Library) => {
    current.current = value;
    setLibrary(value);
  }, []);

  const scheduleSave = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('drumcharter:library-edit'));
    }
    if (!paused.current) {
      updateStatus('saving');
      saveSoon(400);
    }
  }, [saveSoon, updateStatus]);

  const reload = useCallback(async () => {
    if (saving.current) throw new Error('Wait for the current local save before reloading.');
    const started = generation.current;
    const value = await readLibrary();
    if (generation.current !== started) {
      // An edit may have landed during an asynchronous BroadcastChannel refresh.
      // Never publish the older read over that work.
      if (dirty.current || saving.current) {
        paused.current = true;
        updateStatus('conflict');
        setError('Another tab saved this library. Download a recovery backup before reloading.');
      }
      return;
    }
    if (kept.current) dropUnsaved(PAGE);
    kept.current = false;
    tidyLibrary(value);
    revision.current = value.revision;
    dirty.current = false;
    paused.current = false;
    generation.current++;
    window.dispatchEvent(
      new CustomEvent('drumcharter:reload', {
        detail: { before: current.current, after: value },
      }),
    );
    publish(value);
    setError('');
    updateStatus('saved');
  }, [publish, updateStatus]);

  useEffect(() => {
    let cancelled = false;
    mounted.current = true;
    consumePreloadedLibrary()
      .then(async (value) => {
        if (cancelled) return;
        const recovered = await recoverUnsaved(value, tidyLibrary);
        if (cancelled) return;
        const { library } = recovered;
        tidyLibrary(library);
        revision.current = library.revision;
        publish(library);
        setLeftBehind(recovered.leftBehind);
        updateStatus('saved');
        setReady(true);
        if (library.revision !== value.revision)
          channel.current?.postMessage({ revision: library.revision });
      })
      .catch(() => {
        if (cancelled) return;
        paused.current = true;
        setReady(true);
        updateStatus('error');
        setError(
          'Browser storage could not be opened. You can work in this tab, but download a project before leaving. Existing storage has not been replaced.',
        );
      });
    return () => {
      cancelled = true;
      mounted.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [publish, updateStatus]);

  useEffect(() => {
    flush.current = async () => {
      if (paused.current || saving.current || !dirty.current || !mounted.current) return;
      saving.current = true;
      const snapshot = current.current,
        gen = generation.current;
      try {
        const nextRevision = await saveLibrary(snapshot, revision.current, {
          page: PAGE,
          edit: gen,
        });
        revision.current = nextRevision;
        channel.current?.postMessage({ revision: nextRevision });
        if (!mounted.current) return;
        // Keep revision updated on the ref without triggering a full-tree library re-render.
        current.current = { ...current.current, revision: nextRevision };
        if (generation.current === gen && !paused.current) {
          dirty.current = false;
          if (kept.current) dropUnsaved(PAGE);
          kept.current = false;
          updateStatus('saved');
          setError('');
        }
      } catch (e) {
        paused.current = true;
        if (mounted.current) {
          updateStatus(e instanceof ConflictError ? 'conflict' : 'error');
          setError(
            e instanceof ConflictError
              ? e.message
              : 'Local save failed. Your work is still in this tab. Download a backup, then retry or free browser storage.',
          );
        }
      } finally {
        saving.current = false;
        if (dirty.current && !paused.current && mounted.current) saveSoon(100);
      }
    };
  }, [saveSoon, updateStatus]);

  useEffect(
    () =>
      onPageLeave((gone) => {
        void flush.current();
        // A library that never opened, with nothing done to it, holds nothing to keep.
        if (!gone || !dirty.current || !generation.current) return;
        keepUnsaved(current.current, {
          page: PAGE,
          edit: generation.current,
          revision: revision.current,
        });
        kept.current = true;
      }),
    [],
  );

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const bus = new BroadcastChannel('drumcharter-library');
    channel.current = bus;
    bus.onmessage = (event) => {
      if (typeof event.data?.revision !== 'number' || event.data.revision <= revision.current)
        return;
      if (dirty.current || saving.current) {
        paused.current = true;
        updateStatus('conflict');
        setError(
          'Another tab saved this library. Download your current project/backup before reloading; this tab will not overwrite it.',
        );
      } else
        void reload().catch(() => {
          updateStatus('error');
          setError('Could not load changes from another tab. Download your work before reloading.');
        });
    };
    return () => {
      bus.close();
      channel.current = null;
    };
  }, [reload, updateStatus]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty.current) {
        // Started now, the save is often over by the time the question is answered.
        void flush.current();
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const mutate = useCallback(
    (fn: (library: Library) => void) => {
      const next = structuredClone(current.current);
      fn(next);
      renumberChartNames(next.charts);
      settleMainCharts(next, current.current);
      generation.current++;
      dirty.current = true;
      publish(next);
      scheduleSave();
    },
    [publish, scheduleSave],
  );

  // Structural sharing fast-path: clone only the single edited chart, preserving
  // object identity for songs, versions, setlists, and every other chart.
  const editChart = useCallback(
    (id: string, fn: (chart: Chart) => void) => {
      const prev = current.current;
      const index = prev.charts.findIndex((c) => c.id === id);
      if (index === -1) return;
      const chart = structuredClone(prev.charts[index]);
      fn(chart);
      chart.updatedAt = now();
      const charts = prev.charts.slice();
      charts[index] = chart;
      renumberChartNames(charts);
      const next: Library = { ...prev, charts };
      preserveRemovedMusic(next, prev.charts[index].content, chart.content);
      // A paste or an open form can hold music older than the score it links to.
      relinkMusic(next, chart.content);
      generation.current++;
      dirty.current = true;
      publish(next);
      scheduleSave();
    },
    [publish, scheduleSave],
  );

  const saveVersion = useCallback(
    (id: string) => {
      const version = newVersion(current.current, id);
      if (!version) return;
      mutate((lib) => {
        lib.versions.push(version);
      });
      return version;
    },
    [mutate],
  );

  const retry = useCallback(() => {
    if (statusRef.current === 'conflict') return;
    paused.current = false;
    dirty.current = true;
    updateStatus('saving');
    void flush.current();
  }, [updateStatus]);

  const getLibrary = useCallback(() => current.current, []);

  const forgetUnsaved = useCallback((page?: string) => {
    if (page) dropUnsaved(page);
    else clearUnsaved();
    setLeftBehind((items) => (page ? items.filter((item) => item.page !== page) : []));
  }, []);

  const actions = useMemo<WorkspaceActions>(
    () => ({ mutate, editChart, saveVersion, reload, retry, getLibrary, forgetUnsaved }),
    [mutate, editChart, saveVersion, reload, retry, getLibrary, forgetUnsaved],
  );

  const workspaceValue = useMemo<WorkspaceValue>(
    () => ({ library, ready, ...actions }),
    [library, ready, actions],
  );

  const statusValue = useMemo<WorkspaceStatusValue>(
    () => ({ status, error, leftBehind }),
    [status, error, leftBehind],
  );
  const hasData =
    library.charts.length > 0 ||
    library.setlists.length > 0 ||
    Boolean(library.sheetMusic?.length) ||
    Boolean(library.scoreFolders?.length) ||
    Boolean(library.deleted?.length);

  return (
    <WorkspaceActionsContext value={actions}>
      <WorkspaceReadyContext value={ready}>
        <WorkspaceHasDataContext value={hasData}>
          <WorkspaceStatusContext value={statusValue}>
            <WorkspaceContext value={workspaceValue}>{children}</WorkspaceContext>
          </WorkspaceStatusContext>
        </WorkspaceHasDataContext>
      </WorkspaceReadyContext>
    </WorkspaceActionsContext>
  );
}

const nothing = () => {};
/**
 * The pages inside read this library in place of the one on the device, which is neither read nor
 * written: what they change goes nowhere.
 */
export function ReadOnlyWorkspace({
  library,
  children,
}: {
  library: Library;
  children: ReactNode;
}) {
  const actions = useMemo<WorkspaceActions>(
    () => ({
      mutate: nothing,
      editChart: nothing,
      saveVersion: () => undefined,
      reload: async () => {},
      retry: nothing,
      getLibrary: () => library,
      readOnly: true,
      forgetUnsaved: nothing,
    }),
    [library],
  );
  const value = useMemo(() => ({ library, ready: true, ...actions }), [library, actions]);
  return (
    <WorkspaceActionsContext value={actions}>
      <WorkspaceContext value={value}>{children}</WorkspaceContext>
    </WorkspaceActionsContext>
  );
}

export function useWorkspace() {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error('Workspace provider missing');
  return value;
}

export function useWorkspaceStatus() {
  const value = useContext(WorkspaceStatusContext);
  if (!value) throw new Error('Workspace provider missing');
  return value;
}

export function useWorkspaceReady() {
  return useContext(WorkspaceReadyContext);
}

export function useWorkspaceHasData() {
  return useContext(WorkspaceHasDataContext);
}

export function useWorkspaceActions() {
  const value = useContext(WorkspaceActionsContext);
  if (!value) throw new Error('Workspace provider missing');
  return value;
}

/** Undo restores a whole chart. Once a different version arrives from another
 * tab, neither stack nor its Undo toast can safely replay a local snapshot. */
export function useChartHistory(id: string, clearToast: () => void) {
  const { getLibrary } = useWorkspaceActions();
  const { past, future } = useSyncExternalStore(
    subscribeHistory,
    () => readHistory(id),
    () => readHistory(id),
  );
  const { setPast, setFuture } = useMemo(() => {
    const set = (key: 'past' | 'future') => (update: SetStateAction<Chart[]>) => {
      const history = readHistory(id);
      const next = typeof update === 'function' ? update(history[key]) : update;
      writeHistory(id, { ...history, [key]: next });
    };
    return { setPast: set('past'), setFuture: set('future') };
  }, [id]);
  useLayoutEffect(() => {
    const current = () => getLibrary().charts.find((c) => c.id === id);
    openHistory(id, current());
    return () => closeHistory(id, current());
  }, [id, getLibrary]);
  useEffect(() => {
    function invalidate(event: Event) {
      const { before, after } = (event as CustomEvent<{ before: Library; after: Library }>).detail;
      const record = (lib: Library) => lib.charts.find((c) => c.id === id);
      if (JSON.stringify(record(before)) === JSON.stringify(record(after))) return;
      setPast([]);
      setFuture([]);
      clearToast();
    }
    window.addEventListener('drumcharter:reload', invalidate);
    return () => window.removeEventListener('drumcharter:reload', invalidate);
  }, [id, clearToast, setPast, setFuture]);
  return { past, setPast, future, setFuture };
}
