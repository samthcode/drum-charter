'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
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
  ZoomIn,
} from 'lucide-react';
import { durationLabel } from '@/lib/format';
import type { Role } from '@/lib/model-core';
import { prefersReducedMotion } from '@/lib/motion';
import { formatElapsed, type FollowTimeline, type Tempo } from '@/lib/play-follow';
import { peakPyramid } from '@/lib/reference-media/peaks';
import type { ReferencePlayer } from '@/lib/reference-media/player';
import {
  HEIGHTS,
  nextHeight,
  readStage,
  writeStage,
  type StageLook,
} from '@/lib/reference-media/stage';
import {
  beatGrid,
  clamp,
  mediaSections,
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
  const scrub = useScrub(player, ({ x, box }) => timeAt(x - box.left, box), timeAt);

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
  const { player, videoId } = session;
  const host = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const { failure } = usePlayerState(player);
  const first = useRef(title);
  useEffect(() => {
    const events = player.events();
    player.attach(createYouTubeEngine(host.current!, videoId!, first.current, events));
    return () => player.detach();
  }, [attempt, player, videoId]);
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
            <a
              className={styles.chip}
              href={youTubeWatchUrl(videoId!)}
              target="_blank"
              rel="noreferrer"
            >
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
}: {
  session: ReferenceSession;
  media: ReferenceMedia;
  title: string;
  /** The song's own length, until the recording says its own. */
  songLength: number | null;
  timeline: FollowTimeline | null;
  roles: ReadonlyMap<string, Role>;
  tempo: Tempo;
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
  const height = look[source];
  const limits = HEIGHTS[source];
  const stage = useRef<HTMLElement>(null);
  const pane = useRef<HTMLDivElement>(null);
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
  function toggleHeight() {
    setSettling(true);
    keep({ [source]: nextHeight(source, height) });
  }
  function letGo(event: PointerEvent<HTMLElement>, keepIt: boolean) {
    const held = grab.current;
    if (!held || held.id !== event.pointerId) return;
    grab.current = null;
    setResizing(false);
    if (!held.moved) {
      if (keepIt) toggleHeight();
    } else keep({ [source]: held.to });
  }

  const running = status === 'playing' || status === 'waiting' || player.running();
  const looped = loop ?? (here && { id: here.id, label: here.label });
  const play = (
    <button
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
      type="button"
      className={styles.close}
      aria-label={isTape ? 'Hide reference audio' : 'Hide reference video'}
      onClick={media.hide}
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
        <span className={styles.chipText}>Loop{looped ? ` ${looped.label}` : ''}</span>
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
          className={styles.chip}
          aria-label={`Speed ${rate}×`}
          aria-pressed={rate !== 1}
          onClick={() =>
            player.setRate(RATES[(RATES.indexOf(rate) + RATES.length - 1) % RATES.length])
          }
        >
          <Gauge size={13} aria-hidden="true" />
          {rate}×
        </button>
      )}
      {isTape && (
        <button
          type="button"
          className={styles.chip}
          aria-label={`Zoom ${look.zoom}×`}
          onClick={() => keep({ zoom: ZOOMS[(ZOOMS.indexOf(look.zoom) + 1) % ZOOMS.length] })}
        >
          <ZoomIn size={13} aria-hidden="true" />
          {look.zoom}×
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

  return (
    <section
      ref={stage}
      className={styles.stage}
      aria-label={isTape ? 'Reference audio' : 'Reference video'}
      data-reference-stage
      data-sticky-lock
      data-source={source}
      data-settling={settling || undefined}
      onTransitionEnd={() => setSettling(false)}
    >
      <Rail
        player={player}
        frames={frames}
        length={length}
        sections={sections}
        timeline={timeline}
        loopId={loopId}
        tape={isTape}
      />
      <div
        ref={pane}
        className={styles.pane}
        style={{ '--pane': `${height}px` } as React.CSSProperties}
      >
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
              ) : media.analysing ? (
                <p className={styles.note} role="status">
                  Drawing the waveform…
                </p>
              ) : null}
            </div>
            <div className={styles.chips} inert={height < HEIGHTS.audio.chips}>
              {chips}
            </div>
          </>
        ) : (
          <>
            <Video session={session} title={title} resizing={resizing} />
            <div className={styles.controls}>
              {play}
              <span className={styles.place}>{readouts}</span>
              {chips}
              {close}
              {blocked && (
                <p className={styles.blocked} role="status">
                  Press play on the video to start it.
                </p>
              )}
            </div>
          </>
        )}
      </div>
      <div
        className={styles.handle}
        role="separator"
        tabIndex={0}
        aria-orientation="horizontal"
        aria-label={isTape ? 'Waveform height' : 'Video height'}
        aria-valuemin={limits.min}
        aria-valuemax={limits.max}
        aria-valuenow={Math.round(height)}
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
          held.to = clamp(held.from + by, limits.min, limits.max);
          pane.current!.style.setProperty('--pane', `${held.to}px`);
          event.currentTarget.setAttribute('aria-valuenow', String(Math.round(held.to)));
        }}
        onPointerUp={(event) => letGo(event, true)}
        onPointerCancel={(event) => letGo(event, false)}
        onKeyDown={(event) => {
          const to = {
            ArrowUp: height - 16,
            ArrowDown: height + 16,
            Home: limits.min,
            End: limits.max,
          }[event.key];
          if (to !== undefined) keep({ [source]: clamp(to, limits.min, limits.max) });
          else if (event.key === 'Enter' || event.key === ' ') toggleHeight();
          else return;
          event.preventDefault();
        }}
      />
    </section>
  );
}
