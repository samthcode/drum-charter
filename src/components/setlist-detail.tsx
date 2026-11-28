'use client';

import Link from 'next/link';
import { useRef, useState, type PointerEvent } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Copy,
  Download,
  Ellipsis,
  GripVertical,
  Play,
  Plus,
  Printer,
  Trash2,
} from 'lucide-react';
import { now, uid, type Setlist } from '@/lib/model';
import { gigHref, reorderSetlist, resolveSetlistEntry, setlistDocument } from '@/lib/setlists';
import { serializeSetlist } from '@/lib/render';
import { createBackup, downloadFile, fileSlug } from '@/lib/storage';
import { useWorkspace } from './workspace';
import { Button, EmptyState, Field, IconButton, Modal } from './ui';
import { NotFoundPage } from './not-found';
import { ChartDocument } from './document';
import { DocumentColorControl } from './document-color-control';
import { SongArt } from './song-art';

export function SetlistView({ id }: { id: string }) {
  const { library, mutate, saveVersion } = useWorkspace();
  const setlist = library.setlists.find((item) => item.id === id);
  const [adding, setAdding] = useState(false),
    [options, setOptions] = useState(false),
    [previewing, setPreviewing] = useState(false),
    [organising, setOrganising] = useState(false);
  const [entryOptions, setEntryOptions] = useState<string | null>(null);
  const [query, setQuery] = useState(''),
    [notice, setNotice] = useState(''),
    [fallback, setFallback] = useState(''),
    [monochrome, setMonochrome] = useState(false);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const dragging = useRef<{ id: string; target: string; y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  if (!setlist)
    return (
      <NotFoundPage
        title="Setlist not found on this device"
        action={
          <Link href="/settings" className="button">
            Import a backup
          </Link>
        }
      >
        Import a library backup to open this setlist here.
      </NotFoundPage>
    );
  const actual = setlist;
  const items = actual.entries.map((entry) => ({
    entry,
    resolved: resolveSetlistEntry(library, entry),
    document: setlistDocument(library, entry),
  }));
  const missing = items.some((item) => !item.document);
  const selected = actual.entries.find((entry) => entry.id === entryOptions);
  const selectedChart = selected && resolveSetlistEntry(library, selected);
  function edit(fn: (setlist: Setlist) => void) {
    mutate((lib) => {
      const target = lib.setlists.find((item) => item.id === id);
      if (target) {
        fn(target);
        target.updatedAt = now();
      }
    });
  }
  function move(from: string, to: string) {
    edit((set) => reorderSetlist(set, from, to));
    const title = items.find((item) => item.entry.id === from)?.resolved?.song.title ?? 'Song';
    setNotice(`${title} moved in the running order.`);
  }
  function dragMove(event: PointerEvent<HTMLButtonElement>) {
    const current = dragging.current;
    if (!current) return;
    if (Math.abs(event.clientY - current.y) > 6) current.moved = true;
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
    if (!current) return;
    suppressClick.current = current.moved;
    if (current.moved && current.id !== current.target) move(current.id, current.target);
  }
  function add(chartId: string) {
    if (actual.entries.length >= 300) {
      setNotice('A setlist can contain up to 300 songs.');
      return;
    }
    const version = saveVersion(chartId);
    if (!version) return;
    edit((set) => set.entries.push({ id: uid(), chartId, versionId: version.id, note: '' }));
    setAdding(false);
    setQuery('');
    setNotice('Song added. Changes to this arrangement stay in sync.');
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
    } catch {
      setFallback(text);
      setNotice('Select and copy the text below.');
    }
  }
  return (
    <div className="page setlist-page running-order-page" data-select-scope>
      <div className="no-print">
        <Link className="back-link" href="/setlists">
          <ArrowLeft size={15} />
          Setlists
        </Link>
        <div className="running-heading">
          <div>
            <h1>{actual.name}</h1>
            <p className="muted">
              {actual.entries.length} {actual.entries.length === 1 ? 'song' : 'songs'}
            </p>
          </div>
          <div className="button-row">
            <IconButton label="Setlist options" onClick={() => setOptions(true)}>
              <Ellipsis size={18} />
            </IconButton>
            <IconButton label="Add song" onClick={() => setAdding(true)}>
              <Plus size={18} />
            </IconButton>
          </div>
        </div>
        {actual.notes && <p className="running-notes">{actual.notes}</p>}
        <div className="running-actions">
          <h2>{previewing ? 'Print / Export' : 'Running order'}</h2>
          <div className="button-row">
            <Button kind="ghost" onClick={() => setPreviewing(!previewing)}>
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
          <p role="alert">A saved copy is missing. Restore its backup or remove the entry.</p>
        )}
        {!previewing &&
          (items.length ? (
            <ol className="running-entries" aria-label="Running order">
              {items.map(({ entry, resolved }, index) => (
                <li
                  key={entry.id}
                  className="running-entry"
                  data-entry={entry.id}
                  data-drop={dropTarget === entry.id}
                >
                  <span className="running-position">{String(index + 1).padStart(2, '0')}</span>
                  {resolved ? (
                    <Link className="running-song" href={gigHref(id, entry.id)}>
                      <SongArt song={resolved.song} />
                      <span>
                        <strong>{resolved.song.title}</strong>
                        <small>
                          {resolved.song.artist} ·{' '}
                          {resolved.archived ? 'Saved copy' : resolved.chart.content.name}
                        </small>
                        {entry.note && <small className="running-transition">{entry.note}</small>}
                      </span>
                    </Link>
                  ) : (
                    <span className="running-song">Missing song</span>
                  )}
                  {organising ? (
                    <div className="running-moves">
                      <button
                        type="button"
                        aria-label={`Move song ${index + 1} up`}
                        disabled={index === 0}
                        onClick={() => move(entry.id, actual.entries[index - 1].id)}
                      >
                        <ArrowUp size={16} />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move song ${index + 1} down`}
                        disabled={index === items.length - 1}
                        onClick={() => move(entry.id, actual.entries[index + 1].id)}
                      >
                        <ArrowDown size={16} />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="running-more"
                      aria-label={`Options for song ${index + 1}`}
                      onClick={() => setEntryOptions(entry.id)}
                    >
                      <Ellipsis size={18} />
                    </button>
                  )}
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
                    }}
                  >
                    <GripVertical size={16} />
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <EmptyState
              title="Choose your opening song"
              action={
                <Button onClick={() => setAdding(true)}>
                  <Plus size={16} />
                  Add song
                </Button>
              }
            >
              Add a song or lyrics-only arrangement from your library.
            </EmptyState>
          ))}
        {previewing && (
          <div className="button-row export-setlist-actions">
            <DocumentColorControl monochrome={monochrome} onChange={setMonochrome} />
            <Button disabled={missing || !items.length} onClick={() => window.print()}>
              <Printer size={16} />
              Print / Save as PDF
            </Button>
            <Button
              disabled={missing || !items.length}
              onClick={() =>
                downloadFile(
                  `${fileSlug(actual.name)}.md`,
                  exportText(true),
                  'text/markdown;charset=utf-8',
                )
              }
            >
              <Download size={16} />
              Markdown
            </Button>
            <Button
              disabled={missing || !items.length}
              onClick={() => downloadFile(`${fileSlug(actual.name)}.txt`, exportText(false))}
            >
              Plain text
            </Button>
            <Button disabled={missing || !items.length} onClick={() => void copyExport(true)}>
              <Copy size={16} />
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
            <Link className="button" href={gigHref(id, actual.entries[0].id)}>
              <Play size={16} />
              Start set
            </Link>
          </div>
        )}
      </div>
      {previewing && (
        <div className="setlist-print">
          <section className="chart-paper setlist-cover">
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
                    {resolved?.song.artist} · {resolved?.chart.content.name}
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
      <style media="print">{'@page { size: A4; margin: 0; }'}</style>
      {adding && (
        <Modal title="Add a song to this setlist" onClose={() => setAdding(false)}>
          <Field label="Find a song or arrangement">
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Song, artist or arrangement"
            />
          </Field>
          <div className="add-chart-list">
            {library.charts
              .filter((chart) => {
                const song = library.songs.find((item) => item.id === chart.songId);
                return (
                  song &&
                  `${song.title} ${song.artist} ${chart.content.name}`
                    .toLowerCase()
                    .includes(query.toLowerCase())
                );
              })
              .map((chart) => {
                const song = library.songs.find((item) => item.id === chart.songId)!;
                return (
                  <button
                    type="button"
                    className="add-live-chart"
                    key={chart.id}
                    onClick={() => add(chart.id)}
                  >
                    <SongArt song={song} />
                    <span>
                      <strong>{song.title}</strong>
                      <small>
                        {song.artist} · {chart.content.name}
                      </small>
                    </span>
                    <Plus size={18} />
                  </button>
                );
              })}
          </div>
          {!library.charts.length && (
            <EmptyState
              title="Create a song first"
              action={
                <Link href="/new" className="button">
                  New chart
                </Link>
              }
            >
              Songs and lyrics live in your library.
            </EmptyState>
          )}
        </Modal>
      )}
      {options && (
        <Modal title="Setlist options" onClose={() => setOptions(false)}>
          <Field label="Setlist name">
            <input
              maxLength={300}
              value={actual.name}
              onChange={(event) =>
                edit((set) => {
                  set.name = event.target.value;
                })
              }
            />
          </Field>
          <Field label="Set notes">
            <textarea
              maxLength={10000}
              rows={3}
              value={actual.notes}
              onChange={(event) =>
                edit((set) => {
                  set.notes = event.target.value;
                })
              }
            />
          </Field>
          <Button
            onClick={() =>
              downloadFile(
                `${fileSlug(actual.name)}-project.json`,
                JSON.stringify(createBackup(library, undefined, id), null, 2),
                'application/json',
              )
            }
          >
            <Download size={16} />
            Download setlist backup
          </Button>
        </Modal>
      )}
      {selected && (
        <Modal title="Song options" onClose={() => setEntryOptions(null)}>
          <Field label="Transition notes">
            <textarea
              maxLength={5000}
              rows={3}
              value={selected.note}
              onChange={(event) =>
                edit((set) => {
                  const entry = set.entries.find((item) => item.id === selected.id);
                  if (entry) entry.note = event.target.value;
                })
              }
            />
          </Field>
          <div className="button-row">
            {selectedChart && !selectedChart.archived && (
              <Link className="button" href={`/charts/${selectedChart.chart.id}/edit`}>
                Edit arrangement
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
              }}
            >
              <Trash2 size={16} />
              Remove from setlist
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
