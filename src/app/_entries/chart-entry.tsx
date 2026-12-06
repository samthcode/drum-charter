'use client';

import { DrumCharterApp, EditorViewLazy } from '@/components/app';
import { EditorView } from '@/components/chart-sheet';

EditorViewLazy.prime(EditorView);

export function ChartEntry({ hasMusicProviders }: { hasMusicProviders: boolean }) {
  return <DrumCharterApp hasMusicProviders={hasMusicProviders} />;
}
