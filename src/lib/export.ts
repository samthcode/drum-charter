import { newSection, type Chart, type ExportProfile, type Song } from './model-core';
import { parseLyrics } from './sectioning';
import {
  buildRenderDocument,
  serializeDocument,
  serializeSetlist,
  type RenderDocument,
} from './render';

export type ExportFormat = 'pdf' | 'markdown' | 'text';
export type ExportLayout = 'stand' | 'roadmap' | 'columns';

/** Reader-chosen export settings. They shape the output only, never the saved chart. */
export type ExportSettings = {
  paper: ExportProfile['paper'];
  lyrics: ExportProfile['lyricMode'];
  density: ExportProfile['density'];
  cues: boolean;
};

export const EXPORT_FORMATS: readonly { value: ExportFormat; label: string; file: string }[] = [
  { value: 'pdf', label: 'PDF', file: 'PDF' },
  { value: 'markdown', label: 'Markdown', file: '.md file' },
  { value: 'text', label: 'Plain text', file: '.txt file' },
];

export const EXPORT_LAYOUTS: readonly { value: ExportLayout; label: string }[] = [
  { value: 'stand', label: 'Stand chart' },
  { value: 'roadmap', label: 'Roadmap' },
  { value: 'columns', label: 'Two columns' },
];

export const EXPORT_LYRICS: readonly { value: ExportSettings['lyrics']; label: string }[] = [
  { value: 'opening', label: 'Opening line' },
  { value: 'selected', label: 'Pinned lines' },
  { value: 'all', label: 'All lyrics' },
  { value: 'none', label: 'None' },
];

/**
 * The one render path for print, PDF, Markdown and plain text. A setlist entry and a single
 * arrangement both go through here, so one song is simply a one-song document.
 */
export function chartDocument(chart: Chart, song: Song, settings?: ExportSettings) {
  // Cue rows drop first, so a chart whose only sections were cues falls back to its lyrics.
  const kept =
    settings && !settings.cues
      ? chart.content.sections.filter((section) => !section.cue)
      : chart.content.sections;
  // A lyrics-only arrangement still needs readable content on paper.
  const lines = chart.source.lines.length
    ? chart.source.lines
    : parseLyrics(chart.source.raw, 'manual').lines;
  const hasSections = kept.some((section) => !section.candidate);
  const sections =
    !hasSections && lines.length
      ? [
          {
            ...newSection('Lyrics', 'custom', lines),
            // A stable id keeps the rendered section from remounting on every recompute.
            id: `${chart.id}-lyrics`,
            titleMode: 'custom' as const,
            lyricMode: 'all' as const,
          },
        ]
      : kept;
  const profile = chart.content.profile;
  const content = settings
    ? {
        ...chart.content,
        sections,
        profile: {
          ...profile,
          paper: settings.paper,
          lyricMode: settings.lyrics,
          // A chart that chose compact keeps it; otherwise the reader's density applies.
          density: profile.density === 'compact' ? profile.density : settings.density,
        },
      }
    : { ...chart.content, sections };
  return buildRenderDocument(
    song,
    content,
    chart.source.permitted,
    chart.source.attribution,
    chart.source.warnings,
  );
}

export type ExportDocument = {
  key: string;
  note: string;
  document: RenderDocument;
};

/** A setlist prints a running-order cover; a single song prints on its own. */
export type ExportCover = { name: string; notes: string } | null;

export function exportText(
  cover: ExportCover,
  documents: readonly ExportDocument[],
  markdown: boolean,
): string {
  if (!cover && documents.length === 1) return serializeDocument(documents[0].document, markdown);
  return serializeSetlist(
    cover?.name ?? '',
    cover?.notes ?? '',
    documents.map(({ note, document }) => ({ note, document })),
    markdown,
  );
}

/** Estimated printed pages for measured paper heights (CSS px) on a page of `pageHeight`. */
export function estimatePages(paperHeights: readonly number[], pageHeight: number): number {
  if (pageHeight <= 0) return paperHeights.length;
  return paperHeights.reduce(
    // Allow a couple of pixels of rounding before spilling onto another page.
    (total, height) => total + Math.max(1, Math.ceil((height - 2) / pageHeight)),
    0,
  );
}

/** Page height in CSS px (96 dpi) for the chosen paper. */
export const PAGE_SIZE_PX: Record<ExportSettings['paper'], { width: number; height: number }> = {
  A4: { width: 794, height: 1123 },
  Letter: { width: 816, height: 1056 },
};

/** The split of `heights` into two columns with the shorter tallest column. */
function balancedSplit(heights: number[]): { split: number; tallest: number } {
  const total = heights.reduce((sum, height) => sum + height, 0);
  let best = { split: heights.length, tallest: total };
  let left = 0;
  for (let split = 1; split < heights.length; split++) {
    left += heights[split - 1];
    const tallest = Math.max(left, total - left);
    if (tallest < best.tallest) best = { split, tallest };
  }
  return best;
}

/**
 * Two-column print layout, paginated here rather than by CSS multi-column (WebKit flattens
 * multi-column content when it prints). Sections fill the left column and then the right,
 * page by page, never splitting a section; the last page balances its two columns. `first`
 * and `rest` are the column heights available on the first and later pages, and `footer` is
 * the room the last page keeps for the footer. Returns the section index where each column
 * after the first begins; consecutive pairs of columns share a page.
 */
export function packColumns(heights: number[], first: number, rest: number, footer = 0): number[] {
  const starts: number[] = [];
  let start = 0;
  for (let page = 0; start < heights.length; page++) {
    const budget = page === 0 ? first : rest;
    const remaining = heights.slice(start);
    const balanced = balancedSplit(remaining);
    if (balanced.tallest <= budget - footer) {
      starts.push(start);
      if (balanced.split < remaining.length) starts.push(start + balanced.split);
      break;
    }
    for (let column = 0; column < 2 && start < heights.length; column++) {
      starts.push(start);
      let used = 0;
      do used += heights[start++];
      while (start < heights.length && used + heights[start] <= budget);
    }
  }
  return starts.slice(1);
}

/**
 * A readable export file name: "Song - Artist", plus "(Arrangement)" when the song has more
 * than one. Characters file systems reject are dropped. Browsers name a saved PDF after the
 * page title, so the export page uses this as its title.
 */
export function exportFileName(parts: {
  title: string;
  artist?: string | null;
  arrangement?: string | null;
}): string {
  const artist = parts.artist?.trim();
  const arrangement = parts.arrangement?.trim();
  const name = `${parts.title.trim() || 'Untitled'}${artist ? ` - ${artist}` : ''}${
    arrangement ? ` (${arrangement})` : ''
  }`;
  return name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Safari's print path (and so every iOS browser, which all use WebKit) adds roughly 15 mm of
 * its own margin around every page, on top of any the page sets. The export page then leaves
 * the gutters to Safari instead of stacking its own on top.
 */
export function printsWithOwnMargins(userAgent: string): boolean {
  if (/iPhone|iPad|iPod/.test(userAgent)) return true;
  return /AppleWebKit/.test(userAgent) && !/(Chrome|Chromium|Edg|OPR)\//.test(userAgent);
}
