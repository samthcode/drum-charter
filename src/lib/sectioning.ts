import { timingHints } from './lyric-timing';
import {
  hasAutomaticSectionTitle,
  newSection,
  roleLabel,
  type LyricLine,
  type LyricSource,
  type Role,
  type Section,
} from './model-core';

export const ENGINE_VERSION = 'heuristic-5';
export type AnalysisOptions = {
  repeatSimilarity: number;
  boundaryAnchorSimilarity: number;
  boundaryLineSimilarity: number;
  completeRepeatedEndings: boolean;
  timingGapSeconds: number;
  timingGapFactor: number;
};
export const DEFAULT_ANALYSIS_OPTIONS: AnalysisOptions = {
  repeatSimilarity: 0.72,
  boundaryAnchorSimilarity: 0.9,
  boundaryLineSimilarity: 0.8,
  completeRepeatedEndings: true,
  timingGapSeconds: 12,
  timingGapFactor: 2.5,
};
function clampOption(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
  name: string,
): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`Invalid analysis option "${name}".`);
  }
  return value;
}
export function parseAnalysisOptions(
  configuration: Partial<AnalysisOptions> = {},
): AnalysisOptions {
  return {
    repeatSimilarity: clampOption(
      configuration.repeatSimilarity,
      0.5,
      1,
      DEFAULT_ANALYSIS_OPTIONS.repeatSimilarity,
      'repeatSimilarity',
    ),
    boundaryAnchorSimilarity: clampOption(
      configuration.boundaryAnchorSimilarity,
      0.7,
      1,
      DEFAULT_ANALYSIS_OPTIONS.boundaryAnchorSimilarity,
      'boundaryAnchorSimilarity',
    ),
    boundaryLineSimilarity: clampOption(
      configuration.boundaryLineSimilarity,
      0.5,
      1,
      DEFAULT_ANALYSIS_OPTIONS.boundaryLineSimilarity,
      'boundaryLineSimilarity',
    ),
    completeRepeatedEndings:
      configuration.completeRepeatedEndings === undefined
        ? DEFAULT_ANALYSIS_OPTIONS.completeRepeatedEndings
        : Boolean(configuration.completeRepeatedEndings),
    timingGapSeconds: clampOption(
      configuration.timingGapSeconds,
      5,
      120,
      DEFAULT_ANALYSIS_OPTIONS.timingGapSeconds,
      'timingGapSeconds',
    ),
    timingGapFactor: clampOption(
      configuration.timingGapFactor,
      1.5,
      10,
      DEFAULT_ANALYSIS_OPTIONS.timingGapFactor,
      'timingGapFactor',
    ),
  };
}
export const MAX_LYRIC_CHARACTERS = 60_000;
export const MAX_LYRIC_LINES = 800;
const headingPattern =
  /^(?:\[|\()?((?:pre[- ]?chorus|post[- ]?chorus|chorus|verse|bridge|breakdown|re[- ]?intro|intro|outro|interlude|instrumental|(?:guitar |drum )?solo|refrain|hook|tag)(?:\s*\d+)?)(?:\]|\)|:)?$/i;
export function roleFromHeading(value: string): Role {
  const lower = value.toLowerCase();
  if (/pre[- ]?chorus/.test(lower)) return 'pre-chorus';
  if (/post[- ]?chorus/.test(lower)) return 'post-chorus';
  if (/re[- ]?intro/.test(lower)) return 're-intro';
  if (/breakdown/.test(lower)) return 'breakdown';
  if (/instrumental|interlude/.test(lower)) return 'instrumental';
  if (/solo/.test(lower)) return 'solo';
  if (/hook|tag|refrain/.test(lower)) return 'chorus';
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
  const emptyTimes: number[] = [];
  let stanza = 0;
  const offsetMatch = raw.match(/\[offset:([+-]?\d+)\]/i);
  let offset = offsetMatch ? Number(offsetMatch[1]) / 1000 : 0;
  if (!Number.isFinite(offset) || Math.abs(offset) > 86400) {
    offset = 0;
    warnings.push('Invalid LRC offset was ignored; check the timing source.');
  }
  let multipleTimestamps = false;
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
    const stamps = [...trimmed.matchAll(/\[(\d{1,3}):(\d{2}(?:\.\d+)?)\]/g)];
    if (stamps.length > 1) multipleTimestamps = true;
    const validStamps = stamps.filter(
      (stamp) =>
        Number(stamp[2]) < 60 && Number(stamp[1]) * 60 + Number(stamp[2]) + offset <= 86400,
    );
    if (validStamps.length !== stamps.length)
      warnings.push(
        'Invalid LRC timestamps were ignored. Check seconds and offset in the timing source.',
      );
    const clean = stamps.length
      ? original.replace(/\[\d{1,3}:\d{2}(?:\.\d+)?\]/g, '').trim()
      : original;
    const heading = clean.trim().match(headingPattern);
    if (heading) {
      markers.push({ at: lines.length, name: heading[1], role: roleFromHeading(heading[1]) });
      stanza++;
      continue;
    }
    if (!clean.trim()) {
      for (const stamp of validStamps)
        emptyTimes.push(Math.max(0, Number(stamp[1]) * 60 + Number(stamp[2]) + offset));
      continue;
    }
    if (clean.length > 5000)
      throw new Error('One lyric line exceeds 5,000 characters. Add line breaks before importing.');
    if (validStamps.length) {
      for (const stamp of validStamps)
        lines.push({
          id: `line-${lines.length}`,
          text: clean,
          stanza,
          time: Math.max(0, Number(stamp[1]) * 60 + Number(stamp[2]) + offset),
        });
    } else lines.push({ id: `line-${lines.length}`, text: clean, stanza, time: null });
  }
  if (emptyTimes.length > MAX_LYRIC_LINES) throw new Error('Use at most 800 empty timing cues.');
  if (lines.length > MAX_LYRIC_LINES) throw new Error('Use at most 800 lyric lines per chart.');
  if (markers.length > 300)
    throw new Error(
      'Too many section headings or repeat instructions. Split this into smaller charts.',
    );
  if (
    !multipleTimestamps &&
    lines.some(
      (line, index) =>
        index > 0 &&
        line.time !== null &&
        lines[index - 1].time !== null &&
        line.time < lines[index - 1].time!,
    )
  )
    warnings.push('Timing order runs backwards; instrumental timing hints are disabled.');
  const uniqueWarnings = [...new Set(warnings)];
  if (uniqueWarnings.length > 100)
    throw new Error('Too many repeat instructions. Split this into smaller charts.');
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
    warnings: uniqueWarnings,
    ...(lines.some((line) => line.time !== null) || emptyTimes.length
      ? { timing: { raw, duration: null, emptyTimes } }
      : {}),
  };
}

/** Keep formatting/headings and attach timing only for the same ordered occurrences. */
export function attachLyricTiming(
  source: LyricSource,
  synchronized: string,
  duration: number | null = null,
): LyricSource {
  const copy = structuredClone(source);
  if (!synchronized.trim()) return copy;
  const timed = parseLyrics(synchronized, source.provider);
  if (
    timed.lines.length !== source.lines.length ||
    timed.lines.some((line, i) => normalizeLine(line.text) !== normalizeLine(source.lines[i].text))
  ) {
    copy.warnings = [
      ...copy.warnings,
      'Synchronized lyrics differ from the formatted lyrics; timing was not aligned. Check the recording/version.',
    ].slice(0, 100);
    return copy;
  }
  copy.lines.forEach((line, i) => {
    line.time = timed.lines[i].time;
  });
  copy.warnings = [...new Set([...copy.warnings, ...timed.warnings])].slice(0, 100);
  copy.timing = {
    raw: synchronized,
    duration:
      duration !== null && Number.isFinite(duration) && duration > 0 && duration <= 86400
        ? duration
        : null,
    emptyTimes: timed.timing?.emptyTimes ?? [],
  };
  return copy;
}

function normalizeForComparison(s: string): string {
  const stripped = normalizeLine(s.replace(/\([^()]*\)/g, ' '));
  return stripped || normalizeLine(s);
}
function tokenSimilarity(a: string, b: string): number {
  if (a === b) return a ? 1 : 0;
  const x = new Set(a.split(' ')),
    y = new Set(b.split(' '));
  const common = [...x].filter((t) => y.has(t)).length;
  return (2 * common) / (x.size + y.size);
}
function normalizedPassageSimilarity(x: string[], y: string[]): number {
  if (!x.length || !y.length) return 0;
  let prev = new Float64Array(y.length + 1);
  for (const line of x) {
    const next = new Float64Array(y.length + 1);
    for (let j = 1; j <= y.length; j++)
      next[j] = Math.max(prev[j], next[j - 1], prev[j - 1] + tokenSimilarity(line, y[j - 1]));
    prev = next;
  }
  return prev[y.length] / Math.max(x.length, y.length);
}
export function passageSimilarity(a: LyricLine[], b: LyricLine[]): number {
  return normalizedPassageSimilarity(
    a.map((l) => normalizeLine(l.text)),
    b.map((l) => normalizeLine(l.text)),
  );
}
function sharedHookMatch(x: string[], y: string[], options: AnalysisOptions): boolean {
  const qualifies = (i: number, j: number, len: number): boolean => {
    if (len < 2) return false;
    if (
      len < 3 &&
      (i !== 0 ||
        j !== 0 ||
        Math.max(x.length, y.length) > Math.min(x.length, y.length) * 1.6 ||
        len / Math.min(x.length, y.length) < 1 / 3)
    )
      return false;
    const run = x.slice(i, i + len);
    if (new Set(run.filter(Boolean)).size < 2) return false;
    if (run.filter((line) => line.split(' ').filter(Boolean).length >= 3).length < 2) return false;
    return new Set(run.flatMap((line) => line.split(' ').filter(Boolean))).size >= 8;
  };
  let prev = new Int32Array(y.length + 1);
  for (let i = 0; i < x.length; i++) {
    const next = new Int32Array(y.length + 1);
    for (let j = 0; j < y.length; j++) {
      if (tokenSimilarity(x[i], y[j]) >= options.boundaryLineSimilarity) {
        const len = prev[j] + 1;
        next[j + 1] = len;
        if (qualifies(i - len + 1, j - len + 1, len)) return true;
      }
    }
    prev = next;
  }
  return false;
}

export type RoleSuggestion = {
  sectionId: string;
  role: Role;
  name: string;
  confidence: Section['confidence'];
  evidence: string;
  family: string | null;
};
export type SuggestRoleOptions = {
  /**
   * When true, unlocked sections are re-evaluated from scratch around locked (user-pinned)
   * anchors instead of preserving their previous automatic labels.
   */
  recalculate?: boolean;
  /**
   * ID of the section the user just relabelled. When a similarity group contains this anchor,
   * its role takes precedence for unlocked sections in the same group.
   */
  anchorSectionId?: string;
};
export type RecalculateResult = {
  /** IDs of other (non-anchor) sections whose role changed. */
  updatedIds: string[];
  /** Per-section before/after role transitions for non-anchor sections. */
  changes: Array<{ sectionId: string; from: Role; to: Role }>;
};

/** Bookend roles apply to a single position (start/end) and never propagate across similar repeats. */
const NON_PROPAGATING_ROLES = new Set<Role>(['intro', 'outro']);

function countDistinctVisits(
  indices: readonly number[],
  usable?: readonly { s: Section; i: number }[],
): number {
  if (!indices.length) return 0;
  let visits = 1;
  for (let i = 1; i < indices.length; i++) {
    if (indices[i] > indices[i - 1] + 1) {
      visits++;
      continue;
    }
    if (usable) {
      const prev = usable[indices[i - 1]];
      const curr = usable[indices[i]];
      // A lyric-free structural section (e.g. spotted Instrumental) or a >= 12s
      // silence/solo gap between two consecutive chorus stanzas marks a new visit.
      if (curr.i > prev.i + 1) {
        visits++;
        continue;
      }
      const prevLast = prev.s.lines.at(-1)?.time;
      const currFirst = curr.s.lines[0]?.time;
      if (prevLast != null && currFirst != null && currFirst - prevLast >= 12) {
        visits++;
      }
    }
  }
  return visits;
}

function medianNumber(values: readonly number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

function vocalSpanSeconds(section: Section): number {
  const first = section.lines[0]?.time;
  const last = section.lines.at(-1)?.time;
  if (first == null || last == null || last < first) return 0;
  return last - first;
}

export function suggestSectionRoles(
  sections: Section[],
  options = DEFAULT_ANALYSIS_OPTIONS,
  context?: SuggestRoleOptions,
): RoleSuggestion[] {
  const recalculate = Boolean(context?.recalculate);
  const anchorSectionId = context?.anchorSectionId;
  const usable = sections
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.lines.length > 0 && !s.candidate && !s.cue);
  if (usable.length > 200 || usable.reduce((n, { s }) => n + s.lines.length, 0) > MAX_LYRIC_LINES)
    throw new Error('Too many sections or lines to analyze safely.');
  const normalized = usable.map(({ s }) => s.lines.map((l) => normalizeForComparison(l.text)));
  const parent = usable.map((_, i) => i);
  const find = (n: number): number => (parent[n] === n ? n : (parent[n] = find(parent[n])));
  const pairSim: number[][] = Array.from({ length: usable.length }, () =>
    new Array<number>(usable.length).fill(0),
  );
  for (let i = 0; i < usable.length; i++)
    for (let j = i + 1; j < usable.length; j++) {
      const a = normalized[i],
        b = normalized[j];
      const sim = normalizedPassageSimilarity(a, b);
      pairSim[i][j] = pairSim[j][i] = sim;
      const wholeMatch =
        Math.max(a.length, b.length) <= Math.min(a.length, b.length) * 1.6 &&
        sim >= options.repeatSimilarity;
      if (wholeMatch || sharedHookMatch(a, b, options)) parent[find(j)] = find(i);
    }

  // Catch iconic 1-line refrains opening >= 3 short stanzas (e.g. a 2-line chorus whose
  // opening hook repeats verbatim while its closing line varies each time).
  const hasOpeningRefrainMatch = (i: number, j: number): boolean => {
    const a = normalized[i],
      b = normalized[j];
    if (a.length < 2 || a.length > 3 || b.length < 2 || b.length > 3) return false;
    const words = a[0].split(' ').filter(Boolean);
    if (words.length < 5 || new Set(words).size < 4) return false;
    return tokenSimilarity(a[0], b[0]) >= 0.9;
  };
  for (let i = 0; i < usable.length; i++) {
    const matches: number[] = [i];
    for (let j = i + 1; j < usable.length; j++) {
      if (hasOpeningRefrainMatch(i, j)) matches.push(j);
    }
    if (matches.length >= 3) {
      for (const m of matches.slice(1)) parent[find(m)] = find(i);
    }
  }

  const buildGroups = () => {
    const map = new Map<number, number[]>();
    usable.forEach((_, i) => map.set(find(i), [...(map.get(find(i)) ?? []), i]));
    return map;
  };
  let groups = buildGroups();
  let repeats = [...groups.entries()].filter(([, group]) => group.length >= 2);

  // If no multi-visit chorus candidate was found at the strict threshold, allow a
  // high-contrast near-repeat (>= 0.60 and far above the song's background similarity)
  // so songs with slightly varied chorus lines do not abstain completely.
  const hasEligibleRepeat = () =>
    repeats.some(
      ([, group]) =>
        group.length < usable.length &&
        countDistinctVisits(group, usable) >= 2 &&
        group.some((i) => usable[i].s.lines.length >= 2),
    );
  if (!hasEligibleRepeat() && usable.length >= 4) {
    const allSims: number[] = [];
    for (let i = 0; i < usable.length; i++)
      for (let j = i + 1; j < usable.length; j++) allSims.push(pairSim[i][j]);
    const background = medianNumber(allSims);
    let added = false;
    for (let i = 0; i < usable.length; i++)
      for (let j = i + 1; j < usable.length; j++) {
        const a = normalized[i],
          b = normalized[j];
        if (
          a.length >= 3 &&
          b.length >= 3 &&
          Math.max(a.length, b.length) <= Math.min(a.length, b.length) * 1.5 &&
          pairSim[i][j] >= Math.max(0.6, background + 0.35)
        ) {
          parent[find(j)] = find(i);
          added = true;
        }
      }
    if (added) {
      groups = buildGroups();
      repeats = [...groups.entries()].filter(([, group]) => group.length >= 2);
    }
  }
  // A lone opening/closing reprise is not enough evidence for a chorus:
  // strophic songs frequently repeat their first verse at the end.
  const bookendOnly =
    repeats.length === 1 &&
    repeats[0][1].length === 2 &&
    repeats[0][1][0] === 0 &&
    repeats[0][1][1] === usable.length - 1;

  // Resolve user-pinned roles per similarity group. Bookend pins (intro/outro) stay local
  // to their own section rather than propagating across repeated passages.
  const groupPinnedRole = new Map<number, Role>();
  const groupLockedRoles = new Map<number, Set<Role>>();
  let anchorRoot = -1;
  for (const [root, members] of groups) {
    const lockedMembers = members.filter(
      (ui) => usable[ui].s.locked && !NON_PROPAGATING_ROLES.has(usable[ui].s.role),
    );
    if (!lockedMembers.length) continue;
    const roleSet = new Set(lockedMembers.map((ui) => usable[ui].s.role));
    groupLockedRoles.set(root, roleSet);
    const anchorMember = anchorSectionId
      ? lockedMembers.find((ui) => usable[ui].s.id === anchorSectionId)
      : undefined;
    if (anchorMember !== undefined) {
      anchorRoot = root;
      groupPinnedRole.set(root, usable[anchorMember].s.role);
    } else if (roleSet.size === 1) {
      groupPinnedRole.set(root, usable[lockedMembers[0]].s.role);
    } else {
      const counts = new Map<Role, number>();
      for (const ui of lockedMembers) {
        const r = usable[ui].s.role;
        counts.set(r, (counts.get(r) ?? 0) + 1);
      }
      const best = [...counts.entries()].sort(
        (a, b) => b[1] - a[1] || Number(b[0] === 'chorus') - Number(a[0] === 'chorus'),
      )[0][0];
      groupPinnedRole.set(root, best);
    }
  }

  const resolvePinnedRoleForUsable = (ui: number): Role | undefined => {
    const { s } = usable[ui];
    if (s.locked) return s.role;
    const root = find(ui);
    if (!groupPinnedRole.has(root)) return undefined;
    const lockedSet = groupLockedRoles.get(root);
    if (lockedSet && lockedSet.size > 1 && root !== anchorRoot && lockedSet.has(s.role)) {
      return s.role;
    }
    return groupPinnedRole.get(root);
  };

  const pinnedPrePositions: number[] = [];
  const pinnedPostPositions: number[] = [];
  for (let ui = 0; ui < usable.length; ui++) {
    const pinned = resolvePinnedRoleForUsable(ui);
    if (pinned === 'pre-chorus') pinnedPrePositions.push(usable[ui].i);
    else if (pinned === 'post-chorus') pinnedPostPositions.push(usable[ui].i);
  }

  // Resolve adjacency across optional lyric-free structural gaps (e.g. a spotted
  // Instrumental build between a Pre-chorus and Chorus) without skipping vocal sections.
  const nextVocalOrChorusIndex = (rawIndex: number): number => {
    for (let k = rawIndex + 1; k < sections.length; k++) {
      const candidate = sections[k];
      if (candidate.candidate || candidate.cue) continue;
      if (candidate.lines.length > 0 || (candidate.locked && candidate.role === 'chorus')) {
        return k;
      }
    }
    return -1;
  };
  const prevVocalOrChorusIndex = (rawIndex: number): number => {
    for (let k = rawIndex - 1; k >= 0; k--) {
      const candidate = sections[k];
      if (candidate.candidate || candidate.cue) continue;
      if (candidate.lines.length > 0 || (candidate.locked && candidate.role === 'chorus')) {
        return k;
      }
    }
    return -1;
  };

  const chorusRoots = new Set<number>();
  let chorusPositions: number[] = [];
  let hasPinnedChorus = false;

  const scoreChorusGroup = (members: readonly number[]): number => {
    const visits = countDistinctVisits(members, usable);
    const medLines = medianNumber(members.map((i) => usable[i].s.lines.length));
    const medDur = medianNumber(members.map((i) => vocalSpanSeconds(usable[i].s)));
    const extraRepeats = members.length - visits;
    return (
      visits * medLines +
      0.25 * extraRepeats +
      (medDur > 0 ? Math.min(medDur, 45) * 0.08 : 0) +
      members[members.length - 1] / Math.max(usable.length, 1)
    );
  };

  if (recalculate) {
    const pinnedChorusPos = new Set<number>();
    sections.forEach((s, index) => {
      if (!s.candidate && !s.cue && s.locked && s.role === 'chorus') {
        pinnedChorusPos.add(index);
      }
    });
    for (let ui = 0; ui < usable.length; ui++) {
      if (resolvePinnedRoleForUsable(ui) === 'chorus') {
        pinnedChorusPos.add(usable[ui].i);
        chorusRoots.add(find(ui));
      }
    }
    if (pinnedChorusPos.size > 0) {
      hasPinnedChorus = true;
      chorusPositions = [...pinnedChorusPos].sort((a, b) => a - b);
    } else {
      const eligible = repeats.filter(([root, group]) => {
        if (groupPinnedRole.has(root) || bookendOnly || group.length >= usable.length) return false;
        const active = group.filter(
          (i) => !(usable[i].s.locked && NON_PROPAGATING_ROLES.has(usable[i].s.role)),
        );
        return active.length >= 2 && active.some((i) => usable[i].s.lines.length >= 2);
      });
      const multiVisit = eligible.filter(([, group]) => {
        const active = group.filter(
          (i) => !(usable[i].s.locked && NON_PROPAGATING_ROLES.has(usable[i].s.role)),
        );
        return countDistinctVisits(active, usable) >= 2;
      });
      const pool = multiVisit.length ? multiVisit : eligible;
      const ranked = pool.map(([root, group]) => {
        const active = group.filter(
          (i) => !(usable[i].s.locked && NON_PROPAGATING_ROLES.has(usable[i].s.role)),
        );
        const afterPinnedPre = pinnedPrePositions.length
          ? active.filter((i) => {
              const prev = prevVocalOrChorusIndex(usable[i].i);
              return (
                pinnedPrePositions.includes(usable[i].i - 1) ||
                (prev >= 0 && pinnedPrePositions.includes(prev))
              );
            }).length
          : 0;
        const beforePinnedPost = pinnedPostPositions.length
          ? active.filter((i) => {
              const next = nextVocalOrChorusIndex(usable[i].i);
              return (
                pinnedPostPositions.includes(usable[i].i + 1) ||
                (next >= 0 && pinnedPostPositions.includes(next))
              );
            }).length
          : 0;
        return {
          root,
          active,
          anchorAlignment: afterPinnedPre + beforePinnedPost,
          score: scoreChorusGroup(active),
        };
      });
      ranked.sort((a, b) => b.anchorAlignment - a.anchorAlignment || b.score - a.score);
      const elected = ranked[0];
      if (elected) {
        chorusRoots.add(elected.root);
        chorusPositions = elected.active.map((i) => usable[i].i);
      }
    }
  } else {
    const explicitChorus = usable.findIndex(({ s }) => s.role === 'chorus');
    let chorusRoot = explicitChorus >= 0 ? find(explicitChorus) : -1;
    if (chorusRoot < 0) {
      const eligible = repeats.filter(
        ([root, group]) =>
          !groupPinnedRole.has(root) &&
          !bookendOnly &&
          group.length < usable.length &&
          group.some((i) => usable[i].s.lines.length >= 2),
      );
      const multiVisit = eligible.filter(([, group]) => countDistinctVisits(group, usable) >= 2);
      const pool = multiVisit.length ? multiVisit : eligible;
      const ranked = pool.map(([root, group]) => ({
        root,
        score: scoreChorusGroup(group),
      }));
      ranked.sort((a, b) => b.score - a.score);
      chorusRoot = ranked[0]?.root ?? -1;
    }
    if (chorusRoot >= 0) {
      chorusRoots.add(chorusRoot);
      chorusPositions = (groups.get(chorusRoot) ?? []).map((i) => usable[i].i);
    }
  }

  // Chorus recruitment: once the primary chorus family is elected, recruit any ungrouped
  // stanza of comparable length that shares >= 52% overall similarity and at least 2
  // distinct substantive lines with a chorus member (e.g. a chorus with swapped middle
  // lines or an extended final chorus with ad-libs).
  if (chorusRoots.size > 0) {
    const chorusMembers = usable.map((_, ui) => ui).filter((ui) => chorusRoots.has(find(ui)));
    const primaryChorusRoot = [...chorusRoots][0];
    const matchesChorusSubstantively = (ui: number, cUi: number): boolean => {
      const a = normalized[ui],
        b = normalized[cUi];
      if (a.length < 3 || b.length < 3) return false;
      if (Math.max(a.length, b.length) > Math.min(a.length, b.length) * 1.6) return false;
      if (pairSim[ui][cUi] < 0.52) return false;
      const matchedLines = new Set<string>();
      for (const la of a) {
        if (!la) continue;
        if (b.some((lb) => tokenSimilarity(la, lb) >= options.boundaryLineSimilarity)) {
          matchedLines.add(la);
        }
      }
      if (matchedLines.size < 2) return false;
      const uniqueWords = new Set(
        [...matchedLines].flatMap((line) => line.split(' ').filter(Boolean)),
      );
      return uniqueWords.size >= 6;
    };
    let recruited = false;
    for (let ui = 0; ui < usable.length; ui++) {
      const r = find(ui);
      if (usable[ui].s.locked || chorusRoots.has(r) || groupPinnedRole.has(r)) continue;
      if ((groups.get(r)?.length ?? 0) > 1) continue;
      if (chorusMembers.some((cUi) => matchesChorusSubstantively(ui, cUi))) {
        parent[r] = find(primaryChorusRoot);
        recruited = true;
      }
    }
    if (recruited) {
      groups = buildGroups();
      repeats = [...groups.entries()].filter(([, group]) => group.length >= 2);
      const updatedRoots = new Set<number>();
      for (const r of chorusRoots) updatedRoots.add(find(r));
      chorusRoots.clear();
      for (const r of updatedRoots) chorusRoots.add(r);
      chorusPositions = [
        ...new Set(
          [...chorusRoots].flatMap((r) => (groups.get(r) ?? []).map((ui) => usable[ui].i)),
        ),
      ].sort((a, b) => a - b);
    }
  }

  // Classify unpinned repeated groups relative to chorusPositions.
  const isBeforeChorus = (rawIndex: number): boolean => {
    if (chorusPositions.includes(rawIndex + 1)) return true;
    const next = nextVocalOrChorusIndex(rawIndex);
    return next >= 0 && chorusPositions.includes(next);
  };
  const isAfterChorus = (rawIndex: number): boolean => {
    if (chorusPositions.includes(rawIndex - 1)) return true;
    const prev = prevVocalOrChorusIndex(rawIndex);
    return prev >= 0 && chorusPositions.includes(prev);
  };

  // Multi-stanza doubled chorus detection: if a chorus-sized repeated group forms a
  // back-to-back doubled chorus pair (C_a, C_b, C_a, C_b) preceded by another repeated
  // group (e.g. Pre -> C_a -> C_b), both halves belong to the same chorus rather than
  // pre-chorus + chorus (or chorus + post-chorus when C_a is confirmed as chorus).
  if (chorusPositions.length) {
    const isPrecededByRepeatedGroup = (targetGroup: readonly number[], targetRoot: number) =>
      repeats.some(
        ([otherRoot, otherGroup]) =>
          otherRoot !== targetRoot &&
          !chorusRoots.has(otherRoot) &&
          groupPinnedRole.get(otherRoot) !== 'chorus' &&
          countDistinctVisits(otherGroup, usable) >= 2 &&
          otherGroup.every((oi) => {
            const nextRaw = nextVocalOrChorusIndex(usable[oi].i);
            return targetGroup.some((gUi) => usable[gUi].i === nextRaw);
          }),
      );
    let merged = true;
    while (merged) {
      merged = false;
      const medChorusLines = medianNumber(
        chorusPositions.map((pos) => sections[pos]?.lines.length ?? 0),
      );
      for (const [root, group] of repeats) {
        if (chorusRoots.has(root)) continue;
        if (groupPinnedRole.has(root) && groupPinnedRole.get(root) !== 'chorus') continue;
        if (countDistinctVisits(group, usable) < 2) continue;
        const medGroupLines = medianNumber(group.map((i) => usable[i].s.lines.length));
        if (medGroupLines < 4 || medGroupLines < medChorusLines * 0.75) continue;

        const beforeAll = group.every((i) => isBeforeChorus(usable[i].i));
        if (beforeAll) {
          const hasConsecutiveDoubling = group.some((i) => {
            const prevRaw = prevVocalOrChorusIndex(usable[i].i);
            if (prevRaw < 0 || !chorusPositions.includes(prevRaw)) return false;
            const prevPrevRaw = prevVocalOrChorusIndex(prevRaw);
            return prevPrevRaw >= 0 && group.some((gUi) => usable[gUi].i === prevPrevRaw);
          });
          if (hasConsecutiveDoubling && isPrecededByRepeatedGroup(group, root)) {
            chorusRoots.add(root);
            chorusPositions = [
              ...new Set([...chorusPositions, ...group.map((i) => usable[i].i)]),
            ].sort((a, b) => a - b);
            merged = true;
            continue;
          }
        }

        // Symmetric partner recovery when the first half of a doubled chorus (C_a) was
        // elected (e.g. via a confirmed Pre-chorus anchor) or pinned as Chorus: keep the
        // unpinned second half (C_b) as Chorus too.
        const afterAll = group.every((i) => isAfterChorus(usable[i].i));
        if (afterAll) {
          const chorusUis = usable
            .map((_, ui) => ui)
            .filter((ui) => chorusPositions.includes(usable[ui].i));
          const hasConsecutiveDoubling = group.some((i) => {
            const nextRaw = nextVocalOrChorusIndex(usable[i].i);
            if (nextRaw < 0 || !chorusPositions.includes(nextRaw)) return false;
            const nextNextRaw = nextVocalOrChorusIndex(nextRaw);
            return nextNextRaw >= 0 && group.some((gUi) => usable[gUi].i === nextNextRaw);
          });
          if (hasConsecutiveDoubling && isPrecededByRepeatedGroup(chorusUis, -1)) {
            chorusRoots.add(root);
            chorusPositions = [
              ...new Set([...chorusPositions, ...group.map((i) => usable[i].i)]),
            ].sort((a, b) => a - b);
            merged = true;
          }
        }
      }
    }
  }

  const groupAutoRole = new Map<number, 'chorus' | 'pre-chorus' | 'post-chorus' | null>();
  if (chorusPositions.length) {
    const minChorus = Math.min(...chorusPositions);
    const maxChorus = Math.max(...chorusPositions);
    for (const [root, group] of repeats) {
      if (groupPinnedRole.has(root)) continue;
      if (chorusRoots.has(root)) {
        groupAutoRole.set(root, 'chorus');
        continue;
      }
      // A pair of adjacent repeated stanzas in a single spot (e.g. a doubled
      // stanza inside a bridge) is not a song-wide chorus or hook.
      if (countDistinctVisits(group, usable) < 2 && group.length <= 2) {
        groupAutoRole.set(root, null);
        continue;
      }
      const runStarts = group.filter((i, idx) => idx === 0 || i > group[idx - 1] + 1);
      const runEnds = group.filter((i, idx) => idx === group.length - 1 || group[idx + 1] > i + 1);
      const beforeAll = runEnds.every((i) => isBeforeChorus(usable[i].i));
      const afterAll = runStarts.every((i) => isAfterChorus(usable[i].i));
      const beforeCount = runEnds.filter((i) => isBeforeChorus(usable[i].i)).length;
      const afterCount = runStarts.filter((i) => isAfterChorus(usable[i].i)).length;
      const beforeMostly =
        recalculate &&
        beforeCount > 0 &&
        afterCount === 0 &&
        runEnds.every((i) => isBeforeChorus(usable[i].i) || usable[i].i < minChorus);
      const afterMostly =
        recalculate &&
        afterCount > 0 &&
        beforeCount === 0 &&
        runStarts.every((i) => isAfterChorus(usable[i].i) || usable[i].i > maxChorus);
      if (beforeAll || beforeMostly) groupAutoRole.set(root, 'pre-chorus');
      else if (afterAll || afterMostly) groupAutoRole.set(root, 'post-chorus');
      else if (recalculate && hasPinnedChorus) groupAutoRole.set(root, null);
      else groupAutoRole.set(root, 'chorus');
    }

    // Resolve chains like R1 -> Pre -> Chorus (e.g. a 2-stanza chorus preceded by a
    // pre-chorus): never produce Chorus -> Pre-chorus -> Chorus. Promote Pre into Chorus
    // and label R1 as Pre-chorus when Pre is chorus-sized; respect any explicit pins.
    if (chorusPositions.length) {
      const preRoots = [...groupAutoRole.entries()]
        .filter(([root, role]) => role === 'pre-chorus' && !groupPinnedRole.has(root))
        .map(([root]) => root);
      const prePosSet = new Set(
        preRoots.flatMap((r) => (groups.get(r) ?? []).map((ui) => usable[ui].i)),
      );
      const medChorusLines = medianNumber(
        chorusPositions.map((pos) => sections[pos]?.lines.length ?? 0),
      );
      for (const [root, group] of repeats) {
        if (chorusRoots.has(root)) continue;
        if (groupPinnedRole.has(root) && groupPinnedRole.get(root) !== 'pre-chorus') continue;
        if (!groupPinnedRole.has(root) && groupAutoRole.get(root) !== 'chorus') continue;
        const precedesPreAll = group.every((i) => {
          const next = nextVocalOrChorusIndex(usable[i].i);
          return prePosSet.has(usable[i].i + 1) || (next >= 0 && prePosSet.has(next));
        });
        if (!precedesPreAll) continue;
        const followedPreRoots = new Set<number>();
        for (const ui of group) {
          const next = nextVocalOrChorusIndex(usable[ui].i);
          const nextUi = usable.findIndex((v) => v.i === next);
          if (nextUi >= 0 && preRoots.includes(find(nextUi))) followedPreRoots.add(find(nextUi));
        }
        let promoted = false;
        for (const preRoot of followedPreRoots) {
          const preMembers = groups.get(preRoot) ?? [];
          const medPreLines = medianNumber(preMembers.map((ui) => usable[ui].s.lines.length));
          if (medPreLines >= medChorusLines * 0.7) {
            chorusRoots.add(preRoot);
            groupAutoRole.set(preRoot, 'chorus');
            chorusPositions = [
              ...new Set([...chorusPositions, ...preMembers.map((ui) => usable[ui].i)]),
            ].sort((a, b) => a - b);
            promoted = true;
          }
        }
        if (promoted && !groupPinnedRole.has(root)) {
          groupAutoRole.set(root, 'pre-chorus');
        }
      }
    }
  }

  // Detect a short/partial opening chorus tease (e.g. a 1-3 line excerpt of the chorus
  // sung as an intro before Verse 1) so it is labelled Intro rather than Chorus 1.
  let openingChorusIsIntro = false;
  if (
    usable.length >= 4 &&
    !usable[0].s.locked &&
    !groupPinnedRole.has(find(0)) &&
    (chorusRoots.has(find(0)) || groupAutoRole.get(find(0)) === 'chorus')
  ) {
    const firstRaw = usable[0].i;
    const firstSec = usable[0].s;
    const isChorusLikeUi = (ui: number) =>
      chorusRoots.has(find(ui)) || groupAutoRole.get(find(ui)) === 'chorus';
    const laterChorusUis = usable.map((_, ui) => ui).filter((ui) => ui > 0 && isChorusLikeUi(ui));
    const nextUiRole = usable.length > 1 ? groupAutoRole.get(find(1)) : undefined;
    const followedByHook =
      usable.length > 1 &&
      (chorusRoots.has(find(1)) || nextUiRole === 'post-chorus' || nextUiRole === 'chorus');
    if (
      (recalculate || firstSec.role === 'unknown') &&
      !followedByHook &&
      countDistinctVisits(laterChorusUis, usable) >= 2
    ) {
      // Group consecutive later chorus stanzas into full chorus visits so a 4L intro tease
      // is compared against a full 12L multi-stanza chorus (not just one half).
      const visitLines: number[] = [];
      const visitDurs: number[] = [];
      let vIdx = 0;
      while (vIdx < laterChorusUis.length) {
        let end = vIdx;
        while (
          end + 1 < laterChorusUis.length &&
          laterChorusUis[end + 1] === laterChorusUis[end] + 1
        ) {
          end++;
        }
        let linesSum = 0;
        for (let k = vIdx; k <= end; k++) linesSum += usable[laterChorusUis[k]].s.lines.length;
        visitLines.push(linesSum);
        const t0 = usable[laterChorusUis[vIdx]].s.lines[0]?.time;
        const t1 = usable[laterChorusUis[end]].s.lines.at(-1)?.time;
        if (t0 != null && t1 != null && t1 > t0) visitDurs.push(t1 - t0);
        vIdx = end + 1;
      }
      const medLaterLines = medianNumber(visitLines);
      const dur0 = vocalSpanSeconds(firstSec);
      const medLaterDur = medianNumber(visitDurs);
      const shorterLines = firstSec.lines.length <= medLaterLines * 0.65 && medLaterLines >= 4;
      const shorterDur = dur0 > 0 && medLaterDur > 0 && dur0 <= medLaterDur * 0.55;
      if (shorterLines || shorterDur) {
        openingChorusIsIntro = true;
        chorusPositions = chorusPositions.filter((pos) => pos !== firstRaw);
      }
    }
  }

  const hookPositions = [...chorusPositions];
  if (chorusPositions.length) {
    for (const [root, autoRole] of groupAutoRole) {
      if (autoRole === 'pre-chorus' || autoRole === 'post-chorus') {
        for (const ui of groups.get(root) ?? []) hookPositions.push(usable[ui].i);
      }
    }
    if (recalculate) hookPositions.push(...pinnedPrePositions, ...pinnedPostPositions);
  }
  const lastHookPosition = hookPositions.length ? Math.max(...hookPositions) : -1;
  const lastHookUsable = usable.findIndex((v) => v.i === lastHookPosition);
  const trailingUsable =
    lastHookPosition >= 0 ? usable.filter(({ i }) => i > lastHookPosition) : [];
  // When the last detected hook occurs early/mid-song (leaving many trailing sections),
  // only the final section should be an outro rather than labelling half the song Outro.
  const trailingIsMidSong =
    trailingUsable.length > 1 &&
    (recalculate || (lastHookUsable >= 0 && lastHookUsable < usable.length * 0.72));

  // Group chorus positions into distinct non-adjacent chorus visits (collapsing doubled
  // or multi-stanza choruses) for reliable Bridge vs Verse positioning.
  const chorusUsableIndices = usable
    .map((v, ui) => ({ ui, raw: v.i }))
    .filter(({ raw }) => chorusPositions.includes(raw))
    .map(({ ui }) => ui);
  const chorusVisits: { startUi: number; endUi: number; startRaw: number; endRaw: number }[] = [];
  for (const ui of chorusUsableIndices) {
    const prevVisit = chorusVisits.at(-1);
    if (prevVisit && ui <= prevVisit.endUi + 1) {
      prevVisit.endUi = ui;
      prevVisit.endRaw = usable[ui].i;
    } else {
      chorusVisits.push({ startUi: ui, endUi: ui, startRaw: usable[ui].i, endRaw: usable[ui].i });
    }
  }

  const isHookUsable = (ui: number): boolean => {
    if (openingChorusIsIntro && ui === 0) return false;
    const r = find(ui);
    if (chorusRoots.has(r)) return true;
    const pr = resolvePinnedRoleForUsable(ui);
    if (pr === 'chorus' || pr === 'pre-chorus' || pr === 'post-chorus') return true;
    const ar = groupAutoRole.get(r);
    return ar === 'chorus' || ar === 'pre-chorus' || ar === 'post-chorus';
  };
  const isPreChorusUsable = (ui: number): boolean => {
    const pr = resolvePinnedRoleForUsable(ui);
    if (pr !== undefined) return pr === 'pre-chorus';
    return groupAutoRole.get(find(ui)) === 'pre-chorus';
  };
  const songHasPreChorus = usable.some((_, ui) => isPreChorusUsable(ui));
  const songHasTiming = usable.some(({ s }) => s.lines.some((l) => l.time !== null));

  // Measure median non-hook section line count (excluding ui=0) for short vocal intro spotting.
  const nonHookLaterLineCounts = usable
    .slice(1)
    .filter((_, offset) => !isHookUsable(offset + 1))
    .map(({ s }) => s.lines.length);
  const medianLaterVerseLines =
    nonHookLaterLineCounts.length >= 2 ? medianNumber(nonHookLaterLineCounts) : 0;

  const counter = new Map<Role, number>();
  return sections.map((section, index) => {
    const ui = usable.findIndex((v) => v.i === index);
    const root = ui < 0 ? -1 : find(ui);
    const group = ui < 0 ? [] : (groups.get(root) ?? []);
    const repeated = group.length > 1;
    let role = section.role;
    let confidence: Section['confidence'] =
      section.provenance === 'source-heading' ? 'high' : 'low';
    let evidence = section.evidence;
    const family = repeated ? `repeat-${root}` : null;
    const canAssign = !section.locked && ui >= 0 && (recalculate || role === 'unknown');

    if (canAssign) {
      const pinnedGroupRole = resolvePinnedRoleForUsable(ui);
      if (pinnedGroupRole !== undefined) {
        role = pinnedGroupRole;
        confidence = role === 'unknown' ? 'low' : 'medium';
        evidence = 'Matched to a similar section you labelled.';
      } else {
        if (recalculate) role = 'unknown';
        const autoGroup = repeated ? groupAutoRole.get(root) : undefined;
        if (openingChorusIsIntro && ui === 0) {
          role = 'intro';
          confidence = 'low';
          evidence =
            'Short opening passage echoes the chorus hook before the first verse; confirm whether this is an intro.';
        } else if (repeated && chorusRoots.has(root)) {
          role = 'chorus';
          confidence = 'medium';
          evidence = `Similar passage appears ${group.length} times. Compare differences before accepting the Chorus label.`;
        } else if (repeated && autoGroup) {
          role = autoGroup;
          confidence = autoGroup === 'pre-chorus' ? 'medium' : 'low';
          evidence =
            autoGroup === 'pre-chorus'
              ? 'This passage repeats directly before separate chorus candidates.'
              : autoGroup === 'post-chorus'
                ? 'This passage repeats directly after chorus sections.'
                : 'This shorter passage repeats; its musical role needs review.';
        } else if (
          ui === 0 &&
          !repeated &&
          section.lines.length <= 2 &&
          medianLaterVerseLines >= 4 &&
          usable.length >= 3
        ) {
          role = 'intro';
          confidence = 'low';
          evidence =
            'Short opening vocal passage before longer verses; confirm whether this is an intro.';
        } else if (
          chorusPositions.length &&
          (index < lastHookPosition || (trailingIsMidSong && index !== trailingUsable.at(-1)!.i))
        ) {
          const precedingVisits = chorusVisits.filter((v) => v.endRaw < index).length;
          const secondVisitStart = chorusVisits[1]?.startRaw ?? -1;
          const earlyVerses = usable.filter(({ s, i }, j) => {
            if (i >= secondVisitStart) return false;
            if (openingChorusIsIntro && j === 0) return false;
            const r = find(j);
            if (recalculate) {
              if (s.locked) return s.role === 'unknown' || s.role === 'verse';
              const pr = resolvePinnedRoleForUsable(j);
              if (pr !== undefined) return pr === 'unknown' || pr === 'verse';
              return groups.get(r)?.length === 1;
            }
            return (
              !isHookUsable(j) &&
              (groups.get(r)?.length === 1 || groupAutoRole.get(r) === null) &&
              (s.role === 'unknown' || s.role === 'verse')
            );
          });
          const shorterContrast =
            earlyVerses.length >= 2 &&
            earlyVerses.every(({ s }) => s.lines.length > section.lines.length * 1.4);

          // Check whether this section lies in the final non-hook gap immediately before
          // the last chorus visit, after at least 2 distinct chorus visits and 2 distinct
          // earlier verse blocks (classic V1-C1-V2-C2-Bridge-C3 form).
          let structuralBridge = false;
          if (chorusVisits.length >= 3 && precedingVisits >= 2) {
            const lastVisit = chorusVisits.at(-1)!;
            const prevVisit = chorusVisits.at(-2)!;
            if (ui > prevVisit.endUi && ui < lastVisit.startUi) {
              const earlierBlocks: { lines: number; stanzas: number }[] = [];
              const collectBlock = (fromUi: number, toUi: number) => {
                let total = 0;
                let count = 0;
                for (let k = fromUi; k < toUi; k++) {
                  if (openingChorusIsIntro && k === 0) continue;
                  if (!isHookUsable(k)) {
                    total += usable[k].s.lines.length;
                    count++;
                  }
                }
                if (total > 0) earlierBlocks.push({ lines: total, stanzas: count });
              };
              collectBlock(0, chorusVisits[0].startUi);
              for (let v = 0; v < chorusVisits.length - 2; v++) {
                collectBlock(chorusVisits[v].endUi + 1, chorusVisits[v + 1].startUi);
              }
              if (earlierBlocks.length >= 2) {
                const gapHasPre = usable
                  .slice(prevVisit.endUi + 1, lastVisit.startUi)
                  .some((_, offset) => isPreChorusUsable(prevVisit.endUi + 1 + offset));
                let gapLines = 0;
                let gapStanzas = 0;
                for (let k = prevVisit.endUi + 1; k < lastVisit.startUi; k++) {
                  if (!isHookUsable(k)) {
                    gapLines += usable[k].s.lines.length;
                    gapStanzas++;
                  }
                }
                const meanBlockLines =
                  earlierBlocks.reduce((a, b) => a + b.lines, 0) / earlierBlocks.length;
                // Multi-stanza long rap/story verses (e.g. V1=16L, V2=16L, V3=16L) keep the
                // same stanza & line footprint as earlier verses and stay Verse 3.
                const matchesLongVerseBlock = gapLines >= 12 && gapLines >= meanBlockLines * 0.85;
                const matchesMultiStanzaVerse =
                  gapStanzas >= 2 &&
                  earlierBlocks.every((b) => b.stanzas >= 2 && b.stanzas === gapStanzas) &&
                  gapLines >= meanBlockLines * 0.85;
                // A long instrumental/solo gap (>= 15s) right before a verse-sized section
                // typically serves as the song's bridge/solo, followed by Verse 3.
                const prevEndTime = usable[prevVisit.endUi].s.lines.at(-1)?.time;
                const gapStartTime = usable[prevVisit.endUi + 1]?.s.lines[0]?.time;
                const afterLongSolo =
                  prevEndTime != null &&
                  gapStartTime != null &&
                  gapStartTime - prevEndTime >= 15 &&
                  gapLines >= meanBlockLines * 0.8;
                if (songHasPreChorus && !gapHasPre && !matchesLongVerseBlock) {
                  structuralBridge = true;
                } else if (
                  songHasTiming &&
                  !gapHasPre &&
                  !matchesLongVerseBlock &&
                  !matchesMultiStanzaVerse &&
                  !afterLongSolo &&
                  gapLines <= meanBlockLines * 1.15
                ) {
                  structuralBridge = true;
                }
              }
            }
          }

          role = precedingVisits >= 2 && (shorterContrast || structuralBridge) ? 'bridge' : 'verse';
          confidence = 'low';
          evidence =
            role === 'bridge'
              ? shorterContrast
                ? 'Late passage is shorter than at least two earlier verse candidates. This may be a bridge or another verse; listen to confirm.'
                : 'Contrasting passage between the second and final chorus; likely a bridge. Listen to confirm.'
              : 'Different lyrics in a position between or before recurring passages; likely a verse.';
        } else if (chorusPositions.length && index > lastHookPosition) {
          role = 'outro';
          confidence = 'low';
          evidence = 'Closing passage after the final chorus; confirm whether it is an outro.';
        } else if (!chorusPositions.length) {
          confidence = 'low';
          evidence =
            bookendOnly && repeated
              ? 'The opening passage returns at the end. This could be a returning verse or chorus; choose its musical role.'
              : 'No strong repeated chorus found. Keep a neutral label or name this section yourself.';
        }
      }
    }
    const n = (counter.get(role) ?? 0) + 1;
    counter.set(role, n);
    const numbered = ['verse', 'chorus', 'pre-chorus', 'post-chorus'].includes(role);
    const name =
      section.locked || (!recalculate && section.provenance === 'source-heading')
        ? section.name
        : role === 'unknown'
          ? recalculate
            ? `Section ${n}`
            : section.name
          : `${roleLabel(role)}${numbered ? ` ${n}` : ''}`;
    return { sectionId: section.id, role, name, confidence, evidence, family };
  });
}

/**
 * Treat an optional newly edited section and all existing user locks as fixed anchors,
 * rerun `suggestSectionRoles` around them, and update only automatic labels.
 * Boundaries, bars, notes, lyrics, cues, and highlights stay untouched.
 */
export function recalculateSectionRoles(
  sections: Section[],
  anchorSectionId?: string,
  options = DEFAULT_ANALYSIS_OPTIONS,
): RecalculateResult {
  if (anchorSectionId !== undefined) {
    const anchor = sections.find((section) => section.id === anchorSectionId);
    if (!anchor || anchor.candidate || anchor.cue) return { updatedIds: [], changes: [] };
    anchor.locked = true;
    if (NON_PROPAGATING_ROLES.has(anchor.role)) return { updatedIds: [], changes: [] };
    if (anchor.lines.length === 0 && anchor.role !== 'chorus') {
      return { updatedIds: [], changes: [] };
    }
  }

  let suggestions: RoleSuggestion[];
  try {
    suggestions = suggestSectionRoles(sections, options, {
      recalculate: true,
      anchorSectionId,
    });
  } catch {
    return { updatedIds: [], changes: [] };
  }

  const updatedIds: string[] = [];
  const changes: RecalculateResult['changes'] = [];
  for (let i = 0; i < sections.length; i++) {
    const section = sections[i];
    const suggestion = suggestions[i];
    if (
      !suggestion ||
      section.id === anchorSectionId ||
      section.locked ||
      section.candidate ||
      section.cue ||
      section.lines.length === 0
    ) {
      continue;
    }
    if (suggestion.role === section.role) continue;
    changes.push({ sectionId: section.id, from: section.role, to: suggestion.role });
    updatedIds.push(section.id);
    if (section.titleMode === undefined && hasAutomaticSectionTitle(section)) {
      section.titleMode = 'auto';
    }
    section.role = suggestion.role;
    if (section.titleMode === 'auto') {
      section.name = suggestion.name;
    }
    section.confidence = suggestion.confidence;
    section.evidence = suggestion.evidence;
    section.family = suggestion.family;
  }

  return { updatedIds, changes };
}

type RepeatBoundaries = {
  boundaries: Set<number>;
  spans: [number, number][];
  completions: Map<number, { length: number; suffix: number }>;
  fallback: boolean;
};
function repeatBoundaries(lines: LyricLine[], options: AnalysisOptions): RepeatBoundaries {
  const bounds = new Set<number>();
  const completions: RepeatBoundaries['completions'] = new Map();
  const abstain = (fallback = false): RepeatBoundaries => ({
    boundaries: new Set(),
    spans: [],
    completions: new Map(),
    fallback,
  });
  const normalized = lines.map((line) => normalizeLine(line.text));
  // A periodic whole song provides no contrast from which to infer musical roles.
  for (let period = 1; period <= Math.min(24, Math.floor(lines.length / 2)); period++)
    if (
      lines.length % period === 0 &&
      normalized.every((line, i) => line === normalized[i % period])
    )
      return abstain();
  const cache = Array.from({ length: lines.length }, () => new Float64Array(lines.length).fill(-1));
  const similarity = (a: number, b: number) => {
    if (cache[a][b] < 0) cache[a][b] = cache[b][a] = tokenSimilarity(normalized[a], normalized[b]);
    return cache[a][b];
  };
  const families = new Map<string, { n: number; anchor: number; starts: Set<number> }>();
  let occurrenceLinks = 0;
  for (let i = 0; i < lines.length - 3; i++) {
    // Generic one-word hooks do not establish a multi-line passage boundary.
    if (normalized[i].split(' ').length < 3) continue;
    for (let j = i + 2; j < lines.length - 1; j++) {
      if (similarity(i, j) < options.boundaryAnchorSimilarity) continue;
      let n = 0;
      while (
        n < 24 &&
        i + n < j &&
        j + n < lines.length &&
        similarity(i + n, j + n) >= options.boundaryLineSimilarity
      )
        n++;
      if (n < 2) continue;
      // Keep prefixes too: a pre-chorus may always precede a more frequent chorus.
      // Exact anchor keys avoid chaining unrelated near-matches into one family.
      for (let length = 2; length <= n; length++) {
        const key = `${normalized[i]}\0${length}`;
        const family = families.get(key);
        if (family) {
          for (const start of [i, j]) {
            let matches = true;
            for (let k = 0; k < length; k++)
              if (similarity(family.anchor + k, start + k) < options.boundaryLineSimilarity) {
                matches = false;
                break;
              }
            if (matches && !family.starts.has(start)) {
              family.starts.add(start);
              occurrenceLinks++;
            }
          }
        } else {
          families.set(key, { n: length, anchor: i, starts: new Set([i, j]) });
          occurrenceLinks += 2;
        }
        if (families.size > 4096 || occurrenceLinks > 32_000) return abstain(true);
      }
    }
  }
  const candidates = [...families.values()].map(({ n: coreLength, starts }) => {
    let n = coreLength;
    const occurrences: number[] = [];
    for (const start of [...starts].sort((a, b) => a - b))
      if (!occurrences.length || start >= occurrences.at(-1)! + n) occurrences.push(start);
    // A recurring core may have a rewritten last line. Only extend when the
    // opening passage, every intervening gap and the song ending agree on its size.
    const suffix = lines.length - (occurrences.at(-1)! + n);
    if (
      options.completeRepeatedEndings &&
      occurrences.length >= 3 &&
      occurrences[0] > 0 &&
      suffix > 0 &&
      suffix <= Math.min(4, n) &&
      occurrences
        .slice(1)
        .every((start, i) => start - occurrences[i] - n === occurrences[0] + suffix)
    )
      n += suffix;
    return { n, coreLength, occurrences, score: n * occurrences.length };
  });
  candidates.sort(
    (a, b) =>
      b.score - a.score ||
      b.occurrences.length - a.occurrences.length ||
      b.n - a.n ||
      a.occurrences[0] - b.occurrences[0],
  );
  const spans: [number, number][] = [];
  for (const { n, coreLength, occurrences } of candidates) {
    const usable = occurrences.filter(
      (start) => !spans.some(([x, y]) => start < y && start + n > x),
    );
    if (usable.length < 2) continue;
    for (const start of usable) {
      bounds.add(start);
      bounds.add(start + n);
      spans.push([start, start + n]);
      if (n > coreLength) completions.set(start, { length: n, suffix: n - coreLength });
    }
    // The role engine accepts at most 200 passages. Dense uncertain cuts abstain.
    if (bounds.size > 201) return abstain(true);
  }
  return { boundaries: bounds, spans, completions, fallback: false };
}

export function analyzeStructure(
  source: LyricSource,
  configuration: Partial<AnalysisOptions> = {},
): Section[] {
  const options = parseAnalysisOptions(configuration);
  const hints = timingHints(source, options);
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
  const unformatted = boundaries.size <= 2;
  const repeats = unformatted
    ? repeatBoundaries(lines, options)
    : {
        boundaries: new Set<number>(),
        spans: [] as [number, number][],
        completions: new Map(),
        fallback: false,
      };
  for (const boundary of repeats.boundaries) boundaries.add(boundary);
  // In unformatted timed LRC (no stanza breaks or explicit headings), empty LRC timing
  // cues and clear inter-line pauses mark musical section boundaries between unique blocks
  // without splitting inside an already-matched repeated passage.
  if (
    unformatted &&
    !source.markers.length &&
    lines.length >= 4 &&
    !source.warnings.some((warning) => /invalid LRC|timing order/i.test(warning)) &&
    lines.every((line) => line.time !== null && Number.isFinite(line.time))
  ) {
    const times = lines.map((line) => line.time!);
    const monotonic = times.every((t, i) => i === 0 || t >= times[i - 1]);
    if (monotonic) {
      const insideRepeat = (idx: number) =>
        repeats.spans.some(([start, end]) => idx > start && idx < end);
      const positiveGaps = times
        .slice(1)
        .map((t, i) => t - times[i])
        .filter((g) => g > 0)
        .sort((a, b) => a - b);
      const cadence = positiveGaps[Math.floor((positiveGaps.length - 1) / 2)] ?? 0;
      const pauseThreshold = Math.max(8, cadence * 2.5);
      const emptyTimes = source.timing?.emptyTimes ?? [];
      const cueIndices = new Set<number>();
      for (const et of emptyTimes) {
        const idx = times.findIndex((t) => t > et);
        if (idx > 0 && times[idx - 1] < et) cueIndices.add(idx);
      }
      // Karaoke LRC files often emit a blank clearing timestamp after almost every line.
      // Ignore empty cues when they mark > 40% of line transitions, and otherwise require
      // a genuine musical pause after the cue before cutting.
      const timingCuts = new Set<number>();
      const denseClearingCues = cueIndices.size > (lines.length - 1) * 0.4;
      if (!denseClearingCues && cadence > 0) {
        const minCueGap = Math.max(4.5, cadence * 1.6);
        const minPostCueSilence = Math.max(1.5, cadence * 0.5);
        for (const et of emptyTimes) {
          const idx = times.findIndex((t) => t > et);
          if (
            idx > 0 &&
            times[idx - 1] < et &&
            !insideRepeat(idx) &&
            times[idx] - times[idx - 1] >= minCueGap &&
            times[idx] - et >= minPostCueSilence
          ) {
            timingCuts.add(idx);
          }
        }
      }
      if (cadence > 0) {
        for (let i = 1; i < times.length; i++) {
          if (times[i] - times[i - 1] >= pauseThreshold && !insideRepeat(i)) {
            timingCuts.add(i);
          }
        }
      }
      // Keep timing cuts within suggestSectionRoles's 200-section cap and skip them
      // when periodic pauses (e.g. evenly spaced couplets or triplets) would shred the
      // song into short (< 4-line) fragments.
      const newCuts = [...timingCuts].filter((cut) => !boundaries.has(cut));
      const combined = new Set([...boundaries, ...newCuts]);
      if (newCuts.length > 0 && combined.size <= 201) {
        const sortedCombined = [...combined].sort((a, b) => a - b);
        const segLens: number[] = [];
        for (let k = 1; k < sortedCombined.length; k++) {
          segLens.push(sortedCombined[k] - sortedCombined[k - 1]);
        }
        const overFragmented = newCuts.length >= 4 && medianNumber(segLens) < 4;
        if (!overFragmented) {
          for (const cut of newCuts) boundaries.add(cut);
        }
      }
    }
  }
  if (!source.markers.length) for (const hint of hints) boundaries.add(hint.at);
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
    const firstLine = section.lines.find((line) => line.text.trim());
    if (firstLine) section.cueIds = [firstLine.id];
    section.boundaryConfidence = marker ? 'high' : 'medium';
    if (marker)
      Object.assign(section, {
        provenance: 'source-heading',
        confidence: 'high',
        evidence: 'Explicit heading supplied with these lyrics; check the selected recording.',
      });
    sections.push(section);
  }
  const suggestions = suggestSectionRoles(sections, options);
  const inferred: Section[] = sections.map((section, i) => ({
    ...section,
    ...suggestionFields(suggestions[i]),
    provenance:
      section.provenance === 'source-heading'
        ? ('source-heading' as const)
        : ('lyric-repeat' as const),
  }));
  for (const section of inferred) {
    const start = lines.findIndex((line) => line.id === section.lines[0]?.id);
    const completion = repeats.completions.get(start);
    if (completion && section.lines.length === completion.length) {
      section.boundaryConfidence = 'low';
      section.confidence = 'low';
      section.evidence += ` The last ${completion.suffix} lyric line(s) were extrapolated from equal block spacing and the song ending, not matched repetition. They could belong to the next verse or a closing tag; review this cut.`;
    } else if (repeats.fallback)
      section.evidence =
        'Too many competing repeat patterns to choose reliable cuts within the analysis budget. Kept the lyrics together; use stanza breaks, headings or manual slicing.';
  }
  for (const hint of hints) {
    // Source headings already explain these passages; do not duplicate them.
    const position = inferred.findIndex((s) => s.lines[0]?.id === lines[hint.at]?.id);
    if (hint.at !== lines.length && position < 0) continue;
    if (hint.role !== 'instrumental' && inferred.some((s) => s.role === hint.role)) continue;
    const previous = hint.at === lines.length ? inferred.at(-1) : inferred[position - 1];
    if (
      previous?.role === hint.role ||
      (hint.role === 'instrumental' && previous && !previous.lines.length)
    )
      continue;
    const candidate = {
      ...newSection(`${roleLabel(hint.role)}?`, hint.role),
      candidate: true,
      provenance: 'lyric-timing' as const,
      evidence: hint.evidence,
    };
    if (hint.at === lines.length) inferred.push(candidate);
    else inferred.splice(Math.max(0, position), 0, candidate);
  }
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
