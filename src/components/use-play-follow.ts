'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { prefersReducedMotion } from '@/lib/motion';
import {
  countInBeat,
  followScrollTarget,
  formatElapsed,
  scrubPoint,
  timeAtY,
  positionAt,
  segmentStart,
  stepFollow,
  type FollowSegment,
  type FollowTimeline,
  type Tempo,
} from '@/lib/play-follow';
import { spineLoopSpan } from '@/lib/reference-media/loop';
import type { MediaClock } from '@/lib/reference-media/player';
import type { ChartPlayheadController } from './score-stage';

export type PlayStatus = 'idle' | 'countin' | 'playing' | 'paused' | 'ended';

export type PlayFollowState = {
  status: PlayStatus;
  /** False once the reader scrolls by hand: the timer runs on, the page stays put. */
  following: boolean;
};

/** The ticking readout, kept out of React state so only the shelf re-renders each second. */
export type PlayReadout = {
  index: number;
  bar: number | null;
  /** Whole elapsed seconds. */
  seconds: number;
  /** The section near the top of the screen, offered as "From here" while not following. */
  hereIndex: number;
  /** The beat of the count-in bar (1-based), while counting in. */
  countBeat: number | null;
  /** Live instantaneous tempo during a gradual tempo ramp; null when steady or in a fermata. */
  liveTempo: Tempo | null;
  /** Tenths of a second remaining in a timed fermata hold; null outside fermatas. */
  fermataLeft: number | null;
  /** 0–100 integer progress percentage through a timed fermata hold. */
  fermataProgress: number | null;
  /** 1-based beat of a fermata's optional 1-bar re-entry count-in; null otherwise. */
  fermataCueBeat: number | null;
};

export type PlayReadoutStore = {
  get: () => PlayReadout;
  subscribe: (listener: () => void) => () => void;
};

const IDLE: PlayFollowState = { status: 'idle', following: true };
const START: PlayReadout = {
  index: 0,
  bar: null,
  seconds: 0,
  hereIndex: 0,
  countBeat: null,
  liveTempo: null,
  fermataLeft: null,
  fermataProgress: null,
  fermataCueBeat: null,
};

function createReadoutStore() {
  let value = START;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (next: PlayReadout) => {
      if (
        next.index === value.index &&
        next.bar === value.bar &&
        next.seconds === value.seconds &&
        next.hereIndex === value.hereIndex &&
        next.countBeat === value.countBeat &&
        next.liveTempo?.bpm === value.liveTempo?.bpm &&
        next.liveTempo?.meter === value.liveTempo?.meter &&
        next.liveTempo?.unit === value.liveTempo?.unit &&
        next.fermataLeft === value.fermataLeft &&
        next.fermataProgress === value.fermataProgress &&
        next.fermataCueBeat === value.fermataCueBeat
      )
        return;
      value = next;
      for (const listener of listeners) listener();
    },
  };
}

/** Subscribe to the ticking readout of `usePlayFollow`. */
export function usePlayReadout(store: PlayReadoutStore): PlayReadout {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

type Rect = { top: number; bottom: number };

/** The count-in run before the timer: its length in beats, and the number shown per beat. */
export type CountIn = {
  beats: number;
  beatSeconds: number;
  /** The readout number for 0-based beat `index` (a called count-in reads 1 … 2 … 1 2 3 4). */
  labelOf: (index: number) => number;
};

/** Allowance for the click's audio start after a tap. */
const COUNT_IN_LATENCY = 0.05;

/** Where a recording has the song. It keeps no count-in, and plays on past the end of the chart. */
function mediaStatus(media: MediaClock, time: number, total: number): PlayStatus {
  if (media.running()) return 'playing';
  if (media.ended() || time >= total) return 'ended';
  return media.atStart() ? 'idle' : 'paused';
}

/** Keys that scroll the page by hand. Space only counts away from controls. */
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', 'Space']);

/**
 * Play and follow. Runs a silent song timer over `timeline`, and while it runs, slowly scrolls
 * the window so the estimated section (found in `rootRef` by `data-section-id`, or by its lyric
 * lines in the lyrics view) and its neighbours stay in view. `playheadRef` is the chart spine's
 * playhead layer; it is moved with transforms only. With `media` a recording's clock stands in
 * for the silent timer, and Play, Pause and From here work the recording.
 */
export function usePlayFollow({
  timeline,
  rootRef,
  lineAnchors = true,
  media = null,
  scorePlayheadRef,
}: {
  timeline: FollowTimeline | null;
  rootRef: RefObject<HTMLElement | null>;
  /**
   * Whether `[data-line-index]` elements are the main source's lines. False when the lyrics
   * view shows assembled section copies, whose indices don't match the timeline.
   */
  lineAnchors?: boolean;
  media?: MediaClock | null;
  /** Keep a playing score in view and repaint it on paused seeks. */
  scorePlayheadRef?: RefObject<ChartPlayheadController | null>;
}) {
  const [state, setState] = useState<PlayFollowState>(IDLE);
  const [readout] = useState(createReadoutStore);
  const playheadRef = useRef<HTMLSpanElement>(null);
  const currentRow = useRef<HTMLElement | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const drag = useRef<{
    y: number;
    offset: number;
    handle: number;
    direction: number;
    resume: boolean;
  } | null>(null);
  const releasePointer = useRef<(() => void) | null>(null);
  // A deliberate seek to zero while paused keeps the transport and handle available.
  const pausedSeek = useRef<{ cueOffset: number } | null>(null);
  // Where the chart last sent the recording. Adding and removing the offset can leave its clock
  // a rounding error short of that, in the section before.
  const sought = useRef<number | null>(null);
  // Section rows by ID, re-queried only when React replaces or removes one.
  const rows = useRef(new Map<string, HTMLElement>());
  const hereAt = useRef(0);
  const published = useRef(IDLE);
  const countIn = useRef<CountIn | null>(null);
  const timelineRef = useRef(timeline);
  const mediaRef = useRef(media);
  useLayoutEffect(() => {
    timelineRef.current = timeline;
    mediaRef.current = media;
  });
  // Elapsed seconds banked at the last pause, plus the clock it has been running from since.
  const clock = useRef<{ base: number; startedAt: number | null }>({ base: 0, startedAt: null });
  const followingRef = useRef(true);
  // The follow's own scroll: where it has the page (fractional), how fast it is moving, the
  // part of a pixel it shows by shifting the sheet (the window only scrolls by whole steps),
  // and the total distance it has scrolled the window itself, to tell a reader's scroll apart.
  const scroll = useRef({
    pos: 0,
    velocity: 0,
    shift: 0,
    own: 0,
    repositionUntil: 0,
    gliding: false,
    /** Song time at the last frame. */
    time: 0,
  });
  // Set by Play, Resume and From here: go straight to the estimated point in one move.
  const reposition = useRef(false);
  // Bumped whenever following (re)starts, so a hand-scroll check from before it is ignored.
  const epoch = useRef(0);
  // The current segment's lyric lines, marked on the page while the transport shows.
  const marked = useRef<{ key: string; elements: HTMLElement[]; at: number }>({
    key: '',
    elements: [],
    at: 0,
  });
  /** Clear the current-line mark and its sheet's dimming. */
  const unmark = useCallback(() => {
    for (const element of marked.current.elements) {
      delete element.dataset.followCurrent;
      const sheet = element.closest<HTMLElement>('[data-follow-lines]');
      if (sheet) delete sheet.dataset.followLines;
    }
  }, []);
  const lineAnchorsRef = useRef(lineAnchors);
  useLayoutEffect(() => {
    lineAnchorsRef.current = lineAnchors;
  });

  const elapsed = useCallback((now: number) => {
    if (mediaRef.current) {
      const time = mediaRef.current.songTime(now);
      const to = sought.current;
      return to !== null && Math.abs(time - to) < 1e-6 ? to : time;
    }
    const { base, startedAt } = clock.current;
    return startedAt === null ? base : base + (now - startedAt) / 1000;
  }, []);

  const rowOf = useCallback(
    (segment: FollowSegment | undefined): HTMLElement | null => {
      const root = rootRef.current;
      if (!segment || !root) return null;
      const cached = rows.current.get(segment.id);
      if (cached?.isConnected && root.contains(cached)) return cached;
      const row = root.querySelector<HTMLElement>(`[data-section-id="${CSS.escape(segment.id)}"]`);
      if (row) rows.current.set(segment.id, row);
      else rows.current.delete(segment.id);
      return row;
    },
    [rootRef],
  );

  /** Find a segment's box on screen; sections without lines borrow a neighbour's edge. */
  /** A segment's own box on screen: its chart row, else its first to last lyric line. */
  const ownRect = useCallback(
    (segment: FollowSegment | undefined): Rect | null => {
      const root = rootRef.current;
      if (!segment || !root) return null;
      const row = rowOf(segment);
      if (row) return row.getBoundingClientRect();
      if (!lineAnchorsRef.current || !segment.lines || segment.lines.end <= segment.lines.start)
        return null;
      const first = root.querySelector<HTMLElement>(`[data-line-index="${segment.lines.start}"]`);
      const last = root.querySelector<HTMLElement>(`[data-line-index="${segment.lines.end - 1}"]`);
      if (!first || !last) return null;
      return {
        top: first.getBoundingClientRect().top,
        bottom: last.getBoundingClientRect().bottom,
      };
    },
    [rootRef, rowOf],
  );

  const anchorAt = useCallback(
    (segments: FollowSegment[], index: number): Rect | null => {
      const own = (i: number) => ownRect(segments[i]);
      const direct = own(index);
      if (direct) return direct;
      for (let i = index - 1; i >= 0; i--) {
        const rect = own(i);
        if (rect) return { top: rect.bottom, bottom: rect.bottom };
      }
      for (let i = index + 1; i < segments.length; i++) {
        const rect = own(i);
        if (rect) return { top: rect.top, bottom: rect.top };
      }
      return null;
    },
    [ownRect],
  );

  /** The visible reading band between what is pinned to the top of the page and the dock. */
  const band = useCallback(() => {
    const page = rootRef.current?.closest('.sheet-page');
    const header = page?.querySelector<HTMLElement>(':scope > .sheet-head') ?? null;
    const stage = page?.querySelector('[data-reference-stage]')?.getBoundingClientRect();
    const headSticks = Boolean(
      header && (!stage || getComputedStyle(header).position === 'sticky'),
    );
    // Beside a recording on a small screen the header scrolls away with the page.
    const head = header && headSticks ? header.getBoundingClientRect() : undefined;
    const dock = document.querySelector('.pill-dock-stage')?.getBoundingClientRect();
    // On a phone on its side a video stands beside the chart, not above it.
    const sheet = rootRef.current?.getBoundingClientRect();
    const centre = sheet ? sheet.left + sheet.width / 2 : 0;
    const above = stage && stage.right > centre ? stage.bottom : 0;
    const top = Math.max(0, head?.bottom ?? 0, above);
    const bottom = Math.min(window.innerHeight, dock && dock.top > top ? dock.top : Infinity);
    return {
      top,
      height: Math.max(80, bottom - top),
      scrollingHeader:
        header && !headSticks && !document.documentElement.dataset.scrollLocked ? header : null,
    };
  }, [rootRef]);

  /**
   * Show the follow's part-pixel by moving the sheet up that much. Browsers scroll by whole
   * pixels (Safari) or device pixels, so a slow glide by scrolling alone steps a pixel at a
   * time; a composited transform carries the rest smoothly. 0 hands the sheet back.
   */
  const shiftedHeader = useRef<HTMLElement | null>(null);
  const setShift = useCallback(
    (shift: number, header: HTMLElement | null = null) => {
      const s = scroll.current;
      const root = rootRef.current;
      const value = shift ? `translate3d(0, ${(-shift).toFixed(3)}px, 0)` : '';
      if (root && root.style.transform !== value) root.style.transform = value;
      // When the song header scrolls away with the page below a pinned recording, carry its
      // sub-pixel shift too so it glides as smoothly as the chart underneath.
      const prevHeader = shiftedHeader.current;
      if (prevHeader && prevHeader !== header) prevHeader.style.transform = '';
      if (header && value) {
        if (header.style.transform !== value) header.style.transform = value;
        shiftedHeader.current = header;
      } else {
        if (header && header.style.transform) header.style.transform = '';
        shiftedHeader.current = null;
      }
      s.shift = root ? shift : 0;
    },
    [rootRef],
  );

  /** Mark the current segment's lyric lines (`key` empty clears the mark). */
  const markLines = useCallback(
    (segment: FollowSegment | undefined, show: boolean, now: number) => {
      const lines = show && lineAnchorsRef.current ? segment?.lines : null;
      const key = lines && lines.end > lines.start ? `${lines.start}:${lines.end}` : '';
      const mark = marked.current;
      // Views remount their lines: look again a few times a second until they're found.
      const stale =
        key !== '' &&
        (!mark.elements.length || !mark.elements[0].isConnected) &&
        now - mark.at > 250;
      if (key === mark.key && !stale) return;
      unmark();
      const elements: HTMLElement[] = [];
      const root = rootRef.current;
      if (lines && root) {
        for (let i = lines.start; i < lines.end; i++) {
          const element = root.querySelector<HTMLElement>(`[data-line-index="${i}"]`);
          if (!element) continue;
          element.dataset.followCurrent = 'true';
          elements.push(element);
        }
        const sheet = elements[0]?.closest<HTMLElement>('.lyric-sheet');
        if (sheet) sheet.dataset.followLines = 'true';
      }
      marked.current = { key, elements, at: now };
    },
    [rootRef, unmark],
  );

  const scrubFrame = useCallback(
    (line: FollowTimeline, area: ReturnType<typeof band>, dt: number) => {
      const held = drag.current;
      if (!held) return;
      const { top, height, scrollingHeader } = area;
      const s = scroll.current;
      const { y, speed } = scrubPoint(held.y, held.offset, held.handle, top, height);
      held.handle = y;
      // Pulling in from an edge should never scroll against the hand.
      if (speed * held.direction >= 0) held.direction = 0;
      // Include even small trackpad steps without losing our fractional scroll.
      s.pos = window.scrollY + s.shift;
      const media = mediaRef.current;
      const range = media?.songRange();
      const box = (segment: FollowSegment) => rowOf(segment)?.getBoundingClientRect() ?? null;
      if (speed && !held.direction && dt) {
        // Stop when the last reachable point meets the handle, even if the chart
        // continues well beyond the recording (or begins before it).
        const end = positionAt(line, speed > 0 ? (range?.end ?? line.total) : (range?.start ?? 0));
        const row = box(line.segments[end.index]);
        if (!row) return;
        const room = row.top + end.progress * row.height - y;
        const travel = speed * Math.min(dt, 0.05);
        const delta =
          speed > 0 ? Math.min(travel, Math.max(0, room)) : Math.max(travel, Math.min(0, room));
        const limit = document.documentElement.scrollHeight - window.innerHeight;
        s.pos = Math.max(0, Math.min(limit, s.pos + delta));
        const before = window.scrollY;
        window.scrollTo({ top: Math.floor(s.pos), behavior: 'instant' });
        s.own += window.scrollY - before;
        setShift(Math.max(0, Math.min(1, s.pos - window.scrollY)), scrollingHeader);
      }
      const time = timeAtY(line, y, box);
      if (time === null) return;
      if (media) {
        // A recording can have an intro before the first chart row.
        if (time === 0 && media.songTime(performance.now()) < 0) return;
        sought.current = time;
        media.scrubSong(time);
      } else clock.current.base = time;
      if (time > 0 && time < line.total && (!range || (time >= range.start && time <= range.end)))
        return time;
    },
    [rowOf, setShift],
  );

  /** One frame of playback. Returns whether another frame is needed. */
  const step = useCallback(
    (now: number, dt: number): boolean => {
      const line = timelineRef.current;
      const media = mediaRef.current;
      const publish = (status: PlayStatus, following: boolean) => {
        // Re-render the sheet only when the transport's state changes, never per frame.
        if (published.current.status === status && published.current.following === following)
          return;
        published.current = { status, following };
        setState(published.current);
      };
      if (!line) {
        currentRow.current?.removeAttribute('aria-current');
        currentRow.current = null;
      }
      if (!line && media) {
        // Nothing says where its sections are, so the recording plays and the page stays put.
        const t = media.songTime(now);
        setShift(0);
        markLines(undefined, false, now);
        readout.set({ ...START, seconds: Math.floor(Math.max(0, t)) });
        publish(mediaStatus(media, t, Infinity), true);
        return media.running();
      }
      if (!line) {
        // The timeline went away (the last section deleted, the BPM cleared): stop.
        clock.current = { base: 0, startedAt: null };
        followingRef.current = true;
        setShift(0);
        markLines(undefined, false, now);
        readout.set(START);
        if (published.current !== IDLE) {
          published.current = IDLE;
          setState(IDLE);
        }
        return false;
      }

      const area = band();
      const held = drag.current;
      const scrubTime = held ? scrubFrame(line, area, dt) : undefined;
      let t = elapsed(now);
      const running = media ? media.running() : clock.current.startedAt !== null;
      if (!media && running && t >= line.total) {
        clock.current = { base: line.total, startedAt: null };
        t = line.total;
      }
      // A buffered recording goes round its loop without saying so. The page then has to
      // follow it back rather than finish gliding to where it was let go.
      if (t < scroll.current.time - 0.05 && media?.progress()) scroll.current.gliding = false;
      scroll.current.time = t;
      const position = positionAt(line, Math.max(0, t));
      let status: PlayStatus = media
        ? mediaStatus(media, t, line.total)
        : t >= line.total
          ? 'ended'
          : clock.current.startedAt === null
            ? clock.current.base > 0
              ? 'paused'
              : 'idle'
            : t < 0
              ? 'countin'
              : 'playing';

      if (held) status = held.resume ? 'playing' : 'paused';
      else if (status === 'idle' && pausedSeek.current) status = 'paused';

      // A seek by keyboard or on the recording while paused takes the page there once.
      const placing = (status === 'paused' || status === 'idle') && reposition.current;
      const active = status === 'playing' || status === 'countin' || status === 'ended' || placing;

      // Measure all the anchors together before painting the follow.
      const anchor = anchorAt(line.segments, position.index);
      const { top: bandTop, height: bandHeight, scrollingHeader } = area;
      const scrollY = window.scrollY;

      // The spine playhead travels down the current section's row, passing its marker midway.
      const layer = playheadRef.current;
      const activeRow = layer && status !== 'idle' ? rowOf(line.segments[position.index]) : null;
      let playheadY: number | null = null;
      if (layer) {
        const body = layer.parentElement?.getBoundingClientRect();
        const row = activeRow?.getBoundingClientRect();
        if (body && row) {
          // Untimed cues occupy space between rows but share the next downbeat.
          // Keep the handle under the finger there unless the recording clamped it.
          const cueOffset =
            !held && status === 'paused' && position.progress === 0
              ? (pausedSeek.current?.cueOffset ?? 0)
              : 0;
          const point =
            held && scrubTime !== undefined
              ? held.handle
              : row.top + position.progress * row.height - cueOffset;
          playheadY = point - body.top;
        }
      }

      // Nothing to follow (a single section's lyrics are open): stop following, and say so.
      let following = followingRef.current;
      if (following && active && !anchor) {
        following = followingRef.current = false;
        hereAt.current = 0;
      }

      // From here: the section whose box holds a point 30% down the reading band. Checked a
      // few times a second, since it walks every section.
      let hereIndex = readout.get().hereIndex;
      if (!following && now - hereAt.current > 250) {
        hereAt.current = now;
        const probe = bandTop + bandHeight * 0.3;
        // With nothing on the page to point at, "here" is where the timer is.
        // (anchorAt borrows a neighbour's edge, so no anchor means nothing is on the page.)
        hereIndex = anchor ? 0 : position.index;
        // One walk: a segment with no box of its own starts where the last box ended.
        let edge = -Infinity;
        for (let i = 0; anchor && i < line.segments.length; i++) {
          const rect = ownRect(line.segments[i]);
          const top = rect ? rect.top : edge;
          if (top > probe) break;
          if (rect) edge = rect.bottom;
          hereIndex = i;
        }
      }

      // The follow glides from the scroll that suits this segment's start to the one that suits
      // the next, through the segment's time, so it moves continuously at the song's pace.
      let target: number | null = null;
      let pace = 0;
      let anchorPoint: number | null = null;
      let staveOffScreen: boolean | null = null;
      const s = scroll.current;
      if (!held && anchor && following && active && !media?.scrubbing()) {
        // Rows inside the sheet sit `shift` higher on screen than in the document.
        const offset = scrollY + s.shift;
        const n = line.segments.length;
        const rects = new Map<number, Rect | null>();
        const at = (i: number) => {
          if (i < 0 || i >= n) return null;
          if (!rects.has(i)) rects.set(i, anchorAt(line.segments, i));
          return rects.get(i) ?? null;
        };
        const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
        // The scroll for the start of segment `i` (`n`: the end of the song).
        const keyAt = (i: number) => {
          const own = at(Math.min(i, n - 1)) ?? anchor;
          if (i >= n) {
            return followScrollTarget({
              anchor: own.bottom + offset,
              previousTop: own.top + offset,
              nextBottom: own.bottom + offset,
              bandTop,
              bandHeight,
              maxScroll,
            });
          }
          const prev = at(i - 1) ?? own;
          const next = at(i + 1) ?? own;
          // Estimated sections keep the one after next in view too, to absorb the guess.
          const after = line.segments[i].estimated ? (at(i + 2) ?? next) : next;
          return followScrollTarget({
            anchor: own.top + offset,
            previousTop: prev.top + offset,
            nextBottom: Math.max(next.bottom, after.bottom) + offset,
            bandTop,
            bandHeight,
            maxScroll,
          });
        };
        rects.set(position.index, anchor);
        const from = keyAt(position.index);
        const to = keyAt(position.index + 1);
        target = from + position.progress * (to - from);
        // Sent back to its start, or as near as a tap gets, a recording takes the page to its
        // top, as Stop does, unless the first section would be under the dock there.
        if (placing && t <= 0.5 && anchor.bottom + offset <= bandTop + bandHeight) target = 0;
        const duration = line.segments[position.index].duration;
        if (status === 'playing' && duration > 0)
          pace = ((to - from) / duration) * (media?.rate() ?? 1);
        anchorPoint = anchor.top + offset + position.progress * (anchor.bottom - anchor.top);

        // Keep an actively playing score (with its section title / bar label when they fit, else
        // the score or its current stave line) inside the reading band so a looping groove never
        // scrolls behind the header before its last bar finishes. In paired Both view, let the page
        // scroll down once long lyrics in the paired lyrics column need the band.
        const stave = scorePlayheadRef?.current?.activeBox(t, status === 'countin') ?? null;
        if (stave?.length) {
          const margin = Math.min(16, bandHeight * 0.05);
          const room = bandHeight - margin * 2;
          const keep = stave.find((box) => box.bottom - box.top <= room) ?? stave.at(-1)!;
          const docTop = keep.top + offset;
          const docBottom = keep.bottom + offset;
          const low = docBottom - (bandTop + bandHeight - margin);
          const high = docTop - (bandTop + margin);
          const lyrics = rowOf(line.segments[position.index])
            ?.querySelector<HTMLElement>('.timeline-linked-lyrics')
            ?.getBoundingClientRect();
          const lyricPoint = lyrics
            ? lyrics.top + offset + position.progress * lyrics.height
            : null;
          const lyricsEnd = lyrics
            ? lyrics.bottom + offset - (bandTop + bandHeight - margin)
            : -Infinity;
          const rawFloor =
            lyricPoint !== null ? lyricPoint - (bandTop + bandHeight * 0.65) : -Infinity;
          // Only let paired lyrics push past the groove when they actually extend past the band;
          // once they do, keep following them down so the last lines and next section stay clear.
          const floor = lyricsEnd > high ? rawFloor : -Infinity;
          const ceiling = Math.max(high, floor);
          const clamped = Math.max(
            0,
            Math.min(
              maxScroll,
              low <= ceiling ? Math.max(low, Math.min(ceiling, target)) : ceiling,
            ),
          );
          if (clamped !== target) {
            target = clamped;
            pace =
              lyrics && floor > high && status === 'playing' && duration > 0
                ? (lyrics.height / duration) * (media?.rate() ?? 1)
                : 0;
          }
          if (floor > high && lyricPoint !== null) {
            // Once paired lyrics drive the scroll, check off-screen against the lyrics column so
            // stacked silent scores in the left column never trigger repeated smooth jumps.
            anchorPoint = lyricPoint;
          } else {
            // In paired view with tall lyrics, hold rather than snapping back up for a loop just
            // before the lyrics catch up — but never block an explicit Follow/Resume/seek or hold
            // past where the lyrics are heading.
            const soonFloor =
              lyrics && lyrics.height > room && lyricsEnd > high
                ? rawFloor + lyrics.height * 0.15
                : -Infinity;
            const lyricsSoon = !reposition.current && soonFloor > high && s.pos <= soonFloor;
            const clippedTop = !lyricsSoon && keep.top < bandTop - 1;
            const clippedBottom = low <= high && keep.bottom > bandTop + bandHeight + 1;
            staveOffScreen = clippedTop || clippedBottom;
            if (lyricsSoon && target < s.pos) {
              target = s.pos;
              pace = 0;
            }
          }
        }
      }

      // Writes.
      if (target !== null && now >= s.repositionUntil) {
        // Pick up any scroll that wasn't ours (a view switch resetting to the top).
        if (Math.abs(scrollY + s.shift - s.pos) > 4) {
          s.pos = scrollY;
          s.gliding = false;
          s.velocity = 0;
          setShift(0);
        }
        const point = anchorPoint === null ? null : anchorPoint - scrollY - s.shift;
        const offScreen =
          staveOffScreen ?? (point !== null && (point < bandTop || point > bandTop + bandHeight));
        // A release near the dock can be a long way from the usual reading
        // position. Glide back at follow speed, including with reduced motion,
        // for as long as the dot itself stays in view.
        const distant = offScreen || Math.abs(target - s.pos) > bandHeight;
        const dot = anchor!.top + position.progress * (anchor!.bottom - anchor!.top);
        if (
          reposition.current ||
          dot < bandTop ||
          dot > bandTop + bandHeight ||
          (!offScreen && Math.abs(target - s.pos) < bandHeight / 4)
        )
          s.gliding = false;
        const far = reposition.current || (distant && !s.gliding);
        reposition.current = false;
        if (far && Math.abs(target - scrollY) > 2) {
          // After Play, Resume, From here or a view switch, or whenever the estimated point is
          // off screen: one deliberate move straight there, never a slow catch-up.
          const reduced = prefersReducedMotion();
          setShift(0);
          window.scrollTo({ top: target, behavior: reduced ? 'instant' : 'smooth' });
          s.pos = target;
          s.velocity = 0;
          s.repositionUntil = now + (reduced ? 50 : 900);
        } else {
          const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
          const next = stepFollow(s, target, pace, dt);
          s.pos = Math.max(0, Math.min(next.pos, maxScroll));
          s.velocity = next.velocity;
          // Scroll the whole pixels, then shift the sheet by whatever part of one is left.
          let placed = scrollY;
          if (s.pos < scrollY || s.pos >= scrollY + 1) {
            window.scrollTo({ top: Math.floor(s.pos), behavior: 'instant' });
            placed = window.scrollY;
            s.own += placed - scrollY;
          }
          setShift(Math.max(0, Math.min(1, s.pos - placed)), scrollingHeader);
        }
      } else if (!held && target === null) {
        s.velocity = 0;
        setShift(0);
        if (placing) reposition.current = false;
      }

      if (currentRow.current !== activeRow) {
        currentRow.current?.removeAttribute('aria-current');
        activeRow?.setAttribute('aria-current', 'step');
        currentRow.current = activeRow;
      }
      if (layer) {
        layer.toggleAttribute('data-scrubbing', !!held);
        layer.dataset.state = status;
        layer.dataset.following = String(following);
        // The spine draws the trail above the dot (a pseudo-element of the spine itself, so it
        // shares the spine's exact position and sits under the markers just as the spine does).
        const spine = layer.previousElementSibling;
        if (spine instanceof HTMLElement) {
          spine.dataset.follow = status;
          const activeLoop = media?.loop?.() ?? null;
          const bodyRect = layer.parentElement?.getBoundingClientRect();
          const span =
            activeLoop && bodyRect
              ? spineLoopSpan(line, activeLoop, (seg) => {
                  const r = rowOf(seg)?.getBoundingClientRect();
                  return r ? { top: r.top - bodyRect.top, bottom: r.bottom - bodyRect.top } : null;
                })
              : null;
          if (span) {
            spine.dataset.loop = 'true';
            spine.style.setProperty('--loop-top', `${Math.max(0, span.top).toFixed(1)}px`);
            spine.style.setProperty(
              '--loop-height',
              `${Math.max(2, span.bottom - span.top).toFixed(1)}px`,
            );
          } else {
            delete spine.dataset.loop;
            spine.style.removeProperty('--loop-top');
            spine.style.removeProperty('--loop-height');
          }
        }
        // Back at the start the playhead fades out where it is rather than jumping up first.
        if (playheadY !== null && status !== 'idle') {
          if (spine instanceof HTMLElement)
            spine.style.setProperty('--follow-y', `${Math.max(0, playheadY).toFixed(1)}px`);
          const head = layer.firstElementChild as HTMLElement;
          const caption = head.nextElementSibling as HTMLElement | null;
          const y = playheadY.toFixed(1);
          head.style.transform = `translate3d(0, ${y}px, 0)`;
          if (held && caption) {
            caption.style.transform = `translate3d(0, ${y}px, 0) translateY(-50%)`;
            const { label: name, estimated, assumed } = line.segments[position.index];
            const bar =
              t < 0 || position.bar === null
                ? ''
                : ` · ${estimated && !assumed ? '~' : ''}bar ${position.bar}`;
            if (caption.firstElementChild!.textContent !== name)
              caption.firstElementChild!.textContent = name;
            if (caption.lastElementChild!.textContent !== bar)
              caption.lastElementChild!.textContent = bar;
          }
          const seconds = Math.max(0, Math.min(line.total, Math.floor(t)));
          const label = `${line.segments[position.index].label}, ${formatElapsed(seconds)}`;
          if (head.getAttribute('aria-valuetext') !== label) {
            head.setAttribute('aria-valuenow', String(seconds));
            head.setAttribute('aria-valuetext', label);
          }
        }
      }
      // Marked while the timer runs; a pause (Edit cues among them) hands the page back.
      markLines(line.segments[position.index], status === 'playing' || status === 'countin', now);
      const count = countIn.current;
      readout.set({
        index: position.index,
        // A recording may take a while to reach bar 1.
        bar: media && t < 0 ? null : position.bar,
        seconds: Math.floor(Math.max(0, t)),
        hereIndex,
        countBeat:
          status === 'countin' && count
            ? count.labelOf(countInBeat(t, count.beats, count.beatSeconds) - 1)
            : null,
        liveTempo: media && t < 0 ? null : position.tempo,
        fermataLeft:
          position.fermataLeft === null || (media && t < 0)
            ? null
            : Math.round(position.fermataLeft * 10) / 10,
        fermataProgress:
          position.fermataLeft === null || (media && t < 0)
            ? null
            : Math.round(position.progress * 100),
        fermataCueBeat: media && t < 0 ? null : position.fermataCueBeat,
      });
      publish(status, following);

      // Keep going while the clock runs; a pause or the end paints one last frame and hands any
      // sub-pixel transform back so scroll-locked overlays aren't overridden while stopped.
      if (held) return true;
      const more = media
        ? running || (placing && reposition.current)
        : clock.current.startedAt !== null;
      if (!more) setShift(0);
      return more;
    },
    [
      anchorAt,
      band,
      elapsed,
      scorePlayheadRef,
      markLines,
      ownRect,
      scrubFrame,
      readout,
      rowOf,
      setShift,
    ],
  );
  const stepRef = useRef(step);
  useLayoutEffect(() => {
    stepRef.current = step;
  });

  // One animation loop at a time: `schedule` starts it when it isn't running, and it runs
  // while the clock does. A pause or the end paints one last frame.
  const frame = useRef(0);
  const schedule = useCallback(() => {
    if (frame.current) return;
    let last = 0;
    const loop = (now: number) => {
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      frame.current = stepRef.current(now, dt) ? requestAnimationFrame(loop) : 0;
    };
    frame.current = requestAnimationFrame(loop);
  }, []);
  // Paint once whenever the timeline changes (it may have gone away).
  useEffect(() => {
    schedule();
  }, [schedule, timeline]);
  // A recording takes over from the timer, which starts afresh once it is put away.
  useEffect(() => {
    if (!media) return;
    clock.current = { base: 0, startedAt: null };
    const unsubscribe = media.subscribe((event) => {
      if (!drag.current && (event === 'move' || event === 'seek' || event === 'start'))
        scroll.current.gliding = false;
      if (!drag.current && (event === 'start' || event === 'seek')) {
        pausedSeek.current = null;
        followingRef.current = true;
        reposition.current = true;
        epoch.current++;
        scroll.current.pos = window.scrollY + scroll.current.shift;
      }
      schedule();
    });
    schedule();
    return () => {
      unsubscribe();
      followingRef.current = true;
      schedule();
    };
  }, [media, schedule]);
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      unmark();
      setShift(0);
    },
    [setShift, unmark],
  );

  // Start only on deliberate movement. The follow frame reads the latest pointer
  // position, even when the finger is stationary at an edge.
  function onPointerDown(event: ReactPointerEvent<HTMLSpanElement>) {
    if (
      !enabled ||
      !event.isPrimary ||
      event.button !== 0 ||
      releasePointer.current ||
      media?.scrubbing() ||
      !timeline
    )
      return;
    event.preventDefault();
    const { pointerId, clientY: startY } = event;
    const head: HTMLSpanElement = event.currentTarget;
    head.setPointerCapture(pointerId);
    const controller = new AbortController();
    const { signal } = controller;
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      if (drag.current) {
        if (drag.current.direction * (e.clientY - drag.current.y) < 0) drag.current.direction = 0;
        drag.current.y = e.clientY;
        return;
      }
      if (Math.abs(e.clientY - startY) < 3) return;
      const resume = media ? media.running() : clock.current.startedAt !== null;
      // A long press can span several beats before the first deliberate move.
      const box = head.getBoundingClientRect();
      const handle = box.top + box.height / 2;
      drag.current = {
        y: e.clientY,
        offset: startY - handle,
        handle,
        direction: Math.sign(e.clientY - startY),
        resume,
      };
      if (media) media.scrubStart();
      else clock.current = { base: elapsed(performance.now()), startedAt: null };
      const s = scroll.current;
      window.scrollTo({ top: window.scrollY, behavior: 'instant' });
      s.pos = window.scrollY + s.shift;
      s.velocity = 0;
      s.repositionUntil = 0;
      reposition.current = false;
      followingRef.current = true;
      epoch.current++;
      setScrubbing(true);
      schedule();
    };
    const finish = () => {
      controller.abort();
      releasePointer.current = null;
      if (head.hasPointerCapture(pointerId)) head.releasePointerCapture(pointerId);
      const held = drag.current;
      if (!held) return;
      // The last move can arrive between frames. Land on it before sound restarts.
      const target = scrubFrame(timeline, band(), 0);
      // A paused drop in a run of cues stays where it was released, even if
      // the next timed row is still below the screen.
      pausedSeek.current = held.resume ? null : { cueOffset: 0 };
      if (pausedSeek.current && target !== undefined) {
        const { index, progress } = positionAt(timeline, target);
        if (progress === 0) {
          const row = rowOf(timeline.segments[index])?.getBoundingClientRect();
          if (row) pausedSeek.current.cueOffset = Math.max(0, row.top - held.handle);
        }
      }
      if (media) media.scrubEnd();
      else
        clock.current = {
          base: clock.current.base,
          startedAt: held.resume ? performance.now() : null,
        };
      scroll.current.gliding = true;
      scroll.current.time = elapsed(performance.now());
      epoch.current++;
      drag.current = null;
      setScrubbing(false);
      schedule();
    };
    releasePointer.current = finish;
    head.addEventListener('pointermove', move, { signal });
    head.addEventListener(
      'pointerup',
      (e) => {
        if (e.pointerId !== pointerId) return;
        move(e);
        finish();
      },
      { signal },
    );
    const cancel = (e: PointerEvent) => {
      if (e.pointerId === pointerId) finish();
    };
    head.addEventListener('pointercancel', cancel, { signal });
    head.addEventListener('lostpointercapture', cancel, { signal });
    window.addEventListener('blur', finish, { signal });
  }

  const attachPlayhead = useCallback(
    (element: HTMLSpanElement | null) => {
      if (!element) releasePointer.current?.();
      scroll.current.gliding = false;
      playheadRef.current = element;
      if (element) schedule();
    },
    [schedule],
  );
  useLayoutEffect(() => {
    pausedSeek.current = null;
    scroll.current.gliding = false;
    return () => releasePointer.current?.();
  }, [media, timeline]);

  function onKeyDown(event: ReactKeyboardEvent) {
    if (
      !enabled ||
      !timeline ||
      media?.scrubbing() ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      drag.current
    )
      return;
    const t = elapsed(performance.now());
    const keys: Record<string, number> = {
      ArrowDown: t + 1,
      ArrowRight: t + 1,
      ArrowUp: t - 1,
      ArrowLeft: t - 1,
      PageDown: t + 10,
      PageUp: t - 10,
      Home: 0,
      End: timeline.total,
    };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    const to = Math.max(Math.min(t, 0), Math.min(Math.max(timeline.total, t), keys[event.key]));
    if (media) {
      sought.current = to;
      media.seekSong(to);
    } else
      clock.current = {
        base: to,
        startedAt: clock.current.startedAt === null ? null : performance.now(),
      };
    const paused = media ? !media.running() : clock.current.startedAt === null;
    pausedSeek.current = paused ? { cueOffset: 0 } : null;
    if (!media && pausedSeek.current) scorePlayheadRef?.current?.repaint();
    scroll.current.repositionUntil = 0;
    followingRef.current = true;
    reposition.current = true;
    epoch.current++;
    schedule();
  }

  /** Start from `from` seconds after `lead` seconds (the count-in). */
  const start = useCallback(
    (from: number, lead = 0) => {
      pausedSeek.current = null;
      clock.current = { base: from, startedAt: performance.now() + lead * 1000 };
      followingRef.current = true;
      reposition.current = true;
      epoch.current++;
      scroll.current.pos = window.scrollY + scroll.current.shift;
      schedule();
    },
    [schedule],
  );

  /** Play, or resume when paused. `count` is the count-in bar to run first, from the start. */
  const play = useCallback(
    (count?: CountIn) => {
      const line = timelineRef.current;
      const media = mediaRef.current;
      if (drag.current) {
        drag.current.resume = true;
        media?.play();
        return;
      }
      if (media) {
        // Stopped after the chart's last bar, it has some of its own ending left to play.
        if (published.current.status === 'ended' && !media.ended()) media.restart();
        media.play();
        return;
      }
      if (!line) return;
      // Paused is a stopped clock part-way through; at the end it plays again from the top.
      const { base, startedAt } = clock.current;
      const paused = startedAt === null && base > 0 && base < line.total;
      countIn.current = paused ? null : (count ?? null);
      if (paused) start(base);
      else start(0, count ? count.beats * count.beatSeconds + COUNT_IN_LATENCY : 0);
    },
    [start],
  );

  const pause = useCallback(() => {
    if (drag.current) drag.current.resume = false;
    mediaRef.current?.pause();
    releasePointer.current?.();
    if (mediaRef.current) return;
    const t = elapsed(performance.now());
    // Pausing during the count-in goes back to the start.
    clock.current = { base: Math.max(0, t), startedAt: null };
    schedule();
  }, [elapsed, schedule]);

  const stop = useCallback(() => {
    if (releasePointer.current) pause();
    pausedSeek.current = null;
    mediaRef.current?.restart();
    clock.current = { base: 0, startedAt: null };
    followingRef.current = true;
    reposition.current = false;
    schedule();
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'instant' : 'smooth' });
  }, [pause, schedule]);

  const resume = useCallback(() => {
    followingRef.current = true;
    reposition.current = true;
    epoch.current++;
    scroll.current.pos = window.scrollY + scroll.current.shift;
    schedule();
  }, [schedule]);

  const fromHere = useCallback(() => {
    const line = timelineRef.current;
    if (!line) return;
    const from = segmentStart(line, readout.get().hereIndex);
    const media = mediaRef.current;
    if (media) {
      media.seekSong(from);
      media.play();
    } else start(from);
  }, [readout, start]);

  // Scrolling by hand wins: the timer runs on, the page stops following until Resume.
  const running = state.status === 'playing' || state.status === 'countin';
  useEffect(() => {
    if (!running) return;
    const outsideControls = (target: EventTarget | null) =>
      !(
        target instanceof Element &&
        target.closest('.pill-dock-stage, [data-reference-stage], dialog, .timeline-follow')
      );
    const release = () => {
      if (drag.current || !followingRef.current) return;
      followingRef.current = false;
      hereAt.current = 0;
      // Hand back a far move still in flight, so the reader's own scroll lands.
      if (performance.now() < scroll.current.repositionUntil) {
        scroll.current.repositionUntil = 0;
        window.scrollTo({ top: window.scrollY, behavior: 'instant' });
      }
      schedule();
    };
    // The wheel scrolls the page wherever the pointer is, the dock included. It counts only
    // once the page has actually moved from where following left it, so a chart that fits
    // the screen, or a wheel past either end, keeps following. (The browser may scroll
    // before or after the event arrives, so look again shortly after.)
    let disposed = false;
    const onWheel = (event: WheelEvent) => {
      if (event.target instanceof Element && event.target.closest('dialog')) return;
      // Measured from the whole-pixel scroll following left, less its own scrolling since, as
      // it keeps gliding meanwhile: only movement it didn't make counts.
      const s = scroll.current;
      const from = s.pos - s.shift - s.own;
      const since = epoch.current;
      const moved = () => {
        const reader = window.scrollY - scroll.current.own - from;
        if (!disposed && since === epoch.current && Math.abs(reader) > 1) release();
      };
      moved();
      window.setTimeout(moved, 120);
    };
    // A touch counts once it drags vertically, so taps and sideways view swipes don't.
    let touch: { x: number; y: number } | null = null;
    const onTouchStart = (event: TouchEvent) => {
      const point = event.touches[0];
      touch =
        point && event.touches.length === 1 && outsideControls(event.target)
          ? { x: point.clientX, y: point.clientY }
          : null;
    };
    const onTouchMove = (event: TouchEvent) => {
      const point = event.touches[0];
      if (!touch || !point) return;
      const dx = Math.abs(point.clientX - touch.x);
      const dy = Math.abs(point.clientY - touch.y);
      if (dy > 10 && dy > dx) release();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      // A handled key (the count-in pedal) scrolled nothing.
      if (event.defaultPrevented) return;
      if (!SCROLL_KEYS.has(event.code) || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      if (
        target?.closest(
          'input, textarea, select, [contenteditable], dialog, [role="slider"], [role="separator"]',
        )
      )
        return;
      if (event.code === 'Space' && target?.closest('button, a')) return;
      release();
    };
    // Dragging the page scrollbar lands on the root element.
    const onPointerDown = (event: PointerEvent) => {
      if (event.target === document.documentElement) release();
    };
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      disposed = true;
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [running, schedule]);

  // Rows move when the page resizes or fonts load; repaint the playhead while it shows.
  const visible = state.status !== 'idle';
  useEffect(() => {
    const root = rootRef.current;
    if (!visible || !root || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => schedule());
    observer.observe(root);
    return () => observer.disconnect();
  }, [rootRef, schedule, visible]);

  /** The current run of the clock: a new object whenever it starts, pauses or stops. */
  const run = useCallback(() => mediaRef.current?.run() ?? clock.current, []);

  const enabled = visible && state.status !== 'countin';
  useLayoutEffect(() => {
    if (!enabled) (playheadRef.current?.firstElementChild as HTMLElement | null)?.blur();
  }, [enabled]);
  const playhead = timeline
    ? {
        attach: attachPlayhead,
        enabled,
        total: timeline.total,
        onPointerDown,
        onKeyDown,
      }
    : undefined;
  return {
    ...state,
    scrubbing,
    playhead,
    readout,
    play,
    pause,
    stop,
    resume,
    fromHere,
    run,
    elapsed,
  };
}
