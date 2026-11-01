'use client';

import { useEffect, useState } from 'react';
import { nameInWorker } from '@/lib/analyze-client';
import { partitionHash, type Section } from '@/lib/model';
import type { RoleSuggestion } from '@/lib/sectioning';

/** Naming is read-only and follows the partition/types, not keystrokes in musical details. */
export function useAutomaticTypeSuggestions(sections: Section[]) {
  const input = JSON.stringify(
    sections.map((section) => ({
      ...section,
      locked: section.role === 'unknown' ? false : section.locked,
      bars: null,
      bpm: null,
      meter: '',
      pickup: '',
      notes: '',
      changes: [],
      cueIds: [],
      lyricMode: 'inherit',
      boundaryLocked: false,
    })),
  );
  const eligible = sections.some(
    (section) => !section.candidate && section.role === 'unknown' && section.lines.length,
  );
  const [result, setResult] = useState<{
    input: string;
    hash: string;
    items: RoleSuggestion[];
    error: string;
  } | null>(null);
  useEffect(() => {
    if (!eligible) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      const snapshot = JSON.parse(input) as Section[];
      const hash = partitionHash(snapshot);
      void nameInWorker(snapshot, abort.signal)
        .then((items) => {
          if (!abort.signal.aborted)
            setResult({
              input,
              hash,
              items: items.filter(
                (item) =>
                  item.role !== 'unknown' &&
                  snapshot.some(
                    (s) => s.id === item.sectionId && s.role === 'unknown' && !s.candidate,
                  ),
              ),
              error: '',
            });
        })
        .catch((error) => {
          if (!abort.signal.aborted)
            setResult({
              input,
              hash,
              items: [],
              error:
                error instanceof Error
                  ? error.message
                  : 'Type suggestions are unavailable. Choose types yourself.',
            });
        });
    }, 120);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [input, eligible]);
  const current = eligible && result?.input === input ? result : null;
  return {
    suggestions: current ? { hash: current.hash, items: current.items } : null,
    pending: eligible && !current,
    error: current?.error ?? '',
    eligible,
  };
}
