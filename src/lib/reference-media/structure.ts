import type { Role } from '../model-core';
import type {
  AudioSection,
  DrumCue,
  DrumDensity,
  EnergyChange,
  LyricHint,
  SilenceResult,
  SpectralFrames,
  TempoResult,
} from './analysis';
import { decibels } from './analysis';

/*
 * Structural section segmentation, repeated-section clustering, role inference, and drummer cues
 * (lifts, drops, stops, fills). Operates on compact bar-synchronous (or 2-second) descriptors so a
 * full 4-minute song segments in a few milliseconds inside the Web Worker.
 */

type BarUnit = {
  start: number;
  end: number;
  bars: number;
  chroma: Float32Array; // 12-bin L2-normalized
  timbre: Float32Array; // 12-bin DCT (coeffs 1..12), L2-normalized
  energyDb: number;
  lowEnergy: number;
  midEnergy: number;
  highEnergy: number;
  onsetDensity: number;
};

/** Precompute 12×24 DCT-II cosine matrix once (rows 1..12 skip DC brightness). */
const DCT_MATRIX = (() => {
  const mat = new Float32Array(12 * 24);
  for (let k = 1; k <= 12; k++) {
    for (let n = 0; n < 24; n++) {
      mat[(k - 1) * 24 + n] = Math.cos((Math.PI * k * (n + 0.5)) / 24);
    }
  }
  return mat;
})();

function cosineSim(a: Float32Array, b: Float32Array) {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return Math.max(0, Math.min(1, dot));
}

function l2Normalize(vec: Float32Array) {
  let sum = 0;
  for (let i = 0; i < vec.length; i++) sum += vec[i] * vec[i];
  const norm = Math.sqrt(sum);
  if (norm > 1e-8) for (let i = 0; i < vec.length; i++) vec[i] /= norm;
  return vec;
}

/** Group the recording into bar-aligned units (or 2-second units when no beat grid is found). */
function buildUnits(
  spectral: SpectralFrames,
  silence: SilenceResult,
  tempo: TempoResult | null,
): BarUnit[] {
  const spans: { start: number; end: number; bars: number }[] = [];
  const beats = tempo?.beats;
  const meter = tempo?.meter?.meter;
  const beatsPerBar = meter === '3/4' ? 3 : meter === '6/8' ? 2 : 4;
  const startBeat = tempo?.downbeatIndex ?? 0;

  if (beats && beats.length >= startBeat + beatsPerBar * 4) {
    for (let i = startBeat; i + beatsPerBar < beats.length; i += beatsPerBar) {
      spans.push({ start: beats[i], end: beats[i + beatsPerBar], bars: 1 });
    }
    const lastEnd = spans.at(-1)?.end ?? silence.start;
    if (silence.end - lastEnd > 0.6) {
      const approxBar = tempo ? (60 * beatsPerBar) / tempo.bpm : 2;
      const tailBars = Math.max(1, Math.round((silence.end - lastEnd) / approxBar));
      spans.push({ start: lastEnd, end: silence.end, bars: tailBars });
    }
  } else {
    const step = 2;
    for (let t = silence.start; t + 1 < silence.end; t += step) {
      spans.push({ start: t, end: Math.min(silence.end, t + step), bars: 0 });
    }
  }

  const {
    frames,
    perSecond,
    coarseFrames,
    coarsePerSecond,
    chroma: coarseChroma,
    bands: coarseBands,
    lowEnergy,
    midEnergy,
    highEnergy,
    strength,
  } = spectral;
  const avgBand = new Float32Array(24);

  return spans.map(({ start, end, bars }) => {
    const cFrom = Math.max(0, Math.min(coarseFrames - 1, Math.floor(start * coarsePerSecond)));
    const cTo = Math.max(cFrom + 1, Math.min(coarseFrames, Math.ceil(end * coarsePerSecond)));
    const chroma = new Float32Array(12);
    avgBand.fill(0);
    const cCount = Math.max(1, cTo - cFrom);
    for (let c = cFrom; c < cTo; c++) {
      const cOff = c * 12;
      for (let p = 0; p < 12; p++) chroma[p] += coarseChroma[cOff + p];
      const bOff = c * 24;
      for (let b = 0; b < 24; b++) avgBand[b] += coarseBands[bOff + b];
    }
    for (let b = 0; b < 24; b++) avgBand[b] /= cCount;
    l2Normalize(chroma);

    const timbre = new Float32Array(12);
    for (let k = 0; k < 12; k++) {
      let sum = 0;
      const row = k * 24;
      for (let n = 0; n < 24; n++) sum += DCT_MATRIX[row + n] * avgBand[n];
      timbre[k] = sum;
    }
    l2Normalize(timbre);

    const fFrom = Math.max(0, Math.min(frames - 1, Math.floor(start * perSecond)));
    const fTo = Math.max(fFrom + 1, Math.min(frames, Math.ceil(end * perSecond)));
    const fCount = Math.max(1, fTo - fFrom);
    let eLow = 0;
    let eMid = 0;
    let eHigh = 0;
    let onsetSum = 0;
    for (let f = fFrom; f < fTo; f++) {
      eLow += lowEnergy[f];
      eMid += midEnergy[f];
      eHigh += highEnergy[f];
      onsetSum += strength[f];
    }
    eLow /= fCount;
    eMid /= fCount;
    eHigh /= fCount;
    const totalPower = eLow + eMid + eHigh;
    const durationSec = Math.max(0.1, end - start);

    return {
      start,
      end,
      bars,
      chroma,
      timbre,
      energyDb: Math.max(-60, decibels(totalPower)),
      lowEnergy: eLow,
      midEnergy: eMid,
      highEnergy: eHigh,
      onsetDensity: onsetSum / durationSec,
    };
  });
}

/** Gaussian-tapered Foote checkerboard novelty along the diagonal of an N×N similarity matrix. */
function checkerboardNovelty(ssm: Float32Array, n: number, halfWidth: number) {
  const out = new Float32Array(n);
  if (n < halfWidth * 2 + 1) return out;
  const size = halfWidth * 2;
  const kernel = new Float32Array(size * size);
  const sigma = halfWidth * 0.6;
  let weightSum = 0;
  for (let r = 0; r < size; r++) {
    const dr = r - halfWidth + 0.5;
    for (let c = 0; c < size; c++) {
      const dc = c - halfWidth + 0.5;
      const g = Math.exp(-(dr * dr + dc * dc) / (2 * sigma * sigma));
      const sign = dr < 0 === dc < 0 ? 1 : -1;
      kernel[r * size + c] = sign * g;
      weightSum += g;
    }
  }
  const scale = weightSum > 0 ? 1 / weightSum : 1;
  for (let i = halfWidth; i <= n - halfWidth; i++) {
    let sum = 0;
    for (let r = 0; r < size; r++) {
      const row = (i - halfWidth + r) * n;
      const kRow = r * size;
      for (let c = 0; c < size; c++) {
        sum += ssm[row + (i - halfWidth + c)] * kernel[kRow + c];
      }
    }
    out[i] = Math.max(0, sum * scale);
  }
  return out;
}

function classifyDensity(ratio: number, lowRatio: number): DrumDensity {
  if (ratio < 0.55 || lowRatio < 0.25) return 'sparse';
  if (ratio < 0.95) return 'steady';
  if (ratio < 1.32) return 'driving';
  return 'heavy';
}

/**
 * Segments the recording into structural sections using bar-synchronous Self-Similarity Matrix
 * novelty, energy steps, silence breaks and optional timed lyric stanza boundaries; clusters
 * repeated sections; and infers likely musical roles with honest confidence.
 */
export function segmentStructure({
  spectral,
  silence,
  changes,
  tempo,
  duration,
  lyricHints,
}: {
  spectral: SpectralFrames;
  silence: SilenceResult;
  changes: readonly EnergyChange[];
  tempo: TempoResult | null;
  duration: number;
  lyricHints?: readonly LyricHint[];
}): AudioSection[] {
  const activeDuration = silence.end - silence.start;
  if (activeDuration < 16 || spectral.frames === 0) return [];

  const units = buildUnits(spectral, silence, tempo);
  const n = units.length;
  if (n < 8) return [];

  // Normalize energy across active units (0..1). Pure silence has no structure to segment.
  let minDb = Infinity;
  let maxDb = -Infinity;
  for (const u of units) {
    if (u.energyDb < minDb) minDb = u.energyDb;
    if (u.energyDb > maxDb) maxDb = u.energyDb;
  }
  if (maxDb <= -58) return [];
  const dbSpan = Math.max(6, maxDb - minDb);
  const normEnergy = Float32Array.from(units, (u) =>
    Math.max(0, Math.min(1, (u.energyDb - minDb) / dbSpan)),
  );

  // Build N×N Self-Similarity Matrix (chroma + timbre + energy).
  const ssm = new Float32Array(n * n);
  for (let i = 0; i < n; i++) {
    ssm[i * n + i] = 1;
    for (let j = i + 1; j < n; j++) {
      const sim =
        0.5 * cosineSim(units[i].chroma, units[j].chroma) +
        0.35 * cosineSim(units[i].timbre, units[j].timbre) +
        0.15 * (1 - Math.abs(normEnergy[i] - normEnergy[j]));
      ssm[i * n + j] = sim;
      ssm[j * n + i] = sim;
    }
  }

  // Multi-scale Foote checkerboard novelty (4-bar + 8-bar kernels).
  const nov4 = checkerboardNovelty(ssm, n, 4);
  const nov8 = n >= 20 ? checkerboardNovelty(ssm, n, 8) : new Float32Array(n);

  // Energy-step novelty across each unit boundary (4-unit window before vs after).
  const energyNov = new Float32Array(n);
  const span = Math.min(4, Math.floor(n / 4));
  for (let i = span; i <= n - span; i++) {
    let before = 0;
    let after = 0;
    for (let k = i - span; k < i; k++) before += units[k].energyDb;
    for (let k = i; k < i + span; k++) after += units[k].energyDb;
    energyNov[i] = Math.abs(after / span - before / span) / 12;
  }

  // Combine novelty curves + strong energy-change / silence-gap / lyric-stanza anchors.
  const combined = new Float32Array(n);
  let maxNov4 = 0;
  let maxNov8 = 0;
  for (let i = 0; i < n; i++) {
    if (nov4[i] > maxNov4) maxNov4 = nov4[i];
    if (nov8[i] > maxNov8) maxNov8 = nov8[i];
  }

  // Precompute lyric stanza starts if available.
  const stanzaStarts: number[] = [];
  if (lyricHints && lyricHints.length > 0) {
    let prevStanza = -1;
    for (const hint of lyricHints) {
      if (hint.stanza !== prevStanza) {
        stanzaStarts.push(hint.time);
        prevStanza = hint.stanza;
      }
    }
  }

  for (let i = 2; i < n - 1; i++) {
    const t = units[i].start;
    const s4 = maxNov4 > 0.01 ? nov4[i] / maxNov4 : 0;
    const s8 = maxNov8 > 0.01 ? nov8[i] / maxNov8 : 0;
    let score = (s4 * 0.55 + s8 * 0.25) * Math.min(1, maxNov4 * 7) + energyNov[i] * 0.55;

    // Bonus when an explicit multi-band energy shift lands near this unit boundary.
    const nearChange = changes.find((c) => Math.abs(c.time - t) <= 1.25);
    if (nearChange) score += Math.min(0.65, Math.abs(nearChange.change) / 10);

    // Bonus when a silent stop ends right near this boundary.
    const nearGap = silence.gaps.find((g) => Math.abs(g.end - t) <= 1.0);
    if (nearGap) score += 0.55;

    // Gentle bonus for timed lyric stanza boundaries.
    if (stanzaStarts.some((st) => Math.abs(st - t) <= 1.25)) score += 0.22;

    combined[i] = score;
  }

  // Check whether there is genuine structural contrast (avoid fabricating sections on flat noise/loops).
  let mean = 0;
  let peakVal = 0;
  for (let i = 2; i < n - 1; i++) {
    mean += combined[i];
    if (combined[i] > peakVal) peakVal = combined[i];
  }
  mean /= Math.max(1, n - 3);
  let variance = 0;
  for (let i = 2; i < n - 1; i++) variance += (combined[i] - mean) ** 2;
  const std = Math.sqrt(variance / Math.max(1, n - 3));

  if (peakVal < 0.22 && changes.length === 0 && silence.gaps.length === 0) {
    return [];
  }

  const threshold = Math.max(0.24, mean + std * 0.65);
  const minUnits = 4; // ≥ 4 bars (or 8s) between normal boundaries

  // Peak picking with local maximum check & strict prominence so flat plateaus never emit peaks.
  const candidateIdx: number[] = [];
  for (let i = 2; i < n - 2; i++) {
    const v = combined[i];
    if (v < threshold) continue;
    if (v <= combined[i - 1] && v <= combined[i + 1]) continue;
    let isPeak = true;
    for (let d = -2; d <= 2; d++) {
      if (d !== 0 && combined[i + d] > v) {
        isPeak = false;
        break;
      }
    }
    if (isPeak) candidateIdx.push(i);
  }

  // Sort by strength and greedily pick non-overlapping boundaries.
  candidateIdx.sort((a, b) => combined[b] - combined[a]);
  const chosen: number[] = [];
  for (const idx of candidateIdx) {
    if (chosen.length >= 20) break;
    // Allow a slightly shorter 2-bar intro/outro/drop if novelty is very strong.
    const requiredGap = combined[idx] >= 0.7 ? 2 : minUnits;
    if (idx < requiredGap || n - idx < requiredGap) continue;
    if (chosen.every((other) => Math.abs(other - idx) >= requiredGap)) chosen.push(idx);
  }
  chosen.sort((a, b) => a - b);

  // Snap boundaries ±1 unit to a 4-bar multiple if novelty there is within 85% of the peak.
  const boundaries = [0];
  for (const idx of chosen) {
    const prev = boundaries.at(-1)!;
    let picked = idx;
    const len = idx - prev;
    if (units[0].bars === 1 && len % 4 !== 0) {
      for (const delta of [-1, 1]) {
        const alt = idx + delta;
        if (alt > prev + 1 && alt < n - 1 && (alt - prev) % 4 === 0) {
          if (combined[alt] >= combined[idx] * 0.78) {
            picked = alt;
            break;
          }
        }
      }
    }
    if (picked > prev) boundaries.push(picked);
  }
  boundaries.push(n);

  // If no internal boundaries survived, the audio is essentially one steady groove.
  if (boundaries.length <= 2) return [];

  // Aggregate per-segment descriptors.
  type RawSeg = {
    startUnit: number;
    endUnit: number;
    start: number;
    end: number;
    bars: number | null;
    chroma: Float32Array;
    timbre: Float32Array;
    energy: number;
    energyDb: number;
    lowEnergy: number;
    highEnergy: number;
    onsetDensity: number;
    boundaryScore: number;
    hasVocals: boolean | null;
  };

  let medianOnset = 0;
  let medianLow = 0;
  {
    const onsets = units.map((u) => u.onsetDensity).sort((a, b) => a - b);
    const lows = units.map((u) => u.lowEnergy).sort((a, b) => a - b);
    medianOnset = onsets[Math.floor(onsets.length / 2)] || 1;
    medianLow = lows[Math.floor(lows.length / 2)] || 1e-6;
  }

  const rawSegments: RawSeg[] = [];
  for (let s = 0; s < boundaries.length - 1; s++) {
    const from = boundaries[s];
    const to = boundaries[s + 1];
    const count = to - from;
    const chroma = new Float32Array(12);
    const timbre = new Float32Array(12);
    let eSum = 0;
    let eDbSum = 0;
    let lowSum = 0;
    let highSum = 0;
    let onsetSum = 0;
    let barTotal = 0;
    let hasBars = true;
    for (let u = from; u < to; u++) {
      for (let p = 0; p < 12; p++) {
        chroma[p] += units[u].chroma[p];
        timbre[p] += units[u].timbre[p];
      }
      eSum += normEnergy[u];
      eDbSum += units[u].energyDb;
      lowSum += units[u].lowEnergy;
      highSum += units[u].highEnergy;
      onsetSum += units[u].onsetDensity;
      if (units[u].bars > 0) barTotal += units[u].bars;
      else hasBars = false;
    }
    l2Normalize(chroma);
    l2Normalize(timbre);

    const start = units[from].start;
    const end = units[to - 1].end;
    const hasVocals =
      lyricHints && lyricHints.length > 0
        ? lyricHints.some((h) => h.time >= start - 0.5 && h.time < end - 0.5)
        : null;

    rawSegments.push({
      startUnit: from,
      endUnit: to,
      start: Math.round(start * 100) / 100,
      end: Math.round(Math.min(duration, end) * 100) / 100,
      bars: hasBars && barTotal > 0 ? barTotal : null,
      chroma,
      timbre,
      energy: Math.round((eSum / count) * 100) / 100,
      energyDb: eDbSum / count,
      lowEnergy: lowSum / count,
      highEnergy: highSum / count,
      onsetDensity: onsetSum / count,
      boundaryScore: s === 0 ? combined[boundaries[1]] : combined[from],
      hasVocals,
    });
  }

  // Cluster repeated sections via cosine similarity (chroma + timbre + energy).
  const segCount = rawSegments.length;
  const clusterOf = Array.from({ length: segCount }, (_, i) => i);
  const segSim = (i: number, j: number) => {
    const a = rawSegments[i];
    const b = rawSegments[j];
    const cSim = cosineSim(a.chroma, b.chroma);
    const tSim = cosineSim(a.timbre, b.timbre);
    const eSim = 1 - Math.abs(a.energy - b.energy);
    return 0.48 * cSim + 0.34 * tSim + 0.18 * eSim;
  };

  // Single/average-link merging for genuinely similar sections.
  const MERGE_THRESHOLD = 0.8;
  for (let i = 0; i < segCount; i++) {
    for (let j = i + 1; j < segCount; j++) {
      if (clusterOf[i] === clusterOf[j]) continue;
      // A quiet sparse intro/outro on the same chords as a full-band verse is a distinct arrangement section.
      if (Math.abs(rawSegments[i].energy - rawSegments[j].energy) > 0.28) continue;
      if (segSim(i, j) >= MERGE_THRESHOLD) {
        const keep = Math.min(clusterOf[i], clusterOf[j]);
        const drop = Math.max(clusterOf[i], clusterOf[j]);
        for (let k = 0; k < segCount; k++) if (clusterOf[k] === drop) clusterOf[k] = keep;
      }
    }
  }

  // Re-index cluster IDs into letters 'A', 'B', 'C', ... in order of first appearance.
  const letterMap = new Map<number, string>();
  const families = clusterOf.map((cid) => {
    let letter = letterMap.get(cid);
    if (!letter) {
      letter = String.fromCharCode(65 + (letterMap.size % 26));
      letterMap.set(cid, letter);
    }
    return letter;
  });

  // Compute per-family stats for role inference.
  const familyStats = new Map<
    string,
    { count: number; meanEnergy: number; meanBars: number; firstIndex: number; hasVocals: boolean }
  >();
  for (let i = 0; i < segCount; i++) {
    const f = families[i];
    const prev = familyStats.get(f);
    const seg = rawSegments[i];
    if (!prev) {
      familyStats.set(f, {
        count: 1,
        meanEnergy: seg.energy,
        meanBars: seg.bars ?? (seg.end - seg.start) / 2,
        firstIndex: i,
        hasVocals: seg.hasVocals !== false,
      });
    } else {
      prev.count++;
      prev.meanEnergy += seg.energy;
      prev.meanBars += seg.bars ?? (seg.end - seg.start) / 2;
      prev.hasVocals = prev.hasVocals || seg.hasVocals === true;
    }
  }
  for (const stat of familyStats.values()) {
    stat.meanEnergy /= stat.count;
    stat.meanBars /= stat.count;
  }

  const sortedEnergies = rawSegments.map((s) => s.energy).sort((a, b) => a - b);
  const medianEnergy = sortedEnergies[Math.floor(sortedEnergies.length / 2)] ?? 0.5;

  // Identify repeated clusters: highest-energy repeated cluster → chorus, next → verse.
  // A cluster appearing ONLY as the opening and closing bookend (intro reprised as outro) is not a verse/chorus.
  const isEdgeBookend = (f: string) => {
    const indices: number[] = [];
    for (let i = 0; i < segCount; i++) if (families[i] === f) indices.push(i);
    return segCount >= 4 && indices.length === 2 && indices[0] === 0 && indices[1] === segCount - 1;
  };
  const repeated = [...familyStats.entries()]
    .filter(([f, s]) => s.count >= 2 && !isEdgeBookend(f))
    .sort((a, b) => b[1].meanEnergy - a[1].meanEnergy || b[1].count - a[1].count);

  const chorusFamily = repeated[0]?.[0] ?? null;
  const verseFamily =
    repeated.find(([f]) => f !== chorusFamily)?.[0] ??
    // If only one family repeats, check if it's higher energy (chorus) or moderate (verse).
    null;

  // Check if a third repeated short family sits immediately before chorus → pre-chorus.
  let preChorusFamily: string | null = null;
  if (chorusFamily && repeated.length >= 3) {
    const candidate = repeated.find(([f, stat]) => {
      if (f === chorusFamily || f === verseFamily) return false;
      if (stat.meanBars > 6) return false;
      let beforeChorus = 0;
      for (let i = 0; i < segCount - 1; i++) {
        if (families[i] === f && families[i + 1] === chorusFamily) beforeChorus++;
      }
      return beforeChorus >= 1;
    });
    preChorusFamily = candidate?.[0] ?? null;
  }

  return rawSegments.map((seg, i): AudioSection => {
    const family = families[i];
    const stat = familyStats.get(family)!;
    const isFirst = i === 0;
    const isLast = i === segCount - 1;
    const progress = (seg.start - silence.start) / Math.max(1, activeDuration);
    const onsetRatio = seg.onsetDensity / medianOnset;
    const lowRatio = seg.lowEnergy / medianLow;
    const drumDensity = classifyDensity(onsetRatio, lowRatio);

    let role: Role = 'unknown';
    let reason = 'Distinct section';
    let confidence: AudioSection['confidence'] = 'medium';

    const edgeOnly = stat.count === 1 || isEdgeBookend(family);
    const quietEdge = seg.energy < medianEnergy - 0.18 || drumDensity === 'sparse';
    if (
      isFirst &&
      (seg.hasVocals === false ||
        quietEdge ||
        (edgeOnly && (seg.energy <= medianEnergy + 0.05 || (seg.bars ?? 8) <= 8)))
    ) {
      role = 'intro';
      reason =
        seg.hasVocals === false
          ? 'Instrumental opening'
          : drumDensity === 'sparse'
            ? 'Sparse opening'
            : 'Opening section';
      confidence = seg.energy < medianEnergy - 0.08 || seg.hasVocals === false ? 'high' : 'medium';
    } else if (
      isLast &&
      (quietEdge ||
        (edgeOnly &&
          (seg.energy < medianEnergy + 0.05 || seg.hasVocals === false || (seg.bars ?? 8) <= 8)))
    ) {
      role = 'outro';
      reason = seg.energy < medianEnergy - 0.1 ? 'Quieter ending' : 'Closing section';
      confidence = seg.energy < medianEnergy - 0.08 ? 'high' : 'medium';
    } else if (family === chorusFamily) {
      role = 'chorus';
      reason = stat.count >= 2 ? `Repeats ${stat.count}× · highest energy` : 'Peak energy section';
      confidence = stat.count >= 2 && seg.energy >= medianEnergy ? 'high' : 'medium';
    } else if (family === preChorusFamily) {
      role = 'pre-chorus';
      reason = 'Short build into chorus';
      confidence = 'medium';
    } else if (family === verseFamily) {
      role = 'verse';
      reason = `Repeats ${stat.count}× · steady energy`;
      confidence = stat.count >= 2 ? 'high' : 'medium';
    } else if (seg.energy < medianEnergy - 0.2 || drumDensity === 'sparse') {
      role = 'breakdown';
      reason = 'Energy drops back';
      confidence = seg.energy < medianEnergy - 0.25 ? 'high' : 'medium';
    } else if (seg.hasVocals === false && !isFirst && !isLast) {
      role = drumDensity === 'heavy' || seg.energy > medianEnergy + 0.1 ? 'solo' : 'instrumental';
      reason = role === 'solo' ? 'High-energy instrumental' : 'Instrumental break';
      confidence = 'medium';
    } else if (!isFirst && !isLast && progress >= 0.45 && stat.count === 1) {
      role = 'bridge';
      reason = 'Contrasting late section';
      confidence = seg.boundaryScore >= 0.45 ? 'medium' : 'low';
    } else if (segCount >= 3 && !verseFamily && seg.energy <= medianEnergy) {
      role = 'verse';
      reason = 'Moderate energy section';
      confidence = 'low';
    } else {
      role = 'unknown';
      reason = 'Section change';
      confidence = 'low';
    }

    return {
      id: `audio-sec-${i + 1}`,
      start: seg.start,
      end: seg.end,
      bars: seg.bars,
      role,
      family,
      confidence,
      energy: seg.energy,
      drumDensity,
      reason,
    };
  });
}

/**
 * Extracts drummer-relevant cues from the recording:
 * - `stop`: silent gaps ≥ 0.35s or sudden brief drop-outs inside active music
 * - `lift` / `drop`: sustained energy shifts across bands
 * - `fill`: short high-density transient bursts (especially ahead of section transitions)
 */
export function detectDrummerCues({
  spectral,
  silence,
  changes,
  sections,
  duration,
}: {
  spectral: SpectralFrames;
  silence: SilenceResult;
  changes: readonly EnergyChange[];
  sections: readonly AudioSection[];
  duration: number;
}): DrumCue[] {
  const cues: DrumCue[] = [];

  // 1. Sustained lifts & drops from multi-band energy changes.
  for (const change of changes) {
    cues.push({
      time: Math.round(change.time * 10) / 10,
      kind: change.change >= 0 ? 'lift' : 'drop',
      strength: Math.abs(change.change),
      label: change.change >= 0 ? 'Energy lift' : 'Energy drop',
    });
  }

  // 2. Silent stops inside the active recording.
  for (const gap of silence.gaps) {
    if (gap.start > silence.start + 1 && gap.end < silence.end - 1) {
      cues.push({
        time: Math.round(gap.start * 10) / 10,
        end: Math.round(gap.end * 10) / 10,
        kind: 'stop',
        strength: Math.min(1, (gap.end - gap.start) / 2),
        label: 'Stop',
      });
    }
  }

  // 3. Drum fills: short (0.6s–1.4s) high+mid transient bursts spiking ≥ 1.85× above surrounding 6s median.
  const { midOnset, highOnset, lowEnergy, midEnergy, highEnergy, perSecond, frames } = spectral;
  const activeStart = Math.max(0, Math.floor((silence.start + 2) * perSecond));
  const activeEnd = Math.min(frames, Math.ceil((silence.end - 2) * perSecond));
  if (activeEnd - activeStart > perSecond * 8) {
    // Aggregate transient burst energy in 0.5s bins.
    const binSec = 0.5;
    const binFrames = Math.max(1, Math.round(binSec * perSecond));
    const totalBins = Math.floor(frames / binFrames);
    const burst = new Float32Array(totalBins);
    const energy = new Float32Array(totalBins);
    for (let b = 0; b < totalBins; b++) {
      let sum = 0;
      let eSum = 0;
      const from = b * binFrames;
      const to = Math.min(frames, from + binFrames);
      for (let f = from; f < to; f++) {
        sum += midOnset[f] * 0.55 + highOnset[f] * 0.45;
        eSum += lowEnergy[f] + midEnergy[f] + highEnergy[f];
      }
      burst[b] = sum / (to - from);
      energy[b] = eSum / (to - from);
    }

    const startBin = Math.max(6, Math.floor(activeStart / binFrames));
    const endBin = Math.min(totalBins - 4, Math.floor(activeEnd / binFrames));
    const fillCandidates: { time: number; end: number; ratio: number; nearBoundary: boolean }[] =
      [];

    for (let b = startBin; b < endBin; b++) {
      // Compare 2-bin (1s) burst against preceding 12-bin (6s) local median.
      const localBurst = (burst[b] + burst[b + 1]) * 0.5;
      const localEnergy = (energy[b] + energy[b + 1]) * 0.5;
      if (localEnergy < 1e-6) continue;
      const windowVals: number[] = [];
      for (let k = Math.max(0, b - 12); k < b; k++) windowVals.push(burst[k]);
      windowVals.sort((x, y) => x - y);
      const baseline = windowVals[Math.floor(windowVals.length / 2)] || 1e-6;
      const ratio = localBurst / baseline;
      const time = b * binSec;
      const nearBoundary = sections.some((sec) => sec.start > time && sec.start - time <= 2.5);
      const minRatio = nearBoundary ? 1.65 : 2.15;
      if (ratio >= minRatio && localBurst > 0.35) {
        fillCandidates.push({
          time: Math.round(time * 10) / 10,
          end: Math.round(Math.min(duration, time + 1) * 10) / 10,
          ratio,
          nearBoundary,
        });
      }
    }

    // Keep clearest non-overlapping fills (≥ 4s apart, up to 6 fills so the UI stays crisp).
    fillCandidates.sort(
      (a, b) => (b.nearBoundary ? 0.4 : 0) + b.ratio - ((a.nearBoundary ? 0.4 : 0) + a.ratio),
    );
    const keptFills: typeof fillCandidates = [];
    for (const cand of fillCandidates) {
      if (keptFills.length >= 6) break;
      if (keptFills.every((other) => Math.abs(other.time - cand.time) >= 4)) keptFills.push(cand);
    }
    for (const fill of keptFills) {
      // Don't double-report a fill at the exact same moment as a lift/drop/stop.
      if (cues.some((existing) => Math.abs(existing.time - fill.time) < 0.75)) continue;
      cues.push({
        time: fill.time,
        end: fill.end,
        kind: 'fill',
        strength: Math.round(Math.min(1, (fill.ratio - 1.4) / 1.6) * 100) / 100,
        label: fill.nearBoundary ? 'Transition fill' : 'Drum fill',
      });
    }
  }

  // Keep the 18 strongest / highest-priority cues across the whole song, then order by time.
  const priority = (cue: DrumCue) =>
    (cue.kind === 'stop' ? 2 : cue.kind === 'fill' ? 1.4 : 1) + cue.strength;
  return cues
    .sort((a, b) => priority(b) - priority(a) || a.time - b.time)
    .slice(0, 18)
    .sort((a, b) => a.time - b.time);
}
