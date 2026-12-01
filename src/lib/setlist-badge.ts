export const SETLIST_BADGE_TONES = [
  'orchid',
  'rose',
  'amber',
  'teal',
  'indigo',
  'crimson',
  'sage',
  'cobalt',
] as const;

export type SetlistBadgeTone = (typeof SETLIST_BADGE_TONES)[number];

/** Deterministic 32-bit FNV-1a hash so similar setlist names spread evenly across tones. */
function hashName(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function setlistBadgeTone(name: string): SetlistBadgeTone {
  const normalized = name.trim().toLowerCase();
  return SETLIST_BADGE_TONES[hashName(normalized) % SETLIST_BADGE_TONES.length];
}

export function setlistInitials(name: string): string {
  const chars = Array.from(name.trim()).filter((char) => /[\p{L}\p{N}]/u.test(char));
  return chars.slice(0, 2).join('').toUpperCase();
}
