import { ChevronLeft, ChevronRight, Pin } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import type { Section } from '@/lib/model';
import { sheetLabel } from '@/lib/sheet';

/** Both reader layouts use the section's own lyric copy. */
export function SectionLyrics({
  section,
  onCue,
}: {
  section: Section;
  onCue?: (lineId: string) => void;
}) {
  if (!section.lines.length)
    return <p className="section-lyrics-empty">No lyrics in this section.</p>;
  return (
    <div className="section-lyrics-lines">
      {section.lines.map((line) => {
        const pinned = section.cueIds.includes(line.id);
        return onCue ? (
          <button
            key={line.id}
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
          <p key={line.id} className="section-lyric-line" data-pinned={pinned}>
            <span>{line.text}</span>
            {pinned && <Pin size={14} aria-hidden="true" />}
          </p>
        );
      })}
    </div>
  );
}

export function SectionLyricsReader({
  section,
  sections,
  onSection,
  onCue,
  onWholeSong,
  sizeControl,
}: {
  section: Section;
  sections: Section[];
  onSection: (id: string) => void;
  onCue?: (lineId: string) => void;
  onWholeSong?: () => void;
  sizeControl?: ReactNode;
}) {
  const index = sections.findIndex((item) => item.id === section.id);
  const label = sheetLabel(section, sections) ?? section.name;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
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
      <SectionLyrics section={section} onCue={onCue} />
      {onWholeSong && (
        <button type="button" className="detect-chip" onClick={onWholeSong}>
          Whole song lyrics
        </button>
      )}
    </section>
  );
}
