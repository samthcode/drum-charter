'use client';

import { useCallback, type RefObject } from 'react';
import {
  addSection,
  duplicateSection,
  mergeWithNext,
  moveSection,
  removeSection,
  splitSection,
} from '@/lib/arrange';
import type { Chart } from '@/lib/model-core';
import { sheetLabel } from '@/lib/sheet';
import { useToast } from './toast';

export type ArrangeAction =
  | { type: 'add'; position: 'above' | 'below' }
  | { type: 'duplicate' }
  | { type: 'move'; direction: 'up' | 'down' }
  | { type: 'split'; bars: number }
  | { type: 'merge' }
  | { type: 'delete' };

/** Runs one arrangement edit. Returns the section to show next, or null when there is none. */
export type Arrange = (id: string, action: ArrangeAction) => string | null;

/** Whole-section edits, one undo step each, the same from Chart and from Cut. */
export function useArrange({
  change,
  duration,
  onUndo,
  undoToastRef,
}: {
  change: (fn: (chart: Chart) => void) => void;
  duration?: number | null;
  onUndo: () => void;
  /** The editor's Undo toast, which goes at its next edit so it never undoes something else. */
  undoToastRef: RefObject<number | null>;
}): Arrange {
  const { showToast } = useToast();
  return useCallback(
    (id, action) => {
      let next: string | null = null;
      let label = 'Section';
      change((chart) => {
        const { sections } = chart.content;
        const target = sections.find((section) => section.id === id);
        if (!target) return;
        label = target.cue ? 'Cue' : (sheetLabel(target, sections) ?? 'Section');
        switch (action.type) {
          case 'add':
            next = addSection(chart, id, action.position);
            break;
          case 'duplicate':
            next = duplicateSection(chart, id);
            break;
          case 'split':
            next = splitSection(chart, id, action.bars, duration);
            break;
          case 'move':
            if (moveSection(chart, id, action.direction, duration)) next = id;
            break;
          case 'merge':
            if (mergeWithNext(chart, id)) next = id;
            break;
          case 'delete':
            removeSection(chart, id);
        }
      });
      if (action.type === 'delete' || action.type === 'merge')
        undoToastRef.current = showToast(
          action.type === 'delete' ? `Deleted ${label}` : `Merged the next section into ${label}`,
          { action: { label: 'Undo', onClick: onUndo } },
        );
      return next;
    },
    [change, duration, onUndo, showToast, undoToastRef],
  );
}
