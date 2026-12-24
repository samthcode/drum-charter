/** Where the recorded sounds come from. `public/sounds/CREDITS.md` says the same at more length;
 * keep the two together. The CC BY licence asks for this to be shown in the app. */
export type Credit = {
  kits: string;
  source: string;
  by: string;
  licence: string;
  licenceHref: string;
  href: string;
};
const CC_BY = 'https://creativecommons.org/licenses/by/4.0/';
const CC0 = 'https://creativecommons.org/publicdomain/zero/1.0/';
export const SOUND_CREDITS: readonly Credit[] = [
  {
    kits: 'Studio, and the cross-stick, rimshot and hat pedal in Heavy',
    source: 'DRSKit',
    by: 'Drum samples by Jes Eiler at DRSDrums, provided by DrumGizmo.org',
    licence: 'CC BY 4.0',
    licenceHref: CC_BY,
    href: 'https://drumgizmo.org/wiki/doku.php?id=kits:drskit',
  },
  {
    kits: 'Heavy, and the china in Studio',
    source: 'MuldjordKit',
    by: 'Drum samples by Lars Muldjord, provided by DrumGizmo.org',
    licence: 'CC BY 4.0',
    licenceHref: CC_BY,
    href: 'https://drumgizmo.org/wiki/doku.php?id=kits:muldjordkit',
  },
  {
    kits: 'Jazz, and the cowbell in most kits',
    source: 'Virtuosity Drums',
    by: 'Versilian Studios and Karoryfer Samples',
    licence: 'CC0, public domain',
    licenceHref: CC0,
    href: 'https://versilian-studios.com/virtuosity-drums/',
  },
  {
    kits: 'Vintage, and the mallet rolls in every recorded kit',
    source: 'Big Rusty Drums',
    by: 'Karoryfer Samples',
    licence: 'CC0, public domain',
    licenceHref: CC0,
    href: 'https://shop.karoryfer.com/pages/free-samples',
  },
  {
    kits: 'Brushes',
    source: 'Swirly Drums',
    by: 'Karoryfer Samples',
    licence: 'CC0, public domain',
    licenceHref: CC0,
    href: 'https://shop.karoryfer.com/pages/free-samples',
  },
];
