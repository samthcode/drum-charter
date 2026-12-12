'use client';

import { DrumCharterApp, SheetMusicViewLazy } from '@/components/app';
import { SheetMusicView } from '@/components/sheet-music-page';

SheetMusicViewLazy.prime(SheetMusicView);

export function SheetMusicEntry({ hasMusicProviders }: { hasMusicProviders: boolean }) {
  return <DrumCharterApp hasMusicProviders={hasMusicProviders} />;
}
