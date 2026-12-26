'use client';

import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { Song } from '@/lib/model-core';
import { analyseFile, readDuration } from '@/lib/reference-media/analyse-client';
import { ANALYSIS_VERSION } from '@/lib/reference-media/analysis';
import { createAudioEngine } from '@/lib/reference-media/audio-engine';
import {
  dropAudio,
  isTemporary,
  keepAudio,
  readAudio,
  readAudioFile,
  refuseAudio,
  updateAudio,
  type Kept,
  type LocalAudio,
} from '@/lib/reference-media/media-store';
import {
  createReferencePlayer,
  type MediaSource,
  type ReferencePlayer,
} from '@/lib/reference-media/player';
import { preciseTime, RATES, tidyOffset } from '@/lib/reference-media/sync';
import type { YouTubeReference } from '@/lib/reference-media/youtube';
import { uid } from '@/lib/uid';
import { useAudioActions } from './audio';
import { useToast } from './toast';
import { useWorkspaceActions } from './workspace';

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
};
type YouTubeLink = Pick<Song, 'youtubeId' | 'youtubeOffset'>;

/** Which of a song's recordings was out last, until the page goes. */
const lastOut = new Map<string, MediaSource>();

const noChanges = () => () => {};
const message = (reason: unknown, fallback: string) =>
  reason instanceof Error && reason.message ? reason.message : fallback;

/**
 * The recording kept beside a song: which there are, the one on the stage, and what the sheet can
 * do with them. Nothing is loaded, from this device or from YouTube, until it is asked for.
 */
export function useReferenceMedia({
  audioRef,
  song,
  enabled,
  standby = false,
  onStart,
}: {
  audioRef: RefObject<AudioContext | null>;
  song: Song | undefined;
  /** Only where there is a stage to show it on. */
  enabled: boolean;
  /** An outgoing or peeking setlist page: silence it without unmounting an open stage mid-turn. */
  standby?: boolean;
  /** The recording has started, whoever pressed Play. Called inside the press when there is one. */
  onStart: (source: MediaSource) => void | (() => void);
}) {
  const { mutate } = useWorkspaceActions();
  const { registerReference } = useAudioActions();
  const { showToast } = useToast();
  const songId = song?.id ?? '';
  const [held, setHeld] = useState<{ songId: string; audio: LocalAudio | null } | null>(null);
  const [current, setCurrent] = useState<ReferenceSession | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [splitMode, setSplitMode] = useState(false);
  const [adding, setAdding] = useState(false);
  /** What was just done from the sheet, which covers any toast. */
  const [notice, setNotice] = useState<{ text: string; undo?: () => void } | null>(null);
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
  if (standby && sheetOpen) setSheetOpen(false);
  if (standby && splitMode) setSplitMode(false);

  useEffect(() => {
    if (!sheetOpen) sheetFromHeader.current = false;
  }, [sheetOpen]);
  useEffect(() => {
    sheetFromHeader.current = false;
    focusNext.current = null;
  }, [enabled, songId]);

  const audio = held?.songId === songId ? held.audio : null;
  const youtubeId = song?.youtubeId ?? null;
  const youtubeOffset = song?.youtubeOffset ?? 0;
  const session = enabled ? current : null;
  // An Undo may be pressed long after the render it was made in.
  const latest = useRef(session);
  const sheetOpenRef = useRef(sheetOpen);
  useLayoutEffect(() => {
    latest.current = session;
    sheetOpenRef.current = sheetOpen;
  });

  // An outgoing gig page pauses at once while keeping its stage intact until the turn finishes.
  useLayoutEffect(() => {
    if (standby && session) session.player.pause();
  }, [standby, session]);

  useEffect(() => {
    if (!enabled || !songId) return;
    let gone = false;
    readAudio(songId)
      .catch(() => null)
      .then((found) => {
        if (!gone) setHeld({ songId, audio: found });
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
    let release: void | (() => void);
    player.subscribe((event) => {
      if (event === 'start') release = onStartRef.current(player.source);
      if (event === 'stop') release?.();
    });
    return () => {
      unregister();
      player.destroy();
    };
  }, [player, registerReference]);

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

  function put(
    source: MediaSource,
    { id, offset, duration }: { id: string; offset: number; duration?: number },
  ) {
    const next = createReferencePlayer({ source, offset });
    if (duration) next.setDuration(duration);
    const before = latest.current?.songId === songId ? latest.current.player : null;
    if (before) {
      // The other recording of the same song carries on from the same place in it.
      const { rate, loop } = before.get();
      // YouTube has speeds of its own, which a file has no button for.
      next.setRate(source === 'youtube' ? rate : (RATES.find((value) => value === rate) ?? 1));
      next.setLoop(loop);
      if (!before.clock.atStart()) next.clock.seekSong(before.clock.songTime(performance.now()));
    }
    lastOut.set(songId, source);
    if (source !== 'audio') setSplitMode(false);
    const from = before && !latest.current!.leaving ? before.source : null;
    if (document.activeElement?.hasAttribute('data-reference-restore')) focusNext.current = 'stage';
    setCurrent({ songId, source, player: next, id, from, leaving: false });
  }
  function show(source: MediaSource) {
    if (session?.source === source) {
      if (session.leaving) setCurrent({ ...session, leaving: false });
      return;
    }
    if (source === 'audio' && audio) put('audio', audio);
    if (source === 'youtube' && youtubeId) put('youtube', { offset: youtubeOffset, id: youtubeId });
  }
  /** Stop it and let the stage close, which then calls `hidden`. */
  function hide() {
    if (!session) return;
    session.player.pause();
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
      put('audio', before.details);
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
    if (!audio) return;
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
      changeAudio(() => audio);
      setNotice({ text: 'Couldn’t remove the file' });
      return;
    }
    setNotice({
      text: 'Audio file removed',
      undo: file ? () => void putBack({ details: audio, file }, null) : undefined,
    });
  }

  /** Link a video, or with no `youtubeId` none, if `replaced` is still the one linked. */
  function link({ youtubeId: id, youtubeOffset: offset }: YouTubeLink, replaced?: string) {
    changeSong((stored) => {
      if (stored.youtubeId !== replaced) return;
      delete stored.youtubeId;
      delete stored.youtubeOffset;
      if (id) stored.youtubeId = id;
      if (id && offset) stored.youtubeOffset = offset;
    });
  }

  function addYouTube({ id, start }: YouTubeReference) {
    setNotice(null);
    if (id === youtubeId) {
      // The same video again. Where bar 1 was put stays, unless this link says otherwise.
      const offset = start === undefined ? youtubeOffset : tidyOffset(start);
      if (session?.source === 'youtube') show('youtube');
      else put('youtube', { offset, id });
      if (offset !== youtubeOffset) placeBar1('youtube', id, offset, youtubeOffset);
      return;
    }
    const before = { youtubeId: youtubeId ?? undefined, youtubeOffset: song?.youtubeOffset };
    const offset = tidyOffset(start ?? 0);
    link({ youtubeId: id, youtubeOffset: offset }, before.youtubeId);
    put('youtube', { offset, id });
    if (youtubeId)
      setNotice({
        text: 'YouTube video replaced',
        undo: () => {
          link(before, id);
          if (latest.current?.songId === songId && latest.current.id === id)
            put('youtube', { offset: before.youtubeOffset ?? 0, id: youtubeId });
        },
      });
  }

  function unlinkYouTube() {
    if (!youtubeId) return;
    const before = { youtubeId, youtubeOffset: song?.youtubeOffset };
    if (session?.source === 'youtube') setCurrent(null);
    link({}, youtubeId);
    // Another linked since stays.
    setNotice({ text: 'YouTube video unlinked', undo: () => link(before) });
  }

  /** Say where bar 1 falls in one file or video, if the song still has it. */
  function placeBar1(source: MediaSource, id: string, offset: number, before?: number) {
    if (latest.current?.songId === songId && latest.current.id === id)
      latest.current.player.setOffset(offset);
    if (source === 'youtube')
      changeSong((stored) => {
        if (stored.youtubeId === id) stored.youtubeOffset = offset;
      });
    else {
      changeAudio((now) => (now?.id === id ? { ...now, offset } : now));
      updateAudio(songId, id, { offset }).catch(() => {});
    }
    if (before !== undefined && before !== offset) {
      const text = `Bar 1 set to ${preciseTime(offset)}`;
      const undo = () => placeBar1(source, id, before);
      if (sheetOpenRef.current) setNotice({ text, undo });
      else showToast(text, { action: { label: 'Undo', onClick: undo } });
    }
  }
  /** Say where bar 1 falls in the recording on the stage. A jump, unlike a nudge, offers Undo. */
  function setOffset(seconds: number, jump = false) {
    if (!session) return;
    const { source, id, player } = session;
    placeBar1(source, id, tidyOffset(seconds), jump ? player.get().offset : undefined);
  }
  /** Set bar 1 on the stored local audio file directly, even while the stage is hidden. */
  function setAudioOffset(seconds: number) {
    if (!audio) return;
    placeBar1('audio', audio.id, tidyOffset(seconds));
  }

  const last = lastOut.get(songId);
  const saved: MediaSource | null =
    !enabled || standby
      ? null
      : audio && !(last === 'youtube' && youtubeId)
        ? 'audio'
        : youtubeId
          ? 'youtube'
          : null;

  const ready = enabled && Boolean(songId) && held?.songId === songId;

  return {
    enabled,
    session,
    /** What the chart follows while the recording is out. */
    clock: player && !failed && !session?.leaving && !standby ? player.clock : null,
    audio,
    youtubeId,
    /** The one to bring out first. */
    saved,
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
      if (notice?.undo) showToast(notice.text, { action: { label: 'Undo', onClick: notice.undo } });
    },
    notice,
    tell: (text: string, undo: () => void) => setNotice({ text, undo }),
    undoNotice: () => {
      notice?.undo?.();
      setNotice(null);
    },
    addFile,
    removeFile,
    addYouTube,
    unlinkYouTube,
    setOffset,
    setAudioOffset,
  };
}
export type ReferenceMedia = ReturnType<typeof useReferenceMedia>;

/** What a player is doing, for controls to show. */
export function usePlayerState(player: ReferencePlayer) {
  return useSyncExternalStore(player.subscribe, player.get, player.get);
}
