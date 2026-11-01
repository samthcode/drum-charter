'use client';

import { Fragment, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Plus,
  Redo2,
  Copy,
  RotateCcw,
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
  sourceAnalysisKey,
  validMeter,
  type Chart,
  type Section,
} from '@/lib/model';
import { analyzeInWorker } from '@/lib/analyze-client';
import { mergeSections, splitSection, type SplitCounts } from '@/lib/sectioning';
import {
  applyTypeSuggestions,
  captureAnalysis,
  hasAnalysisBaseline,
  isUntouchedLyricStart,
  revertToAnalysis,
} from '@/lib/slicing-state';
import { useAutomaticTypeSuggestions } from './automatic-type-suggestions';
import { ManualSlicingDialog } from './manual-slicing';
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
  onChange,
  onImport,
  onDuplicate,
  onDone,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
}: {
  chart: Chart;
  onChange: (fn: (chart: Chart) => void) => void;
  onImport: () => void;
  onDuplicate: (sections?: Section[]) => void;
  onDone: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
}) {
  const { editChart } = useWorkspace();
  const pristineStart = isUntouchedLyricStart(chart);
  const [busy, setBusy] = useState(
    !chart.reviewed && !chart.workspace && pristineStart && !!chart.source.lines.length,
  );
  const [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const {
    suggestions,
    pending: namingPending,
    error: namingError,
    eligible: hasUnassigned,
  } = useAutomaticTypeSuggestions(chart.content.sections);
  const controller = useRef<AbortController | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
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
    if (chart.reviewed || chart.workspace || !pristineStart || !chart.source.lines.length) return;
    const abort = new AbortController();
    controller.current = abort;
    const hash = contentHash(chart.content.sections);
    analyzeInWorker(chart.source, abort.signal)
      .then((sections) => {
        if (abort.signal.aborted) return;
        editChart(chart.id, (current) => {
          captureAnalysis(current, sections, sourceAnalysisKey(chart.source), hash);
        });
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message);
      })
      .finally(() => setBusy(false));
    return () => abort.abort();
  }, [
    chart.id,
    chart.source,
    chart.reviewed,
    chart.workspace,
    chart.content.sections,
    pristineStart,
    editChart,
  ]);

  useEffect(() => () => controller.current?.abort(), []);

  const change = useCallback(
    (transform: (sections: Section[]) => Section[]) => {
      setNotice('');
      onChange((current) => {
        const before = sectionArrangementKey(current.content.sections);
        current.content.sections = transform(current.content.sections);
        current.reviewed = true;
        if (before !== sectionArrangementKey(current.content.sections))
          enableLegacyAutomaticTitles(current.content.sections);
      });
    },
    [onChange],
  );

  function manual() {
    setManualOpen(true);
  }

  async function automatic() {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError('');
    const hash = contentHash(chart.content.sections);
    const sourceKey = sourceAnalysisKey(chart.source);
    try {
      const sections = await analyzeInWorker(chart.source, abort.signal);
      if (!abort.signal.aborted) {
        editChart(chart.id, (current) => {
          captureAnalysis(current, sections, sourceKey, hash, false);
        });
        setNotice(
          'Analysis baseline saved. Your current edits are unchanged; use Revert to analysis to restore it.',
        );
      }
    } catch (e) {
      if (!abort.signal.aborted) setError(e instanceof Error ? e.message : 'Analysis failed.');
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  }

  function acceptTypes(sectionId?: string) {
    if (!suggestions?.items.length) return;
    onChange((current) =>
      applyTypeSuggestions(current, suggestions.hash, suggestions.items, sectionId),
    );
    setNotice(
      sectionId
        ? 'Section type applied. No boundaries changed.'
        : 'Type suggestions applied. Undo restores all previous types. No boundaries changed.',
    );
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

  const visible = resolveSectionTitles(chart.content.sections);
  const confirmed = visible.filter((section) => !section.candidate);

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
          <h2>Lyric sections</h2>
          <p className="muted">
            Edits save to this chart. Undo any change, or return to the original analysis.
          </p>
        </div>
        <div className={`button-row ${styles.mainActions}`}>
          <Button onClick={() => onDuplicate()}>
            <Copy size={15} />
            Duplicate chart
          </Button>
          <Button
            disabled={busy || !chart.source.lines.length}
            onClick={() => {
              if (!hasAnalysisBaseline(chart)) {
                void automatic();
                return;
              }
              if (
                window.confirm(
                  'Restore the original analyzed sections? Section edits, counts and notes will be replaced. You can undo this. Saved versions stay unchanged.',
                )
              ) {
                onChange((current) => {
                  revertToAnalysis(current);
                });
                setNotice('Original analysis restored. Use Undo to recover your edits.');
              }
            }}
          >
            <RotateCcw size={15} />
            {hasAnalysisBaseline(chart) ? 'Revert to analysis' : 'Create analysis baseline'}
          </Button>
          <Button onClick={manual} disabled={!chart.source.lines.length && !chart.workspace}>
            <Scissors size={15} />
            {chart.workspace ? 'Resume slicing draft' : 'Slice original lyrics'}
          </Button>
        </div>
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
      <ErrorMessage>{error || namingError}</ErrorMessage>
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {!visible.length && !busy && (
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
          Add lyrics to detect sections, or add a lyric-free section below.
        </EmptyState>
      )}
      <>
        {!hasAnalysisBaseline(chart) && !busy && chart.source.lines.length > 0 && (
          <p className={styles.baselineHint}>
            No original analysis was saved for this chart. Create a baseline without changing your
            current sections.
          </p>
        )}
        {chart.workspace && (
          <p className={styles.baselineHint}>
            A saved slicing draft is available. Resume it to create a variant, replace sections, or
            discard the draft.
          </p>
        )}
        <div className={`slicing-toolbar ${styles.toolbar}`}>
          <div className="button-row">
            <Button
              onClick={onUndo}
              disabled={!canUndo}
              aria-label="Undo chart change"
              title="Undo chart change (shared history)"
            >
              <Undo2 size={16} />
            </Button>
            <Button
              onClick={onRedo}
              disabled={!canRedo}
              aria-label="Redo chart change"
              title="Redo chart change (shared history)"
            >
              <Redo2 size={16} />
            </Button>
            <div className="slicing-count-summary muted small">
              <span>
                {confirmed.length} sections
                {visible.length > confirmed.length &&
                  ` · ${visible.length - confirmed.length} optional`}{' '}
                · {visible.reduce((n, s) => n + s.lines.length, 0)} lyric lines
              </span>
              <span>
                {confirmed.reduce((total, section) => total + (section.bars ?? 0), 0)} bars entered
                · {confirmed.filter((section) => section.bars === null).length} counts unknown
              </span>
            </div>
          </div>
          <div className={styles.toolbarActions}>
            {hasUnassigned && (
              <div className={styles.typeActions}>
                <span className="muted small" role="status">
                  {namingPending
                    ? 'Finding type suggestions…'
                    : suggestions?.items.length
                      ? `${suggestions.items.length} type suggestions`
                      : 'No clear type suggestions'}
                </span>
                <Button
                  kind="ghost"
                  className={styles.suggestAction}
                  onClick={() => acceptTypes()}
                  disabled={namingPending || !suggestions?.items.length}
                >
                  <Sparkles size={13} />
                  Apply all type suggestions
                </Button>
              </div>
            )}
            <Button kind="primary" onClick={onDone} title="Go to Arrange">
              <Check size={15} />
              Done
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
              <summary>Song outline · {visible.length} items</summary>
              <h3 className={styles.outlineHeading}>Song outline</h3>
              <ul className={styles.outlineList}>
                {visible.map((section, index) => (
                  <li key={section.id}>
                    <button
                      className={`${styles.outlineItem} role-${section.role} ${activeSection === section.id ? styles.active : ''}`}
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
                        s.sectionId === section.id &&
                        section.role === 'unknown' &&
                        s.role !== 'unknown',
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
                    <div
                      className={`slice-block candidate-block role-${section.role}`}
                      data-section-id={section.id}
                    >
                      <div className={styles.candidateStrip}>
                        <strong>{section.name}</strong>
                        <span>Optional · not detected</span>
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
                          onClick={() => change((list) => list.filter((s) => s.id !== section.id))}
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
                  {insertControl(section.id, `Add lyric-free section before section ${index + 1}`)}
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
                            list.map((item) => (item.id === section.id ? { ...item, bars } : item)),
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
                                item.id === section.id ? { ...item, notes: e.target.value } : item,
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
                          Template only. Confirm this passage exists before including it in exports.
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
                          onClick={() => change((list) => list.filter((s) => s.id !== section.id))}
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
                            <Button onClick={() => acceptTypes(section.id)}>Use type</Button>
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
                            disabled={section.lines.length < 2 || !visible[index + 1].lines.length}
                            aria-label={`Move boundary after ${section.name} up one line`}
                          >
                            <ChevronUp size={15} />
                          </Button>
                          <Button
                            kind="ghost"
                            onClick={() => moveBoundary(index, 1)}
                            disabled={!section.lines.length || visible[index + 1].lines.length < 2}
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
      {manualOpen && (
        <ManualSlicingDialog
          chart={chart}
          onChange={onChange}
          onCreateVariant={onDuplicate}
          onClose={() => setManualOpen(false)}
        />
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
