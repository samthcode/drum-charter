import { roleLabel, ROLES, type LyricLine, type Role, type Section } from './model';
import {
  applyBarText,
  applyNoteText,
  applySheetRole,
  barText,
  blankSheetLine,
  sheetDisplayRole,
} from './sheet';

export const QUICK_ROLES = [
  'intro',
  'verse',
  'pre-chorus',
  'chorus',
  'bridge',
  'instrumental',
  'solo',
  'outro',
  ...ROLES.filter(
    (role) =>
      ![
        'intro',
        'verse',
        'pre-chorus',
        'chorus',
        'bridge',
        'instrumental',
        'solo',
        'outro',
      ].includes(role),
  ),
] as readonly Role[];

export function quickRoleLabel(role: Role): string {
  return role === 'unknown' ? 'Unspecified' : roleLabel(role);
}

type ScriptToken = { kind: 'role' | 'bars' | 'notes'; start: number; end: number };
export type ScriptLine = { text: string; sectionId?: string };

const roleNames = ROLES.flatMap((role) => [
  { role, name: role },
  { role, name: role.replaceAll('-', ' ') },
]).sort((a, b) => b.name.length - a.name.length);

const boundary = /[\s|,;-]/;
const gap = /^\s*(?:[|,;-]\s*)?/;
const countPattern = /^[1-9]\d{0,3}(?:\s*[+×x*/−-]\s*\d+)*(?:\s+bars?\b)?(?=[\s|,;-]|$)/i;
const quoted = /^"(?:[^"\\]|\\.)*"/;

export function parseScriptLine(text: string) {
  let cursor = text.length - text.trimStart().length;
  const tokens: ScriptToken[] = [];
  const lower = text.toLowerCase();
  const type = roleNames.find(
    ({ name }) =>
      lower.startsWith(name, cursor) &&
      (cursor + name.length === text.length || boundary.test(text[cursor + name.length])),
  );
  let separator = '';
  if (type) {
    const end = cursor + type.name.length;
    tokens.push({ kind: 'role', start: cursor, end });
    separator = text.slice(end).match(gap)![0];
    cursor = end + separator.length;
  }
  const tail = text.slice(cursor);
  const literal = type && tail.match(quoted)?.[0];
  const quotedBars = literal && (!tail[literal.length] || boundary.test(tail[literal.length]));
  // A dashed line uses the next dash as a separator. Quoted counts can still contain dashes.
  const barField = separator.includes('-') ? tail.split('-', 1)[0] : tail;
  const count = quotedBars ? literal : barField.match(countPattern)?.[0];
  let bars: string | undefined;
  if (count) {
    bars = quotedBars ? decodeQuoted(count) : count.replace(/\s+bars?$/i, '');
    tokens.push({ kind: 'bars', start: cursor, end: cursor + count.length });
    cursor += count.length;
    cursor += text.slice(cursor).match(gap)![0].length;
  }
  const notes = text.slice(cursor).trimEnd();
  if (notes) tokens.push({ kind: 'notes', start: cursor, end: cursor + notes.length });
  return {
    role: type?.role,
    bars,
    notes: notes.startsWith('@"') ? (decodeQuoted(notes.slice(1)) ?? notes) : notes,
    tokens,
  };
}

function decodeQuoted(text: string): string | undefined {
  try {
    const decoded: unknown = JSON.parse(text);
    return typeof decoded === 'string' ? decoded : undefined;
  } catch {
    return undefined;
  }
}

export function syncScriptLine(section: Section, previous = section.scriptLine ?? ''): string {
  const parsed = parseScriptLine(previous);
  const role = section.role;
  const bars = barText(section);
  const notes = section.notes.trim();
  if (
    previous &&
    (parsed.role ?? 'unknown') === role &&
    (parsed.bars ?? '') === bars &&
    parsed.notes === notes
  )
    return previous;
  const barField = /^[1-9]\d{0,3}$/.test(bars) ? bars : JSON.stringify(bars);
  const notesField =
    /[\r\n]/.test(notes) || notes.startsWith('@"') ? '@' + JSON.stringify(notes) : notes;
  const replacements = {
    role: (parsed.role ?? 'unknown') !== role ? role : undefined,
    bars: (parsed.bars ?? '') !== bars ? barField : undefined,
    notes: parsed.notes !== notes ? notesField : undefined,
  };
  if (
    previous &&
    Boolean(parsed.bars) === Boolean(bars) &&
    Boolean(parsed.notes) === Boolean(notes) &&
    parsed.tokens.some((token) => token.kind === 'role')
  ) {
    const patched = parsed.tokens.toReversed().reduce((text, { kind, start, end }) => {
      const replacement = replacements[kind];
      return replacement === undefined
        ? text
        : text.slice(0, start) + replacement + text.slice(end);
    }, previous);
    const updated = parseScriptLine(patched);
    if (updated.role === role && (updated.bars ?? '') === bars && updated.notes === notes)
      return patched;
  }
  const second = parsed.tokens[1];
  const separator = second
    ? previous.slice(parsed.tokens[0].end, second.start).match(/[|,;-]/)?.[0]
    : undefined;
  const joiner =
    separator === '|' || separator === '-'
      ? ` ${separator} `
      : separator
        ? separator + ' '
        : /^[|,;-]/.test(notesField)
          ? ' | '
          : ' ';
  // An empty count is only needed when the notes could be parsed as a count or a separator.
  const needsEmptyCount = /^[|,;"-]/.test(notesField) || countPattern.test(notesField);
  return [role, bars || needsEmptyCount ? barField : '', notesField].filter(Boolean).join(joiner);
}

export function editScriptLines(previous: ScriptLine[], text: string): ScriptLine[] {
  const next = text.split('\n').map((text): ScriptLine => ({ text }));
  let start = 0;
  while (start < next.length && previous[start]?.text === next[start].text) {
    next[start] = previous[start];
    start++;
  }
  let oldEnd = previous.length - 1;
  let newEnd = next.length - 1;
  while (oldEnd >= start && newEnd >= start && previous[oldEnd].text === next[newEnd].text)
    next[newEnd--] = previous[oldEnd--];

  const unused = previous.slice(start, oldEnd + 1);
  const edited: ScriptLine[] = [];
  for (let index = start; index <= newEnd; index++) {
    const line = next[index];
    if (!line.text.trim()) continue;
    const match = unused.findIndex((item) => item.sectionId && item.text === line.text);
    if (match >= 0) line.sectionId = unused.splice(match, 1)[0].sectionId;
    else edited.push(line);
  }
  const remaining = unused.filter((item) => item.sectionId);
  edited.forEach((line, index) => {
    line.sectionId = remaining[index]?.sectionId;
  });
  return next;
}

export function scriptLineExceedsLimits(text: string): boolean {
  const { notes, bars } = parseScriptLine(text);
  return text.length > 24_000 || notes.length > 10_000 || (bars?.length ?? 0) > 400;
}

export function applyScriptLines(lines: ScriptLine[], current: readonly Section[]) {
  const existing = new Map(current.map((section) => [section.id, section]));
  const nextLines = lines.map((line) => {
    if (!line.text.trim()) return { line };
    const parsed = parseScriptLine(line.text);
    const original = line.sectionId ? existing.get(line.sectionId) : undefined;
    const section = original ? { ...original } : blankSheetLine();
    if (section.role !== (parsed.role ?? 'unknown'))
      applySheetRole(section, parsed.role ?? 'unknown');
    if (barText(section) !== (parsed.bars ?? ''))
      applyBarText(section, (parsed.bars ?? '').slice(0, 400));
    if (section.notes.trim() !== parsed.notes) applyNoteText(section, parsed.notes);
    section.scriptLine = line.text === syncScriptLine(section, '') ? undefined : line.text;
    return { line: { ...line, sectionId: section.id }, section };
  });
  const kept = new Set(nextLines.flatMap(({ section }) => (section ? [section.id] : [])));
  const attachments = new Map<string, Section[]>();
  let anchor = '';
  for (const row of current) {
    if (kept.has(row.id)) anchor = row.id;
    else if (row.cue || row.candidate) {
      const after = attachments.get(anchor) ?? [];
      after.push(row);
      attachments.set(anchor, after);
    }
  }
  return {
    lines: nextLines.map(({ line }) => line),
    rows: [
      ...(attachments.get('') ?? []),
      ...nextLines.flatMap(({ section }) =>
        section ? [section, ...(attachments.get(section.id) ?? [])] : [],
      ),
    ],
  };
}

export function matchQuickLyrics(
  active: Section | undefined,
  role: Role,
  chart: readonly Section[],
  detected: readonly Section[],
): LyricLine | undefined {
  const sections = chart.filter((section) => !section.cue && !section.candidate);
  const guesses = detected.filter((section) => !section.cue && !section.candidate);
  const index = active
    ? sections.findIndex((section) => section.id === active.id)
    : sections.length;
  const ids = new Set(active?.lines.map((line) => line.id));
  const ranked = guesses
    .map((section) => ({
      section,
      overlap: section.lines.filter((line) => ids.has(line.id)).length,
    }))
    .sort((a, b) => b.overlap - a.overlap);
  if (ranked[0]?.overlap && (active?.role === role || role === 'unknown'))
    return ranked[0].section.lines[0];

  const groupedRole = sheetDisplayRole(role);
  const occurrence = sections
    .slice(0, index)
    .filter((section) => sheetDisplayRole(section.role) === groupedRole).length;
  const sameRole = guesses.filter(
    (section) => sheetDisplayRole(section.role) === groupedRole && section.lines.length,
  );
  if (role !== 'unknown' && sameRole.length)
    return sameRole[Math.min(occurrence, sameRole.length - 1)].lines[0];
  const priorIds = new Set(sections[index - 1]?.lines.map((line) => line.id));
  const prior = guesses.findLastIndex((section) =>
    section.lines.some((line) => priorIds.has(line.id)),
  );
  return guesses
    .slice(Math.min(prior >= 0 ? prior + 1 : index, Math.max(0, guesses.length - 1)))
    .find((section) => section.lines.length)?.lines[0];
}
