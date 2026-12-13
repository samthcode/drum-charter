import { describe, expect, it } from 'vitest';
import { AppearanceSchema } from './appearance';
import { defaultProfile, ProfileSchema } from './model';

describe('legacy v1 chart appearance schema compatibility', () => {
  it('keeps old profiles and immutable snapshots unchanged when no appearance is saved', () => {
    const profile = defaultProfile();
    expect(ProfileSchema.parse(profile)).toEqual(profile);
    expect(ProfileSchema.parse(profile).appearance).toBeUndefined();
  });

  it('constrains imported appearance settings and CSS colors', () => {
    for (const patch of [
      { countScale: 301 },
      { gap: -1 },
      { font: 'remote' },
      { ink: 'url(evil)' },
      { lineHeight: 0.5 },
    ]) {
      expect(AppearanceSchema.safeParse(patch).success).toBe(false);
    }
  });
});
