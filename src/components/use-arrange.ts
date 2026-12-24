'use client';

import { useCallback, type RefObject } from 'react';
import {
  addSection,
  changedTempos,
  duplicateSection,
  mergeWithNext,
  moveSection,
  removeSection,
  sectionRuns,
  splitMusic,
  splitSection,
  unplacedTempo,
} from '@/lib/arrange';
import type { Chart } from '@/lib/model-core';
import { scorePlaces, silencedNote, splitNote, type ScoreSplit } from '@/lib/score-moves';
import { sheetLabel } from '@/lib/sheet';
import { tempoText, type Tempo } from '@/lib/tempo-unit';
import { useToast } from './toast';

export type ArrangeAction =
  | { type: 'add'; position: 'above' | 'below' }
  | { type: 'duplicate' }
  | { type: 'move'; direction: 'up' | 'down' }
  | { type: 'split'; bars: number }
  | { type: 'merge' }
  | { type: 'delete' };

/**
 * Runs one arrangement edit. Returns the section to show next, or null when there is none, and
 * anything the edit could not leave as it was: an open sheet covers the toast that also says it.
 */
export type Arrange = (id: string, action: ArrangeAction) => { next: string | null; note: string };

/** What an edit could not leave as it was: tempos that nothing written down can hold on to, and
 * scores with no bars to play in, or cut in the middle. */
function sideEffects(
  chart: Chart,
  before: { runs: ReturnType<typeof sectionRuns>; places: ReturnType<typeof scorePlaces> },
  left: Tempo | null,
  split: { music: ScoreSplit; into: string } | null,
) {
  const { sections } = chart.content;
  const taken = changedTempos(chart, before.runs);
  const now =
    taken.length &&
    sectionRuns(chart)
      .get(taken[0].id)
      ?.find((run) => run.bpm);
  const name = taken[0]?.cue
    ? 'A cue'
    : taken[0] && (sheetLabel(taken[0], sections) ?? 'A section');
  const others = taken.length > 1 ? ` and ${taken.length - 1} more` : '';
  return [
    left &&
      `${left.meter}${left.bpm ? ` at ${tempoText(left)}` : ''} was left out, with no bar count to place it`,
    now &&
      `${name}${others} had no tempo and now ${others ? 'play' : 'plays'} at ${tempoText(now)}`,
    split &&
      splitNote(
        split.music,
        sheetLabel(
          sections.find((section) => section.id === split.into)!,
          sections,
        ) ?? 'the new section',
      ),
    silencedNote(before.places, sections),
  ]
    .filter(Boolean)
    .join('. ');
}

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
      let done = '';
      let note = '';
      change((chart) => {
        const { sections } = chart.content;
        const target = sections.find((section) => section.id === id);
        if (!target) return;
        label = target.cue ? 'Cue' : (sheetLabel(target, sections) ?? 'Section');
        const before = { runs: sectionRuns(chart), places: scorePlaces(sections) };
        const left = action.type === 'merge' ? unplacedTempo(chart, id) : null;
        const music = action.type === 'split' ? splitMusic(chart, id, action.bars) : null;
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
            if (!mergeWithNext(chart, id)) return;
            next = id;
            done = `Merged the next section into ${label}`;
            break;
          case 'delete':
            if (removeSection(chart, id)) done = `Deleted ${label}`;
        }
        note = sideEffects(chart, before, left, music && next ? { music, into: next } : null);
      });
      const message = [done, note].filter(Boolean).join('. ');
      if (message)
        undoToastRef.current = showToast(message, { action: { label: 'Undo', onClick: onUndo } });
      return { next, note };
    },
    [change, duration, onUndo, showToast, undoToastRef],
  );
}
