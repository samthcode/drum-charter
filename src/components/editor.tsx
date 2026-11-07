'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  FileInput,
  FileOutput,
  Info,
  ListMusic,
  Pencil,
  Plus,
  Redo2,
  Save,
  Scissors,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  contentHash,
  duplicateChart,
  enableLegacyAutomaticTitles,
  hasAutomaticSectionTitle,
  newSection,
  now,
  roleLabel,
  resolveSectionTitles,
  sectionArrangementKey,
  setSectionCustomTitle,
  setSectionRole,
  sourceAnalysisKey,
  uid,
  validMeter,
  type Chart,
  type LyricSource,
  type PreviewMatch,
  type Section,
} from '@/lib/model';
import { buildRenderDocument } from '@/lib/render';
import { reconcileLines } from '@/lib/lines';
import { mergeSections, splitSection } from '@/lib/sectioning';
import { createBackup, downloadFile, fileSlug, safeExternalUrl } from '@/lib/storage';
import { useWorkspace } from './workspace';
import { ChartDocument } from './document';
import { ChartLookButton } from './appearance-editor';
import { Button, EmptyState, ErrorMessage, Field, numeric } from './ui';
import { SongPreview } from './audio';
import { SongArt } from './song-art';
import { ChartActions } from './chart-actions';
import { DeleteItemDialog } from './delete-item';
import { BarCountField } from './bar-count';
import { TapTempoControls } from './tap-tempo';
import { SourceImport } from './source-import';
import { StructurePanel } from './structure';
import { SheetMusicLinks } from './search';
import { CustomSectionTitle, SectionTypeField } from './section-identity';
import { Roadmap } from './roadmap';
import { Select, SelectField } from './select';
import { beatUnitOptions, sectionTypeOptions } from './music-options';
import checkboxStyles from './checkbox.module.css';
import editorStyles from './editor-desk.module.css';
import { ChartNotFound } from './not-found';
import { EditorHeader, EditorTempoFields, useCompactEditor } from './editor-header';
import { PerformanceNotes } from './performance-notes';
import { PreviewDivider } from './preview-divider';
import { ChartBackLink, ChartPicker } from './chart-navigation';
import { chartDisplayNames, chartsForSong, newChartForSong } from '@/lib/chart-names';

const previewOpenPreference = 'drumcharter-preview-open';

function readPreviewOpen() {
  try {
    return localStorage.getItem(previewOpenPreference) === 'true';
  } catch {
    return false;
  }
}

function ChartVariantName({
  chart,
  onChange,
  onNew,
}: {
  chart: Chart;
  onChange: (name: string) => void;
  onNew: () => void;
}) {
  const { library } = useWorkspace();
  const name = chart.content.name;
  const hasVariants = library.charts.filter((item) => item.songId === chart.songId).length > 1;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const editButton = useRef<HTMLButtonElement>(null);
  function finish(commit: boolean, restoreFocus: boolean) {
    if (commit && draft !== name) onChange(draft);
    setEditing(false);
    if (restoreFocus) requestAnimationFrame(() => editButton.current?.focus());
  }
  return (
    <div className={`field ${editorStyles.variant}`}>
      <span className="field-label">Chart variant</span>
      {editing ? (
        <input
          autoFocus
          aria-label="Chart variant name"
          maxLength={300}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => finish(true, false)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === 'Escape') {
              event.preventDefault();
              finish(event.key === 'Enter', true);
            }
          }}
        />
      ) : (
        <div className={editorStyles.variantControls}>
          {hasVariants && <ChartPicker chart={chart} />}
          <button
            ref={editButton}
            type="button"
            className={`button button-ghost ${editorStyles.variantButton} ${hasVariants ? editorStyles.renameButton : ''}`}
            aria-label={`Edit chart variant name: ${name || 'Untitled chart'}`}
            title="Rename chart"
            onClick={() => {
              setDraft(name);
              setEditing(true);
            }}
          >
            {!hasVariants && <span>{name || 'Untitled chart'}</span>}
            <Pencil size={16} aria-hidden="true" />
          </button>
          <Button
            kind="ghost"
            className={editorStyles.newChartButton}
            onClick={onNew}
            aria-label="New chart for this song"
            title="New chart for this song"
          >
            <Plus size={16} aria-hidden="true" />
          </Button>
        </div>
      )}
    </div>
  );
}

export function EditorView({ id }: { id: string }) {
  const { library, mutate, editChart, saveVersion } = useWorkspace();
  const router = useRouter();
  const compact = useCompactEditor();
  const chart = library.charts.find((c) => c.id === id),
    song = library.songs.find((s) => s.id === chart?.songId);
  const [selected, setSelected] = useState(''),
    [tab, setTab] = useState<'chart' | 'structure'>(
      chart && !chart.reviewed && chart.source.lines.length ? 'structure' : 'chart',
    ),
    [mobile, setMobile] = useState('arrange');
  const [previewPinned, setPreviewPinned] = useState(readPreviewOpen);
  useEffect(() => {
    try {
      localStorage.setItem(previewOpenPreference, String(previewPinned));
    } catch {}
  }, [previewPinned]);
  const [sourceOpen, setSourceOpen] = useState(false),
    [details, setDetails] = useState(false),
    [deleting, setDeleting] = useState(false),
    [notice, setNotice] = useState('');
  const [past, setPast] = useState<Chart[]>([]),
    [future, setFuture] = useState<Chart[]>([]),
    [addRole, setAddRole] = useState<Section['role']>('verse'),
    [addBars, setAddBars] = useState<number | null>(null);
  const inspector = useRef<HTMLElement>(null);
  const [inspectorTarget, setInspectorTarget] = useState<HTMLDivElement | null>(null);
  const previousView = useRef(mobile);
  useEffect(() => {
    const phone = window.matchMedia('(max-width: 760px)').matches;
    if (tab === 'chart' && mobile === 'edit') {
      inspector.current?.focus({ preventScroll: true });
      if (phone && selected)
        document
          .querySelector<HTMLElement>(
            `[data-section-id="${CSS.escape(selected)}"] .arrangement-item`,
          )
          ?.scrollIntoView({ block: 'nearest' });
    }
    if (previousView.current === 'edit' && mobile === 'arrange' && selected) {
      document
        .querySelector<HTMLElement>(`[data-section-id="${CSS.escape(selected)}"] .arrangement-item`)
        ?.focus({ preventScroll: !phone });
    }
    previousView.current = mobile;
  }, [mobile, selected, tab, inspectorTarget]);
  if (!chart || !song) return <ChartNotFound />;
  const actualChart = chart,
    actualSong = song;
  const sections = resolveSectionTitles(chart.content.sections).filter((s) => !s.candidate);
  const section = sections.find((s) => s.id === selected) ?? sections.find((s) => !s.candidate);
  const nextId =
    chart.content.sections[chart.content.sections.findIndex((s) => s.id === section?.id) + 1]?.id;
  const nextSection = sections.find((s) => s.id === nextId && s.id !== section?.id);
  const renderDocument = buildRenderDocument(
    song,
    { ...chart.content, name: chartDisplayNames(library.charts).get(id)! },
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
      const beforeContent = contentHash(current.content.sections);
      const sourceBefore = current.source;
      fn(current);
      // Section edits anywhere in the editor win over pending first-pass analysis.
      // A source import deliberately replaces the source object and starts a new first pass.
      if (
        current.source === sourceBefore &&
        beforeContent !== contentHash(current.content.sections)
      )
        current.reviewed = true;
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
      lib.charts = lib.charts.map((c) => {
        if (c.id !== id) return c;
        const restored = { ...previous, updatedAt: now() };
        // Baseline creation is non-destructive bookkeeping, not an edit to undo.
        if (
          !restored.analysisBaseline &&
          c.analysisBaseline?.sourceKey === sourceAnalysisKey(restored.source)
        )
          restored.analysisBaseline = structuredClone(c.analysisBaseline);
        return restored;
      });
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
  function completeSectionSplit(sectionId: string, afterLine: number) {
    const current = actualChart.content.sections.find((s) => s.id === sectionId);
    if (!current) return;
    const next = splitSection(structuredClone(actualChart.content.sections), current.id, afterLine);
    const index = next.findIndex((s) => s.id === current.id);
    change((c) => {
      c.content.sections = next;
    });
    setSelected(next[index + 1]?.id ?? current.id);
    setNotice(
      'Section split. Review both counts and labels; previous annotations are preserved in the first section notes.',
    );
  }
  function completeSectionMerge(sectionId: string) {
    const index = actualChart.content.sections.findIndex((s) => s.id === sectionId);
    const following = actualChart.content.sections[index + 1];
    if (index < 0 || !following || following.candidate) return;
    const next = mergeSections(structuredClone(actualChart.content.sections), index);
    if (next[index].notes.length > 10_000)
      throw new Error(
        'The merged notes would be too long. Shorten the section notes before merging; your sections are unchanged.',
      );
    change((c) => {
      c.content.sections = next;
    });
    setSelected(sectionId);
    setNotice('Sections merged. Review the combined counts, label, and preserved annotations.');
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
    target.analysisBaseline = null;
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
  function duplicateCurrent(sections?: Section[]) {
    const copy = duplicateChart(actualChart);
    copy.workspace = null;
    if (sections) {
      copy.content.sections = structuredClone(sections);
      copy.reviewed = true;
      copy.content.name = `${actualChart.content.name} · hand-sliced`;
    }
    mutate((lib) => lib.charts.unshift(copy));
    router.push(`/charts/${copy.id}/edit`);
  }
  return (
    <div
      className={`editor-page ${editorStyles.editor} ${showStructure ? 'is-slicing' : ''} ${!showStructure && previewPinned && mobile !== 'preview' ? editorStyles.splitPreview : ''}`}
      data-select-scope
    >
      <div className={editorStyles.editorMain}>
        <EditorHeader
          compact={compact}
          heading={
            <div className="editor-title-row editor-song-heading">
              <ChartBackLink chart={chart} iconOnly />
              {song.artworkUrl && <SongArt song={song} />}
              <div className="editor-title-text">
                <h1 title={song.title}>{song.title}</h1>
                <p className="eyebrow">
                  {song.artist || 'Artist not set'}
                  {song.version && ` · ${song.version}`}
                </p>
              </div>
            </div>
          }
          history={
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
          }
          actions={
            <div className="editor-primary-actions">
              <Button
                aria-label="Save version"
                title="Save version"
                onClick={() => {
                  const v = saveVersion(id);
                  if (v)
                    setNotice(
                      `Version ${v.number} added to your local library. It can now be pinned in a setlist.`,
                    );
                }}
              >
                <Save size={16} />
                <span className={editorStyles.actionLabel}>Save version</span>
              </Button>
              <Link
                className="button button-primary"
                href={`/charts/${id}/export`}
                aria-label="Preview / Export"
                title="Preview and export chart"
              >
                <FileOutput size={16} />
                <span className={editorStyles.actionLabel}>Export</span>
              </Link>
            </div>
          }
          variant={
            <ChartVariantName
              chart={chart}
              onNew={() => {
                const next = newChartForSong(
                  song.id,
                  library.charts,
                  undefined,
                  library.looks?.defaultProfile ?? undefined,
                );
                mutate((current) => current.charts.unshift(next));
                router.push(`/charts/${next.id}/edit`);
              }}
              onChange={(name) =>
                change((current) => {
                  current.content.name = name;
                  current.automaticName = 'custom';
                })
              }
            />
          }
          notes={
            <PerformanceNotes
              className={editorStyles.performanceNotes}
              notes={chart.content.notes}
              onChange={(notes) =>
                change((current) => {
                  current.content.notes = notes;
                })
              }
            />
          }
          songDetails={
            <Button
              kind="ghost"
              className={editorStyles.songDetails}
              onClick={() => setDetails(!details)}
              aria-expanded={details}
              title="Song details"
              aria-label="Song details"
              aria-controls={details ? 'song-details' : undefined}
            >
              <Info size={16} className={editorStyles.detailsIcon} aria-hidden="true" />
              <span className={editorStyles.actionLabel}>Song details</span>
              <ChevronDown size={13} className={details ? 'disclosure-open' : ''} />
            </Button>
          }
          menu={
            <ChartActions
              onCustomizeLook={() => router.push(`/charts/${id}/look`)}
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
          }
          details={
            details && (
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
                    className={checkboxStyles.checkbox}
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
            )
          }
          settings={
            <div id="chart-settings" aria-label="Chart settings">
              <div className="chart-defaults">
                <EditorTempoFields
                  compact={compact}
                  bpm={
                    <div className={editorStyles.bpmField}>
                      <Field label="BPM">
                        <input
                          type="number"
                          min={1}
                          max={999}
                          step="any"
                          placeholder="—"
                          value={chart.content.bpm ?? ''}
                          onChange={(e) =>
                            change((c) => {
                              c.content.bpm = numeric(e.target.value);
                            })
                          }
                        />
                      </Field>
                    </div>
                  }
                  unit={
                    <div className={editorStyles.beatUnit}>
                      <Field label="BPM beat unit" inputId="chart-beat-unit">
                        <Select
                          id="chart-beat-unit"
                          value={chart.content.beatUnit}
                          options={beatUnitOptions.map((option) => ({
                            ...option,
                            label: option.label.replace(' note', ''),
                          }))}
                          onValueChange={(value) =>
                            change((current) => {
                              current.content.beatUnit = value as Chart['content']['beatUnit'];
                            })
                          }
                        />
                      </Field>
                    </div>
                  }
                  tap={
                    <TapTempoControls
                      currentBpm={chart.content.bpm}
                      measurementKey={JSON.stringify([
                        id,
                        chart.content.beatUnit,
                        song.id,
                        song.title,
                        song.artist,
                        song.album,
                        song.version,
                        song.duration,
                        song.previewMatch?.id,
                      ])}
                      onApply={(bpm) => {
                        change((current) => {
                          current.content.bpm = bpm;
                        });
                      }}
                    />
                  }
                  meter={
                    <Field label="Time signature" className={editorStyles.meterField}>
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
                  }
                />
                <div className={editorStyles.listeningPreview}>
                  <SongPreview song={song} onChoose={choosePreview} compact />
                </div>
              </div>
              {!validMeter(chart.content.meter) && (
                <p className="warning-text">
                  Use a meter such as 4/4, 6/8, or 7/8; leave empty if unknown.
                </p>
              )}
            </div>
          }
        />
        <nav className="editor-tabs no-print" aria-label="Chart editing views">
          <button
            title="Structure & slicing"
            aria-current={showStructure ? 'page' : undefined}
            onClick={() => setTab('structure')}
          >
            <Scissors size={15} aria-hidden="true" />
            Slice lyrics{chart.workspace && <span className="dot" />}
          </button>
          {['arrange', 'edit', 'preview'].map((view) => (
            <button
              key={view}
              aria-current={!showStructure && mobile === view ? 'page' : undefined}
              onClick={() => {
                setTab('chart');
                setMobile(view);
              }}
            >
              {view[0].toUpperCase() + view.slice(1)}
            </button>
          ))}
          <Button
            kind="ghost"
            className="source-action"
            aria-label={chart.source.raw ? 'Source lyrics' : 'Add lyrics'}
            onClick={() => setSourceOpen(true)}
          >
            <FileInput size={15} />
            <span>{chart.source.raw ? 'Source lyrics' : 'Add lyrics'}</span>
          </Button>
          <span className="muted small tab-note">
            {sections.filter((s) => !s.candidate).length} sections ·{' '}
            {sections.filter((s) => !s.candidate).reduce((total, s) => total + (s.bars ?? 0), 0)}{' '}
            known bars
          </span>
          {!showStructure && (
            <Button
              kind="ghost"
              className="pin-preview"
              aria-pressed={previewPinned}
              onClick={() => {
                setPreviewPinned(!previewPinned);
                if (mobile === 'preview') setMobile('arrange');
              }}
            >
              <FileOutput size={15} />
              Live preview
            </Button>
          )}
        </nav>
        {notice && (
          <p className="notice no-print" role="status">
            {notice}
          </p>
        )}
        {showStructure ? (
          <div className="structure-wrap">
            <StructurePanel
              key={`${id}-${chart.source.raw.length}`}
              chart={chart}
              onChange={change}
              onImport={() => setSourceOpen(true)}
              onDuplicate={duplicateCurrent}
              onDone={() => {
                setTab('chart');
                setMobile('arrange');
              }}
              onUndo={() => undo()}
              onRedo={() => undo(true)}
              canUndo={!!past.length}
              canRedo={!!future.length}
            />
          </div>
        ) : (
          <>
            <div
              className={`editor-grid mobile-${mobile} ${previewPinned && mobile !== 'preview' ? 'with-preview' : ''}`}
            >
              {mobile !== 'preview' && (
                <aside className="arrangement no-print">
                  <div className="panel-label">
                    <ListMusic size={15} />
                    <h2>Arrangement</h2>
                    <span>{chart.content.sections.filter((s) => !s.candidate).length}</span>
                  </div>
                  <Roadmap
                    sections={sections}
                    profile={chart.content.profile}
                    selected={mobile === 'edit' ? section?.id : undefined}
                    change={change}
                    inspectorRef={mobile === 'edit' ? setInspectorTarget : undefined}
                    onSelect={(sectionId) => {
                      if (mobile === 'edit' && section?.id === sectionId) {
                        setMobile('arrange');
                      } else {
                        setSelected(sectionId);
                        setMobile('edit');
                      }
                    }}
                  />
                  {!sections.length && (
                    <p className="roadmap-empty">
                      Add your first section below, or import lyrics to build a roadmap.
                    </p>
                  )}
                  <div className="add-section">
                    <label className="sr-only" htmlFor="add-section-type">
                      New section type
                    </label>
                    <Select
                      id="add-section-type"
                      className="section-type-control"
                      value={addRole}
                      options={sectionTypeOptions}
                      onValueChange={(value) => setAddRole(value as Section['role'])}
                    />
                    <BarCountField label="New section bars" bars={addBars} onChange={setAddBars} />
                    <Button onClick={addSection}>
                      <Plus size={16} />
                      Add section
                    </Button>
                  </div>
                </aside>
              )}
              {mobile === 'edit' &&
                inspectorTarget &&
                createPortal(
                  <section
                    ref={inspector}
                    tabIndex={-1}
                    className={`section-details no-print role-${section?.role ?? 'unknown'}`}
                    aria-label="Section inspector"
                    id={section ? `section-inspector-${section.id}` : undefined}
                  >
                    <div className="inspector-toolbar section-details-heading">
                      <h2>{section?.name ?? 'Section details'}</h2>
                      <Button
                        kind="ghost"
                        onClick={() => setMobile('arrange')}
                        aria-label="Close section inspector"
                      >
                        <X size={16} />
                        Close
                      </Button>
                    </div>
                    {section ? (
                      <>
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
                                const index = c.content.sections.findIndex(
                                  (s) => s.id === section.id,
                                );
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
                        <SectionFields
                          key={section.id}
                          section={section}
                          profile={chart.content.profile}
                          update={updateSection}
                          onSplit={(afterLine) => completeSectionSplit(section.id, afterLine)}
                          nextSection={nextSection}
                          onMerge={() => completeSectionMerge(section.id)}
                        />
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
                  </section>,
                  inspectorTarget,
                )}
            </div>
          </>
        )}
      </div>
      {!showStructure && previewPinned && mobile !== 'preview' && <PreviewDivider />}
      {!showStructure && (mobile === 'preview' || previewPinned) && (
        <aside
          className={`live-preview no-print ${mobile !== 'preview' ? 'docked-preview' : ''}`}
          aria-label="Live document preview"
        >
          <div className="panel-label no-print">
            <FileOutput size={15} />
            <h2>Live document preview</h2>
            <ChartLookButton />
          </div>
          <div className="preview-sheet-wrap">
            <ChartDocument document={renderDocument} />
          </div>
          <p className="small muted no-print">
            One source of truth. Exports are generated from this chart and its settings—never stored
            as files.
          </p>
        </aside>
      )}
      <div className="editor-print-only">
        <ChartDocument document={renderDocument} />
      </div>
      {deleting && (
        <DeleteItemDialog
          target={{ kind: 'chart', id }}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            const siblings = chartsForSong(library.charts, chart.songId);
            const position = siblings.findIndex((item) => item.id === id);
            const next = siblings[position + 1] ?? siblings.find((item) => item.id !== id);
            setDeleting(false);
            router.replace(next ? `/charts/${next.id}/edit` : '/');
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
  profile,
  update,
  onSplit,
  nextSection,
  onMerge,
}: {
  section: Section;
  profile: Chart['content']['profile'];
  update: (fn: (section: Section) => void) => void;
  onSplit: (afterLine: number) => void;
  nextSection?: Section;
  onMerge: () => void;
}) {
  const [error, setError] = useState('');
  const [splitError, setSplitError] = useState('');
  const lyricMode = section.lyricMode === 'inherit' ? profile.lyricMode : section.lyricMode;
  const visibleIds =
    lyricMode === 'all'
      ? section.lines.map((line) => line.id)
      : lyricMode === 'opening'
        ? section.lines.slice(0, profile.openingLines).map((line) => line.id)
        : lyricMode === 'selected'
          ? section.cueIds
          : [];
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
      <details className="musical-overrides">
        <summary>
          Tempo / meter overrides
          {(section.bpm !== null || section.meter || section.pickup) && ' · set'}
        </summary>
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
      </details>
      {section.lines.length > 0 && (
        <div className="lyric-visibility" role="group" aria-label="Lyrics visible in preview">
          <div className="button-row between">
            <strong>Lyrics in preview</strong>
            <span className="button-row">
              <Button
                kind="ghost"
                onClick={() =>
                  update((s) => {
                    s.lyricMode = 'all';
                  })
                }
              >
                All lines
              </Button>
              <Button
                kind="ghost"
                onClick={() =>
                  update((s) => {
                    s.lyricMode = 'none';
                  })
                }
              >
                No lines
              </Button>
            </span>
          </div>
          <p className="muted small">Tap lines to show or hide them on the sheet.</p>
          {section.lines.map((line, index) => (
            <div
              key={line.id}
              className={`lyric-line-row ${index < section.lines.length - 1 ? 'has-cut' : ''}`}
            >
              <button
                className="lyric-line-toggle"
                aria-pressed={visibleIds.includes(line.id)}
                onClick={() =>
                  update((s) => {
                    s.cueIds = visibleIds.includes(line.id)
                      ? visibleIds.filter((id) => id !== line.id)
                      : [...visibleIds, line.id];
                    s.lyricMode = 'selected';
                  })
                }
              >
                <span className="lyric-selection-mark" aria-hidden="true">
                  {visibleIds.includes(line.id) ? <Check size={14} /> : null}
                </span>
                <span className="lyric-line-text">{line.text || '(blank line)'}</span>
              </button>
              {index < section.lines.length - 1 && (
                <button
                  type="button"
                  className="lyric-split-boundary"
                  aria-label={`Split ${section.name} after line ${index + 1}`}
                  title="Split here · bar counts will need review"
                  onClick={() => {
                    try {
                      setSplitError('');
                      onSplit(index);
                    } catch (cause) {
                      setSplitError(
                        cause instanceof Error ? cause.message : 'Could not split section.',
                      );
                    }
                  }}
                >
                  <Scissors size={12} aria-hidden="true" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      <details className="lyric-text-editor">
        <summary>Edit lyric text</summary>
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
      </details>
      <SelectField
        label="Lyrics in export"
        value={section.lyricMode}
        options={[
          { value: 'inherit', label: 'Use document setting' },
          { value: 'all', label: 'All lyrics' },
          { value: 'opening', label: 'Opening cue' },
          { value: 'selected', label: 'Selected cues' },
          { value: 'none', label: 'No lyrics' },
        ]}
        onChange={(value) =>
          update((current) => {
            current.lyricMode = value as Section['lyricMode'];
          })
        }
      />

      <Field
        label="Section notes"
        hint="Groove, dynamics, fills, count-ins, and anything you need to remember."
      >
        <textarea
          rows={2}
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
      <details className="change-events">
        <summary>Changes within this section ({section.changes.length})</summary>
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
      </details>
      {nextSection && (
        <Button
          kind="ghost"
          className="section-merge"
          aria-label={`Merge with next section: ${nextSection.name}`}
          title={`Merge with ${nextSection.name}`}
          onClick={() => {
            try {
              setSplitError('');
              onMerge();
            } catch (cause) {
              setSplitError(cause instanceof Error ? cause.message : 'Could not merge sections.');
            }
          }}
        >
          Merge with next section
        </Button>
      )}
      <ErrorMessage>{splitError}</ErrorMessage>
    </div>
  );
}
