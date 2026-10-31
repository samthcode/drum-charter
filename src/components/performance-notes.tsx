'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Pencil } from 'lucide-react';
import { Button, Field, Modal } from './ui';
import styles from './performance-notes.module.css';

export function PerformanceNotes({
  notes,
  onChange,
  className = '',
}: {
  notes: string;
  onChange: (notes: string) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState(notes);
  const [open, setOpen] = useState(false);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const summary = notes.replace(/\s+/g, ' ');
  const preview =
    summary.length > 120 ? `${summary.slice(0, 120).trimEnd()}…` : summary || 'Add notes';
  const more = summary.length > 120 || notes.includes('\n');
  return (
    <div className={`field ${styles.notes} ${className}`}>
      <span className="field-label">Performance notes</span>
      <button
        type="button"
        className={styles.preview}
        aria-label={`Edit performance notes: ${preview}${more ? ' More' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={notes ? `Read and edit notes: ${notes.slice(0, 300)}` : 'Add performance notes'}
        onClick={(event) => {
          event.currentTarget.focus();
          setPortalTarget(
            event.currentTarget.closest<HTMLElement>('.editor-page') ?? document.body,
          );
          setDraft(notes);
          setOpen(true);
        }}
      >
        <span className={styles.text} aria-hidden="true">
          {preview}
        </span>
        {more && (
          <span className={styles.more} aria-hidden="true">
            More
          </span>
        )}
        <Pencil size={14} aria-hidden="true" />
      </button>
      {open &&
        portalTarget &&
        createPortal(
          <div className="no-print">
            <Modal
              title="Performance notes"
              onClose={() => setOpen(false)}
              initialFocus="[data-performance-notes]"
            >
              <Field label="Performance notes">
                <textarea
                  data-performance-notes
                  className={styles.editor}
                  maxLength={10_000}
                  rows={8}
                  value={draft}
                  placeholder="Count-in, feel, transitions…"
                  onChange={(event) => setDraft(event.target.value)}
                />
              </Field>
              <div className="button-row">
                <Button onClick={() => setOpen(false)}>Cancel</Button>
                <Button
                  kind="primary"
                  onClick={() => {
                    if (draft !== notes) onChange(draft);
                    setOpen(false);
                  }}
                >
                  Save notes
                </Button>
              </div>
            </Modal>
          </div>,
          portalTarget,
        )}
    </div>
  );
}
