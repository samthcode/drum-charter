import { expect, test, type Browser, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { cutAtLine, upsertLyricCue } from '../src/lib/cut';
import { newDrumSheet, type DrumSheet } from '../src/lib/drums';
import { matchSource, type LyricsMatch } from '../src/lib/lyrics';
import { emptyLibrary, newChart, newSection, newSong, uid, type Library } from '../src/lib/model';
import { parseLyrics } from '../src/lib/sectioning';
import { moreAction, pillAtRest, seeWhatIsThere } from './pill-helpers';
import { drumWav } from './reference-fixture';

const WORDS = [
  ...['Morning rattles gently past', 'Copper kettles hum politely', 'Nobody answers the doorbell'],
  ...['Lanterns over water', 'Carry every whisper home', 'Lanterns over water, slow'],
];
const record: LyricsMatch = {
  id: 4321,
  title: 'Lanterns',
  artist: 'The Fixtures',
  album: '',
  duration: 180,
  instrumental: false,
  lyrics: WORDS.join('\n'),
  timedLyrics: WORDS.map((line, i) => `[00:${10 + i * 5}.00]${line}`).join('\n'),
};

function groove(name: string): DrumSheet {
  const sheet = newDrumSheet('4/4');
  sheet.name = name;
  sheet.bars[0][0].hits.push({ tick: 0, drum: 'kick' });
  sheet.bars[0][1].hits.push({ tick: 0, drum: 'snare' });
  return sheet;
}

/** A song with LRCLIB's lyrics, one with typed lyrics and one with none, in a set, and a score. */
function fixture() {
  const library = emptyLibrary();
  const matched = { ...newSong('Lanterns', 'The Fixtures'), duration: 180 };
  const lanterns = newChart(matched.id, matchSource(record));
  lanterns.content.sections = [];
  cutAtLine(lanterns, 0);
  cutAtLine(lanterns, 3);
  Object.assign(lanterns.content, { bpm: 122, bpmAuto: false });
  Object.assign(lanterns.content.sections[0], { role: 'verse', bars: 12, notes: 'Hats only' });
  Object.assign(lanterns.content.sections[1], { role: 'chorus', bars: 8 });
  lanterns.content.sections[1].sheets = [groove('Porch groove')];
  upsertLyricCue(lanterns, {
    line: 4,
    placement: 'end',
    text: 'Crash here',
    sheets: [groove('Cue fill')],
  });
  const typed = newSong('Paper Satellites', 'Mira Vale');
  const satellites = newChart(
    typed.id,
    parseLyrics('Paper satellites above\nTurning slowly', 'manual'),
  );
  satellites.content.sections = [];
  cutAtLine(satellites, 0);
  const bare = newSong('Afterglow', 'Southbound');
  const afterglow = newChart(bare.id);
  afterglow.content.sections = [{ ...newSection('Intro', 'intro'), bars: 4 }];
  const pairs = [
    { song: matched, chart: lanterns },
    { song: typed, chart: satellites },
    { song: bare, chart: afterglow },
  ];
  for (const { song, chart } of pairs) {
    chart.reviewed = true;
    library.songs.push(song);
    library.charts.push(chart);
  }
  const setlist = {
    id: uid(),
    name: 'Friday Night',
    notes: 'Keep it moving.',
    updatedAt: new Date().toISOString(),
    entries: pairs.map(({ chart }, i) => ({
      id: uid(),
      chartId: chart.id,
      versionId: '',
      note: i === 1 ? 'Straight in' : '',
    })),
  };
  library.versions = pairs.map(({ song, chart }, i) => ({
    id: (setlist.entries[i].versionId = uid()),
    chartId: chart.id,
    song: structuredClone(song),
    number: 1,
    createdAt: new Date().toISOString(),
    content: structuredClone(chart.content),
    source: structuredClone(chart.source),
    lyricsPermitted: true,
    attribution: '',
    sourceWarnings: [],
  }));
  library.setlists.push(setlist);
  library.sheetMusic = [groove('Pocket')];
  return { library, lanterns, satellites, setlist };
}

const saved = (page: Page) =>
  expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
async function importLibrary(page: Page, library: Library) {
  await musicApi(page);
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'share.json',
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
  await page.getByRole('button', { name: 'Import safely' }).click();
  await saved(page);
}

/** LRCLIB as the app reaches it: with the record, or, `down`, with nothing at all. */
async function musicApi(
  page: Page,
  lrclib: { down?: boolean; empty?: boolean; held?: Promise<void> } = {},
) {
  const asked: string[] = [];
  let open = 0;
  await page.route('**/api/music?**', async (route) => {
    const action = new URL(route.request().url()).searchParams.get('action')!;
    if (!action.startsWith('lyrics')) return route.fulfill({ json: { data: [] } });
    asked.push(open ? `${action} while another was open` : action);
    open++;
    await new Promise((resolve) => setTimeout(resolve, 150));
    await lrclib.held;
    open--;
    if (lrclib.down) return route.abort();
    const answer = lrclib.empty ? null : record;
    return route.fulfill({
      json: { data: action === 'lyrics-by-id' ? answer : answer ? [answer] : [] },
    });
  });
  return asked;
}

const sheetOf = (page: Page, title: string) =>
  page.getByRole('dialog', { name: `Share ${title}`, exact: true });
const notice = (page: Page) => page.getByRole('dialog', { name: 'A quick note on lyrics' });
async function acceptNotice(page: Page) {
  await expect(notice(page)).toBeVisible();
  await seeWhatIsThere(page);
  await notice(page).getByRole('button', { name: 'Continue' }).click();
}
const lyricsNoticeSeen = (page: Page) =>
  page.evaluate(
    () =>
      JSON.parse(localStorage.getItem('drumcharter:prefs:v1') ?? '{}').lyricsNoticeSeen ?? false,
  );
const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());
const code = (page: Page, title: string) =>
  sheetOf(page, title).getByRole('img', { name: `QR code for ${title}` });

/** Everything in the library kept on the device, or null before there is one. */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const found = (await indexedDB.databases()).filter(({ name }) => name);
    const rows: unknown[] = [];
    for (const { name } of found) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const opening = indexedDB.open(name!);
        opening.onsuccess = () => resolve(opening.result);
        opening.onerror = () => reject(opening.error);
      });
      for (const store of db.objectStoreNames)
        rows.push(
          await new Promise((resolve) => {
            const all = db.transaction(store).objectStore(store).getAll();
            all.onsuccess = () => resolve(all.result);
          }),
        );
      db.close();
    }
    return JSON.stringify(rows);
  });

async function openShare(page: Page, chartId: string, title: string) {
  await page.goto(`/charts/${chartId}/edit`);
  await moreAction(page, 'Share');
  await expect(code(page, title)).toBeVisible();
  await seeWhatIsThere(page);
}
const copyLink = (page: Page, title: string) =>
  sheetOf(page, title).getByRole('button', { name: 'Copy link', exact: true }).click();

/** Someone else, with nothing in their library. */
async function recipient(browser: Browser, lrclib?: Parameters<typeof musicApi>[1]) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const asked = await musicApi(page, lrclib);
  return { context, page, asked };
}

test.beforeEach(({ context }) => context.grantPermissions(['clipboard-read', 'clipboard-write']));

test('a chart is shared with its lyrics to be matched, or without, and read by someone else', async ({
  page,
  browser,
}) => {
  const { library, lanterns } = fixture();
  await importLibrary(page, library);
  await openShare(page, lanterns.id, 'Lanterns');
  const sheet = sheetOf(page, 'Lanterns');
  await expect(sheet).toContainText('Point a camera to open read-only');
  const choice = sheet.getByRole('group', { name: 'Lyrics' });
  await expect(choice.getByRole('button', { name: 'Match lyrics' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // Another choice is another code.
  const drawn = () => code(page, 'Lanterns').locator('path').getAttribute('d');
  const withLyrics = await drawn();
  await choice.getByRole('button', { name: 'Chart only' }).click();
  expect(await drawn()).not.toBe(withLyrics);
  await copyLink(page, 'Lanterns');
  await expect(sheet.getByRole('button', { name: 'Copied' })).toBeVisible();
  const bare = await clipboard(page);
  await choice.getByRole('button', { name: 'Match lyrics' }).click();

  // The words themselves are never in the link, and the note on lyrics comes first.
  await copyLink(page, 'Lanterns');
  await acceptNotice(page);
  await expect(sheet.getByRole('button', { name: 'Copied' })).toBeVisible();
  const link = await clipboard(page);
  expect(link).not.toBe(bare);
  expect(new URL(link).pathname).toBe('/s');

  const { context, page: other, asked } = await recipient(browser);
  await other.goto(link);
  await expect(other.getByRole('heading', { name: 'Lanterns' })).toBeVisible();
  await expect(other.getByText('Hats only')).toBeVisible();
  await expect(other.getByText('Read-only · Lyrics matched')).toBeVisible();
  expect(asked).toEqual(['lyrics-by-id']);
  await expect(other.getByRole('button', { name: 'More chart actions' })).toHaveCount(0);

  // Reading it, in both views, keeps nothing.
  await other.getByRole('button', { name: /Change view/ }).click();
  await other.getByRole('button', { name: 'Lyrics', exact: true }).click();
  await expect(other.locator('.lyric-sheet')).toContainText(WORDS[4]);
  expect(await stored(other)).not.toContain('Lanterns');
  expect(new URL(other.url()).hash).toBe(new URL(link).hash);

  await other.getByRole('button', { name: 'Save to library' }).click();
  await expect(other).toHaveURL(/\/charts\/[\w-]+\/edit$/);
  await expect(other.getByText('Chart saved to your library', { exact: true })).toBeVisible();
  await expect.poll(() => stored(other)).toContain('Lanterns');
  await other.reload();
  await expect(other.getByText('Hats only')).toBeVisible();
  const kept = await stored(other);
  for (const part of [...WORDS, 'Porch groove', 'Crash here', 'Cue fill'])
    expect(kept).toContain(part);

  // The same link knows it is already there.
  await other.goto(link);
  await other.getByRole('link', { name: 'Open in library' }).click();
  await expect(other).toHaveURL(/\/charts\/[\w-]+\/edit$/);
  await context.close();
});

test('the note on lyrics comes before typed lyrics are copied, and can leave them out', async ({
  page,
}) => {
  const { library, satellites } = fixture();
  await importLibrary(page, library);
  await openShare(page, satellites.id, 'Paper Satellites');
  const sheet = sheetOf(page, 'Paper Satellites');
  await expect(sheet.getByRole('button', { name: 'Include lyrics' })).toBeVisible();
  await page.evaluate(() => navigator.clipboard.writeText('untouched'));
  await copyLink(page, 'Paper Satellites');
  await expect(notice(page)).toBeVisible();
  expect(await clipboard(page)).toBe('untouched');
  await seeWhatIsThere(page);
  await notice(page).getByRole('button', { name: 'Without lyrics' }).click();
  await expect(sheet.getByRole('button', { name: 'Copied' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Chart only' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(await lyricsNoticeSeen(page)).toBe(false);

  await page.goto(await clipboard(page));
  await expect(page.getByRole('heading', { name: 'Paper Satellites' })).toBeVisible();
  await expect(page.getByText('Read-only. Save it to make it yours.')).toBeVisible();
  await expect(page.getByText('Turning slowly')).toHaveCount(0);
});

test('the phone’s own share sheet gets the link', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.share = async (data) => {
      (window as unknown as { shared: unknown }).shared = data;
    };
  });
  const { library } = fixture();
  await importLibrary(page, library);
  await page.goto('/sheet-music');
  await page.getByRole('button', { name: 'Pocket 4/4 · 1 bar', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Pocket', exact: true })
    .getByRole('button', { name: 'Share', exact: true })
    .click();
  await expect(code(page, 'Pocket')).toBeVisible();
  await seeWhatIsThere(page);
  await sheetOf(page, 'Pocket').getByRole('button', { name: 'Share link' }).click();
  const shared = await page.evaluate(
    () => (window as unknown as { shared: { title: string; url: string } }).shared,
  );
  expect(shared.title).toBe('Pocket');
  expect(shared.url).toContain('/s#');
  // A score has no lyrics to choose about, or to be told about.
  await expect(sheetOf(page, 'Pocket').getByRole('group', { name: 'Lyrics' })).toHaveCount(0);
  await expect(notice(page)).toHaveCount(0);
});

test('a shared score plays on the page and is saved to Sheet Music', async ({ page, browser }) => {
  const { library } = fixture();
  await importLibrary(page, library);
  await page.goto('/sheet-music');
  await page.getByRole('button', { name: 'Pocket 4/4 · 1 bar', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Pocket', exact: true })
    .getByRole('button', { name: 'Share', exact: true })
    .click();
  await expect(code(page, 'Pocket')).toBeVisible();
  await seeWhatIsThere(page);
  await copyLink(page, 'Pocket');
  await expect(sheetOf(page, 'Pocket').getByRole('button', { name: 'Copied' })).toBeVisible();

  const { context, page: other } = await recipient(browser);
  await other.goto(await clipboard(page));
  await expect(other.getByRole('heading', { name: 'Pocket' })).toBeVisible();
  await expect(other.getByRole('img', { name: /Snare/ })).toBeVisible();
  await expect(other.getByRole('button', { name: 'Start from bar 1' })).toBeVisible();
  await expect(other.getByRole('button', { name: /Edit bar/ })).toHaveCount(0);
  await other.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(other.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();

  // Full screen has an address of its own, and hands the link's back.
  const address = other.url();
  await other.getByRole('button', { name: 'Play full screen' }).click();
  await expect(other.getByRole('dialog', { name: 'Pocket' })).toBeVisible();
  await other.goBack();
  await expect(other.getByRole('dialog', { name: 'Pocket' })).toHaveCount(0);
  await expect(other).toHaveURL(address);
  await expect(other.getByRole('heading', { name: 'Pocket' })).toBeVisible();

  await other.getByRole('button', { name: 'Save to library' }).click();
  await expect(other).toHaveURL(/\/sheet-music$/);
  await expect(
    other.getByRole('button', { name: 'Pocket 4/4 · 1 bar', exact: true }),
  ).toBeVisible();
  await context.close();
});

test('a setlist is shared, read song by song and saved with its lyrics', async ({
  page,
  browser,
}) => {
  const { library, setlist } = fixture();
  await importLibrary(page, library);
  await page.goto(`/setlists/${setlist.id}`);
  await page.getByRole('button', { name: 'Setlist options', exact: true }).click();
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(code(page, 'Friday Night')).toBeVisible();
  // Typed lyrics go in the link and the others do not, so neither name would be true of both.
  await expect(
    sheetOf(page, 'Friday Night').getByRole('button', { name: 'With lyrics' }),
  ).toBeVisible();
  await seeWhatIsThere(page);
  await copyLink(page, 'Friday Night');
  await acceptNotice(page);
  await expect(sheetOf(page, 'Friday Night').getByRole('button', { name: 'Copied' })).toBeVisible();

  const { context, page: other, asked } = await recipient(browser);
  await other.goto(await clipboard(page));
  await expect(other.getByRole('heading', { name: 'Friday Night' })).toBeVisible();
  const order = other.getByRole('list', { name: 'Running order' });
  await expect(order.getByRole('listitem')).toHaveCount(3);
  await expect(order).toContainText('Straight in');
  await expect(other.getByText('Read-only · Lyrics matched')).toBeVisible();
  expect(asked.filter((ask) => ask.includes('while'))).toEqual([]);

  await order.getByRole('link', { name: /Lanterns/ }).click();
  await expect(other.getByText('Hats only')).toBeVisible();
  await other.getByRole('button', { name: /Next song: Up next Paper Satellites/ }).click();
  await expect(other.getByRole('heading', { name: 'Paper Satellites' })).toBeVisible();
  await expect(other).toHaveURL(/\/s\?song=2#/);
  await other.reload();
  await expect(other.getByRole('heading', { name: 'Paper Satellites' })).toBeVisible();
  await other.getByRole('link', { name: 'Friday Night' }).click();
  await expect(order).toBeVisible();
  expect(await stored(other)).not.toContain('Friday Night');

  await other.getByRole('button', { name: 'Save to library' }).click();
  await expect(other).toHaveURL(/\/setlists\/[\w-]+$/);
  await expect.poll(() => stored(other)).toContain('Friday Night');
  const kept = await stored(other);
  for (const part of [...WORDS, 'Turning slowly', 'Straight in']) expect(kept).toContain(part);
  await context.close();
});

test('with no lyrics to be had the chart is still there to read, and to save', async ({
  page,
  browser,
}) => {
  const { library, lanterns } = fixture();
  await importLibrary(page, library);
  await openShare(page, lanterns.id, 'Lanterns');
  await copyLink(page, 'Lanterns');
  await acceptNotice(page);
  await expect(sheetOf(page, 'Lanterns').getByRole('button', { name: 'Copied' })).toBeVisible();
  const link = await clipboard(page);

  const lrclib = { down: true, empty: false };
  const { context, page: other } = await recipient(browser, lrclib);
  await other.goto(link);
  await expect(other.getByText('Hats only')).toBeVisible();
  await expect(other.getByText(/Lyrics can’t be reached/)).toBeVisible();
  // The fill on a lyric line has nowhere to go but Sheet Music.
  await expect(other.getByText(/1 drum score on it will go to Sheet Music/)).toBeVisible();
  lrclib.down = false;
  await other.getByRole('button', { name: 'Try again' }).click();
  await expect(other.getByText('Read-only · Lyrics matched')).toBeVisible();
  lrclib.empty = true;
  await other.reload();
  await expect(other.getByText(/No matching lyrics were found/)).toBeVisible();
  await other.getByRole('button', { name: 'Save to library' }).click();
  await expect(other.getByText('Chart saved to your library, without its lyrics')).toBeVisible();
  await expect(other.getByText('Hats only')).toBeVisible();
  await expect.poll(() => stored(other)).toContain('Cue fill');
  expect(await stored(other)).not.toContain(WORDS[4]);
  await context.close();
});

test('saving waits for lyrics still being matched, unless told not to', async ({
  page,
  browser,
}) => {
  const { library, lanterns } = fixture();
  await importLibrary(page, library);
  await openShare(page, lanterns.id, 'Lanterns');
  await copyLink(page, 'Lanterns');
  await acceptNotice(page);
  await expect(sheetOf(page, 'Lanterns').getByRole('button', { name: 'Copied' })).toBeVisible();
  const link = await clipboard(page);

  for (const patient of [true, false]) {
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    const { context, page: other } = await recipient(browser, { held });
    await other.goto(link);
    // The chart is there to read, and to look at in focus, before any lyrics are.
    await expect(other.getByText('Hats only')).toBeVisible();
    await other.getByRole('button', { name: 'Focus view' }).click();
    await other.getByRole('button', { name: 'Exit focus view' }).click();
    expect(new URL(other.url()).hash).toBe(new URL(link).hash);
    await other.getByRole('button', { name: 'Save to library' }).click();
    await expect(other.getByText('Saving once lyrics are matched…')).toBeVisible();
    if (patient) answer();
    else await other.getByRole('button', { name: 'Save now' }).click();
    await expect(other).toHaveURL(/\/charts\/[\w-]+\/edit$/);
    await expect.poll(() => stored(other)).toContain('Hats only');
    expect((await stored(other)).includes(WORDS[4])).toBe(patient);
    answer();
    await context.close();
  }
});

test('a setlist too large for a link is offered as a backup', async ({ page }) => {
  const { library, setlist } = fixture();
  const song = library.songs[0];
  for (let i = 0; i < 90; i++) {
    const chart = newChart(song.id);
    const note = Array.from({ length: 6 }, () => uid()).join(' ');
    chart.content.sections = [{ ...newSection('Intro', 'intro'), notes: note }];
    library.charts.push(chart);
    const version = { ...library.versions[2], id: uid(), chartId: chart.id };
    library.versions.push({ ...version, content: structuredClone(chart.content) });
    setlist.entries.push({ id: uid(), chartId: chart.id, versionId: version.id, note: '' });
  }
  await importLibrary(page, library);
  await page.goto(`/setlists/${setlist.id}`);
  await page.getByRole('button', { name: 'Setlist options', exact: true }).click();
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const sheet = sheetOf(page, 'Friday Night');
  await expect(sheet).toContainText('Too large for a share link.');
  await expect(sheet.getByRole('button', { name: /link/i })).toHaveCount(0);
  await seeWhatIsThere(page);
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    sheet.getByRole('button', { name: 'Download backup' }).click(),
  ]);
  const backup = JSON.parse((await readFile((await file.path())!)).toString()) as {
    library: Library;
  };
  expect(backup.library.setlists[0].entries).toHaveLength(93);
});

test('a damaged link says so, and leads home', async ({ page }) => {
  for (const address of ['/s', '/s#', '/s#1.not-a-real-share', '/s#%E0%A4%A']) {
    await page.goto('about:blank');
    await page.goto(address);
    await expect(
      page.getByRole('heading', { name: 'This share link looks incomplete or damaged.' }),
    ).toBeVisible();
  }
  await page.getByRole('link', { name: 'Return to your library' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('the share sheet and the shared pages fit a phone, either way up', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { library, lanterns } = fixture();
  await importLibrary(page, library);
  await openShare(page, lanterns.id, 'Lanterns');
  await copyLink(page, 'Lanterns');
  await acceptNotice(page);
  await expect(sheetOf(page, 'Lanterns').getByRole('button', { name: 'Copied' })).toBeVisible();
  const link = await clipboard(page);
  const fits = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    );
  for (const size of [
    { width: 360, height: 780 },
    { width: 667, height: 375 },
    { width: 667, height: 331 },
  ]) {
    await page.setViewportSize(size);
    await openShare(page, lanterns.id, 'Lanterns');
    const sheet = sheetOf(page, 'Lanterns');
    const plate = (await code(page, 'Lanterns').boundingBox())!;
    const bar = (await sheet.locator('.pill-sheet-bar').boundingBox())!;
    expect(plate.y).toBeGreaterThanOrEqual(0);
    expect(plate.y + plate.height).toBeLessThanOrEqual(bar.y + 1);
    await page.goto('about:blank');
    await page.goto(link);
    const save = page.getByRole('button', { name: 'Save to library' });
    await expect(save).toBeInViewport({ ratio: 1 });
    await pillAtRest(page);
    expect(await fits()).toBe(true);
  }
});

test('the share sheet notes local audio and YouTube links that stay on this device', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { library, lanterns, setlist } = fixture();
  library.songs[0].youtubeId = 'aB3_dE-9xyZ';
  await importLibrary(page, library);

  // YouTube link alone on a chart.
  await openShare(page, lanterns.id, 'Lanterns');
  await expect(sheetOf(page, 'Lanterns')).toContainText('The YouTube link stays on this device.');
  await sheetOf(page, 'Lanterns')
    .getByRole('button', { name: 'Close dialog', exact: true })
    .click();
  await pillAtRest(page);

  // Add a local audio file to the same song and check both chart and setlist share sheets.
  await moreAction(page, /^Reference audio/);
  const mediaSheet = page.getByRole('dialog', { name: 'Reference audio & video' });
  await mediaSheet.getByLabel('Audio file').setInputFiles(drumWav({ bpm: 120, seconds: 4 }));
  await expect(mediaSheet.getByText('rehearsal take.wav')).toBeVisible();
  await mediaSheet.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await pillAtRest(page);

  for (const size of [
    { width: 360, height: 780 },
    { width: 667, height: 375 },
    { width: 667, height: 331 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(size);
    await openShare(page, lanterns.id, 'Lanterns');
    const sheet = sheetOf(page, 'Lanterns');
    await expect(sheet).toContainText('The audio file and YouTube link stay on this device.');
    const plate = (await code(page, 'Lanterns').boundingBox())!;
    const bar = (await sheet.locator('.pill-sheet-bar').boundingBox())!;
    expect(plate.y).toBeGreaterThanOrEqual(0);
    expect(plate.y + plate.height).toBeLessThanOrEqual(bar.y + 1);
  }

  // Setlist counts unique songs with local audio and YouTube links.
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(`/setlists/${setlist.id}`);
  await page.getByRole('button', { name: 'Setlist options', exact: true }).click();
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(code(page, 'Friday Night')).toBeVisible();
  await expect(sheetOf(page, 'Friday Night')).toContainText(
    '1 audio file and 1 YouTube link stay on this device.',
  );
});
