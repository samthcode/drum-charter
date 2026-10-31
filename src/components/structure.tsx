'use client';

import { Fragment, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Plus,
  Redo2,
  Scissors,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import {
  contentHash,
  enableLegacyAutomaticTitles,
  partitionHash,
  newSection,
  roleLabel,
  resolveSectionTitles,
  sectionArrangementKey,
  setSectionCustomTitle,
  setSectionRole,
  validMeter,
  type Chart,
  type Section,
} from '@/lib/model';
import { analyzeInWorker, nameInWorker } from '@/lib/analyze-client';
import {
  makeWorkspace,
  mergeSections,
  splitSection,
  suggestionFields,
  type RoleSuggestion,
  type SplitCounts,
} from '@/lib/sectioning';
import { useWorkspace } from './workspace';
import { Button, Busy, EmptyState, ErrorMessage, numeric } from './ui';
import { CustomSectionTitle, SectionTypeField } from './section-identity';
import { BarCountField } from './bar-count';
import { SplitSectionDialog } from './split-section';
import styles from './structure.module.css';

const subscribeWidth = (callback: () => void) => {
  const media = window.matchMedia('(min-width: 1101px)');
  media.addEventListener('change', callback);
  return () => media.removeEventListener('change', callback);
};
const getWide = () => window.matchMedia('(min-width: 1101px)').matches;

export function StructurePanel({
  chart,
  onApplied,
  onImport,
  onNewAnalysis,
  onDiscard,
}: {
  chart: Chart;
  onApplied: () => void;
  onImport: () => void;
  onNewAnalysis: () => void;
  onDiscard: () => void;
}) {
  const { editChart } = useWorkspace();
  const [busy, setBusy] = useState(
    !chart.reviewed && !chart.workspace && !!chart.source.lines.length,
  );
  const [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [suggestions, setSuggestions] = useState<{ hash: string; items: RoleSuggestion[] } | null>(
      null,
    );
  const controller = useRef<AbortController | null>(null);
  const workspace = chart.workspace;
  const [splitting, setSplitting] = useState<{
    section: Section;
    afterLine: number;
    insertPassage?: boolean;
  } | null>(null);
  const [focusNewSection, setFocusNewSection] = useState('');
  const [focusBars, setFocusBars] = useState('');
  const canvasRef = useRef<HTMLDivElement>(null);
  const [activeSection, setActiveSection] = useState<string | undefined>(undefined);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const wide = useSyncExternalStore(subscribeWidth, getWide, () => false);

  useEffect(() => {
    if (focusBars && !splitting)
      canvasRef.current
        ?.querySelector<HTMLInputElement>(`[data-section-id="${focusBars}"] input[type="number"]`)
        ?.focus();
  }, [focusBars, splitting]);

  useEffect(() => {
    if (!focusNewSection || splitting) return;
    const frame = requestAnimationFrame(() => {
      const element = canvasRef.current?.querySelector<HTMLElement>(
        `[data-section-id="${focusNewSection}"]`,
      );
      element?.scrollIntoView({ block: 'nearest' });
      element
        ?.querySelector<HTMLElement>('button[aria-haspopup="listbox"]')
        ?.focus({ preventScroll: true });
      setFocusNewSection('');
    });
    return () => cancelAnimationFrame(frame);
  }, [focusNewSection, splitting]);

  // Automatic first pass is an external Worker operation; pending results are applied only
  // if the original working content still matches and no manual workspace has replaced it.
  useEffect(() => {
    if (chart.reviewed || chart.workspace || !chart.source.lines.length) return;
    const abort = new AbortController();
    controller.current = abort;
    const hash = contentHash(chart.content.sections);
    analyzeInWorker(chart.source, abort.signal)
      .then((sections) => {
        if (abort.signal.aborted) return;
        editChart(chart.id, (current) => {
          if (!current.workspace && contentHash(current.content.sections) === hash)
            current.workspace = makeWorkspace(sections, 'auto', current.content.sections);
        });
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message);
      })
      .finally(() => setBusy(false));
    return () => abort.abort();
  }, [chart.id, chart.source, chart.reviewed, chart.workspace, chart.content.sections, editChart]);

  useEffect(() => () => controller.current?.abort(), []);

  const change = useCallback(
    (transform: (sections: Section[]) => Section[]) => {
      setSuggestions(null);
      setNotice('');
      editChart(chart.id, (current) => {
        if (!current.workspace) return;
        const old = structuredClone(current.workspace.sections);
        current.workspace.undo = [...current.workspace.undo, old].slice(-15);
        current.workspace.redo = [];
        const before = sectionArrangementKey(current.workspace.sections);
        current.workspace.sections = transform(current.workspace.sections);
        if (before !== sectionArrangementKey(current.workspace.sections))
          enableLegacyAutomaticTitles(current.workspace.sections);
      });
    },
    [chart.id, editChart],
  );

  function manual() {
    controller.current?.abort();
    setBusy(false);
    setError('');
    editChart(chart.id, (current) => {
      if (current.workspace) current.workspace.mode = 'manual';
      else
        current.workspace = makeWorkspace(
          current.content.sections.filter((s) => !s.candidate),
          'manual',
          current.content.sections,
        );
    });
  }

  async function automatic() {
    if (chart.reviewed) {
      onNewAnalysis();
      return;
    }
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError('');
    const hash = contentHash(chart.content.sections);
    const proposalSnapshot = JSON.stringify(chart.workspace);
    try {
      const sections = await analyzeInWorker(chart.source, abort.signal);
      if (!abort.signal.aborted) {
        let stale = false;
        editChart(chart.id, (current) => {
          if (
            contentHash(current.content.sections) !== hash ||
            JSON.stringify(current.workspace) !== proposalSnapshot
          ) {
            stale = true;
            return;
          }
          current.workspace = makeWorkspace(sections, 'auto', current.content.sections);
        });
        if (stale)
          setNotice(
            'Analysis finished, but the proposal changed while it was running. Your edits and undo history have been kept.',
          );
      }
    } catch (e) {
      if (!abort.signal.aborted) setError(e instanceof Error ? e.message : 'Analysis failed.');
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  }

  async function suggest() {
    if (!workspace) return;
    const hash = partitionHash(workspace.sections);
    setBusy(true);
    setError('');
    try {
      const result = await nameInWorker(workspace.sections);
      // Store the input partition hash; stale results are never displayed or applied.
      setSuggestions({ hash, items: result });
      setNotice('Review these type suggestions. No boundaries have moved.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Naming failed.');
    } finally {
      setBusy(false);
    }
  }

  function apply() {
    editChart(chart.id, (current) => {
      if (
        !current.workspace ||
        current.workspace.baseHash !== contentHash(current.content.sections)
      ) {
        setError(
          'This proposal is stale because the chart changed. Start a new manual workspace; your chart is unchanged.',
        );
        return;
      }
      current.content.sections = current.workspace.sections
        .filter((s) => !s.candidate)
        .map((s) => ({ ...s, locked: true, boundaryLocked: true }));
      current.workspace = null;
      current.reviewed = true;
    });
    if (workspace?.baseHash === contentHash(chart.content.sections)) onApplied();
  }

  function history(redo: boolean) {
    editChart(chart.id, (current) => {
      const w = current.workspace;
      if (!w) return;
      const source = redo ? w.redo : w.undo,
        target = redo ? w.undo : w.redo;
      const last = source.pop();
      if (last) {
        target.push(structuredClone(w.sections));
        w.sections = last;
      }
    });
    setSuggestions(null);
  }

  function moveBoundary(index: number, delta: number) {
    change((sections) => {
      const a = sections[index],
        b = sections[index + 1];
      if (
        !a ||
        !b ||
        a.lines.length === 0 ||
        b.lines.length === 0 ||
        (delta > 0 && b.lines.length < 2) ||
        (delta < 0 && a.lines.length < 2)
      )
        return sections;
      if (delta > 0) a.lines.push(b.lines.shift()!);
      else b.lines.unshift(a.lines.pop()!);
      for (const s of [a, b]) {
        if (s.bars !== null)
          s.notes =
            `${s.notes}\nPrevious count ${s.bars} bars: review after moving boundary.`.trim();
        s.bars = null;
        s.boundaryLocked = true;
      }
      // Preserve selected cues across the shifted boundary by their stable line IDs.
      const cues = [...a.cueIds, ...b.cueIds];
      a.cueIds = cues.filter((id) => a.lines.some((l) => l.id === id));
      b.cueIds = cues.filter((id) => b.lines.some((l) => l.id === id));
      return sections;
    });
  }

  const visible = resolveSectionTitles(workspace?.sections ?? []);
  const confirmed = visible.filter((section) => !section.candidate);
  const positionedSource = useRef(false);
  useEffect(() => {
    if (positionedSource.current || !workspace || !window.matchMedia('(max-width: 760px)').matches)
      return;
    const first = workspace.sections.find((section) => !section.candidate && section.lines.length);
    if (!first) return;
    const frame = requestAnimationFrame(() => {
      positionedSource.current = true;
      canvasRef.current
        ?.querySelector<HTMLElement>(`[data-section-id="${first.id}"]`)
        ?.scrollIntoView({ block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [workspace]);

  function completeSplit(counts: SplitCounts) {
    if (!splitting) return;
    const current = visible.find((section) => section.id === splitting.section.id);
    if (!current || contentHash([current]) !== contentHash([splitting.section])) {
      setSplitting(null);
      setError(
        'This section changed while the split was open. Review it and try again; no cut was added.',
      );
      return;
    }
    if (splitting.insertPassage) {
      const passage = {
        ...newSection('Unnamed section', 'unknown'),
        locked: true,
        boundaryLocked: true,
      };
      change((list) => {
        const split = splitSection(list, splitting.section.id, splitting.afterLine, counts);
        const index = split.findIndex((section) => section.id === splitting.section.id);
        return [...split.slice(0, index + 1), passage, ...split.slice(index + 1)];
      });
      setNotice('Lyric-free section added. Choose its type and enter its bar count if known.');
      setFocusNewSection(passage.id);
    } else {
      change((list) => splitSection(list, splitting.section.id, splitting.afterLine, counts));
      setNotice(
        `Cut added after line ${splitting.afterLine + 1}. Review the bar counts for both sections.`,
      );
      setFocusBars(current.id);
    }
    setSplitting(null);
  }

  function insertPassage(beforeId?: string) {
    const passage = {
      ...newSection('Unnamed section', 'unknown'),
      locked: true,
      boundaryLocked: true,
    };
    setFocusBars('');
    change((list) => {
      const index = beforeId ? list.findIndex((section) => section.id === beforeId) : list.length;
      if (index < 0) return list;
      return [...list.slice(0, index), passage, ...list.slice(index)];
    });
    setNotice('Lyric-free section added. Choose its type and enter its bar count if known.');
    setFocusNewSection(passage.id);
  }

  function insertControl(beforeId?: string, label = 'Add lyric-free section at end') {
    return (
      <button
        type="button"
        className={styles.insertSection}
        aria-label={label}
        onClick={() => insertPassage(beforeId)}
      >
        <Plus size={14} /> Add lyric-free section
      </button>
    );
  }

  function scrollToSection(sectionId: string) {
    setActiveSection(sectionId);
    if (!wide) setOutlineOpen(false);
    const element = canvasRef.current?.querySelector(`[data-section-id="${sectionId}"]`);
    if (element) {
      element.scrollIntoView({ behavior: 'auto', block: 'start' });
      element
        .querySelector<HTMLElement>('button[aria-haspopup="listbox"]')
        ?.focus({ preventScroll: true });
    }
  }

  return (
    <section className={`structure-panel ${styles.root}`}>
      <div className="sectioning-head">
        <div>
          <p className="eyebrow">FIND THE FORM</p>
          <h2>
            {workspace?.mode === 'manual' ? 'Slice lyrics your way' : 'Review detected sections'}
          </h2>
          <p className="muted">
            {workspace?.mode === 'manual'
              ? 'Cut or add lyric-free sections between lines, choose section types, or ask for suggestions.'
              : 'Repetition is a clue—not a guarantee. Review the suggestions before using them.'}
          </p>
        </div>
        <details className={styles.analysisMenu} open={wide || undefined}>
          <summary className="button button-secondary">Analysis options</summary>
          <div className="button-row">
            <Button onClick={automatic} disabled={busy || !chart.source.lines.length}>
              <Sparkles size={16} />
              {chart.reviewed ? 'Analyze in a new variant' : 'Auto-section lyrics'}
            </Button>
            <Button kind={workspace?.mode === 'manual' ? 'primary' : 'secondary'} onClick={manual}>
              <Scissors size={16} />
              Slice lyrics myself
            </Button>
          </div>
        </details>
      </div>
      {chart.source.warnings.map((w) => (
        <p key={w} className="warning-text">
          {w}
        </p>
      ))}
      {busy && (
        <p role="status">
          <Busy>Analyzing lyric patterns locally…</Busy>
        </p>
      )}
      <ErrorMessage>{error}</ErrorMessage>
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {!workspace && !busy && (
        <EmptyState
          icon={<Scissors size={26} />}
          title={
            chart.content.sections.length
              ? 'Your chart stays in your hands'
              : 'Start with lyrics—or an empty section'
          }
          action={
            <>
              <Button onClick={onImport}>Add lyrics</Button>
              <Button onClick={manual}>Open slicing canvas</Button>
            </>
          }
        >
          For an existing arrangement, slice the current sections or analyze the original lyrics in
          a new variant. Current notes and saved versions are protected.
        </EmptyState>
      )}
      {workspace && (
        <>
          {workspace.baseHash !== contentHash(chart.content.sections) && (
            <div className="callout">
              <p>
                Your accepted chart changed after this review began. It will not be overwritten.
              </p>
              <Button
                onClick={() => {
                  editChart(chart.id, (c) => {
                    c.workspace = null;
                  });
                  setError('');
                }}
              >
                Discard stale review
              </Button>
            </div>
          )}
          <p className={styles.proposalNotice}>
            Proposed edits — your accepted chart stays unchanged until{' '}
            <strong>Use these sections</strong>. Blank BPM/meter continues the previous setting.
          </p>
          <div className={`slicing-toolbar ${styles.toolbar}`}>
            <div className="button-row">
              <Button
                onClick={() => history(false)}
                disabled={!workspace.undo.length}
                aria-label="Undo slicing edit"
              >
                <Undo2 size={16} />
              </Button>
              <Button
                onClick={() => history(true)}
                disabled={!workspace.redo.length}
                aria-label="Redo slicing edit"
              >
                <Redo2 size={16} />
              </Button>
              <div className="slicing-count-summary muted small">
                <span>
                  {visible.length} blocks · {visible.reduce((n, s) => n + s.lines.length, 0)} lyric
                  lines
                </span>
                <span>
                  {confirmed.reduce((total, section) => total + (section.bars ?? 0), 0)} bars
                  entered · {confirmed.filter((section) => section.bars === null).length} counts
                  unknown
                </span>
              </div>
              {workspace.mode === 'manual' && !chart.reviewed && visible.length > 1 && (
                <Button
                  kind="ghost"
                  onClick={() => {
                    if (
                      window.confirm(
                        'Remove the proposed cuts/names and start with uncut lyrics? The original working chart stays unchanged until you apply.',
                      )
                    )
                      change((list) => [
                        newSection(
                          'Section A',
                          'unknown',
                          list.flatMap((s) => s.lines),
                        ),
                      ]);
                  }}
                >
                  Start with uncut lyrics
                </Button>
              )}
            </div>
            <div className="button-row">
              <Button
                onClick={suggest}
                disabled={busy || !visible.some((s) => s.lines.length && !s.locked)}
              >
                <Sparkles size={16} />
                Suggest section types
              </Button>
              {chart.reviewed && (
                <Button
                  kind="ghost"
                  onClick={() => {
                    if (
                      window.confirm(
                        'Discard the proposed cuts and musical edits? Your accepted chart and saved versions stay unchanged.',
                      )
                    ) {
                      editChart(chart.id, (current) => {
                        current.workspace = null;
                      });
                      onDiscard();
                    }
                  }}
                >
                  Discard proposal
                </Button>
              )}
              <Button kind="primary" onClick={apply}>
                <Check size={16} />
                Use these sections
              </Button>
            </div>
          </div>

          <div className={styles.slicingLayout}>
            {/* Desktop outline rail - sticky section list */}
            <aside className={styles.outlineRail} aria-label="Song outline">
              <details
                className={styles.outlineDisclosure}
                open={wide || outlineOpen}
                onToggle={(event) => {
                  if (!wide) setOutlineOpen(event.currentTarget.open);
                }}
              >
                <summary>Song outline · {visible.length} sections</summary>
                <h3 className={styles.outlineHeading}>Song outline</h3>
                <ul className={styles.outlineList}>
                  {visible.map((section, index) => (
                    <li key={section.id}>
                      <button
                        className={`${styles.outlineItem} ${activeSection === section.id ? styles.active : ''}`}
                        aria-current={activeSection === section.id ? 'true' : undefined}
                        onClick={() => scrollToSection(section.id)}
                        type="button"
                      >
                        <span className={styles.outlineNumber}>
                          {String(index + 1).padStart(2, '0')}
                        </span>
                        <div className={styles.outlineContent}>
                          <span className={styles.outlineName}>{section.name}</span>
                          <div className={styles.outlineMeta}>
                            {section.candidate ? (
                              <span className={styles.outlineCandidate}>Unconfirmed</span>
                            ) : (
                              <>
                                <span>{section.bars ?? '?'} bars</span>
                                {section.lines.length > 0 && (
                                  <span>{section.lines.length} lines</span>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            </aside>

            {/* Main continuous lyric canvas */}
            <div className={styles.lyricCanvas} ref={canvasRef}>
              {visible.map((section, index) => {
                const suggested =
                  suggestions?.hash === partitionHash(visible)
                    ? suggestions.items.find(
                        (s) =>
                          s.sectionId === section.id && !section.locked && s.role !== section.role,
                      )
                    : undefined;
                const meterValid = validMeter(section.meter);
                if (section.candidate)
                  return (
                    <Fragment key={section.id}>
                      {insertControl(
                        section.id,
                        `Add lyric-free section before section ${index + 1}`,
                      )}
                      <div className="slice-block candidate-block" data-section-id={section.id}>
                        <div className={styles.candidateStrip}>
                          <strong>{section.name}</strong>
                          <span>Template only · not detected</span>
                          <Button
                            onClick={() =>
                              change((list) =>
                                list.map((s) =>
                                  s.id === section.id
                                    ? { ...s, candidate: false, locked: true, provenance: 'manual' }
                                    : s,
                                ),
                              )
                            }
                          >
                            <Check size={14} />
                            Confirm {roleLabel(section.role)}
                          </Button>
                          <Button
                            kind="ghost"
                            onClick={() =>
                              change((list) => list.filter((s) => s.id !== section.id))
                            }
                          >
                            <X size={14} />
                            No {section.role}
                          </Button>
                        </div>
                      </div>
                    </Fragment>
                  );

                return (
                  <Fragment key={section.id}>
                    {insertControl(
                      section.id,
                      `Add lyric-free section before section ${index + 1}`,
                    )}
                    <div
                      className={`slice-block role-${section.role} ${section.candidate ? 'candidate-block' : ''}`}
                      data-section-id={section.id}
                    >
                      <div className="slice-block-head">
                        <span className={`section-index role-${section.role}`}>
                          {String(index + 1).padStart(2, '0')}
                        </span>
                        <div className="slice-title">
                          <span className="small muted">Section title</span>
                          <strong>{section.name}</strong>
                        </div>
                        <SectionTypeField
                          section={section}
                          label={`Section ${index + 1} type`}
                          displayLabel="Type"
                          onChange={(role) =>
                            change((list) =>
                              list.map((s) => {
                                if (s.id === section.id) setSectionRole(s, role);
                                return s;
                              }),
                            )
                          }
                        />
                        <BarCountField
                          label={`Section ${index + 1} bars`}
                          displayLabel="Bars"
                          bars={section.bars}
                          className="slice-bar-count"
                          onChange={(bars) =>
                            change((list) =>
                              list.map((item) =>
                                item.id === section.id ? { ...item, bars } : item,
                              ),
                            )
                          }
                        />

                        <div className={`${styles.musicalField} ${styles.notesField}`}>
                          <label htmlFor={`notes-${section.id}`}>Notes</label>
                          <input
                            id={`notes-${section.id}`}
                            aria-label={`Section ${index + 1} notes`}
                            type="text"
                            maxLength={10000}
                            placeholder="Add a note…"
                            value={section.notes}
                            onChange={(e) =>
                              change((list) =>
                                list.map((item) =>
                                  item.id === section.id
                                    ? { ...item, notes: e.target.value }
                                    : item,
                                ),
                              )
                            }
                          />
                        </div>
                      </div>
                      <div className={styles.secondaryOptions}>
                        <details className={styles.tempoChanges}>
                          <summary>
                            Tempo / meter changes
                            {section.bpm !== null && ` · ${section.bpm} BPM`}
                            {section.meter && ` · ${section.meter}`}
                            {!meterValid && ' · check meter'}
                          </summary>
                          <div className={styles.tempoChangeFields}>
                            <div className={styles.musicalField}>
                              <label htmlFor={`bpm-${section.id}`}>BPM</label>
                              <input
                                id={`bpm-${section.id}`}
                                aria-label={`Section ${index + 1} BPM`}
                                type="number"
                                min={1}
                                max={999}
                                step="any"
                                placeholder="Continue"
                                value={section.bpm ?? ''}
                                onChange={(e) =>
                                  change((list) =>
                                    list.map((item) =>
                                      item.id === section.id
                                        ? { ...item, bpm: numeric(e.target.value) }
                                        : item,
                                    ),
                                  )
                                }
                              />
                            </div>
                            <div className={`${styles.musicalField} ${styles.meterField}`}>
                              <label htmlFor={`meter-${section.id}`}>Meter</label>
                              <input
                                id={`meter-${section.id}`}
                                aria-label={`Section ${index + 1} meter`}
                                aria-invalid={!meterValid}
                                type="text"
                                maxLength={12}
                                placeholder="Continue"
                                value={section.meter}
                                className={!meterValid && section.meter ? styles.meterInvalid : ''}
                                onChange={(e) =>
                                  change((list) =>
                                    list.map((item) =>
                                      item.id === section.id
                                        ? { ...item, meter: e.target.value }
                                        : item,
                                    ),
                                  )
                                }
                              />
                            </div>
                          </div>
                          {!meterValid && (
                            <p className="warning-text">
                              Section {index + 1}: use a meter such as 4/4 or 6/8, or leave it blank
                              to continue the previous meter.
                            </p>
                          )}
                        </details>
                        <CustomSectionTitle
                          section={section}
                          label={`Section ${index + 1} custom title`}
                          onChange={(title) =>
                            change((list) =>
                              list.map((s) => {
                                if (s.id === section.id) setSectionCustomTitle(s, title);
                                return s;
                              }),
                            )
                          }
                        />

                        <details className="slice-evidence">
                          <summary className={`confidence confidence-${section.confidence}`}>
                            {section.candidate
                              ? 'Template candidate'
                              : section.provenance === 'source-heading'
                                ? 'Source heading'
                                : section.confidence === 'high'
                                  ? 'Strong evidence'
                                  : section.confidence === 'medium'
                                    ? 'Suggested'
                                    : 'Needs review'}
                          </summary>
                          <span>
                            Boundary:{' '}
                            {section.boundaryLocked ? 'user chosen' : section.boundaryConfidence} ·
                            Label: {section.confidence}. {section.evidence}
                          </span>
                          {section.family && <span className="family-tag">{section.family}</span>}
                        </details>
                      </div>

                      {section.candidate ? (
                        <div className="candidate-actions">
                          <p>
                            Template only. Confirm this passage exists before including it in
                            exports.
                          </p>
                          <Button
                            onClick={() =>
                              change((list) =>
                                list.map((s) =>
                                  s.id === section.id
                                    ? {
                                        ...s,
                                        candidate: false,
                                        name: s.name.replace(/\?$/, ''),
                                        locked: true,
                                        provenance: 'manual',
                                      }
                                    : s,
                                ),
                              )
                            }
                          >
                            <Check size={15} />
                            Confirm {roleLabel(section.role)}
                          </Button>
                          <Button
                            kind="ghost"
                            onClick={() =>
                              change((list) => list.filter((s) => s.id !== section.id))
                            }
                          >
                            <X size={15} />
                            No {section.role}
                          </Button>
                        </div>
                      ) : (
                        <>
                          {suggested && (
                            <div className="naming-suggestion">
                              <div>
                                <strong>Suggested type: {roleLabel(suggested.role)}</strong>
                                <p>{suggested.evidence}</p>
                              </div>
                              <Button
                                onClick={() => {
                                  const originalHash = suggestions?.hash;
                                  editChart(chart.id, (c) => {
                                    if (
                                      !c.workspace ||
                                      partitionHash(c.workspace.sections) !== originalHash
                                    )
                                      return;
                                    c.workspace.undo = [
                                      ...c.workspace.undo,
                                      structuredClone(c.workspace.sections),
                                    ].slice(-15);
                                    c.workspace.redo = [];
                                    enableLegacyAutomaticTitles(c.workspace.sections);
                                    c.workspace.sections = c.workspace.sections.map((s) =>
                                      s.id === section.id && !s.locked
                                        ? {
                                            ...s,
                                            ...suggestionFields(suggested),
                                            name: s.titleMode === 'auto' ? suggested.name : s.name,
                                            locked: true,
                                          }
                                        : s,
                                    );
                                  });
                                }}
                              >
                                Use type
                              </Button>
                            </div>
                          )}
                          {section.lines.length ? (
                            <ol className="slice-lines">
                              {section.lines.map((line, lineIndex) => (
                                <li key={line.id}>
                                  <span className="line-number">{lineIndex + 1}</span>
                                  <span className="line-text">{line.text}</span>
                                  {lineIndex < section.lines.length - 1 && (
                                    <div className={styles.lineActions}>
                                      <button
                                        className="cut-button"
                                        aria-label={`Split ${section.name} after line ${lineIndex + 1}`}
                                        onClick={() => {
                                          setFocusBars('');
                                          setSplitting({
                                            section: structuredClone(section),
                                            afterLine: lineIndex,
                                          });
                                        }}
                                      >
                                        <Scissors size={13} />
                                        <span>Split</span>
                                      </button>
                                      <button
                                        type="button"
                                        className="cut-button"
                                        aria-label={`Add lyric-free section in ${section.name} after line ${lineIndex + 1}`}
                                        onClick={() => {
                                          setFocusBars('');
                                          setSplitting({
                                            section: structuredClone(section),
                                            afterLine: lineIndex,
                                            insertPassage: true,
                                          });
                                        }}
                                      >
                                        <Plus size={13} />
                                      </button>
                                    </div>
                                  )}
                                </li>
                              ))}
                            </ol>
                          ) : (
                            <div className="instrumental-block">
                              Instrumental / no lyric lines ·{' '}
                              {section.bars === null ? 'bars unknown' : `${section.bars} bars`}
                            </div>
                          )}
                          {section.lines.length === 0 && (
                            <Button
                              kind="ghost"
                              onClick={() =>
                                change((list) => list.filter((s) => s.id !== section.id))
                              }
                            >
                              <X size={14} />
                              Remove empty section
                            </Button>
                          )}
                        </>
                      )}

                      {index < visible.length - 1 &&
                        !section.candidate &&
                        !visible[index + 1].candidate && (
                          <div className="cut-controls">
                            <span>Section boundary</span>
                            <Button
                              kind="ghost"
                              onClick={() => moveBoundary(index, -1)}
                              disabled={
                                section.lines.length < 2 || !visible[index + 1].lines.length
                              }
                              aria-label={`Move boundary after ${section.name} up one line`}
                            >
                              <ChevronUp size={15} />
                            </Button>
                            <Button
                              kind="ghost"
                              onClick={() => moveBoundary(index, 1)}
                              disabled={
                                !section.lines.length || visible[index + 1].lines.length < 2
                              }
                              aria-label={`Move boundary after ${section.name} down one line`}
                            >
                              <ChevronDown size={15} />
                            </Button>
                            <Button
                              kind="ghost"
                              onClick={() => change((list) => mergeSections(list, index))}
                            >
                              Remove cut / merge
                            </Button>
                          </div>
                        )}
                    </div>
                  </Fragment>
                );
              })}
              {insertControl()}
            </div>
          </div>
        </>
      )}
      {splitting && (
        <SplitSectionDialog
          section={splitting.section}
          afterLine={splitting.afterLine}
          insertPassage={splitting.insertPassage}
          onClose={() => setSplitting(null)}
          onSplit={completeSplit}
        />
      )}
    </section>
  );
}
