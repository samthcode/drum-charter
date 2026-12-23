import { keepTempo } from './arrange';
import { sectionBars } from './bar-count';
import {
  setSectionCustomTitle,
  validMeter,
  type Chart,
  type ChartContent,
  type Role,
  type Section,
} from './model-core';
import { stateTempo } from './section-meter';
import { sectionStart } from './section-tempo';
import { applyBarText, applyCue, applyNoteText, applySheetRole, blankSheetLine } from './sheet';
import { setSongBpm, setSongMeter, songTempo } from './song-tempo';
import { tempoUnitChoices, type TempoUnit } from './tempo-unit';

/**
 * Quick input: a chart written the way a drummer jots one down. "V1 8, Ch 16, 7/4, 124bpm" on one
 * line, or a section to a line with its bars, tempo, time signature and notes in any order.
 */
export type ScriptTiming = { bpm?: number; unit?: TempoUnit; meter?: string };
export type ScriptEntry = {
  role: Role;
  title?: string;
  cue?: boolean;
  bars?: string;
  notes: string;
  /** For this section only, written beside it. */
  own: ScriptTiming;
  /** Written on its own before this section, so it carries on from here. */
  from: ScriptTiming;
};
export type ScriptToken = {
  kind: 'role' | 'bars' | 'tempo' | 'notes';
  start: number;
  end: number;
  role?: Role;
};
export type Script = { song: ScriptTiming; entries: ScriptEntry[]; tokens: ScriptToken[] };

/** Short forms. `strict` ones are ordinary words too, so they need a count or a separator next. */
const ROLE_NAMES: [Role, string, strict?: string][] = [
  ['re-intro', 're-intro|re intro|reintro'],
  ['intro', 'intro', 'int|in'],
  ['verse', 'verse|vrs|vs|v'],
  ['pre-chorus', 'pre-chorus|pre chorus|prechorus|pre-ch|pre ch|prech|pc', 'pre'],
  ['post-chorus', 'post-chorus|post chorus|postchorus|post-ch|post ch|postch', 'post'],
  ['chorus', 'chorus|chor|cho|chr|ch', 'c'],
  ['bridge', 'middle 8|middle eight|mid 8|bridge|brdg|brg|br|m8', 'b'],
  ['breakdown', 'breakdown|bkdn', 'bd|break'],
  ['instrumental', 'instrumental|instr|inst'],
  ['solo', 'solo'],
  ['outro', 'outro', 'out|end|ending'],
];
const NAMES = ROLE_NAMES.flatMap(([role, names, strict]) => [
  ...names.split('|').map((name) => ({ role, name, strict: false })),
  ...(strict?.split('|') ?? []).map((name) => ({ role, name, strict: true })),
]).sort((a, b) => b.name.length - a.name.length);
/** Parts of a song with a name of their own but no section type. */
const TITLES =
  /^(?:interlude|vamp|tag|turnaround|turn|coda|refrain|hook|riff|drop|build|false ending|key change)(?=[\s|,;:=\])-]|$)/i;

const UNITS: [RegExp, TempoUnit][] = [
  [/^(?:♩\.|dotted[ -](?:crotchet|quarter))/i, 'dotted-quarter'],
  [/^(?:♩|crotchet|quarter)/i, 'quarter'],
  [/^(?:♪|quaver|eighth)/i, 'eighth'],
  [/^(?:minim|half)/i, 'half'],
];
const UNIT = '♩\\.|♩|♪|dotted[ -](?:crotchet|quarter)|crotchet|quarter|quaver|eighth|minim|half';
const NUMBER = '\\d{2,3}(?:\\.\\d+)?';
const END = '(?=[\\s|,;)\\]]|$)';
const TEMPO = new RegExp(
  `^(?:at\\s+|@\\s*)?(?:(?:(${UNIT})\\s*=\\s*)?(${NUMBER})\\s*bpm|(${UNIT})\\s*=\\s*(${NUMBER})|(?:bpm|tempo)\\s*[:=]?\\s*(${NUMBER})(?:\\s*bpm)?)${END}`,
  'i',
);
const METER = new RegExp(`^(?:in\\s+)?(\\d{1,2}/\\d{1,2})(?:\\s+time)?${END}`, 'i');
const COUNT = new RegExp(
  `^(?:\\(\\s*\\d+(?:\\s*\\+\\s*\\d+)*\\s*\\)\\s*[x×*]\\s*\\d+|[1-9]\\d{0,3}(?:\\s*[+×x*−-]\\s*\\d+)*)(?:\\s*bars?\\b)?(?!\\s*(?:beats?|hits?|sticks?|fills?|times?)\\b)(?=[\\s|,;)\\]-]|$)`,
  'i',
);
const GAP = /^\s*(?:[|,;:=-]\s*)?/;
const SEPARATOR = /[|,;]/;
const LEAD = /^\s*(?:[-*•]\s+|\d{1,2}[.)]\s+)?/;
/** Counts nobody numbers a section with, unless the script has got that far. */
const LIKELY_BARS = new Set([4, 6, 8, 12, 16, 24, 32]);

function readTiming(text: string): { length: number; timing: ScriptTiming } | null {
  const meter = text.match(METER);
  if (meter && validMeter(meter[1]))
    return { length: meter[0].length, timing: { meter: meter[1] } };
  const tempo = text.match(TEMPO);
  if (!tempo) return null;
  const bpm = Number(tempo[2] ?? tempo[4] ?? tempo[5]);
  if (bpm < 20 || bpm > 400) return null;
  const word = tempo[1] ?? tempo[3];
  const unit = word && UNITS.find(([pattern]) => pattern.test(word))?.[1];
  return { length: tempo[0].length, timing: { bpm, ...(unit && { unit }) } };
}

type Heading = { role: Role; title?: string; cue?: boolean; length: number };

/** A section name at the start of `text`, with its number if it has one. */
function readHeading(text: string, seen: Map<string, number>): Heading | null {
  const open = text.match(/^[[(]\s*/)?.[0].length ?? 0;
  const body = text.slice(open);
  const lower = body.toLowerCase();
  if (/^cue(?=[\s|,;:-])/.test(lower)) return { role: 'unknown', cue: true, length: open + 3 };
  let role: Role = 'custom';
  let title: string | undefined;
  let at = 0;
  for (const item of NAMES) {
    if (!lower.startsWith(item.name)) continue;
    const next = body.slice(item.name.length);
    if (!/^(?:[\s|,;:=\])\d-]|$)/.test(next)) continue;
    if (item.strict && !/^\s*(?:$|[|,;:=\])\d-])/.test(next)) continue;
    role = item.role;
    at = item.name.length;
    break;
  }
  if (!at) {
    title = body.match(TITLES)?.[0];
    if (!title) return null;
    at = title.length;
  }
  const key = title?.toLowerCase() ?? role;
  const expected = (seen.get(key) ?? 0) + 1;
  const number = body.slice(at).match(/^(\s*#?)(\d{1,2})(?![\d/+.]|\s*(?:bpm|bars?)\b)/i);
  if (number) {
    const n = Number(number[2]);
    const after = body.slice(at + number[0].length);
    const count = after
      .replace(/^[\])]/, '')
      .replace(GAP, '')
      .match(COUNT)?.[0];
    const attached = !number[1];
    // "V1", "Verse 2 16" and a second "Verse 2" are names. "Verse 8" is a length.
    const isName = attached
      ? n === expected || !!count || !LIKELY_BARS.has(n)
      : (!!count && n <= 9 && (n === expected || n < Number.parseInt(count))) ||
        (n === expected && !/^\s*[+x×*]/i.test(after));
    if (isName) {
      at += number[0].length;
      seen.set(key, n - 1);
    }
  }
  if (open) at += body.slice(at).match(/^\s*[\])]/)?.[0].length ?? 0;
  return { role, title, length: open + at };
}

/** Whether a new section starts here, part-way along a line: a name with a count, a tempo or nothing else. */
function startsSection(text: string, seen: Map<string, number>) {
  const heading = readHeading(text, new Map(seen));
  if (!heading || heading.cue) return false;
  const rest = text.slice(heading.length);
  const next = rest.replace(GAP, '');
  return /^\s*(?:[|,;]|$)/.test(rest) || COUNT.test(next) || readTiming(next) !== null;
}

type Item = { entry: ScriptEntry } | { timing: ScriptTiming };

export function parseScript(text: string): Script {
  const tokens: ScriptToken[] = [];
  const items: Item[] = [];
  const seen = new Map<string, number>();
  let base = 0;
  for (const line of text.split('\n')) {
    readLine(line, base);
    base += line.length + 1;
  }

  function readLine(line: string, start: number) {
    let at = line.match(LEAD)![0].length;
    const inLine: ({ entry: ScriptEntry } | { timing: ScriptTiming; loose: boolean })[] = [];
    const token = (kind: ScriptToken['kind'], length: number, role?: Role) => {
      tokens.push({ kind, start: start + at, end: start + at + length, ...(role && { role }) });
      at += length;
    };
    const skipGap = () => {
      const gap = line.slice(at).match(GAP)![0];
      at += gap.length;
      return gap;
    };
    while (at < line.trimEnd().length) {
      const timing = readTiming(line.slice(at));
      if (timing) {
        token('tempo', timing.length);
        inLine.push({ timing: timing.timing, loose: true });
        skipGap();
        continue;
      }
      readSection();
    }

    function readSection() {
      let heading = readHeading(line.slice(at), seen);
      if (!heading) {
        // "Drum break 4" names itself: a short name with a count straight after it.
        const named = line
          .slice(at)
          .match(/^([\p{L}][\p{L}\p{M}'’&/]*(?: [\p{L}'’&/]+){0,2})(?=\s*[\s|,;:=-]\s*\d)/u)?.[1];
        const rest = named && line.slice(at + named.length).replace(GAP, '');
        const count = rest && rest.match(COUNT)?.[0];
        if (named && count && /^\s*(?:$|[|,;])/.test(rest.slice(count.length)))
          heading = { role: 'custom', title: named, length: named.length };
      }
      const entry: ScriptEntry = {
        role: heading?.role ?? 'unknown',
        notes: '',
        own: {},
        from: {},
        ...(heading?.title && { title: heading.title }),
        ...(heading?.cue && { cue: true }),
      };
      inLine.push({ entry });
      let gap = '';
      if (heading) {
        token('role', heading.length, entry.role);
        const key = heading.title?.toLowerCase() ?? heading.role;
        seen.set(key, (seen.get(key) ?? 0) + 1);
        gap = skipGap();
      }
      let first = true;
      while (!entry.cue && at < line.length) {
        const rest = line.slice(at);
        const timing = readTiming(rest);
        if (timing) {
          token('tempo', timing.length);
          inLine.push({ timing: timing.timing, loose: SEPARATOR.test(gap) });
        } else if (entry.bars === undefined && heading) {
          // After a dash the next dash separates, so "intro - 8 - 4 hits" counts eight.
          const field = gap.includes('-') ? rest.split('-', 1)[0] : rest;
          const count = field.match(COUNT)?.[0];
          if (!count) break;
          entry.bars = count.replace(/\s*bars?$/i, '');
          token('bars', count.length);
        } else break;
        first = false;
        gap = skipGap();
        if (startsSection(line.slice(at), seen)) return;
      }
      if (first && heading && SEPARATOR.test(gap) && startsSection(line.slice(at), seen)) return;
      readNotes(entry);
    }

    function readNotes(entry: ScriptEntry) {
      const pieces: string[] = [];
      while (at < line.trimEnd().length) {
        const rest = line.slice(at).trimEnd();
        const stop = entry.cue ? -1 : rest.slice(1).search(SEPARATOR) + 1;
        const piece = stop > 0 ? rest.slice(0, stop) : rest;
        token('notes', piece.trimEnd().length);
        pieces.push(piece.trimEnd());
        if (stop <= 0) return finish(entry, pieces);
        const from = at;
        at += line.slice(at).match(/^\s*[|,;]\s*/)![0].length;
        const next = line.slice(at);
        const timing = readTiming(next);
        if (timing && /^\s*(?:$|[|,;])/.test(next.slice(timing.length))) {
          token('tempo', timing.length);
          inLine.push({ timing: timing.timing, loose: true });
          skipGap();
          if (startsSection(line.slice(at), seen)) return finish(entry, pieces);
          if (at < line.trimEnd().length) pieces.push(', ');
          continue;
        }
        if (startsSection(next, seen)) return finish(entry, pieces);
        pieces.push(line.slice(from, at));
      }
      finish(entry, pieces);
    }

    function finish(entry: ScriptEntry, pieces: string[]) {
      entry.notes = pieces.join('').trim();
    }

    // Beside the only section on a line, a tempo or metre is that section's.
    const entries = inLine.filter((item) => 'entry' in item);
    let current: ScriptEntry | undefined;
    for (const item of inLine) {
      if ('entry' in item) {
        current = item.entry;
        items.push(item);
      } else if (current && (entries.length === 1 || !item.loose))
        Object.assign(current.own, item.timing);
      else items.push({ timing: item.timing });
    }
  }

  const song: ScriptTiming = {};
  const entries: ScriptEntry[] = [];
  let waiting: ScriptTiming = {};
  for (const item of items) {
    if ('timing' in item) {
      waiting = { ...waiting, ...item.timing };
      continue;
    }
    // A cue has no tempo of its own, so the section after it takes this up.
    if (!item.entry.cue) {
      if (!entries.some((entry) => !entry.cue)) Object.assign(song, waiting);
      else item.entry.from = waiting;
      waiting = {};
    }
    entries.push(item.entry);
  }
  // Tagged on the end, it describes the song, unless the song already said.
  if (waiting.meter && !song.meter) song.meter = waiting.meter;
  if (waiting.bpm && !song.bpm) Object.assign(song, { bpm: waiting.bpm, unit: waiting.unit });
  return { song, entries, tokens };
}

export function scriptTooLong(script: Script): number {
  return script.entries.findIndex(
    ({ notes, bars, title }) =>
      notes.length > 10_000 || (bars?.length ?? 0) > 400 || (title?.length ?? 0) > 300,
  );
}

function setSong(content: ChartContent, { bpm, unit, meter }: ScriptTiming) {
  if (meter) setSongMeter(content, meter);
  if (!bpm) return;
  setSongBpm(content, bpm);
  content.bpmAuto = false;
  if (unit && tempoUnitChoices(content.meter).includes(unit)) content.tempoUnit = unit;
}

/** Write a tempo or metre on a section where it differs from what is already in force. */
function setSection(
  content: ChartContent,
  section: Section,
  { bpm, unit, meter }: ScriptTiming,
  scope: 'section' | 'following',
) {
  const before = sectionStart(content.sections, section.id, songTempo(content));
  const changed = meter && meter !== before.meter ? meter : '';
  const stated = stateTempo(before, { meter: changed || section.meter, bpm: bpm ?? null });
  const differs = bpm && (bpm !== stated.inherited.bpm || (unit && unit !== stated.inherited.unit));
  if (!changed && !differs) return;
  if (changed) {
    section.meter = changed;
    if (scope === 'section') section.meterScope = 'section';
  }
  if (differs) {
    section.bpm = bpm;
    if (scope === 'section') section.bpmScope = 'section';
  }
  const own = unit && tempoUnitChoices(meter || before.meter).includes(unit) ? unit : undefined;
  if (own ?? stated.tempoUnit) section.tempoUnit = own ?? stated.tempoUnit;
}

/**
 * Add a script's sections to a chart, leaving the ones there alone. On an empty chart its tempo and
 * time signature are the song's. Returns the new section ids.
 */
export function addScript(chart: Chart, script: Script, after?: string | null): string[] {
  const { content } = chart;
  const fresh = !content.sections.some((section) => !section.candidate);
  const found = content.sections.findIndex((section) => section.id === after);
  const at = after === null ? 0 : found < 0 ? content.sections.length : found + 1;
  const next = content.sections[at];
  const tempoNext = next && sectionStart(content.sections, next.id, songTempo(content));
  let { song } = script;
  if (fresh) {
    setSong(content, song);
    song = {};
  } else if (content.bpm === null && song.bpm) {
    setSong(content, { bpm: song.bpm, unit: song.unit });
    song = { meter: song.meter };
  }
  const created = script.entries.map((entry) => {
    const section = blankSheetLine();
    if (entry.cue) applyCue(section);
    else {
      applySheetRole(section, entry.role);
      if (entry.title) setSectionCustomTitle(section, entry.title);
      if (entry.bars) applyBarText(section, entry.bars);
    }
    if (entry.notes) applyNoteText(section, entry.notes);
    return section;
  });
  content.sections.splice(at, 0, ...created);
  script.entries.forEach(({ from, own, cue }, index) => {
    if (cue) return;
    const section = created[index];
    setSection(content, section, index ? from : { ...song, ...from }, 'following');
    setSection(content, section, own, 'section');
  });
  if (tempoNext) keepTempo(chart, next.id, tempoNext);
  return created.map((section) => section.id);
}

/** Bars the new sections come to, or null while any of them has no count. */
export function scriptBars(sections: readonly Section[]) {
  const counts = sections.filter((section) => !section.cue).map(sectionBars);
  return counts.some((count) => count === null)
    ? null
    : counts.reduce<number>((total, count) => total + count!, 0);
}
