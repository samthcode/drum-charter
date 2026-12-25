'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ExternalLink, Pause, Play } from 'lucide-react';
import { durationLabel } from '@/lib/format';
import type { Chart, Song } from '@/lib/model-core';
import type { FollowTimeline } from '@/lib/play-follow';
import type { MediaSource, ReferencePlayer } from '@/lib/reference-media/player';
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

/** What the file says about itself. Each is an offer: nothing reaches the chart until pressed. */
function Findings({
  media,
  player,
  chart,
  timeline,
  onUseBpm,
}: {
  media: ReferenceMedia;
  player: ReferencePlayer | null;
  chart: Chart;
  timeline: FollowTimeline | null;
  onUseBpm?: (bpm: number) => void;
}) {
  const analysis = media.audio?.analysis;
  if (media.analysing)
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
  const { content } = chart;
  const offset = media.audio!.offset;
  const say = (bpm: number) =>
    tempoText({ bpm, meter: content.meter || '4/4', unit: content.tempoUnit });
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
  // The beat to call bar 1: the first one, unless the sound starts well before any beat does.
  const starts = [
    ...(tempo ? [{ label: 'first beat', time: tempo.firstBeat }] : []),
    { label: 'first sound', time: silence.start },
  ].filter(
    ({ time }, index, all) =>
      Math.abs(time - offset) > 0.05 &&
      all.findIndex((other) => Math.abs(other.time - time) < 0.1) === index,
  );
  const sections = mediaSections(timeline, offset, duration);
  return (
    <Group title="In this recording">
      <div className={styles.finding} data-wide={(onUseBpm && offers.length > 1) || undefined}>
        <span>
          Tempo
          <small>
            {!tempo
              ? 'No steady beat found'
              : matches
                ? 'Matches your chart'
                : tempo.confidence < SURE
                  ? `Perhaps ${say(main)}, but the beat isn’t clear`
                  : `Sounds like ${say(main)}`}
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
      {player && starts.length > 0 && (
        <div className={styles.finding} data-wide={starts.length > 1 || undefined}>
          <span>
            Start
            <small>Where bar 1 may be</small>
          </span>
          <div className={starts.length > 1 ? styles.pair : undefined}>
            {starts.map(({ label, time }) => (
              <button
                key={label}
                type="button"
                className={styles.action}
                title={`The ${label}`}
                onClick={() => media.setOffset(time, true)}
              >
                Set start to {preciseTime(time)}
              </button>
            ))}
          </div>
        </div>
      )}
      {player && changes.length > 0 && (
        <div className={styles.finding} data-wide>
          <span>
            Changes in energy
            <small>Often where a section starts. Press one to hear it.</small>
          </span>
          <div className={styles.moments}>
            {changes.map(({ time, change }) => (
              <button
                key={time}
                type="button"
                className={styles.action}
                aria-label={`${change > 0 ? 'Louder' : 'Quieter'} at ${durationLabel(time)}${
                  sections.length ? `, in ${sectionAt(sections, time)?.label ?? 'no section'}` : ''
                }`}
                onClick={() => player.seek(time)}
              >
                {durationLabel(time)} <span aria-hidden="true">{change > 0 ? '↑' : '↓'}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {silence.gaps.length > 0 && (
        <p className={styles.hint}>
          Silent at{' '}
          {silence.gaps
            .slice(0, 3)
            .map((gap) => durationLabel(gap.start))
            .join(', ')}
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
}: {
  media: ReferenceMedia;
  song: Song;
  chart: Chart;
  timeline: FollowTimeline | null;
  /** Gig mode: choose and control playback without mutating song, audio or chart data. */
  readOnly?: boolean;
  onUseBpm?: (bpm: number) => void;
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
