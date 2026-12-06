import { HomeEntry } from './_entries/home-entry';
import { musicProvidersConfigured } from '@/lib/server/music';

export const revalidate = 3600;

export default function HomePage() {
  return <HomeEntry hasMusicProviders={musicProvidersConfigured()} />;
}
