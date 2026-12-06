import { ChartEntry } from '../../../_entries/chart-entry';
import { musicProvidersConfigured } from '@/lib/server/music';

export const revalidate = 3600;

export default function ChartPage() {
  return <ChartEntry hasMusicProviders={musicProvidersConfigured()} />;
}
