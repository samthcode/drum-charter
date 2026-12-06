import { SetlistsEntry } from '../_entries/setlists-entry';
import { musicProvidersConfigured } from '@/lib/server/music';

export const revalidate = 3600;

export default function SetlistsPage() {
  return <SetlistsEntry hasMusicProviders={musicProvidersConfigured()} />;
}
