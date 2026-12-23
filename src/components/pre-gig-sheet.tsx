'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, CloudOff, LoaderCircle, Play } from 'lucide-react';
import { applyAutoTimingToChart } from '@/lib/bar-detection';
import { pluralize } from '@/lib/format';
import type { Chart, Setlist } from '@/lib/model-core';
import { checkOffline, serviceWorkers } from '@/lib/offline';
import { allowInGig, type GigAllowance, type GigCheck, type GigIssue } from '@/lib/pre-gig';
import { restoreDeleted } from '@/lib/recently-deleted';
import { removeSetlistEntry, restoreSetlistEntry, type RemovedEntry } from '@/lib/setlists';
import { barText, confirmAllUncertainBars, sheetLabel } from '@/lib/sheet';
import { setSongBpm } from '@/lib/song-tempo';
import { AppLink as Link } from './app-link';
import { PillHeroLink } from './pill-dock';
import { usePreferences } from './preferences';
import { Button, numeric, PillSheet } from './ui';
import { useWorkspace } from './workspace';
import styles from './pre-gig-sheet.module.css';

type Fixed = {
  check: GigCheck;
  issue: GigIssue;
  /** What was done, in the past tense. */
  done: string;
  undo?: () => void;
};

const keyOf = (entryId: string, kind: GigIssue['kind']) => `${entryId}:${kind}`;

/**
 * Everything unsure or missing in a setlist, each with its fix beside it. A fixed line stays
 * where it was with a tick and its own Undo, so nothing moves under the finger.
 */
export function PreGigSheet({
  setlist,
  checks,
  startHref,
  onClose,
}: {
  setlist: Setlist;
  checks: GigCheck[];
  startHref?: string;
  onClose: () => void;
}) {
  const { library, mutate, editChart, saveVersion } = useWorkspace();
  const { prefs } = usePreferences();
  const [fixed, setFixed] = useState<ReadonlyMap<string, Fixed>>(new Map());
  // The order the sheet opened with, so a removed song keeps its place while Undo is on offer.
  const [order] = useState(() => setlist.entries.map((entry) => entry.id));
  const listRef = useRef<HTMLOListElement>(null);
  const refocus = useRef<string | null>(null);
  const offline = useOfflineReady();

  // The pressed button has gone: keep the keyboard on the line it belonged to.
  useEffect(() => {
    if (!refocus.current) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-issue="${refocus.current}"] :is(button, a, input)`)
      ?.focus({ preventScroll: true });
    refocus.current = null;
  });

  function fix(check: GigCheck, issue: GigIssue, done: string, undo?: () => void) {
    const key = keyOf(check.entry.id, issue.kind);
    refocus.current = key;
    setFixed((current) => new Map(current).set(key, { check, issue, done, undo }));
  }

  function undoFix(key: string) {
    fixed.get(key)?.undo?.();
    refocus.current = key;
    setFixed((current) => {
      const next = new Map(current);
      next.delete(key);
      return next;
    });
  }

  /** Change a chart, and hand back a way to put its music exactly as it was. */
  function changeChart(chart: Chart, change: (chart: Chart) => void) {
    const before = structuredClone(chart.content);
    editChart(chart.id, change);
    return () =>
      editChart(chart.id, (current) => {
        current.content = structuredClone(before);
      });
  }

  function allow(check: GigCheck, issue: GigIssue, kind: GigAllowance) {
    const set = (on: boolean) =>
      mutate((lib) => allowInGig(lib, setlist.id, check.entry.id, kind, on));
    set(true);
    fix(check, issue, 'Fine as it is', () => set(false));
  }

  function actions(check: GigCheck, issue: GigIssue): ReactNode {
    const { chart, entry } = check;
    const fine = (kind: GigAllowance) => (
      <Button kind="ghost" onClick={() => allow(check, issue, kind)}>
        Fine as it is
      </Button>
    );
    const open = chart && (
      <Link className="button button-ghost" href={`/charts/${chart.id}/edit`}>
        Open chart
      </Link>
    );
    switch (issue.kind) {
      case 'gone':
        return (
          <Button
            onClick={() => {
              let removed: RemovedEntry | undefined;
              mutate((lib) => {
                removed = removeSetlistEntry(lib, setlist.id, entry.id);
              });
              fix(check, issue, 'Removed from the setlist', () =>
                mutate((lib) => {
                  if (removed) restoreSetlistEntry(lib, removed);
                }),
              );
            }}
          >
            Remove from setlist
          </Button>
        );
      case 'copy':
        return (
          <>
            {issue.deletedId && (
              <Button
                onClick={() => {
                  mutate((lib) => restoreDeleted(lib, issue.deletedId!));
                  fix(check, issue, 'Arrangement restored');
                }}
              >
                Restore it
              </Button>
            )}
            {fine('copy')}
          </>
        );
      case 'empty':
        return (
          <>
            {open}
            {fine('empty')}
          </>
        );
      case 'tempo':
        return (
          chart && (
            <>
              <TempoField
                title={check.title}
                onSet={(bpm) =>
                  fix(
                    check,
                    issue,
                    'Tempo set',
                    changeChart(chart, (current) => {
                      setSongBpm(current.content, bpm);
                      current.content.bpmAuto = false;
                      applyAutoTimingToChart(current, {
                        duration: library.songs.find((song) => song.id === current.songId)
                          ?.duration,
                        allowTempoAdjustment: false,
                      });
                    }),
                  )
                }
              />
              {fine('tempo')}
            </>
          )
        );
      case 'estimates':
        return (
          chart && (
            <>
              <Button
                onClick={() =>
                  fix(
                    check,
                    issue,
                    `${pluralize(issue.sections.length, 'bar count')} confirmed`,
                    changeChart(chart, (current) => {
                      confirmAllUncertainBars(current.content.sections);
                    }),
                  )
                }
              >
                {issue.sections.length === 1 ? 'It’s right' : 'They’re right'}
              </Button>
              {open}
            </>
          )
        );
      case 'bars':
        return (
          <>
            {open}
            {fine('bars')}
          </>
        );
      case 'backup':
        return (
          chart && (
            <Button
              onClick={() => {
                const version = saveVersion(chart.id);
                if (!version) return;
                mutate((lib) => {
                  const target = lib.setlists
                    .find((item) => item.id === setlist.id)
                    ?.entries.find((item) => item.id === entry.id);
                  if (target) target.versionId = version.id;
                });
                fix(check, issue, 'Copy saved');
              }}
            >
              Save a copy
            </Button>
          )
        );
    }
  }

  function describe({ chart }: GigCheck, issue: GigIssue): { text: string; detail?: string } {
    const sections = chart?.content.sections ?? [];
    const list = issue.kind === 'estimates' || issue.kind === 'bars' ? issue.sections : [];
    // A name and its count stay together when the list wraps.
    const names = list
      .map((section) => {
        const name = sheetLabel(section, sections, prefs.sectionNumbering);
        if (issue.kind === 'bars') return name ?? '';
        return `${name ?? 'Section'}: ${barText(section)}`;
      })
      .filter(Boolean)
      .map((name) => name.replaceAll(' ', '\u00a0'));
    switch (issue.kind) {
      case 'gone':
        return { text: 'This song and its saved copy are no longer on this device.' };
      case 'copy':
        return { text: 'The arrangement was deleted, so this plays its saved copy.' };
      case 'empty':
        return { text: 'No sections or lyrics yet.' };
      case 'tempo':
        return { text: 'No tempo.' };
      case 'estimates':
        return {
          text: `${pluralize(list.length, 'bar count')} ${list.length === 1 ? 'is an estimate' : 'are estimates'}.`,
          detail: names.join(' · '),
        };
      case 'bars':
        return {
          text: `${pluralize(list.length, 'section')} without a bar count.`,
          detail: names.join(' · '),
        };
      case 'backup':
        return { text: 'No saved copy to fall back on if the arrangement is deleted.' };
    }
  }

  const groups = order.flatMap((entryId, index) => {
    const open = checks.find((check) => check.entry.id === entryId);
    const lines = [
      ...(open?.issues ?? []).map((issue) => ({ issue, fixed: undefined })),
      ...[...fixed.values()]
        .filter((item) => item.check.entry.id === entryId)
        // An issue that came back, from another tab say, shows as it is now.
        .filter((item) => !open?.issues.some((issue) => issue.kind === item.issue.kind))
        .map((item) => ({ issue: item.issue, fixed: item })),
    ].sort((a, b) => KINDS.indexOf(a.issue.kind) - KINDS.indexOf(b.issue.kind));
    const check =
      open ?? [...fixed.values()].find((item) => item.check.entry.id === entryId)?.check;
    return check && lines.length ? [{ check, lines, position: index + 1 }] : [];
  });
  const ready = !checks.length && offline.state !== 'no';

  return (
    <PillSheet
      title={ready ? 'Ready to play' : 'Before the gig'}
      subtitle={
        ready
          ? `Nothing to check in ${setlist.name}.`
          : checks.length
            ? `${checks.length} of ${pluralize(setlist.entries.length, 'song')} to check. You can start either way.`
            : 'The songs are ready.'
      }
      size={groups.length > 1 ? 'tall' : 'compact'}
      onClose={onClose}
      initialFocus=".pill-sheet-dismiss"
      actions={
        <>
          <span className="pill-sheet-context">{pluralize(setlist.entries.length, 'song')}</span>
          {startHref && (
            <PillHeroLink href={startHref}>
              <Play size={14} aria-hidden="true" />
              Start set
            </PillHeroLink>
          )}
        </>
      }
    >
      <p className="sr-only" role="status">
        {[...fixed.values()].at(-1)?.done}
      </p>
      {groups.length > 0 && (
        <ol ref={listRef} className={styles.songs} aria-label="Songs to check">
          {groups.map(({ check, lines, position }) => (
            <li key={check.entry.id}>
              <h3>
                <span>{String(position).padStart(2, '0')}</span>
                {check.title}
              </h3>
              {lines.map(({ issue, fixed: result }) => {
                const key = keyOf(check.entry.id, issue.kind);
                const { text, detail } = describe(check, issue);
                return (
                  <div
                    key={key}
                    className={styles.issue}
                    data-issue={key}
                    data-done={Boolean(result) || undefined}
                  >
                    <p>
                      {text}
                      {detail && <small>{detail}</small>}
                    </p>
                    <div className={styles.actions}>
                      {result ? (
                        <>
                          <span className={styles.done}>
                            <Check size={14} aria-hidden="true" />
                            {result.done}
                          </span>
                          {result.undo && (
                            <Button kind="ghost" onClick={() => undoFix(key)}>
                              Undo
                            </Button>
                          )}
                        </>
                      ) : (
                        actions(check, issue)
                      )}
                    </div>
                  </div>
                );
              })}
            </li>
          ))}
        </ol>
      )}
      {offline.state !== 'unsupported' && (
        <div className={styles.offline} role="status">
          {offline.state === 'checking' ? (
            <LoaderCircle className="spin" size={15} aria-hidden="true" />
          ) : offline.state === 'yes' ? (
            <Check size={15} aria-hidden="true" />
          ) : (
            <CloudOff size={15} aria-hidden="true" />
          )}
          <span>
            {offline.state === 'checking'
              ? 'Checking that it opens without a connection…'
              : offline.state === 'yes'
                ? 'Opens without a connection.'
                : 'Not ready to open without a connection.'}
          </span>
          {offline.state === 'no' && <Button onClick={offline.retry}>Try again</Button>}
        </div>
      )}
    </PillSheet>
  );
}

const KINDS: GigIssue['kind'][] = ['gone', 'copy', 'empty', 'tempo', 'estimates', 'bars', 'backup'];

function TempoField({ title, onSet }: { title: string; onSet: (bpm: number) => void }) {
  const [value, setValue] = useState('');
  const bpm = numeric(value);
  return (
    <form
      className={styles.tempo}
      onSubmit={(event) => {
        event.preventDefault();
        if (bpm) onSet(bpm);
      }}
    >
      <input
        aria-label={`Tempo for ${title}, BPM`}
        inputMode="decimal"
        maxLength={6}
        placeholder="BPM"
        autoComplete="off"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <Button type="submit" disabled={!bpm}>
        Set
      </Button>
    </form>
  );
}

/** Whether the app would open with no connection. Asking also finishes a stalled install. */
function useOfflineReady() {
  const [state, setState] = useState<'checking' | 'yes' | 'no' | 'unsupported'>(
    serviceWorkers ? 'checking' : 'unsupported',
  );
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!serviceWorkers) return;
    let current = true;
    void checkOffline().then((ready) => {
      if (current) setState(ready ? 'yes' : 'no');
    });
    return () => {
      current = false;
    };
  }, [attempt]);
  return {
    state,
    retry: () => {
      setState('checking');
      setAttempt((count) => count + 1);
    },
  };
}
