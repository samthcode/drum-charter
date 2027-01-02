'use client';

import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { ChevronDown, Pause, Play, Redo2, Undo2 } from 'lucide-react';
import { prefersReducedMotion } from '@/lib/motion';
import {
  faderPlace,
  isPart,
  isSilent,
  levelAt,
  levelIn,
  levelText,
  levelWords,
  withLevel,
  type Mix,
} from '@/lib/playback/mix';
import { OFF, STRIP_NAMES, topOf, type Strip } from '@/lib/playback/settings';
import { useMixerKits } from './mixer-kits';
import styles from './mixer.module.css';
import { PillHeroButton, PillIconCell } from './pill-dock';
import { PillSheet } from './ui';
import { useClaimTouch } from './use-claim-touch';
import type { MixControl } from './use-mix';
import { useSpaceToPlay } from './use-score-player';

/** What sounds just now, for the meters. Only the open mixer asks. */
export type MeterSource = { read: (strip: Strip) => number; close: () => void };

export type ConsoleProps = {
  control: MixControl;
  strips: readonly Strip[];
  /** What is out, which for the click and the drums can depend on what is playing. */
  muted: readonly Strip[];
  solo: readonly Strip[];
  /** Without one a strip has no M, and without `onSolo` no S. */
  canMute?: (strip: Strip) => boolean;
  onMute: (strip: Strip, on: boolean) => void;
  onSolo: (strip: Strip) => void;
  /** Whether soloing it would leave anything to hear. */
  canSolo?: (strip: Strip) => boolean;
  /** Strips whose level the phone will not let anyone change. */
  fixed?: readonly Strip[];
  playing: boolean;
  meters?: MeterSource;
  /** Something of its own under a strip's name. */
  under?: (strip: Strip) => ReactNode;
};

/** A strip for each sound: how loud it is let through, how loud it is, and whether it is in. */
export function MixerConsole(props: ConsoleProps) {
  const { control, strips, playing, meters, muted, solo, fixed = [] } = props;
  const { mix, settle } = control;
  const root = useRef<HTMLDivElement>(null);
  const silent = strips.filter((strip) =>
    isSilent(strip, muted, solo, fixed.includes(strip) ? {} : mix.levels),
  );
  useMeters(root, playing, meters, silent);
  // A fader still being moved as the mixer closes is let go there.
  useEffect(() => settle, [settle]);
  const pieces = strips.filter(isPart);
  return (
    <div ref={root} className={styles.console}>
      <div className={`${styles.group} ${styles.main}`}>
        {strips
          .filter((strip) => !isPart(strip))
          .map((strip) => (
            <StripControls key={strip} strip={strip} silent={silent.includes(strip)} {...props} />
          ))}
      </div>
      {pieces.length > 0 && (
        <div className={styles.group} role="group" aria-label="Each drum">
          {pieces.map((strip) => (
            <StripControls key={strip} strip={strip} silent={silent.includes(strip)} {...props} />
          ))}
        </div>
      )}
    </div>
  );
}

function StripControls({
  strip,
  control,
  muted,
  solo,
  canMute = () => true,
  onMute,
  onSolo,
  canSolo = () => true,
  fixed = [],
  under,
  silent,
}: ConsoleProps & { strip: Strip; silent: boolean }) {
  const name = STRIP_NAMES[strip];
  const buttons = canMute(strip);
  return (
    <div
      className={styles.strip}
      role="group"
      aria-label={name}
      data-strip={strip}
      data-silent={silent || undefined}
      onFocus={(event) => {
        // The keyboard can land on one that is nearly all out of sight, which no browser minds.
        if (event.target.matches(':focus-visible'))
          event.currentTarget.scrollIntoView({ inline: 'nearest', block: 'nearest' });
      }}
    >
      <Fader strip={strip} control={control} fixed={fixed.includes(strip)} />
      <div className={styles.buttons}>
        {buttons && (
          <>
            <button
              type="button"
              data-kind="mute"
              aria-label={`Mute ${name}`}
              title={`Mute ${name}`}
              aria-pressed={muted.includes(strip)}
              onClick={() => onMute(strip, !muted.includes(strip))}
            >
              M
            </button>
            <button
              type="button"
              data-kind="solo"
              aria-label={`Solo ${name}`}
              title={`Solo ${name}`}
              aria-pressed={solo.includes(strip)}
              disabled={!canSolo(strip)}
              onClick={() => onSolo(strip)}
            >
              S
            </button>
          </>
        )}
      </div>
      <span className={styles.name}>{name}</span>
      {under?.(strip)}
    </div>
  );
}

/** The levels marked beside a fader, and the lines between them. */
const MARKS = [6, 0, -6, -12, -20, -30];
const LINES = [3, -3, -9, -16, -25];

function Scale({ top }: { top: number }) {
  const at = (level: number) => ({ '--at': faderPlace(level) }) as CSSProperties;
  return (
    <span className={styles.scale}>
      {LINES.filter((level) => level <= top).map((level) => (
        <span key={level} style={at(level)} />
      ))}
      {MARKS.filter((level) => level <= top).map((level) => (
        <span key={level} data-mark={level} style={at(level)}>
          {levelText(level)}
        </span>
      ))}
    </span>
  );
}

function Fader({ strip, control, fixed }: { strip: Strip; control: MixControl; fixed: boolean }) {
  const level = fixed ? 0 : levelIn(control.mix.levels, strip);
  const top = topOf(strip);
  const element = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; place: number; moved: boolean } | null>(null);
  // The cap follows the finger exactly, between whole decibels.
  const [held, setHeld] = useState<number | null>(null);
  useClaimTouch(element, () => !!drag.current?.moved);

  const set = (next: number, moving: boolean) =>
    control.change(withLevel(control.now(), strip, next), moving);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (fixed || !event.isPrimary || event.button) return;
    // A finger beside the cap is there to scroll.
    if (event.pointerType === 'touch' && !(event.target as Element).closest('[data-cap]')) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, place: faderPlace(level), moved: false };
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const from = drag.current;
    if (!from) return;
    const [x, y] = [event.clientX - from.x, event.clientY - from.y];
    if (!from.moved) {
      // A swipe along the strips scrolls them.
      if (Math.abs(y) < 3 || Math.abs(x) > Math.abs(y)) return;
      from.moved = true;
      from.y = event.clientY;
      return;
    }
    const travel = event.currentTarget.querySelector('[data-travel]')!.clientHeight;
    const place = Math.max(0, Math.min(faderPlace(top), from.place - y / travel));
    setHeld(place);
    set(levelAt(place), true);
  }
  function onPointerEnd() {
    if (drag.current?.moved) control.settle();
    drag.current = null;
    setHeld(null);
  }
  function onKeyDown(event: KeyboardEvent) {
    const now = levelIn(control.now().levels, strip);
    const next = {
      ArrowUp: now + 1,
      ArrowRight: now + 1,
      ArrowDown: now - 1,
      ArrowLeft: now - 1,
      PageUp: now + 6,
      PageDown: now - 6,
      Home: OFF,
      End: top,
    }[event.key];
    if (next === undefined || fixed) return;
    event.preventDefault();
    set(next, true);
  }
  return (
    <div
      ref={element}
      className={styles.fader}
      role="slider"
      tabIndex={0}
      aria-label={`${STRIP_NAMES[strip]} level`}
      aria-orientation="vertical"
      aria-valuemin={OFF}
      aria-valuemax={top}
      aria-valuenow={level}
      aria-valuetext={levelWords(level)}
      aria-disabled={fixed || undefined}
      data-held={held !== null || undefined}
      style={{ '--at': held ?? faderPlace(level) } as CSSProperties}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onDoubleClick={() => level && !fixed && set(0, false)}
      onKeyDown={onKeyDown}
      onKeyUp={control.settle}
      onBlur={control.settle}
    >
      <output className={styles.level} aria-hidden="true">
        {levelText(level)}
      </output>
      <span className={styles.travel} data-travel="" data-top={top || undefined} aria-hidden="true">
        <Scale top={top} />
        <span className={styles.track} />
        <span className={styles.meter} data-meter={strip}>
          <span />
        </span>
        <span className={styles.cap} data-cap="" />
      </span>
    </div>
  );
}

/** How far down the meters show, in decibels. */
const FLOOR = -48;
/** How much of a meter empties in a second once the sound has gone. */
const FALL = 1.6;

/** Draws every meter in one go each frame, without going through React. */
function useMeters(
  root: RefObject<HTMLDivElement | null>,
  playing: boolean,
  source: MeterSource | undefined,
  silent: readonly Strip[],
) {
  const latest = useRef({ source, silent });
  useEffect(() => {
    latest.current = { source, silent };
  });
  useEffect(() => () => latest.current.source?.close(), []);
  /** How far up each one is. It outlives the music, which may stop with some still falling. */
  const shown = useRef(new Map<Element, number>());
  useEffect(() => {
    if (prefersReducedMotion()) return;
    let frame = 0;
    let last = performance.now();
    const draw = (now: number) => {
      const fall = ((now - last) / 1000) * FALL;
      last = now;
      const { source, silent } = latest.current;
      for (const meter of root.current?.querySelectorAll('[data-meter]') ?? []) {
        const strip = meter.getAttribute('data-meter') as Strip;
        const peak = !playing || silent.includes(strip) ? 0 : (source?.read(strip) ?? 0);
        const size = peak ? Math.max(0, Math.min(1, 1 - (20 * Math.log10(peak)) / FLOOR)) : 0;
        const before = shown.current.get(meter) ?? 0;
        const next = Math.max(size, before - fall, 0);
        if (next === before) continue;
        shown.current.set(meter, next);
        (meter.firstElementChild as HTMLElement).style.transform = `scaleY(${1 - next})`;
      }
      if (playing || [...shown.current.values()].some(Boolean)) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [root, playing]);
}

/** Bring a strip into view along the row, without moving the sheet up or down. */
function reveal(strip?: Element | null) {
  const row = strip?.closest(`.${styles.console}`);
  if (!strip || !row) return;
  const [at, view] = [strip.getBoundingClientRect(), row.getBoundingClientRect()];
  const room = 24;
  const left = Math.min(0, at.left - view.left - room) || Math.max(0, at.right - view.right + room);
  if (left) row.scrollBy({ left, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
}

const sameStrip = (strip: Strip, a: Mix, b: Mix) =>
  levelIn(a.levels, strip) === levelIn(b.levels, strip) &&
  (['muted', 'withRecording'] as const).every(
    (key) =>
      (a[key] as readonly Strip[]).includes(strip) === (b[key] as readonly Strip[]).includes(strip),
  ) &&
  (!isPart(strip) || (a.parts[strip] ?? a.kit) === (b.parts[strip] ?? b.kit));

/** Ctrl or Cmd and Z, for the mixer and not for the page under it. */
function useUndoKeys(step: (redo: boolean) => void, within: RefObject<HTMLElement | null>) {
  const onKey = useEffectEvent((event: globalThis.KeyboardEvent) => {
    const key = event.key.toLowerCase();
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
    if (key !== 'z' && !(key === 'y' && event.ctrlKey)) return;
    if (![...document.querySelectorAll('dialog[open]')].at(-1)?.contains(within.current)) return;
    event.preventDefault();
    event.stopPropagation();
    step(key === 'y' || event.shiftKey);
  });
  useEffect(() => {
    const listen = (event: globalThis.KeyboardEvent) => onKey(event);
    window.addEventListener('keydown', listen, true);
    return () => window.removeEventListener('keydown', listen, true);
  }, []);
}

/** The mixer over whatever is playing, with a way back to the defaults. */
export function MixerSheet({
  about,
  note,
  onPlay,
  onWake,
  onClose,
  ...console
}: ConsoleProps & {
  /** What the mix belongs to. */
  about: string;
  note?: ReactNode;
  /** Nothing where there is nothing to play. */
  onPlay?: () => void;
  /** Something may be about to sound that has not yet. Called inside the tap. */
  onWake?: () => void;
  onClose: () => void;
}) {
  const { control, strips, playing } = console;
  const { mix, own, change, canUndo, canRedo } = control;
  const root = useRef<HTMLDivElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const redoButton = useRef<HTMLButtonElement>(null);
  const kits = useMixerKits({ control, parts: strips.filter(isPart) });
  /** The mix before a step, or before the defaults came back. */
  const stepped = useRef<Mix | null>(null);
  function step(redo: boolean) {
    onWake?.();
    const before = control.now();
    if (control.step(redo)) stepped.current = before;
  }
  function clear() {
    onWake?.();
    stepped.current = control.now();
    change(null);
  }
  useEffect(() => {
    const before = stepped.current;
    stepped.current = null;
    if (!before) return;
    // The one strip that changed may be out of sight.
    const [changed, ...others] = strips.filter((strip) => !sameStrip(strip, before, mix));
    if (changed && !others.length) reveal(root.current?.querySelector(`[data-strip="${changed}"]`));
    // The button that was pressed may have nothing left to do, and would drop the focus.
    const { activeElement } = document;
    if (activeElement === document.body || activeElement?.matches(':disabled'))
      (canUndo ? undoButton : redoButton).current?.focus({ preventScroll: true });
  }, [mix, own, canUndo, canRedo, strips]);
  useSpaceToPlay(() => onPlay?.(), root);
  useUndoKeys(step, root);
  return (
    <>
      <PillSheet
        className={`${styles.sheet} ${strips.length > 7 ? styles.wide : ''}`}
        title="Mixer"
        subtitle={about}
        closeLabel="Close mixer"
        initialFocus="[data-play]"
        onClose={onClose}
        headAction={
          strips.includes('drums') && (
            <button
              type="button"
              className={styles.kit}
              aria-haspopup="dialog"
              aria-label={kits.all['aria-label']}
              onClick={kits.all.onClick}
            >
              {kits.all.name}
              <ChevronDown size={14} aria-hidden="true" />
            </button>
          )
        }
        actions={
          <>
            <button type="button" className={styles.defaults} disabled={!own} onClick={clear}>
              <span>{own ? 'Use' : 'Using'} </span>defaults
            </button>
            <PillIconCell
              ref={undoButton}
              label="Undo"
              divided={false}
              tight
              disabled={!canUndo}
              onClick={() => step(false)}
            >
              <Undo2 size={17} aria-hidden="true" />
            </PillIconCell>
            <PillIconCell
              ref={redoButton}
              label="Redo"
              divided={false}
              tight
              disabled={!canRedo}
              onClick={() => step(true)}
            >
              <Redo2 size={17} aria-hidden="true" />
            </PillIconCell>
            {onPlay && (
              <PillHeroButton
                data-play=""
                icon={playing ? <Pause size={13} /> : <Play size={13} />}
                onClick={onPlay}
              >
                {/* Both take up room, so that nothing beside it moves. */}
                <span className={styles.play}>
                  <span data-on={!playing || undefined}>Play</span>
                  <span data-on={playing || undefined}>Pause</span>
                </span>
              </PillHeroButton>
            )}
          </>
        }
      >
        <div ref={root}>
          <MixerConsole {...console} under={kits.under} />
          {note && <p className={styles.note}>{note}</p>}
        </div>
      </PillSheet>
      {kits.drawer}
    </>
  );
}
