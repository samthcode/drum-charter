'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  emptyLibrary,
  now,
  renumberChartNames,
  uid,
  type Chart,
  type ChartVersion,
  type Library,
} from '@/lib/model';
import { ConflictError, readLibrary, saveLibrary } from '@/lib/storage';

type SaveStatus = 'loading' | 'saved' | 'saving' | 'error' | 'conflict';
type WorkspaceValue = {
  library: Library;
  ready: boolean;
  status: SaveStatus;
  error: string;
  mutate: (fn: (library: Library) => void) => void;
  editChart: (id: string, fn: (chart: Chart) => void) => void;
  saveVersion: (id: string) => ChartVersion | undefined;
  reload: () => Promise<void>;
  retry: () => void;
};
const WorkspaceContext = createContext<WorkspaceValue | null>(null);
export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [library, setLibrary] = useState<Library>(emptyLibrary);
  const [status, setStatus] = useState<SaveStatus>('loading');
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const current = useRef(library),
    revision = useRef(0),
    generation = useRef(0),
    dirty = useRef(false);
  const paused = useRef(false),
    saving = useRef(false),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const mounted = useRef(false);
  const flush = useRef<() => Promise<void>>(async () => {});
  const publish = useCallback((value: Library) => {
    current.current = value;
    setLibrary(value);
  }, []);
  const reload = useCallback(async () => {
    if (saving.current) throw new Error('Wait for the current local save before reloading.');
    const value = await readLibrary();
    renumberChartNames(value.charts);
    revision.current = value.revision;
    dirty.current = false;
    paused.current = false;
    generation.current++;
    publish(value);
    setError('');
    setStatus('saved');
  }, [publish]);
  useEffect(() => {
    let cancelled = false;
    mounted.current = true;
    readLibrary()
      .then((value) => {
        if (cancelled) return;
        renumberChartNames(value.charts);
        revision.current = value.revision;
        publish(value);
        setStatus('saved');
        setReady(true);
      })
      .catch(() => {
        if (cancelled) return;
        paused.current = true;
        setReady(true);
        setStatus('error');
        setError(
          'Browser storage could not be opened. You can work in this tab, but download a project before leaving. Existing storage has not been replaced.',
        );
      });
    return () => {
      cancelled = true;
      mounted.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [publish]);
  useEffect(() => {
    flush.current = async () => {
      if (paused.current || saving.current || !dirty.current || !mounted.current) return;
      saving.current = true;
      const snapshot = current.current,
        gen = generation.current;
      try {
        const nextRevision = await saveLibrary(snapshot, revision.current);
        revision.current = nextRevision;
        channel.current?.postMessage({ revision: nextRevision });
        if (!mounted.current) return;
        publish({ ...current.current, revision: nextRevision });
        if (generation.current === gen && !paused.current) {
          dirty.current = false;
          setStatus('saved');
          setError('');
        }
      } catch (e) {
        paused.current = true;
        if (mounted.current) {
          setStatus(e instanceof ConflictError ? 'conflict' : 'error');
          setError(
            e instanceof ConflictError
              ? e.message
              : 'Local save failed. Your work is still in this tab. Download a backup, then retry or free browser storage.',
          );
        }
      } finally {
        saving.current = false;
        if (dirty.current && !paused.current && mounted.current)
          timer.current = setTimeout(() => void flush.current(), 100);
      }
    };
  }, [publish]);
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const bus = new BroadcastChannel('drumcharter-library');
    channel.current = bus;
    bus.onmessage = (event) => {
      if (typeof event.data?.revision !== 'number' || event.data.revision <= revision.current)
        return;
      if (dirty.current || saving.current) {
        paused.current = true;
        setStatus('conflict');
        setError(
          'Another tab saved this library. Download your current project/backup before reloading; this tab will not overwrite it.',
        );
      } else
        void reload().catch(() => {
          setStatus('error');
          setError('Could not load changes from another tab. Download your work before reloading.');
        });
    };
    return () => {
      bus.close();
      channel.current = null;
    };
  }, [reload]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty.current) {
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
      generation.current++;
      dirty.current = true;
      publish(next);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('drumcharter:library-edit'));
      }
      if (!paused.current) {
        setStatus('saving');
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => void flush.current(), 400);
      }
    },
    [publish],
  );
  const editChart = useCallback(
    (id: string, fn: (chart: Chart) => void) =>
      mutate((lib) => {
        const chart = lib.charts.find((c) => c.id === id);
        if (chart) {
          fn(chart);
          chart.updatedAt = now();
        }
      }),
    [mutate],
  );
  const saveVersion = useCallback(
    (id: string) => {
      const chart = current.current.charts.find((c) => c.id === id);
      if (!chart) return;
      const song = current.current.songs.find((s) => s.id === chart.songId);
      if (!song) return;
      const version: ChartVersion = {
        id: uid(),
        chartId: id,
        song: structuredClone(song),
        number:
          Math.max(
            0,
            ...current.current.versions.filter((v) => v.chartId === id).map((v) => v.number),
          ) + 1,
        createdAt: now(),
        content: structuredClone(chart.content),
        lyricsPermitted: chart.source.permitted,
        attribution: chart.source.attribution,
        sourceWarnings: structuredClone(chart.source.warnings),
        source: structuredClone(chart.source),
      };
      mutate((lib) => {
        lib.versions.push(version);
      });
      return version;
    },
    [mutate],
  );
  const retry = useCallback(() => {
    if (status === 'conflict') return;
    paused.current = false;
    dirty.current = true;
    setStatus('saving');
    void flush.current();
  }, [status]);
  return (
    <WorkspaceContext
      value={{ library, ready, status, error, mutate, editChart, saveVersion, reload, retry }}
    >
      {children}
    </WorkspaceContext>
  );
}
export function useWorkspace() {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error('Workspace provider missing');
  return value;
}
