import { createDemo } from '../src/lib/demo';
import {
  emptyLibrary,
  newChart,
  newSection,
  newSong,
  now,
  uid,
  type Chart,
  type Song,
} from '../src/lib/model';
import { parseLyrics } from '../src/lib/sectioning';

export function setlistFixture() {
  const library = emptyLibrary();
  const first = createDemo();
  first.chart.content.sections = [
    newSection('Intro', 'intro'),
    newSection('Verse 1', 'verse'),
    newSection('Chorus 1', 'chorus'),
    newSection('Verse 2', 'verse'),
    newSection('Chorus 2', 'chorus'),
    newSection('Watch the stop', 'custom'),
    newSection('Bridge', 'bridge'),
    newSection('Chorus 3', 'chorus'),
    newSection('Outro', 'outro'),
  ].map((section) => ({ ...section, bars: 8 }));
  first.chart.content.sections[0].notes = 'Original note';
  first.chart.content.sections[2].notes = 'Open hats';
  first.chart.content.sections[5].cue = true;
  first.chart.content.sections[5].notes = 'Watch the stop';
  first.chart.content.sections[5].highlight = 'crimson';
  const lyricSong = newSong('Paper Satellites', 'Mira Vale');
  const lyrics = newChart(
    lyricSong.id,
    parseLyrics(
      'Lanterns over empty streets\nFootsteps falling into time\nLeave a little room to breathe\nLet the morning find the rhyme.\n\nPaper satellites above\nTurning slowly in the blue\nEvery light a place to land\nEvery road a way to you.',
      'manual',
    ),
  );
  lyrics.content.sections = [];
  lyrics.view = 'lyrics';
  lyrics.reviewed = true;
  lyrics.content.bpm = 116;
  const chartSong = newSong('Afterglow', 'Southbound');
  const chartOnly = newChart(chartSong.id);
  chartOnly.content.bpm = 115;
  chartOnly.content.sections = first.chart.content.sections.map((section) => ({
    ...section,
    id: uid(),
  }));
  chartOnly.reviewed = true;
  const pairs: { song: Song; chart: Chart }[] = [
    first,
    { song: lyricSong, chart: lyrics },
    { song: chartSong, chart: chartOnly },
  ];
  const setlist = {
    id: uid(),
    name: 'Friday Night',
    notes: 'Keep the middle songs flowing.',
    updatedAt: now(),
    entries: pairs.map(({ chart }, i) => ({
      id: uid(),
      versionId: uid(),
      ...(i ? { chartId: chart.id } : {}),
      note: i === 1 ? 'Acoustic interlude' : '',
    })),
  };
  pairs.forEach(({ song, chart }, i) => {
    library.songs.push(song);
    library.charts.push(chart);
    library.versions.push({
      id: setlist.entries[i].versionId,
      chartId: chart.id,
      song: structuredClone(song),
      number: 1,
      createdAt: now(),
      content: structuredClone(chart.content),
      lyricsPermitted: true,
      attribution: '',
      sourceWarnings: [],
      ...(i ? { source: structuredClone(chart.source) } : {}),
    });
  });
  library.setlists.push(setlist);
  return { library, setlist, first, lyricSong, chartSong };
}
