import {
  gridTicks,
  barMeter,
  meterLabel,
  meterText,
  openingBars,
  barDirections,
  restAt,
  signAt,
  canLink,
  strokeOf,
  KIT,
  isCymbal,
  beatLengths,
  scoreName,
  type Drum,
  type DrumHit,
  type DrumSheet,
} from '../drums';
import { shownGrouping } from '../score-marks';
import type { RenderDocument, RenderSection } from '../render';
import { chartPlaysText } from '../score-placement';
import type { ChartLook, ScoreLook } from './look';

/* ───────────── Drum tab ───────────── */

const TAB_ROWS: readonly (readonly [string, readonly Drum[]])[] = [
  ['CR', ['crash']],
  ['RD', ['ride']],
  ['HH', ['hat', 'open']],
  ['C2', ['crash2']],
  ['CH', ['china']],
  ['SP', ['splash']],
  ['RB', ['bell']],
  ['CB', ['cowbell']],
  ['T1', ['high']],
  ['T2', ['mid']],
  ['SD', ['snare']],
  ['FT', ['floor']],
  ['F2', ['floor2']],
  ['B2', ['kick2']],
  ['BD', ['kick']],
  ['HF', ['pedal']],
];
const CYMBALS = new Set<Drum>(['crash', 'ride', 'hat', 'pedal']);

/** Cells per beat: the coarsest grid that holds every hit, at least sixteenths (or eighths in
 * a compound beat) so a bar of crotchets still reads as a bar. */
function cellsFor(hits: DrumHit[], length: number) {
  const grids = length === 72 ? [3, 6, 12, 9, 18, 24, 36, 72] : [4, 3, 8, 6, 12, 16, 24, 48];
  return grids.find((n) => hits.every((h) => (h.tick * n) % length === 0)) ?? grids.at(-1)!;
}

function countCells(beat: number, cells: number, length: number) {
  const n = String(beat);
  if (cells === 4 && length === 48) return `${n}e+a`;
  if (cells === 3) return length === 72 ? `${n}+a` : `${n}ta`;
  return (n + '.'.repeat(cells)).slice(0, Math.max(cells, n.length));
}

function hitChar(hit: DrumHit) {
  if (strokeOf(hit) === 'flam') return 'f';
  if (hit.stroke) return hit.stroke === 'drag' ? 'd' : 'z';
  if (hit.mark === 'ghost') return 'g';

  const char = hit.drum === 'open' ? 'o' : CYMBALS.has(hit.drum) || isCymbal(hit.drum) ? 'x' : 'o';
  return hit.mark === 'accent' || hit.mark === 'marcato' ? char.toUpperCase() : char;
}

type TabBar = { counts: string; rows: Map<string, string> };

function tabBar(sheet: DrumSheet, index: number): TabBar {
  const lengths = beatLengths(barMeter(sheet, index));
  let counts = '';
  const rows = new Map<string, string>(TAB_ROWS.map(([label]) => [label, '']));
  sheet.bars[index].forEach((beat, b) => {
    const length = lengths[b] ?? 48;
    const cells = cellsFor(beat.hits, length);
    counts += countCells(b + 1, cells, length);
    for (const [label, drums] of TAB_ROWS) {
      let row = '';
      for (let cell = 0; cell < cells; cell++) {
        const tick = (cell * length) / cells;
        const hit = beat.hits.find(
          (h) => drums.includes(h.drum) && Math.abs(h.tick - tick) < length / cells / 2,
        );
        row += hit ? hitChar(hit) : '-';
      }
      rows.set(label, rows.get(label)! + row);
    }
  });
  return { counts, rows };
}

const rhythmsFrom = (sheet: DrumSheet, index: number) =>
  (sheet.polyrhythms ?? []).filter((p) => p.bar === index);
const barHasHits = (sheet: DrumSheet, index: number) =>
  [...sheet.bars[index], ...rhythmsFrom(sheet, index)].some((beat) => beat.hits.length > 0);

const inOrder = (hits: DrumHit[]) =>
  hits
    .slice()
    .sort(
      (a, b) =>
        a.tick - b.tick ||
        a.drum.localeCompare(b.drum) ||
        (a.mark ?? '').localeCompare(b.mark ?? ''),
    );
const barKey = (sheet: DrumSheet, index: number) =>
  meterText(barMeter(sheet, index)) +
  JSON.stringify([
    sheet.bars[index].map((beat) => ({
      division: beat.division,
      split: beat.split ?? null,
      hits: inOrder(beat.hits),
    })),
    rhythmsFrom(sheet, index)
      .filter((p) => p.hits.length)
      .map(({ beat, beats, steps, hits }) => ({ beat, beats, steps, hits: inOrder(hits) })),
  ]);

/** Bars a one-bar repeat sign may stand in for: each non-empty bar matching the one before it
 * (empty rest bars are never repeated with a `%` sign in standard notation). */
export function repeatedBars(sheet: DrumSheet, auto = true): Set<number> {
  const repeated = new Set<number>();
  for (let i = 1; i < sheet.bars.length; i++) {
    const sign = signAt(sheet, i);
    if (
      sign?.kind === 'one' ||
      (!sign &&
        signAt(sheet, i - 1)?.kind !== 'two' &&
        auto &&
        canLink(sheet, i, 1) &&
        barHasHits(sheet, i) &&
        barKey(sheet, i) === barKey(sheet, i - 1))
    )
      repeated.add(i);
  }
  return repeated;
}

/** Whether a bar has directions of its own to print, or follows a sign that ends the bar before. */
const standsAlone = (sheet: DrumSheet, bar: number) =>
  !!sheet.expressions?.some((e) => e.at.bar === bar) ||
  !!sheet.passages?.some((p) => p.endings?.some((e) => e.bar === bar)) ||
  !!sheet.jumps?.some(
    (j) => j.bar === bar || (j.bar === bar - 1 && j.kind !== 'segno' && j.kind !== 'coda'),
  );

/**
 * Plain-text drum tab, two bars to a line so it stays readable on a phone. With `simile`, a
 * run of identical non-empty bars collapses to one bar marked ×N, as the printed repeat signs do.
 */
export function drumTab(sheet: DrumSheet, simile = true): string {
  const repeats = repeatedBars(sheet, simile);
  const groups: { index: number; times: number; restBars?: number }[] = [];
  for (let i = 0; i < sheet.bars.length; i++) {
    const rest = restAt(sheet, i);
    if (rest && rest.bar === i) {
      groups.push({ index: i, times: 1, restBars: rest.bars });
      i = rest.bar + rest.bars - 1;
      continue;
    }
    const last = groups.at(-1);
    if (last && !last.restBars && repeats.has(i) && !standsAlone(sheet, i)) last.times++;
    else groups.push({ index: i, times: 1 });
  }
  const lines: string[] = [];
  for (let g = 0; g < groups.length;) {
    const current = groups[g];
    if (current.restBars) {
      const grouping = shownGrouping(sheet, current.index);
      const label = (grouping ? `Grouped ${grouping}. ` : '') + barDirections(sheet, current.index);
      const span = `Bars ${current.index + 1}–${current.index + current.restBars}`;
      lines.push(`${span} · ${current.restBars} bars rest${label ? ' · ' + label.trim() : ''}`);
      lines.push('');
      g++;
      continue;
    }
    const batch =
      groups[g + 1] && !groups[g + 1].restBars ? groups.slice(g, g + 2) : groups.slice(g, g + 1);
    g += batch.length;
    for (const { index } of batch) {
      const grouping = shownGrouping(sheet, index);
      const label = (grouping ? `Grouped ${grouping}. ` : '') + barDirections(sheet, index);
      if (label) lines.push('Bar ' + (index + 1) + ' · ' + label.trim());
      for (const [b, beat] of sheet.bars[index].entries())
        for (const h of beat.hits)
          if (h.technique || h.hand || h.graceFrom || h.mark === 'marcato' || (h.stroke && h.mark))
            lines.push(
              [
                `Bar ${index + 1} beat ${b + 1} step ${gridTicks(beat, beatLengths(barMeter(sheet, index))[b]).indexOf(h.tick) + 1}`,
                KIT[h.drum].name,
                h.mark,
                h.stroke,
                h.graceFrom && 'from ' + KIT[h.graceFrom].name,
                h.technique,
                h.hand,
              ]
                .filter(Boolean)
                .join(' '),
            );
    }
    const line = batch.map((group) => ({
      ...tabBar(sheet, group.index),
      tail: group.times > 1 ? ` ×${group.times}` : '',
    }));
    const used = TAB_ROWS.filter(([label]) =>
      line.some((bar) => /[^-]/.test(bar.rows.get(label)!)),
    );
    lines.push(
      (
        '   ' + line.map((bar) => ` ${bar.counts} ${' '.repeat(bar.tail.length)}`).join('  ')
      ).trimEnd(),
    );
    for (const [label] of used.length ? used : TAB_ROWS.slice(2, 3))
      lines.push(`${label} ` + line.map((bar) => `|${bar.rows.get(label)}|${bar.tail}`).join('  '));
    lines.push('');
  }
  return lines.join('\n').trimEnd();
}

export const TAB_KEY =
  'x cymbal · o drum · X/O accent · g ghost · f flam · d drag · z buzz · ×N repeats';

/* ───────────── Markdown and plain text ───────────── */

export const escapeMarkdown = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/([\\`*_{}\[\]()#+.!|>~-])/g, '\\$1');

type Printed = { sheets: readonly DrumSheet[]; bars?: number | null; cue?: boolean };
/** The line above a chart's score. Names are optional, but a cut-down score always says so. */
export function sheetCaption(
  sheet: DrumSheet,
  look: ChartLook,
  /** Where it is printed, with everything beside it. A cue takes no time to play it in. */
  { sheets, bars, cue }: Printed,
) {
  const total = sheet.bars.length;
  const shown = look.notation === 'first' ? openingBars(sheet).bars.length : total;
  return [
    look.showScoreNames && sheet.name?.trim(),
    !cue && chartPlaysText(sheet, sheets, bars),
    shown < total && `${shown > 1 ? `bars 1–${shown}` : 'bar 1'} of ${total}`,
  ]
    .filter(Boolean)
    .join(' · ');
}
function sheetText(sheet: DrumSheet, look: ChartLook, md: boolean, printed: Printed) {
  const shown = look.notation === 'first' ? openingBars(sheet) : sheet;
  const caption = sheetCaption(sheet, look, printed);
  const tab = drumTab(shown, look.simile);
  if (md) return `${caption ? `*${escapeMarkdown(caption)}*\n\n` : ''}\`\`\`\n${tab}\n\`\`\``;
  return caption ? `${caption}\n${tab}` : tab;
}

/** The form strip as one line: `A Intro (4) › B Verse 1 (8) › ▲ Stop`. */
export function formLine(doc: RenderDocument): string {
  return doc.sections
    .map((s) => {
      if (s.cue) return `▲ ${s.name}`;
      const mark = doc.look.formMarks && s.mark ? `${s.mark} ` : '';
      return `${mark}${s.name} (${s.count})`;
    })
    .join(' › ');
}

function sectionText(s: RenderSection, doc: RenderDocument, md: boolean, tabs: { used: boolean }) {
  const e = md ? escapeMarkdown : (t: string) => t;
  const look = s.look;
  const out: string[] = [];
  if (s.cue) {
    const detail = [s.notes, s.bars ? `${s.bars} ${s.bars === 1 ? 'bar' : 'bars'}` : ''].filter(
      Boolean,
    );
    out.push(
      md
        ? `> **${e(s.name)}**${detail.length ? ` — ${e(detail.join(' · '))}` : ''}`
        : `!! ${s.name.toUpperCase()}${detail.length ? ` — ${detail.join(' · ')}` : ''}`,
    );
    // As on the chart, a cue row shows only its words and its own scores.
    s = { ...s, lyrics: [], vocalEntry: '', changes: [] };
  } else if (!doc.lyricsOnly) {
    const heading = [
      `${s.mark ? `${s.mark}. ` : ''}${s.name}`,
      `${s.count}${s.countWord ? ` ${s.countWord}` : ''}`,
      s.tempoLabel,
    ]
      .filter(Boolean)
      .join(' · ');
    out.push(md ? `## ${e(heading)}` : heading);
  }
  if (s.lyrics.length)
    out.push(s.lyrics.map((line) => (md ? (line.trim() ? `> ${e(line)}` : '>') : line)).join('\n'));
  if (s.notes) out.push(md ? `**Notes:** ${e(s.notes)}` : `Notes: ${s.notes}`);
  if (s.vocalEntry) out.push(`Vocal entry: ${e(s.vocalEntry)}`);
  for (const cue of s.cues) {
    if (cue.text.trim()) out.push(`↳ ${e(cue.text)}`);
    if (doc.look.tabText)
      for (const sheet of cue.sheets) {
        out.push(sheetText(sheet, look, md, cue));
        tabs.used = true;
      }
  }
  if (s.changes.length)
    out.push(
      s.changes
        .map((c) => (md ? `**${e(c.bar)}:** ${e(c.text)}` : `${c.bar}: ${c.text}`))
        .join('\n'),
    );
  if (doc.look.tabText)
    for (const sheet of s.sheets) {
      out.push(sheetText(sheet, look, md, s));
      tabs.used = true;
    }
  return out;
}

function documentParts(doc: RenderDocument, md: boolean, tabs: { used: boolean }) {
  const e = md ? escapeMarkdown : (t: string) => t;
  const look = doc.look;
  const parts: string[] = [md ? `# ${e(doc.title)}` : doc.title];
  const meta = [
    look.showBy ? [doc.artist, doc.arrangement].filter(Boolean).join(' · ') : '',
    look.showMeta ? doc.metadata : '',
    doc.attribution,
  ].filter(Boolean);
  if (meta.length)
    parts.push(meta.map((line) => (md ? `*${e(line)}*` : line)).join(md ? '  \n' : '\n'));
  if (doc.warnings.length)
    parts.push(
      md
        ? `> **DRAFT / REVIEW** · ${e(doc.warnings.join(' '))}`
        : `DRAFT / REVIEW: ${doc.warnings.join(' ')}`,
    );
  if (look.form !== 'off' && !doc.lyricsOnly && doc.sections.length)
    parts.push(md ? `**Form:** ${e(formLine(doc))}` : `Form: ${formLine(doc)}`);
  if (doc.notes) parts.push(e(doc.notes));
  for (const section of doc.sections) parts.push(...sectionText(section, doc, md, tabs));
  return parts;
}

const finish = (parts: string[], md: boolean, tabs: { used: boolean }) =>
  [...parts, ...(tabs.used ? [md ? `*${escapeMarkdown(TAB_KEY)}*` : TAB_KEY] : [])]
    .filter(Boolean)
    .join('\n\n') + '\n';

export function chartText(doc: RenderDocument, md: boolean): string {
  const tabs = { used: false };
  return finish(documentParts(doc, md, tabs), md, tabs);
}

export function setlistText(
  setlist: { name: string; notes: string },
  entries: readonly { note: string; document: RenderDocument }[],
  look: ChartLook,
  md: boolean,
): string {
  const e = md ? escapeMarkdown : (t: string) => t;
  const tabs = { used: false };
  const parts = [md ? `# ${e(setlist.name)}` : setlist.name.toUpperCase()];
  if (setlist.notes.trim()) parts.push(e(setlist.notes.trim()));
  if (look.cover)
    parts.push(
      entries
        .map(({ note, document }, i) => {
          const artist = document.artist ? ` — ${document.artist}` : '';
          const transition = note.trim() && look.transitions ? `\n   → ${note.trim()}` : '';
          return `${i + 1}. ${e(document.title + artist)}${e(transition)}`;
        })
        .join('\n'),
    );
  const songs = entries.map(({ note, document }, i) => {
    const head = `Song ${i + 1} of ${entries.length}${note.trim() && look.transitions ? ` · Transition: ${note.trim()}` : ''}`;
    return [md ? `*${e(head)}*` : head, ...documentParts(document, md, tabs)]
      .filter(Boolean)
      .join('\n\n');
  });
  const divider = md ? '\n\n---\n\n' : '\n\n────────\n\n';
  return finish([parts.join('\n\n') + divider + songs.join(divider)], md, tabs);
}

export function scoreText(sheet: DrumSheet, look: ScoreLook, md: boolean): string {
  const e = md ? escapeMarkdown : (t: string) => t;
  const meta = `Drums · ${meterLabel(sheet).replace('Mixed', 'Mixed metre')} · ${sheet.bars.length} bar${sheet.bars.length === 1 ? '' : 's'}`;
  const parts = [md ? `# ${e(scoreName(sheet))}` : scoreName(sheet)];
  if (look.showMeta) parts.push(md ? `*${e(meta)}*` : meta);
  const tabs = { used: look.tabText };
  if (look.tabText) {
    const tab = drumTab(sheet, look.simile);
    parts.push(md ? `\`\`\`\n${tab}\n\`\`\`` : tab);
  }
  return finish(parts, md, tabs);
}
