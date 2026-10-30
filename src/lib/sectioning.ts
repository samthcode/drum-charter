import {
  contentHash,
  newSection,
  resolveSectionTitles,
  roleLabel,
  type LyricLine,
  type LyricSource,
  type Role,
  type Section,
} from './model';

export const ENGINE_VERSION = 'heuristic-2';
export const MAX_LYRIC_CHARACTERS = 60_000;
export const MAX_LYRIC_LINES = 800;
const headingPattern =
  /^(?:\[|\()?((?:pre[- ]?chorus|post[- ]?chorus|chorus|verse|bridge|re[- ]?intro|intro|outro|interlude|instrumental|(?:guitar |drum )?solo|refrain|hook|tag)(?:\s*\d+)?)(?:\]|\)|:)?$/i;
export function roleFromHeading(value: string): Role {
  const lower = value.toLowerCase();
  if (/pre[- ]?chorus/.test(lower)) return 'pre-chorus';
  if (/post[- ]?chorus/.test(lower)) return 'post-chorus';
  if (/re[- ]?intro/.test(lower)) return 're-intro';
  if (/instrumental|interlude/.test(lower)) return 'interlude';
  if (/solo/.test(lower)) return 'solo';
  if (/hook|tag|refrain/.test(lower)) return 'refrain';
  for (const role of ['chorus', 'verse', 'bridge', 'intro', 'outro'] as const)
    if (lower.includes(role)) return role;
  return 'unknown';
}
export const normalizeLine = (s: string) =>
  s
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

export function parseLyrics(
  raw: string,
  provider: LyricSource['provider'] = 'manual',
): LyricSource {
  if (raw.length > MAX_LYRIC_CHARACTERS)
    throw new Error('Please use lyrics shorter than 60,000 characters.');
  const lines: LyricLine[] = [];
  const markers: LyricSource['markers'] = [];
  const warnings: string[] = [];
  let stanza = 0;
  const offsetMatch = raw.match(/\[offset:([+-]?\d+)\]/i);
  const offset = offsetMatch ? Number(offsetMatch[1]) / 1000 : 0;
  for (const original of raw.replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = original.trim();
    if (!trimmed) {
      stanza++;
      continue;
    }
    if (/^\[(?:ar|al|ti|by|length|offset|re|ve|au|la):.*\]$/i.test(trimmed)) continue;
    if (
      /^[\[(]?(?:repeat\s+(?:the\s+)?(?:chorus|verse|bridge|pre[- ]?chorus)(?:\s*[x×]\s*\d+)?|(?:chorus|verse|bridge)\s*[x×]\s*\d+)[\])]?$/i.test(
        trimmed,
      )
    ) {
      warnings.push(
        `Repeat instruction “${trimmed}” needs review; missing lyric occurrences were not invented.`,
      );
      continue;
    }
    const heading = trimmed.match(headingPattern);
    if (heading) {
      markers.push({ at: lines.length, name: heading[1], role: roleFromHeading(heading[1]) });
      stanza++;
      continue;
    }
    const stamps = [...trimmed.matchAll(/\[(\d{1,3}):(\d{2}(?:\.\d+)?)\]/g)];
    const clean = stamps.length
      ? original.replace(/\[\d{1,3}:\d{2}(?:\.\d+)?\]/g, '').trim()
      : original;
    if (!clean.trim()) continue;
    if (clean.length > 5000)
      throw new Error('One lyric line exceeds 5,000 characters. Add line breaks before importing.');
    if (stamps.length) {
      for (const stamp of stamps)
        lines.push({
          id: `line-${lines.length}`,
          text: clean,
          stanza,
          time: Math.max(0, Number(stamp[1]) * 60 + Number(stamp[2]) + offset),
        });
    } else lines.push({ id: `line-${lines.length}`, text: clean, stanza, time: null });
  }
  if (lines.length > MAX_LYRIC_LINES) throw new Error('Use at most 800 lyric lines per chart.');
  if (markers.length > 300 || warnings.length > 100)
    throw new Error(
      'Too many section headings or repeat instructions. Split this into smaller charts.',
    );
  // Timestamp-only files may encode a repeated passage on one line with several times.
  // Sort those occurrences, never deduplicate them. Mixed/explicitly sectioned files keep source order.
  if (lines.length && !markers.length && lines.every((l) => l.time !== null))
    lines.sort((a, b) => a.time! - b.time!);
  return {
    raw,
    lines,
    markers,
    provider,
    attribution:
      provider === 'lrclib'
        ? 'Lyrics supplied by LRCLIB'
        : provider === 'demo'
          ? 'Original DrumCharter demonstration lyrics'
          : 'User-provided lyrics',
    url: provider === 'lrclib' ? 'https://lrclib.net' : '',
    permitted: provider !== 'lrclib',
    warnings,
  };
}

function tokenSimilarity(a: string, b: string): number {
  if (a === b) return a ? 1 : 0;
  const x = new Set(a.split(' ')),
    y = new Set(b.split(' '));
  const common = [...x].filter((t) => y.has(t)).length;
  return (2 * common) / (x.size + y.size);
}
export function passageSimilarity(a: LyricLine[], b: LyricLine[]): number {
  if (!a.length || !b.length) return 0;
  const x = a.map((l) => normalizeLine(l.text)),
    y = b.map((l) => normalizeLine(l.text));
  let prev = new Float64Array(y.length + 1);
  for (const line of x) {
    const next = new Float64Array(y.length + 1);
    for (let j = 1; j <= y.length; j++)
      next[j] = Math.max(prev[j], next[j - 1], prev[j - 1] + tokenSimilarity(line, y[j - 1]));
    prev = next;
  }
  return prev[y.length] / Math.max(x.length, y.length);
}

export type RoleSuggestion = {
  sectionId: string;
  role: Role;
  name: string;
  confidence: Section['confidence'];
  evidence: string;
  family: string | null;
};
export function suggestSectionRoles(sections: Section[]): RoleSuggestion[] {
  const usable = sections
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.lines.length > 0 && !s.candidate);
  if (usable.length > 200 || usable.reduce((n, { s }) => n + s.lines.length, 0) > MAX_LYRIC_LINES)
    throw new Error('Too many sections or lines to analyze safely.');
  const parent = usable.map((_, i) => i);
  const find = (n: number): number => (parent[n] === n ? n : (parent[n] = find(parent[n])));
  for (let i = 0; i < usable.length; i++)
    for (let j = i + 1; j < usable.length; j++) {
      const a = usable[i].s.lines,
        b = usable[j].s.lines;
      if (
        Math.max(a.length, b.length) <= Math.min(a.length, b.length) * 1.6 &&
        passageSimilarity(a, b) >= 0.72
      )
        parent[find(j)] = find(i);
    }
  const groups = new Map<number, number[]>();
  usable.forEach((_, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), i]));
  const repeats = [...groups.entries()].filter(([, group]) => group.length >= 2);
  // A lone opening/closing reprise is not enough evidence for a chorus:
  // strophic songs frequently repeat their first verse at the end.
  const bookendOnly =
    repeats.length === 1 &&
    repeats[0][1].length === 2 &&
    repeats[0][1][0] === 0 &&
    repeats[0][1][1] === usable.length - 1;
  const explicitChorus = usable.findIndex(({ s }) => s.role === 'chorus');
  let chorusRoot = explicitChorus >= 0 ? find(explicitChorus) : -1;
  if (chorusRoot < 0) {
    const ranked = repeats
      .filter(([, group]) => !bookendOnly && group.some((i) => usable[i].s.lines.length >= 2))
      .map(([root, group]) => ({
        root,
        score:
          group.length * usable[group[0]].s.lines.length +
          group[group.length - 1] / Math.max(usable.length, 1),
      }));
    ranked.sort((a, b) => b.score - a.score);
    chorusRoot = ranked[0]?.root ?? -1;
  }
  const chorusPositions =
    chorusRoot >= 0 ? (groups.get(chorusRoot) ?? []).map((i) => usable[i].i) : [];
  const counter = new Map<Role, number>();
  return sections.map((section, index) => {
    const ui = usable.findIndex((v) => v.i === index);
    const group = ui < 0 ? [] : (groups.get(find(ui)) ?? []);
    const repeated = group.length > 1;
    let role = section.role;
    let confidence: Section['confidence'] =
      section.provenance === 'source-heading' ? 'high' : 'low';
    let evidence = section.evidence;
    const family = repeated ? `repeat-${find(ui)}` : null;
    if (!section.locked && role === 'unknown' && ui >= 0) {
      if (repeated && find(ui) === chorusRoot) {
        role = 'chorus';
        confidence = 'medium';
        evidence = `Similar passage appears ${group.length} times. Compare differences before accepting the Chorus label.`;
      } else if (repeated && chorusPositions.length) {
        const before = group.every((i) => chorusPositions.includes(usable[i].i + 1));
        const after = group.every((i) => chorusPositions.includes(usable[i].i - 1));
        role = before ? 'pre-chorus' : after ? 'post-chorus' : 'refrain';
        confidence = before ? 'medium' : 'low';
        evidence = before
          ? 'This passage repeats directly before separate chorus candidates.'
          : 'This shorter passage repeats; its musical role needs review.';
      } else if (chorusPositions.length && index < Math.max(...chorusPositions)) {
        const preceding = chorusPositions.filter((p) => p < index).length;
        role = preceding >= 2 ? 'bridge' : 'verse';
        confidence = 'low';
        evidence =
          role === 'bridge'
            ? 'Contrasting lyrics between late chorus candidates; this could also be another verse.'
            : 'Different lyrics in a position between or before recurring passages; likely a verse.';
      } else if (!chorusPositions.length)
        evidence =
          bookendOnly && repeated
            ? 'The opening passage returns at the end. This could be a returning verse, refrain or chorus; choose its musical role.'
            : 'No strong repeated chorus found. Keep a neutral label or name this section yourself.';
    }
    const n = (counter.get(role) ?? 0) + 1;
    counter.set(role, n);
    const numbered = ['verse', 'chorus', 'pre-chorus', 'post-chorus', 'refrain'].includes(role);
    const name =
      section.locked || section.provenance === 'source-heading'
        ? section.name
        : role === 'unknown'
          ? section.name
          : `${roleLabel(role)}${numbered ? ` ${n}` : ''}`;
    return { sectionId: section.id, role, name, confidence, evidence, family };
  });
}

function repeatBoundaries(lines: LyricLine[]): Set<number> {
  const bounds = new Set<number>();
  const normalized = lines.map((l) => normalizeLine(l.text));
  const candidates: { a: number; b: number; n: number }[] = [];
  for (let i = 0; i < lines.length - 3; i++) {
    // A generic one-word hook must not fragment every passage.
    if (normalized[i].split(' ').length < 3) continue;
    for (let j = i + 2; j < lines.length - 1; j++) {
      if (tokenSimilarity(normalized[i], normalized[j]) < 0.8) continue;
      let n = 0;
      while (
        n < 24 &&
        i + n < j &&
        j + n < lines.length &&
        tokenSimilarity(normalized[i + n], normalized[j + n]) >= 0.68
      )
        n++;
      if (n >= 2) candidates.push({ a: i, b: j, n });
    }
  }
  candidates.sort((a, b) => b.n - a.n);
  const spans: [number, number][] = [];
  for (const { a, b, n } of candidates) {
    if (spans.some(([x, y]) => (a > x && a < y) || (b > x && b < y))) continue;
    for (const start of [a, b]) {
      bounds.add(start);
      bounds.add(start + n);
      spans.push([start, start + n]);
    }
  }
  return bounds;
}

export function analyzeStructure(source: LyricSource): Section[] {
  if (source.lines.length > MAX_LYRIC_LINES || source.raw.length > MAX_LYRIC_CHARACTERS)
    throw new Error('Lyrics exceed the analysis limit. You can still create sections manually.');
  const lines = source.lines;
  if (!lines.length && !source.markers.length) return [];
  const boundaries = new Set<number>([
    0,
    lines.length,
    ...source.markers.map((m) => Math.min(m.at, lines.length)),
  ]);
  for (let i = 1; i < lines.length; i++)
    if (lines[i].stanza !== lines[i - 1].stanza) boundaries.add(i);
  // Repeated spans discover boundaries when provider stanza formatting is absent.
  // Existing paragraph boundaries are stronger evidence for this initial engine.
  if (boundaries.size <= 2) for (const b of repeatBoundaries(lines)) boundaries.add(b);
  const sorted = [...boundaries].sort((a, b) => a - b);
  const sections: Section[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const at = sorted[i],
      end = sorted[i + 1] ?? lines.length;
    const markers = source.markers.filter((m) => m.at === at);
    for (const marker of markers.slice(0, -1)) {
      const s = newSection(marker.name, marker.role);
      sections.push({
        ...s,
        provenance: 'source-heading',
        boundaryConfidence: 'high',
        confidence: 'high',
        evidence: 'Explicit source heading; duration remains unknown.',
      });
    }
    const marker = markers.at(-1);
    if (end <= at && !marker) continue;
    const section = newSection(
      marker?.name ?? `Section ${sections.length + 1}`,
      marker?.role ?? 'unknown',
      structuredClone(lines.slice(at, end)),
    );
    section.boundaryConfidence = marker ? 'high' : 'medium';
    if (marker)
      Object.assign(section, {
        provenance: 'source-heading',
        confidence: 'high',
        evidence: 'Explicit heading supplied with these lyrics; check the selected recording.',
      });
    sections.push(section);
  }
  const suggestions = suggestSectionRoles(sections);
  const inferred: Section[] = sections.map((section, i) => ({
    ...section,
    ...suggestionFields(suggestions[i]),
    provenance:
      section.provenance === 'source-heading'
        ? ('source-heading' as const)
        : ('lyric-repeat' as const),
  }));
  if (lines.length && !inferred.some((s) => s.role === 'intro'))
    inferred.unshift({
      ...newSection('Intro?', 'intro'),
      candidate: true,
      provenance: 'template',
      evidence:
        'Suggested placeholder, not detected from lyrics. Confirm only if this recording has an intro.',
    });
  if (lines.length && !inferred.some((s) => s.role === 'outro'))
    inferred.push({
      ...newSection('Outro?', 'outro'),
      candidate: true,
      provenance: 'template',
      evidence:
        'Suggested placeholder, not detected from lyrics. Confirm only if this recording has an outro.',
    });
  return inferred;
}
export function suggestionFields(s: RoleSuggestion) {
  return {
    role: s.role,
    name: s.name,
    confidence: s.confidence,
    evidence: s.evidence,
    family: s.family,
  };
}
export function makeWorkspace(sections: Section[], mode: 'auto' | 'manual', base: Section[]) {
  return {
    sections: structuredClone(sections),
    mode,
    baseHash: contentHash(base),
    undo: [],
    redo: [],
  };
}
export type SplitCounts = { firstBars: number | null; secondBars: number | null };
export function splitSection(
  sections: Section[],
  sectionId: string,
  afterLine: number,
  counts: SplitCounts = { firstBars: null, secondBars: null },
): Section[] {
  if (
    [counts.firstBars, counts.secondBars].some(
      (bars) => bars !== null && (!Number.isInteger(bars) || bars < 1 || bars > 9999),
    )
  )
    throw new Error('Bar counts must be whole numbers from 1 to 9999, or unknown.');
  const at = sections.findIndex((s) => s.id === sectionId),
    old = sections[at];
  if (!old || afterLine < 0 || afterLine >= old.lines.length - 1) return sections;
  const retained = [
    old.notes,
    old.bars
      ? `Previous unsplit section: ${old.bars} bars. Review counts for both new sections.`
      : '',
    old.changes.length
      ? 'Previous change annotations: ' +
        old.changes.map((c) => `bar ${c.bar}: ${c.bpm ?? ''} ${c.meter} ${c.note}`).join('; ')
      : '',
  ]
    .filter(Boolean)
    .join('\n');
  if (retained.length > 10_000)
    throw new Error(
      'The split would exceed the section notes limit while preserving annotations. Download a backup, then shorten the section notes before splitting.',
    );
  const a = {
    ...old,
    lines: old.lines.slice(0, afterLine + 1),
    bars: counts.firstBars,
    changes: [],
    notes: retained,
    boundaryLocked: true,
    boundaryConfidence: 'high' as const,
  };
  const b = {
    ...newSection('Unnamed section', 'unknown', old.lines.slice(afterLine + 1)),
    bars: counts.secondBars,
    boundaryLocked: true,
    boundaryConfidence: 'high' as const,
  };
  a.cueIds = old.cueIds.filter((id) => a.lines.some((l) => l.id === id));
  b.cueIds = old.cueIds.filter((id) => b.lines.some((l) => l.id === id));
  return [...sections.slice(0, at), a, b, ...sections.slice(at + 1)];
}
export function mergeSections(sections: Section[], index: number): Section[] {
  const a = sections[index],
    b = sections[index + 1];
  if (!a || !b) return sections;
  const titles = resolveSectionTitles(sections);
  const aName = titles[index].name,
    bName = titles[index + 1].name;
  const merged: Section = {
    ...a,
    lines: [...a.lines, ...b.lines],
    cueIds: [...a.cueIds, ...b.cueIds],
    boundaryLocked: true,
    bars: a.bars !== null && b.bars !== null && a.bars + b.bars <= 9999 ? a.bars + b.bars : null,
    notes: [
      a.notes,
      b.notes ? `${bName}: ${b.notes}` : '',
      b.changes.length
        ? `${bName} change annotations: ${b.changes.map((c) => JSON.stringify(c)).join('; ')}`
        : '',
      aName !== bName ? `Merged with ${bName}; review the section label.` : '',
      b.bpm || b.meter || b.pickup
        ? `${bName} previous metadata: ${b.bpm ?? '?'} BPM; ${b.meter || 'meter unknown'}; ${b.pickup}`
        : '',
    ]
      .filter(Boolean)
      .join('\n'),
    candidate: false,
  };
  return [...sections.slice(0, index), merged, ...sections.slice(index + 2)];
}
