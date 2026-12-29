import { keepTempos, sectionRuns } from './arrange';
import { parseBarCount, sectionBars } from './bar-count';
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
import {
  applyBarText,
  applyCue,
  applyNoteText,
  applySheetRole,
  blankSheetLine,
  sheetLabel,
  sheetLines,
} from './sheet';
import { setSongBpm, setSongMeter, songTempo } from './song-tempo';
import { tempoText, tempoUnitChoices, type TempoUnit } from './tempo-unit';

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
  /^(?:interlude|vamp|tag|turnaround|turn|coda|refrain|hook|riff|drop|build|false ending|key change)(?=[\s|,;:=\])–—-]|$)/i;

const UNITS: [RegExp, TempoUnit][] = [
  [/^(?:♩\.|dotted[ -](?:crotchet|quarter))/i, 'dotted-quarter'],
  [/^(?:♩|crotchet|quarter)/i, 'quarter'],
  [/^(?:♪|quaver|eighth)/i, 'eighth'],
  [/^(?:minim|half)/i, 'half'],
];
const UNIT = '♩\\.|♩|♪|dotted[ -](?:crotchet|quarter)|crotchet|quarter|quaver|eighth|minim|half';
const NUMBER = '\\d{2,3}(?:\\.\\d+)?';
const END = '(?=[\\s|,;)\\]]|:(?!\\d)|$)';
const TEMPO = new RegExp(
  `^(?:at\\s+|@\\s*)?(?:(?:(${UNIT})\\s*=\\s*)?(${NUMBER})\\s*bpm|(${UNIT})\\s*=\\s*(${NUMBER})|(?:bpm|tempo)\\s*[:=]?\\s*(${NUMBER})(?:\\s*bpm)?)${END}`,
  'i',
);
const METER = new RegExp(`^(?:in\\s+)?(\\d{1,2}/\\d{1,2})(?:\\s+time)?${END}`, 'i');
const GROUP = '\\(\\s*\\d+(?:\\s*\\+\\s*\\d+)*\\s*\\)';
const COUNT = new RegExp(
  [
    '^(?:',
    // "(4+4) x2" and "2 x (4+4)", then "8", "4+4", "4 x 2" and "8-16".
    `${GROUP}\\s*[x×*]\\s*\\d+|[1-9]\\d{0,2}\\s*[x×*]\\s*${GROUP}|`,
    '[1-9]\\d{0,3}(?:\\s*[+×x*−–—-]\\s*\\d+)*',
    ')(?:\\s*bars?\\b)?(?:\\s*[([]\\s*[x×*]\\s*\\d+\\s*[)\\]])?',
    '(?!\\s*(?:beats?|hits?|sticks?|fills|times?)\\b)(?=[\\s|,;)\\]–—-]|:(?!\\d)|$)',
  ].join(''),
  'i',
);
/** A count in brackets, "(16)" or "(4+4)". A small one, "(2)", may only number the section. */
const BRACKETED =
  /^\(\s*((?:[4-9]|[1-9]\d+)(?:\s*\+\s*\d+)*|\d+(?:\s*\+\s*\d+)+)(\s*bars?)?\s*\)(?=[\s|,;:–—-]|$)/i;
const WORD_NUMBER = '(?:one|two|three|four|five|six|seven|eight|nine|ten|twelve|sixteen)';
/** Words after a count that may change how long it is. The rest of a line only describes it. */
const ALTERS = new RegExp(
  `^[(\\[]?\\s*(?:${[
    '[x×*]\\s*(?:[\\d(]|$)',
    '[+?~]',
    '&\\s*\\d',
    '[−–—-]\\s*\\d',
    '\\d+\\s*(?:$|[)\\]+x×*(?−–—-]|(?:times|or|to|and|plus|minus)\\b)',
    '(?:twice(?!\\s+as\\b)|thrice|plus|minus|except|skip|ish|or|to|until|till)\\b',
    '(?:double|triple)(?![\\s-]*(?:time|feel|kick|bass|pedal|stroke))\\b',
    '(?:about|approx|around|maybe|each|half|less|extra)\\s*(?:$|[)\\]]|\\d|(?:a|the|last|first|bars?|beats?)\\b)',
    `and\\s+(?:\\d|(?:a|half|${WORD_NUMBER})\\b)`,
    `${WORD_NUMBER}\\s+(?:times|more)\\b`,
  ].join('|')})`,
  'i',
);
/** A repeat written after a comma, "Chorus 8, x2". */
const REPEATS = /^\s*[|,;:–—-]\s*(?:[x×*]\s*\d+|\d+\s*(?:x|times)|twice|thrice)\s*(?=$|[|,;:–—-])/i;
/** Beyond this a bare number may as well be a tempo with its "bpm" left off. */
const MOST_BARS = 64;
const GAP = /^\s*(?:[|,;:=–—-]\s*)?/;
const SEPARATOR = /[|,;]/;
const LEAD = /^\s*(?:[-–—*•]\s+|\d{1,2}[.)]\s+)?/;
/** Sections a song rarely has several of, so a number after one is seldom its own. */
const RARELY_NUMBERED = new Set<Role>(['re-intro', 'intro', 'outro']);
/** Sections that come round again. "Verse 2" with no count is the second one, not two bars. */
const NUMBERED = new Set<Role>(['verse', 'pre-chorus', 'chorus', 'post-chorus']);
/** Short names that are ordinary words too. */
const STRICT = new RegExp(
  `^(?:${ROLE_NAMES.flatMap(([, , strict]) => strict ?? []).join('|')})\\b`,
  'i',
);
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

/**
 * A bar count at the start of `text`, as the Bars field reads it. Words that may change it stay
 * with it, so "8 twice" is an unknown count and never eight. Null leaves everything to the notes.
 */
function readCount(text: string): { length: number; bars: string } | null {
  const bracketed = text.match(BRACKETED);
  const count = bracketed?.[0] ?? text.match(COUNT)?.[0];
  if (!count) return null;
  const bars = bracketed?.[1] ?? count.replace(/\s*bars?$/i, '');
  const repeats = text.slice(count.length).match(REPEATS)?.[0] ?? '';
  const field = text.slice(count.length).split(/[|,;:]|\s[-–—]\s/, 1)[0];
  const rest = field.trim();
  const whole = text.slice(0, count.length + (repeats ? repeats.length : field.length)).trim();
  if (repeats || (rest && !readTiming(rest) && ALTERS.test(rest)))
    return whole.length <= 24 ? { length: whole.length, bars: whole } : null;
  if (/^\d+$/.test(count) && Number(count) > MOST_BARS) return null;
  const total = parseBarCount(whole);
  if (rest && !readTiming(rest) && total !== null && total !== parseBarCount(count)) return null;
  return { length: count.length, bars };
}

type Heading = { role: Role; title?: string; cue?: boolean; length: number };

/** A section name at the start of `text`, with its number if it has one. */
function readHeading(text: string, seen: Map<string, number>): Heading | null {
  const open = text.match(/^[[(]\s*/)?.[0].length ?? 0;
  const body = text.slice(open);
  const lower = body.toLowerCase();
  if (/^cue(?=[\s|,;:–—-])/.test(lower)) return { role: 'unknown', cue: true, length: open + 3 };
  let role: Role = 'custom';
  let title: string | undefined;
  let at = 0;
  for (const item of NAMES) {
    if (!lower.startsWith(item.name)) continue;
    const next = body.slice(item.name.length);
    if (!/^(?:[\s|,;:=\])\d–—-]|$)/.test(next)) continue;
    if (item.strict && !/^\s*(?:$|[|,;:=\])\d–—-])/.test(next)) continue;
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
    const next = after.replace(/^[\])]/, '').replace(GAP, '');
    // "Intro 4, 95 bpm" has a tempo after its length, and "Chorus 8 96" may have.
    const count = readTiming(next) ? null : readCount(next);
    const attached = !number[1];
    const range = n !== expected && LIKELY_BARS.has(n) && /^\s*[−–—-]\s*\d/.test(after);
    const alone =
      NUMBERED.has(role) &&
      n <= 9 &&
      !LIKELY_BARS.has(n) &&
      (/^\s*(?:$|[|,;:=)\]])/.test(after) || !!readTiming(next));
    // "V1", "Verse 2 16" and a second "Verse 2" are names. "Verse 8" is a length.
    const isName =
      !range &&
      (alone ||
        (attached
          ? n === expected || !!count || !LIKELY_BARS.has(n)
          : (!!count &&
              n <= 9 &&
              (n === expected ||
                (n < Number.parseInt(count.bars) && !(RARELY_NUMBERED.has(role) && n > 2)))) ||
            (n === expected && !/^\s*[+x×*]/i.test(after))));
    if (isName) {
      at += number[0].length;
      seen.set(key, n - 1);
    }
  }
  if (open) at += body.slice(at).match(/^\s*[\])]/)?.[0].length ?? 0;
  return { role, title, length: open + at };
}

/** Names that are also what a drummer plays there: "Verse 16, build". */
const ALSO_NOTES = new Set<Role>(['custom', 'solo', 'breakdown', 'instrumental']);

/**
 * Whether a new section starts here, part-way along a line: a name with a count or a tempo. With
 * nothing else it may be a note on the section before, so it must stand apart or be a name that
 * means nothing else, and both once that section has its count.
 */
function startsSection(
  text: string,
  seen: Map<string, number>,
  { counted, apart }: { counted: boolean; apart: boolean },
) {
  if (readTiming(text)) return false;
  const heading = readHeading(text, new Map(seen));
  if (!heading || heading.cue) return false;
  // "V 8, in 4" is how it feels: an Intro comes first on its line.
  if (/^in\b/i.test(text)) return false;
  const rest = text.slice(heading.length);
  const next = rest.replace(GAP, '');
  if (readTiming(next) || readCount(next)) return true;
  if (!/^\s*(?:[|,;]|$)/.test(rest)) return false;
  const plain = !ALSO_NOTES.has(heading.role) && !STRICT.test(text);
  return counted ? apart && plain : apart || plain;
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
          .match(
            /^([\p{L}][\p{L}\p{M}'’&/]*(?: [\p{L}'’&/]+){0,2})(?=\s*[\s|,;:=–—-]\s*\(?\d)/u,
          )?.[1];
        const rest = named && line.slice(at + named.length).replace(GAP, '');
        const count = rest && readCount(rest);
        const after = count ? rest!.slice(count.length) : '';
        if (count && (/^\s*(?:$|[|,;:])/.test(after) || readTiming(after.replace(GAP, ''))))
          heading = { role: 'custom', title: named!, length: named!.length };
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
          const count = readCount(rest);
          if (!count) break;
          entry.bars = count.bars;
          token('bars', count.length);
        } else break;
        first = false;
        gap = skipGap();
        if (startsSection(line.slice(at), seen, context(entry, gap))) return;
      }
      if (
        first &&
        heading &&
        SEPARATOR.test(gap) &&
        startsSection(line.slice(at), seen, context(entry, gap))
      )
        return;
      readNotes(entry);
    }

    function context(entry: ScriptEntry, gap: string) {
      return { counted: entry.bars !== undefined, apart: SEPARATOR.test(gap) };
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
          if (startsSection(line.slice(at), seen, context(entry, ',')))
            return finish(entry, pieces);
          if (at < line.trimEnd().length) pieces.push(', ');
          continue;
        }
        if (startsSection(next, seen, context(entry, ','))) return finish(entry, pieces);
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

const blank = (timing: ScriptTiming): ScriptTiming =>
  Object.fromEntries(Object.keys(timing).map((key) => [key, undefined]));

/**
 * Add a script's sections to a chart, leaving the ones there alone. On an empty chart its tempo and
 * time signature are the song's. Returns the new section ids.
 */
export function addScript(chart: Chart, script: Script, after?: string | null): string[] {
  const { content } = chart;
  const fresh = !content.sections.some((section) => !section.candidate);
  const found = content.sections.findIndex((section) => section.id === after);
  const at = after === null ? 0 : found < 0 ? content.sections.length : found + 1;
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
  const wanted = sectionRuns(chart);
  content.sections.splice(at, 0, ...created);
  let carried = song;
  script.entries.forEach(({ from, own, cue }, index) => {
    if (cue) return;
    const section = created[index];
    const { bpm, unit, meter } = { ...carried, ...from };
    // What the section has of its own hides the line before it, which waits for the next one.
    const waits = { ...(own.bpm && { bpm, unit }), ...(own.meter && { meter }) };
    setSection(content, section, { bpm, unit, meter, ...blank(waits) }, 'following');
    setSection(content, section, own, 'section');
    carried = waits;
  });
  keepTempos(chart, wanted);
  return created.map((section) => section.id);
}

/** Bars the new sections come to, or null while any of them has no count. */
export function scriptBars(sections: readonly Section[]) {
  const counts = sections.filter((section) => !section.cue).map(sectionBars);
  return counts.some((count) => count === null)
    ? null
    : counts.reduce<number>((total, count) => total + count!, 0);
}

export type TimingScopeBadge = {
  label: string;
  value: string;
};

/**
 * Summarise the effective tempo/metre scopes a script applied to `previewContent` — reading the
 * resolved tempo and beat unit from the preview itself so compound metres (6/8, 7/8, etc.) and
 * `adding` mode always match what will be saved.
 */
export function scriptTimingScopes(
  script: Script,
  previewContent: ChartContent,
  addedSections: readonly Section[],
  adding: boolean,
  sectionNumbering: 'auto' | 'always' | 'never',
): TimingScopeBadge[] {
  const scopes: TimingScopeBadge[] = [];
  const allRows = sheetLines(previewContent.sections);
  const songT = songTempo(previewContent);

  if (!adding) {
    if (script.song.bpm != null && songT) {
      scopes.push({ label: 'Song tempo', value: tempoText(songT) });
    }
    if (script.song.meter && previewContent.meter) {
      scopes.push({ label: 'Song metre', value: previewContent.meter });
    }
  } else if (script.song.bpm != null && previewContent.bpm === script.song.bpm && songT) {
    // Adding to a chart that previously had no song BPM promoted the leading tempo to song-wide.
    const firstNonCue = addedSections.find((s) => !s.cue);
    if (!firstNonCue || firstNonCue.bpm == null) {
      scopes.push({ label: 'Song tempo', value: tempoText(songT) });
    }
  }

  script.entries.forEach((entry, index) => {
    const section = addedSections[index];
    if (!section || section.cue) return;
    const name =
      sheetLabel(section, allRows, sectionNumbering) || entry.title || `Section ${index + 1}`;
    const start = sectionStart(previewContent.sections, section.id, songT);
    const effective = stateTempo(start, section);
    const sectionMeter = section.meter || start.meter;
    const sectionUnit = section.tempoUnit ?? effective.tempoUnit;

    const hasFromBpm =
      section.bpm != null &&
      section.bpmScope !== 'section' &&
      (entry.from.bpm != null || (adding && script.song.bpm != null));
    const hasFromMeter =
      Boolean(section.meter) &&
      section.meterScope !== 'section' &&
      (Boolean(entry.from.meter) || (adding && Boolean(script.song.meter)));
    const hasOwnBpm =
      section.bpm != null && section.bpmScope === 'section' && entry.own.bpm != null;
    const hasOwnMeter =
      Boolean(section.meter) && section.meterScope === 'section' && Boolean(entry.own.meter);

    if (hasFromBpm && section.bpm != null) {
      scopes.push({
        label: `From ${name}`,
        value: tempoText({ bpm: section.bpm, meter: sectionMeter, unit: sectionUnit }),
      });
    }
    if (hasFromMeter && section.meter) {
      scopes.push({ label: `From ${name}`, value: section.meter });
    }
    if (hasOwnBpm && section.bpm != null) {
      scopes.push({
        label: `${name} only`,
        value: tempoText({ bpm: section.bpm, meter: sectionMeter, unit: sectionUnit }),
      });
    }
    if (hasOwnMeter && section.meter) {
      scopes.push({ label: `${name} only`, value: section.meter });
    }
  });

  return scopes;
}
