'use client';

import {
  type RefObject,
  createContext,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { HeardBeats, Song } from '@/lib/model-core';
import type { FollowTimeline } from '@/lib/play-follow';
import { analyseFile, readDuration } from '@/lib/reference-media/analyse-client';
import { ANALYSIS_VERSION } from '@/lib/reference-media/analysis';
import {
  beatName,
  beatTime,
  countedBeat,
  knownBeat,
  nudged,
  offsetOf,
  syncAt,
  type Beat,
  type Played,
  type Sync,
} from '@/lib/reference-media/anchor';
import { createAudioEngine } from '@/lib/reference-media/audio-engine';
import {
  dropAudio,
  isTemporary,
  keepAudio,
  OPEN_RECORDING,
  readAudio,
  readAudioFile,
  refuseAudio,
  updateAudio,
  type Kept,
  type LocalAudio,
} from '@/lib/reference-media/media-store';
import {
  createReferencePlayer,
  type LoopRange,
  type MediaSource,
  type ReferencePlayer,
} from '@/lib/reference-media/player';
import { clamp, MAX_OFFSET, RATES, startPoint, tidyOffset } from '@/lib/reference-media/sync';
import type { YouTubeReference } from '@/lib/reference-media/youtube';
import { uid } from '@/lib/uid';
import { useAudioActions } from './audio';
import { useToast } from './toast';
import { useWorkspaceActions } from './workspace';

/** The chart stage can put a second set of controls in its open score editor. */
export const ScoreRecording = createContext<{
  player?: ReferencePlayer;
  switchRecording?: () => void;
  transport: (element: HTMLDivElement | null) => void;
  mount: (element: HTMLDivElement | null) => void;
} | null>(null);

/** A recording that is out on the stage. */
export type ReferenceSession = {
  songId: string;
  source: MediaSource;
  player: ReferencePlayer;
  /** The YouTube video, or the file. */
  id: string;
  /** The recording whose place on the stage it took, or null when the stage opens for it. */
  from: MediaSource | null;
  /** On its way off the stage, already stopped. */
  leaving: boolean;
  /** A temporary editor choice restores this chart source on close. Null means closed. */
  returnTo?: MediaSource | null;
};
type YouTubeLink = Pick<Song, 'youtubeId' | 'youtubeOffset' | 'youtubeAnchor'>;
/** How each of a song's recordings is lined up, by the file or video it was set for. */
type Syncs = Record<MediaSource, { id: string; sync: Sync } | null>;
/** Where an edit put bar 1 in the file, to go back and forth with it. */
export type MovedStart = { from: Syncs['audio']; to: Syncs['audio'] };

const sameSync = (a: Syncs[MediaSource], b: Syncs[MediaSource]) =>
  a?.id === b?.id && JSON.stringify(a?.sync) === JSON.stringify(b?.sync);

/** What the sheet has just done. One about how a recording is lined up is only said beside it. */
type Notice = { text: string; undo?: () => void; source?: MediaSource };

/** Which of a song's recordings was out last, until the page goes. */
const lastOut = new Map<string, MediaSource>();

// Only reopen the exact recording the drummer left showing on this device.
function readRecordingChoice(songId: string) {
  try {
    return localStorage.getItem(OPEN_RECORDING + songId);
  } catch {
    return null;
  }
}

function rememberRecording(songId: string, source: MediaSource, id: string, open: boolean) {
  const key = OPEN_RECORDING + songId;
  const value = `${source}:${id}`;
  try {
    if (open) localStorage.setItem(key, value);
    else if (localStorage.getItem(key) === value) localStorage.setItem(key, source);
  } catch {
    // Playback still works when storage is blocked.
  }
}

const noChanges = () => () => {};
const message = (reason: unknown, fallback: string) =>
  reason instanceof Error && reason.message ? reason.message : fallback;

/**
 * The recording kept beside a song: which there are, the one on the stage, and what the sheet can
 * do with them. Load recordings only when shown, including one left open on Chart or Cut.
 */
export function useReferenceMedia({
  audioRef,
  song,
  enabled,
  remember,
  timeline,
  heardBeats,
  editingScore = false,
  standby = false,
  onStart,
}: {
  audioRef: RefObject<AudioContext | null>;
  song: Song | undefined;
  /** Only where there is a stage to show it on. */
  enabled: boolean;
  /** Chart and Cut share the song's open player. Gig mode always waits for a tap. */
  remember: boolean;
  /** The chart as it plays, which a recording lined up by a later beat is counted back through. */
  timeline: FollowTimeline | null;
  /** The chart's own names for those beats. */
  heardBeats: HeardBeats | undefined;
  editingScore?: boolean;
  /** An outgoing or peeking setlist page: silence it without unmounting an open stage mid-turn. */
  standby?: boolean;
  /** The recording has started, whoever pressed Play. Called inside the press when there is one. */
  onStart: (source: MediaSource) => void;
}) {
  const { mutate } = useWorkspaceActions();
  const { registerReference } = useAudioActions();
  const { showToast } = useToast();
  const songId = song?.id ?? '';
  const [held, setHeld] = useState<{ songId: string; audio: LocalAudio | null } | null>(null);
  const [current, setCurrent] = useState<ReferenceSession | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [alignment, setAlignment] = useState<{
    player: ReferencePlayer;
    beat: Beat | null;
    fineTune: boolean;
    time: number;
    rate: number;
    loop: LoopRange | null;
    /** Optional timestamp-picker mode (e.g. picking a fermata's next-section start) reusing the alignment stage. */
    pick?: {
      label: string;
      onConfirm: (seconds: number) => void;
      onCancel: () => void;
    };
  } | null>(null);
  const [splitMode, setSplitMode] = useState(false);
  const [adding, setAdding] = useState(false);
  /** What was just done from the sheet, which covers any toast. */
  const [notice, setNotice] = useState<Notice | null>(null);
  /** Why there is no waveform or findings, for one file. */
  const [analysisProblem, setAnalysisProblem] = useState('');
  /** Where the keyboard goes once the stage, or the button that brings it back, is there. */
  const focusNext = useRef<'stage' | 'restore' | null>(null);
  /** Whether the sheet was opened from the header attach button (which may unmount on attach). */
  const sheetFromHeader = useRef(false);
  // Leaving the chart, or its song, puts the recording away.
  if (current && (!enabled || current.songId !== songId)) {
    setCurrent(null);
    if (splitMode) setSplitMode(false);
  }
  if (alignment && (standby || !enabled || alignment.player !== current?.player))
    setAlignment(null);
  if (standby && sheetOpen) setSheetOpen(false);
  if (standby && splitMode) setSplitMode(false);

  useEffect(() => {
    if (!sheetOpen) sheetFromHeader.current = false;
  }, [sheetOpen]);
  useEffect(() => {
    sheetFromHeader.current = false;
    focusNext.current = null;
  }, [enabled, songId]);

  const stored = held?.songId === songId ? held.audio : null;
  const youtubeId = song?.youtubeId ?? null;
  const syncs: Syncs = {
    audio: stored && {
      id: stored.id,
      sync: { offset: stored.offset, ...(stored.anchor && { anchor: stored.anchor }) },
    },
    youtube: youtubeId
      ? {
          id: youtubeId,
          sync: {
            offset: song?.youtubeOffset ?? 0,
            ...(song?.youtubeAnchor && { anchor: song.youtubeAnchor }),
          },
        }
      : null,
  };
  const played: Played = { timeline, beats: heardBeats };
  const audioOffset = syncs.audio ? offsetOf(syncs.audio.sync, played) : 0;
  const youtubeOffset = syncs.youtube ? offsetOf(syncs.youtube.sync, played) : 0;
  const audio = useMemo(
    () => (stored ? { ...stored, offset: audioOffset } : null),
    [stored, audioOffset],
  );
  const session = enabled ? current : null;
  // An Undo may be pressed long after the render it was made in.
  const latest = useRef(session);
  const sheetOpenRef = useRef(sheetOpen);
  const latestPlayed = useRef(played);
  useLayoutEffect(() => {
    latest.current = session;
    sheetOpenRef.current = sheetOpen;
    latestPlayed.current = played;
  });

  // An outgoing gig page pauses at once while keeping its stage intact until the turn finishes.
  useLayoutEffect(() => {
    if (standby && session) session.player.pause();
  }, [standby, session]);

  useEffect(() => {
    if (!enabled || !songId) return;
    let gone = false;
    readAudio(songId)
      .catch(() => undefined)
      .then((found) => {
        if (gone) return;
        setHeld({ songId, audio: found ?? null });
        restore(found);
      });
    return () => {
      gone = true;
    };
  }, [enabled, songId]);

  const player = session?.player ?? null;
  const onStartRef = useRef(onStart);
  useEffect(() => {
    onStartRef.current = onStart;
  });
  useEffect(() => {
    if (!player) return;
    // Anything else that plays stops it, as it stops them.
    const unregister = registerReference(player.pause);
    player.subscribe((event) => {
      if (event === 'start') onStartRef.current(player.source);
    });
    return () => {
      unregister();
      player.destroy();
    };
  }, [player, registerReference]);

  // The one place the player hears where bar 1 is. Lined up by a beat further in, that depends on
  // the chart as well, and an edit can change both at once.
  const offsetNow =
    session && syncs[session.source]?.id === session.id
      ? session.source === 'audio'
        ? audioOffset
        : youtubeOffset
      : null;
  useLayoutEffect(() => {
    if (offsetNow !== null) player?.setOffset(offsetNow);
  }, [player, offsetNow]);

  // One that can't be played leaves the chart its own timer.
  const failed = useSyncExternalStore(
    player?.subscribe ?? noChanges,
    () => player?.get().status === 'error',
    () => false,
  );

  // The stage hands YouTube's player over itself, since that needs somewhere to be seen.
  useEffect(() => {
    if (!player || player.source !== 'audio') return;
    let gone = false;
    readAudioFile(songId)
      .catch(() => null)
      .then((blob) => {
        if (gone) return;
        const events = player.events();
        if (blob)
          player.attach(
            createAudioEngine(blob, events, player.get().duration, () => audioRef.current),
          );
        else events.failed({ message: 'This file is no longer on this device.', retry: false });
      });
    return () => {
      gone = true;
    };
  }, [audioRef, player, songId]);

  const needsAnalysis =
    enabled &&
    audio !== null &&
    (!audio.peaks || audio.analysis?.version !== ANALYSIS_VERSION) &&
    !analysisProblem &&
    (session?.source === 'audio' || sheetOpen);
  /** True only while waveform peaks are still being built; deep analysis runs quietly after. */
  const analysing = needsAnalysis && !audio?.peaks;
  /** True while Stage 2 (beat grid, metre, drummer cues) is still running in the background. */
  const analysingDeep = needsAnalysis && Boolean(audio?.peaks);
  const audioLength = audio?.duration ?? 0;
  const fileId = audio?.id;
  useEffect(() => {
    if (!needsAnalysis || !fileId) return;
    const abort = new AbortController();
    void (async () => {
      try {
        const blob = await readAudioFile(songId);
        if (abort.signal.aborted) return;
        if (!blob) {
          setAnalysisProblem('This file is no longer on this device.');
          return;
        }
        const { analysis, peaks } = await analyseFile(blob, audioLength, abort.signal, {
          onPeaks(nextPeaks) {
            if (abort.signal.aborted) return;
            setHeld((now) =>
              now?.songId === songId && now.audio?.id === fileId
                ? { songId, audio: { ...now.audio, peaks: nextPeaks } }
                : now,
            );
          },
          onFast(fastAnalysis) {
            if (abort.signal.aborted) return;
            setHeld((now) =>
              now?.songId === songId && now.audio?.id === fileId
                ? { songId, audio: { ...now.audio, analysis: fastAnalysis } }
                : now,
            );
          },
        });
        if (abort.signal.aborted) return;
        // Kept so it is only worked out once. Without room for it, it is worked out again.
        await updateAudio(songId, fileId, { analysis, peaks }).catch(() => {});
        if (abort.signal.aborted) return;
        setHeld((now) =>
          now?.songId === songId && now.audio?.id === fileId
            ? { songId, audio: { ...now.audio, analysis, peaks } }
            : now,
        );
      } catch (reason) {
        if (!abort.signal.aborted)
          setAnalysisProblem(message(reason, 'It plays, but its waveform couldn’t be worked out.'));
      }
    })();
    return () => abort.abort();
  }, [needsAnalysis, audioLength, fileId, songId]);

  function prepare(
    source: MediaSource,
    { id, offset, duration }: { id: string; offset: number; duration?: number },
    before: ReferencePlayer | null,
    from: MediaSource | null,
  ): ReferenceSession {
    const next = createReferencePlayer({ source, offset });
    if (duration) next.setDuration(duration);
    if (before) {
      // The other recording of the same song carries on from the same place in it.
      const { rate, loop } = before.get();
      // YouTube has speeds of its own, which a file has no button for.
      next.setRate(source === 'youtube' ? rate : (RATES.find((value) => value === rate) ?? 1));
      next.setLoop(loop);
      if (!before.clock.atStart()) next.clock.seekSong(before.clock.songTime(performance.now()));
    }
    return { songId, source, player: next, id, from, leaving: false };
  }
  function put(
    source: MediaSource,
    recording: { id: string; offset: number; duration?: number },
    restoring = false,
  ) {
    const before = latest.current?.songId === songId ? latest.current.player : null;
    lastOut.set(songId, source);
    if (remember && !restoring) rememberRecording(songId, source, recording.id, true);
    if (source !== 'audio') setSplitMode(false);
    // Replacing a reserved space of the same size needs no opening slide.
    const from = restoring ? source : before && !latest.current!.leaving ? before.source : null;
    if (document.activeElement?.hasAttribute('data-reference-restore')) focusNext.current = 'stage';
    setCurrent(prepare(source, recording, before, from));
  }
  function show(source: MediaSource) {
    if (session?.source === source) {
      if (session.leaving) {
        if (remember) rememberRecording(songId, source, session.id, true);
        setCurrent({ ...session, leaving: false });
      }
      return;
    }
    if (source === 'audio' && audio) put('audio', audio);
    if (source === 'youtube' && youtubeId) put('youtube', { offset: youtubeOffset, id: youtubeId });
  }
  // Wait for the file lookup before choosing between two sources. A later hide, replacement
  // or Undo is an explicit action, so only restore once on entry.
  const ready = enabled && Boolean(songId) && held?.songId === songId;
  const previous = useMemo(
    () => enabled && songId && readRecordingChoice(songId),
    [enabled, songId],
  );
  const restoring: MediaSource | null =
    !remember || ready || session
      ? null
      : youtubeId && previous === `youtube:${youtubeId}`
        ? 'youtube'
        : previous && previous.startsWith('audio:')
          ? 'audio'
          : null;
  const restore = useEffectEvent((file: LocalAudio | null | undefined) => {
    // A failed read can recover next visit. A missing file should stop reserving space.
    if (restoring === 'audio' && previous && file !== undefined) {
      const id = previous.slice('audio:'.length);
      if (file?.id === id) put('audio', { ...file, offset: offsetOf(file, played) }, true);
      else rememberRecording(songId, 'audio', id, false);
    }
    if (restoring === 'youtube' && youtubeId)
      put('youtube', { offset: youtubeOffset, id: youtubeId }, true);
  });

  // Editor-only source switches follow the same song time without changing the
  // chart's remembered source. The outgoing engine is released as usual.
  const video = youtubeId ? { id: youtubeId, offset: youtubeOffset } : null;
  const alternate = session?.source === 'youtube' ? 'audio' : 'youtube';
  const other = alternate === 'audio' ? audio : video;
  if (!editingScore && session?.returnTo !== undefined) {
    const source = session.returnTo;
    const recording = source === 'audio' ? audio : video;
    setCurrent(source && recording ? prepare(source, recording, session.player, source) : null);
  }
  if (editingScore && ready && !session && audio) {
    setCurrent({ ...prepare('audio', audio, null, null), returnTo: null });
  }

  /** Stop it and let the stage close, which then calls `hidden`. */
  function hide() {
    if (!session) return;
    session.player.pause();
    if (remember) rememberRecording(songId, session.source, session.id, false);
    setSplitMode(false);
    setCurrent({ ...session, leaving: true });
  }
  /** Bring out the local audio waveform and enter live Tap-to-Split mode. */
  function openSplitMode() {
    if (!audio) return;
    setSheetOpen(false);
    setNotice(null);
    show('audio');
    setSplitMode(true);
  }

  function changeSong(change: (song: Song) => void) {
    mutate((library) => {
      const stored = library.songs.find((item) => item.id === songId);
      if (stored) change(stored);
    });
  }
  function changeAudio(change: (audio: LocalAudio | null) => LocalAudio | null) {
    setHeld((now) => (now?.songId === songId ? { songId, audio: change(now.audio) } : now));
  }

  /** Put a file back in place of the one with the ID `replaced`, unless there is another by now. */
  async function putBack(before: Kept, replaced: string | null) {
    const now = await readAudio(songId).catch(() => null);
    if ((now?.id ?? null) !== replaced) return;
    await keepAudio(songId, before);
    setAnalysisProblem('');
    changeAudio(() => before.details);
    if (replaced && latest.current?.songId === songId && latest.current.id === replaced)
      put('audio', {
        ...before.details,
        offset: offsetOf(before.details, latestPlayed.current),
      });
  }

  /** Keep a chosen file with the song and bring it out. Resolves with what went wrong, or ''. */
  async function addFile(chosen: File): Promise<string> {
    const refusal = refuseAudio(chosen);
    if (refusal) return refusal;
    setAdding(true);
    try {
      const duration = await readDuration(chosen);
      const details: LocalAudio = {
        id: uid(),
        name: chosen.name,
        size: chosen.size,
        offset: 0,
        duration,
      };
      const [before, file] = await Promise.all([readAudio(songId), readAudioFile(songId)]).catch(
        () => [null, null],
      );
      await keepAudio(songId, { details, file: chosen });
      setNotice(null);
      setAnalysisProblem('');
      changeAudio(() => details);
      put('audio', details);
      if (before && file)
        setNotice({
          text: 'Audio file replaced',
          undo: () => void putBack({ details: before, file }, details.id),
        });
      return '';
    } catch (reason) {
      return message(reason, 'That file couldn’t be opened.');
    } finally {
      setAdding(false);
    }
  }

  async function removeFile() {
    if (!stored) return;
    const file = await readAudioFile(songId).catch(() => null);
    if (session?.source === 'audio') {
      setCurrent(null);
      setSplitMode(false);
    }
    changeAudio(() => null);
    setAnalysisProblem('');
    try {
      await dropAudio(songId);
    } catch {
      changeAudio(() => stored);
      setNotice({ text: 'Couldn’t remove the file' });
      return;
    }
    rememberRecording(songId, 'audio', stored.id, false);
    setNotice({
      text: 'Audio file removed',
      undo: file ? () => void putBack({ details: stored, file }, null) : undefined,
    });
  }

  /** Link a video, or with no `youtubeId` none, if `replaced` is still the one linked. */
  function link(
    { youtubeId: id, youtubeOffset: offset, youtubeAnchor: anchor }: YouTubeLink,
    replaced?: string,
  ) {
    changeSong((stored) => {
      if (stored.youtubeId !== replaced) return;
      delete stored.youtubeId;
      delete stored.youtubeOffset;
      delete stored.youtubeAnchor;
      if (id) stored.youtubeId = id;
      if (id && offset) stored.youtubeOffset = offset;
      if (id && anchor) stored.youtubeAnchor = anchor;
    });
  }

  function addYouTube({ id, start }: YouTubeReference) {
    setNotice(null);
    if (id === youtubeId) {
      // The same video again. Where bar 1 was put stays, unless this link says otherwise.
      const offset = start === undefined ? youtubeOffset : tidyOffset(start);
      if (session?.source === 'youtube') show('youtube');
      else put('youtube', { offset, id });
      if (offset !== youtubeOffset) place('youtube', id, { offset }, syncs.youtube!.sync);
      return;
    }
    const before = {
      youtubeId: youtubeId ?? undefined,
      youtubeOffset: song?.youtubeOffset,
      youtubeAnchor: song?.youtubeAnchor,
    };
    const offset = tidyOffset(start ?? 0);
    link({ youtubeId: id, youtubeOffset: offset }, before.youtubeId);
    put('youtube', { offset, id });
    if (youtubeId)
      setNotice({
        text: 'YouTube video replaced',
        undo: () => {
          link(before, id);
          if (latest.current?.songId === songId && latest.current.id === id)
            put('youtube', {
              offset: offsetOf(
                { offset: before.youtubeOffset ?? 0, anchor: before.youtubeAnchor },
                latestPlayed.current,
              ),
              id: youtubeId,
            });
        },
      });
  }

  function unlinkYouTube() {
    if (!youtubeId) return;
    const before = {
      youtubeId,
      youtubeOffset: song?.youtubeOffset,
      youtubeAnchor: song?.youtubeAnchor,
    };
    if (session?.source === 'youtube') setCurrent(null);
    rememberRecording(songId, 'youtube', youtubeId, false);
    link({}, youtubeId);
    // Another linked since stays.
    setNotice({ text: 'YouTube video unlinked', undo: () => link(before) });
  }

  /** Line one file or video up with the chart, if the song still has it. */
  function place(source: MediaSource, id: string, sync: Sync, before?: Sync, returning = false) {
    const { offset, anchor } = sync;
    if (source === 'youtube')
      changeSong((stored) => {
        if (stored.youtubeId !== id) return;
        stored.youtubeOffset = offset;
        if (anchor) stored.youtubeAnchor = anchor;
        else delete stored.youtubeAnchor;
      });
    else {
      changeAudio((now) => (now?.id === id ? { ...now, offset, anchor } : now));
      updateAudio(songId, id, { offset, anchor }).catch(() => {});
    }
    if (before && JSON.stringify(before) !== JSON.stringify(sync)) {
      // No time: a nudge may move it while this is still shown.
      const name = beatName(timeline, knownBeat(sync, played));
      const text = `${name[0].toUpperCase()}${name.slice(1)} set`;
      const undo = () => place(source, id, before);
      if (sheetOpenRef.current || returning) setNotice({ text, undo, source });
      else showToast(text, { action: { label: 'Undo', onClick: undo } });
    }
  }
  const sync = (session && syncs[session.source]?.sync) ?? null;
  const known = sync && knownBeat(sync, played);
  /** The beat the recording on the stage is lined up by, unless that is where the chart starts. */
  const anchor =
    known && beatTime(timeline, known)
      ? { ...countedBeat(timeline, known), time: sync.anchor!.time }
      : null;
  /** Say where a beat, or without one bar 1, is heard in the recording on the stage. */
  function setBeat(beat: Beat | null, seconds: number) {
    if (session && sync) place(session.source, session.id, syncAt(timeline, beat, seconds), sync);
  }
  // Keep the draft on this player only. Returning to the ruler keeps the place that was found.
  function findBeat(beat: Beat | null, fineTune = false) {
    if (!player) return;
    player.pause();
    const { rate, loop, offset, duration } = player.get();
    const time = player.time(performance.now());
    setAlignment(
      alignment ? { ...alignment, beat, fineTune } : { player, beat, rate, loop, time, fineTune },
    );
    player.setLoop(null);
    // Only move an untouched suggestion. A single millisecond step already means the
    // drummer chose a different place, even if the two times look virtually identical.
    const estimate = (target: Beat | null) =>
      clamp(((target && beatTime(timeline, target)) ?? 0) + offset, 0, duration || Infinity);
    const untouched = alignment
      ? time === estimate(alignment.beat)
      : time === 0 || time === startPoint(offset);
    const target = estimate(beat);
    if (player.get().lockedTime === null && (fineTune || untouched)) player.seek(target);
    setSheetOpen(false);
  }
  function pickTime(pick: {
    label: string;
    initialTime: number;
    onConfirm: (seconds: number) => void;
    onCancel: () => void;
  }) {
    if (!player) return;
    player.pause();
    const { rate, loop, duration } = player.get();
    const time = player.time(performance.now());
    setAlignment({
      player,
      beat: null,
      fineTune: false,
      time,
      rate,
      loop,
      pick: { label: pick.label, onConfirm: pick.onConfirm, onCancel: pick.onCancel },
    });
    player.setLoop(null);
    if (player.get().lockedTime !== null) player.setSyncLock(false);
    player.seek(clamp(pick.initialTime, 0, duration || Infinity));
    setSheetOpen(false);
  }
  function finishAlignment(save: boolean) {
    if (!alignment || !session || alignment.player !== session.player) return;
    const { player, beat, rate, loop, time, pick } = alignment;
    player.pause();
    if (pick) {
      const at = player.syncTime(performance.now());
      if (player.get().lockedTime !== null) player.setSyncLock(false);
      if (!save) player.seek(time);
      if (player.get().rate !== rate) player.setRate(rate);
      player.setLoop(loop);
      setAlignment(null);
      if (save) pick.onConfirm(at);
      else pick.onCancel();
      return;
    }
    if (!sync) return;
    if (save) {
      const at = player.syncTime(performance.now());
      if (at > MAX_OFFSET) return;
      const next = alignment.fineTune
        ? nudged(sync, at - (anchor?.time ?? player.get().offset))
        : syncAt(timeline, beat, at);
      place(session.source, session.id, next, sync, true);
    }
    if (player.get().lockedTime !== null) player.setSyncLock(false);
    if (!save) player.seek(time);
    if (player.get().rate !== rate) player.setRate(rate);
    player.setLoop(loop);
    setAlignment(null);
    setSheetOpen(true);
  }
  /** Move the known beat, and the whole chart with it, a little along the recording. */
  function nudge(seconds: number) {
    if (session && sync) place(session.source, session.id, nudged(sync, seconds));
  }

  /** Put bar 1 where an edit made on the waveform has heard it. Returns what changed, for Undo. */
  function putStart(seconds: number): MovedStart {
    const to = syncs.audio && { id: syncs.audio.id, sync: { offset: tidyOffset(seconds) } };
    if (to) place('audio', to.id, to.sync);
    return { from: syncs.audio, to };
  }
  /** Go along with that edit's Undo or Redo. A file lined up again since stays where it was put. */
  function moveStart({ from, to }: MovedStart) {
    if (to && sameSync(syncs.audio, from)) place('audio', to.id, to.sync);
  }

  const out = session && !session.leaving ? session.source : null;
  const shownNotice = notice?.source && notice.source !== out ? null : notice;

  const last = lastOut.get(songId) ?? (previous && previous.split(':')[0]);
  const saved: MediaSource | null =
    !enabled || standby
      ? null
      : audio && !(last === 'youtube' && youtubeId)
        ? 'audio'
        : youtubeId
          ? 'youtube'
          : null;

  return {
    enabled,
    restoring,
    session,
    /** What the chart follows while the recording is out. */
    clock:
      player && session?.returnTo !== null && !alignment && !failed && !session?.leaving && !standby
        ? player.clock
        : null,
    audio,
    youtubeId,
    /** The one to bring out first. */
    saved,
    switchRecording:
      enabled && other
        ? () => {
            const original = session?.returnTo === undefined ? out : session.returnTo;
            setCurrent({
              ...prepare(alternate, other, player, out),
              returnTo: original === alternate ? undefined : original,
            });
          }
        : undefined,
    /** True once local audio lookup has settled for the current song. */
    ready,
    temporary: audio !== null && isTemporary(songId),
    adding,
    analysing,
    analysingDeep,
    analysisProblem,
    show,
    hide,
    hidden: () => setCurrent((now) => (now?.leaving ? null : now)),
    /** Ask for the keyboard to land on the stage's Play, or on the button that brings it back. */
    sendFocus: useCallback((to: 'stage' | 'restore') => {
      focusNext.current = to;
    }, []),
    /** Whether whatever has just appeared should take the keyboard. */
    takeFocus: useCallback((at: 'stage' | 'restore') => {
      if (focusNext.current !== at) return false;
      focusNext.current = null;
      return true;
    }, []),
    sheetOpen,
    alignment,
    findBeat,
    pickTime,
    finishAlignment,
    /** Current recording offset (`songTime + offset = recordingTime`), or 0 when no recording is active. */
    offset: offsetNow ?? 0,
    /** Current playback position in the active recording, or null when no recording is open. */
    currentTime: () => (player ? player.time(performance.now()) : null),
    openSheet: useCallback(() => {
      sheetFromHeader.current = false;
      setSheetOpen(true);
    }, []),
    openSheetFromHeader: useCallback(() => {
      sheetFromHeader.current = true;
      setSheetOpen(true);
    }, []),
    splitMode,
    setSplitMode,
    openSplitMode,
    closeSheet: () => {
      if (sheetFromHeader.current) {
        const live = latest.current;
        focusNext.current = live && !live.leaving ? 'stage' : 'restore';
        sheetFromHeader.current = false;
      }
      setSheetOpen(false);
      setNotice(null);
      // The way back from the last thing done comes out of the sheet with whoever did it.
      if (shownNotice?.undo)
        showToast(shownNotice.text, { action: { label: 'Undo', onClick: shownNotice.undo } });
    },
    notice: shownNotice,
    tell: (text: string, undo: () => void) => setNotice({ text, undo }),
    undoNotice: () => {
      notice?.undo?.();
      setNotice(null);
    },
    addFile,
    removeFile,
    addYouTube,
    unlinkYouTube,
    anchor,
    setBeat,
    nudge,
    /** How the recordings that go by a known beat are lined up, for `keepBeats`. */
    linedUp: [syncs.audio, syncs.youtube].flatMap((now) => (now?.sync.anchor ? [now.sync] : [])),
    putStart,
    moveStart,
  };
}
export type ReferenceMedia = ReturnType<typeof useReferenceMedia>;

/** What a player is doing, for controls to show. */
export function usePlayerState(player: ReferencePlayer) {
  return useSyncExternalStore(player.subscribe, player.get, player.get);
}
