import { expect, test, type Locator, type Page } from '@playwright/test';
import { newDrumSheet, type DrumSheet } from '../src/lib/drums';
import { emptyLibrary, newChart, newSection, newSong } from '../src/lib/model';

const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole('button', { name, exact: true });
const editorOf = (page: Page) =>
  page.getByRole('dialog', { name: 'Write sheet music', exact: true });
const fullScreen = (page: Page, name = 'Road map') =>
  page.getByRole('dialog', { name, exact: true }).filter({ has: page.locator('[data-mode]') });

/** Twelve bars with a repeat, two endings and a D.S. al Coda. */
function roadMap(): DrumSheet {
  const sheet = { ...newDrumSheet('4/4'), name: 'Road map' };
  const [bar] = sheet.bars;
  sheet.bars = Array.from({ length: 12 }, () =>
    bar.map((beat, i) => ({
      division: 2,
      hits: [
        { tick: 0, drum: 'hat' as const },
        { tick: 0, drum: i % 2 ? ('snare' as const) : ('kick' as const) },
        { tick: 24, drum: 'hat' as const },
      ],
    })),
  );
  sheet.passages = [
    {
      start: 0,
      end: 3,
      plays: 2,
      endings: [
        { bar: 2, passes: [1] },
        { bar: 3, passes: [2] },
      ],
    },
  ];
  sheet.jumps = [
    { bar: 4, kind: 'segno' },
    { bar: 6, kind: 'to-coda' },
    { bar: 9, kind: 'dal-segno', until: 'coda' },
    { bar: 10, kind: 'coda' },
  ];
  return sheet;
}
/** Four of its bars, which fit on any screen. */
function short(): DrumSheet {
  const { bars } = roadMap();
  return { ...newDrumSheet('4/4'), name: 'Short', bars: bars.slice(0, 4) };
}
async function library(
  page: Page,
  player: Record<string, unknown> = {},
  prefs: Record<string, unknown> = {},
) {
  const library = emptyLibrary();
  const song = newSong('Northern Lines', 'The Tempos');
  const chart = newChart(song.id);
  const sheet = roadMap();
  const small = short();
  chart.content.bpm = 150;
  chart.content.sections = [
    { ...newSection('Verse', 'verse'), bars: 8, sheets: [{ ...sheet, id: `${sheet.id}-placed` }] },
  ];
  chart.reviewed = true;
  library.songs.push(song);
  library.charts.push(chart);
  library.sheetMusic = [sheet, small];
  await page.goto('/settings/backup');
  await page.evaluate(
    (prefs) => localStorage.setItem('drumcharter:prefs:v1', JSON.stringify(prefs)),
    { ...prefs, player: { tempo: 160, countIn: 'none', ...player } },
  );
  await page.reload();
  await page.locator('input[type=file]').setInputFiles({
    name: 'play-view.json',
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
  await button(page, 'Import safely').click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  return { chart: chart.id, sheet: sheet.id, small: small.id };
}
/** The number on the bar the playhead is over, and whether the next one played is all in view. */
async function watch(page: Page, order: number[], seconds: number) {
  return page.evaluate(
    async ({ order, seconds }) => {
      const stage = document.querySelector('dialog[open] [data-mode]')!;
      const head = stage.querySelector<HTMLElement>('[class*="playhead"]')!;
      const slides = stage.getAttribute('data-mode') === 'slide';
      const seen: number[] = [];
      let frames = 0;
      let missing = 0;
      // Wait for cold kit loading before starting the timed observation window.
      const startDeadline = performance.now() + 10_000;
      while (head.style.opacity !== '1' && performance.now() < startDeadline) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      const until = performance.now() + seconds * 1000;
      while (performance.now() < until) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        if (head.style.opacity !== '1') continue;
        const at = head.getBoundingClientRect();
        const bars = [...stage.querySelectorAll<HTMLElement>('button')].map((b) => ({
          bar: parseInt(b.innerText, 10),
          box: b.getBoundingClientRect(),
        }));
        const middle = at.top + at.height / 2;
        const i = bars.findIndex(
          ({ box }) =>
            box.left <= at.left + 2 &&
            box.right > at.left + 2 &&
            box.top <= middle &&
            box.bottom > middle,
        );
        if (i < 0) continue;
        frames++;
        if (seen.at(-1) !== bars[i].bar) seen.push(bars[i].bar);
        const next = bars[i + 1];
        const inView = next && next.box.top >= 0 && next.box.bottom <= innerHeight + 1;
        // A sliding line shows the next bar coming, and the rest of it as this one goes.
        if (!inView || (slides ? next.box.left > innerWidth : next.box.right > innerWidth + 1))
          missing++;
      }
      return { seen, frames, missing, order };
    },
    { order, seconds },
  );
}
const ORDER = [1, 2, 3, 1, 2, 4, 5, 6, 7, 8, 9, 10, 5, 6, 7, 11, 12];

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('opens from a preview over the page, keeps its controls away and goes back to it', async ({
    page,
  }) => {
    const { sheet } = await library(page);
    await page.goto('/sheet-music');
    await button(page, /^Road map/).click();
    const preview = page.getByRole('dialog', { name: 'Road map', exact: true });
    // What is chosen in the preview comes along, and back.
    await button(preview, /^Tempo/).click();
    await button(preview, '50%').click();
    await button(preview, 'Play full screen').click();
    await expect(page).toHaveURL(`/sheet-music/${sheet}/play`);
    const view = fullScreen(page);
    await expect(button(view, /^Tempo .*50% speed/)).toBeVisible();
    await button(view, 'Play').tap();
    await expect(button(view, 'Pause')).toBeHidden({ timeout: 8000 });
    await button(view, 'Show controls').tap();
    await button(view, /^Tempo/).tap();
    await button(view, '100%').tap();
    await button(view, 'Pause').tap();
    await page.goBack();
    await expect(view).toBeHidden();
    await expect(page).toHaveURL('/sheet-music');
    await expect(preview).toBeVisible();
    await expect(button(preview, /^Tempo \d+ crotchets a minute$/)).toBeVisible();
    await expect(button(preview, 'Play')).toBeVisible();
  });

  for (const follow of ['lines', 'slide'])
    test(`the next bar is always in view, over every repeat and jump: ${follow}`, async ({
      page,
    }) => {
      const { sheet } = await library(page, { tempo: 300, loop: true, follow, size: 150 });
      await page.goto(`/sheet-music/${sheet}/play`);
      const view = fullScreen(page);
      await button(view, 'Play').tap();
      const { seen, frames, missing } = await watch(page, ORDER, 18);
      expect(frames).toBeGreaterThan(100);
      expect(missing).toBe(0);
      const round = ORDER.join(' ');
      expect(`${round} ${round}`).toContain(seen.slice(0, 17).join(' '));
      expect(seen.length).toBeGreaterThan(17);
    });

  test('a tapped bar is where it plays from, and the way it follows is remembered', async ({
    page,
  }) => {
    const { sheet } = await library(page);
    await page.goto(`/sheet-music/${sheet}/play`);
    const view = fullScreen(page);
    await button(view, 'Sliding').tap();
    await expect(view.locator('[data-mode="slide"]')).toBeVisible();
    await button(view, 'Lines').tap();
    await button(view, 'Start from bar 2').first().tap();
    await button(view, 'Play').tap();
    const { seen } = await watch(page, ORDER, 2.4);
    expect(seen[0]).toBe(2);
    await button(view, 'Play from bar 1, time 2').tap();
    expect((await watch(page, ORDER, 2.4)).seen.slice(0, 2)).toEqual([1, 2]);
    await button(view, 'Show controls').tap();
    await button(view, 'Sliding').tap();
    await page.reload();
    await expect(fullScreen(page).locator('[data-mode="slide"]')).toBeVisible();
  });
});

test.describe('phone on its side', () => {
  test.use({ viewport: { width: 667, height: 375 }, hasTouch: true });

  test('a score that fits can be moved out from under an open panel', async ({ page }) => {
    const { small } = await library(page);
    await page.goto(`/sheet-music/${small}/play`);
    const view = fullScreen(page, 'Short');
    await expect(view.locator('[data-still]')).toBeVisible();
    await button(view, /^Loop/).tap();
    await button(view, 'Bars').tap();
    await button(view, 'Loop bar 1').tap({ position: { x: 20, y: 20 } });
    await page.mouse.move(300, 60);
    await page.mouse.wheel(0, 600);
    const last = button(view, 'Loop bar 4');
    await expect(async () => {
      const box = (await last.boundingBox())!;
      const panel = (await view.locator('#score-player-panel').boundingBox())!;
      expect(box.y + 20).toBeLessThan(panel.y);
    }).toPass();
    await last.tap({ position: { x: 20, y: 10 } });
    await expect(button(view, /^Loop, bars 1 to 4/)).toBeVisible();
  });
});

test.describe('desktop', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('the controls leave after a cold start, by tap or by key', async ({ page }) => {
    const { sheet } = await library(page, { loop: true });
    for (const start of ['tap', 'key']) {
      await page.goto(`/sheet-music/${sheet}/play`);
      const view = fullScreen(page);
      await expect(button(view, 'Play')).toBeFocused();
      if (start === 'tap') await button(view, 'Play').click();
      else await page.keyboard.press('Space');
      await expect(button(view, 'Show controls')).toBeVisible();
      await expect(view.locator('[data-play-controls]')).toBeHidden({ timeout: 8000 });
    }
    // Going through them by keyboard keeps them.
    const view = fullScreen(page);
    await button(view, 'Show controls').click();
    await page.keyboard.press('Tab');
    await page.waitForTimeout(4500);
    await expect(view.locator('[data-play-controls]')).toBeVisible();
  });

  test('back goes on past the start of a bar, and a paused move is shown', async ({ page }) => {
    const { small } = await library(page, { tempo: 100, loop: false });
    await page.goto(`/sheet-music/${small}/play`);
    const view = fullScreen(page, 'Short');
    await expect(view).toBeVisible();
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Space');
    await expect(button(view, 'Pause')).toBeVisible();
    for (let i = 0; i < 3; i++) {
      await page.waitForTimeout(400);
      await page.keyboard.press('ArrowLeft');
    }
    await page.keyboard.press('Space');
    await expect(button(view, 'Play')).toBeVisible();
    await expect(button(view, /^Tempo/)).toContainText('Bar 1');
    for (const bar of [2, 3]) {
      await page.keyboard.press('ArrowRight');
      await expect(button(view, /^Tempo/)).toContainText(`Bar ${bar}`);
    }
  });

  for (const follow of ['lines', 'slide'])
    test(`pausing after a loop leaves the music where it is: ${follow}`, async ({ page }) => {
      const { small } = await library(page, { tempo: 300, loop: true, follow, size: 400 });
      await page.goto(`/sheet-music/${small}/play`);
      const view = fullScreen(page, 'Short');
      await expect(view.locator('[data-still]')).toHaveCount(0);
      await button(view, 'Play').click();
      const strayed = await view.evaluate(async (dialog) => {
        const head = dialog.querySelector('[class*="playhead"]')!;
        const place = () => {
          const { left, top } = head.getBoundingClientRect();
          return [left, top];
        };
        const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
        const reach = async (bar: number) => {
          while (
            !dialog
              .querySelector('[aria-label="Show controls"]')
              ?.textContent.includes(`Bar ${bar}`)
          )
            await frame();
        };
        // Once round, and then until the glide to the next line is over, however slow the start.
        for (const bar of [4, 1, 2]) await reach(bar);
        for (let still = 0, top = place()[1]; still < 3;) {
          await frame();
          const now = place()[1];
          still = Math.abs(now - top) < 1 ? still + 1 : 0;
          top = now;
        }
        dialog.querySelector<HTMLElement>('[data-play]')!.click();
        await frame();
        const [x, y] = place();
        let most = 0;
        for (let i = 0; i < 45; i++) {
          await frame();
          const [left, top] = place();
          most = Math.max(most, Math.abs(left - x), Math.abs(top - y));
        }
        return most;
      });
      await expect(button(view, 'Play')).toBeVisible();
      expect(strayed).toBeLessThan(50);
    });

  for (const follow of ['lines', 'slide'])
    test(`tabbing to a bar moves the music and not the view: ${follow}`, async ({ page }) => {
      const { small } = await library(page, { tempo: 60, loop: false, follow, size: 400 });
      await page.goto(`/sheet-music/${small}/play`);
      const view = fullScreen(page, 'Short');
      await expect(button(view, 'Play')).toBeFocused();
      const controls = (await view.locator('[data-play-controls]').boundingBox())!;
      const bar = (n: number) => button(view, `Start from bar ${n}`);
      const seen = async (n: number) => {
        await expect(bar(n)).toBeFocused();
        // Its start is on show, clear of the controls, and the view itself has not scrolled.
        await expect(async () => {
          const box = (await bar(n).boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x).toBeLessThan(1280 / 2);
          expect(box.y).toBeGreaterThanOrEqual(0);
          expect(box.y).toBeLessThan(controls.y / 2);
        }).toPass();
        expect(await view.evaluate((dialog) => [dialog.scrollTop, dialog.scrollLeft])).toEqual([
          0, 0,
        ]);
      };
      // The bars come before the controls, so back past Play is the last one drawn.
      await expect(async () => {
        await page.keyboard.press('Shift+Tab');
        await expect(bar(1)).toBeFocused({ timeout: 50 });
      }).toPass({ intervals: [50] });
      await seen(1);
      for (const n of [2, 3, 4]) {
        await page.keyboard.press('Tab');
        await seen(n);
      }
      await page.keyboard.press('Shift+Tab');
      await seen(3);
      // Playing goes back to where the music is.
      await button(view, 'Play').click();
      await expect(async () => {
        const head = (await view.locator('[class*="playhead"]').boundingBox())!;
        expect(head.x).toBeGreaterThanOrEqual(0);
        expect(head.y).toBeGreaterThanOrEqual(0);
        expect(head.y).toBeLessThan(controls.y);
      }).toPass();
      expect(await view.evaluate((dialog) => dialog.scrollTop)).toBe(0);
    });

  test('Escape closes an open panel before the view or the preview', async ({ page }) => {
    await library(page);
    await page.goto('/sheet-music');
    await button(page, /^Road map/).click();
    const preview = page.getByRole('dialog', { name: 'Road map', exact: true });
    await button(preview, 'Play full screen').click();
    const view = fullScreen(page);
    for (const [within, name] of [
      [view, /^Loop/],
      [preview, /^Tempo/],
    ] as const) {
      const panel = within.locator('#score-player-panel');
      await button(within, name).click();
      await expect(panel).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
      await expect(within).toBeVisible();
      await expect(button(within, name)).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(within).toBeHidden();
    }
  });

  test('what was chosen comes along by Forward too, and the time through with it', async ({
    page,
  }) => {
    await library(page, { tempo: 300 });
    await page.goto('/sheet-music');
    await button(page, /^Road map/).click();
    const preview = page.getByRole('dialog', { name: 'Road map', exact: true });
    await button(preview, /^Tempo/).click();
    await button(preview, '75%').click();
    await button(preview, 'Play').click();
    await expect(button(preview, /^Tempo/)).toContainText('2×', { timeout: 10_000 });
    await button(preview, 'Play full screen').click();
    const view = fullScreen(page);
    // Read whether or not the controls have gone again.
    await expect(view.getByRole('group', { name: 'Playback', exact: true })).toContainText('2×');
    await page.goBack();
    await expect(view).toBeHidden();
    await page.goForward();
    await expect(button(view, /^Tempo .*75% speed/)).toBeVisible();
    await button(view, /^Tempo/).click();
    await button(view, '50%').click();
    await page.goBack();
    await expect(view).toBeHidden();
    await expect(button(preview, /^Tempo .*50% speed/)).toBeVisible();
  });

  test('the bars going round in the editor go round full screen', async ({ page }) => {
    await library(page, { loop: false });
    await page.goto('/sheet-music');
    await button(page, /^Road map/).click();
    await button(page.getByRole('dialog', { name: 'Road map', exact: true }), 'Edit').click();
    const editor = editorOf(page);
    await button(editor, 'Play').click();
    await button(editor, 'Loop, whole score').click();
    await expect(button(editor, 'Loop, this bar')).toBeVisible();
    await button(editor, 'Play full screen').click();
    const view = fullScreen(page);
    await expect(button(view, /^Loop, bar/)).toBeVisible();
    await button(view, /^Loop/).click();
    await button(view, 'Off').click();
    await page.goBack();
    await expect(view).toBeHidden();
    await button(editor, 'Play').click();
    await expect(button(editor, 'Loop, off')).toBeVisible();
  });

  for (const keepAwake of ['off', 'gig'])
    test(`the screen is asked to stay awake unless Settings says not to: ${keepAwake}`, async ({
      page,
    }) => {
      await page.addInitScript(() => {
        const asked = { times: 0 };
        const request = async () => {
          asked.times++;
          return { release: async () => {}, addEventListener: () => {} };
        };
        Object.assign(window, { asked });
        Object.defineProperty(navigator, 'wakeLock', { value: { request } });
      });
      const { sheet } = await library(page, {}, { keepAwake });
      await page.goto(`/sheet-music/${sheet}/play`);
      const view = fullScreen(page);
      await button(view, 'Play').click();
      // It is well under way once the controls have gone.
      await expect(button(view, 'Show controls')).toBeVisible();
      const times = await page.evaluate(
        () => (window as unknown as { asked: { times: number } }).asked.times,
      );
      expect(times > 0).toBe(keepAwake !== 'off');
    });

  test('an unsaved draft plays full screen and is left as it was', async ({ page }) => {
    await library(page);
    await page.goto('/');
    await button(page, 'Open menu').click();
    await page.getByRole('link', { name: 'Sheet Music', exact: true }).click();
    await button(page, /^Road map/).click();
    await button(page.getByRole('dialog', { name: 'Road map', exact: true }), 'Edit').click();
    const editor = editorOf(page);
    const name = editor.getByRole('textbox', { name: 'Sheet name' });
    await name.fill('Only a draft');
    await button(editor, 'Add bar').click();
    const bars = editor.getByRole('group', { name: 'Bars', exact: true }).getByRole('button');
    await expect(bars).toHaveCount(13);
    const before = await editor.getByRole('group', { name: 'Stave' }).innerHTML();

    await button(editor, 'Play full screen').click();
    const view = fullScreen(page, 'Only a draft');
    await expect(view).toBeVisible();
    // None of these may reach the editor beneath.
    for (const key of ['s', 'k', 'ArrowRight', 'd', 'n', 'Backspace', 'Control+z', 'ArrowDown'])
      await page.keyboard.press(key);
    await page.keyboard.press('Space');
    await expect(button(view, 'Pause')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(view).toBeHidden();
    await expect(page).toHaveURL('/sheet-music');
    await expect(name).toHaveValue('Only a draft');
    await expect(bars).toHaveCount(13);
    expect(await editor.getByRole('group', { name: 'Stave' }).innerHTML()).toBe(before);

    // Forward again it is still the edited score, and Back leaves cleanly with it autosaved.
    await page.goForward();
    await expect(view).toBeVisible();
    await page.goBack();
    await expect(view).toBeHidden();
    await expect(name).toHaveValue('Only a draft');
    await page.goBack();
    await expect(page).toHaveURL('/');
    await button(page, 'Open menu').click();
    await page.getByRole('link', { name: 'Sheet Music', exact: true }).click();
    await expect(button(page, /^Only a draft/)).toBeVisible();

    // A new score played full screen still keeps its Keep-or-Discard guard on Back.
    await button(page, 'New score').first().click();
    await name.fill('Fresh draft');
    await button(editor, 'Snare').click();
    await button(editor, 'Play full screen').click();
    const freshView = fullScreen(page, 'Fresh draft');
    await expect(freshView).toBeVisible();
    await page.goBack();
    await expect(freshView).toBeHidden();
    await page.goBack();
    await expect(page.getByRole('dialog', { name: 'Keep this score?' })).toBeVisible();
    await expect(page).toHaveURL('/sheet-music');
  });

  test('keys play, pause, move by bar and by line, and close it', async ({ page }) => {
    const { sheet } = await library(page);
    await page.goto(`/sheet-music/${sheet}/play`);
    const view = fullScreen(page);
    const chosen = view.locator('[aria-current="true"]');
    await expect(view).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(chosen).toHaveAccessibleName('Start from bar 2');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(chosen).toHaveAccessibleName('Start from bar 1, time 2');
    await page.keyboard.press('ArrowDown');
    await expect(chosen).not.toHaveAccessibleName('Start from bar 1, time 2');
    await page.keyboard.press('Home');
    await expect(chosen).toHaveCount(0);
    await page.keyboard.press('Space');
    await expect(button(view, 'Pause')).toBeVisible();
    await page.keyboard.press('Space');
    await expect(button(view, 'Play')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(view).toBeHidden();
    await expect(page).toHaveURL('/sheet-music');
  });

  test('a score in a chart has an address of its own and plays at the chart’s tempo', async ({
    page,
  }) => {
    const { chart, sheet } = await library(page);
    await page.goto(`/charts/${chart}/edit`);
    await button(page, /Road map/)
      .first()
      .click();
    await button(
      page.getByRole('dialog', { name: 'Road map', exact: true }),
      'Play full screen',
    ).click();
    const address = `/charts/${chart}/scores/${sheet}-placed/play`;
    await expect(page).toHaveURL(address);
    await expect(button(fullScreen(page), /^Tempo 150 /)).toBeVisible();
    // Opened from its address alone, it still knows both, and closes to its chart.
    await page.goto(address);
    await expect(button(fullScreen(page), /^Tempo 150 /)).toBeVisible();
    await button(fullScreen(page), 'Close full screen').click();
    await expect(page).toHaveURL(`/charts/${chart}/edit`);
    await expect(page.getByRole('heading', { name: 'Northern Lines' }).first()).toBeVisible();
  });

  test('an address with no score behind it says so', async ({ page }) => {
    await library(page);
    await page.goto('/sheet-music/gone/play');
    const missing = page.getByRole('dialog', { name: 'Score not found' });
    await expect(missing.getByRole('heading')).toHaveText('Score not found on this device');
    await button(missing, 'Go back').click();
    await expect(page).toHaveURL('/sheet-music');
    await expect(missing).toBeHidden();
  });
});

test.describe('without motion', () => {
  test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });

  test('a sliding line moves a bar at a time', async ({ page }) => {
    const { sheet } = await library(page, { follow: 'slide', tempo: 120 });
    await page.goto(`/sheet-music/${sheet}/play`);
    await button(fullScreen(page), 'Play').click();
    const places = await page.evaluate(async () => {
      const stage = document.querySelector('dialog[open] [data-mode]')!;
      const head = stage.querySelector<HTMLElement>('[class*="playhead"]')!;
      const track = stage.querySelector<HTMLElement>('[class*="track"]')!;
      const startDeadline = performance.now() + 10_000;
      while (head.style.opacity !== '1' && performance.now() < startDeadline) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      const found = new Set<string>();
      const until = performance.now() + 6500;
      while (performance.now() < until) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        found.add(track.getBoundingClientRect().left.toFixed(0));
      }
      return found.size;
    });
    // Three bars go by at two seconds each.
    expect(places).toBeGreaterThan(1);
    expect(places).toBeLessThanOrEqual(5);
  });
});
