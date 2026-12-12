import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { duplicateChart, type Library } from '../src/lib/model';
import { moreAction, switchSheetView } from './pill-helpers';
import { setlistFixture } from './setlist-fixture';

async function saved(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
}

async function importLibrary(page: Page, library: Library) {
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'consistency-v1.json',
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
  await saved(page);
}

async function backup(page: Page) {
  await saved(page);
  await page.goto('/settings/backup');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Back up library', exact: true }).click();
  return JSON.parse(await readFile((await (await downloading).path())!, 'utf8')) as {
    schemaVersion: number;
    library: Library;
  };
}

test('New chart search on /songs focuses the existing search pill without spawning a duplicate dock', async ({
  page,
}) => {
  await page.goto('/songs');
  await page.getByRole('button', { name: 'Open menu', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Menu', exact: true })
    .getByRole('button', { name: 'New chart', exact: true })
    .click();
  await page.getByRole('button', { name: 'Search for a song', exact: true }).click();
  await expect(
    page.getByRole('searchbox', { name: 'Search songs, setlists or create', exact: true }),
  ).toBeFocused();
  await expect(page.locator('.revealed-song-search')).toHaveCount(0);
});

test('Menu lists Recent Songs before the nav cards, and a card navigates and closes the menu', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open menu', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'Menu', exact: true });
  const recentFirst = await menu.evaluate((dialog) => {
    const recent = dialog.querySelector('#drawer-recent');
    const nav = dialog.querySelector('nav[aria-label="Main"]');
    return Boolean(
      recent && nav && recent.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
  expect(recentFirst).toBe(true);
  const nav = menu.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: 'Home', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await nav.getByRole('link', { name: 'Songs', exact: true }).click();
  await expect(page).toHaveURL(/\/songs$/);
  await expect(menu).toHaveCount(0);
});

test('Quick Input renders only its own header without a global topbar', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByLabel('Song name').fill('Single header check');
  await page.getByRole('button', { name: 'Quick input', exact: true }).click();
  await expect(page.locator('[data-quick-input]')).toBeVisible();
  await expect(page.locator('.topbar')).toHaveCount(0);
});

test('Gig view switching between Chart and Lyrics does not mutate chart.view or updatedAt', async ({
  page,
}) => {
  const fixture = setlistFixture();
  const originalChart = fixture.first.chart;
  await importLibrary(page, fixture.library);
  await page.goto(`/setlists/${fixture.setlist.id}/play/${fixture.setlist.entries[0].id}`);
  const dock = page.locator('.gig-dock');
  await dock.getByRole('button', { name: /Change view/ }).click();
  await dock.getByRole('button', { name: 'Lyrics', exact: true }).click();
  await expect(page.locator('.lyric-sheet')).toBeVisible();
  await dock.getByRole('button', { name: /Change view/ }).click();
  await dock.getByRole('button', { name: 'Chart', exact: true }).click();
  await expect(page.locator('.timeline')).toBeVisible();

  const exported = await backup(page);
  const after = exported.library.charts.find((c) => c.id === originalChart.id);
  expect(after?.view).toBe(originalChart.view);
  expect(after?.updatedAt).toBe(originalChart.updatedAt);
});

test('Focus mode Escape closes an open inline text-size slider before exiting Focus mode', async ({
  page,
}) => {
  const fixture = setlistFixture();
  await importLibrary(page, fixture.library);
  await page.goto(`/charts/${fixture.first.chart.id}/edit`);
  await switchSheetView(page, 'Lyrics');
  await page.getByRole('button', { name: 'Focus view', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Exit focus view', exact: true })).toBeVisible();
  await expect(page.locator('.sheet-reading-tools').getByRole('slider')).toHaveCount(0);

  await page.getByRole('button', { name: 'Lyric text size', exact: true }).click();
  const slider = page
    .locator('.sheet-reading-tools')
    .getByRole('slider', { name: 'Text size', exact: true });
  await expect(slider).toBeVisible();
  await expect(slider).toBeFocused();

  // First Escape closes only the inline slider; Focus mode stays active.
  await page.keyboard.press('Escape');
  await expect(page.locator('.sheet-reading-tools').getByRole('slider')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Exit focus view', exact: true })).toBeVisible();

  // Second Escape exits Focus mode.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Focus view', exact: true })).toBeVisible();
});

test('Settings Delete library uses a confirmation modal and Setlists menu supports Duplicate', async ({
  page,
}) => {
  const fixture = setlistFixture();
  await importLibrary(page, fixture.library);

  // Setlists row ActionMenu supports Duplicate setlist without leaving the page.
  await page.goto('/setlists');
  // Each row leads with covers from its songs.
  await expect(
    page
      .getByRole('link', { name: /Friday Night/ })
      .locator('.cover-stack-item')
      .first(),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Manage Friday Night', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Duplicate setlist', exact: true }).click();
  await expect(page.getByRole('link', { name: /Friday Night copy/ })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // Setlist detail page leads with the setlist's cover stack and name.
  await page.goto(`/setlists/${fixture.setlist.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Friday Night' })).toBeVisible();
  expect((await new AxeBuilder({ page }).include('.running-heading').analyze()).violations).toEqual(
    [],
  );

  // Settings is a list of flat pages; Backup & storage gates Delete local library behind a modal.
  await page.goto('/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.goto('/settings/backup');
  await expect(page.getByRole('heading', { level: 1, name: 'Backup & storage' })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole('button', { name: 'Delete local library', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete local library?', exact: true });
  await expect(dialog).toBeVisible();
  const confirm = dialog.getByRole('button', { name: 'Delete local library', exact: true });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('Type DELETE to confirm').fill('DELETE');
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await saved(page);
  await page.goto('/songs');
  await expect(page.getByRole('heading', { name: 'Your songs start here' })).toBeVisible();
});

test('Main arrangement is unified into tabs on /songs and exposed in overflow menus on Song Hub and Chart Sheet', async ({
  page,
}) => {
  const fixture = setlistFixture();
  const studio = fixture.first.chart;
  studio.content.name = 'Studio';
  studio.automaticName = 'custom';
  const live = duplicateChart(studio, 'Live');
  fixture.library.charts.push(live);
  fixture.first.song.mainChartId = studio.id;
  await importLibrary(page, fixture.library);

  // /songs inline preview unifies the main badge into the tab and omits duplicate crown selector.
  await page.goto('/songs');
  const row = page.getByRole('article', { name: fixture.first.song.title, exact: true });
  await expect(row.locator('.song-art')).toBeVisible();
  await row.getByRole('button', { name: /^1 alternative for/ }).click();
  await expect(row.getByRole('button', { name: /Change main chart/ })).toHaveCount(0);
  await row.getByRole('button', { name: 'Make main arrangement: Live', exact: true }).click();
  await expect(row.getByRole('tab', { name: 'Live Main chart', exact: true })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await saved(page);

  // Song Hub overflow menu promotes Studio back to main arrangement.
  await page.goto(`/songs/${fixture.first.song.id}`);
  await page.getByRole('button', { name: 'Manage Studio', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Make main arrangement', exact: true }).click();
  await expect(
    page.getByRole('article', { name: 'Studio arrangement', exact: true }),
  ).toContainText('Main');
  await saved(page);

  // Chart Sheet More menu exposes Make main arrangement when viewing Live (non-main).
  await page.goto(`/charts/${live.id}/edit`);
  await moreAction(page, 'Make main arrangement');
  await saved(page);
  await page.goto('/songs');
  await page
    .getByRole('article', { name: fixture.first.song.title, exact: true })
    .getByRole('link', { name: /^Open main chart/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`/charts/${live.id}/edit$`));
});

test('Sidebar omits demo button and Home empty state offers sample song or demo only when empty', async ({
  page,
}) => {
  const sampleSong = {
    id: 'sample-shut-up',
    title: 'Shut Up and Dance',
    artist: 'WALK THE MOON',
    album: 'TALKING IS HARD',
    duration: 199,
    provider: 'itunes',
    providerId: '930123456',
    sourceUrl: 'https://music.apple.com/us/song/shut-up-and-dance/930123456',
    version: '',
    instrumental: false,
    previewMatch: null,
  };
  const sampleLyrics = {
    id: 12345,
    title: 'Shut Up and Dance',
    artist: 'WALK THE MOON',
    album: 'TALKING IS HARD',
    duration: 199,
    instrumental: false,
    lyrics:
      'Step out into the bright light\nHold the groove through the night\nKeep the pulse steady and clear\nEvery beat is right here\n\nHands up and move to the sound\nFeet off the floor spinning round\nKeep the rhythm rolling along\n\nSecond verse carries the line\nKeeping the pocket in time\nBuild up the snare on the turn\nWatch all the stage lights burn\n\nHands up and move to the sound\nFeet off the floor spinning round\nKeep the rhythm rolling along',
    timedLyrics: '',
  };
  await page.route('**/api/music?**', async (route) => {
    const action = new URL(route.request().url()).searchParams.get('action');
    await route.fulfill({
      json: {
        data: action === 'lyrics' ? [sampleLyrics] : action === 'search' ? [sampleSong] : [],
      },
    });
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Open menu', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'Menu', exact: true });
  await expect(
    menu.getByRole('button', { name: /Try the demo|Chart "Shut Up and Dance"/i }),
  ).toHaveCount(0);
  await page.keyboard.press('Escape');

  const tryButton = page.getByRole('button', {
    name: /^(?:Try the demo|Chart "Shut Up and Dance")$/,
  });
  await expect(tryButton).toBeVisible();
  const label = await tryButton.textContent();
  if (label?.includes('Shut Up and Dance')) {
    await expect(page.getByText(/Just a suggestion to try it out/)).toBeVisible();
  }
  await tryButton.click();
  if (label?.includes('Shut Up and Dance')) {
    await expect(
      page.getByRole('heading', { level: 1, name: 'Shut Up and Dance', exact: true }),
    ).toBeVisible();
    await expect(page.locator('.timeline')).toContainText('Verse 1');
    await expect(page.locator('.timeline')).toContainText('Chorus 1');
    await switchSheetView(page, 'Lyrics');
    await expect(page.locator('.lyric-sheet')).toContainText('Hands up and move to the sound');
    await saved(page);

    // Deleting the chart leaves the song record with no charts; re-opening must still fetch lyrics and sections.
    await moreAction(page, 'Delete chart');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Delete chart', exact: true })
      .click();
    await expect(tryButton).toBeVisible();
    await tryButton.click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Shut Up and Dance', exact: true }),
    ).toBeVisible();
    await expect(page.locator('.timeline')).toContainText('Verse 1');
    await expect(page.locator('.timeline')).toContainText('Chorus 1');
    await switchSheetView(page, 'Lyrics');
    await expect(page.locator('.lyric-sheet')).toContainText('Hands up and move to the sound');
  } else {
    await expect(
      page.getByRole('heading', { level: 1, name: 'Northbound', exact: true }),
    ).toBeVisible();
  }
  await saved(page);

  await page.goto('/');
  await expect(
    page.getByRole('button', { name: /Try the demo|Chart "Shut Up and Dance"/i }),
  ).toHaveCount(0);
});

test('Edit lyrics PillSheet exposes Find lyrics and saves edits cleanly', async ({ page }) => {
  const fixture = setlistFixture();
  await importLibrary(page, fixture.library);
  await page.goto(`/charts/${fixture.first.chart.id}/edit`);
  await switchSheetView(page, 'Lyrics');
  await moreAction(page, 'Edit lyrics');

  const sheet = page.getByRole('dialog', { name: 'Edit lyrics', exact: true });
  await expect(sheet.getByRole('button', { name: /Find lyrics/ })).toBeVisible();
  const editor = sheet.getByRole('textbox', { name: 'Song lyrics', exact: true });
  await editor.fill('Fresh edited verse line\nSecond edited line');
  await sheet.getByRole('button', { name: 'Save lyrics', exact: true }).click();
  await expect(page.locator('.lyric-sheet')).toContainText('Fresh edited verse line');
  // The dock fades back in as the sheet closes; check contrast once it has settled.
  await expect(sheet).toBeHidden();
  await page.waitForFunction(() =>
    (document.querySelector('.pill-dock-stage')?.getAnimations({ subtree: true }) ?? []).every(
      (animation) => animation.effect?.getComputedTiming().endTime === Infinity,
    ),
  );
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('Home leads with Latest, moves an empty Setlists section below Recent Songs and returns it once one exists', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = setlistFixture();
  fixture.library.setlists = [];
  fixture.library.versions = [];
  await importLibrary(page, fixture.library);
  await page.goto('/');
  await expect(page.getByRole('link', { name: /^Latest / })).toBeVisible();
  const headings = page
    .getByRole('main')
    .getByRole('heading', { level: 2, name: /^(Recent Songs|Setlists)$/ });
  await expect(headings).toHaveText(['Recent Songs', 'Setlists']);
  await page.getByRole('button', { name: /Make a setlist/ }).click();
  await page.getByLabel('Setlist name').fill('Friday night');
  await page.getByRole('button', { name: 'Create setlist' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Friday night' })).toBeVisible();
  await saved(page);
  await page.goto('/');
  await expect(headings).toHaveText(['Setlists', 'Recent Songs']);
  // A setlist with no songs yet shows the note tile instead of covers.
  await expect(
    page.getByRole('link', { name: /Friday night/ }).locator('.cover-stack-empty'),
  ).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
