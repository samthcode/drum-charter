'use client';

import { Fragment, useEffect, useState } from 'react';
import { Redo2, Scissors, Undo2 } from 'lucide-react';
import {
  contentHash,
  newSection,
  resolveSectionTitles,
  type Chart,
  type Section,
} from '@/lib/model';
import { makeWorkspace, mergeSections, splitSection } from '@/lib/sectioning';
import { applySlicingDraft } from '@/lib/slicing-state';
import { useWorkspace } from './workspace';
import { Button, ErrorMessage, Modal } from './ui';
import styles from './manual-slicing.module.css';

export function ManualSlicingDialog({
  chart,
  onChange,
  onCreateVariant,
  onClose,
}: {
  chart: Chart;
  onChange: (fn: (chart: Chart) => void) => void;
  onCreateVariant: (sections: Section[]) => void;
  onClose: () => void;
}) {
  const { editChart } = useWorkspace();
  const [error, setError] = useState('');
  const draft = chart.workspace;
  useEffect(() => {
    if (chart.workspace) return;
    editChart(chart.id, (current) => {
      if (!current.workspace)
        current.workspace = makeWorkspace(
          [newSection('Section A', 'unknown', structuredClone(current.source.lines))],
          'manual',
          current.content.sections,
        );
    });
  }, [chart.id, chart.workspace, editChart]);

  function change(transform: (sections: Section[]) => Section[]) {
    setError('');
    try {
      editChart(chart.id, (current) => {
        const workspace = current.workspace;
        if (!workspace) return;
        const previous = structuredClone(workspace.sections);
        const next = transform(workspace.sections);
        if (next.length > 300) throw new Error('Use at most 300 sections in one chart.');
        workspace.undo = [...workspace.undo, previous].slice(-15);
        workspace.redo = [];
        workspace.sections = next;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change this cut.');
    }
  }
  function history(redo: boolean) {
    editChart(chart.id, (current) => {
      const w = current.workspace;
      if (!w) return;
      const source = redo ? w.redo : w.undo;
      const target = redo ? w.undo : w.redo;
      const previous = source.pop();
      if (previous) {
        target.push(structuredClone(w.sections));
        w.sections = previous;
      }
    });
  }
  function discard() {
    editChart(chart.id, (current) => {
      current.workspace = null;
    });
    onClose();
  }
  const sections = resolveSectionTitles(draft?.sections.filter((s) => !s.candidate) ?? []);
  const stale = !!draft && draft.baseHash !== contentHash(chart.content.sections);
  return (
    <Modal title="Slice original lyrics" wide onClose={onClose}>
      <div className={styles.root}>
        <p className={styles.intro}>
          Start a separate cut draft from the original lyrics, not your current arrangement. Cut
          between lines to make sections. Your chart stays unchanged until you choose an action
          below.
        </p>
        <div className={styles.toolbar}>
          <span role="status">
            {sections.length} {sections.length === 1 ? 'section' : 'sections'}
          </span>
          <Button
            kind="ghost"
            aria-label="Undo draft cut"
            disabled={!draft?.undo.length}
            onClick={() => history(false)}
          >
            <Undo2 size={16} />
          </Button>
          <Button
            kind="ghost"
            aria-label="Redo draft cut"
            disabled={!draft?.redo.length}
            onClick={() => history(true)}
          >
            <Redo2 size={16} />
          </Button>
          <span className={styles.savedHint}>Draft saves on this device</span>
        </div>
        <ErrorMessage>{error}</ErrorMessage>
        {stale && (
          <p className="warning-text">
            The chart changed since this draft began. Create a new variant, or discard this draft
            and start again; replacing the chart is disabled.
          </p>
        )}
        <div className={styles.canvas} aria-label="Raw lyrics slicing draft">
          {sections.map((section, index) => {
            const actualIndex = draft!.sections.findIndex((s) => s.id === section.id);
            return (
              <Fragment key={section.id}>
                {index > 0 && (
                  <button
                    type="button"
                    className={`${styles.cut} ${styles.existingCut}`}
                    aria-label={`Remove cut before section ${index + 1}`}
                    onClick={() => change((list) => mergeSections(list, actualIndex - 1))}
                  >
                    <Scissors size={13} />
                    <span>Remove cut</span>
                  </button>
                )}
                <h3 className={styles.sectionTitle}>{section.name}</h3>
                {!section.lines.length && (
                  <p className={styles.noLyrics}>Lyric-free section retained from saved draft</p>
                )}
                {section.lines.map((line, lineIndex) => (
                  <Fragment key={line.id}>
                    <div className={styles.line}>
                      <span aria-hidden="true">
                        {chart.source.lines.findIndex((l) => l.id === line.id) + 1}
                      </span>
                      <span>{line.text}</span>
                    </div>
                    {lineIndex < section.lines.length - 1 && (
                      <button
                        type="button"
                        className={styles.cut}
                        aria-label={`Cut after lyric line ${chart.source.lines.findIndex((l) => l.id === line.id) + 1}`}
                        onClick={() => change((list) => splitSection(list, section.id, lineIndex))}
                      >
                        <Scissors size={13} />
                        <span>Cut</span>
                      </button>
                    )}
                  </Fragment>
                ))}
              </Fragment>
            );
          })}
        </div>
        <div className={styles.actions}>
          <Button kind="ghost" onClick={discard}>
            Discard draft
          </Button>
          <Button
            disabled={!sections.length}
            onClick={() => {
              onCreateVariant(sections);
              discard();
            }}
          >
            Create new chart variant
          </Button>
          <Button
            kind="primary"
            disabled={!sections.length || stale}
            onClick={() => {
              onChange((current) => {
                applySlicingDraft(current);
              });
              onClose();
            }}
          >
            Replace current sections
          </Button>
        </div>
        <p className={styles.footerHint}>
          Replacing sections replaces their types, counts and notes. You can undo it with chart
          Undo. Close this dialog to keep the draft for later.
        </p>
      </div>
    </Modal>
  );
}
