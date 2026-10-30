'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  FileInput,
  FileOutput,
  ListMusic,
  Plus,
  Redo2,
  Save,
  Scissors,
  Settings2,
  Trash2,
  Undo2,
} from 'lucide-react';
import {
  duplicateChart,
  enableLegacyAutomaticTitles,
  hasAutomaticSectionTitle,
  newSection,
  now,
  ROLES,
  roleLabel,
  resolveSectionTitles,
  sectionArrangementKey,
  setSectionCustomTitle,
  setSectionRole,
  uid,
  validMeter,
  type Chart,
  type LyricSource,
  type PreviewMatch,
  type Section,
} from '@/lib/model';
import { buildRenderDocument } from '@/lib/render';
import { reconcileLines } from '@/lib/lines';
import { createBackup, downloadFile, fileSlug, safeExternalUrl } from '@/lib/storage';
import { useWorkspace } from './workspace';
import { ChartDocument } from './document';
import { Button, EmptyState, ErrorMessage, Field, numeric } from './ui';
import { SongPreview } from './audio';
import { ChartActions } from './chart-actions';
import { DeleteItemDialog } from './delete-item';
import { BarCountField } from './bar-count';
import { TapTempoControls } from './tap-tempo';
import { SourceImport } from './source-import';
import { StructurePanel } from './structure';
import { SheetMusicLinks } from './search';
import { CustomSectionTitle, SectionTypeField } from './section-identity';

export function EditorView({ id }: { id: string }) {
  const { library, mutate, editChart, saveVersion } = useWorkspace();
  const router = useRouter();
  const chart = library.charts.find((c) => c.id === id),
    song = library.songs.find((s) => s.id === chart?.songId);
  const [selected, setSelected] = useState(''),
    [tab, setTab] = useState<'chart' | 'structure'>(
      chart && !chart.reviewed && chart.source.lines.length ? 'structure' : 'chart',
    ),
    [mobile, setMobile] = useState('edit');
  const [sourceOpen, setSourceOpen] = useState(false),
    [details, setDetails] = useState(false),
    [settings, setSettings] = useState(false),
    [deleting, setDeleting] = useState(false),
    [notice, setNotice] = useState('');
  const [past, setPast] = useState<Chart[]>([]),
    [future, setFuture] = useState<Chart[]>([]),
    [addRole, setAddRole] = useState<Section['role']>('verse'),
    [addBars, setAddBars] = useState<number | null>(null);
  if (!chart || !song)
    return (
      <div className="page">
        <EmptyState
          title="Chart not found on this device"
          action={
            <Link className="button button-primary" href="/settings">
              Import project
            </Link>
          }
        >
          Charts live in the browser where you created them. Import a project/library backup to open
          this chart here.
        </EmptyState>
      </div>
    );
  const actualChart = chart,
    actualSong = song;
  const sections = resolveSectionTitles(chart.content.sections);
  const section = sections.find((s) => s.id === selected) ?? sections.find((s) => !s.candidate);
  const document = buildRenderDocument(
    song,
    chart.content,
    chart.source.permitted,
    chart.source.attribution,
    chart.source.warnings,
  );
  const showStructure = tab === 'structure';
  function choosePreview(match: PreviewMatch | null) {
    mutate((lib) => {
      const target = lib.songs.find((item) => item.id === actualSong.id);
      if (target) target.previewMatch = match;
    });
  }
  function change(fn: (chart: Chart) => void) {
    setPast((p) => [...p.slice(-29), structuredClone(actualChart)]);
    setFuture([]);
    editChart(id, (current) => {
      const before = sectionArrangementKey(current.content.sections);
      fn(current);
      if (before !== sectionArrangementKey(current.content.sections))
        enableLegacyAutomaticTitles(current.content.sections);
    });
  }
  function updateSection(fn: (section: Section) => void) {
    if (section)
      change((c) => {
        const s = c.content.sections.find((x) => x.id === section.id);
        if (s) fn(s);
      });
  }
  function undo(redo = false) {
    const source = redo ? future : past;
    const previous = source.at(-1);
    if (!previous) return;
    if (redo) {
      setFuture((f) => f.slice(0, -1));
      setPast((p) => [...p, structuredClone(actualChart)]);
    } else {
      setPast((p) => p.slice(0, -1));
      setFuture((f) => [...f, structuredClone(actualChart)]);
    }
    mutate((lib) => {
      lib.charts = lib.charts.map((c) => (c.id === id ? { ...previous, updatedAt: now() } : c));
    });
    setNotice(redo ? 'Edit restored.' : 'Edit undone.');
  }
  function addSection() {
    const s = {
      ...newSection(roleLabel(addRole), addRole),
      bars: addBars,
      locked: addRole !== 'unknown',
      boundaryLocked: true,
    };
    change((c) => {
      c.content.sections.push(s);
      c.reviewed = true;
    });
    setSelected(s.id);
    setAddBars(null);
    setMobile('edit');
  }
  function imported(source: LyricSource, asCopy: boolean, instrumental: boolean) {
    const target = asCopy
      ? duplicateChart(actualChart, `${actualChart.content.name} · new lyrics`)
      : structuredClone(actualChart);
    target.source = source;
    target.content.sections = source.lines.length
      ? [newSection('Section A', 'unknown', structuredClone(source.lines))]
      : [];
    target.workspace = null;
    target.reviewed = false;
    setSourceOpen(false);
    setTab('structure');
    if (asCopy) {
      mutate((lib) => {
        lib.charts.unshift(target);
        if (instrumental) {
          const s = lib.songs.find((s) => s.id === actualSong.id);
          if (s) s.instrumental = true;
        }
      });
      router.push(`/charts/${target.id}/edit`);
    } else
      change((c) => {
        Object.assign(c, target);
      });
  }
  function newAnalysis() {
    if (
      !window.confirm(
        'Create a new variant and analyze the original imported lyrics? This preserves your current sections, edits, notes, and saved versions.',
      )
    )
      return;
    const copy = duplicateChart(actualChart, `${actualChart.content.name} · reanalysis`);
    copy.content.sections = copy.source.lines.length
      ? [newSection('Section A', 'unknown', structuredClone(copy.source.lines))]
      : [];
    copy.workspace = null;
    copy.reviewed = false;
    mutate((lib) => lib.charts.unshift(copy));
    router.push(`/charts/${copy.id}/edit`);
  }
  return (
    <div className="editor-page">
      <div className="editor-top no-print">
        <Link href="/" className="back-link">
          <ArrowLeft size={15} />
          Library
        </Link>
        <div className="editor-title-row">
          <div className="editor-song-heading">
            <div className="editor-title-text">
              <h1>{song.title}</h1>
              <p className="eyebrow">
                {song.artist || 'ARTIST NOT SET'}
                {song.version && ` · ${song.version}`}
              </p>
            </div>
            <SongPreview song={song} onChoose={choosePreview} />
          </div>
          <div className="editor-primary-actions">
            <div className="editor-history" role="group" aria-label="Chart edit history">
              <Button
                kind="ghost"
                title="Undo chart edit"
                aria-label="Undo chart edit"
                onClick={() => undo()}
                disabled={!past.length}
              >
                <Undo2 size={16} />
              </Button>
              <Button
                kind="ghost"
                title="Redo chart edit"
                aria-label="Redo chart edit"
                onClick={() => undo(true)}
                disabled={!future.length}
              >
                <Redo2 size={16} />
              </Button>
            </div>
            <Button
              onClick={() => {
                const v = saveVersion(id);
                if (v)
                  setNotice(
                    `Version ${v.number} added to your local library. It can now be pinned in a setlist.`,
                  );
              }}
            >
              <Save size={16} />
              Save version
            </Button>
            <Link
              className="button button-primary"
              href={`/charts/${id}/export`}
              aria-label="Preview / Export"
              title="Preview and export chart"
            >
              <FileOutput size={16} />
              Export
            </Link>
          </div>
        </div>
        <div className="editor-meta-row">
          <Field label="Chart variant">
            <input
              aria-label="Chart variant name"
              maxLength={300}
              value={chart.content.name}
              onChange={(e) =>
                change((c) => {
                  c.content.name = e.target.value;
                })
              }
            />
          </Field>
          <div className="editor-settings-toggle">
            <Button
              kind="ghost"
              onClick={() => setSettings(!settings)}
              aria-expanded={settings}
              aria-controls="chart-settings"
            >
              <Settings2 size={15} />
              Chart settings
              <ChevronDown size={13} className={settings ? 'disclosure-open' : ''} />
            </Button>
            <span className="chart-settings-summary">
              {chart.content.bpm !== null
                ? `${chart.content.bpm} ${chart.content.beatUnit === 'quarter' ? '' : `${chart.content.beatUnit.replace('-', ' ')} `}BPM`
                : 'Tempo unset'}
              {' · '}
              {chart.content.meter || 'Meter unset'}
              {chart.content.notes && ' · Notes'}
            </span>
          </div>
          <div className="editor-secondary-actions">
            <Button
              kind="ghost"
              onClick={() => setDetails(!details)}
              aria-expanded={details}
              aria-controls={details ? 'song-details' : undefined}
            >
              Song details
              <ChevronDown size={13} className={details ? 'disclosure-open' : ''} />
            </Button>
            <ChartActions
              onDuplicate={() => {
                const copy = duplicateChart(chart);
                mutate((lib) => lib.charts.unshift(copy));
                router.push(`/charts/${copy.id}/edit`);
              }}
              onDownload={() =>
                downloadFile(
                  `${fileSlug(song.title)}-project.json`,
                  JSON.stringify(createBackup(library, id), null, 2),
                  'application/json',
                )
              }
              onDelete={() => setDeleting(true)}
              sourceUrl={safeExternalUrl(song.sourceUrl)}
            />
          </div>
        </div>
        {details && (
          <div className="metadata-panel panel" id="song-details">
            <div className="field-grid">
              {(['title', 'artist', 'album', 'version'] as const).map((key) => (
                <Field label={key[0].toUpperCase() + key.slice(1)} key={key}>
                  <input
                    maxLength={300}
                    value={song[key]}
                    onChange={(e) =>
                      mutate((lib) => {
                        const s = lib.songs.find((s) => s.id === song.id);
                        if (s) s[key] = e.target.value;
                      })
                    }
                  />
                </Field>
              ))}
            </div>
            <label className="check-field">
              <input
                type="checkbox"
                checked={song.instrumental}
                onChange={(e) =>
                  mutate((lib) => {
                    const s = lib.songs.find((s) => s.id === song.id);
                    if (s) s.instrumental = e.target.checked;
                  })
                }
              />
              Instrumental / no lyrics
            </label>
            <SheetMusicLinks song={song} />
          </div>
        )}
        <div id="chart-settings" hidden={!settings}>
          <div className="chart-defaults">
            <div className="chart-tempo">
              <div className="chart-tempo-heading">
                <strong>Tempo</strong>
                <span>Enter a BPM or tap along</span>
              </div>
              <div className="chart-tempo-fields">
                <Field label="BPM">
                  <input
                    type="number"
                    min={1}
                    max={999}
                    step="any"
                    placeholder="Unknown"
                    value={chart.content.bpm ?? ''}
                    onChange={(e) =>
                      change((c) => {
                        c.content.bpm = numeric(e.target.value);
                      })
                    }
                  />
                </Field>
                <Field label="BPM beat unit">
                  <select
                    value={chart.content.beatUnit}
                    onChange={(e) =>
                      change((c) => {
                        c.content.beatUnit = e.target.value as Chart['content']['beatUnit'];
                      })
                    }
                  >
                    <option value="quarter">Quarter note</option>
                    <option value="dotted-quarter">Dotted quarter</option>
                    <option value="eighth">Eighth note</option>
                    <option value="half">Half note</option>
                  </select>
                </Field>
              </div>
              <TapTempoControls
                beatUnit={chart.content.beatUnit}
                song={song}
                onChoosePreview={choosePreview}
                onApply={(bpm, unit) => {
                  change((current) => {
                    current.content.bpm = bpm;
                    current.content.beatUnit = unit;
                  });
                  setNotice(`Chart tempo set to ${bpm} BPM (${unit.replace('-', ' ')} note).`);
                }}
              />
            </div>
            <Field label="Time signature">
              <input
                maxLength={12}
                value={chart.content.meter}
                placeholder="Unknown"
                aria-invalid={!validMeter(chart.content.meter)}
                onChange={(e) =>
                  change((c) => {
                    c.content.meter = e.target.value;
                  })
                }
              />
            </Field>
            <Field label="Performance notes" className="grow">
              <input
                maxLength={10_000}
                value={chart.content.notes}
                placeholder="Count-in, feel, transitions…"
                onChange={(e) =>
                  change((c) => {
                    c.content.notes = e.target.value;
                  })
                }
              />
            </Field>
          </div>
          {!validMeter(chart.content.meter) && (
            <p className="warning-text">
              Use a meter such as 4/4, 6/8, or 7/8; leave empty if unknown.
            </p>
          )}
        </div>
        <div className="editor-tabs">
          <button
            aria-current={!showStructure ? 'page' : undefined}
            onClick={() => setTab('chart')}
          >
            Chart editor
          </button>
          <button
            aria-current={showStructure ? 'page' : undefined}
            onClick={() => setTab('structure')}
          >
            <Scissors size={15} />
            Structure & slicing{chart.workspace && <span className="dot" />}
          </button>
          <Button kind="ghost" onClick={() => setSourceOpen(true)}>
            <FileInput size={15} />
            {chart.source.raw ? 'Source lyrics' : 'Add lyrics'}
          </Button>
          <span className="muted small tab-note">
            {chart.reviewed ? 'Editable arrangement' : 'Draft · review your sections'}
          </span>
        </div>
        {notice && (
          <p className="notice" role="status">
            {notice}
          </p>
        )}
      </div>
      {showStructure ? (
        <div className="structure-wrap">
          <StructurePanel
            key={`${id}-${chart.source.raw.length}`}
            chart={chart}
            onApplied={() => {
              setTab('chart');
              setNotice('Structure applied. Add counts, notes, and performance details.');
            }}
            onImport={() => setSourceOpen(true)}
            onNewAnalysis={newAnalysis}
          />
        </div>
      ) : (
        <>
          <div className="mobile-editor-tabs no-print" role="group" aria-label="Editor view">
            {['arrange', 'edit', 'preview'].map((t) => (
              <Button
                key={t}
                kind={mobile === t ? 'primary' : 'ghost'}
                onClick={() => setMobile(t)}
              >
                {t[0].toUpperCase() + t.slice(1)}
              </Button>
            ))}
          </div>
          <div className={`editor-grid mobile-${mobile}`}>
            <aside className="arrangement no-print">
              <div className="panel-label">
                <ListMusic size={15} />
                <h2>Arrangement</h2>
                <span>{chart.content.sections.filter((s) => !s.candidate).length}</span>
              </div>
              <ol className="arrangement-list">
                {sections.map((s, index) => (
                  <li key={s.id}>
                    <button
                      className={`arrangement-item role-${s.role} ${section?.id === s.id ? 'active' : ''}`}
                      aria-current={section?.id === s.id ? 'true' : undefined}
                      onClick={() => {
                        setSelected(s.id);
                        setMobile('edit');
                      }}
                    >
                      <span className="arrangement-number">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <span className="arrangement-content">
                        <strong>{s.name}</strong>
                        {s.candidate ? (
                          <small className="arrangement-candidate">
                            Unconfirmed · not exported
                          </small>
                        ) : (
                          <small className="arrangement-count">
                            {s.bars === null ? 'Bars unknown' : `${s.bars} bars`}
                          </small>
                        )}
                      </span>
                      <span className={`section-dot ${s.role}`} />
                    </button>
                  </li>
                ))}
              </ol>
              <div className="add-section">
                <label className="sr-only" htmlFor="add-section-type">
                  New section type
                </label>
                <select
                  id="add-section-type"
                  value={addRole}
                  onChange={(e) => setAddRole(e.target.value as Section['role'])}
                >
                  {ROLES.map((r) => (
                    <option value={r} key={r}>
                      {roleLabel(r)}
                    </option>
                  ))}
                </select>
                <BarCountField label="New section bars" bars={addBars} onChange={setAddBars} />
                <Button onClick={addSection}>
                  <Plus size={16} />
                  Add section
                </Button>
              </div>
            </aside>
            <section className="section-details no-print">
              {section ? (
                <>
                  <div className="section-details-heading">
                    <div>
                      <p className="eyebrow">SECTION DETAILS</p>
                      <h2>{section.name}</h2>
                    </div>
                    <span className={`role-badge role-${section.role}`}>
                      {roleLabel(section.role)}
                    </span>
                    <div className="section-actions">
                      <Button
                        onClick={() => {
                          const clone = structuredClone(section);
                          clone.id = uid();
                          if (!hasAutomaticSectionTitle(clone))
                            clone.name = `${section.name} (copy)`;
                          else clone.titleMode = 'auto';
                          const ids = new Map(clone.lines.map((l) => [l.id, uid()]));
                          clone.lines = clone.lines.map((l) => ({ ...l, id: ids.get(l.id)! }));
                          clone.cueIds = clone.cueIds.map((id) => ids.get(id)!).filter(Boolean);
                          change((c) => {
                            const index = c.content.sections.findIndex((s) => s.id === section.id);
                            c.content.sections.splice(index + 1, 0, clone);
                          });
                          setSelected(clone.id);
                        }}
                      >
                        <Copy size={15} />
                        Duplicate
                      </Button>
                      <Button
                        aria-label="Move selected section up"
                        disabled={chart.content.sections[0]?.id === section.id}
                        onClick={() =>
                          change((c) => {
                            const i = c.content.sections.findIndex((s) => s.id === section.id);
                            if (i > 0)
                              [c.content.sections[i - 1], c.content.sections[i]] = [
                                c.content.sections[i],
                                c.content.sections[i - 1],
                              ];
                          })
                        }
                      >
                        <ArrowUp size={15} />
                      </Button>
                      <Button
                        aria-label="Move selected section down"
                        disabled={chart.content.sections.at(-1)?.id === section.id}
                        onClick={() =>
                          change((c) => {
                            const i = c.content.sections.findIndex((s) => s.id === section.id);
                            if (i < c.content.sections.length - 1)
                              [c.content.sections[i + 1], c.content.sections[i]] = [
                                c.content.sections[i],
                                c.content.sections[i + 1],
                              ];
                          })
                        }
                      >
                        <ArrowDown size={15} />
                      </Button>
                      <Button
                        kind="ghost"
                        onClick={() => {
                          if (
                            window.confirm(
                              `Remove ${section.name} and its lyrics/notes from this working chart? You can undo this edit.`,
                            )
                          )
                            change((c) => {
                              c.content.sections = c.content.sections.filter(
                                (s) => s.id !== section.id,
                              );
                            });
                        }}
                      >
                        <Trash2 size={15} />
                        Remove
                      </Button>
                    </div>
                  </div>
                  <SectionFields key={section.id} section={section} update={updateSection} />
                </>
              ) : (
                <EmptyState
                  title="Give the song a roadmap"
                  action={
                    <>
                      <Button onClick={() => setSourceOpen(true)}>
                        <Scissors size={16} />
                        Add lyrics to section
                      </Button>
                      <Button kind="primary" onClick={addSection}>
                        <Plus size={16} />
                        Add a section
                      </Button>
                    </>
                  }
                >
                  Create an instrumental roadmap or import lyrics for automatic sectioning and
                  manual slicing.
                </EmptyState>
              )}
            </section>
            <aside className="live-preview">
              <div className="panel-label no-print">
                <FileOutput size={15} />
                <h2>Live document preview</h2>
              </div>
              <div className="preview-sheet-wrap">
                <ChartDocument document={document} />
              </div>
              <p className="small muted no-print">
                One source of truth. Exports are generated from this chart and its settings—never
                stored as files.
              </p>
            </aside>
          </div>
        </>
      )}
      {deleting && (
        <DeleteItemDialog
          target={{ kind: 'chart', id }}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            setDeleting(false);
            router.replace('/');
          }}
        />
      )}
      {sourceOpen && (
        <SourceImport
          chart={chart}
          song={song}
          onClose={() => setSourceOpen(false)}
          onImport={imported}
        />
      )}
    </div>
  );
}
function SectionFields({
  section,
  update,
}: {
  section: Section;
  update: (fn: (section: Section) => void) => void;
}) {
  const [error, setError] = useState('');
  return (
    <div className="section-form">
      <div className="section-main-fields">
        <SectionTypeField
          section={section}
          label="Section type"
          onChange={(role) => update((s) => setSectionRole(s, role))}
        />
        <Field label="Bars" className="section-bars">
          <input
            type="number"
            min={1}
            max={9999}
            step={1}
            placeholder="Unknown"
            value={section.bars ?? ''}
            onChange={(e) =>
              update((s) => {
                s.bars = numeric(e.target.value, 9999, true);
              })
            }
          />
        </Field>
      </div>
      <CustomSectionTitle
        section={section}
        label="Custom section title"
        onChange={(title) => update((s) => setSectionCustomTitle(s, title))}
      />
      <div className="field-grid">
        <Field label="Section BPM" hint="Blank: continue previous tempo">
          <input
            type="number"
            min={1}
            max={999}
            step="any"
            placeholder="Inherited"
            value={section.bpm ?? ''}
            onChange={(e) =>
              update((s) => {
                s.bpm = numeric(e.target.value);
              })
            }
          />
        </Field>
        <Field label="Time signature" hint="Blank: continue previous meter">
          <input
            maxLength={12}
            placeholder="Inherited"
            aria-invalid={!validMeter(section.meter)}
            value={section.meter}
            onChange={(e) =>
              update((s) => {
                s.meter = e.target.value;
              })
            }
          />
        </Field>
      </div>
      {!validMeter(section.meter) && (
        <p className="warning-text">Use a meter such as 4/4 or 6/8, or leave it unknown.</p>
      )}
      <Field label="Pickup / partial-bar annotation">
        <input
          maxLength={300}
          placeholder="e.g. 2-beat pickup before Verse 1"
          value={section.pickup}
          onChange={(e) =>
            update((s) => {
              s.pickup = e.target.value;
            })
          }
        />
      </Field>
      <Field
        label="Section lyrics"
        hint="Edits affect this occurrence only. Your original import remains available separately."
      >
        <textarea
          rows={6}
          maxLength={60_000}
          value={section.lines.map((l) => l.text).join('\n')}
          onChange={(e) => {
            try {
              const lines = reconcileLines(section.lines, e.target.value);
              setError('');
              update((s) => {
                s.lines = lines;
                s.cueIds = s.cueIds.filter((id) => lines.some((l) => l.id === id));
              });
            } catch (error) {
              setError(error instanceof Error ? error.message : 'Could not update lyrics.');
            }
          }}
        />
      </Field>
      <ErrorMessage>{error}</ErrorMessage>
      <Field label="Lyrics in export">
        <select
          value={section.lyricMode}
          onChange={(e) =>
            update((s) => {
              s.lyricMode = e.target.value as Section['lyricMode'];
            })
          }
        >
          <option value="inherit">Use document setting</option>
          <option value="all">All lyrics</option>
          <option value="opening">Opening cue</option>
          <option value="selected">Selected cues</option>
          <option value="none">No lyrics</option>
        </select>
      </Field>
      {section.lines.length > 0 && (
        <details className="cue-picker">
          <summary>Choose key lyric cues ({section.cueIds.length} selected)</summary>
          {section.lines.map((line) => (
            <label className="check-field" key={line.id}>
              <input
                type="checkbox"
                checked={section.cueIds.includes(line.id)}
                onChange={(e) =>
                  update((s) => {
                    s.cueIds = e.target.checked
                      ? [...s.cueIds, line.id]
                      : s.cueIds.filter((id) => id !== line.id);
                  })
                }
              />
              {line.text || '(blank line)'}
            </label>
          ))}
        </details>
      )}
      <Field
        label="Section notes"
        hint="Groove, dynamics, fills, count-ins, and anything you need to remember."
      >
        <textarea
          rows={4}
          maxLength={10_000}
          value={section.notes}
          placeholder="e.g. Closed hats. Four on the floor. Big fill into chorus."
          onChange={(e) =>
            update((s) => {
              s.notes = e.target.value;
            })
          }
        />
      </Field>
      <div className="change-events">
        <div className="button-row between">
          <h3>Changes within this section</h3>
          <Button
            kind="ghost"
            onClick={() =>
              update((s) => {
                s.changes.push({ id: uid(), bar: 1, bpm: null, meter: '', note: '' });
              })
            }
          >
            <Plus size={14} />
            Add change
          </Button>
        </div>
        {section.changes.map((event) => (
          <div className="change-event panel" key={event.id}>
            <div className="field-grid three">
              <Field label="At bar">
                <input
                  type="number"
                  min={1}
                  max={9999}
                  value={event.bar}
                  onChange={(e) =>
                    update((s) => {
                      s.changes.find((c) => c.id === event.id)!.bar =
                        numeric(e.target.value, 9999, true) ?? 1;
                    })
                  }
                />
              </Field>
              <Field label="New BPM">
                <input
                  type="number"
                  min={1}
                  max={999}
                  step="any"
                  placeholder="Unchanged"
                  value={event.bpm ?? ''}
                  onChange={(e) =>
                    update((s) => {
                      s.changes.find((c) => c.id === event.id)!.bpm = numeric(e.target.value);
                    })
                  }
                />
              </Field>
              <Field label="New meter">
                <input
                  maxLength={12}
                  placeholder="Unchanged"
                  value={event.meter}
                  onChange={(e) =>
                    update((s) => {
                      s.changes.find((c) => c.id === event.id)!.meter = e.target.value;
                    })
                  }
                />
              </Field>
            </div>
            <Field label="Instruction">
              <input
                maxLength={1000}
                value={event.note}
                placeholder="e.g. Half-time, pull back, ritardando…"
                onChange={(e) =>
                  update((s) => {
                    s.changes.find((c) => c.id === event.id)!.note = e.target.value;
                  })
                }
              />
            </Field>
            {section.bars !== null && event.bar > section.bars && (
              <p className="warning-text">
                This change is outside the section’s current bar count.
              </p>
            )}
            <Button
              kind="ghost"
              onClick={() =>
                update((s) => {
                  s.changes = s.changes.filter((c) => c.id !== event.id);
                })
              }
            >
              Remove change
            </Button>
          </div>
        ))}
      </div>
      <label className="check-field">
        <input
          type="checkbox"
          checked={section.locked}
          onChange={(e) =>
            update((s) => {
              s.locked = e.target.checked;
            })
          }
        />
        <Check size={13} />
        Section type reviewed
      </label>
    </div>
  );
}
