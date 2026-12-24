'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Song } from '@/lib/model-core';
import { analyseFile, readDuration } from '@/lib/reference-media/analyse-client';
import { createAudioEngine } from '@/lib/reference-media/audio-engine';
import {
  dropAudio,
  isTemporary,
  keepAudio,
  readAudio,
  readAudioFile,
  refuseAudio,
  updateAudio,
  type LocalAudio,
} from '@/lib/reference-media/media-store';
import {
  createReferencePlayer,
  type MediaSource,
  type ReferencePlayer,
} from '@/lib/reference-media/player';
import { preciseTime, tidyOffset } from '@/lib/reference-media/sync';
import type { YouTubeReference } from '@/lib/reference-media/youtube';
import { useToast } from './toast';
import { useWorkspaceActions } from './workspace';

/** A recording that is out on the stage. */
export type ReferenceSession = {
  songId: string;
  source: MediaSource;
  player: ReferencePlayer;
  /** The video, for YouTube. */
  videoId: string | null;
};

const noChanges = () => () => {};
const message = (reason: unknown, fallback: string) =>
  reason instanceof Error && reason.message ? reason.message : fallback;

/**
 * The recording kept beside a song: which there are, the one on the stage, and what the sheet can
 * do with them. Nothing is loaded, from this device or from YouTube, until it is asked for.
 */
export function useReferenceMedia({
  song,
  enabled,
  onStart,
}: {
  song: Song | undefined;
  /** Only where there is a stage to show it on. */
  enabled: boolean;
  /** The recording has started, whoever pressed Play. Called inside the press when there is one. */
  onStart: () => void;
}) {
  const { mutate } = useWorkspaceActions();
  const { showToast } = useToast();
  const songId = song?.id ?? '';
  const [held, setHeld] = useState<{ songId: string; audio: LocalAudio | null } | null>(null);
  const [current, setCurrent] = useState<ReferenceSession | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  /** What was just done from the sheet, which covers any toast. */
  const [notice, setNotice] = useState<{ text: string; undo?: () => void } | null>(null);
  /** Why there is no waveform or findings, for one file. */
  const [analysisProblem, setAnalysisProblem] = useState('');
  /** Counts files, so work on one that has been replaced is dropped. */
  const [file, setFile] = useState(0);
  // Leaving the chart, or its song, puts the recording away.
  if (current && (!enabled || current.songId !== songId)) setCurrent(null);

  const audio = held?.songId === songId ? held.audio : null;
  const youtubeId = song?.youtubeId ?? null;
  const youtubeOffset = song?.youtubeOffset ?? 0;
  const session = enabled ? current : null;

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
    player.subscribe((event) => {
      if (event === 'start') onStartRef.current();
    });
    return () => player.destroy();
  }, [player]);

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
        if (blob) player.attach(createAudioEngine(blob, events));
        else events.failed({ message: 'This file is no longer on this device.', retry: false });
      });
    return () => {
      gone = true;
    };
  }, [player, songId]);

  const analysing =
    enabled &&
    audio !== null &&
    !audio.peaks &&
    !analysisProblem &&
    (session?.source === 'audio' || sheetOpen);
  const audioLength = audio?.duration ?? 0;
  useEffect(() => {
    if (!analysing) return;
    const abort = new AbortController();
    void (async () => {
      try {
        const blob = await readAudioFile(songId);
        if (!blob || abort.signal.aborted) return;
        const { analysis, peaks } = await analyseFile(blob, audioLength, abort.signal);
        if (abort.signal.aborted) return;
        // Kept so it is only worked out once. Without room for it, it is worked out again.
        await updateAudio(songId, { analysis, peaks }).catch(() => {});
        if (abort.signal.aborted) return;
        setHeld((now) =>
          now?.songId === songId && now.audio
            ? { songId, audio: { ...now.audio, analysis, peaks } }
            : now,
        );
      } catch (reason) {
        if (!abort.signal.aborted)
          setAnalysisProblem(message(reason, 'It plays, but its waveform couldn’t be worked out.'));
      }
    })();
    return () => abort.abort();
  }, [analysing, audioLength, file, songId]);

  function put(source: MediaSource, details: { offset: number; duration?: number; id?: string }) {
    const next = createReferencePlayer({ source, offset: details.offset });
    if (details.duration) next.setDuration(details.duration);
    if (session) {
      // The other recording of the same song carries on from the same place in it.
      const { rate, loop } = session.player.get();
      next.setRate(rate);
      next.setLoop(loop);
      if (!session.player.clock.atStart())
        next.clock.seekSong(session.player.clock.songTime(performance.now()));
    }
    setCurrent({ songId, source, player: next, videoId: details.id ?? null });
  }
  function show(source: MediaSource) {
    if (session?.source === source) return;
    if (source === 'audio' && audio) put('audio', audio);
    if (source === 'youtube' && youtubeId) put('youtube', { offset: youtubeOffset, id: youtubeId });
  }

  function changeSong(change: (song: Song) => void) {
    mutate((library) => {
      const stored = library.songs.find((item) => item.id === songId);
      if (stored) change(stored);
    });
  }

  /** Keep a chosen file with the song and bring it out. Resolves with what went wrong, or ''. */
  async function addFile(chosen: File): Promise<string> {
    const refusal = refuseAudio(chosen);
    if (refusal) return refusal;
    setAdding(true);
    try {
      const duration = await readDuration(chosen);
      const details: LocalAudio = { name: chosen.name, size: chosen.size, offset: 0, duration };
      await keepAudio(songId, { details, file: chosen });
      setFile((count) => count + 1);
      setAnalysisProblem('');
      setHeld({ songId, audio: details });
      put('audio', details);
      return '';
    } catch (reason) {
      return message(reason, 'That file couldn’t be opened.');
    } finally {
      setAdding(false);
    }
  }

  async function removeFile() {
    if (!audio) return;
    const blob = await readAudioFile(songId).catch(() => null);
    if (session?.source === 'audio') setCurrent(null);
    setHeld({ songId, audio: null });
    setAnalysisProblem('');
    try {
      await dropAudio(songId);
    } catch {
      setHeld({ songId, audio });
      setNotice({ text: 'Couldn’t remove the file' });
      return;
    }
    setNotice({
      text: 'Audio file removed',
      undo:
        blob === null
          ? undefined
          : () =>
              void keepAudio(songId, { details: audio, file: blob }).then(() =>
                setHeld({ songId, audio }),
              ),
    });
  }

  function addYouTube({ id, start }: YouTubeReference) {
    changeSong((stored) => {
      stored.youtubeId = id;
      if (start) stored.youtubeOffset = tidyOffset(start);
      else delete stored.youtubeOffset;
    });
    put('youtube', { offset: tidyOffset(start ?? 0), id });
  }

  function unlinkYouTube() {
    if (!youtubeId) return;
    const before = { youtubeId, youtubeOffset: song?.youtubeOffset };
    if (session?.source === 'youtube') setCurrent(null);
    changeSong((stored) => {
      delete stored.youtubeId;
      delete stored.youtubeOffset;
    });
    setNotice({
      text: 'YouTube video unlinked',
      undo: () =>
        changeSong((stored) => {
          // Another linked since stays.
          if (!stored.youtubeId) Object.assign(stored, before);
        }),
    });
  }

  /** Say where bar 1 falls in the recording on the stage. A jump, unlike a nudge, offers Undo. */
  function setOffset(seconds: number, jump = false) {
    if (!session) return;
    const before = session.player.get().offset;
    const offset = tidyOffset(seconds);
    session.player.setOffset(offset);
    if (session.source === 'youtube')
      changeSong((stored) => {
        stored.youtubeOffset = offset;
      });
    else {
      setHeld((now) => (now?.audio ? { songId, audio: { ...now.audio, offset } } : now));
      updateAudio(songId, { offset }).catch(() => {});
    }
    if (jump && offset !== before)
      setNotice({ text: `Bar 1 set to ${preciseTime(offset)}`, undo: () => setOffset(before) });
  }

  return {
    session,
    /** What the chart follows while the recording is out. */
    clock: player && !failed ? player.clock : null,
    audio,
    youtubeId,
    /** The one to bring out first. */
    saved: (audio ? 'audio' : youtubeId ? 'youtube' : null) as MediaSource | null,
    temporary: audio !== null && isTemporary(songId),
    adding,
    analysing,
    analysisProblem,
    show,
    hide: useCallback(() => setCurrent(null), []),
    sheetOpen,
    openSheet: useCallback(() => setSheetOpen(true), []),
    closeSheet: () => {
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
  };
}
export type ReferenceMedia = ReturnType<typeof useReferenceMedia>;

/** What a player is doing, for controls to show. */
export function usePlayerState(player: ReferencePlayer) {
  return useSyncExternalStore(player.subscribe, player.get, player.get);
}
