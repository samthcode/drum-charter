'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Copy,
  Download,
  ListMusic,
  Plus,
  Printer,
  Search,
  Trash2,
} from 'lucide-react';
import { now, uid, type Setlist } from '@/lib/model';
import { buildRenderDocument, serializeSetlist } from '@/lib/render';
import { createBackup, downloadFile, fileSlug } from '@/lib/storage';
import { useWorkspace } from './workspace';
import { Button, durationLabel, EmptyState, Field, Modal } from './ui';
import { NotFoundPage } from './not-found';
import { ChartDocument } from './document';
import { DocumentColorControl } from './document-color-control';
import workspacePage from './workspace-page.module.css';

export function SetlistsView() {
  const { library, mutate } = useWorkspace();
  const router = useRouter();
  const [creating, setCreating] = useState(false),
    [name, setName] = useState(''),
    [query, setQuery] = useState(''),
    [deleting, setDeleting] = useState<Setlist | null>(null),
    [notice, setNotice] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const visible = library.setlists.filter((item) =>
    item.name.toLowerCase().includes(query.toLowerCase()),
  );
  function create() {
    const setlist: Setlist = {
      id: uid(),
      name: name.trim() || 'Untitled setlist',
      notes: '',
      updatedAt: now(),
      entries: [],
    };
    mutate((lib) => lib.setlists.unshift(setlist));
    router.push(`/setlists/${setlist.id}`);
  }
  return (
    <div className={`page ${workspacePage.studio}`} data-select-scope>
      <div className="page-heading">
        <div>
          <h1 ref={heading} tabIndex={-1}>
            Setlists
          </h1>
          <p className="muted">
            {library.setlists.length} {library.setlists.length === 1 ? 'setlist' : 'setlists'} ·
            stored on this device
          </p>
        </div>
        <div className="button-row">
          <Button
            onClick={() =>
              downloadFile(
                'drumcharter-library.json',
                JSON.stringify(createBackup(library), null, 2),
                'application/json',
              )
            }
          >
            <Download size={16} /> Back up library
          </Button>
          <Button kind="primary" onClick={() => setCreating(true)}>
            <Plus size={17} /> New setlist
          </Button>
        </div>
      </div>
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {library.setlists.length === 0 ? (
        <EmptyState
          icon={<ListMusic size={30} />}
          title="Build your first set"
          action={
            <Button kind="primary" onClick={() => setCreating(true)}>
              <Plus size={16} />
              Create a setlist
            </Button>
          }
        >
          Arrange saved chart versions in performance order, add transition notes, and export the
          whole set.
        </EmptyState>
      ) : (
        <section aria-labelledby="saved-setlists">
          <div className={workspacePage.listToolbar}>
            <h2 id="saved-setlists">
              Saved setlists <span>{library.setlists.length}</span>
            </h2>
            <label className={workspacePage.filter}>
              <Search size={16} />
              <input
                aria-label="Filter setlists"
                placeholder="Filter setlists…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          </div>
          {visible.length === 0 ? (
            <EmptyState title="No setlists match that filter">Try another name.</EmptyState>
          ) : (
            <ul className={workspacePage.setlistRows}>
              {visible.map((s) => (
                <li key={s.id}>
                  <Link href={`/setlists/${s.id}`} className={workspacePage.setlistLink}>
                    <ListMusic size={19} />
                    <span>
                      <strong>{s.name}</strong>
                      <small>
                        {s.entries.length} {s.entries.length === 1 ? 'song' : 'songs'} · Edited{' '}
                        {new Date(s.updatedAt).toLocaleDateString()}
                      </small>
                    </span>
                  </Link>
                  <Button
                    kind="ghost"
                    aria-label={`Delete setlist ${s.name}`}
                    onClick={() => setDeleting(s)}
                  >
                    <Trash2 size={15} /> Delete
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {deleting && (
        <Modal title="Delete setlist?" onClose={() => setDeleting(null)}>
          <p>
            Delete <strong>{deleting.name}</strong>? Its songs, charts, and saved versions will stay
            in your library. Download a backup first if you may need the setlist later.
          </p>
          <div className="button-row end">
            <Button
              onClick={() =>
                downloadFile(
                  `${fileSlug(deleting.name)}-project.json`,
                  JSON.stringify(createBackup(library, undefined, deleting.id), null, 2),
                  'application/json',
                )
              }
            >
              <Download size={15} /> Download setlist backup
            </Button>
            <Button onClick={() => setDeleting(null)}>Cancel</Button>
            <Button
              kind="danger"
              onClick={() => {
                mutate((lib) => {
                  lib.setlists = lib.setlists.filter((item) => item.id !== deleting.id);
                });
                setDeleting(null);
                setNotice('Setlist deleted. Songs, charts, and saved versions were kept.');
                requestAnimationFrame(() => heading.current?.focus());
              }}
            >
              Delete setlist
            </Button>
          </div>
        </Modal>
      )}
      {creating && (
        <Modal title="New setlist" onClose={() => setCreating(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              create();
            }}
          >
            <Field label="Setlist name">
              <input
                autoFocus
                required
                maxLength={300}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Friday night / Rehearsal / Sunday…"
              />
            </Field>
            <div className="button-row end">
              <Button onClick={() => setCreating(false)}>Cancel</Button>
              <Button type="submit" kind="primary">
                Create setlist
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
export function SetlistView({ id }: { id: string }) {
  const { library, mutate, saveVersion } = useWorkspace();
  const setlist = library.setlists.find((s) => s.id === id);
  const [adding, setAdding] = useState(false),
    [previewing, setPreviewing] = useState(false),
    [notice, setNotice] = useState('');
  const [fallback, setFallback] = useState('');
  const [monochrome, setMonochrome] = useState(false);
  if (!setlist)
    return (
      <NotFoundPage
        title="Setlist not found on this device"
        kicker="Setlist unavailable"
        action={
          <Link className="button button-secondary" href="/settings">
            Import a backup
          </Link>
        }
      >
        Setlists are stored in the browser where you created them. Check the address or import a
        library backup to open this setlist here.
      </NotFoundPage>
    );
  const actual = setlist;
  function edit(fn: (s: Setlist) => void) {
    mutate((lib) => {
      const s = lib.setlists.find((s) => s.id === id);
      if (s) {
        fn(s);
        s.updatedAt = now();
      }
    });
  }
  function add(versionId: string) {
    edit((s) => {
      s.entries.push({ id: uid(), versionId, note: '' });
    });
    setAdding(false);
    setNotice('Added a pinned saved version. Later chart edits will not change this entry.');
  }
  const items = actual.entries.map((entry) => ({
    entry,
    version: library.versions.find((v) => v.id === entry.versionId),
  }));
  const missing = items.some((item) => !item.version);
  const documents = items.flatMap(({ entry, version }) =>
    version
      ? [
          {
            entry,
            document: buildRenderDocument(
              version.song,
              version.content,
              version.lyricsPermitted,
              version.attribution,
              version.sourceWarnings,
            ),
          },
        ]
      : [],
  );
  const knownDuration = items.reduce((n, item) => n + (item.version?.song.duration ?? 0), 0);
  const unknownDuration = items.filter((item) => item.version?.song.duration == null).length;
  const exportText = (markdown: boolean) =>
    serializeSetlist(
      actual.name,
      actual.notes,
      documents.map(({ entry, document }) => ({ note: entry.note, document })),
      markdown,
    );
  async function copyExport(markdown: boolean) {
    const text = exportText(markdown);
    try {
      if (!navigator.clipboard) throw new Error();
      await navigator.clipboard.writeText(text);
      setNotice(`${markdown ? 'Markdown' : 'Plain text'} setlist copied.`);
    } catch {
      setFallback(text);
      setNotice('Clipboard unavailable. Select and copy the text below.');
    }
  }
  return (
    <div className={`page setlist-page ${workspacePage.studio}`} data-select-scope>
      <div className="no-print">
        <Link className="back-link" href="/setlists">
          <ArrowLeft size={15} />
          Setlists
        </Link>
        <div className="page-heading">
          <div>
            <h1>{actual.name}</h1>
            <p className="muted">
              {actual.entries.length} songs ·{' '}
              {knownDuration
                ? `${durationLabel(knownDuration)}${unknownDuration ? ' known + unknown durations' : ' recording duration'}`
                : 'Duration unknown'}
            </p>
          </div>
          <div className="button-row">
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
              Project
            </Button>
            <Button onClick={() => setPreviewing(!previewing)}>
              <ListMusic size={16} />
              {previewing ? 'Edit setlist' : 'Preview / Export'}
            </Button>
            <Button kind="primary" onClick={() => setAdding(true)}>
              <Plus size={16} />
              Add chart
            </Button>
          </div>
        </div>
        <div className="setlist-intro panel">
          <Field label="Setlist name">
            <input
              maxLength={300}
              value={actual.name}
              onChange={(e) =>
                edit((s) => {
                  s.name = e.target.value;
                })
              }
            />
          </Field>
          <Field label="Set notes">
            <textarea
              maxLength={10_000}
              rows={2}
              value={actual.notes}
              onChange={(e) =>
                edit((s) => {
                  s.notes = e.target.value;
                })
              }
              placeholder="Count-ins, breaks, stage notes…"
            />
          </Field>
          <p className="small muted">
            Durations describe the selected recordings, not a timed estimate of your arrangement.
            Entries pin saved content and export settings; there are no generated files stored here.
          </p>
        </div>
        {notice && (
          <p className="notice" role="status">
            {notice}
          </p>
        )}
        {missing && (
          <p className="error-text" role="alert">
            A pinned version is missing. Restore its project backup or remove the entry before
            export.
          </p>
        )}
        {!previewing &&
          (actual.entries.length === 0 ? (
            <EmptyState
              title="Choose your opening song"
              action={
                <Button kind="primary" onClick={() => setAdding(true)}>
                  <Plus size={16} />
                  Add a chart
                </Button>
              }
            >
              Add an existing saved version, or save a working chart as a new version when adding
              it.
            </EmptyState>
          ) : (
            <ol className="setlist-entries">
              {items.map(({ entry, version }, index) => {
                const latest = version
                  ? library.versions
                      .filter((v) => v.chartId === version.chartId)
                      .sort((a, b) => b.number - a.number)[0]
                  : undefined;
                return (
                  <li key={entry.id} className="panel setlist-entry">
                    <span className="set-position">{String(index + 1).padStart(2, '0')}</span>
                    <div className="set-entry-main">
                      <h2>{version?.song.title ?? 'Missing chart version'}</h2>
                      <p className="muted small">
                        {version?.song.artist} · {version?.content.name} · pinned v{version?.number}
                      </p>
                      <Field label={`Transition notes for song ${index + 1}`}>
                        <input
                          maxLength={5000}
                          value={entry.note}
                          onChange={(e) =>
                            edit((s) => {
                              s.entries.find((v) => v.id === entry.id)!.note = e.target.value;
                            })
                          }
                          placeholder="e.g. No gap; count next song straight in"
                        />
                      </Field>
                      {latest && version && latest.number > version.number && (
                        <Button
                          kind="ghost"
                          onClick={() => {
                            if (
                              window.confirm(
                                `Replace this pinned chart with version ${latest.number}? This explicitly changes the prepared setlist entry.`,
                              )
                            )
                              edit((s) => {
                                s.entries.find((e) => e.id === entry.id)!.versionId = latest.id;
                              });
                          }}
                        >
                          Newer version available · update to v{latest.number}
                        </Button>
                      )}
                    </div>
                    <div className="set-entry-controls">
                      <Button
                        aria-label={`Move song ${index + 1} up`}
                        disabled={index === 0}
                        onClick={() =>
                          edit((s) => {
                            [s.entries[index - 1], s.entries[index]] = [
                              s.entries[index],
                              s.entries[index - 1],
                            ];
                          })
                        }
                      >
                        <ArrowUp size={16} />
                      </Button>
                      <Button
                        aria-label={`Move song ${index + 1} down`}
                        disabled={index === actual.entries.length - 1}
                        onClick={() =>
                          edit((s) => {
                            [s.entries[index + 1], s.entries[index]] = [
                              s.entries[index],
                              s.entries[index + 1],
                            ];
                          })
                        }
                      >
                        <ArrowDown size={16} />
                      </Button>
                      <Button
                        kind="ghost"
                        aria-label={`Remove song ${index + 1}`}
                        onClick={() => {
                          if (
                            window.confirm(
                              'Remove this entry from the setlist? The chart/version will remain in your library.',
                            )
                          )
                            edit((s) => {
                              s.entries = s.entries.filter((v) => v.id !== entry.id);
                            });
                        }}
                      >
                        <Trash2 size={16} />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ol>
          ))}
        {previewing && (
          <div className="button-row export-setlist-actions">
            <DocumentColorControl monochrome={monochrome} onChange={setMonochrome} />
            <Button
              disabled={missing || !documents.length}
              onClick={() => window.print()}
              kind="primary"
            >
              <Printer size={16} />
              Print / Save as PDF
            </Button>
            <Button
              disabled={missing || !documents.length}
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
              disabled={missing || !documents.length}
              onClick={() => downloadFile(`${fileSlug(actual.name)}.txt`, exportText(false))}
            >
              <Download size={16} />
              Plain text
            </Button>
            <Button disabled={missing || !documents.length} onClick={() => void copyExport(true)}>
              <Copy size={15} />
              Copy Markdown
            </Button>
            <Button disabled={missing || !documents.length} onClick={() => void copyExport(false)}>
              <Copy size={15} />
              Copy plain text
            </Button>
            <p className="small muted">
              Combined setlist printing uses A4. Individual chart exports also support Letter.
            </p>
          </div>
        )}
        {fallback && (
          <Field label="Copy setlist text manually">
            <textarea rows={8} readOnly value={fallback} onFocus={(e) => e.target.select()} />
          </Field>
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
              {items.map(({ entry, version }) => (
                <li key={entry.id}>
                  <strong>{version?.song.title ?? 'Missing version'}</strong>
                  <span>
                    {version?.song.artist} · {version?.content.name} · v{version?.number}
                  </span>
                  {entry.note && <p>{entry.note}</p>}
                </li>
              ))}
            </ol>
          </section>
          {documents.map(({ entry, document }, index) => (
            <div className="setlist-song" key={entry.id}>
              <ChartDocument
                document={document}
                monochrome={monochrome}
                transitionNote={
                  entry.note ? `Song ${index + 1} · Transition: ${entry.note}` : undefined
                }
              />
            </div>
          ))}
        </div>
      )}
      <style media="print">{'@page { size: A4; margin: 0; }'}</style>
      {adding && (
        <Modal title="Add a chart to this setlist" onClose={() => setAdding(false)} wide>
          <p className="muted small">
            Choose a saved version. Adding a working chart saves a new immutable version first.
          </p>
          {library.charts.length === 0 && (
            <EmptyState
              title="Create a chart first"
              action={
                <Link className="button button-primary" href="/new">
                  New chart
                </Link>
              }
            >
              Save a chart locally, then add it here.
            </EmptyState>
          )}
          <div className="add-chart-list">
            {library.charts.map((chart) => {
              const song = library.songs.find((s) => s.id === chart.songId);
              const versions = library.versions
                .filter((v) => v.chartId === chart.id)
                .sort((a, b) => b.number - a.number);
              return (
                <div className="add-chart-item" key={chart.id}>
                  <div>
                    <strong>{song?.title}</strong>
                    <span>
                      {chart.content.name} · {song?.artist}
                    </span>
                  </div>
                  <div className="button-row">
                    {versions.slice(0, 4).map((v) => (
                      <Button key={v.id} onClick={() => add(v.id)}>
                        Add v{v.number}
                      </Button>
                    ))}
                    <Button
                      disabled={!chart.content.sections.some((s) => !s.candidate)}
                      onClick={() => {
                        const v = saveVersion(chart.id);
                        if (v) add(v.id);
                      }}
                    >
                      Save current & add
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </Modal>
      )}
    </div>
  );
}
