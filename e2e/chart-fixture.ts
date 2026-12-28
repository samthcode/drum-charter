import { expect, type Page } from '@playwright/test';
import { emptyLibrary, newChart, newSection, newSong } from '../src/lib/model';
import { parseLyrics } from '../src/lib/sectioning';

/** Import a three-section chart and open it, with recording beats served from a mock. */
export async function openChart(
  page: Page,
  withBeats = true,
  prepare?: (
    chart: ReturnType<typeof newChart>,
    song: ReturnType<typeof newSong>,
    library?: ReturnType<typeof emptyLibrary>,
  ) => void,
  beatFailures = 0,
) {
  const song = newSong('Night Drive', 'Test band');
  Object.assign(song, {
    provider: 'itunes',
    providerId: '123',
    duration: 80,
    bpm: 100,
    bpmSource: 'freqblog',
  });
  const chart = newChart(song.id, parseLyrics('[00:00.00]First\n[00:20.00]Next\n[00:40.00]Again'));
  chart.reviewed = true;
  chart.content.bpm = 100;
  chart.content.bpmAuto = true;
  chart.content.sections = chart.source.lines.map((line, i) =>
    newSection('Part ' + i, i ? 'verse' : 'intro', [line]),
  );
  const library = emptyLibrary();
  prepare?.(chart, song, library);
  library.songs.push(song);
  library.charts.push(chart);
  await page.route('**/api/music?**', (route) => {
    const action = new URL(route.request().url()).searchParams.get('action');
    if (action === 'beats' && beatFailures-- > 0)
      return route.fulfill({
        status: 429,
        headers: { 'Retry-After': '0' },
        json: { error: 'The music source asked us to slow down. Please retry later.' },
      });
    if (action === 'bpm')
      return route.fulfill({ json: { data: { status: 'miss', bpm: null, source: null } } });
    const beats = Array.from({ length: 188 }, (_, i) =>
      i < 32 ? (i * 60) / 96 : 20 + ((i - 32) * 60) / 156,
    );
    return route.fulfill({
      json: {
        data:
          action === 'beats' && withBeats
            ? { mbid: 'test', sequences: [beats, beats.map((b) => b + 0.03)] }
            : [],
      },
    });
  });
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'timing.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        format: 'drumcharter-project',
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        library,
      }),
    ),
  });
  await page.getByRole('button', { name: 'Import safely', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto('/charts/' + chart.id + '/edit');
  await expect(page.getByRole('heading', { name: song.title })).toBeVisible();
  return chart.id;
}
