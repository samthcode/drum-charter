export type BpmMetadata = {
  rawBpm?: number;
  bpmAlt?: number;
  bpmConfidence?: number;
  mbid?: string;
};

export function recordingId(value: unknown): string | undefined {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
    ? value.toLowerCase()
    : undefined;
}

export function bpmMetadata({
  rawBpm,
  bpmAlt,
  bpmConfidence,
  mbid,
}: Record<string, unknown>): BpmMetadata {
  const validTempo = (n: unknown): n is number => typeof n === 'number' && n >= 20 && n <= 400;
  const id = recordingId(mbid);
  return {
    ...(validTempo(rawBpm) && { rawBpm }),
    ...(validTempo(bpmAlt) && { bpmAlt }),
    // Essentia beat strength, not a probability.
    ...(typeof bpmConfidence === 'number' &&
      Number.isFinite(bpmConfidence) &&
      bpmConfidence >= 0 && { bpmConfidence }),
    ...(id && { mbid: id }),
  };
}
