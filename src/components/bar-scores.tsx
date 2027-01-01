import { memo, useMemo, type CSSProperties } from 'react';
import { scoreName, type DrumSheet } from '@/lib/drums';
import { playOrder } from '@/lib/drum-form';
import { scoresByBar } from '@/lib/score-placement';
import { DrumSystem } from './drum-stave';
import { laySlide, type OrderedBar } from './play-layout';
import { useCrossStick } from './use-cross-stick';
import styles from './section-bars.module.css';

// Pack the spans as written, before a fill takes precedence in playback.
export function scoreLanes(sheets: DrumSheet[], count: number) {
  const ends: number[] = [];
  const clips = sheets
    .flatMap((sheet, colour) => {
      const place = sheet.playsFrom;
      if (!place || place.bar > count) return [];
      const first = place.bar - 1;
      const order = playOrder(sheet);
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

// Draw a continuous preview with Play's existing renderer. Keep long scores virtualised.
const Music = memo(function Music({
  sheet,
  order,
  index,
  length,
}: {
  sheet: DrumSheet;
  order: OrderedBar[];
  index: number;
  length: number;
}) {
  useCrossStick();
  const { drawing } = laySlide(
    sheet,
    order.slice(index, index + length),
    { width: 320, height: 120 },
    { size: 100, loops: false, stepped: false },
  ).items[0];
  return <DrumSystem {...drawing} piece={undefined} bars={drawing.sheet.bars} />;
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
  const left = x(first);
  const music = [];
  const indexAt = (i: number) => places[i]?.index ?? (i - first) % order.length;
  for (let i = first; i < end;) {
    const index = indexAt(i);
    let to = i + 1;
    while (
      to < end &&
      to - i < 4 &&
      indexAt(to) === index + to - i &&
      order[indexAt(to)].bar === order[index].bar + to - i
    )
      to++;
    if (x(to) >= view.left - 100 && x(i) <= view.left + view.width + 100) {
      const stops = heard
        .slice(i, to)
        .map(
          (s, j) =>
            (s === sheet ? 'black' : '#0005') +
            ' ' +
            ((x(i + j) - x(i)) / (x(to) - x(i))) * 100 +
            '% ' +
            ((x(i + j + 1) - x(i)) / (x(to) - x(i))) * 100 +
            '%',
        );
      music.push(
        <span
          key={i}
          className={styles.music}
          style={{
            left: x(i) - left,
            width: x(to) - x(i),
            maskImage: 'linear-gradient(to right, ' + stops.join(',') + ')',
          }}
        >
          <Music sheet={sheet} order={order} index={index} length={to - i} />
        </span>,
      );
    }
    i = to;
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
