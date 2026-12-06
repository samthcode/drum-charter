import { SetlistEntry } from '../../_entries/setlist-entry';
import { musicProvidersConfigured } from '@/lib/server/music';

export const revalidate = 3600;

export default function SetlistPage() {
  return <SetlistEntry hasMusicProviders={musicProvidersConfigured()} />;
}
