import { SheetMusicEntry } from '../_entries/sheet-music-entry';
import { musicProvidersConfigured } from '@/lib/server/music';

export const revalidate = 3600;

export default function SheetMusicPage() {
  return <SheetMusicEntry hasMusicProviders={musicProvidersConfigured()} />;
}
