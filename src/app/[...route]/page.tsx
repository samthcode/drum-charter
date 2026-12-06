import { DrumCharterApp } from '@/components/app';
import { musicProvidersConfigured } from '@/lib/server/music';

export const revalidate = 3600;

export default function FallbackRoutePage() {
  return <DrumCharterApp hasMusicProviders={musicProvidersConfigured()} />;
}
