'use client';

import { DrumCharterApp, SetlistViewLazy } from '@/components/app';
import { SetlistView } from '@/components/setlist-detail';

SetlistViewLazy.prime(SetlistView);

export function SetlistEntry({ hasMusicProviders }: { hasMusicProviders: boolean }) {
  return <DrumCharterApp hasMusicProviders={hasMusicProviders} />;
}
