'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  LockKeyhole,
  Plus,
  Redo2,
  Scissors,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import {
  contentHash,
  partitionHash,
  newSection,
  ROLES,
  roleLabel,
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
} from '@/lib/sectioning';
import { useWorkspace } from './workspace';
import { Button, Busy, EmptyState, ErrorMessage, Field } from './ui';

export function StructurePanel({
  chart,
  onApplied,
  onImport,
  onNewAnalysis,
}: {
  chart: Chart;
  onApplied: () => void;
  onImport: () => void;
  onNewAnalysis: () => void;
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
        current.workspace.sections = transform(current.workspace.sections);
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
    try {
      const sections = await analyzeInWorker(chart.source, abort.signal);
      if (!abort.signal.aborted)
        editChart(chart.id, (current) => {
          if (contentHash(current.content.sections) === hash)
            current.workspace = makeWorkspace(sections, 'auto', current.content.sections);
        });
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
      setNotice('Review these naming suggestions. No boundaries have moved.');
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
  const visible = workspace?.sections ?? [];
  return (
    <section className="structure-panel">
      <div className="sectioning-head">
        <div>
          <p className="eyebrow">FIND THE FORM</p>
          <h2>
            {workspace?.mode === 'manual' ? 'Slice lyrics your way' : 'Review detected sections'}
          </h2>
          <p className="muted">
            {workspace?.mode === 'manual'
              ? 'Cut between lyric lines, name each block, or ask for naming suggestions.'
              : 'Repetition is a clue—not a guarantee. Review the suggestions before using them.'}
          </p>
        </div>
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
          <div className="slicing-toolbar">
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
              <span className="muted small">
                {visible.length} blocks · {visible.reduce((n, s) => n + s.lines.length, 0)} lyric
                lines
              </span>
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
                Suggest section names
              </Button>
              <Button kind="primary" onClick={apply}>
                <Check size={16} />
                Use these sections
              </Button>
            </div>
          </div>
          <div className="slice-canvas">
            {visible.map((section, index) => {
              const suggested =
                suggestions?.hash === partitionHash(visible)
                  ? suggestions.items.find(
                      (s) =>
                        s.sectionId === section.id &&
                        !section.locked &&
                        (s.name !== section.name || s.role !== section.role),
                    )
                  : undefined;
              return (
                <div
                  className={`slice-block role-${section.role} ${section.candidate ? 'candidate-block' : ''}`}
                  key={section.id}
                >
                  <div className="slice-block-head">
                    <span className={`section-index role-${section.role}`}>
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <Field label={`Section ${index + 1} name`}>
                      <input
                        maxLength={300}
                        value={section.name}
                        onChange={(e) =>
                          change((list) =>
                            list.map((s) =>
                              s.id === section.id
                                ? { ...s, name: e.target.value, locked: true }
                                : s,
                            ),
                          )
                        }
                      />
                    </Field>
                    <Field label={`Section ${index + 1} type`}>
                      <select
                        value={section.role}
                        onChange={(e) =>
                          change((list) =>
                            list.map((s) =>
                              s.id === section.id
                                ? { ...s, role: e.target.value as Section['role'], locked: true }
                                : s,
                            ),
                          )
                        }
                      >
                        {ROLES.map((role) => (
                          <option value={role} key={role}>
                            {roleLabel(role)}
                          </option>
                        ))}
                      </select>
                    </Field>
                    {section.locked && (
                      <Button
                        kind="ghost"
                        className="lock-badge"
                        title="Chosen name is protected. Click to explicitly reconsider it."
                        onClick={() =>
                          change((list) =>
                            list.map((s) =>
                              s.id === section.id ? { ...s, locked: false, role: 'unknown' } : s,
                            ),
                          )
                        }
                      >
                        <LockKeyhole size={13} />
                        Reconsider name
                      </Button>
                    )}
                  </div>
                  <div className="slice-evidence">
                    <span className={`confidence confidence-${section.confidence}`}>
                      {section.candidate
                        ? 'Template candidate'
                        : section.provenance === 'source-heading'
                          ? 'Source heading'
                          : section.confidence === 'high'
                            ? 'Strong evidence'
                            : section.confidence === 'medium'
                              ? 'Suggested'
                              : 'Needs review'}
                    </span>
                    <span>
                      Boundary:{' '}
                      {section.boundaryLocked ? 'user chosen' : section.boundaryConfidence} · Label:{' '}
                      {section.confidence}. {section.evidence}
                    </span>
                    {section.family && <span className="family-tag">{section.family}</span>}
                  </div>
                  {section.candidate ? (
                    <div className="candidate-actions">
                      <p>No lyrics can prove this passage exists. Its length is unknown.</p>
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
                            <strong>Suggested: {suggested.name}</strong>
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
                                c.workspace.sections = c.workspace.sections.map((s) =>
                                  s.id === section.id && !s.locked
                                    ? { ...s, ...suggestionFields(suggested), locked: true }
                                    : s,
                                );
                              });
                            }}
                          >
                            Use name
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
                                <button
                                  className="cut-button"
                                  aria-label={`Split ${section.name} after line ${lineIndex + 1}`}
                                  onClick={() => {
                                    change((list) => splitSection(list, section.id, lineIndex));
                                    setNotice(`Cut added after line ${lineIndex + 1}.`);
                                  }}
                                >
                                  <Scissors size={13} />
                                  <span>Slice here</span>
                                </button>
                              )}
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <div className="instrumental-block">
                          Instrumental / no lyric lines · bars unknown
                        </div>
                      )}
                      {section.lines.length === 0 && (
                        <Button
                          kind="ghost"
                          onClick={() => change((list) => list.filter((s) => s.id !== section.id))}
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
              );
            })}
          </div>
          <div className="panel add-instrumental">
            <strong>Add a lyric-free passage</strong>
            <p className="muted small">
              Explicitly adding one confirms its existence, not its bar count.
            </p>
            <div className="button-row">
              {(['intro', 'interlude', 'solo', 'outro'] as const).map((role) => (
                <Button
                  key={role}
                  onClick={() =>
                    change((list) => {
                      const section = {
                        ...newSection(roleLabel(role), role),
                        locked: true,
                        boundaryLocked: true,
                      };
                      return role === 'intro' ? [section, ...list] : [...list, section];
                    })
                  }
                >
                  <Plus size={14} />
                  {roleLabel(role)}
                </Button>
              ))}
            </div>
          </div>
          <p className="small muted">
            Naming suggestions cannot change your cuts or chosen names. Counts, tempo, and meter are
            not inferred from lyrics. Applying replaces only this working draft; pinned setlists
            stay unchanged.
          </p>
        </>
      )}
    </section>
  );
}
