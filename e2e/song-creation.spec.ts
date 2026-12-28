import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { moreAction, skipOnboarding, switchSheetView } from './pill-helpers';

test.beforeEach(({ page }) => skipOnboarding(page));

const song = {
  id: 'catalog-test',
  title: 'Morning Road',
  artist: 'Test Artist',
  album: 'Test Album',
  duration: 120,
  provider: 'itunes',
  providerId: '123',
  sourceUrl: '',
  version: '',
  instrumental: false,
  previewMatch: null,
};
const edition = {
  id: 1,
  title: 'Morning Road',
  artist: 'Test Artist',
  album: 'Test Album',
  duration: 120,
  instrumental: false,
  lyrics:
    '[Verse]\nMorning on the road\nCarry all the light\n[Chorus]\nBring the morning home\nKeep the fire bright',
  timedLyrics:
    '[00:02.00]Morning on the road\n[00:06.00]Carry all the light\n[00:10.00]Bring the morning home\n[00:14.00]Keep the fire bright',
};

test('new chart choices focus existing search and create a named chart with an optional artist', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
  await page.getByRole('button', { name: 'Search for a song', exact: true }).click();
  await expect(
    page.getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true }),
  ).toBeFocused();
  await page.getByRole('button', { name: 'New chart', exact: true }).last().click();
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByLabel('Song name').fill('Rehearsal idea');
  await page.getByLabel('Artist (optional)').fill('Our band');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Rehearsal idea', exact: true })).toBeVisible();
  await expect(page.locator('.sheet-meta')).toContainText('Our band');
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Rehearsal idea', exact: true })).toBeVisible();
});

test('catalog creation arrives sectioned, hides timecodes, allows another title and restores original', async ({
  page,
}) => {
  const lyricQueries: string[] = [];
  await page.route('**/api/music?**', async (route) => {
    const query = new URL(route.request().url()).searchParams;
    const lyrics = query.get('action') === 'lyrics';
    if (lyrics) lyricQueries.push(query.get('title') ?? '');
    // Another title finds another edition: the one already in use would change nothing.
    const found = query.get('title') === 'Alternate title' ? alternate : edition;
    await route.fulfill({ json: { data: lyrics ? [found] : [song] } });
  });
  const alternate = {
    ...edition,
    id: 3,
    album: 'Alternate',
    lyrics: `${edition.lyrics}\nOne more morning`,
    timedLyrics: `${edition.timedLyrics}\n[00:18.00]One more morning`,
  };
  await page.goto('/');
  await page
    .getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true })
    .fill('Morning');
  await page.getByRole('button', { name: /Morning Road/ }).click();
  await expect(page.getByRole('heading', { name: 'Morning Road', exact: true })).toBeVisible();
  await expect(page.locator('.timeline-row')).toHaveCount(2);
  const downloadPromise = page.waitForEvent('download');
  await moreAction(page, 'Download project');
  const download = await downloadPromise;
  const backup = JSON.parse(await readFile((await download.path())!, 'utf8'));
  expect(backup.schemaVersion).toBe(1);
  expect(backup.library.charts[0].source.lines.map((line: { time: number }) => line.time)).toEqual([
    2, 6, 10, 14,
  ]);
  expect(backup.library.charts[0].source.timing.raw).toBe(edition.timedLyrics);
  expect(backup.library.charts[0].source.raw).not.toContain('[00:');
  await switchSheetView(page, 'Lyrics');
  await expect(page.locator('.lyric-sheet')).toContainText('Morning on the road');
  await expect(page.locator('.lyric-sheet')).not.toContainText('[00:');
  await moreAction(page, 'Find lyrics');
  await page.getByLabel('Song title', { exact: true }).fill('Alternate title');
  await page.getByRole('option', { name: /Morning Road.*Test Artist/ }).click();
  await expect(page.getByRole('region', { name: 'Selected lyrics' })).not.toContainText('[00:');
  await page.getByRole('button', { name: 'Use these lyrics' }).click();
  expect(lyricQueries.at(-1)).toBe('Alternate title');
  await moreAction(page, /^(Add|Edit) lyrics/);
  const editLyrics = page.getByRole('dialog', { name: 'Edit lyrics', exact: true });
  await editLyrics.getByRole('textbox', { name: 'Song lyrics', exact: true }).fill('Changed words');
  await editLyrics.getByRole('button', { name: 'Save lyrics', exact: true }).click();
  await moreAction(page, 'Undo');
  await expect(page.locator('.lyric-sheet')).toContainText('Morning on the road');
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.lyric-sheet')).toContainText('Morning on the road');
});

test('catalog creation leaves sections to the chart when Find sections is Never', async ({
  page,
}) => {
  await page.route('**/api/music?**', async (route) => {
    const lyrics = new URL(route.request().url()).searchParams.get('action') === 'lyrics';
    await route.fulfill({ json: { data: lyrics ? [edition] : [song] } });
  });
  await page.addInitScript(() => {
    localStorage.setItem('drumcharter:prefs:v1', JSON.stringify({ autoDetectLyrics: 'manual' }));
  });
  await page.goto('/');
  await page
    .getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true })
    .fill('Morning');
  await page.getByRole('button', { name: /Morning Road/ }).click();
  await expect(page.getByRole('heading', { name: 'Morning Road', exact: true })).toBeVisible();
  await expect(page.locator('.lyric-sheet')).toContainText('Morning on the road');
  await expect(page.locator('.timeline-row')).toHaveCount(0);
});

test('catalog creation waits for the Find sections button when the setting is Ask', async ({
  page,
}) => {
  await page.route('**/api/music?**', async (route) => {
    const lyrics = new URL(route.request().url()).searchParams.get('action') === 'lyrics';
    await route.fulfill({ json: { data: lyrics ? [edition] : [song] } });
  });
  await page.addInitScript(() => {
    localStorage.setItem('drumcharter:prefs:v1', JSON.stringify({ autoDetectLyrics: 'chip' }));
  });
  await page.goto('/');
  await page
    .getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true })
    .fill('Morning');
  await page.getByRole('button', { name: /Morning Road/ }).click();
  await expect(page.locator('.lyric-sheet')).toContainText('Morning on the road');
  await expect(page.locator('.timeline-row')).toHaveCount(0);
  await page.getByRole('button', { name: 'Find sections', exact: true }).click();
  await expect(page.locator('.timeline-row')).toHaveCount(2);
  await expect(page.locator('.timeline-row button').first()).toBeFocused();
});

test('a song cued under Ask is sectioned once Find sections is Automatically, keeping its cues', async ({
  page,
}) => {
  await page.route('**/api/music?**', async (route) => {
    const lyrics = new URL(route.request().url()).searchParams.get('action') === 'lyrics';
    await route.fulfill({ json: { data: lyrics ? [edition] : [song] } });
  });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('prefs-set')) {
      sessionStorage.setItem('prefs-set', '1');
      localStorage.setItem('drumcharter:prefs:v1', JSON.stringify({ autoDetectLyrics: 'chip' }));
    }
  });
  await page.goto('/');
  await page
    .getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true })
    .fill('Morning');
  await page.getByRole('button', { name: /Morning Road/ }).click();
  await expect(page.locator('.lyric-sheet')).toContainText('Morning on the road');
  await page.getByRole('button', { name: 'Edit cues', exact: true }).click();
  await page
    .getByRole('button', { name: 'Add cue to line 1: Morning on the road', exact: true })
    .click();
  const cueSheet = page.getByRole('dialog', { name: 'Add lyric cue', exact: true });
  await cueSheet.getByLabel('Cue note').fill('Rim click on 4');
  await cueSheet.getByRole('button', { name: 'Add cue', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();

  await page.evaluate(() =>
    localStorage.setItem('drumcharter:prefs:v1', JSON.stringify({ autoDetectLyrics: 'auto' })),
  );
  await page.reload();
  // Detected sections, not a leftover placeholder, and the written cue stays.
  await expect(page.locator('.timeline-row')).toHaveCount(2);
  await switchSheetView(page, 'Lyrics');
  await expect(page.locator('.lyric-sheet')).toContainText('Rim click on 4');
});

test('a provider failure still opens a usable chart with lyric search available', async ({
  page,
}) => {
  await page.route('**/api/music?**', (route) =>
    new URL(route.request().url()).searchParams.get('action') === 'lyrics'
      ? route.fulfill({ status: 503, json: { error: 'Provider unavailable' } })
      : route.fulfill({ json: { data: [song] } }),
  );
  await page.goto('/');
  await page
    .getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true })
    .fill('Morning');
  await page.getByRole('button', { name: /Morning Road/ }).click();
  await expect(page.getByRole('heading', { name: 'Morning Road', exact: true })).toBeVisible();
  await moreAction(page, 'Find lyrics');
  await expect(page.getByRole('dialog', { name: 'Choose lyrics', exact: true })).toBeVisible();
});

for (const path of ['/', '/settings', 'chart']) {
  test(`search handoff focuses within the tap on ${path}`, async ({ page }) => {
    await page.goto(path === 'chart' ? '/' : path);
    if (path === 'chart') {
      await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
      await page.getByRole('button', { name: 'Start from scratch' }).click();
      await page.getByLabel('Song name').fill('Focus test');
      await page.getByRole('button', { name: 'Create chart', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Focus test', exact: true })).toBeVisible();
    }
    await page.evaluate(() => {
      const state = { clicking: false, focusDuringClick: false };
      Object.assign(window, { searchFocusCheck: state });
      document.addEventListener(
        'click',
        () => {
          state.clicking = true;
          setTimeout(() => {
            state.clicking = false;
          }, 0);
        },
        true,
      );
      const focus = HTMLInputElement.prototype.focus;
      HTMLInputElement.prototype.focus = function (...args) {
        if (this.getAttribute('aria-label') === 'Search songs, setlists or create')
          state.focusDuringClick = state.clicking;
        focus.apply(this, args);
      };
    });
    if (path === '/') {
      await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
    } else {
      await page.getByRole('button', { name: 'Open menu', exact: true }).click();
      await page
        .getByRole('dialog', { name: 'Menu', exact: true })
        .getByRole('button', { name: 'New chart', exact: true })
        .click();
    }
    await page.getByRole('button', { name: 'Search for a song', exact: true }).click();
    await expect(
      page.getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true }),
    ).toBeFocused();
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { searchFocusCheck: { focusDuringClick: boolean } })
            .searchFocusCheck.focusDuringClick,
      ),
    ).toBe(true);
    await page
      .getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true })
      .pressSequentially('Morning', { delay: 30 });
    await expect(
      page.getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true }),
    ).toHaveValue('Morning');
  });
}

test('command picker browses editions by keyboard, previews lyrics and changes artist', async ({
  page,
}) => {
  const queries: string[] = [];
  const live = {
    ...edition,
    id: 2,
    album: 'Live recording',
    lyrics: 'A different original line',
    timedLyrics: '[00:04.00]A different original line',
  };
  await page.route('**/api/music?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('action') === 'lyrics') queries.push(params.get('artist') ?? '');
    return route.fulfill({
      json: { data: params.get('action') === 'lyrics' ? [edition, live] : [song] },
    });
  });
  await page.goto('/');
  await page
    .getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true })
    .fill('Morning');
  await page.getByRole('button', { name: /Morning Road/ }).click();
  await moreAction(page, 'Find lyrics');
  const query = page.getByRole('combobox', { name: 'Song title' });
  await expect(query).toBeFocused();
  const options = page.getByRole('option');
  await expect(options).toHaveCount(2);
  await query.press('ArrowDown');
  await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true');
  await query.press('ArrowDown');
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(query).toHaveAttribute(
    'aria-activedescendant',
    (await options.nth(1).getAttribute('id'))!,
  );
  await query.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Choose lyrics' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Selected lyrics' })).toHaveText(
    'A different original line',
  );
  await page.getByRole('button', { name: 'Edit lyrics', exact: true }).click();
  await page.getByLabel('Lyrics / outline', { exact: true }).fill('Edited original words');
  await page.getByRole('button', { name: 'Done editing', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Selected lyrics' })).toHaveText(
    'Edited original words',
  );
  await page.getByRole('button', { name: 'Change artist', exact: true }).click();
  const artist = page.getByRole('textbox', { name: 'Artist', exact: true });
  await expect(artist).toBeFocused();
  await artist.fill('Another artist');
  await artist.press('Enter');
  await expect(query).toBeFocused();
  await expect.poll(() => queries.at(-1)).toBe('Another artist');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
});

test('command picker supports manual lyrics when no edition is found', async ({ page }) => {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByLabel('Song name').fill('Manual lyrics');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await moreAction(page, 'Find lyrics');
  await page.getByLabel('Lyrics / outline', { exact: true }).fill('[Verse]\nOriginal test words');
  await page.getByRole('button', { name: 'Use these lyrics', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Choose lyrics' })).toHaveCount(0);
  await switchSheetView(page, 'Lyrics');
  await expect(page.locator('.lyric-sheet')).toContainText('Original test words');
});

async function createWithSlowTiming(page: import('@playwright/test').Page, delay: 'beats' | 'bpm') {
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const beats = Array.from({ length: 292 }, (_, i) =>
    i < 32 ? (i * 60) / 96 : 20 + ((i - 32) * 60) / 156,
  );
  await page.route('**/api/music?**', async (route) => {
    const action = new URL(route.request().url()).searchParams.get('action');
    if (action === delay) await waiting;
    const data =
      action === 'search'
        ? [song]
        : action === 'lyrics'
          ? [
              {
                ...edition,
                timedLyrics:
                  '[00:00.00]Morning on the road\n[00:10.00]Carry all the light\n[00:20.00]Bring the morning home\n[00:30.00]Keep the fire bright',
              },
            ]
          : action === 'bpm'
            ? { status: 'found', source: 'freqblog', bpm: 100 }
            : action === 'beats' && delay === 'beats'
              ? { mbid: 'test', sequences: [beats, beats.map((b) => b + 0.03)] }
              : null;
    await route.fulfill({ json: { data } });
  });
  await page.goto('/');
  await page.getByRole('searchbox', { name: 'Search songs, setlists or create' }).fill('Morning');
  await page.getByRole('button', { name: /Morning Road/ }).click();
  const estimating = page.getByRole('status').filter({ hasText: 'Estimating tempo' });
  if (delay === 'bpm') {
    await expect(estimating).toBeVisible();
  } else {
    // The first tempo ends the wait; the beat map refines it in the background.
    await expect(page.locator('.sheet-status-meta')).toContainText('100 BPM');
    await expect(estimating).toBeHidden();
  }
  return release;
}

test('creation fills recording and section tempos once, without confirmation', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const release = await createWithSlowTiming(page, 'beats');
  await expect(page.locator('.sheet-status-meta')).toContainText('100 BPM');
  release();
  await expect(page.locator('.sheet-status-meta')).toHaveText('156 BPM · 4/4');
  await expect(page.getByRole('status').filter({ hasText: 'Estimating tempo' })).toBeHidden();
  await expect(page.locator('.timeline-bpm').first()).toHaveText('96 BPM');
  await expect(page.getByRole('button', { name: /Review timing/ })).toHaveCount(0);
  await moreAction(page, /^Tempo & preview/);
  const input = page.getByLabel('Tempo', { exact: true });
  await input.fill('143');
  await input.press('Enter');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.sheet-status-meta')).toHaveText('143 BPM · 4/4');
  await expect(page.locator('.timeline-bpm').first()).toHaveText('96 BPM');
});

for (const delay of ['beats', 'bpm'] as const) {
  test(`manual tempo wins the ${delay} race and the late prediction remains optional`, async ({
    page,
  }) => {
    const release = await createWithSlowTiming(page, delay);
    await moreAction(page, /^Tempo & preview/);
    const input = page.getByLabel('Tempo', { exact: true });
    await input.fill('131');
    if (delay === 'beats') await input.press('Enter');
    release();
    await expect(
      page.getByRole('dialog').getByRole('status').filter({ hasText: 'Estimating tempo' }),
    ).toBeHidden();
    await expect(input).toHaveValue('131');
    if (delay === 'bpm') await input.press('Enter');
    await page.keyboard.press('Escape');
    const predicted = delay === 'beats' ? 156 : 100;
    await page
      .getByRole('button', { name: new RegExp(`Review timing.*131 → ${predicted} BPM`) })
      .click();
    const review = page.getByRole('dialog', { name: 'Review timing' });
    await review
      .getByRole('button', { name: delay === 'beats' ? 'Keep current' : 'Apply', exact: true })
      .click();
    await expect(page.locator('.sheet-status-meta')).toHaveText(
      `${delay === 'beats' ? 131 : 100} BPM · 4/4`,
    );
    await expect(page.getByRole('button', { name: /Review timing/ })).toHaveCount(0);
  });
}

for (const choice of ['typed', 'confirmed'] as const) {
  test(`a ${choice} count survives a recording estimate arriving during a section edit`, async ({
    page,
  }) => {
    const release = await createWithSlowTiming(page, 'beats');
    await page.getByRole('button', { name: /Edit Chorus 1 bars/ }).click();
    const dialog = page.getByRole('dialog');
    const input = dialog.getByLabel('Bar count or expression');
    if (choice === 'typed') await input.fill('22');
    else await dialog.getByRole('button', { name: /^Confirm \d/ }).click();
    const expected = await input.inputValue();
    const landed = page.waitForResponse((response) => response.url().includes('action=beats'));
    release();
    await landed;
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('.sheet-status-meta')).toHaveText('156 BPM · 4/4');
    await expect(
      page.getByRole('button', { name: new RegExp(`Edit Chorus 1 bars: ${expected}\\b`) }),
    ).toBeVisible();
    await expect(page.getByText(/Kept changes from another tab/)).toHaveCount(0);
  });
}
