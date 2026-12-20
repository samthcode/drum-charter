import { sectionTimings, vocalEntryText, vocalOffset } from './section-tempo';
import type { ChartContent, LyricSource, Role, Section, Song } from './model-core';
import { newSection, resolveSectionTitles, validMeter } from './model-core';
import type { DrumSheet } from './drums';
import { lyricCuesForSection } from './cut';
import { parseLyrics } from './sectioning';
import { STAND, sectionLook, type ChartLook, type SectionException } from './print/look';

export interface RenderSection {
  id: string;
  role: Role;
  name: string;
  /** A cue row (a call-out between sections) rather than a section of the song. */
  cue: boolean;
  /** Rehearsal mark (A, B… or 1, 2…); empty for cue rows or when marks are off. */
  mark: string;
  bars: number | null;
  /** The printed count: a bar number, `?`, or the section's own expression. */
  count: string;
  countWord: '' | 'bar' | 'bars';
  /** Tempo and time at the section's start, e.g. `112 BPM · 4/4`. */
  musical: string;
  /** Tempo/time label printed on this section according to `look.showTempo` (`changes`/`all`/`none`). */
  tempoLabel: string;
  vocalEntry: string;
  lyrics: string[];
  notes: string;
  changes: { bar: string; text: string }[];
  /** Written lyric cues in this section, with any notation attached to them. */
  cues: { text: string; sheets: DrumSheet[] }[];
  sheets: DrumSheet[];
  /** The look this section prints with: the export look plus its own exceptions. */
  look: ChartLook;
  excepted: boolean;
}

export interface RenderDocument {
  title: string;
  artist: string;
  arrangement: string;
  bpm: number | null;
  meter: string;
  /** Total bars, or null when a section's count is unknown. */
  totalBars: number | null;
  metadata: string;
  notes: string;
  sections: RenderSection[];
  warnings: string[];
  attribution: string;
  /** A chart with lyrics and no sections prints its lyrics in full, without a rail. */
  lyricsOnly: boolean;
  look: ChartLook;
}

export type RenderOptions = {
  source?: LyricSource;
  permitted?: boolean;
  attribution?: string;
  warnings?: string[];
  look?: ChartLook;
  exceptions?: Record<string, SectionException>;
};

/** On the 1 is the default reading, so only an offset or an older note prints. */
function vocalEntryLabel(section: Section, meter: string) {
  const offset = vocalOffset(section);
  return [offset ? vocalEntryText(offset, meter) : '', section.pickup.trim()]
    .filter(Boolean)
    .join(' · ');
}

const MARK_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function markFor(index: number, marks: ChartLook['marks']) {
  if (marks === 'none') return '';
  if (marks === 'numbers') return String(index + 1);
  // AA, AB… after Z, as rehearsal letters run on long charts.
  let n = index;
  let mark = '';
  do {
    mark = MARK_LETTERS[n % 26] + mark;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return mark;
}

const UNITS = {
  quarter: 'quarter-note',
  'dotted-quarter': 'dotted-quarter',
  eighth: 'eighth-note',
  half: 'half-note',
} as const;

/**
 * The one document model behind every export: PDF pages and Markdown and plain text are all
 * drawn from it. Visibility is resolved here (look, section exceptions, lyric permission), so
 * every format shows the same content.
 */
export function buildRenderDocument(
  song: Song,
  content: ChartContent,
  options: RenderOptions = {},
): RenderDocument {
  const look = options.look ?? STAND;
  const permitted = options.permitted ?? true;
  const exceptions = options.exceptions ?? {};
  const warnings: string[] = [...(options.warnings ?? [])];
  const kept = content.sections.filter(
    (s) => !s.candidate && (!s.cue || sectionLook(look, exceptions[s.id]).showCues),
  );
  // A lyrics-only arrangement still needs readable content on paper.
  const source = options.source;
  const sourceLines = source?.lines.length
    ? source.lines
    : source?.raw.trim()
      ? parseLyrics(source.raw, 'manual').lines
      : [];
  const lyricsOnly = !kept.some((s) => !s.cue) && sourceLines.length > 0;
  const sections = lyricsOnly
    ? [
        {
          ...newSection('Lyrics', 'custom', sourceLines),
          id: 'lyrics',
          titleMode: 'custom' as const,
        },
      ]
    : resolveSectionTitles(kept);
  const unknown = lyricsOnly
    ? 0
    : sections.filter((s) => !s.cue && s.bars === null && !s.expression?.trim()).length;
  if (unknown)
    warnings.push(`${unknown} section${unknown === 1 ? '' : 's'} with unknown bar counts.`);
  if (content.sections.some((s) => s.candidate))
    warnings.push('Unconfirmed instrumental candidates are not included.');
  if (!permitted && sections.some((s) => s.lines.length))
    warnings.push('Lyrics are hidden until you confirm permission to use them.');
  if (sections.some((s) => s.role === 'unknown' && !s.cue))
    warnings.push('Some section labels remain unassigned.');
  if (
    !validMeter(content.meter) ||
    sections.some((s) => !validMeter(s.meter) || s.changes.some((c) => !validMeter(c.meter)))
  )
    warnings.push('Review the invalid time signature before performance.');
  const songSections = sections.filter((s) => !s.cue);
  const totalBars = songSections.some((s) => s.bars === null)
    ? null
    : songSections.reduce((n, s) => n + (s.bars ?? 0), 0);
  const metadata = [
    content.bpm ? `${content.bpm} ${UNITS[content.beatUnit]} BPM` : 'BPM unknown',
    content.meter || 'Meter unknown',
    `${songSections.length} section${songSections.length === 1 ? '' : 's'}`,
    totalBars === null ? 'Bar total incomplete' : `${totalBars} bars`,
  ].join(' · ');
  const timings = sectionTimings(sections, content.bpm, content.meter);
  const normBpm = (value: number | null) => (value !== null && value > 0 ? value : null);
  let markIndex = 0;
  let prevBpm = normBpm(content.bpm);
  let prevMeter = content.meter;
  const rendered = sections.map((s): RenderSection => {
    const exception = exceptions[s.id];
    const own = sectionLook(look, exception);
    const runs = timings.get(s.id)!.runs;
    const { bpm, meter } = runs[0];
    const curBpm = normBpm(bpm);
    const lastRun = runs.at(-1)!;
    const expression = s.expression?.trim();
    const changes = s.changes
      .slice()
      .sort((a, b) => a.bar - b.bar)
      .map((c) => {
        if (s.bars !== null && c.bar > s.bars)
          warnings.push(`${s.name}: change at bar ${c.bar} is outside its bar count.`);
        return {
          bar: `Bar ${c.bar}`,
          text: [c.bpm !== null ? `${c.bpm} BPM` : '', c.meter, c.note].filter(Boolean).join(' · '),
        };
      });
    const cues =
      own.showCues && source
        ? lyricCuesForSection(content.lyricCues, s, source).map((cue) => ({
            text: cue.text,
            sheets: visibleSheets(cue.sheets, own),
          }))
        : [];
    const musical = [curBpm ? `${curBpm} BPM` : '', meter].filter(Boolean).join(' · ');
    let tempoLabel = '';
    if (!s.cue && !lyricsOnly) {
      if (look.showTempo === 'all') tempoLabel = musical;
      else if (look.showTempo === 'changes') {
        const bpmChanged = curBpm !== null && curBpm !== prevBpm;
        const meterChanged = !!meter && meter !== prevMeter;
        tempoLabel = [bpmChanged ? `${curBpm} BPM` : '', meterChanged ? meter : '']
          .filter(Boolean)
          .join(' · ');
      }
      // Advance tracker: if internal changes were printed, the player already saw the ending state.
      const end = own.showChanges ? lastRun : runs[0];
      prevBpm = normBpm(end.bpm);
      prevMeter = end.meter;
    }
    return {
      id: s.id,
      role: s.role,
      // A cue row reads as its own words, as on the chart.
      name: s.cue ? s.notes.trim() || 'Cue' : s.name || 'Unnamed section',
      cue: !!s.cue,
      mark: s.cue || lyricsOnly ? '' : markFor(markIndex++, look.marks),
      bars: s.bars,
      count: expression || (s.bars === null ? '?' : String(s.bars)),
      countWord: expression ? '' : s.bars === 1 ? 'bar' : 'bars',
      musical,
      tempoLabel,
      vocalEntry: own.showEntry ? vocalEntryLabel(s, meter) : '',
      lyrics: !permitted
        ? []
        : lyricsOnly
          ? stanzaLines(s.lines)
          : visibleLyrics(s, own, exception?.lyrics),
      // A freeform count expression replaced notes as the place for "14 + 2 stop" text.
      notes: own.showNotes && !s.cue && !expression ? s.notes.trim() : '',
      changes: own.showChanges ? changes : [],
      cues: cues.filter((cue) => cue.text.trim() || cue.sheets.length),
      sheets: visibleSheets(s.sheets, own),
      look: own,
      excepted: !!exception && Object.keys(exception).length > 0,
    };
  });
  const hasPrintedLyrics = rendered.some((s) => s.lyrics.length > 0);
  return {
    title: song.title,
    artist: song.artist,
    arrangement: content.name,
    bpm: content.bpm,
    meter: content.meter,
    totalBars,
    metadata,
    notes: look.showNotes ? content.notes.trim() : '',
    sections: rendered,
    warnings,
    attribution: hasPrintedLyrics ? (options.attribution ?? '') : '',
    lyricsOnly,
    look,
  };
}

/** Every line, with an empty line between stanzas. */
function stanzaLines(lines: Section['lines']) {
  return lines.flatMap((line, i) =>
    i > 0 && line.stanza !== lines[i - 1].stanza ? ['', line.text] : [line.text],
  );
}

function visibleSheets(sheets: DrumSheet[] | undefined, look: ChartLook) {
  if (look.notation === 'none' || !sheets) return [];
  return sheets.filter((sheet) => !sheet.hidden && sheet.bars.length);
}

/** A section's printed lyrics. Its own exception wins, then a lyric mode saved on the section
 * itself, then the export look. */
export function visibleLyrics(
  section: Section,
  look: ChartLook,
  exception?: ChartLook['lyrics'],
): string[] {
  const mode =
    exception ??
    (section.lyricMode === 'inherit'
      ? look.lyrics
      : section.lyricMode === 'selected'
        ? 'pinned'
        : section.lyricMode);
  if (mode === 'none') return [];
  if (mode === 'opening') return section.lines.slice(0, 1).map((l) => l.text);
  if (mode === 'pinned')
    return section.lines.filter((l) => section.cueIds.includes(l.id)).map((l) => l.text);
  return section.lines.map((l) => l.text);
}
