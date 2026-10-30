'use client';

import { useEffect, useRef } from 'react';
import { Copy, Download, ExternalLink, MoreHorizontal, Scissors, Trash2 } from 'lucide-react';
import { Button } from './ui';

/** A disclosure of ordinary buttons/links, not an ARIA menu with arrow-key navigation. */
export function ChartActions({
  onDuplicate,
  onDownload,
  onDelete,
  onRevisit,
  sourceUrl,
}: {
  onDuplicate: () => void;
  onDownload: () => void;
  onDelete: () => void;
  onRevisit?: () => void;
  sourceUrl?: string;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function dismiss(event: PointerEvent | FocusEvent) {
      if (event.target instanceof Node && !ref.current?.contains(event.target))
        ref.current?.removeAttribute('open');
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !ref.current?.open) return;
      event.preventDefault();
      ref.current.open = false;
      ref.current.querySelector('summary')?.focus();
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, []);
  function close() {
    if (ref.current) {
      ref.current.open = false;
      ref.current.querySelector('summary')?.focus();
    }
  }
  return (
    <details className="chart-actions" ref={ref}>
      <summary
        role="button"
        className="button button-ghost"
        aria-label="More chart actions"
        title="More chart actions"
      >
        <MoreHorizontal size={18} />
      </summary>
      <div className="chart-actions-panel" role="group" aria-label="Chart actions">
        <Button
          kind="ghost"
          onClick={() => {
            close();
            onDuplicate();
          }}
        >
          <Copy size={15} />
          Duplicate chart
        </Button>
        <Button
          kind="ghost"
          onClick={() => {
            close();
            onDownload();
          }}
        >
          <Download size={15} />
          Download project
        </Button>
        {onRevisit && (
          <Button
            kind="ghost"
            onClick={() => {
              close();
              onRevisit();
            }}
          >
            <Scissors size={15} />
            Revisit lyric sections
          </Button>
        )}
        {sourceUrl && (
          <a
            href={sourceUrl}
            target="_blank"
            rel="noreferrer"
            className="button button-ghost"
            onClick={close}
          >
            <ExternalLink size={15} />
            Source recording
          </a>
        )}
        <Button
          kind="ghost"
          className="destructive-action"
          onClick={() => {
            close();
            onDelete();
          }}
        >
          <Trash2 size={15} />
          Delete chart
        </Button>
      </div>
    </details>
  );
}
