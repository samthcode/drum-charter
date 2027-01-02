'use client';

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  AudioLines,
  ChevronDown,
  Crosshair,
  ExternalLink,
  Pause,
  Play,
  Scissors,
  Youtube,
} from 'lucide-react';
import { durationLabel } from '@/lib/format';
import type { Chart, Song } from '@/lib/model-core';
import type { FollowTimeline } from '@/lib/play-follow';
import { beatName } from '@/lib/reference-media/anchor';
import type { DrumCue } from '@/lib/reference-media/analysis';
import type { MediaSource, ReferencePlayer } from '@/lib/reference-media/player';
import { beatRuler } from '@/lib/reference-media/ruler';
import { mediaSections, preciseTime, sectionAt } from '@/lib/reference-media/sync';
import { parseYouTube, youTubeSearches, youTubeWatchUrl } from '@/lib/reference-media/youtube';
import { lookedUpBpm } from '@/lib/song-tempo';
import { tempoText } from '@/lib/tempo-unit';
import { usePlayerState, type ReferenceMedia } from './use-reference-media';
import { ReferenceBeatRuler } from './reference-beat-ruler';
import { PillActionGroup, PillHeroButton } from './pill-dock';
import { ErrorMessage, PillSheet } from './ui';
import styles from './reference-media.module.css';

const AUDIO_TYPES = 'audio/*,.mp3,.m4a,.aac,.wav,.flac,.ogg,.opus,.aif,.aiff';
const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
/** Less sure than this, a tempo is offered with a word of warning. */
const SURE = 0.35;
const METER_SURE = 0.45;
const NUDGES = [
  { by: -0.1, label: '−0.1s', words: 'a tenth of a second earlier' },
  { by: -0.01, label: '−0.01s', words: 'a hundredth of a second earlier' },
  { by: 0.01, label: '+0.01s', words: 'a hundredth of a second later' },
  { by: 0.1, label: '+0.1s', words: 'a tenth of a second later' },
];

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className={styles.group} aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {children}
    </section>
  );
}

/** One readout for the saved sync. Fine adjustments stay out of the way until requested. */
function Sync({
  player,
  media,
  timeline,
  readOnly,
  onUnsilence,
}: {
  player: ReferencePlayer;
  media: ReferenceMedia;
  timeline: FollowTimeline | null;
  readOnly?: boolean;
  onUnsilence?: () => void;
}) {
  const { offset, status, duration } = usePlayerState(player);
  const { anchor } = media;
  const time = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      if (time.current) time.current.textContent = preciseTime(player.time(performance.now()), 1);
      if (player.running()) frame = requestAnimationFrame(update);
    };
    const stop = player.subscribe(update);
    update();
    return () => {
      stop();
      cancelAnimationFrame(frame);
    };
  }, [player]);
  const name = beatName(timeline, anchor);
  const known = name[0].toUpperCase() + name.slice(1);
  const place = anchor ? known.slice(known.lastIndexOf(' bar ')) : known;
  const running = status === 'playing' || status === 'waiting';
  const stamp = (t: number) => preciseTime(t, Math.round(t * 1000) % 10 ? 3 : 2);
  return (
    <div className={styles.summary}>
      <div className={styles.row}>
        <button
          type="button"
          className={styles.round}
          aria-label={running ? 'Pause the recording' : 'Play the recording'}
          disabled={status === 'error'}
          onClick={player.toggle}
        >
          {running ? (
            <Pause size={16} fill="currentColor" />
          ) : (
            <Play size={16} fill="currentColor" />
          )}
        </button>
        <span className={styles.now}>
          <span ref={time} role="timer" aria-label="Place in the recording" />
          {duration > 0 && <small> / {durationLabel(duration)}</small>}
        </span>
        {!readOnly && (
          <button
            type="button"
            className={styles.quiet}
            onClick={() => media.findBeat(anchor, true)}
            disabled={status === 'error'}
          >
            Fine-tune
          </button>
        )}
      </div>
      {onUnsilence && (
        <div className={styles.row}>
          <span className={styles.hint}>Muted in the mixer</span>
          <button type="button" className={styles.quiet} onClick={onUnsilence}>
            Unmute
          </button>
        </div>
      )}
      {!readOnly && (
        <details className={styles.adjust}>
          <summary>
            <span className={styles.known}>
              <span>
                <span>{known.slice(0, known.length - place.length)}</span>
                <span>
                  {place} is at{' '}
                  <output aria-label={`${known} is at`}>{stamp(anchor?.time ?? offset)}</output>
                </span>
              </span>
              {anchor && <small>so bar 1 is at {stamp(offset)}</small>}
            </span>
            <span className={styles.adjustLabel}>
              Nudge <ChevronDown size={14} />
            </span>
          </summary>
          <div className={styles.nudges} role="group" aria-label={`Move ${name}`}>
            {NUDGES.map(({ by, label, words }) => (
              <button
                key={by}
                type="button"
                className={styles.action}
                aria-label={`${known} ${words}`}
                onClick={() => media.nudge(by)}
              >
                {label}
              </button>
            ))}
          </div>
        </details>
      )}
    </div>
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
}: {
  media: ReferenceMedia;
  player: ReferencePlayer | null;
  chart: Chart;
  timeline: FollowTimeline | null;
  onUseBpm?: (bpm: number) => void;
  onUseMeter?: (meter: string) => void;
}) {
  const analysis = media.audio?.analysis;
  if (media.analysing && !analysis)
    return (
      <Group title="Audio analysis">
        <p className={styles.hint} role="status">
          Analysing on this device…
        </p>
      </Group>
    );
  if (!analysis)
    return media.analysisProblem ? (
      <Group title="Audio analysis">
        <p className={styles.hint} role="status">
          {media.analysisProblem}
        </p>
      </Group>
    ) : null;

  const { tempo, silence, changes, duration } = analysis;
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
    : '';
  const startButtonLabel = (item: (typeof starts)[number]) => {
    if (starts.length === 1 && !bar1AlreadySet) return `Set start to ${preciseTime(item.time, 2)}`;
    return item.kind === 'bar1'
      ? `Bar 1 · ${preciseTime(item.time, 2)}`
      : `First sound · ${preciseTime(item.time, 2)}`;
  };

  const sections = mediaSections(timeline, offset, duration);

  return (
    <Group title="Audio analysis">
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
          <span>Tempo shifts</span>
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
            {tempo?.pickup ? 'Start' : 'Suggested start'}
            {tempo?.pickup && <small>{pickupHint}</small>}
          </span>
          <div className={starts.length > 1 ? styles.pair : undefined}>
            {starts.map((item) => (
              <button
                key={item.label}
                type="button"
                className={styles.action}
                title={`The ${item.label}`}
                onClick={() => media.setBeat(null, item.time)}
              >
                {startButtonLabel(item)}
              </button>
            ))}
          </div>
        </div>
      )}

      {!player && (
        <button type="button" className={styles.quiet} onClick={media.openSplitMode}>
          <Scissors size={15} /> Tap to split
        </button>
      )}

      {player && cues.length > 0 && (
        <details className={styles.adjust}>
          <summary>
            Drummer cues <ChevronDown size={15} />
          </summary>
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
        </details>
      )}

      {media.analysingDeep && (
        <p className={styles.hint} role="status">
          Finding metre, beats and drummer cues…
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
  onUnsilence,
  onUseBpm,
  onUseMeter,
}: {
  media: ReferenceMedia;
  song: Song;
  chart: Chart;
  timeline: FollowTimeline | null;
  /** Gig mode: choose and control playback without mutating song, audio or chart data. */
  readOnly?: boolean;
  /** Given while the mixer has the recording out. */
  onUnsilence?: () => void;
  onUseBpm?: (bpm: number) => void;
  onUseMeter?: (meter: string) => void;
}) {
  const { session, audio, youtubeId, adding } = media;
  const ruler = useMemo(() => beatRuler(timeline), [timeline]);
  const roles = useMemo(
    () => new Map(chart.content.sections.map((part) => [part.id, part.role])),
    [chart.content.sections],
  );
  const [picking, setPicking] = useState(
    Boolean(media.alignment?.beat && !media.alignment.fineTune),
  );
  const [index, setIndex] = useState(() => ruler?.indexOf(media.alignment?.beat ?? null) ?? 0);
  const choosing = picking && ruler && session && !readOnly;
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
      title={choosing ? 'Choose a beat' : 'Reference audio & video'}
      morphKey={choosing ? 'beat' : 'settings'}
      closeLabel={choosing ? 'Back to reference settings' : undefined}
      onBeforeDismiss={() => {
        if (!choosing) return true;
        if (media.alignment) media.finishAlignment(false);
        setPicking(false);
        return false;
      }}
      actions={
        choosing ? (
          <PillActionGroup transitionKey="choosing">
            <PillHeroButton
              icon={<ArrowRight size={14} />}
              onClick={() => media.findBeat(ruler.at(index).beat)}
            >
              {shown === 'audio' ? 'Find in waveform' : 'Find in video'}
            </PillHeroButton>
          </PillActionGroup>
        ) : !readOnly && session && shown ? (
          <PillActionGroup transitionKey={audio && shown === 'audio' ? 'audio-split' : 'sync'}>
            {audio && shown === 'audio' && (
              <PillHeroButton
                kind="secondary"
                icon={<Scissors size={14} />}
                onClick={media.openSplitMode}
              >
                Tap to split
              </PillHeroButton>
            )}
            <PillHeroButton
              icon={<Crosshair size={15} />}
              onClick={() => {
                session.player.pause();
                if (ruler) {
                  setIndex(0);
                  setPicking(true);
                } else media.findBeat(null);
              }}
            >
              {ruler ? 'Sync to beat' : 'Set bar 1'}
            </PillHeroButton>
          </PillActionGroup>
        ) : undefined
      }
      initialFocus={choosing ? '[role="slider"]' : undefined}
      ariaLabel="Reference audio & video"
      size={readOnly || choosing || !audio ? 'compact' : 'tall'}
      className={`${beside ? styles.placedBeside : styles.placed} ${choosing ? styles.picking : ''}`}
      onClose={media.closeSheet}
      footer={
        !choosing &&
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
      {choosing ? (
        <ReferenceBeatRuler
          ruler={ruler}
          roles={roles}
          index={ruler.at(index).index}
          onPick={setIndex}
        />
      ) : (
        <div className={styles.sheet}>
          {sources.length > 0 && (
            <div className={styles.choice} role="group" aria-label="Show with chart">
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
          )}
          {session && shown && (
            <Sync
              key={session.source}
              player={session.player}
              media={media}
              timeline={timeline}
              readOnly={readOnly}
              onUnsilence={onUnsilence}
            />
          )}
          {!readOnly && shown && !ruler && (
            <p className={styles.hint}>
              Set bar 1 here. Add sections and a tempo to sync to any beat.
            </p>
          )}
          {!readOnly && audio && (session?.source === 'audio' || !session) && (
            <Findings
              media={media}
              player={session?.source === 'audio' ? session.player : null}
              chart={chart}
              timeline={timeline}
              onUseBpm={onUseBpm}
              onUseMeter={onUseMeter}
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
                        {[
                          audio.duration ? durationLabel(audio.duration) : '',
                          megabytes(audio.size),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    </span>
                    <button
                      type="button"
                      className={styles.quiet}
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
                  <AudioLines size={17} />
                  {adding ? 'Opening…' : audio ? 'Replace file' : 'Choose an audio file'}
                </button>
                <ErrorMessage>{fileError}</ErrorMessage>
                <p className={styles.hint}>
                  {media.temporary
                    ? 'There was no room to keep this file. It’s here until you close the page.'
                    : 'Only on this device. Excluded from backups.'}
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
                    <button type="button" className={styles.quiet} onClick={media.unlinkYouTube}>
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
                  {link.trim() && (
                    <button type="submit" className={styles.action}>
                      <Youtube size={16} /> Add
                    </button>
                  )}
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
                <p className={styles.hint}>Showing a video connects to YouTube.</p>
              </Group>
            </>
          )}
        </div>
      )}
    </PillSheet>
  );
}
