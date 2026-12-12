import { ChevronLeft, ChevronRight, Pencil, Pin } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { canonicalCueSlot } from '@/lib/cut';
import { DUR_MED, MOTION_EASE, prefersReducedMotion } from '@/lib/motion';
import type { LyricCue, LyricSource, Section } from '@/lib/model';
import { sheetLabel } from '@/lib/sheet';
import { CueMusic } from './sheet-music';
import { LyricCueBetweenRule, LyricCueEndNote } from './lyric-cue-sheet';

/** Both reader layouts use the section's own lyric copy. */
export function SectionLyrics({
  section,
  source,
  lyricCues,
  onCue,
}: {
  section: Section;
  source?: LyricSource;
  lyricCues?: readonly LyricCue[];
  onCue?: (lineId: string) => void;
}) {
  if (!section.lines.length)
    return <p className="section-lyrics-empty">No lyrics in this section.</p>;

  const sourceIndexById = source
    ? new Map(source.lines.map((line, index) => [line.id, index]))
    : null;
  const cueBySlot = new Map<string, LyricCue>();
  if (lyricCues?.length) {
    for (const cue of lyricCues) {
      const slot = canonicalCueSlot(cue.line, cue.placement);
      cueBySlot.set(`${slot.line}:${slot.placement}`, { ...cue, ...slot });
    }
  }

  return (
    <div className="section-lyrics-lines">
      {section.lines.map((line) => {
        const pinned = section.cueIds.includes(line.id);
        const sourceIdx = sourceIndexById?.get(line.id);
        const beforeCue = sourceIdx === 0 ? cueBySlot.get('0:before') : undefined;
        const endCue = sourceIdx !== undefined ? cueBySlot.get(`${sourceIdx}:end`) : undefined;
        const afterCue = sourceIdx !== undefined ? cueBySlot.get(`${sourceIdx}:after`) : undefined;
        return (
          <Fragment key={line.id}>
            {beforeCue && <LyricCueBetweenRule text={beforeCue.text} />}
            <CueMusic cue={beforeCue} />
            <div className="section-lyric-item">
              {onCue ? (
                <button
                  type="button"
                  className="section-lyric-line"
                  aria-label={`Pin cue: ${line.text}`}
                  aria-pressed={pinned}
                  onClick={() => onCue(line.id)}
                >
                  <span>{line.text}</span>
                  <Pin size={14} aria-hidden="true" />
                </button>
              ) : (
                <p className="section-lyric-line" data-pinned={pinned}>
                  <span>{line.text}</span>
                  {pinned && <Pin size={14} aria-hidden="true" />}
                </p>
              )}
              {endCue && <LyricCueEndNote text={endCue.text} />}
              <CueMusic cue={endCue} />
            </div>
            {afterCue && <LyricCueBetweenRule text={afterCue.text} />}
            <CueMusic cue={afterCue} />
          </Fragment>
        );
      })}
    </div>
  );
}

export function SectionLyricsReader({
  section,
  sections,
  source,
  lyricCues,
  onSection,
  onCue,
  onWholeSong,
  onEditLyrics,
  sizeControl,
}: {
  section: Section;
  sections: Section[];
  source?: LyricSource;
  lyricCues?: readonly LyricCue[];
  onSection: (id: string) => void;
  onCue?: (lineId: string) => void;
  onWholeSong?: () => void;
  onEditLyrics?: () => void;
  sizeControl?: ReactNode;
}) {
  const index = sections.findIndex((item) => item.id === section.id);
  const label = sheetLabel(section, sections) ?? section.name;
  const heading = useRef<HTMLHeadingElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const prevIndex = useRef(index);

  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  useLayoutEffect(() => {
    const previous = prevIndex.current;
    prevIndex.current = index;
    const node = bodyRef.current;
    if (previous === index || !node || prefersReducedMotion()) return;
    const dir = index > previous ? 1 : -1;
    const animation = node.animate(
      [
        { opacity: 0, transform: `translateX(${dir * 12}px)` },
        { opacity: 1, transform: 'translateX(0)' },
      ],
      { duration: DUR_MED, easing: MOTION_EASE },
    );
    return () => animation.cancel();
  }, [index]);

  return (
    <section className="section-lyrics-reader" aria-label={`${label} lyrics`}>
      <div className="section-lyrics-heading">
        <div aria-live="polite">
          <h2 ref={heading} tabIndex={-1}>
            {label}
          </h2>
          <span>
            {index + 1} of {sections.length}
          </span>
        </div>
        <div className="section-lyrics-navigation">
          {sizeControl}
          {onEditLyrics && (
            <button
              type="button"
              className="icon-button"
              aria-label="Edit section lyrics"
              title="Edit section lyrics"
              onClick={onEditLyrics}
            >
              <Pencil size={16} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label="Previous section"
            disabled={index <= 0}
            onClick={() => onSection(sections[index - 1].id)}
          >
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="Next section"
            disabled={index >= sections.length - 1}
            onClick={() => onSection(sections[index + 1].id)}
          >
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
      {onCue && <p className="section-lyrics-hint">Tap lines to pin your cues.</p>}
      <div ref={bodyRef}>
        <SectionLyrics section={section} source={source} lyricCues={lyricCues} onCue={onCue} />
      </div>
      {onWholeSong && (
        <button type="button" className="detect-chip" onClick={onWholeSong}>
          Whole song lyrics
        </button>
      )}
    </section>
  );
}
