'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, CloudOff, LoaderCircle, Play } from 'lucide-react';
import { applyAutoTimingToChart } from '@/lib/bar-detection';
import { bpmLabel, pluralize } from '@/lib/format';
import type { Chart, Section, Setlist } from '@/lib/model-core';
import { checkOffline, serviceWorkers } from '@/lib/offline';
import {
  allowInGig,
  gigFixNow,
  undoContentFix,
  type GigAllowance,
  type GigCheck,
  type GigFix,
  type GigIssue,
  type GigResult,
} from '@/lib/pre-gig';
import { restoreDeleted } from '@/lib/recently-deleted';
import { barText, confirmAllUncertainBars, sheetLabel } from '@/lib/sheet';
import { setSongBpm } from '@/lib/song-tempo';
import { AppLink as Link } from './app-link';
import { PillHeroLink } from './pill-dock';
import { usePreferences } from './preferences';
import { Button, numeric, PillSheet } from './ui';
import { useWorkspace } from './workspace';
import styles from './pre-gig-sheet.module.css';

type Fixed = GigFix & { undo?: () => void };

type Wording = { text: string; detail?: string };

type Line = Wording & {
  key: string;
  kind: GigIssue['kind'];
  /** Set once the line is settled, in place of its actions. */
  done?: string;
  canUndo?: boolean;
  open?: { check: GigCheck; issue: GigIssue };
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
  const { library, mutate, editChart, getLibrary } = useWorkspace();
  const { prefs } = usePreferences();
  const [fixed, setFixed] = useState<ReadonlyMap<string, Fixed>>(new Map());
  /** The line acted on last, for a screen reader. */
  const [last, setLast] = useState<{ key: string; undone: boolean } | null>(null);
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

  function fix(settled: Fixed) {
    const key = keyOf(settled.entryId, settled.kind);
    refocus.current = key;
    setLast({ key, undone: false });
    setFixed((current) => new Map(current).set(key, settled));
  }

  function undoFix(key: string) {
    fixed.get(key)?.undo?.();
    refocus.current = key;
    setLast({ key, undone: true });
    setFixed((current) => {
      const next = new Map(current);
      next.delete(key);
      return next;
    });
  }

  /** Change a chart's music, and hand back a way to take back that change alone. */
  function changeChart(chart: Chart, change: (chart: Chart) => void) {
    const content = () => getLibrary().charts.find((item) => item.id === chart.id)?.content;
    const before = structuredClone(content());
    editChart(chart.id, change);
    const after = structuredClone(content());
    if (!before || !after) return undefined;
    return () => editChart(chart.id, (current) => undoContentFix(current.content, before, after));
  }

  function allow(entryId: string, kind: GigAllowance) {
    const set = (on: boolean) => mutate((lib) => allowInGig(lib, setlist.id, entryId, kind, on));
    set(true);
    fix({ entryId, kind, allowed: true, undo: () => set(false) });
  }

  function actions(check: GigCheck, issue: GigIssue): ReactNode {
    const { chart } = check;
    const entryId = check.entry.id;
    const fine = (kind: GigAllowance) => (
      <Button kind="ghost" onClick={() => allow(entryId, kind)}>
        Fine as it is
      </Button>
    );
    const open = chart && (
      <Link className="button button-ghost" href={`/charts/${chart.id}/edit`}>
        Open chart
      </Link>
    );
    switch (issue.kind) {
      case 'copy':
        return (
          <>
            {issue.deletedId && (
              <Button
                onClick={() => {
                  mutate((lib) => restoreDeleted(lib, issue.deletedId!));
                  fix({ entryId, kind: 'copy' });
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
                  fix({
                    entryId,
                    kind: 'tempo',
                    undo: changeChart(chart, (current) => {
                      setSongBpm(current.content, bpm);
                      current.content.bpmAuto = false;
                      applyAutoTimingToChart(current, {
                        duration: library.songs.find((song) => song.id === current.songId)
                          ?.duration,
                        allowTempoAdjustment: false,
                      });
                    }),
                  })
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
                  fix({
                    entryId,
                    kind: 'estimates',
                    sectionIds: issue.sections.map((section) => section.id),
                    undo: changeChart(chart, (current) => {
                      confirmAllUncertainBars(current.content.sections);
                    }),
                  })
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
      case 'fermata':
        return open;
    }
  }

  /** Names with their counts, or alone. Each stays together when the list wraps. */
  function named(chart: Chart | undefined, list: Section[], counts: boolean) {
    const sections = chart?.content.sections ?? [];
    return list
      .map((section) => {
        const name = sheetLabel(section, sections, prefs.sectionNumbering);
        return counts ? `${name ?? 'Section'}: ${barText(section)}` : (name ?? '');
      })
      .filter(Boolean)
      .map((name) => name.replaceAll(' ', '\u00a0'))
      .join(' · ');
  }

  function describe(chart: Chart | undefined, issue: GigIssue): Wording {
    switch (issue.kind) {
      case 'copy':
        return { text: 'The arrangement was deleted, so this plays its saved copy.' };
      case 'empty':
        return { text: 'No sections or lyrics yet.' };
      case 'tempo':
        return { text: 'No tempo.' };
      case 'estimates':
        return {
          text: `${pluralize(issue.sections.length, 'bar count')} ${issue.sections.length === 1 ? 'is an estimate' : 'are estimates'}.`,
          detail: named(chart, issue.sections, true),
        };
      case 'bars':
        return {
          text: `${pluralize(issue.sections.length, 'section')} without a bar count.`,
          detail: named(chart, issue.sections, false),
        };
      case 'fermata':
        return {
          text:
            issue.sections.length === 1
              ? '1 fermata overlaps the section before it.'
              : `${issue.sections.length} fermatas overlap the sections before them.`,
          detail: named(chart, issue.sections, false),
        };
    }
  }

  function describeResult(chart: Chart | undefined, result: GigResult): Wording & { done: string } {
    switch (result.kind) {
      case 'allowed':
        return { ...describe(chart, result.issue), done: 'Fine as it is' };
      case 'copy':
        return { text: 'The arrangement is back.', done: 'Restored' };
      case 'tempo':
        return { text: `The tempo is ${bpmLabel(chart!.content)}.`, done: 'Set' };
      case 'estimates':
        return {
          text: `${pluralize(result.sections.length, 'bar count')} confirmed.`,
          detail: named(chart, result.sections, true),
          done: 'Confirmed',
        };
    }
  }

  // Every line is worked out from the library as it is now, whatever was tapped or undone.
  const settled = [...fixed].flatMap(([key, item]) => {
    const now = gigFixNow(library, setlist, item);
    return now
      ? [{ key, fix: item, title: now.title, ...describeResult(now.chart, now.result) }]
      : [];
  });
  const groups = setlist.entries.flatMap((entry, index) => {
    const check = checks.find((item) => item.entry.id === entry.id);
    const issues = check?.issues ?? [];
    const done = settled.filter(
      ({ fix: { entryId, kind } }) =>
        // A gap that is still there, or has come back, shows as the gap.
        entryId === entry.id && !issues.some((issue) => issue.kind === kind),
    );
    const lines: Line[] = [
      ...issues.map((issue) => ({
        key: keyOf(entry.id, issue.kind),
        kind: issue.kind,
        ...describe(check!.chart, issue),
        open: { check: check!, issue },
      })),
      ...done.map(({ key, fix: { kind, undo }, text, detail, done }) => ({
        key,
        kind,
        text,
        detail,
        done,
        canUndo: Boolean(undo),
      })),
    ].sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
    const title = check?.title ?? done[0]?.title;
    return lines.length ? [{ id: entry.id, title, lines, position: index + 1 }] : [];
  });
  const spoken = last && settled.find((line) => line.key === last.key);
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
        {last?.undone ? 'Undone' : spoken && `${spoken.title}: ${spoken.text} ${spoken.done}`}
      </p>
      {groups.length > 0 && (
        <ol ref={listRef} className={styles.songs} aria-label="Songs to check">
          {groups.map(({ id, title, lines, position }) => (
            <li key={id}>
              <h3>
                <span>{String(position).padStart(2, '0')}</span>
                {title}
              </h3>
              {lines.map(({ key, text, detail, done, canUndo, open }) => (
                <div
                  key={key}
                  className={styles.issue}
                  data-issue={key}
                  data-done={Boolean(done) || undefined}
                >
                  <p>
                    {text}
                    {detail && <small>{detail}</small>}
                  </p>
                  <div className={styles.actions}>
                    {done ? (
                      <>
                        <span className={styles.done}>
                          <Check size={14} aria-hidden="true" />
                          {done}
                        </span>
                        {canUndo && (
                          <Button kind="ghost" onClick={() => undoFix(key)}>
                            Undo
                          </Button>
                        )}
                      </>
                    ) : (
                      open && actions(open.check, open.issue)
                    )}
                  </div>
                </div>
              ))}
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

const KINDS: GigIssue['kind'][] = ['copy', 'empty', 'tempo', 'estimates', 'bars'];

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
