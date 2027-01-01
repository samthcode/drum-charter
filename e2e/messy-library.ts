/**
 * Shared "messy" library fixture for UI audits and manual checks: long song/artist/section titles,
 * 12/8 compound metre, polyrhythms, linked inline scores, written cues, an empty song, an empty
 * score folder and a mixed live/frozen setlist. Original text only.
 */
import { expect, type Page } from '@playwright/test';
import { emptyBar, newDrumSheet, type DrumSheet } from '../src/lib/drums';
import { emptyLibrary, newChart, newSection, newSong, now, uid } from '../src/lib/model';
import { parseLyrics } from '../src/lib/sectioning';

function compoundGroove(): DrumSheet {
  const sheet = newDrumSheet('12/8');
  sheet.name = 'Compound 12/8 Shuffle & Bridge Turnaround';
  sheet.folder = 'Odd & Compound';
  sheet.bars = [emptyBar('12/8'), emptyBar('12/8')];
  sheet.bars[0][0] = {
    division: 3,
    hits: [
      { tick: 0, drum: 'crash', mark: 'accent' },
      { tick: 0, drum: 'kick' },
      { tick: 48, drum: 'ride' },
    ],
  };
  sheet.bars[0][1] = {
    division: 3,
    hits: [
      { tick: 0, drum: 'ride' },
      { tick: 0, drum: 'snare', mark: 'accent' },
      { tick: 24, drum: 'snare', mark: 'ghost' },
      { tick: 48, drum: 'ride' },
    ],
  };
  sheet.bars[0][2] = {
    division: 3,
    hits: [
      { tick: 0, drum: 'ride' },
      { tick: 0, drum: 'kick' },
      { tick: 48, drum: 'kick' },
      { tick: 48, drum: 'ride' },
    ],
  };
  sheet.bars[0][3] = {
    division: 3,
    hits: [
      { tick: 0, drum: 'snare', stroke: 'flam' },
      { tick: 24, drum: 'high' },
      { tick: 48, drum: 'floor' },
    ],
  };
  sheet.bars[1][0] = {
    division: 3,
    hits: [
      { tick: 0, drum: 'ride' },
      { tick: 0, drum: 'kick' },
      { tick: 48, drum: 'ride' },
    ],
  };
  sheet.bars[1][1] = {
    division: 3,
    hits: [
      { tick: 0, drum: 'snare', mark: 'accent' },
      { tick: 48, drum: 'ride' },
    ],
  };
  return sheet;
}

function polyrhythmBreak(): DrumSheet {
  const sheet = newDrumSheet('4/4');
  sheet.name = '3:4 Over-the-Bar Polyrhythm Breakdown';
  sheet.folder = 'Odd & Compound';
  sheet.bars = [emptyBar('4/4'), emptyBar('4/4')];
  for (const bar of sheet.bars) {
    bar[0] = {
      division: 2,
      hits: [
        { tick: 0, drum: 'hat' },
        { tick: 0, drum: 'kick' },
        { tick: 24, drum: 'hat' },
      ],
    };
    bar[1] = {
      division: 2,
      hits: [
        { tick: 0, drum: 'hat' },
        { tick: 0, drum: 'snare', mark: 'accent' },
        { tick: 24, drum: 'hat' },
      ],
    };
    bar[2] = {
      division: 2,
      hits: [
        { tick: 0, drum: 'hat' },
        { tick: 0, drum: 'kick' },
        { tick: 24, drum: 'hat' },
      ],
    };
    bar[3] = {
      division: 2,
      hits: [
        { tick: 0, drum: 'hat' },
        { tick: 0, drum: 'snare' },
        { tick: 24, drum: 'open' },
      ],
    };
  }
  sheet.polyrhythms = [
    {
      bar: 0,
      beat: 0,
      beats: 4,
      steps: 3,
      hits: [
        { tick: 0, drum: 'bell', mark: 'accent' },
        { tick: 1, drum: 'bell' },
        { tick: 2, drum: 'bell' },
      ],
    },
  ];
  sheet.expressions = [{ at: { bar: 0, beat: 0, tick: 0 }, kind: 'dynamic', value: 'mf' }];
  return sheet;
}

export function messyLibrary() {
  const library = emptyLibrary();
  const groove = compoundGroove();
  const poly = polyrhythmBreak();
  library.sheetMusic = [groove, poly];
  library.scoreFolders = ['Odd & Compound', 'Empty Folder'];

  const longSong = newSong(
    'Midnight Harbour Departure (Extended Live Rehearsal Arrangement in 12/8)',
    'The North Coast Rhythm Collective & Brass',
  );
  const longChart = newChart(
    longSong.id,
    parseLyrics(
      'Lanterns sway along the quiet pier tonight\nCount four bars before the snare comes in light\nHold the pocket steady through the long refrain\nDrop to cross-stick while the verses rise again.\n\nEverything opens on the second chorus hit\nWatch the bass turnaround and let the cymbals sit\nBuild across the bridge into the final stop\nBig flam on four before the curtains drop.',
      'manual',
    ),
  );
  longChart.content.bpm = 84;
  longChart.content.meter = '12/8';
  longChart.reviewed = false;
  const intro = newSection(
    'Intro — Rubato Swell & Count-In',
    'intro',
    longChart.source.lines.slice(0, 2),
  );
  intro.bars = 4;
  intro.notes = 'Brush swell into rim clicks; watch conductor on bar 4 beat 3.';
  const verse = newSection(
    'Verse 1 — Half-Time Pocket',
    'verse',
    longChart.source.lines.slice(2, 4),
  );
  verse.bars = 8;
  verse.sheets = [{ ...structuredClone(groove), id: uid(), sourceId: groove.id, scale: 85 }];
  const cue = newSection('STOP — 2 Beat Pickup & Poly Breakdown', 'custom');
  cue.cue = true;
  cue.bars = 2;
  cue.highlight = 'crimson';
  cue.notes = 'Choke crash on 1, ride bell 3:4 across bar 2.';
  cue.sheets = [{ ...structuredClone(poly), id: uid(), sourceId: poly.id }];
  const chorus = newSection(
    'Chorus 1 — Full Kit & Double-Time Feel',
    'chorus',
    longChart.source.lines.slice(4),
  );
  chorus.bars = 16;
  chorus.notes = 'Open hats on chorus 2 onwards; big fill into bridge.';
  longChart.content.sections = [intro, verse, cue, chorus];

  const lyricsSong = newSong('Quiet Water', 'Mira Vale');
  const lyricsChart = newChart(
    lyricsSong.id,
    parseLyrics(
      'Silver tide across the dark stone wall\nSoft footsteps echo down the empty hall\nWait for the count before the brushes fall.',
      'manual',
    ),
  );
  lyricsChart.view = 'lyrics';
  lyricsChart.reviewed = true;
  lyricsChart.content.bpm = 112;
  lyricsChart.content.sections = [];

  const emptySong = newSong('Untitled Scratch Idea', '');
  const emptyChart = newChart(emptySong.id);
  emptyChart.content.sections = [];

  library.songs.push(longSong, lyricsSong, emptySong);
  library.charts.push(longChart, lyricsChart, emptyChart);

  const v1 = uid();
  const v2 = uid();
  library.versions.push(
    {
      id: v1,
      chartId: longChart.id,
      song: structuredClone(longSong),
      number: 1,
      createdAt: now(),
      content: structuredClone(longChart.content),
      source: structuredClone(longChart.source),
      lyricsPermitted: true,
      attribution: '',
      sourceWarnings: [],
    },
    {
      id: v2,
      chartId: lyricsChart.id,
      song: structuredClone(lyricsSong),
      number: 1,
      createdAt: now(),
      content: structuredClone(lyricsChart.content),
      source: structuredClone(lyricsChart.source),
      lyricsPermitted: true,
      attribution: '',
      sourceWarnings: [],
    },
  );

  const setlist = {
    id: uid(),
    name: 'Late Night Festival Headline Setlist (Main Stage)',
    notes: 'No gaps between songs 1 and 2; click track off on opener.',
    updatedAt: now(),
    entries: [
      { id: uid(), chartId: longChart.id, versionId: v1, note: 'Count in on sticks' },
      { id: uid(), versionId: v2, note: 'Frozen snapshot only' },
    ],
  };
  library.setlists.push(setlist);

  return {
    library,
    longSong,
    longChart,
    lyricsSong,
    lyricsChart,
    emptySong,
    emptyChart,
    groove,
    poly,
    setlist,
  };
}

/** Import the messy stress-test library through the Backup screen. */
export async function importMessyLibrary(page: Page) {
  const fixture = messyLibrary();
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'messy-library.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        format: 'drumcharter-project',
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        library: fixture.library,
      }),
    ),
  });
  await page.getByRole('button', { name: 'Import safely', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  return fixture;
}
