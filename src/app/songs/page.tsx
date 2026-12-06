import { SongsEntry } from '../_entries/songs-entry';
import { musicProvidersConfigured } from '@/lib/server/music';

export const revalidate = 3600;

export default function SongsPage() {
  return <SongsEntry hasMusicProviders={musicProvidersConfigured()} />;
}
