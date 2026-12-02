'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Copy,
  Download,
  FileText,
  GripVertical,
  Layers,
  MoreHorizontal,
  Play,
  Pencil,
  Plus,
  Printer,
  Trash2,
} from 'lucide-react';
import { chartDisplayNames, chartsForSong, songHubHref } from '@/lib/chart-names';
import { downloadProjectBackup } from '@/lib/backup';
import {
  artistLabel,
  bpmLabel,
  compactDuration,
  pluralize,
  totalDurationLabel,
} from '@/lib/format';
import { DUR_MED, MOTION_EASE, prefersReducedMotion } from '@/lib/motion';
import { now, uid, type Setlist } from '@/lib/model';
import type { Preferences } from '@/lib/preferences';
import { gigHref, reorderSetlist, resolveSetlistEntry, setlistDocument } from '@/lib/setlists';
import { buildRenderDocument, serializeSetlist } from '@/lib/render';
import { downloadFile, fileSlug } from '@/lib/storage';
import { useWorkspace } from './workspace';
import { usePreferences } from './preferences';
import { useToast } from './toast';
import { ActionMenu } from './action-menu';
import { DeleteItemDialog } from './delete-item';
import {
  Button,
  Drawer,
  EmptyState,
  ErrorMessage,
  Field,
  IconButton,
  ListBadge,
  Modal,
} from './ui';
import { SelectField } from './select';
import { NotFoundPage } from './not-found';
import { ChartDocument } from './document';
import { DocumentColorControl } from './document-color-control';
import { SongArt } from './song-art';
import { SetlistSongPicker } from './setlist-song-picker';

function applyPrintPreferences(
  resolved: NonNullable<ReturnType<typeof resolveSetlistEntry>> | undefined,
  baseDoc: ReturnType<typeof setlistDocument>,
  prefs: Pick<Preferences, 'printPaper' | 'printLyrics' | 'printDensity'>,
) {
  if (!resolved || !baseDoc) return baseDoc;
  const prof = resolved.chart.content.profile;
  const paper = prof.paper === 'A4' ? prefs.printPaper : prof.paper;
  const density = prof.density === 'comfortable' ? prefs.printDensity : prof.density;
  const lyricMode = prof.lyricMode === 'opening' ? prefs.printLyrics : prof.lyricMode;
  if (paper === prof.paper && density === prof.density && lyricMode === prof.lyricMode) {
    return baseDoc;
  }
  const hasSections = resolved.chart.content.sections.some((section) => !section.candidate);
  if (!hasSections) {
    return {
      ...baseDoc,
      profile: { ...baseDoc.profile, paper, density },
    };
  }
  return buildRenderDocument(
    resolved.song,
    {
      ...resolved.chart.content,
      profile: { ...prof, paper, density, lyricMode },
    },
    resolved.chart.source.permitted,
    resolved.chart.source.attribution,
    resolved.chart.source.warnings,
  );
}

export function SetlistView({ id }: { id: string }) {
  const { library, mutate, saveVersion } = useWorkspace();
  const { prefs } = usePreferences();
  const { showToast } = useToast();
  const router = useRouter();
  const setlist = library.setlists.find((item) => item.id === id);
  const [adding, setAdding] = useState(false);
  const [options, setOptions] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  const [deletingSetlist, setDeletingSetlist] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [organising, setOrganising] = useState(false);
  const [entryOptions, setEntryOptions] = useState<string | null>(null);
  const [entryNoteDraft, setEntryNoteDraft] = useState('');
  const [entryChartDraft, setEntryChartDraft] = useState('');
  const [notice, setNotice] = useState('');
  const [fallback, setFallback] = useState('');
  const [monochromeOverride, setMonochromeOverride] = useState<boolean | null>(null);
  const monochrome = monochromeOverride ?? prefs.printMonochrome;
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const dragging = useRef<{ id: string; target: string; y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const listRef = useRef<HTMLOListElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousTops = useRef<Map<string, number> | null>(null);

  const entryOrderKey = setlist?.entries.map((entry) => entry.id).join(',') ?? '';

  // Smooth FLIP reorder transition whenever running order changes.
  useLayoutEffect(() => {
    const before = previousTops.current;
    previousTops.current = null;
    if (!before || !listRef.current || prefersReducedMotion()) return;
    const rows = Array.from(listRef.current.querySelectorAll<HTMLElement>('[data-entry]'));
    const deltas = rows
      .map((row) => {
        const key = row.dataset.entry;
        const oldTop = key ? before.get(key) : undefined;
        if (oldTop === undefined) return null;
        const dy = oldTop - row.getBoundingClientRect().top;
        return Math.abs(dy) >= 1 ? { row, dy } : null;
      })
      .filter((item): item is { row: HTMLElement; dy: number } => item !== null);
    for (const { row, dy } of deltas) {
      row.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], {
        duration: DUR_MED,
        easing: MOTION_EASE,
      });
    }
  }, [entryOrderKey]);

  if (!setlist)
    return (
      <NotFoundPage
        title="Setlist not found on this device"
        action={
          <Link href="/settings" className="button button-secondary">
            Import a backup
          </Link>
        }
      >
        Import a library backup to open this setlist here.
      </NotFoundPage>
    );

  const actual = setlist;
  const chartLabels = chartDisplayNames(library.charts);
  const items = actual.entries.map((entry) => {
    const resolved = resolveSetlistEntry(library, entry);
    return {
      entry,
      resolved,
      document: applyPrintPreferences(resolved, setlistDocument(library, entry), prefs),
    };
  });
  const missing = items.some((item) => !item.document);
  const totalTime = totalDurationLabel(items.map((item) => item.resolved?.song.duration));
  const selected = actual.entries.find((entry) => entry.id === entryOptions);
  const selectedChart = selected && resolveSetlistEntry(library, selected);
  const selectedSongCharts = selectedChart
    ? chartsForSong(library.charts, selectedChart.song.id)
    : [];

  function captureRowPositions() {
    if (!listRef.current || prefersReducedMotion()) return;
    const tops = new Map<string, number>();
    listRef.current.querySelectorAll<HTMLElement>('[data-entry]').forEach((row) => {
      if (row.dataset.entry) tops.set(row.dataset.entry, row.getBoundingClientRect().top);
    });
    previousTops.current = tops;
  }

  function edit(fn: (target: Setlist) => void) {
    mutate((lib) => {
      const target = lib.setlists.find((item) => item.id === id);
      if (target) {
        fn(target);
        target.updatedAt = now();
      }
    });
  }

  function move(from: string, to: string) {
    captureRowPositions();
    edit((set) => reorderSetlist(set, from, to));
    const title = items.find((item) => item.entry.id === from)?.resolved?.song.title ?? 'Song';
    setNotice(`${title} moved in the running order.`);
  }

  function dragMove(event: PointerEvent<HTMLButtonElement>) {
    const current = dragging.current;
    if (!current) return;
    if (Math.abs(event.clientY - current.y) > 6) {
      current.moved = true;
      setDraggingId(current.id);
    }
    if (!current.moved) return;
    const row = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>('[data-entry]');
    if (row?.dataset.entry) {
      current.target = row.dataset.entry;
      setDropTarget(current.target);
    }
  }

  function finishDrag() {
    const current = dragging.current;
    dragging.current = null;
    setDropTarget(null);
    setDraggingId(null);
    if (!current) return;
    suppressClick.current = current.moved;
    if (current.moved && current.id !== current.target) move(current.id, current.target);
  }

  function add(chartIds: string[]) {
    if (!chartIds.length) return;
    if (actual.entries.length + chartIds.length > 300) {
      setNotice('A setlist can contain up to 300 songs.');
      return;
    }
    const entries = chartIds.flatMap((chartId) => {
      const version = saveVersion(chartId);
      return version ? [{ id: uid(), chartId, versionId: version.id, note: '' }] : [];
    });
    edit((set) => set.entries.push(...entries));
    setAdding(false);
    setNotice(
      `${pluralize(entries.length, 'song')} added. Changes to these arrangements stay in sync.`,
    );
    showToast(`${pluralize(entries.length, 'song')} added`);
  }

  function openSetlistOptions() {
    setNameDraft(actual.name);
    setNotesDraft(actual.notes);
    setOptions(true);
  }

  function openEntryOptions(entryId: string) {
    const entry = actual.entries.find((item) => item.id === entryId);
    if (!entry) return;
    const resolved = resolveSetlistEntry(library, entry);
    setEntryNoteDraft(entry.note);
    setEntryChartDraft(resolved && !resolved.archived ? resolved.chart.id : '');
    setEntryOptions(entryId);
  }

  function duplicateCurrentSetlist() {
    const copy: Setlist = {
      id: uid(),
      name: `${actual.name} copy`.slice(0, 300),
      notes: actual.notes,
      updatedAt: now(),
      entries: actual.entries.map((entry) => ({ ...entry, id: uid() })),
    };
    mutate((lib) => lib.setlists.unshift(copy));
    showToast(`Copied "${actual.name}"`);
    router.push(`/setlists/${copy.id}`);
  }

  const exportText = (markdown: boolean) =>
    serializeSetlist(
      actual.name,
      actual.notes,
      items.flatMap(({ entry, document }) => (document ? [{ note: entry.note, document }] : [])),
      markdown,
    );

  async function copyExport(markdown: boolean) {
    const text = exportText(markdown);
    try {
      await navigator.clipboard.writeText(text);
      setNotice('Setlist copied.');
      showToast('Setlist copied');
    } catch {
      setFallback(text);
      setNotice('Select and copy the text below.');
    }
  }

  const existingChartIds = new Set(
    items
      .map(({ resolved }) => resolved?.chart.id)
      .filter((value): value is string => Boolean(value)),
  );

  return (
    <div className="page setlist-page running-order-page" data-select-scope>
      <div className="no-print">
        <Link className="back-link" href="/setlists">
          <ArrowLeft size={16} aria-hidden="true" />
          Setlists
        </Link>
        <div className="running-heading">
          <div className="running-identity">
            <ListBadge name={actual.name} big />
            <div>
              <h1 ref={headingRef} tabIndex={-1}>
                {actual.name}
              </h1>
              <p className="muted">
                {pluralize(actual.entries.length, 'song')}
                {totalTime ? ` · ${totalTime}` : ''}
              </p>
            </div>
          </div>
          <div className="button-row">
            <ActionMenu
              label="Setlist options"
              groups={[
                {
                  items: [
                    {
                      label: 'Edit name & notes',
                      icon: <Pencil size={16} aria-hidden="true" />,
                      onClick: openSetlistOptions,
                    },
                    {
                      label: 'Duplicate setlist',
                      icon: <Copy size={16} aria-hidden="true" />,
                      restoreFocus: false,
                      onClick: duplicateCurrentSetlist,
                    },
                    {
                      label: 'Download setlist backup',
                      icon: <Download size={16} aria-hidden="true" />,
                      onClick: () => {
                        downloadProjectBackup(library, actual.name, { setlistId: id });
                        showToast('Setlist backup downloaded');
                      },
                    },
                    {
                      label: 'Delete setlist',
                      icon: <Trash2 size={16} aria-hidden="true" />,
                      destructive: true,
                      onClick: () => setDeletingSetlist(true),
                    },
                  ],
                },
              ]}
            />
            {actual.entries.length > 0 && (
              <IconButton label="Add songs" onClick={() => setAdding(true)}>
                <Plus size={18} aria-hidden="true" />
              </IconButton>
            )}
          </div>
        </div>
        {actual.notes && <p className="running-notes">{actual.notes}</p>}
        <div className="running-actions">
          <h2>{previewing ? 'Print / Export' : 'Running order'}</h2>
          <div className="button-row">
            <Button
              kind="ghost"
              onClick={() => {
                setPreviewing((was) => {
                  if (was) setFallback('');
                  return !was;
                });
              }}
            >
              {previewing ? 'Back to songs' : 'Print / Export'}
            </Button>
            {!previewing && actual.entries.length > 0 && (
              <Button kind="ghost" onClick={() => setOrganising(!organising)}>
                {organising ? 'Done reordering' : 'Reorder'}
              </Button>
            )}
          </div>
        </div>
        <p className="running-notice" role="status">
          {notice}
        </p>
        {missing && (
          <ErrorMessage>
            A saved copy is missing. Restore its backup or remove the entry.
          </ErrorMessage>
        )}
        {!previewing &&
          (items.length ? (
            <ol ref={listRef} className="running-entries" aria-label="Running order">
              {items.map(({ entry, resolved }, index) => {
                const dur = compactDuration(resolved?.song.duration);
                const metaParts = resolved
                  ? [
                      artistLabel(resolved.song.artist),
                      resolved.archived ? 'Saved copy' : resolved.chart.content.name,
                      resolved.chart.content.bpm ? bpmLabel(resolved.chart.content.bpm) : '',
                      dur ?? '',
                    ].filter(Boolean)
                  : [];
                return (
                  <li
                    key={entry.id}
                    className="running-entry"
                    data-entry={entry.id}
                    data-drop={dropTarget === entry.id}
                    data-dragging={draggingId === entry.id || undefined}
                  >
                    <button
                      type="button"
                      className="running-grip"
                      aria-label={`Reorder ${resolved?.song.title ?? 'song'}`}
                      onClick={() => {
                        if (suppressClick.current) {
                          suppressClick.current = false;
                          return;
                        }
                        setOrganising(true);
                      }}
                      onPointerDown={(event) => {
                        if (!event.isPrimary || event.button !== 0) return;
                        suppressClick.current = false;
                        dragging.current = {
                          id: entry.id,
                          target: entry.id,
                          y: event.clientY,
                          moved: false,
                        };
                        event.currentTarget.setPointerCapture(event.pointerId);
                      }}
                      onPointerMove={dragMove}
                      onPointerUp={finishDrag}
                      onPointerCancel={() => {
                        dragging.current = null;
                        setDropTarget(null);
                        setDraggingId(null);
                      }}
                    >
                      <span className="running-position" aria-hidden="true">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <GripVertical size={12} aria-hidden="true" />
                    </button>
                    {resolved ? (
                      <Link
                        className="running-song"
                        href={gigHref(id, entry.id, undefined, prefs.gigStartFocus)}
                      >
                        <SongArt song={resolved.song} />
                        <span>
                          <strong>{resolved.song.title}</strong>
                          <small>{metaParts.join(' · ')}</small>
                          {entry.note && <small className="running-transition">{entry.note}</small>}
                        </span>
                      </Link>
                    ) : (
                      <span className="running-song">Missing song</span>
                    )}
                    {!organising && resolved && !resolved.archived && (
                      <Link
                        className="icon-button running-edit"
                        href={`/charts/${resolved.chart.id}/edit`}
                        aria-label={`Edit chart for ${resolved.song.title}`}
                        title="Edit chart"
                      >
                        <Pencil size={16} aria-hidden="true" />
                      </Link>
                    )}
                    {organising ? (
                      <div className="running-moves">
                        <button
                          type="button"
                          aria-label={`Move song ${index + 1} up`}
                          disabled={index === 0}
                          onClick={() => move(entry.id, actual.entries[index - 1].id)}
                        >
                          <ArrowUp size={16} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Move song ${index + 1} down`}
                          disabled={index === items.length - 1}
                          onClick={() => move(entry.id, actual.entries[index + 1].id)}
                        >
                          <ArrowDown size={16} aria-hidden="true" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="running-more"
                        aria-label={`Options for song ${index + 1}`}
                        onClick={() => openEntryOptions(entry.id)}
                      >
                        <MoreHorizontal size={18} aria-hidden="true" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ol>
          ) : (
            <EmptyState
              title="Choose your opening song"
              action={
                <Button kind="primary" onClick={() => setAdding(true)}>
                  <Plus size={16} aria-hidden="true" />
                  Add songs
                </Button>
              }
            >
              Add a song or lyrics-only arrangement from your library.
            </EmptyState>
          ))}
        {previewing && (
          <div className="button-row export-setlist-actions">
            <DocumentColorControl monochrome={monochrome} onChange={setMonochromeOverride} />
            <Button
              kind="primary"
              disabled={missing || !items.length}
              onClick={() => window.print()}
            >
              <Printer size={16} aria-hidden="true" />
              Print / Save as PDF
            </Button>
            <Button
              disabled={missing || !items.length}
              onClick={() => {
                downloadFile(
                  `${fileSlug(actual.name)}.md`,
                  exportText(true),
                  'text/markdown;charset=utf-8',
                );
                showToast('Markdown downloaded');
              }}
            >
              <Download size={16} aria-hidden="true" />
              Markdown
            </Button>
            <Button
              disabled={missing || !items.length}
              onClick={() => {
                downloadFile(`${fileSlug(actual.name)}.txt`, exportText(false));
                showToast('Plain text downloaded');
              }}
            >
              <FileText size={16} aria-hidden="true" />
              Plain text
            </Button>
            <Button disabled={missing || !items.length} onClick={() => void copyExport(true)}>
              <Copy size={16} aria-hidden="true" />
              Copy Markdown
            </Button>
            <p className="small muted">
              Printing follows the latest working arrangements. Saved copies are used if an
              arrangement is unavailable.
            </p>
          </div>
        )}
        {fallback && (
          <Field label="Copy setlist text manually">
            <textarea readOnly value={fallback} rows={8} />
          </Field>
        )}
        {!previewing && items.length > 0 && (
          <div className="running-start">
            <Link
              className="button button-primary"
              href={gigHref(id, actual.entries[0].id, undefined, prefs.gigStartFocus)}
            >
              <Play size={16} aria-hidden="true" />
              Start set
            </Link>
          </div>
        )}
      </div>
      {previewing && (
        <div className="setlist-print">
          <section className={`chart-paper paper-${prefs.printPaper.toLowerCase()} setlist-cover`}>
            <header className="paper-header">
              <p className="eyebrow">DRUMCHARTER SETLIST</p>
              <h1>{actual.name}</h1>
            </header>
            <p className="paper-notes">{actual.notes}</p>
            <ol>
              {items.map(({ entry, resolved }) => (
                <li key={entry.id}>
                  <strong>{resolved?.song.title ?? 'Missing song'}</strong>
                  <span>
                    {resolved
                      ? `${artistLabel(resolved.song.artist)} · ${resolved.chart.content.name}`
                      : 'Missing song'}
                  </span>
                  {entry.note && <p>{entry.note}</p>}
                </li>
              ))}
            </ol>
          </section>
          {items.map(
            ({ entry, document }, index) =>
              document && (
                <div className="setlist-song" key={entry.id}>
                  <ChartDocument
                    document={document}
                    monochrome={monochrome}
                    transitionNote={
                      entry.note ? `Song ${index + 1} · Transition: ${entry.note}` : undefined
                    }
                  />
                </div>
              ),
          )}
        </div>
      )}
      <style media="print">{`@page { size: ${prefs.printPaper}; margin: 0; }`}</style>
      {adding && (
        <SetlistSongPicker
          remaining={Math.max(0, 300 - actual.entries.length)}
          existingChartIds={existingChartIds}
          onAdd={add}
          onClose={() => setAdding(false)}
        />
      )}
      {options && (
        <Modal title="Setlist details" onClose={() => setOptions(false)} initialFocus="input">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const nextName = nameDraft.trim();
              if (!nextName) return;
              edit((set) => {
                set.name = nextName;
                set.notes = notesDraft.trim();
              });
              setOptions(false);
              showToast('Setlist updated');
            }}
          >
            <Field label="Setlist name">
              <input
                required
                maxLength={300}
                value={nameDraft}
                onChange={(event) => setNameDraft(event.target.value)}
              />
            </Field>
            <Field label="Set notes">
              <textarea
                maxLength={10000}
                rows={3}
                value={notesDraft}
                onChange={(event) => setNotesDraft(event.target.value)}
              />
            </Field>
            <div className="button-row end">
              <Button onClick={() => setOptions(false)}>Cancel</Button>
              <Button type="submit" kind="primary" disabled={!nameDraft.trim()}>
                Save
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {deletingSetlist && (
        <DeleteItemDialog
          target={{ kind: 'setlist', id }}
          onClose={() => setDeletingSetlist(false)}
          onDeleted={() => {
            setDeletingSetlist(false);
            showToast('Setlist deleted');
            router.push('/setlists');
          }}
        />
      )}
      {selected && (
        <Drawer
          title={selectedChart ? selectedChart.song.title : 'Song options'}
          onClose={() => setEntryOptions(null)}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const switched =
                entryChartDraft &&
                selectedChart &&
                !selectedChart.archived &&
                entryChartDraft !== selectedChart.chart.id;
              const nextVersion = switched ? saveVersion(entryChartDraft) : null;
              edit((set) => {
                const entry = set.entries.find((item) => item.id === selected.id);
                if (!entry) return;
                entry.note = entryNoteDraft.trim();
                if (switched && nextVersion) {
                  entry.chartId = entryChartDraft;
                  entry.versionId = nextVersion.id;
                }
              });
              setEntryOptions(null);
              showToast(switched ? 'Arrangement & notes updated' : 'Transition note saved');
            }}
          >
            {selectedSongCharts.length > 1 && selectedChart && !selectedChart.archived && (
              <SelectField
                label="Arrangement"
                value={entryChartDraft}
                options={selectedSongCharts.map((chart) => ({
                  value: chart.id,
                  label: chartLabels.get(chart.id) ?? chart.content.name,
                }))}
                onChange={setEntryChartDraft}
              />
            )}
            <Field label="Transition notes">
              <textarea
                maxLength={5000}
                rows={3}
                value={entryNoteDraft}
                placeholder="Count-in, segue, tempo handoff…"
                onChange={(event) => setEntryNoteDraft(event.target.value)}
              />
            </Field>
            <div className="button-row between delete-chart-confirm">
              <div className="button-row">
                {selectedChart && (
                  <Link
                    className="button button-secondary"
                    href={songHubHref(selectedChart.song.id, selectedChart.chart.id)}
                  >
                    <Layers size={16} aria-hidden="true" />
                    Song page
                  </Link>
                )}
                <Button
                  kind="danger"
                  onClick={() => {
                    edit((set) => {
                      set.entries = set.entries.filter((item) => item.id !== selected.id);
                    });
                    setEntryOptions(null);
                    setNotice('Song removed from this setlist.');
                    showToast('Removed from setlist');
                    requestAnimationFrame(() => headingRef.current?.focus());
                  }}
                >
                  <Trash2 size={16} aria-hidden="true" />
                  Remove
                </Button>
              </div>
              <div className="button-row">
                <Button onClick={() => setEntryOptions(null)}>Cancel</Button>
                <Button type="submit" kind="primary">
                  Save
                </Button>
              </div>
            </div>
          </form>
        </Drawer>
      )}
    </div>
  );
}
