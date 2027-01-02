import { expect, test, type Page } from '@playwright/test';
import { setlistFixture } from './setlist-fixture';
import { keyboardFixture, showKeyboard } from './keyboard-fixture';
import { moreAction, openPillSearch, skipOnboarding } from './pill-helpers';

test.beforeEach(({ page }) => skipOnboarding(page));

async function setup(page: Page, viewport = { width: 390, height: 844 }) {
  await keyboardFixture(page);
  await page.setViewportSize(viewport);
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  const fixture = setlistFixture();
  fixture.first.chart.content.sections[1].lines = structuredClone(
    fixture.first.chart.source.lines.slice(0, 2),
  );
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'keyboard.json',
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

test('Home, Songs, setlists, chart and Settings pill search stay operable above a shrinking and panning keyboard viewport', async ({
  page,
}) => {
  const fixture = await setup(page);
  for (const route of [
    '/',
    '/songs',
    '/setlists',
    `/charts/${fixture.first.chart.id}/edit`,
    '/settings',
  ]) {
    await page.goto(route);
    const input = await openPillSearch(page);
    await expect(input).toHaveAttribute('placeholder', 'Search or create…');
    await input.click();
    await showKeyboard(page, 400);
    await input.click();
    await expect(input).toBeFocused();
    await input.fill('Northbound');
    await showKeyboard(page, 320, 80);
    await input.click();
    // A full pan can leave zero bottom inset while the visible area is still short.
    await showKeyboard(page, 320, 524);
    await input.click();
    await page
      .getByRole('region', { name: /^(Search|Song) matches$/ })
      .getByRole('button', { name: /^Northbound / })
      .click();
    await expect(page.getByRole('heading', { name: 'Northbound', exact: true })).toBeVisible();
    await showKeyboard(page, null);
  }
});

test('search pills in song picking, lyric discovery and section copying remain usable above the keyboard', async ({
  page,
}) => {
  const fixture = await setup(page);
  await page.goto(`/setlists/${fixture.setlist.id}`);
  await page
    .locator('.pill-dock')
    .getByRole('button', { name: /Add songs/ })
    .click();
  const picker = page.getByRole('dialog', { name: 'Add songs', exact: true });
  await showKeyboard(page, 400, 20);
  await picker.getByRole('searchbox', { name: 'Find a song or arrangement', exact: true }).click();
  await picker.getByRole('searchbox').fill('Northbound');
  await picker.getByRole('checkbox').first().check();
  await picker.getByRole('button', { name: 'Add 1 song', exact: true }).click();
  await expect(picker).toHaveCount(0);
  await showKeyboard(page, null);

  await page.goto(`/charts/${fixture.first.chart.id}/edit`);
  await moreAction(page, 'Find lyrics');
  const source = page.getByRole('dialog', { name: 'Choose lyrics', exact: true });
  await showKeyboard(page, 380, 40);
  await source.getByRole('combobox', { name: 'Song title', exact: true }).click();
  await source.getByRole('combobox', { name: 'Song title', exact: true }).fill('Another title');
  await source.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(source).toHaveCount(0);
  await showKeyboard(page, null);

  await page.getByRole('button', { name: 'Edit Verse 1 type', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Edit Verse 1 lyrics', exact: true })
    .click();
  const copy = page.getByRole('dialog', { name: 'Verse 1', exact: true });
  await showKeyboard(page, 360, 60);
  const search = copy.getByRole('searchbox', { name: 'Find in full song', exact: true });
  // Hold through the keyboard resize so the release lands outside the raised sheet.
  await search.click({ delay: 100 });
  await expect(search).toBeFocused();
  await search.fill('streetlights');
  await copy.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(copy).toHaveCount(0);
  await showKeyboard(page, null);
});

test('empty-state Add songs keeps New chart reachable above the mobile keyboard and scrolls long lists without scrolling the page', async ({
  page,
}) => {
  await keyboardFixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/setlists');
  await page.getByRole('button', { name: 'New setlist', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'New setlist', exact: true });
  await create.getByLabel('Setlist name').fill('Empty gig');
  await create.getByRole('button', { name: 'Create setlist', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Empty gig', exact: true })).toBeVisible();

  await page.locator('.pill-dock').getByRole('button', { name: 'Add songs', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Add songs', exact: true });
  await picker.getByRole('searchbox', { name: 'Find a song or arrangement', exact: true }).click();
  for (const height of [720, 560, 420, 380]) {
    await showKeyboard(page, height);
    await page.evaluate(() => new Promise(requestAnimationFrame));
  }
  await showKeyboard(page, 360, 20);
  const newChart = picker.getByRole('button', { name: 'New chart', exact: true });
  await expect(newChart).toBeVisible();
  await newChart.click();
  await expect(page.getByRole('dialog', { name: 'New chart', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await showKeyboard(page, null);

  // Also verify a long song list scrolls inside the picker while the background page stays locked.
  const fixture = setlistFixture();
  for (let i = 1; i <= 15; i++) {
    const songId = `extra-song-${i}`;
    const chartId = `extra-chart-${i}`;
    fixture.library.songs.push({
      ...fixture.first.song,
      id: songId,
      title: `Track ${String(i).padStart(2, '0')}`,
      artist: 'Stage Band',
    });
    fixture.library.charts.push({
      ...fixture.first.chart,
      id: chartId,
      songId,
      content: { ...fixture.first.chart.content, name: 'Main' },
    });
  }
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'long-picker.json',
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

  await page.goto(`/setlists/${fixture.setlist.id}`);
  await page
    .locator('.pill-dock')
    .getByRole('button', { name: /Add songs/ })
    .click();
  const longPicker = page.getByRole('dialog', { name: 'Add songs', exact: true });
  await showKeyboard(page, 400, 0);
  const lastTrack = longPicker.getByRole('checkbox', { name: /Track 15/ });
  await lastTrack.scrollIntoViewIfNeeded();
  await lastTrack.check();
  await expect(page.evaluate(() => window.scrollY)).resolves.toBe(0);
  await longPicker.getByRole('button', { name: 'Add 1 song', exact: true }).click();
  await expect(longPicker).toHaveCount(0);
  await showKeyboard(page, null);
});

test.describe('touch with the keyboard up', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 360, height: 780 } });

  test('a single tap on a catalogue result activates it before the field blurs', async ({
    page,
  }) => {
    await keyboardFixture(page);
    const song = setlistFixture().first.song;
    await page.route('**/api/music?**', (route) => {
      const action = new URL(route.request().url()).searchParams.get('action');
      return route.fulfill({ json: { data: action === 'search' ? [song] : [] } });
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Search or create…', exact: true }).tap();
    const input = page.getByRole('searchbox', {
      name: 'Search songs, setlists or create',
      exact: true,
    });
    await input.fill('North');
    await showKeyboard(page, 360);
    const hit = page.getByRole('button', { name: /^Northbound / });
    // WebKit can re-hit-test after blur, by which time the result has moved away.
    await expect(input).toBeFocused();
    await hit.evaluate((el) => {
      const field = document.activeElement;
      el.addEventListener(
        'click',
        () => {
          document.body.dataset.activatedWhileTyping = String(document.activeElement === field);
        },
        { capture: true, once: true },
      );
    });
    await hit.getByText(song.title, { exact: true }).tap();
    await expect(page.locator('body')).toHaveAttribute('data-activated-while-typing', 'true');
    await showKeyboard(page, null);
    await expect(page.getByRole('heading', { name: song.title, exact: true })).toBeVisible();
  });

  test(
    'bar presets, field switches and save work on the first tap',
    { tag: '@safari' },
    async ({ page }) => {
      const fixture = await setup(page, { width: 360, height: 780 });
      await page.goto(`/charts/${fixture.first.chart.id}/edit`);
      await page.getByRole('button', { name: 'Edit Verse 1 type', exact: true }).tap();
      const sheet = page.getByRole('dialog');
      const bars = sheet.getByLabel('Bar count or expression');
      await bars.tap();
      await expect(bars).toBeFocused();
      await showKeyboard(page, 360);
      const preset = sheet.getByRole('button', { name: '16', exact: true });
      await preset.tap();
      await expect(bars).toHaveValue('16');
      await expect(bars).toBeFocused();
      await expect(preset).toHaveAttribute('aria-pressed', 'true');
      await sheet.getByRole('button', { name: 'Unset' }).tap();
      await expect(bars).toHaveValue('');
      await bars.fill('12');
      await sheet.getByLabel('Section notes').tap();
      await expect(sheet.getByLabel('Section notes')).toBeFocused();
      await sheet.getByRole('button', { name: 'Save', exact: true }).tap();
      await showKeyboard(page, null);
      await expect(sheet).toHaveCount(0);
      await page.getByRole('button', { name: 'Edit Verse 1 type', exact: true }).tap();
      await expect(bars).toHaveValue('12');
    },
  );

  test('Bars stays editable through repeated keyboard dismissal and a rapid resize', async ({
    page,
  }) => {
    const fixture = await setup(page, { width: 428, height: 780 });
    await page.goto(`/charts/${fixture.first.chart.id}/edit`);
    await page.getByRole('button', { name: 'Edit Verse 1 type', exact: true }).tap();
    const sheet = page.getByRole('dialog');
    const bars = sheet.getByLabel('Bar count or expression');
    for (const count of ['4', '16']) {
      await bars.tap();
      await showKeyboard(page, 560);
      await showKeyboard(page, 430);
      await sheet.getByRole('button', { name: count, exact: true }).tap();
      await expect(bars).toBeFocused();
      await expect(bars).toHaveValue(count);
      await bars.blur();
      await showKeyboard(page, null);
    }
    await sheet.getByRole('button', { name: 'Compact', exact: true }).tap();
    await expect(bars).toHaveValue('16');
    await sheet.getByRole('button', { name: 'Save', exact: true }).tap();
    await expect(sheet).toHaveCount(0);
  });

  test('a tap presses the button it went down on, though the keyboard moves the sheet under it', async ({
    page,
  }) => {
    const fixture = await setup(page, { width: 428, height: 780 });
    await page.goto(`/charts/${fixture.first.chart.id}/edit`);
    await page.getByRole('button', { name: 'Edit Verse 1 type', exact: true }).tap();
    const sheet = page.getByRole('dialog');
    const bars = sheet.getByLabel('Bar count or expression');
    const session = await page.context().newCDPSession(page);
    const touch = (
      type: 'touchStart' | 'touchMove' | 'touchEnd',
      touchPoints: { x: number; y: number }[],
    ) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
    const middle = async (name: string) => {
      const box = (await sheet.getByRole('button', { name, exact: true }).boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const atRest = async (name: string) => {
      await sheet.getByRole('button', { name, exact: true }).tap({ trial: true });
      return middle(name);
    };
    const movedFrom = async (name: string, y: number) => {
      // Wait inside the browser on every rAF so the touch doesn't outlast the 500ms long-press guard.
      await sheet.getByRole('button', { name, exact: true }).evaluate(
        (button, startY) =>
          new Promise<void>((resolve, reject) => {
            const deadline = performance.now() + 3000;
            const check = () => {
              const box = button.getBoundingClientRect();
              if (Math.abs(box.top + box.height / 2 - startY) > 40) return resolve();
              if (performance.now() > deadline)
                return reject(new Error(`Button did not move >40px from ${startY}`));
              requestAnimationFrame(check);
            };
            requestAnimationFrame(check);
          }),
        y,
      );
    };

    // A full-height section form can stay anchored when only the height changes.
    // Pan the visual viewport too, so the preset moves between finger down and up.
    await bars.tap();
    const sixteen = await atRest('16');
    await touch('touchStart', [sixteen]);
    await showKeyboard(page, 430, 140);
    await movedFrom('16', sixteen.y);
    await touch('touchEnd', []);
    await expect(bars).toHaveValue('16');
    await expect(bars).toBeFocused();

    // The same as it goes down.
    const eight = await atRest('8');
    await touch('touchStart', [eight]);
    await bars.blur();
    await showKeyboard(page, null);
    await movedFrom('8', eight.y);
    await touch('touchEnd', []);
    await expect(bars).toHaveValue('8');

    // A finger that slides away was not a tap, wherever the button has gone.
    await bars.tap();
    const four = await atRest('4');
    await touch('touchStart', [four]);
    await showKeyboard(page, 430, 140);
    await movedFrom('4', four.y);
    await touch('touchMove', [{ x: four.x, y: four.y + 30 }]);
    await touch('touchEnd', []);
    await atRest('4');
    await expect(bars).toHaveValue('8');
  });

  test('starting the click uses the tempo just typed without needing Done', async ({ page }) => {
    const fixture = await setup(page, { width: 360, height: 780 });
    await page.goto(`/charts/${fixture.first.chart.id}/edit`);
    await moreAction(page, /^Tempo/);
    const sheet = page.getByRole('dialog', { name: 'Preview & tempo', exact: true });
    const tempo = sheet.getByRole('textbox', { name: 'Tempo', exact: true });
    await tempo.tap();
    await tempo.fill('127');
    await showKeyboard(page, 360);
    await sheet.getByRole('button', { name: /Start click/ }).tap();
    await sheet.getByRole('button', { name: /Stop click, 127 BPM/ }).tap();
    await sheet.getByRole('button', { name: 'Clear', exact: true }).tap();
    await expect(tempo).toHaveValue('');
    await tempo.fill('93');
    await sheet.getByRole('button', { name: /Start click/ }).tap();
    await expect(sheet.getByRole('button', { name: /Stop click, 93 BPM/ })).toBeVisible();
  });

  test('a score name stays editable across Done, an immediate refocus and Save', async ({
    page,
  }) => {
    await keyboardFixture(page);
    await page.goto('/sheet-music');
    await page.getByRole('button', { name: 'New score', exact: true }).first().tap();
    const editor = page.getByRole('dialog', { name: 'Write sheet music' });
    const name = editor.getByLabel('Sheet name');
    await expect(name).not.toBeFocused();
    await editor.getByRole('button', { name: 'Kick', exact: true }).tap();
    await name.tap();
    await expect(name).toBeFocused();
    await showKeyboard(page, 360);
    await name.fill('First take');
    await name.press('Enter');
    await expect(name).not.toBeFocused();
    // Safari may still be reporting the contracted viewport when we refocus.
    await name.tap();
    await expect(name).toBeFocused();
    await expect(name).toHaveValue('First take');
    await name.fill('Second take');
    await showKeyboard(page, 320, 40);
    await editor.getByRole('button', { name: 'Save', exact: true }).tap();
    await showKeyboard(page, null);
    await expect(editor).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Second take/ })).toBeVisible();
  });

  test('new chart keeps both fields reachable above the keyboard and submits cleanly', async ({
    page,
  }) => {
    await keyboardFixture(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'New chart', exact: true }).first().tap();
    const editor = page.getByRole('dialog', { name: 'New chart' });
    const title = editor.getByLabel('Song name');
    await expect(title).toBeFocused();
    await showKeyboard(page, 360);
    await expect
      .poll(() => editor.evaluate((d) => d.getBoundingClientRect().bottom))
      .toBeLessThanOrEqual(360);
    await expect(editor.getByLabel('Artist (optional)')).toBeInViewport({ ratio: 1 });
    await title.fill('Hold the line');
    await editor.getByLabel('Artist (optional)').tap();
    await expect(editor.getByLabel('Artist (optional)')).toBeFocused();
    await editor.getByRole('button', { name: 'Create chart', exact: true }).tap();
    await showKeyboard(page, null);
    await expect(page.getByRole('heading', { name: 'Hold the line', exact: true })).toBeVisible();
  });
});
