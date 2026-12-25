'use client';

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import {
  ExternalLink,
  Gauge,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { durationLabel } from '@/lib/format';
import type { Role } from '@/lib/model-core';
import { prefersReducedMotion } from '@/lib/motion';
import { formatElapsed, type FollowTimeline, type Tempo } from '@/lib/play-follow';
import { peakPyramid } from '@/lib/reference-media/peaks';
import type { MediaSource, ReferencePlayer } from '@/lib/reference-media/player';
import {
  HEIGHTS,
  nextHeight,
  readStage,
  settle,
  tallest,
  writeStage,
  type StageLook,
} from '@/lib/reference-media/stage';
import {
  beatGrid,
  clamp,
  mediaSections,
  nextRate,
  placeText,
  RATES,
  sectionAt,
  toMedia,
  type MediaSection,
} from '@/lib/reference-media/sync';
import {
  drawTape,
  PIXELS_PER_SECOND,
  tapeMiddle,
  ZOOMS,
  type TapeColours,
} from '@/lib/reference-media/tape';
import { youTubeWatchUrl } from '@/lib/reference-media/youtube';
import { createYouTubeEngine } from '@/lib/reference-media/youtube-engine';
import { usePlayerState, type ReferenceMedia, type ReferenceSession } from './use-reference-media';
import styles from './reference-media.module.css';

type Paint = (time: number, now: number) => boolean | void;

/**
 * One loop for everything on the stage that moves. It runs while the recording does (or while a
 * painter asks for another frame) and writes to the page directly, never through React.
 */
function useFrames(player: ReferencePlayer) {
  const painters = useRef(new Set<Paint>());
  const frame = useRef(0);
  const schedule = useCallback(() => {
    if (frame.current) return;
    const loop = (now: number) => {
      player.tick(performance.now());
      const time = player.time(now);
      let more = player.running();
      for (const paint of painters.current) if (paint(time, now)) more = true;
      frame.current = more ? requestAnimationFrame(loop) : 0;
    };
    frame.current = requestAnimationFrame(loop);
  }, [player]);
  useEffect(() => {
    const unsubscribe = player.subscribe(schedule);
    schedule();
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [player, schedule]);
  const add = useCallback(
    (paint: Paint) => {
      painters.current.add(paint);
      schedule();
      return () => {
        painters.current.delete(paint);
      };
    },
    [schedule],
  );
  return useMemo(() => ({ add, schedule }), [add, schedule]);
}
type Frames = ReturnType<typeof useFrames>;

/** A press that moves less than this is a tap. */
const TAP = 4;

/**
 * Keep a drag from selecting words on the page, which in Safari the next drag would carry off
 * instead. What is pressed still takes the keyboard.
 */
function selectNothing(event: MouseEvent<HTMLElement>) {
  event.preventDefault();
  event.currentTarget.focus({ preventScroll: true });
}

/** Drag to move through the recording, or tap a place to go there. */
function useScrub(
  player: ReferencePlayer,
  /** The moment a drag has reached. */
  dragged: (event: { x: number; startX: number; startTime: number; box: DOMRect }) => number,
  /** The moment under a tap. */
  tapped: (x: number, box: DOMRect) => number,
) {
  const press = useRef<{ id: number; x: number; time: number; box: DOMRect; moved: boolean }>(null);
  const finish = (event: PointerEvent<HTMLElement>, keep: boolean) => {
    const held = press.current;
    if (!held || held.id !== event.pointerId) return;
    press.current = null;
    if (held.moved) player.scrubEnd(keep);
    else if (keep) player.seek(tapped(event.clientX - held.box.left, held.box));
  };
  // Put away in the middle of a drag, it lets go.
  useEffect(
    () => () => {
      if (press.current?.moved) player.scrubEnd(false);
    },
    [player],
  );
  return {
    onMouseDown: selectNothing,
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (event.button !== 0 || press.current) return;
      press.current = {
        id: event.pointerId,
        x: event.clientX,
        time: player.time(performance.now()),
        box: event.currentTarget.getBoundingClientRect(),
        moved: false,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      const held = press.current;
      if (!held || held.id !== event.pointerId) return;
      if (!held.moved) {
        if (Math.abs(event.clientX - held.x) < TAP) return;
        held.moved = true;
        // From here on, so the tape doesn't jump by the few pixels that made it a drag.
        held.x = event.clientX;
        held.time = player.time(performance.now());
        player.scrubStart();
      }
      player.scrubTo(
        dragged({ x: event.clientX, startX: held.x, startTime: held.time, box: held.box }),
      );
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => finish(event, true),
    onPointerCancel: (event: PointerEvent<HTMLElement>) => finish(event, false),
  };
}

function Rail({
  player,
  frames,
  length,
  sections,
  timeline,
  loopId,
  tape,
}: {
  player: ReferencePlayer;
  frames: Frames;
  length: number;
  sections: (MediaSection & { role: Role })[];
  timeline: FollowTimeline | null;
  loopId: string | undefined;
  /** Over the tape, which can lend it some height to press. */
  tape: boolean;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const needle = useRef<HTMLSpanElement>(null);
  const played = useRef<HTMLSpanElement>(null);
  const width = useRef(0);
  const { offset } = usePlayerState(player);
  useEffect(() => {
    const element = rail.current!;
    const observer = new ResizeObserver(() => {
      width.current = element.clientWidth;
      frames.schedule();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [frames]);
  useEffect(() => {
    let second = -1;
    return frames.add((time) => {
      const at = length ? clamp(time / length, 0, 1) : 0;
      needle.current!.style.transform = `translateX(${(at * width.current).toFixed(2)}px)`;
      if (played.current) played.current.style.transform = `scaleX(${at.toFixed(5)})`;
      if (Math.floor(time) === second) return;
      second = Math.floor(time);
      rail.current!.setAttribute('aria-valuenow', String(second));
      rail.current!.setAttribute(
        'aria-valuetext',
        placeText(durationLabel(second), timeline, time - offset),
      );
    });
  }, [frames, length, offset, timeline]);
  const timeAt = (x: number, box: DOMRect) => clamp(x / box.width, 0, 1) * length;
  const scrub = useScrub(
    player,
    ({ x, box }) => timeAt(x - box.left, box),
    // A tap near the start edge snaps to 0:00 so a thumb doesn't have to hit a sliver.
    (x, box) => (x <= 12 ? 0 : timeAt(x, box)),
  );

  function onKeyDown(event: KeyboardEvent) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const time = player.time(performance.now());
    // Back goes to the start of this section first, as a music player does.
    const starts = sections.map((section) => section.start);
    const to = {
      ArrowLeft: time - 5,
      ArrowDown: time - 5,
      ArrowRight: time + 5,
      ArrowUp: time + 5,
      PageUp: starts.find((start) => start > time + 0.05) ?? time,
      PageDown: starts.findLast((start) => start < time - 1) ?? 0,
      Home: 0,
      End: Math.max(0, length - 1),
    }[event.key];
    if (to !== undefined) player.seek(to);
    else if (event.key === ' ' || event.key === 'Enter') player.toggle();
    else return;
    event.preventDefault();
  }

  return (
    <div
      ref={rail}
      className={styles.rail}
      data-over-tape={tape || undefined}
      role="slider"
      tabIndex={0}
      aria-label="Place in the recording"
      aria-valuemin={0}
      aria-valuemax={Math.round(length)}
      aria-valuenow={0}
      onKeyDown={onKeyDown}
      {...scrub}
    >
      <span className={styles.track} data-empty={!sections.length || undefined}>
        {length > 0 &&
          sections.map((section) => (
            <span
              key={section.id}
              className={styles.block}
              data-role={section.role}
              data-section={section.id}
              data-dim={(loopId !== undefined && loopId !== section.id) || undefined}
              title={section.label}
              style={{
                left: `${(section.start / length) * 100}%`,
                width: `${((section.end - section.start) / length) * 100}%`,
              }}
            />
          ))}
        {!sections.length && <span ref={played} className={styles.played} />}
      </span>
      <span ref={needle} className={styles.needle} />
    </div>
  );
}

function Tape({
  player,
  frames,
  media,
  length,
  sections,
  timeline,
  tempo,
  zoom,
}: {
  player: ReferencePlayer;
  frames: Frames;
  media: ReferenceMedia;
  length: number;
  sections: MediaSection[];
  timeline: FollowTimeline | null;
  tempo: Tempo;
  zoom: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = useRef({ width: 0, height: 0, ratio: 1 });
  const scale = useRef(PIXELS_PER_SECOND * zoom);
  const middle = useRef(0);
  const { offset, loop } = usePlayerState(player);
  const peaks = media.audio?.peaks;
  const pyramid = useMemo(() => (peaks ? peakPyramid(peaks) : null), [peaks]);
  const { bpm, meter, unit } = tempo;
  const grid = useMemo(
    () => beatGrid(timeline, { bpm, meter, unit }),
    [timeline, bpm, meter, unit],
  );

  useLayoutEffect(() => {
    const element = canvas.current!;
    const ctx = element.getContext('2d')!;
    // The rail's blocks carry the role colours, so the palette in use reaches the tape too.
    const root = getComputedStyle(document.documentElement);
    const tokens = (name: string) => root.getPropertyValue(name).trim();
    const colours: TapeColours = {
      ink: tokens('--text') || '#f4f4f6',
      muted: tokens('--muted') || '#b3b3b3',
      ground: tokens('--canvas') || '#08080c',
      sections: new Map(
        [
          ...element
            .closest('[data-reference-stage]')!
            .querySelectorAll<HTMLElement>('[data-section]'),
        ].map((block) => [block.dataset.section!, getComputedStyle(block).backgroundColor]),
      ),
    };
    let last = 0;
    const paint = (time: number, now: number) => {
      const { width, height, ratio } = size.current;
      if (!width || !height) return;
      const still = prefersReducedMotion();
      const target = PIXELS_PER_SECOND * zoom;
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
      last = now;
      const gap = target - scale.current;
      const zooming = !still && Math.abs(gap) > 0.2;
      scale.current = zooming ? scale.current + gap * (1 - Math.exp(-dt / 0.06)) : target;
      middle.current = tapeMiddle(time, width, scale.current, still);
      drawTape(ctx, {
        width,
        height,
        ratio,
        pixelsPerSecond: scale.current,
        middle: middle.current,
        time,
        duration: length,
        offset,
        pyramid,
        sections,
        grid,
        loop: loop && toMedia(loop, offset, length),
        colours,
        roomy: height >= 80,
      });
      if (!zooming) last = 0;
      return zooming;
    };
    const observer = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = element;
      const ratio = Math.min(3, window.devicePixelRatio || 1);
      size.current = { width, height, ratio };
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      // Sizing a canvas empties it, so it is drawn again before anybody sees.
      const now = performance.now();
      paint(player.time(now), now);
    });
    observer.observe(element);
    const remove = frames.add(paint);
    return () => {
      observer.disconnect();
      remove();
    };
  }, [frames, grid, length, loop, offset, player, pyramid, sections, zoom]);

  const scrub = useScrub(
    player,
    ({ x, startX, startTime }) =>
      // With reduced motion the tape holds still, so the needle is what is dragged.
      startTime + (prefersReducedMotion() ? x - startX : startX - x) / scale.current,
    (x, box) => middle.current + (x - box.width / 2) / scale.current,
  );
  return (
    <div className={styles.tape} data-reference-tape {...scrub}>
      <canvas ref={canvas} className={styles.canvas} aria-hidden="true" />
    </div>
  );
}

function Video({
  session,
  title,
  resizing,
}: {
  session: ReferenceSession;
  title: string;
  resizing: boolean;
}) {
  const { player, id } = session;
  const host = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const { failure } = usePlayerState(player);
  const first = useRef(title);
  useEffect(() => {
    const events = player.events();
    player.attach(createYouTubeEngine(host.current!, id, first.current, events));
    return () => player.detach();
  }, [attempt, id, player]);
  return (
    <div className={styles.video} data-reference-video data-resizing={resizing || undefined}>
      <div ref={host} className={styles.host} hidden={failure !== null} />
      {failure && (
        <div className={styles.failure} role="alert">
          <p>{failure.message}</p>
          <div>
            {failure.retry && (
              <button
                type="button"
                className={styles.chip}
                onClick={() => setAttempt((count) => count + 1)}
              >
                <RotateCcw size={13} aria-hidden="true" />
                Try again
              </button>
            )}
            <a className={styles.chip} href={youTubeWatchUrl(id)} target="_blank" rel="noreferrer">
              Open on YouTube
              <ExternalLink size={13} aria-hidden="true" />
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

/** Which section is playing, for the few controls that name it. It changes once a section. */
function useHere(frames: Frames, sections: MediaSection[]) {
  const [here, setHere] = useState<string | null>(null);
  useEffect(() => {
    let last: string | null | undefined;
    return frames.add((time) => {
      const id = sectionAt(sections, time)?.id ?? null;
      if (id === last) return;
      last = id;
      setHere(id);
    });
  }, [frames, sections]);
  return sections.find((section) => section.id === here) ?? null;
}

/** What the stage has besides the waveform or the video: its rail, its controls and its handle. */
const FURNITURE = { audio: 33, youtube: 69 };
/** Chart always left in view between the stage and the dock. */
const CHART_ROOM = 96;
/** The song's header under a stage, where it sticks there. It takes a moment to shrink to this. */
const HEAD = 60;

/** The tallest the waveform or the video can be on this screen, with some chart left below it. */
function mostHere(source: MediaSource, stage?: HTMLElement) {
  const head = document.querySelector('.sheet-head');
  const dock = document.querySelector('.pill-dock-stage')?.getBoundingClientRect();
  // While it is on its way in or out it sticks for that long only.
  const sticks = head && !stage?.dataset.carrying && getComputedStyle(head).position === 'sticky';
  const notch = stage ? parseFloat(getComputedStyle(stage).paddingTop) : 0;
  return tallest(
    source,
    (dock?.height ? dock.top : window.innerHeight) -
      (sticks ? Math.min(HEAD, head.getBoundingClientRect().height) : 0) -
      notch -
      FURNITURE[source] -
      CHART_ROOM,
  );
}

/** How tall it is, and how much of the controls below the waveform that uncovers, from 0 to 1. */
function paneStyle(height: number) {
  const { bare, chips } = HEIGHTS.audio;
  return {
    '--pane': `${height}px`,
    '--reveal': String(clamp((height - bare) / (chips - bare), 0, 1)),
  };
}

/**
 * The recording's place above the chart: the whole song as a slim rail, then its waveform running
 * under a fixed needle, or the video. It is there only while a recording is out.
 */
export function ReferenceStage({
  session,
  media,
  title,
  songLength,
  timeline,
  roles,
  tempo,
  standby = false,
}: {
  session: ReferenceSession;
  media: ReferenceMedia;
  title: string;
  /** The song's own length, until the recording says its own. */
  songLength: number | null;
  timeline: FollowTimeline | null;
  roles: ReadonlyMap<string, Role>;
  tempo: Tempo;
  /** An outgoing setlist page sliding off screen. */
  standby?: boolean;
}) {
  const { source, player } = session;
  const isTape = source === 'audio';
  const frames = useFrames(player);
  const state = usePlayerState(player);
  const { rate, loop, offset, status, blocked, failure } = state;
  const length =
    state.duration || Math.max(0, songLength ?? 0, timeline ? timeline.total + offset : 0);
  const sections = useMemo(
    () =>
      mediaSections(timeline, offset, length).map((section) => ({
        ...section,
        role: roles.get(section.id) ?? ('unknown' as Role),
      })),
    [timeline, offset, length, roles],
  );
  const here = useHere(frames, sections);
  const [look, setLook] = useState<StageLook>(readStage);
  const [resizing, setResizing] = useState(false);
  const [settling, setSettling] = useState(false);
  const [most, setMost] = useState(() => mostHere(source));
  // What was chosen is kept for a screen with room for it, such as this one turned upright.
  const height = Math.min(look[source], most);
  const { min } = HEIGHTS[source];
  const stage = useRef<HTMLElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const playButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const clock = useRef<HTMLSpanElement>(null);

  function keep(patch: Partial<StageLook>) {
    const next = { ...look, ...patch };
    setLook(next);
    writeStage(next);
  }

  useEffect(() => {
    let second = -1;
    return frames.add((time) => {
      if (Math.floor(time) === second || !clock.current) return;
      second = Math.floor(time);
      clock.current.textContent = formatElapsed(second);
    });
  }, [frames]);

  useLayoutEffect(() => {
    const measure = () => setMost(mostHere(source, stage.current!));
    measure();
    const observer = new ResizeObserver(measure);
    for (const element of document.querySelectorAll('.sheet-head, .pill-dock-stage'))
      observer.observe(element);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [source]);

  // It opens and closes in step with the chart below it. Beside the chart it slides in and out,
  // and the page, its header and the dock make way on the same clock.
  const { from, leaving } = session;
  const cut = useRef<{ stage: Keyframe; inset: string; head: string; body: string }>(null);
  const slide = useEffectEvent((closing: boolean) => {
    const element = stage.current!;
    // How the header sits is only known once the stage is above it, which is after `most` was.
    if (!closing) draw(Math.min(look[source], mostHere(source, element)));
    const shell = element.closest('.app-shell')!;
    // The stylesheet gives this only where a video stands beside the chart.
    const hasSide = getComputedStyle(shell).getPropertyValue('--video-inset') !== '';
    const beside = hasSide && !isTape;
    const glides = hasSide && (beside || (!closing && from === 'youtube'));
    // Taking another recording's place, it only has something to move there.
    if (!closing && !cut.current && from && (from === source || !glides)) return;
    // Vertical open/close animates GPU-composited `translate` on the stage, header and chart below
    // so the browser never reflows the document or YouTube iframe mid-slide.
    const notch = parseFloat(getComputedStyle(element).paddingTop) || 0;
    const travel = Math.max(0, element.offsetHeight - notch);
    const awayY = `0px ${-travel}px`;
    const away = beside ? { opacity: 0 } : { translate: awayY };
    const here = beside ? { opacity: 1 } : { translate: '0px 0px' };
    const inset = 'var(--video-inset)';
    // A header that scrolls away under a recording, and has, leaves or returns with it.
    const page = element.parentElement!;
    const head = page.querySelector<HTMLElement>('.sheet-head')!;
    const followers = beside
      ? []
      : ([...page.children].filter(
          (child) =>
            child instanceof HTMLElement &&
            child !== element &&
            child !== head &&
            child.tagName !== 'DIALOG' &&
            getComputedStyle(child).position !== 'fixed',
        ) as HTMLElement[]);
    const passed = Math.max(0, -page.getBoundingClientRect().top);
    const carries =
      passed > 0 &&
      head.offsetHeight > 0 &&
      getComputedStyle(head).position === 'relative' &&
      (closing || !from || cut.current !== null);
    const gone = `0px ${-Math.min(passed, head.offsetHeight)}px`;
    // Behind an open sheet nothing sticks, so there it is held in place as the sheet does it.
    const hold = (by: number) => {
      const { dataset, style } = document.documentElement;
      if (carries && dataset.scrollLocked) style.setProperty('--sheet-head-lock-y', `${by}px`);
    };
    const headOpen = carries ? gone : '0px 0px';
    const headClosed = beside ? '0px 0px' : awayY;
    // Turned back part-way, it carries on from where it had got to.
    const start = cut.current ?? {
      stage: closing ? here : away,
      inset: closing === beside ? inset : '0px',
      head: closing ? headOpen : headClosed,
      body: closing ? '0px 0px' : awayY,
    };
    cut.current = null;
    const timing = { duration: 340, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' };
    const fill: FillMode = closing ? 'forwards' : 'none';
    element.dataset.sliding = '';
    const motion = element.animate([start.stage, closing ? away : here], { ...timing, fill });
    if (glides) element.dataset.gliding = '';
    const glide = glides
      ? shell.animate(
          { '--beside-video': [start.inset, beside && !closing ? inset : '0px'] },
          timing,
        )
      : null;
    if (carries) element.dataset.carrying = 'true';
    hold(passed);
    const headMotion =
      carries || !beside
        ? head.animate(
            { translate: [start.head, closing ? headClosed : headOpen] },
            { ...timing, fill },
          )
        : null;
    const bodyMotions = followers.map((child) =>
      child.animate({ translate: [start.body, closing ? awayY : '0px 0px'] }, { ...timing, fill }),
    );
    const readTranslate = (el: Element) => {
      const value = getComputedStyle(el).translate;
      return !value || value === 'none' ? '0px 0px' : value;
    };
    const rest = () => {
      delete element.dataset.sliding;
      delete element.dataset.gliding;
      delete element.dataset.carrying;
    };
    motion.onfinish = () => {
      // Commit the resting inset before `data-gliding` leaves, or a late frame can launch a CSS
      // width transition on the dock after its position has already landed.
      if (glides) {
        glide?.cancel();
        void shell.getBoundingClientRect();
      }
      if (closing) {
        // On a notched phone the header regains its top safe-area padding in the exact frame the
        // stage unmounts and transforms clear; skip its CSS height transition for that frame.
        if (!beside && notch > 0) {
          head.style.transition = 'none';
          requestAnimationFrame(() => {
            head.style.transition = '';
          });
        }
        media.hidden();
        return;
      }
      rest();
      hold(0);
    };
    return () => {
      if (motion.playState === 'running') {
        cut.current = {
          stage: beside
            ? { opacity: getComputedStyle(element).opacity }
            : { translate: readTranslate(element) },
          inset: getComputedStyle(shell).getPropertyValue('--beside-video'),
          head: headMotion ? readTranslate(head) : start.head,
          body: followers[0] ? readTranslate(followers[0]) : start.body,
        };
      }
      motion.cancel();
      glide?.cancel();
      headMotion?.cancel();
      for (const anim of bodyMotions) anim.cancel();
      rest();
    };
  });
  const closed = useEffectEvent(() => media.hidden());
  useLayoutEffect(() => {
    if (!prefersReducedMotion()) return slide(leaving);
    if (leaving) closed();
  }, [from, leaving]);
  // Brought back from the keyboard (or attached from the header), it takes focus once unblocked.
  const { sheetOpen, takeFocus } = media;
  useLayoutEffect(() => {
    if (!leaving && !sheetOpen && takeFocus('stage')) {
      const target = playButton.current?.disabled ? closeButton.current : playButton.current;
      target?.focus({ preventScroll: true });
    }
  }, [leaving, sheetOpen, takeFocus]);

  // The song's header sticks under the stage, whatever height that is just now.
  useLayoutEffect(() => {
    const element = stage.current!;
    const page = element.parentElement!;
    const measure = () =>
      page.style.setProperty('--reference-stage', `${element.getBoundingClientRect().height}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      page.style.removeProperty('--reference-stage');
    };
  }, []);

  // A loop follows its section when the chart around it is edited, and goes when it does.
  const loopId = loop?.id;
  useEffect(() => {
    if (!loopId || !timeline) return;
    const segment = timeline.segments.find((item) => item.id === loopId);
    const now = player.get().loop;
    if (!segment) player.setLoop(null);
    else if (
      now &&
      (now.start !== segment.start ||
        now.end !== segment.start + segment.duration ||
        now.label !== segment.label)
    )
      player.setLoop({
        id: segment.id,
        label: segment.label,
        start: segment.start,
        end: segment.start + segment.duration,
      });
  }, [loopId, player, timeline]);

  const grab = useRef<{ id: number; y: number; from: number; to: number; moved: boolean }>(null);
  /** Straight onto the page, for a drag. */
  function draw(to: number) {
    for (const [name, value] of Object.entries(paneStyle(to)))
      pane.current!.style.setProperty(name, value);
    handle.current!.setAttribute('aria-valuenow', String(Math.round(to)));
  }
  function toggleHeight() {
    setSettling(true);
    keep({ [source]: nextHeight(source, height, most) });
  }
  function letGo(event: PointerEvent<HTMLElement>, keepIt: boolean) {
    const held = grab.current;
    if (!held || held.id !== event.pointerId) return;
    grab.current = null;
    setResizing(false);
    if (!held.moved) {
      if (keepIt) toggleHeight();
      return;
    }
    const to = settle(source, held.to);
    if (to !== held.to) setSettling(true);
    draw(to);
    if (to !== height) keep({ [source]: to });
  }

  const running = status === 'playing' || status === 'waiting' || player.running();
  const looped = loop ?? here;
  // The section's name is on the stage already, and here would push the other controls about.
  const loopLabel = looped ? `Loop ${looped.label}` : 'Loop';
  const play = (
    <button
      ref={playButton}
      type="button"
      className={styles.play}
      aria-label={running ? 'Pause the recording' : 'Play the recording'}
      aria-busy={status === 'waiting' || (status === 'loading' && player.running()) || undefined}
      disabled={status === 'error'}
      onClick={player.toggle}
    >
      {running ? (
        <Pause size={18} aria-hidden="true" />
      ) : (
        <Play size={18} fill="currentColor" aria-hidden="true" />
      )}
    </button>
  );
  const close = (
    <button
      ref={closeButton}
      type="button"
      className={styles.close}
      aria-label={isTape ? 'Hide reference audio' : 'Hide YouTube video'}
      onClick={() => {
        if (stage.current!.contains(document.activeElement)) media.sendFocus('restore');
        media.hide();
      }}
    >
      <X size={16} aria-hidden="true" />
    </button>
  );
  const readouts = (
    <>
      <span ref={clock} className={styles.time}>
        0:00
      </span>
      <span className={styles.here}>{here?.label}</span>
    </>
  );
  const chips = (
    <>
      <button
        type="button"
        className={styles.chip}
        aria-label={loopLabel}
        title={loopLabel}
        aria-pressed={loop !== null}
        disabled={!looped}
        onClick={() =>
          player.setLoop(
            loop || !here
              ? null
              : {
                  id: here.id,
                  label: here.label,
                  start: here.start - offset,
                  end: here.end - offset,
                },
          )
        }
      >
        <Repeat size={13} aria-hidden="true" />
        <span className={styles.loopLabel}>Loop</span>
      </button>
      {isTape ? (
        <span className={styles.speeds} role="group" aria-label="Speed">
          {RATES.map((value) => (
            <button
              key={value}
              type="button"
              className={styles.chip}
              aria-pressed={rate === value}
              onClick={() => player.setRate(value)}
            >
              {value}×
            </button>
          ))}
        </span>
      ) : (
        // These share one line with everything else, so there is one button for all three.
        <button
          type="button"
          className={`${styles.chip} ${styles.speed}`}
          aria-label={`Speed ${rate}×`}
          aria-pressed={rate !== 1}
          onClick={() => player.setRate(nextRate(rate))}
        >
          <Gauge size={13} aria-hidden="true" />
          {rate}×
        </button>
      )}
      {isTape && (
        <button
          type="button"
          className={styles.chip}
          onClick={() => keep({ zoom: ZOOMS[(ZOOMS.indexOf(look.zoom) + 1) % ZOOMS.length] })}
        >
          Zoom {look.zoom}×
        </button>
      )}
      <button
        type="button"
        className={styles.chip}
        aria-label="Reference settings"
        aria-haspopup="dialog"
        onClick={media.openSheet}
      >
        <SlidersHorizontal size={14} aria-hidden="true" />
      </button>
    </>
  );

  const handleNode = (
    <div
      ref={handle}
      className={styles.handle}
      role="separator"
      tabIndex={0}
      aria-orientation="horizontal"
      aria-label={isTape ? 'Waveform height' : 'Video height'}
      aria-valuemin={min}
      aria-valuemax={most}
      aria-valuenow={Math.round(height)}
      onMouseDown={selectNothing}
      onPointerDown={(event) => {
        if (event.button !== 0 || grab.current) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        grab.current = {
          id: event.pointerId,
          y: event.clientY,
          from: height,
          to: height,
          moved: false,
        };
        setSettling(false);
      }}
      onPointerMove={(event) => {
        const held = grab.current;
        if (!held || held.id !== event.pointerId) return;
        const by = event.clientY - held.y;
        if (!held.moved && Math.abs(by) < TAP) return;
        if (!held.moved) setResizing(true);
        held.moved = true;
        held.to = clamp(held.from + by, min, most);
        draw(held.to);
      }}
      onPointerUp={(event) => letGo(event, true)}
      onPointerCancel={(event) => letGo(event, false)}
      onKeyDown={(event) => {
        const by = { ArrowUp: -16, ArrowDown: 16, Home: -Infinity, End: Infinity }[event.key];
        if (by !== undefined) {
          const to = Math.min(most, settle(source, clamp(height + by, min, most), by));
          setSettling(true);
          if (to !== height) keep({ [source]: to });
        } else if (event.key === 'Enter' || event.key === ' ') toggleHeight();
        else return;
        event.preventDefault();
      }}
    />
  );

  return (
    <section
      ref={stage}
      className={styles.stage}
      aria-label={isTape ? 'Reference audio' : 'Reference video'}
      data-reference-stage
      data-sticky-lock
      data-source={source}
      data-standby={standby || undefined}
      data-leaving={leaving || undefined}
      data-settling={settling || undefined}
      onTransitionEnd={() => setSettling(false)}
    >
      <div className={styles.inner}>
        <Rail
          player={player}
          frames={frames}
          length={length}
          sections={sections}
          timeline={timeline}
          loopId={loopId}
          tape={isTape}
        />
        <div ref={pane} className={styles.pane} style={paneStyle(height) as CSSProperties}>
          {isTape ? (
            <>
              <div className={styles.window}>
                <Tape
                  player={player}
                  frames={frames}
                  media={media}
                  length={length}
                  sections={sections}
                  timeline={timeline}
                  tempo={tempo}
                  zoom={look.zoom}
                />
                {play}
                {readouts}
                {close}
                {failure ? (
                  <p className={styles.note} role="alert">
                    {failure.message}
                  </p>
                ) : blocked ? (
                  <p className={styles.note} role="status">
                    Your browser stopped it. Press Play again.
                  </p>
                ) : media.analysing ? (
                  <p className={styles.note} role="status">
                    Drawing the waveform…
                  </p>
                ) : null}
              </div>
              <div className={styles.chips} inert={height < HEIGHTS.audio.chips}>
                <div className={styles.chipRow}>{chips}</div>
              </div>
            </>
          ) : (
            <>
              <Video session={session} title={title} resizing={resizing} />
              <div className={styles.controls}>
                {play}
                <span className={styles.place}>{readouts}</span>
                {handleNode}
                {chips}
                {close}
              </div>
              {blocked && (
                <p className={styles.blocked} role="status">
                  Press play on the video to start it.
                </p>
              )}
            </>
          )}
        </div>
        {isTape && handleNode}
      </div>
    </section>
  );
}
