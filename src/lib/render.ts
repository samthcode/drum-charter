import { sectionBars } from './bar-count';
import { buildSectionTimeline } from './play-follow';
import {
  isGradualChange,
  sectionTimings,
  vocalEntryText,
  vocalOffset,
  type Run,
} from './section-tempo';
import { songTempo } from './song-tempo';
import { sameTempo, shownTempo, tempoUnitText, tempoWords, type Tempo } from './tempo-unit';
import type { ChartContent, LyricSource, Role, Section, SectionChange, Song } from './model-core';
import { newSection, resolveSectionTitles, validMeter } from './model-core';
import type { DrumSheet } from './drums';
import { lyricCuesForSection } from './cut';
import { inPlayOrder } from './score-placement';
import { parseLyrics } from './sectioning';
import { noteText } from './sheet';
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
  /** What the BPM counts, in words: `BPM`, or `dotted crotchet` where a number is ambiguous. */
  bpmUnit: string;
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
function vocalEntryLabel(section: Section, { meter, unit }: Tempo) {
  const offset = vocalOffset(section);
  return [offset ? vocalEntryText(offset, meter, unit) : '', section.pickup.trim()]
    .filter(Boolean)
    .join(' · ');
}

/** Round an interpolated ramp BPM cleanly for display (whole when close, else 1 decimal). */
function displayBpm(bpm: number) {
  const whole = Math.round(bpm);
  return Math.abs(bpm - whole) < 0.05 ? whole : Math.round(bpm * 10) / 10;
}

/** Resolve a gradual change's actual start/end runs (following metre-split continuations). */
function resolvedRamp(change: SectionChange, runs: readonly Run[]) {
  const startIdx = runs.findIndex(
    (item) => item.offset === change.bar - 1 && item.endBpm !== undefined,
  );
  if (startIdx < 0) return null;
  let lastIdx = startIdx;
  while (runs[lastIdx + 1]?.rampContinue) lastIdx++;
  return { start: runs[startIdx], end: runs[lastIdx] };
}

/** A change inside a section prints the tempo (or gradual ramp) it starts, in the unit in force there. */
function changeTempo(change: SectionChange, runs: readonly Run[]) {
  if (change.bpm === null) return '';
  if (isGradualChange(change)) {
    const resolved = resolvedRamp(change, runs);
    const startTempo =
      resolved?.start ?? runs.findLast((item) => item.offset < change.bar) ?? runs[0];
    const targetBpm = displayBpm(resolved?.end.endBpm ?? change.bpm);
    const targetTempo: Tempo = {
      ...(resolved?.end ?? startTempo),
      bpm: targetBpm,
    };
    const startBpm = displayBpm(shownTempo(startTempo).bpm);
    if (startBpm && startBpm !== shownTempo(targetTempo).bpm) {
      const verb = shownTempo(targetTempo).bpm > startBpm ? 'Speed up' : 'Slow down';
      return `${verb} ${startBpm} to ${tempoWords(targetTempo)}`;
    }
    return `Gradual to ${tempoWords(targetTempo)}`;
  }
  const run = runs.findLast((item) => item.offset < change.bar) ?? runs[0];
  return tempoWords({ ...run, bpm: change.bpm });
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
    : sections.filter((s) => !s.cue && !s.fermata && s.bars === null && !s.expression?.trim())
        .length;
  if (unknown)
    warnings.push(`${unknown} section${unknown === 1 ? '' : 's'} with unknown bar counts.`);
  const timeline = lyricsOnly
    ? null
    : buildSectionTimeline(sections, {
        bpm: content.bpm,
        meter: content.meter,
        unit: content.tempoUnit,
        source,
        duration: song.duration,
      });
  for (const seg of timeline?.segments ?? []) {
    if (seg.fermataOverlap) {
      warnings.push(
        `${seg.label || 'Fermata'}: next-section timestamp is earlier than the previous section's end.`,
      );
    }
  }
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
  const countedSections = songSections.filter((s) => !s.fermata);
  const totalBars = countedSections.some((s) => sectionBars(s) === null)
    ? null
    : countedSections.reduce((n, s) => n + sectionBars(s)!, 0);
  const metadata = [
    content.bpm ? tempoWords(songTempo(content)) : 'BPM unknown',
    content.meter || 'Meter unknown',
    `${songSections.length} section${songSections.length === 1 ? '' : 's'}`,
    totalBars === null ? 'Bar total incomplete' : `${totalBars} bars`,
  ].join(' · ');
  const timings = sectionTimings(sections, content.bpm, content.meter, content.tempoUnit);
  let markIndex = 0;
  let previous = songTempo(content);
  let row = previous.meter;
  const rendered = sections.map((s): RenderSection => {
    const exception = exceptions[s.id];
    const own = sectionLook(look, exception);
    const runs = timings.get(s.id)!.runs;
    const start = runs[0];
    const { meter } = start;
    const expression = s.expression?.trim();
    const bars = sectionBars(s);
    const changes = s.changes
      .slice()
      .sort((a, b) => a.bar - b.bar)
      .map((c) => {
        if (bars !== null && c.bar > bars)
          warnings.push(`${s.name}: change at bar ${c.bar} is outside its bar count.`);
        const resolved = isGradualChange(c) ? resolvedRamp(c, runs) : null;
        const resolvedToBar: number | 'end' | null = resolved
          ? resolved.end.rampToEnd || (bars !== null && resolved.end.endOffset === bars)
            ? 'end'
            : (resolved.end.endOffset ?? c.bar) + 1
          : isGradualChange(c)
            ? c.toBar
            : null;
        const barLabel =
          resolvedToBar !== null
            ? `Bar ${c.bar} to ${resolvedToBar === 'end' ? 'End' : `Bar ${resolvedToBar}`}`
            : `Bar ${c.bar}`;
        return {
          bar: barLabel,
          text: [changeTempo(c, runs), c.meter, c.note].filter(Boolean).join(' · '),
        };
      });
    const cues =
      own.showCues && source
        ? lyricCuesForSection(content.lyricCues, s, source).map((cue) => ({
            text: cue.text,
            sheets: visibleSheets(cue.sheets, own),
          }))
        : [];
    const musical = [start.bpm ? tempoWords(start) : '', meter].filter(Boolean).join(' · ');
    let tempoLabel = '';
    if (!s.cue && !lyricsOnly) {
      if (look.showTempo === 'all') tempoLabel = musical;
      else if (look.showTempo === 'changes')
        tempoLabel = [
          start.bpm && !sameTempo(start, previous) ? tempoWords(start) : '',
          meter && (meter !== previous.meter || meter !== row) ? meter : '',
        ]
          .filter(Boolean)
          .join(' · ');
      // Advance tracker: if internal changes were printed, the player already saw the ending state.
      const lastRun = runs.at(-1)!;
      previous = own.showChanges ? { ...lastRun, bpm: lastRun.endBpm ?? lastRun.bpm } : start;
      row = meter;
    }
    return {
      id: s.id,
      role: s.role,
      // A cue row reads as its own words, as on the chart.
      name: s.cue ? noteText(s).trim() || 'Cue' : s.name || 'Unnamed section',
      cue: !!s.cue,
      mark: s.cue || lyricsOnly ? '' : markFor(markIndex++, look.marks),
      bars,
      count: s.fermata ? 'Free' : expression || (bars === null ? '?' : String(bars)),
      countWord: s.fermata || expression ? '' : bars === 1 ? 'bar' : 'bars',
      musical,
      tempoLabel,
      vocalEntry: own.showEntry ? vocalEntryLabel(s, start) : '',
      lyrics: !permitted
        ? []
        : lyricsOnly
          ? stanzaLines(s.lines)
          : visibleLyrics(s, own, exception?.lyrics),
      notes: own.showNotes && !s.cue ? s.notes.trim() : '',
      changes: own.showChanges ? changes : [],
      cues: cues.filter((cue) => cue.text.trim() || cue.sheets.length),
      // A cue takes no time, so its scores keep the order they were added in.
      sheets: s.cue ? visibleSheets(s.sheets, own) : inPlayOrder(visibleSheets(s.sheets, own)),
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
    bpmUnit: tempoUnitText(content.meter, content.tempoUnit, true),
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

export type LyricUse = {
  /** Some lyrics print. A cue row never prints its own. */
  included: boolean;
  /** Something else is left without them: false when every song is lyrics only. */
  omittable: boolean;
};

/** What a chart's or setlist's documents do with lyrics, whatever setting put them there. */
export function lyricUse(documents: readonly RenderDocument[]): LyricUse {
  return {
    included: documents.some((doc) =>
      doc.sections.some((s) => !s.cue && s.lyrics.some((line) => line.trim())),
    ),
    omittable: documents.some((doc) => !doc.lyricsOnly),
  };
}

/** The same document with no lyrics at all. Turning the look's lyrics off is not enough: section
 * exceptions, older sections' own lyric modes and lyrics-only songs all print theirs regardless. */
export function withoutLyrics(doc: RenderDocument): RenderDocument {
  return {
    ...doc,
    attribution: '',
    sections: doc.sections.map((section) => ({ ...section, lyrics: [] })),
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
