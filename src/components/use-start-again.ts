'use client';

import { useEffect, useRef } from 'react';
import { analyzeInWorker } from '@/lib/analyze-client';
import { applyAutoTimingToChart } from '@/lib/bar-detection';
import { applyRedetectedSections, clearAllCuts } from '@/lib/cut';
import { contentHash, contentSheetIds, sourceAnalysisKey, type Chart } from '@/lib/model-core';
import { redetectWithEdits } from '@/lib/sheet';
import { hasAnalysisBaseline } from '@/lib/slicing-state';
import type { StartAgainChoice } from '@/lib/start-again';
import { useToast } from './toast';
import { useWorkspaceActions } from './workspace';

/** The three ways to start a chart's sections again, for Chart and Cut alike. */
export function useStartAgain({
  chart,
  duration,
  change,
  onUndo,
  onError,
}: {
  chart: Chart | undefined;
  duration: number | null | undefined;
  /** Makes one undo step, and returns anything it had to say about scores left without bars. */
  change: (edit: (current: Chart) => void) => string;
  onUndo: () => void;
  onError: (message: string) => void;
}) {
  const { getLibrary } = useWorkspaceActions();
  const { showToast } = useToast();
  const undoRef = useRef(onUndo);
  useEffect(() => {
    undoRef.current = onUndo;
  });
  const say = (message: string) =>
    showToast(message, { action: { label: 'Undo', onClick: () => undoRef.current() } });

  function updateEstimates() {
    if (!chart) return;
    const next = structuredClone(chart);
    redetectWithEdits(next, duration);
    if (contentHash(next.content.sections) === contentHash(chart.content.sections)) {
      showToast('No changes to section labels or bar estimates');
      return;
    }
    const said = change((current) => redetectWithEdits(current, duration));
    say(['Updated estimates · kept your edits', said].filter(Boolean).join('. '));
  }

  /**
   * Finds sections in the lyrics. `first` is a chart's first detection, which keeps cues written
   * on the lyrics; otherwise this starts over. Returns whether the sections changed.
   */
  async function findSections({ first = false } = {}): Promise<boolean> {
    if (!chart) return false;
    const key = sourceAnalysisKey(chart.source);
    const before = JSON.stringify(chart.content);
    try {
      const sections = (await analyzeInWorker(chart.source)).filter(
        (section) => !section.candidate,
      );
      const latest = getLibrary().charts.find((item) => item.id === chart.id);
      if (
        !latest ||
        sourceAnalysisKey(latest.source) !== key ||
        JSON.stringify(latest.content) !== before
      ) {
        showToast('Chart changed. Try finding sections again.', { tone: 'notice' });
        return false;
      }
      change((current) => {
        applyRedetectedSections(current, sections, key, { keepCues: first });
        if (current.content.bpm != null)
          applyAutoTimingToChart(current, {
            duration,
            allowTempoAdjustment: current.content.bpmAuto === true,
          });
      });
      // Scores taken off the chart have a toast of their own, with its Undo.
      if (!first && !contentSheetIds(chart.content).length) say('Found sections again');
      onError('');
      return true;
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : 'Analysis failed.');
      return false;
    }
  }

  function clearSections() {
    if (!chart) return;
    change((current) => {
      clearAllCuts(current);
      current.view = 'chart';
      // Cleared on purpose, so opening the chart must not detect sections for it.
      if (!hasAnalysisBaseline(current))
        current.analysisBaseline = { sourceKey: sourceAnalysisKey(current.source), sections: [] };
    });
    if (!contentSheetIds(chart.content).length) say('Cleared all sections');
  }

  function startAgain(choice: StartAgainChoice) {
    if (choice === 'update') updateEstimates();
    else if (choice === 'find') void findSections();
    else clearSections();
  }

  return { startAgain, findSections };
}
