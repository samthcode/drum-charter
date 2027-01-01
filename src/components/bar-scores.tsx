import { memo, useMemo, type CSSProperties } from 'react';
import { barMeter, scoreName, type DrumSheet } from '@/lib/drums';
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
  const ends: number[] = [];
  const clips = sheets
    .flatMap((sheet, colour) => {
      const place = sheet.playsFrom;
      if (!place || place.bar > count) return [];
      const first = place.bar - 1;
      const order = playOrder(sheet).slice(0, count - first);
      const end = place.loop ? count : Math.min(count, first + order.length);
      return [{ sheet, colour, first, end, order }];
    })
    .sort((a, b) => a.first - b.first || b.end - a.end);
  return clips.map((clip) => {
    const free = ends.findIndex((end) => end <= clip.first);
    const lane = free < 0 ? ends.length : free;
    ends[lane] = clip.end;
    return { ...clip, lane };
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

export function ScoreClip({
  clip,
  meters,
  heard,
  x,
  view,
  tone,
  onSelect,
}: {
  clip: ReturnType<typeof scoreLanes>[number];
  meters: string[];
  heard: (DrumSheet | null)[];
  x: (i: number) => number;
  view: { left: number; width: number };
  tone: string;
  onSelect: (index: number, id: string) => void;
}) {
  const { sheet, first, end, lane, order } = clip;
  const places = useMemo(() => scoresByBar([sheet], meters), [sheet, meters]);
  const preview = useMemo(() => previewBars(sheet, order), [sheet, order]);
  const left = x(first);
  const music = [];
  const written = (i: number) => order[places[i]?.index ?? (i - first) % order.length].bar;
  for (let i = first; i < end; i++) {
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
  return (
    <button
      type="button"
      className={styles.clip}
      style={
        {
          left,
          width: x(end) - left,
          top: 'calc(var(--lane) * ' + lane + ')',
          '--tone': tone,
        } as CSSProperties
      }
      title={name}
      aria-label={'Inspect ' + name + ' at bar ' + (first + 1)}
      onClick={(e) => {
        const point = e.clientX - e.currentTarget.getBoundingClientRect().left + left;
        let i = first;
        if (e.detail) while (i + 1 < end && x(i + 1) <= point) i++;
        onSelect(i, sheet.id);
      }}
    >
      <span className={styles.clipName}>{name}</span>
      {music}
    </button>
  );
}
