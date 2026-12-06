'use client';

import { DrumCharterApp, SetlistsViewLazy } from '@/components/app';
import { SetlistsView } from '@/components/setlists';

SetlistsViewLazy.prime(SetlistsView);

export function SetlistsEntry({ hasMusicProviders }: { hasMusicProviders: boolean }) {
  return <DrumCharterApp hasMusicProviders={hasMusicProviders} />;
}
