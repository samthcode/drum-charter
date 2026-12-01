import { connection } from 'next/server';
import { DrumCharterApp } from '@/components/app';
import { musicProvidersConfigured } from '@/lib/server/music';

export default async function Page() {
  await connection();
  return <DrumCharterApp hasMusicProviders={musicProvidersConfigured()} />;
}
