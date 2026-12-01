import { describe, expect, it } from 'vitest';
import { SETLIST_BADGE_TONES, setlistBadgeTone, setlistInitials } from './setlist-badge';

describe('setlistInitials', () => {
  it('returns the first two letters uppercased', () => {
    expect(setlistInitials('Friday night')).toBe('FR');
    expect(setlistInitials('Acoustic evening')).toBe('AC');
    expect(setlistInitials('  Set 1')).toBe('SE');
    expect(setlistInitials('90s Rock')).toBe('90');
    expect(setlistInitials('Été gig')).toBe('ÉT');
  });

  it('skips leading punctuation and handles single or missing letters', () => {
    expect(setlistInitials('★ Showtime')).toBe('SH');
    expect(setlistInitials('A')).toBe('A');
    expect(setlistInitials('   ')).toBe('');
    expect(setlistInitials('!!!')).toBe('');
  });
});

describe('setlistBadgeTone', () => {
  it('deterministically hashes normalized names into known tones', () => {
    const tone = setlistBadgeTone('Friday Night');
    expect(SETLIST_BADGE_TONES).toContain(tone);
    expect(setlistBadgeTone('  friday night  ')).toBe(tone);
  });

  it('distributes distinct setlist names across multiple tones', () => {
    const names = [
      'Friday Night',
      'Acoustic Evening',
      'Wedding Set 1',
      'Sunday Rehearsal',
      'Festival Opener',
      'Encore List',
      'Club Gig',
      'Jazz Trio',
    ];
    const tones = new Set(names.map(setlistBadgeTone));
    expect(tones.size).toBeGreaterThanOrEqual(4);
  });
});
