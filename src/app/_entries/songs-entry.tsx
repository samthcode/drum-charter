'use client';

import { DrumCharterApp, SongsViewLazy } from '@/components/app';
import { SongsView } from '@/components/songs';

SongsViewLazy.prime(SongsView);

export function SongsEntry({ hasMusicProviders }: { hasMusicProviders: boolean }) {
  return <DrumCharterApp hasMusicProviders={hasMusicProviders} />;
}
