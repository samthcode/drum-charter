import {
  memo,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { faceCss, fontUrl, PRINT_FACES, type FaceId } from '@/lib/print/faces';
import {
  hitAt,
  type Hit,
  type Item,
  type Page,
  type RailGuide,
  type Shape,
} from '@/lib/print/display';
import { ELEMENT_SIZE_CONTROL, type Element as PrintElement } from '@/lib/print/look';

/** `@font-face` rules for the print faces. Each face has its own family, so the browser never
 * synthesises a weight or slant that the PDF would not have. */
export const PRINT_FONT_CSS = (Object.keys(PRINT_FACES) as FaceId[])
  .map(
    (face) =>
      `@font-face{font-family:'${faceCss(face)}';src:url('${fontUrl(face)}');font-display:block}`,
  )
  .join('');

/*
 * Strokes are never drawn thinner than one device pixel, as PDF viewers do. A staff line is half
 * a point on paper, so a whole page on a phone would otherwise draw it at a fraction of a pixel,
 * and the browser fades it out. `hair` is that pixel in the current units.
 */
function ShapeView({ shape, hair }: { shape: Shape; hair: number }) {
  switch (shape.kind) {
    case 'path':
      return (
        <path
          d={shape.d}
          transform={`translate(${shape.tx} ${shape.ty}) scale(${shape.s})`}
          {...(shape.stroke === undefined
            ? {}
            : {
                fill: 'none',
                stroke: 'currentColor',
                strokeWidth: Math.max(shape.stroke, hair / shape.s),
              })}
        />
      );
    case 'line':
      return (
        <line
          x1={shape.x1}
          y1={shape.y1}
          x2={shape.x2}
          y2={shape.y2}
          stroke="currentColor"
          strokeWidth={Math.max(shape.width, hair)}
          opacity={shape.opacity}
        />
      );
    case 'circle':
      return <circle cx={shape.cx} cy={shape.cy} r={shape.r} />;
  }
}

function ItemView({ item, hair }: { item: Item; hair: number }) {
  switch (item.kind) {
    case 'text':
      return (
        <text
          x={item.x}
          y={item.y}
          fontFamily={faceCss(item.face)}
          fontSize={item.size}
          fill={item.color}
          xmlSpace="preserve"
        >
          {item.text}
        </text>
      );
    case 'rect':
      return (
        <rect
          x={item.x}
          y={item.y}
          width={item.w}
          height={item.h}
          fill={item.fill ?? 'none'}
          stroke={item.stroke}
          strokeWidth={item.stroke ? Math.max(item.width ?? 0.5, hair) : undefined}
        />
      );
    case 'line':
      return (
        <line
          x1={item.x1}
          y1={item.y1}
          x2={item.x2}
          y2={item.y2}
          stroke={item.color}
          strokeWidth={Math.max(item.width, hair)}
        />
      );
    case 'music':
      return (
        <g
          transform={`translate(${item.x} ${item.y}) scale(${item.scale})`}
          fill={item.color}
          color={item.color}
        >
          {item.shapes.map((shape, i) => (
            <ShapeView key={i} shape={shape} hair={hair / item.scale} />
          ))}
        </g>
      );
  }
}

export type DirectDrag = {
  /** Current selected element, used to show its corner resize handle on the exact hit picked. */
  selected?: {
    el: PrintElement;
    section?: { id: string; name: string };
    page?: number;
    occurrence?: number;
  } | null;
  /** Zero-based index of this page in the document. */
  pageIndex?: number;
  /** Current numeric look values keyed by setting name (e.g. `railWidth`, `titleSize`). */
  values?: Readonly<Record<string, unknown>>;
  /** Keep rail divider subtly visible (e.g. when Sections or Layout is open). */
  showRailGuide?: boolean;
  /** Dragging the rail divider between section titles and notes. */
  onRailChange?: (percent: number, drag: boolean) => void;
  /** Dragging a selected element's corner handle to resize it. */
  onElementSizeChange?: (key: string, percent: number, drag: boolean) => void;
};

export type HitHandlers = {
  /** Element (and section) currently highlighted, from a hovered group or a selection. */
  isLit?: (hit: Hit) => boolean;
  onPick?: (hit: Hit, occurrence: number) => void;
} & DirectDrag;

function hitOccurrence(hits: readonly Hit[], target: Hit) {
  let count = 0;
  for (const hit of hits) {
    if (hit === target) return count;
    if (hit.el === target.el && hit.section?.id === target.section?.id) count++;
  }
  return 0;
}

function hitLabel(hit: Hit) {
  const what = HIT_NAMES[hit.el];
  return hit.section ? `${what}, ${hit.section.name}` : what;
}

const HIT_NAMES: Record<Hit['el'], string> = {
  page: 'Page',
  title: 'Title',
  form: 'Form strip',
  legend: 'Kit key',
  mark: 'Section name',
  count: 'Bar count',
  lyrics: 'Lyrics',
  notes: 'Notes',
  cue: 'Cue',
  notation: 'Sheet music',
  cover: 'Setlist cover',
  staff: 'Staff',
};

/** One device pixel in page points, at the size the page is drawn. */
function useHairline(svg: RefObject<SVGSVGElement | null>, width: number) {
  const [hair, setHair] = useState(0);
  useLayoutEffect(() => {
    const element = svg.current;
    if (!element) return;
    const measure = () => {
      const shown = element.getBoundingClientRect().width;
      // Rounded, so a resize re-renders the page only when the pixel really changes.
      if (shown) setHair(Number((width / (shown * window.devicePixelRatio)).toPrecision(2)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [svg, width]);
  return hair;
}

/** How far from a region a tap still picks it, in screen pixels. */
const REACH = { coarse: 18, fine: 4 };
const RAIL_MIN = 22;
const RAIL_MAX = 54;

/** One laid-out page drawn as SVG at its size in points, with tappable regions and optional
 * direct-manipulation handles (rail divider & element corner resize) on top. */
export const PrintPage = memo(function PrintPage({
  page,
  label,
  isLit,
  onPick,
  selected,
  pageIndex = 0,
  values,
  showRailGuide,
  onRailChange,
  onElementSizeChange,
}: { page: Page; label: string } & HitHandlers) {
  const [focused, setFocused] = useState(0);
  const [hoveredGuide, setHoveredGuide] = useState<number | null>(null);
  const [activeDrag, setActiveDrag] = useState<{
    kind: 'rail' | 'resize';
    x: number;
    y: number;
    text: string;
  } | null>(null);
  const current = Math.min(focused, page.hits.length - 1);
  const svg = useRef<SVGSVGElement>(null);
  const justDragged = useRef(false);
  const railDrag = useRef<{ guide: RailGuide; value: number } | null>(null);
  const sizeDrag = useRef<{
    key: string;
    min: number;
    max: number;
    step: number;
    startX: number;
    startY: number;
    startVal: number;
    value: number;
  } | null>(null);
  const hair = useHairline(svg, page.width);

  function pagePoint(clientX: number, clientY: number) {
    const box = svg.current?.getBoundingClientRect();
    if (!box || !box.width) return { x: 0, y: 0, scale: 1 };
    const scale = page.width / box.width;
    return { x: (clientX - box.left) * scale, y: (clientY - box.top) * scale, scale };
  }

  function onClick(event: MouseEvent<SVGSVGElement>) {
    if (!onPick) return;
    if (justDragged.current) {
      justDragged.current = false;
      event.stopPropagation();
      return;
    }
    event.stopPropagation();
    // A click without a pointer (assistive tech) names its region directly.
    const index = (event.target as Element).getAttribute('data-index');
    if (event.detail === 0 && index !== null) {
      const target = page.hits[Number(index)];
      return onPick(target, hitOccurrence(page.hits, target));
    }
    const box = event.currentTarget.getBoundingClientRect();
    const scale = page.width / box.width;
    // A finger gets the wider reach, on a touchscreen laptop too.
    const type = (event.nativeEvent as PointerEvent).pointerType;
    const coarse = type ? type === 'touch' : window.matchMedia('(pointer: coarse)').matches;
    const hit = hitAt(
      page.hits,
      (event.clientX - box.left) * scale,
      (event.clientY - box.top) * scale,
      (coarse ? REACH.coarse : REACH.fine) * scale,
    );
    if (hit) onPick(hit, hitOccurrence(page.hits, hit));
  }

  function onKeyDown(event: KeyboardEvent<SVGRectElement>, index: number) {
    if (!onPick) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      const target = page.hits[index];
      return onPick(target, hitOccurrence(page.hits, target));
    }
    const last = page.hits.length - 1;
    const next = {
      ArrowDown: index + 1,
      ArrowRight: index + 1,
      ArrowUp: index - 1,
      ArrowLeft: index - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const target = Math.max(0, Math.min(last, next));
    setFocused(target);
    svg.current?.querySelector<SVGRectElement>(`[data-index="${target}"]`)?.focus();
  }

  /* ── Rail divider & resize drag (captured on the persistent SVG so pagination never drops cleanup) ── */
  function startRailDrag(event: ReactPointerEvent<SVGGElement>, guide: RailGuide) {
    if (!onRailChange) return;
    event.stopPropagation();
    event.preventDefault();
    svg.current?.setPointerCapture(event.pointerId);
    const currentPct = Number(values?.railWidth ?? 34);
    railDrag.current = { guide, value: currentPct };
    justDragged.current = true;
    setActiveDrag({
      kind: 'rail',
      x: guide.x,
      y: (guide.y1 + guide.y2) / 2,
      text: `${currentPct}%`,
    });
  }

  /* ── Selected element corner resize handle ── */
  const resizeControl =
    selected && onElementSizeChange && (selected.page === undefined || selected.page === pageIndex)
      ? ELEMENT_SIZE_CONTROL[selected.el]
      : undefined;
  const resizeHit = (() => {
    if (!resizeControl || !selected) return undefined;
    const matches = page.hits.filter(
      (h) => h.el === selected.el && (!selected.section || h.section?.id === selected.section.id),
    );
    return matches[selected.occurrence ?? 0] ?? matches[0];
  })();
  const resizeValue = resizeControl ? Number(values?.[resizeControl.key] ?? 100) : 100;

  function startSizeDrag(event: ReactPointerEvent<SVGGElement>) {
    if (!resizeControl || !onElementSizeChange || !resizeHit) return;
    event.stopPropagation();
    event.preventDefault();
    svg.current?.setPointerCapture(event.pointerId);
    const pt = pagePoint(event.clientX, event.clientY);
    sizeDrag.current = {
      key: resizeControl.key,
      min: resizeControl.min,
      max: resizeControl.max,
      step: resizeControl.step,
      startX: pt.x,
      startY: pt.y,
      startVal: resizeValue,
      value: resizeValue,
    };
    justDragged.current = true;
    setActiveDrag({
      kind: 'resize',
      x: resizeHit.x + resizeHit.w,
      y: resizeHit.y + resizeHit.h,
      text: `${resizeValue}%`,
    });
  }

  function handleSvgPointerMove(event: ReactPointerEvent<SVGSVGElement>) {
    if (railDrag.current && onRailChange) {
      const state = railDrag.current;
      event.stopPropagation();
      const pt = pagePoint(event.clientX, event.clientY);
      const raw = ((pt.x - state.guide.colLeft - state.guide.gapHalf) / state.guide.colWidth) * 100;
      const pct = Math.max(RAIL_MIN, Math.min(RAIL_MAX, Math.round(raw / 2) * 2));
      if (pct !== state.value) {
        state.value = pct;
        onRailChange(pct, true);
      }
      setActiveDrag({
        kind: 'rail',
        x: state.guide.colLeft + (state.guide.colWidth * pct) / 100 + state.guide.gapHalf,
        y: Math.max(state.guide.y1 + 12, Math.min(state.guide.y2 - 12, pt.y)),
        text: `${pct}%`,
      });
      return;
    }
    if (sizeDrag.current && onElementSizeChange) {
      const state = sizeDrag.current;
      event.stopPropagation();
      const pt = pagePoint(event.clientX, event.clientY);
      const delta = (pt.x - state.startX) * 0.45 + (pt.y - state.startY) * 0.55;
      const snapped = Math.round((state.startVal + delta) / state.step) * state.step;
      const clamped = Math.max(state.min, Math.min(state.max, snapped));
      if (clamped !== state.value) {
        state.value = clamped;
        onElementSizeChange(state.key, clamped, true);
      }
      setActiveDrag({
        kind: 'resize',
        x: pt.x,
        y: pt.y,
        text: `${clamped}%`,
      });
    }
  }

  function handleSvgPointerEnd(event: ReactPointerEvent<SVGSVGElement>) {
    if (railDrag.current) {
      const state = railDrag.current;
      railDrag.current = null;
      setActiveDrag(null);
      onRailChange?.(state.value, false);
      if (svg.current?.hasPointerCapture(event.pointerId))
        svg.current.releasePointerCapture(event.pointerId);
      setTimeout(() => {
        justDragged.current = false;
      }, 0);
      return;
    }
    if (sizeDrag.current) {
      const state = sizeDrag.current;
      sizeDrag.current = null;
      setActiveDrag(null);
      onElementSizeChange?.(state.key, state.value, false);
      if (svg.current?.hasPointerCapture(event.pointerId))
        svg.current.releasePointerCapture(event.pointerId);
      setTimeout(() => {
        justDragged.current = false;
      }, 0);
    }
  }

  return (
    <svg
      ref={svg}
      viewBox={`0 0 ${page.width} ${page.height}`}
      role={onPick ? 'group' : 'img'}
      aria-label={label}
      data-print-page=""
      onClick={onPick ? onClick : undefined}
      onPointerMove={handleSvgPointerMove}
      onPointerUp={handleSvgPointerEnd}
      onPointerCancel={handleSvgPointerEnd}
      onLostPointerCapture={handleSvgPointerEnd}
      style={{
        fontKerning: 'none',
        fontVariantLigatures: 'none',
        fontSynthesis: 'none',
        // Unhinted advances, so the browser spaces glyphs exactly as the shared metrics do.
        textRendering: 'geometricPrecision',
        cursor: onPick ? 'pointer' : undefined,
      }}
    >
      <g aria-hidden={onPick ? true : undefined}>
        <rect width={page.width} height={page.height} fill="#fff" />
        {page.items.map((item, i) => (
          <ItemView key={i} item={item} hair={hair} />
        ))}
      </g>
      {onPick || isLit ? (
        <g data-hits="">
          {page.hits.map((hit, i) => {
            const lit = isLit?.(hit) ?? false;
            const isPage = hit.el === 'page';
            return (
              <rect
                key={i}
                x={hit.x}
                y={hit.y}
                width={hit.w}
                height={hit.h}
                data-el={hit.el}
                data-index={i}
                data-lit={lit || undefined}
                fill="transparent"
                stroke={lit && !isPage ? 'var(--print-hit, #3b82f6)' : 'none'}
                strokeWidth={1}
                strokeDasharray={lit ? undefined : '2 2'}
                rx={2}
                role={onPick ? 'button' : undefined}
                tabIndex={onPick ? (i === current ? 0 : -1) : undefined}
                aria-label={onPick ? hitLabel(hit) : undefined}
                onFocus={onPick ? () => setFocused(i) : undefined}
                onKeyDown={onPick ? (event) => onKeyDown(event, i) : undefined}
              />
            );
          })}
        </g>
      ) : null}
      {onRailChange && page.guides?.length ? (
        <g data-guides="">
          {page.guides.map((guide, i) => {
            const engaged = hoveredGuide === i || activeDrag?.kind === 'rail';
            const visible = engaged || Boolean(showRailGuide);
            const midY = (guide.y1 + guide.y2) / 2;
            const pillW = Math.min(4.5, Math.max(2.6, guide.gapHalf * 1.1));
            const pillH = Math.min(26, Math.max(12, (guide.y2 - guide.y1) * 0.25));
            return (
              <g
                key={i}
                style={{ cursor: 'col-resize', touchAction: 'none' }}
                role="slider"
                aria-label="Drag notes column divider"
                aria-valuemin={RAIL_MIN}
                aria-valuemax={RAIL_MAX}
                aria-valuenow={Number(values?.railWidth ?? 34)}
                aria-valuetext={`${Number(values?.railWidth ?? 34)}%`}
                tabIndex={-1}
                onPointerEnter={() => setHoveredGuide(i)}
                onPointerLeave={() => setHoveredGuide((prev) => (prev === i ? null : prev))}
                onPointerDown={(e) => startRailDrag(e, guide)}
              >
                <rect
                  x={guide.x - Math.max(6, guide.gapHalf)}
                  y={guide.y1}
                  width={Math.max(12, guide.gapHalf * 2)}
                  height={Math.max(10, guide.y2 - guide.y1)}
                  fill="transparent"
                />
                {visible && (
                  <line
                    x1={guide.x}
                    y1={guide.y1}
                    x2={guide.x}
                    y2={guide.y2}
                    stroke="#3b82f6"
                    strokeWidth={engaged ? 1.2 : 0.9}
                    strokeDasharray={activeDrag?.kind === 'rail' ? undefined : '3 3'}
                    opacity={engaged ? 0.95 : 0.45}
                  />
                )}
                {engaged && (
                  <rect
                    x={guide.x - pillW / 2}
                    y={midY - pillH / 2}
                    width={pillW}
                    height={pillH}
                    rx={pillW / 2}
                    fill="#3b82f6"
                  />
                )}
              </g>
            );
          })}
        </g>
      ) : null}
      {resizeHit && resizeControl ? (
        <g
          data-resize-handle=""
          style={{ cursor: 'nwse-resize', touchAction: 'none' }}
          role="slider"
          aria-label={`Resize ${resizeControl.label.toLowerCase()}`}
          aria-valuemin={resizeControl.min}
          aria-valuemax={resizeControl.max}
          aria-valuenow={resizeValue}
          aria-valuetext={`${resizeValue}%`}
          tabIndex={0}
          onPointerDown={startSizeDrag}
          onClick={(e) => {
            e.stopPropagation();
            justDragged.current = false;
          }}
          onKeyDown={(e) => {
            if (!onElementSizeChange) return;
            const delta =
              e.key === 'ArrowRight' || e.key === 'ArrowUp'
                ? resizeControl.step
                : e.key === 'ArrowLeft' || e.key === 'ArrowDown'
                  ? -resizeControl.step
                  : 0;
            if (!delta) return;
            e.preventDefault();
            e.stopPropagation();
            const next = Math.max(
              resizeControl.min,
              Math.min(resizeControl.max, resizeValue + delta),
            );
            onElementSizeChange(resizeControl.key, next, false);
          }}
        >
          <rect
            x={resizeHit.x + resizeHit.w - 11}
            y={resizeHit.y + resizeHit.h - 11}
            width={22}
            height={22}
            fill="transparent"
          />
          <rect
            x={resizeHit.x + resizeHit.w - 4}
            y={resizeHit.y + resizeHit.h - 4}
            width={8}
            height={8}
            rx={1.5}
            fill="#ffffff"
            stroke="#3b82f6"
            strokeWidth={1.5}
          />
        </g>
      ) : null}
      {activeDrag ? (
        <g pointerEvents="none">
          <rect
            x={Math.min(page.width - 48, Math.max(8, activeDrag.x + 10))}
            y={Math.max(8, activeDrag.y - 11)}
            width={38}
            height={18}
            rx={4}
            fill="#111111"
          />
          <text
            x={Math.min(page.width - 29, Math.max(27, activeDrag.x + 29))}
            y={Math.max(8, activeDrag.y - 11) + 12.5}
            textAnchor="middle"
            fontFamily="system-ui, sans-serif"
            fontSize={9.5}
            fontWeight={600}
            fill="#ffffff"
          >
            {activeDrag.text}
          </text>
        </g>
      ) : null}
    </svg>
  );
});
