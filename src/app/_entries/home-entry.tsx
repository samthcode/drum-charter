'use client';

import { DrumCharterApp, HomeViewLazy } from '@/components/app';
import { HomeView } from '@/components/home';

HomeViewLazy.prime(HomeView);

export function HomeEntry({ hasMusicProviders }: { hasMusicProviders: boolean }) {
  return <DrumCharterApp hasMusicProviders={hasMusicProviders} />;
}
