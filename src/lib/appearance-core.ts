export type ChartAppearance = {
  font: 'sans' | 'serif' | 'mono';
  ink: string;
  accent: string;
  colors: 'roles' | 'accent' | 'none';
  tint: number;
  headingCase: 'uppercase' | 'sentence';
  layout: 'inline' | 'stacked';
  titleScale: number;
  headingScale: number;
  countScale: number;
  lyricScale: number;
  noteScale: number;
  detailScale: number;
  padding: number;
  gap: number;
  lineHeight: number;
  ruleWidth: number;
  radius: number;
  showSectionTitles: boolean;
  showSectionNumbers: boolean;
  showBarCounts: boolean;
  showSectionTempo: boolean;
  showLyrics: boolean;
  showPickups: boolean;
  showChanges: boolean;
  showSubtitle: boolean;
  showArtist: boolean;
  showFooter: boolean;
};

export const defaultAppearance = (): ChartAppearance => ({
  font: 'sans',
  ink: '#17212c',
  accent: '#426b87',
  colors: 'roles',
  tint: 9,
  headingCase: 'uppercase',
  layout: 'inline',
  titleScale: 100,
  headingScale: 100,
  countScale: 100,
  lyricScale: 100,
  noteScale: 100,
  detailScale: 100,
  padding: 8,
  gap: 14,
  lineHeight: 1.45,
  ruleWidth: 1,
  radius: 0,
  showSectionTitles: true,
  showSectionNumbers: false,
  showBarCounts: true,
  showSectionTempo: true,
  showLyrics: true,
  showPickups: true,
  showChanges: true,
  showSubtitle: true,
  showArtist: true,
  showFooter: true,
});

export const chartFonts = {
  sans: 'Arial, Helvetica, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: '"Courier New", Courier, monospace',
};
