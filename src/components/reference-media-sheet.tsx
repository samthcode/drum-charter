'use client';

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { ExternalLink, Pause, Play, Scissors } from 'lucide-react';
import { durationLabel, pluralize } from '@/lib/format';
import { roleLabel, type Chart, type Song } from '@/lib/model-core';
import { isFollowSection, type FollowTimeline } from '@/lib/play-follow';
import type { DrumCue } from '@/lib/reference-media/analysis';
import type { MediaSource, ReferencePlayer } from '@/lib/reference-media/player';
import { planAudioBarFits } from '@/lib/reference-media/reconcile';
import { mediaSections, preciseTime, sectionAt } from '@/lib/reference-media/sync';
import { parseYouTube, youTubeSearches, youTubeWatchUrl } from '@/lib/reference-media/youtube';
import { lookedUpBpm } from '@/lib/song-tempo';
import { tempoText } from '@/lib/tempo-unit';
import { usePlayerState, type ReferenceMedia } from './use-reference-media';
import { ErrorMessage, PillSheet } from './ui';
import styles from './reference-media.module.css';

const AUDIO_TYPES = 'audio/*,.mp3,.m4a,.aac,.wav,.flac,.ogg,.opus,.aif,.aiff';
const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
/** Less sure than this, a tempo is offered with a word of warning. */
const SURE = 0.35;
const METER_SURE = 0.45;

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className={styles.group} aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {children}
    </section>
  );
}

/** Where bar 1 is in the recording, with Play beside it so it can be set by ear. */
function Sync({
  player,
  media,
  readOnly,
}: {
  player: ReferencePlayer;
  media: ReferenceMedia;
  readOnly?: boolean;
}) {
  const { offset, status } = usePlayerState(player);
  const time = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let frame = 0;
    const loop = () => {
      if (time.current) time.current.textContent = preciseTime(player.time(performance.now()));
      frame = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(frame);
  }, [player]);
  const running = status === 'playing' || status === 'waiting';
  return (
    <Group title={readOnly ? 'Playback' : 'Sync'}>
      <div className={styles.row}>
        <button
          type="button"
          className={styles.round}
          aria-label={running ? 'Pause the recording' : 'Play the recording'}
          disabled={status === 'error'}
          onClick={player.toggle}
        >
          {running ? (
            <Pause size={16} aria-hidden="true" />
          ) : (
            <Play size={16} fill="currentColor" aria-hidden="true" />
          )}
        </button>
        <span ref={time} className={styles.now} role="timer" aria-label="Place in the recording" />
        {!readOnly && (
          <button
            type="button"
            className={styles.action}
            disabled={status === 'error'}
            onClick={() => media.setOffset(player.time(performance.now()), true)}
          >
            Set bar 1 here
          </button>
        )}
      </div>
      {!readOnly && (
        <div className={styles.row}>
          <span className={styles.label}>
            Bar 1 at <output aria-label="Bar 1 is at">{preciseTime(offset)}</output>
          </span>
          <button
            type="button"
            className={styles.action}
            aria-label="Bar 1 a tenth of a second earlier"
            onClick={() => media.setOffset(offset - 0.1)}
          >
            −0.1s
          </button>
          <button
            type="button"
            className={styles.action}
            aria-label="Bar 1 a tenth of a second later"
            onClick={() => media.setOffset(offset + 0.1)}
          >
            +0.1s
          </button>
        </div>
      )}
    </Group>
  );
}

function cueGlyph(kind: DrumCue['kind']) {
  if (kind === 'lift') return '↑';
  if (kind === 'drop') return '↓';
  if (kind === 'stop') return 'Stop';
  return 'Fill';
}

/** What the file says about itself. Each is an offer: nothing reaches the chart until pressed. */
function Findings({
  media,
  player,
  chart,
  timeline,
  onUseBpm,
  onUseMeter,
  onBuildSections,
  onFitBarCounts,
}: {
  media: ReferenceMedia;
  player: ReferencePlayer | null;
  chart: Chart;
  timeline: FollowTimeline | null;
  onUseBpm?: (bpm: number) => void;
  onUseMeter?: (meter: string) => void;
  onBuildSections?: () => void;
  onFitBarCounts?: () => void;
}) {
  const analysis = media.audio?.analysis;
  const audioOffset = media.audio?.offset ?? 0;
  const barFits = useMemo(
    () => (analysis ? planAudioBarFits(chart, analysis, audioOffset) : []),
    [analysis, audioOffset, chart],
  );
  if (media.analysing && !analysis)
    return (
      <Group title="In this recording">
        <p className={styles.hint} role="status">
          Analysing on this device…
        </p>
      </Group>
    );
  if (!analysis)
    return media.analysisProblem ? (
      <Group title="In this recording">
        <p className={styles.hint} role="status">
          {media.analysisProblem}
        </p>
      </Group>
    ) : null;

  const { tempo, silence, changes, duration } = analysis;
  const audioSections = analysis.sections ?? [];
  const cues: DrumCue[] =
    analysis.cues && analysis.cues.length > 0
      ? analysis.cues
      : changes.map(({ time, change }) => ({
          time,
          kind: change >= 0 ? 'lift' : 'drop',
          strength: Math.abs(change),
          label: change >= 0 ? 'Energy lift' : 'Energy drop',
        }));

  const { content } = chart;
  const offset = media.audio!.offset;
  const chartMeter = content.meter || '4/4';
  const say = (bpm: number) => tempoText({ bpm, meter: chartMeter, unit: content.tempoUnit });
  const readings = tempo
    ? [tempo.bpm, tempo.alternative]
        .filter((bpm) => bpm !== null)
        .map((bpm) => lookedUpBpm(content, bpm))
    : [];
  const matches = content.bpm !== null && readings.includes(content.bpm);
  // The other reading is named by how it stands to this one.
  const main = matches ? content.bpm! : readings[0];
  const offers = readings
    .filter((bpm, index) => bpm !== content.bpm && readings.indexOf(bpm) === index)
    .map((bpm) => ({
      bpm,
      label:
        bpm === main ? `Use ${say(bpm)}` : `${bpm < main ? 'Half' : 'Double'} time · ${say(bpm)}`,
    }));

  const stabilityNote =
    tempo?.stability === 'variable'
      ? ' · tempo changes'
      : tempo?.stability === 'drifting'
        ? ' · drifts slightly'
        : '';

  const detectedMeter = tempo?.meter && tempo.meter.confidence >= METER_SURE ? tempo.meter : null;
  const meterMatches = detectedMeter !== null && detectedMeter.meter === chartMeter;

  // The beat to call bar 1: the first one, unless the sound starts well before any beat does.
  const starts = [
    ...(tempo ? [{ kind: 'bar1' as const, label: 'first beat', time: tempo.firstBeat }] : []),
    { kind: 'sound' as const, label: 'first sound', time: silence.start },
  ].filter(
    ({ time }, index, all) =>
      Math.abs(time - offset) > 0.05 &&
      all.findIndex((other) => Math.abs(other.time - time) < 0.1) === index,
  );
  const bar1AlreadySet = Boolean(tempo && Math.abs(offset - tempo.firstBeat) <= 0.05);
  const pickupHint = tempo?.pickup
    ? bar1AlreadySet
      ? `Bar 1 is set after the ${tempo.pickup.beats}\u2011beat ${tempo.pickup.kind === 'count-in' ? 'count-in' : 'pick-up'}`
      : tempo.pickup.kind === 'count-in'
        ? `${tempo.pickup.beats}\u2011beat count-in before bar 1`
        : `${tempo.pickup.beats}\u2011beat pick-up before bar 1`
    : 'Where bar 1 may be';
  const startButtonLabel = (item: (typeof starts)[number]) => {
    if (starts.length === 1 && !bar1AlreadySet) return `Set start to ${preciseTime(item.time)}`;
    return item.kind === 'bar1'
      ? `Bar 1 · ${preciseTime(item.time)}`
      : `First sound · ${preciseTime(item.time)}`;
  };

  const sections = mediaSections(timeline, offset, duration);
  const hasChartSections = content.sections.some(isFollowSection);

  return (
    <Group title="In this recording">
      <div className={styles.finding} data-wide={(onUseBpm && offers.length > 1) || undefined}>
        <span>
          Tempo
          <small>
            {!tempo
              ? 'No steady beat found'
              : matches
                ? `Matches your chart${stabilityNote}`
                : tempo.confidence < SURE
                  ? `Perhaps ${say(main)}, but the beat isn’t clear`
                  : `Sounds like ${say(main)}${stabilityNote}`}
          </small>
        </span>
        {onUseBpm && offers.length > 0 && (
          <div className={offers.length > 1 ? styles.pair : undefined}>
            {offers.map(({ bpm, label }) => (
              <button
                key={bpm}
                type="button"
                className={styles.action}
                onClick={() => onUseBpm(bpm)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {player && tempo?.changes && tempo.changes.length > 0 && (
        <div className={styles.finding} data-wide>
          <span>
            Tempo shifts
            <small>Press one to hear where the speed changes.</small>
          </span>
          <div className={styles.moments}>
            {tempo.changes.map((shift) => (
              <button
                key={shift.time}
                type="button"
                className={styles.action}
                aria-label={`Tempo shifts to around ${shift.bpm} BPM at ${durationLabel(shift.time)}`}
                onClick={() => player.seek(shift.time)}
              >
                {durationLabel(shift.time)} <span className={styles.cueTag}>~{shift.bpm} BPM</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {detectedMeter && onUseMeter && (!meterMatches || detectedMeter.meter !== '4/4') && (
        <div className={styles.finding}>
          <span>
            Metre
            <small>
              {meterMatches ? `Matches ${chartMeter}` : `Sounds like ${detectedMeter.meter}`}
            </small>
          </span>
          {!meterMatches && (
            <button
              type="button"
              className={styles.action}
              onClick={() => onUseMeter(detectedMeter.meter)}
            >
              Use {detectedMeter.meter}
            </button>
          )}
        </div>
      )}

      {player && starts.length > 0 && (
        <div className={styles.finding} data-wide={starts.length > 1 || undefined}>
          <span>
            Start
            <small>{pickupHint}</small>
          </span>
          <div className={starts.length > 1 ? styles.pair : undefined}>
            {starts.map((item) => (
              <button
                key={item.label}
                type="button"
                className={styles.action}
                title={`The ${item.label}`}
                onClick={() => media.setOffset(item.time, true)}
              >
                {startButtonLabel(item)}
              </button>
            ))}
          </div>
        </div>
      )}

      {audioSections.length > 0 && (
        <div className={styles.finding} data-wide>
          <span>
            Sections
            <small>Suggested from repeating structure and dynamics. Press one to hear it.</small>
          </span>
          <div className={styles.sectionsList}>
            {audioSections.map((sec) => {
              const name = sec.role === 'unknown' ? 'Section' : roleLabel(sec.role);
              return (
                <button
                  key={sec.id}
                  type="button"
                  className={styles.sectionChip}
                  disabled={!player}
                  title={`${sec.reason} · ${sec.drumDensity}`}
                  aria-label={`${name}${sec.bars ? `, ${pluralize(sec.bars, 'bar')}` : ''}, at ${durationLabel(sec.start)}, ${sec.drumDensity} drums`}
                  onClick={() => player?.seek(sec.start)}
                >
                  <span className={styles.sectionDot} data-role={sec.role} aria-hidden="true" />
                  <span>{name}</span>
                  {sec.bars !== null && <small>{sec.bars}b</small>}
                </button>
              );
            })}
          </div>
          <div className={styles.pair}>
            {!hasChartSections && onBuildSections && (
              <button
                type="button"
                className={`${styles.action} ${styles.actionPrimary}`}
                onClick={onBuildSections}
              >
                Build sections from audio
              </button>
            )}
            {hasChartSections && barFits.length > 0 && onFitBarCounts && (
              <button type="button" className={styles.action} onClick={onFitBarCounts}>
                Fit {pluralize(barFits.length, 'bar count')} to audio
              </button>
            )}
            <button type="button" className={styles.action} onClick={media.openSplitMode}>
              <Scissors size={13} aria-hidden="true" />
              Tap to split
            </button>
          </div>
        </div>
      )}

      {!audioSections.length && !media.analysingDeep && (
        <div className={styles.finding}>
          <span>
            Split by ear
            <small>Tap along on the waveform to mark section boundaries.</small>
          </span>
          <button type="button" className={styles.action} onClick={media.openSplitMode}>
            <Scissors size={13} aria-hidden="true" />
            Tap to split
          </button>
        </div>
      )}

      {player && cues.length > 0 && (
        <div className={styles.finding} data-wide>
          <span>
            Drummer cues
            <small>Energy shifts, stops and fills. Press one to hear it.</small>
          </span>
          <div className={styles.moments}>
            {cues.map((cue) => (
              <button
                key={`${cue.kind}-${cue.time}`}
                type="button"
                className={styles.action}
                aria-label={`${cue.label} at ${durationLabel(cue.time)}${
                  sections.length
                    ? `, in ${sectionAt(sections, cue.time)?.label ?? 'no section'}`
                    : ''
                }`}
                onClick={() => player.seek(cue.time)}
              >
                {durationLabel(cue.time)}{' '}
                <span className={styles.cueTag} aria-hidden="true">
                  {cueGlyph(cue.kind)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {media.analysingDeep && (
        <p className={styles.hint} role="status">
          Mapping sections and drummer cues…
        </p>
      )}
    </Group>
  );
}

export function ReferenceMediaSheet({
  media,
  song,
  chart,
  timeline,
  readOnly,
  onUseBpm,
  onUseMeter,
  onBuildSections,
  onFitBarCounts,
}: {
  media: ReferenceMedia;
  song: Song;
  chart: Chart;
  timeline: FollowTimeline | null;
  /** Gig mode: choose and control playback without mutating song, audio or chart data. */
  readOnly?: boolean;
  onUseBpm?: (bpm: number) => void;
  onUseMeter?: (meter: string) => void;
  onBuildSections?: () => void;
  onFitBarCounts?: () => void;
}) {
  const { session, audio, youtubeId, adding } = media;
  const picker = useRef<HTMLInputElement>(null);
  const linkId = useId();
  const errorId = useId();
  const [link, setLink] = useState('');
  const [linkError, setLinkError] = useState('');
  const [fileError, setFileError] = useState('');
  // One on its way out is as good as hidden.
  const shown = session?.leaving ? null : (session?.source ?? null);
  // Whether it opened beside a video, where it then stays under the finger.
  const [beside] = useState(shown === 'youtube');
  const sources = [
    ...(audio ? [{ source: 'audio' as MediaSource, label: 'Local audio' }] : []),
    ...(youtubeId ? [{ source: 'youtube' as MediaSource, label: 'YouTube' }] : []),
  ];

  function addLink() {
    const reference = parseYouTube(link);
    if (!reference) {
      setLinkError('Paste a link to a YouTube video, or its 11-character ID.');
      return;
    }
    setLink('');
    setLinkError('');
    media.addYouTube(reference);
  }

  return (
    <PillSheet
      title="Reference audio & video"
      subtitle="Play a recording with the chart, and follow along"
      ariaLabel="Reference audio & video"
      size={readOnly ? 'compact' : 'tall'}
      className={beside ? styles.placedBeside : styles.placed}
      onClose={media.closeSheet}
      footer={
        media.notice && (
          <div className={styles.notice} role="status">
            <span>{media.notice.text}</span>
            {media.notice.undo && (
              <button type="button" onClick={media.undoNotice}>
                Undo
              </button>
            )}
          </div>
        )
      }
    >
      <div className={styles.sheet}>
        {sources.length > 0 && (
          <Group title="With the chart">
            <div className={styles.choice}>
              {sources.map(({ source, label }) => (
                <button
                  key={source}
                  type="button"
                  aria-pressed={shown === source}
                  onClick={() => media.show(source)}
                >
                  {label}
                </button>
              ))}
              <button type="button" aria-pressed={!shown} onClick={media.hide}>
                Hidden
              </button>
            </div>
          </Group>
        )}
        {session && (
          <Sync key={session.source} player={session.player} media={media} readOnly={readOnly} />
        )}
        {!readOnly && audio && (session?.source === 'audio' || !session) && (
          <Findings
            media={media}
            player={session?.source === 'audio' ? session.player : null}
            chart={chart}
            timeline={timeline}
            onUseBpm={onUseBpm}
            onUseMeter={onUseMeter}
            onBuildSections={onBuildSections}
            onFitBarCounts={onFitBarCounts}
          />
        )}
        {!readOnly && (
          <>
            <Group title="Local audio">
              {audio && (
                <div className={styles.finding}>
                  <span className={styles.name}>
                    <span>{audio.name}</span>
                    <small>
                      {[audio.duration ? durationLabel(audio.duration) : '', megabytes(audio.size)]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </span>
                  <button
                    type="button"
                    className={styles.action}
                    onClick={() => void media.removeFile()}
                  >
                    Remove
                  </button>
                </div>
              )}
              <input
                ref={picker}
                type="file"
                accept={AUDIO_TYPES}
                hidden
                aria-label="Audio file"
                onChange={async (event) => {
                  const input = event.currentTarget;
                  const file = input.files?.[0];
                  if (!file) return;
                  setFileError('');
                  const problem = await media.addFile(file);
                  // So the same file can be chosen again.
                  input.value = '';
                  setFileError(problem);
                }}
              />
              <button
                type="button"
                className={styles.wide}
                disabled={adding}
                onClick={() => picker.current?.click()}
              >
                {adding ? 'Opening…' : audio ? 'Choose another file' : 'Choose an audio file'}
              </button>
              <ErrorMessage>{fileError}</ErrorMessage>
              <p className={styles.hint}>
                {media.temporary
                  ? 'There was no room to keep this file. It’s here until you close the page.'
                  : 'Stays on this device. It isn’t uploaded, shared or put in backups.'}
              </p>
            </Group>
            <Group title="YouTube">
              {youtubeId && (
                <div className={styles.finding}>
                  <a
                    className={styles.name}
                    href={youTubeWatchUrl(youtubeId)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <span>
                      Linked video <ExternalLink size={12} aria-hidden="true" />
                    </span>
                    <small>youtu.be/{youtubeId}</small>
                  </a>
                  <button type="button" className={styles.action} onClick={media.unlinkYouTube}>
                    Unlink
                  </button>
                </div>
              )}
              <form
                className={styles.row}
                onSubmit={(event) => {
                  event.preventDefault();
                  addLink();
                }}
              >
                <label className="sr-only" htmlFor={linkId}>
                  YouTube link
                </label>
                <input
                  id={linkId}
                  value={link}
                  inputMode="url"
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder={youtubeId ? 'Paste another link' : 'Paste a YouTube link'}
                  aria-invalid={linkError ? true : undefined}
                  aria-describedby={linkError ? errorId : undefined}
                  onChange={(event) => {
                    setLink(event.target.value);
                    setLinkError('');
                  }}
                />
                <button type="submit" className={styles.action} disabled={!link.trim()}>
                  Add
                </button>
              </form>
              <div id={errorId}>
                <ErrorMessage>{linkError}</ErrorMessage>
              </div>
              <div className={styles.searches}>
                {youTubeSearches(song).map(({ label, url }) => (
                  <a key={label} href={url} target="_blank" rel="noreferrer">
                    {label}
                    <ExternalLink size={12} aria-hidden="true" />
                  </a>
                ))}
              </div>
              <p className={styles.hint}>
                Nothing is loaded from YouTube until you show a video. Then YouTube can see that
                you’re watching it.
              </p>
            </Group>
          </>
        )}
      </div>
    </PillSheet>
  );
}
