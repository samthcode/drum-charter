import type { Strip } from '@/lib/playback/settings';
import { MixerSheet } from './mixer';
import type { ChartMixer } from './use-chart-mixer';
import type { usePlayGrooves } from './use-play-grooves';

/** The mixer for a chart: its recording, the click and the scores it plays. */
export function ChartMixerSheet({
  mixer,
  grooves,
  song,
  playing,
  onPlay,
  onWake,
  onClose,
}: {
  mixer: ChartMixer;
  grooves: ReturnType<typeof usePlayGrooves>;
  song: string;
  playing: boolean;
  onPlay?: () => void;
  /** Something may be about to sound that has not yet. Called inside the tap. */
  onWake: () => void;
  onClose: () => void;
}) {
  const { recording, fixed, parts } = mixer;
  const strips: Strip[] = [
    ...(recording ? (['recording'] as const) : []),
    'click',
    ...(parts.length ? (['drums', ...parts] as const) : []),
  ];
  const note = fixed.length
    ? 'This device can mute this recording but not turn it down.'
    : !parts.length
      ? 'Drums join in when a score in this chart is set to Once or Loop.'
      : recording
        ? 'Click and Drums start muted when you play along with a recording.'
        : undefined;
  return (
    <MixerSheet
      about={song}
      control={mixer.control}
      strips={strips}
      muted={mixer.muted}
      solo={mixer.solo}
      fixed={fixed}
      onMute={(strip, on) => {
        if (!on) onWake();
        mixer.mute(strip, on);
      }}
      onSolo={(strip) => {
        onWake();
        mixer.toggleSolo(strip);
      }}
      playing={playing}
      meters={{
        read: (strip) => (strip === 'recording' ? mixer.recordingLevel() : grooves.meter(strip)),
        close: grooves.unmeter,
      }}
      note={note}
      onWake={onWake}
      onPlay={onPlay}
      onClose={onClose}
    />
  );
}
