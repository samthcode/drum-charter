import {
  memo,
  useEffect,
  useRef,
  useState,
  useMemo,
  type KeyboardEvent,
  type PointerEvent,
  type CSSProperties,
} from 'react';
import { CircleMinus, Volume2, VolumeX } from 'lucide-react';
import { barMeter, scoreName, type PlaysFrom, type DrumSheet } from '@/lib/drums';
import { playOrder } from '@/lib/drum-form';
import { scoresByBar } from '@/lib/score-placement';
import { DrumSystem } from './drum-stave';
import { laySlide, type OrderedBar } from './play-layout';
import { useCrossStick } from './use-cross-stick';
import styles from './section-bars.module.css';

// Two neighbouring 44px tempo handles still fit at an inset endpoint.
export const MIN_BAR_WIDTH = 66;

// Pack the spans as written, before a fill takes precedence in playback.
export function scoreLanes(sheets: DrumSheet[], count: number) {
  // The draft retains insertion order, even when two clips temporarily share a lane.
  const nextLane = Array<number>(count).fill(0);
  return sheets.flatMap((sheet, colour) => {
    const place = sheet.playsFrom;
    if (!place || place.bar > count) return [];
    const first = place.bar - 1;
    const order = playOrder(sheet).slice(0, count);
    const end = Math.min(count, first + (place.loop ? (place.span ?? count) : order.length));
    // Every earlier overlapping score stays above this one, even in a chain
    // where the top lane is free over only part of the group.
    const lane = Math.max(...nextLane.slice(first, end));
    nextLane.fill(lane + 1, first, end);
    return [{ sheet, colour, first, end, order, lane }];
  });
}

// Use the player's single-bar previews (including jumps and partial rests).
// Size them once per clip, so dragging a dot changes spacing, never glyph size.
function previewBars(sheet: DrumSheet, order: OrderedBar[]) {
  function preview(item: OrderedBar) {
    const { drawing } = laySlide(
      sheet,
      [item],
      { width: 320, height: 120 },
      { size: 100, loops: false, stepped: false },
    ).items[0];
    return drawing;
  }
  const drawings = new Map<number, ReturnType<typeof preview>>();
  let above = 0,
    below = 0,
    widest = 0;
  for (const item of order) {
    if (drawings.has(item.bar)) continue;
    const drawing = preview(item);
    drawings.set(item.bar, drawing);
    const { layout } = drawing;
    above = Math.max(above, layout.above);
    below = Math.max(below, layout.height - layout.above);
    widest = Math.max(widest, layout.width + 2);
  }
  const scale = Math.min(MIN_BAR_WIDTH / widest, 51 / (above + below));
  const baseline = 22 + (51 + (above - below) * scale) / 2;
  return { drawings, scale, baseline };
}

const Music = memo(function Music({
  preview,
  bar,
  width,
  showMeter,
}: {
  preview: ReturnType<typeof previewBars>;
  bar: number;
  width: number;
  showMeter: boolean;
}) {
  useCrossStick();
  const { sheet, meter, stave } = preview.drawings.get(bar)!;
  return (
    <DrumSystem
      sheet={sheet}
      meter={meter}
      bars={sheet.bars}
      stave={{ ...stave, showMeter, width: width / preview.scale - 2 }}
    />
  );
});

// The clip owns capture for the whole gesture. Preview in its original lane
// until release, so neighbours, inspector focus and the sheet stay put.
type Action = 'move' | 'start' | 'end';
type Bounds = { first: number; end: number };
function adjust(bounds: Bounds, action: Action, delta: number, count: number, open: boolean) {
  const { first, end } = bounds;
  if (action === 'start') return { first: Math.max(0, Math.min(first + delta, end - 1)), end };
  if (action === 'end') return { first, end: Math.max(first + 1, Math.min(count, end + delta)) };
  // A score can start on any bar, including one where its tail will be cut short.
  const next = Math.max(0, Math.min(first + delta, count - 1));
  return { first: next, end: open ? count : Math.min(count, next + end - first) };
}

export function ScoreClip({
  clip,
  selected,
  meters,
  heard,
  x,
  view,
  tone,
  onPlace,
  onToggle,
  onSelect,
}: {
  clip: ReturnType<typeof scoreLanes>[number];
  selected: boolean;
  meters: string[];
  heard: (DrumSheet | null)[];
  x: (i: number) => number;
  view: { left: number; width: number };
  tone: string;
  onToggle: (sheet: DrumSheet, action: 'mute' | 'disable') => void;
  onPlace: (id: string, place: PlaysFrom, index: number) => void;
  onSelect: (index: number, id: string) => void;
}) {
  const { sheet, lane, order } = clip;
  const count = meters.length;
  const muted = !!sheet.playsFrom?.muted;
  const open = !!sheet.playsFrom?.loop && !sheet.playsFrom.span;
  // A score cut short by the section end regains its full length as it moves left.
  const bounds = {
    first: clip.first,
    end: open ? count : clip.first + (sheet.playsFrom?.span ?? order.length),
  };
  const [previewBounds, setPreview] = useState<Bounds>();
  const gesture = useRef<{
    pointerId: number;
    cancel: () => void;
    move: (x: number) => void;
    finish: () => void;
  } | null>(null);
  const suppress = useRef(false);
  useEffect(() => () => gesture.current?.cancel(), []);
  const { first, end } = previewBounds ?? clip;
  const indexAt = (point: number) => {
    let i = 0;
    while (i + 1 < count && x(i + 1) <= point) i++;
    return i;
  };
  function commit(action: Action, next: Bounds, grab = 0) {
    if (next.first === clip.first && next.end === clip.end) return;
    const place =
      action === 'move'
        ? { ...sheet.playsFrom!, bar: next.first + 1 }
        : {
            bar: next.first + 1,
            loop: true,
            ...(muted && { muted }),
            ...(next.end !== count && { span: next.end - next.first }),
          };
    onPlace(
      sheet.id,
      place,
      action === 'end' ? next.end - 1 : Math.min(next.first + grab, next.end - 1),
    );
  }
  function start(e: PointerEvent<HTMLButtonElement>, action: Action) {
    if (e.button !== 0 || !e.isPrimary || gesture.current) return;
    suppress.current = false;
    // The first touch can pan across a lane. Tapping selects the clip for dragging.
    if (e.pointerType === 'touch' && !selected) return;
    e.stopPropagation();
    const button = e.currentTarget;
    const tape = button.closest<HTMLElement>('[data-bar-strip]')!;
    const box = tape.getBoundingClientRect();
    const origin = e.clientX;
    const scroll = tape.scrollLeft;
    const initial = origin - box.left + scroll;
    const grabbed = indexAt(initial);
    button.focus({ preventScroll: true });
    button.setPointerCapture(e.pointerId);
    let frame = 0,
      pointer = origin,
      last: Bounds = clip;
    function update() {
      const position = pointer - box.left + tape.scrollLeft;
      const edge = action === 'start' ? clip.first : clip.end;
      const boundary = x(edge) + position - initial;
      const at = indexAt(boundary);
      const nearest = boundary > (x(at) + x(at + 1)) / 2 ? at + 1 : at;
      const delta = action === 'move' ? indexAt(position) - grabbed : nearest - edge;
      const next = adjust(action === 'move' ? bounds : clip, action, delta, count, open);
      if (next.first !== last.first || next.end !== last.end) {
        suppress.current = true;
        last = next;
        setPreview(next);
      }
    }
    function tick() {
      const dx =
        pointer < box.left + 28 ? pointer - box.left - 28 : Math.max(0, pointer - box.right + 28);
      if (dx) {
        tape.scrollLeft += Math.max(-14, Math.min(14, dx / 3));
        update();
      }
      frame = requestAnimationFrame(tick);
    }
    function stop() {
      cancelAnimationFrame(frame);
      gesture.current = null;
      setPreview(undefined);
    }
    gesture.current = {
      pointerId: e.pointerId,
      cancel() {
        stop();
        tape.scrollLeft = scroll;
      },
      move(clientX) {
        pointer = clientX;
        if (!frame && Math.abs(pointer - origin) < 5) return;
        if (!frame) frame = requestAnimationFrame(tick);
        update();
      },
      finish() {
        stop();
        if (suppress.current) commit(action, last, grabbed - clip.first);
      },
    };
  }
  const actionFor = (button: HTMLButtonElement): Action => {
    const edge = button.dataset.edge;
    return edge === 'start' || edge === 'end' ? edge : 'move';
  };
  const cancel = (e: PointerEvent<HTMLButtonElement>) => {
    if (gesture.current?.pointerId === e.pointerId) gesture.current.cancel();
  };
  const events = {
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => start(e, actionFor(e.currentTarget)),
    onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
      if (gesture.current?.pointerId !== e.pointerId) return;
      e.stopPropagation();
      gesture.current?.move(e.clientX);
    },
    onPointerUp: (e: PointerEvent<HTMLButtonElement>) => {
      if (gesture.current?.pointerId !== e.pointerId) return;
      gesture.current?.move(e.clientX);
      gesture.current?.finish();
    },
    onLostPointerCapture: cancel,
    onPointerCancel: cancel,
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
      if (e.key === 'Escape' && gesture.current) {
        e.preventDefault();
        e.stopPropagation();
        suppress.current = true;
        gesture.current.cancel();
        return;
      }
      const action = actionFor(e.currentTarget);
      const delta = (
        {
          ArrowLeft: -1,
          ArrowRight: 1,
          ArrowUp: 1,
          ArrowDown: -1,
          Home: -count,
          End: count,
        } as Record<string, number>
      )[e.key];
      if (delta === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      commit(action, adjust(action === 'move' ? bounds : clip, action, delta, count, open));
    },
  };

  // Retain the buttons for capture and keyboard focus. Only lay out music near the viewport.
  const visible = x(end) >= view.left - 100 && x(first) <= view.left + view.width + 100;
  const places = useMemo(
    () =>
      visible
        ? scoresByBar(
            [muted ? { ...sheet, playsFrom: { ...sheet.playsFrom!, muted: false } } : sheet],
            meters,
          )
        : [],
    [visible, muted, sheet, meters],
  );
  const preview = useMemo(
    () => (visible ? previewBars(sheet, order) : null),
    [visible, sheet, order],
  );
  const left = x(first);
  const music = [];
  const written = (i: number) => order[places[i]?.index ?? (i - first) % order.length].bar;
  for (let i = first; preview && !previewBounds && i < end; i++) {
    if (x(i + 1) < view.left - 100 || x(i) > view.left + view.width + 100) continue;
    const bar = written(i);
    const { layout, meter } = preview.drawings.get(bar)!;
    const width = x(i + 1) - x(i);
    music.push(
      <span
        key={i}
        className={styles.music}
        data-muted={heard[i] !== sheet || undefined}
        style={{
          left: x(i) - left,
          width,
          top: preview.baseline - layout.above * preview.scale,
          height: layout.height * preview.scale,
        }}
      >
        <Music
          preview={preview}
          bar={bar}
          width={width}
          showMeter={i === first || barMeter(sheet, written(i - 1)) !== meter}
        />
      </span>,
    );
  }
  const name = scoreName(sheet);
  const placement = name + ' at bar ' + (first + 1);
  return (
    <div
      className={styles.clip}
      data-score-clip=""
      data-muted={muted || undefined}
      data-selected={selected || undefined}
      data-dragging={!!previewBounds || undefined}
      style={
        {
          left,
          width: x(end) - left,
          top: 'calc(var(--lane) * ' + lane + ')',
          '--tone': tone,
        } as CSSProperties
      }
    >
      <button
        type="button"
        className={styles.clipBody}
        title={name}
        aria-pressed={selected}
        aria-label={'Inspect ' + placement}
        {...events}
        onClick={(e) => {
          if (e.detail && suppress.current) return;
          onSelect(
            e.detail
              ? indexAt(e.clientX - e.currentTarget.getBoundingClientRect().left + left)
              : first,
            sheet.id,
          );
        }}
      >
        <span className={styles.clipName}>
          {!previewBounds
            ? name
            : end === first + 1
              ? 'Bar ' + end
              : first + 1 + '–' + end + ' · ' + name}
        </span>
        {music}
      </button>
      {selected &&
        (['start', 'end'] as const).map((edge) => (
          <button
            type="button"
            key={edge}
            className={styles.grip}
            data-edge={edge}
            role="slider"
            aria-label={(edge === 'start' ? 'First' : 'Last') + ' bar of ' + name}
            aria-valuemin={edge === 'start' ? 1 : first + 1}
            aria-valuemax={edge === 'start' ? end : count}
            aria-valuenow={edge === 'start' ? first + 1 : end}
            {...events}
            onClick={(e) => {
              if (!e.detail || !suppress.current)
                onSelect(edge === 'start' ? first : end - 1, sheet.id);
            }}
          />
        ))}
      <div className={styles.clipTools} hidden={!!previewBounds}>
        <button
          type="button"
          aria-label={(muted ? 'Unmute ' : 'Mute ') + placement}
          title={muted ? 'Unmute in chart playback' : 'Mute in chart playback'}
          onClick={() => onToggle(sheet, 'mute')}
        >
          {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
        </button>
        <button
          type="button"
          aria-label={'Disable ' + placement}
          title="Disable and keep attached"
          onClick={() => onToggle(sheet, 'disable')}
        >
          <CircleMinus size={16} />
        </button>
      </div>
    </div>
  );
}
