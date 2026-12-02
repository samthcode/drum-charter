import type { Metadata, Viewport } from 'next';
import { WorkspaceProvider } from '@/components/workspace';
import { PreferencesProvider } from '@/components/preferences';
import { AudioProvider } from '@/components/audio';
import { ToastProvider } from '@/components/toast';
import { Shell } from '@/components/shell';
import './globals.css';
import './workspace.css';
import './chrome.css';
import './preferences.css';

export const metadata: Metadata = {
  title: 'DrumCharter — Find your form',
  description:
    'An account-free drum-chart studio. Turn lyrics into editable song roadmaps, mark the changes, and build your next setlist.',
};
export const viewport: Viewport = {
  themeColor: '#08080c',
  colorScheme: 'dark',
  viewportFit: 'cover',
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <WorkspaceProvider>
          <PreferencesProvider>
            <ToastProvider>
              <AudioProvider>
                <Shell>{children}</Shell>
              </AudioProvider>
            </ToastProvider>
          </PreferencesProvider>
        </WorkspaceProvider>
      </body>
    </html>
  );
}
