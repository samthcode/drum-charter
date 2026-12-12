'use client';

import { useId, useState } from 'react';
import { scoreMatches, scoreMeta, scoreName, type DrumSheet } from '@/lib/drums';
import { Button } from './ui';

const BATCH = 16;

/** Search the whole collection, but only engrave the first batch until requested. */
export function useScoreList(sheets: DrumSheet[], query: string) {
  const [page, setPage] = useState({ query, limit: BATCH });
  const matches = sheets.filter((sheet) => scoreMatches(sheet, query));
  const limit = page.query === query ? page.limit : BATCH;
  const more = matches.length > limit && (
    <Button onClick={() => setPage({ query, limit: limit + BATCH })}>
      Show more scores · {limit} of {matches.length}
    </Button>
  );
  return { visible: matches.slice(0, limit), total: matches.length, more };
}

/** Variations can have exactly the same name and metre. Give each its
 * own spoken ordinal and connect controls to the actual rhythmic description. */
export function useScoreLabels(sheets: DrumSheet[]) {
  const id = useId();
  const names = new Map<string, number>();
  for (const sheet of sheets) names.set(scoreName(sheet), (names.get(scoreName(sheet)) ?? 0) + 1);
  return {
    description: (index: number) => `${id}-score-${index}`,
    label: (sheet: DrumSheet, index: number, detail = scoreMeta(sheet)) =>
      `${scoreName(sheet)} ${detail}` +
      ((names.get(scoreName(sheet)) ?? 0) > 1 ? ' · score ' + (index + 1) : ''),
  };
}
