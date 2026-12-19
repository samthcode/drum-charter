import { sectionTimings, vocalEntryText, vocalOffset } from './section-tempo';
import type { ChartContent, ExportProfile, Role, Section, Song } from './model-core';
import { resolveSectionTitles, validMeter } from './model-core';
import { defaultAppearance } from './appearance-core';

/** On the 1 is the default reading, so only an offset or an older note prints. */
function vocalEntryLabel(section: Section, meter: string) {
  const offset = vocalOffset(section);
  return [offset ? vocalEntryText(offset, meter) : '', section.pickup.trim()]
    .filter(Boolean)
    .join(' · ');
}

export interface RenderSection {
  id: string;
  role: Role;
  title: string;
  count: string;
  musical: string;
  /** Where the vocal comes in against the downbeat, plus any older free-text pickup note. */
  vocalEntry: string;
  lyrics: string[];
  notes: string;
  changes: string[];
}
export interface RenderDocument {
  title: string;
  artist: string;
  subtitle: string;
  metadata: string;
  notes: string;
  sections: RenderSection[];
  profile: ExportProfile;
  warnings: string[];
  attribution: string;
}
export function buildRenderDocument(
  song: Song,
  content: ChartContent,
  permitted = true,
  attribution = '',
  sourceWarnings: string[] = [],
): RenderDocument {
  const profile = content.profile;
  const appearance = profile.appearance ?? defaultAppearance();
  const warnings: string[] = [...sourceWarnings];
  const sections = resolveSectionTitles(content.sections).filter((s) => !s.candidate);
  const unknown = sections.filter((s) => s.bars === null && !s.expression?.trim()).length;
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
  const unit = {
    quarter: 'quarter-note',
    'dotted-quarter': 'dotted-quarter',
    eighth: 'eighth-note',
    half: 'half-note',
  }[content.beatUnit];
  const metadata = [
    content.bpm ? `${content.bpm} ${unit} BPM` : 'BPM unknown',
    content.meter || 'Meter unknown',
    `${sections.length} sections`,
    unknown ? 'Bar total incomplete' : `${sections.reduce((n, s) => n + (s.bars ?? 0), 0)} bars`,
  ].join(' · ');
  const timings = sectionTimings(sections, content.bpm, content.meter);
  const rendered = sections.map((s, index): RenderSection => {
    const { bpm, meter } = timings.get(s.id)!.runs[0];
    const musical = [bpm ? `${bpm} BPM` : '', meter].filter(Boolean).join(' · ');
    const changes = s.changes
      .slice()
      .sort((a, b) => a.bar - b.bar)
      .map((c) => {
        if (s.bars !== null && c.bar > s.bars) {
          warnings.push(`${s.name}: change at bar ${c.bar} is outside its bar count.`);
        }
        return `Bar ${c.bar}: ${[c.bpm !== null ? `${c.bpm} BPM` : '', c.meter, c.note].filter(Boolean).join(' · ')}`;
      });
    const expression = s.expression?.trim();
    return {
      id: s.id,
      role: s.role,
      title: s.cue
        ? ''
        : appearance.showSectionTitles
          ? `${appearance.showSectionNumbers ? `${index + 1}. ` : ''}${s.name || 'Unnamed section'}`
          : appearance.showSectionNumbers
            ? `${index + 1}.`
            : '',
      count: appearance.showBarCounts
        ? expression
          ? expression
          : s.bars === null
            ? '? bars'
            : `${s.bars} bars`
        : '',
      musical: appearance.showSectionTempo ? musical : '',
      vocalEntry: appearance.showPickups ? vocalEntryLabel(s, meter) : '',
      lyrics: permitted && appearance.showLyrics ? visibleLyrics(s, profile) : [],
      notes: profile.showNotes && !expression ? s.notes : '',
      changes: appearance.showChanges ? changes : [],
    };
  });
  return {
    title: song.title,
    artist: appearance.showArtist ? song.artist : '',
    subtitle: appearance.showSubtitle ? content.name : '',
    metadata,
    notes: profile.showNotes ? content.notes : '',
    sections: rendered,
    profile,
    warnings,
    attribution,
  };
}
export function visibleLyrics(section: Section, profile: ExportProfile): string[] {
  const mode = section.lyricMode === 'inherit' ? profile.lyricMode : section.lyricMode;
  if (mode === 'none') return [];
  if (mode === 'opening') return section.lines.slice(0, profile.openingLines).map((l) => l.text);
  if (mode === 'selected')
    return section.lines.filter((l) => section.cueIds.includes(l.id)).map((l) => l.text);
  return section.lines.map((l) => l.text);
}
export const escapeMarkdown = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/([\\`*_{}\[\]()#+.!|>~-])/g, '\\$1');
export function serializeDocument(doc: RenderDocument, markdown: boolean): string {
  const e = markdown ? escapeMarkdown : (s: string) => s;
  const parts = [
    doc.profile.showTitle
      ? `${markdown ? '# ' : ''}${e(doc.title)}${doc.artist ? ` — ${e(doc.artist)}` : ''}`
      : '',
    e(doc.subtitle),
    doc.profile.showMetadata ? e(doc.metadata) : '',
    doc.warnings.length
      ? `${markdown ? '> ' : ''}DRAFT / REVIEW: ${doc.warnings.map(e).join(' ')}`
      : '',
    doc.notes ? e(doc.notes) : '',
  ];
  for (const s of doc.sections)
    parts.push(
      [s.title, s.count, s.musical].filter(Boolean).length
        ? `${markdown ? '## ' : ''}${[s.title, s.count, s.musical].filter(Boolean).map(e).join(' · ')}`
        : '',
      s.vocalEntry ? `Vocal entry: ${e(s.vocalEntry)}` : '',
      s.lyrics.map(e).join('\n'),
      s.notes ? `${markdown ? '**Notes:**' : 'Notes:'} ${e(s.notes)}` : '',
      s.changes.map(e).join('\n'),
    );
  if (doc.attribution) parts.push(e(doc.attribution));
  return parts.filter(Boolean).join('\n\n') + '\n';
}
export function serializeSetlist(
  name: string,
  notes: string,
  entries: { note: string; document: RenderDocument }[],
  markdown: boolean,
): string {
  const e = markdown ? escapeMarkdown : (s: string) => s;
  return `${markdown ? '# ' : ''}${e(name)}\n\n${e(notes)}\n\n${entries.map(({ note, document }, i) => `${i + 1}. ${e(document.title)}${note ? `\nTransition: ${e(note)}` : ''}\n\n${serializeDocument(document, markdown)}`).join('\n\n---\n\n')}`;
}
