'use client';

import { DrumCharterApp, SettingsViewLazy } from '@/components/app';
import { SettingsView } from '@/components/settings';

SettingsViewLazy.prime(SettingsView);

export function SettingsEntry({ hasMusicProviders }: { hasMusicProviders: boolean }) {
  return <DrumCharterApp hasMusicProviders={hasMusicProviders} />;
}
