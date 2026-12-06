import { SettingsEntry } from '../_entries/settings-entry';
import { musicProvidersConfigured } from '@/lib/server/music';

export const revalidate = 3600;

export default function SettingsPage() {
  return <SettingsEntry hasMusicProviders={musicProvidersConfigured()} />;
}
