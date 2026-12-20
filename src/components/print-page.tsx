import { memo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { faceCss, fontUrl, PRINT_FACES, type FaceId } from '@/lib/print/faces';
import { hitAt, type Hit, type Item, type Page, type Shape } from '@/lib/print/display';

/** `@font-face` rules for the print faces. Each face has its own family, so the browser never
 * synthesises a weight or slant that the PDF would not have. */
export const PRINT_FONT_CSS = (Object.keys(PRINT_FACES) as FaceId[])
  .map(
    (face) =>
      `@font-face{font-family:'${faceCss(face)}';src:url('${fontUrl(face)}');font-display:block}`,
  )
  .join('');

function ShapeView({ shape }: { shape: Shape }) {
  switch (shape.kind) {
    case 'path':
      return (
        <path
          d={shape.d}
          transform={`translate(${shape.tx} ${shape.ty}) scale(${shape.s})`}
          {...(shape.stroke === undefined
            ? {}
            : { fill: 'none', stroke: 'currentColor', strokeWidth: shape.stroke })}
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
          strokeWidth={shape.width}
          opacity={shape.opacity}
        />
      );
    case 'circle':
      return <circle cx={shape.cx} cy={shape.cy} r={shape.r} />;
  }
}

function ItemView({ item }: { item: Item }) {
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
          strokeWidth={item.stroke ? (item.width ?? 0.5) : undefined}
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
          strokeWidth={item.width}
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
            <ShapeView key={i} shape={shape} />
          ))}
        </g>
      );
  }
}

export type HitHandlers = {
  /** Element (and section) currently highlighted, from a hovered group or a selection. */
  isLit?: (hit: Hit) => boolean;
  onPick?: (hit: Hit) => void;
};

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

/** How far from a region a tap still picks it, in screen pixels. */
const REACH = { coarse: 18, fine: 4 };

/** One laid-out page drawn as SVG at its size in points, with tappable regions on top. The
 * regions form one tab stop; arrow keys move between them and Enter picks one. */
export const PrintPage = memo(function PrintPage({
  page,
  label,
  isLit,
  onPick,
}: { page: Page; label: string } & HitHandlers) {
  const [focused, setFocused] = useState(0);
  const current = Math.min(focused, page.hits.length - 1);
  const svg = useRef<SVGSVGElement>(null);

  function onClick(event: MouseEvent<SVGSVGElement>) {
    if (!onPick) return;
    event.stopPropagation();
    // A click without a pointer (assistive tech) names its region directly.
    const index = (event.target as Element).getAttribute('data-index');
    if (event.detail === 0 && index !== null) return onPick(page.hits[Number(index)]);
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
    if (hit) onPick(hit);
  }

  function onKeyDown(event: KeyboardEvent<SVGRectElement>, index: number) {
    if (!onPick) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      return onPick(page.hits[index]);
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

  return (
    <svg
      ref={svg}
      viewBox={`0 0 ${page.width} ${page.height}`}
      role={onPick ? 'group' : 'img'}
      aria-label={label}
      data-print-page=""
      onClick={onPick ? onClick : undefined}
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
          <ItemView key={i} item={item} />
        ))}
      </g>
      {onPick || isLit ? (
        <g data-hits="">
          {page.hits.map((hit, i) => {
            const lit = isLit?.(hit) ?? false;
            const page = hit.el === 'page';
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
                stroke={lit && !page ? 'var(--print-hit, #3b82f6)' : 'none'}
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
    </svg>
  );
});
