import type { Metadata } from 'next';
import { WorkspaceProvider } from '@/components/workspace';
import { AudioProvider } from '@/components/audio';
import { Shell } from '@/components/shell';
import './globals.css';
import './workspace.css';
import './chrome.css';

export const metadata: Metadata = {
  title: 'DrumCharter — Find your form',
  description:
    'An account-free drum-chart studio. Turn lyrics into editable song roadmaps, mark the changes, and build your next setlist.',
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <WorkspaceProvider>
          <AudioProvider>
            <Shell>{children}</Shell>
          </AudioProvider>
        </WorkspaceProvider>
      </body>
    </html>
  );
}
