import { ROLES, type Section } from './model-core';
import { applyBarText, applyNoteText, applySheetRole, blankSheetLine } from './sheet';

type ScriptToken = { kind: 'role' | 'bars' | 'notes'; start: number; end: number };
export type ScriptLine = { text: string };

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

export function scriptLineExceedsLimits(text: string): boolean {
  const { notes, bars } = parseScriptLine(text);
  return text.length > 24_000 || notes.length > 10_000 || (bars?.length ?? 0) > 400;
}

/** Create fresh chart sections from quick-input script text (create-only, never edits existing sections). */
export function createSectionsFromScript(text: string): Section[] {
  const sections: Section[] = [];
  for (const rawLine of text.split('\n')) {
    if (!rawLine.trim()) continue;
    const parsed = parseScriptLine(rawLine);
    const section = blankSheetLine();
    applySheetRole(section, parsed.role ?? 'unknown');
    if (parsed.bars) applyBarText(section, parsed.bars.slice(0, 400));
    if (parsed.notes) applyNoteText(section, parsed.notes);
    sections.push(section);
  }
  return sections;
}
