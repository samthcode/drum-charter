import { expect, test, type Locator, type Page } from '@playwright/test';
import { mockYouTube } from './reference-fixture';
import { createDemo } from '../src/lib/demo';
import { emptyLibrary } from '../src/lib/model';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

type Path = Array<[number, number]>;

/** A finger that sets off slightly diagonally, as thumbs do, then slides sideways. */
const DIAGONAL_START: Path = [
  [4, 1],
  [7, 4],
  [9, 8],
  [11, 12],
  [14, 14],
  ...Array.from({ length: 15 }, (_, i): [number, number] => [20 + i * 8, 15]),
];
/** A finger moving up the screen, which scrolls the page down. */
const STRAIGHT_UP: Path = Array.from({ length: 12 }, (_, i): [number, number] => [1, -(i + 1) * 8]);

/** Real touch input through the browser, so touch-action and scroll gestures apply. */
async function touchDrag(page: Page, target: Locator, path: Path, from?: Locator) {
  const box = await (from ?? target).boundingBox();
  if (!box) throw new Error('Nothing to drag');
  const x = box.x + Math.min(20, box.width / 2);
  const y = box.y + box.height / 2;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (const [dx, dy] of path) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: x + dx, y: y + dy }],
    });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

async function valueOf(slider: Locator) {
  return Number(await slider.getAttribute('aria-valuenow'));
}

async function scrollAtRest(page: Page) {
  await page.evaluate(async () => {
    let last = window.scrollY;
    let still = 0;
    while (still < 3) {
      await new Promise(requestAnimationFrame);
      const now = window.scrollY;
      still = now === last ? still + 1 : 0;
      last = now;
    }
  });
}

test('Settings scrub tiles keep a sideways drag that sets off diagonally, and let a vertical one scroll', async ({
  page,
}) => {
  await page.goto('/settings');
  for (const name of ['Text size', 'Click volume']) {
    const tile = page.getByRole('slider', { name, exact: true });
    await page.evaluate(() => window.scrollTo(0, 0));
    const before = await valueOf(tile);
    await touchDrag(page, tile, STRAIGHT_UP);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await scrollAtRest(page);
    expect(await valueOf(tile)).toBe(before);
    await tile.scrollIntoViewIfNeeded();
    await touchDrag(page, tile, DIAGONAL_START);
    // 132px sideways: many steps (or the top of the range), where a lost gesture managed one.
    const max = Number(await tile.getAttribute('aria-valuemax'));
    const minIncrease = name === 'Text size' ? 4 : 15;
    await expect
      .poll(() => valueOf(tile))
      .toBeGreaterThanOrEqual(Math.min(max, before + minIncrease));
  }
});

test('Settings scrub tiles keep a touch drag started on their label or value text', async ({
  page,
}) => {
  await page.goto('/settings');
  const trueBlack = page.getByRole('switch', { name: 'True black', exact: true });
  for (const [name, childSelector] of [
    ['Text size', '.settings-tile-label'],
    ['Click volume', '.settings-tile-value'],
  ] as const) {
    // Focus another control first so focus moves onto the tile mid-drag.
    await trueBlack.focus();
    const tile = page.getByRole('slider', { name, exact: true });
    await tile.scrollIntoViewIfNeeded();
    const before = await valueOf(tile);
    await touchDrag(page, tile, DIAGONAL_START, tile.locator(childSelector));
    const max = Number(await tile.getAttribute('aria-valuemax'));
    const minIncrease = name === 'Text size' ? 4 : 15;
    await expect
      .poll(() => valueOf(tile))
      .toBeGreaterThanOrEqual(Math.min(max, before + minIncrease));
  }
});

async function openDemo(page: Page, youtubeId?: string) {
  const library = emptyLibrary();
  const demo = createDemo();
  library.songs.push({ ...demo.song, youtubeId });
  library.charts.push(demo.chart);
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'touch-scrub.json',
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
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto(`/charts/${demo.chart.id}/edit`);
}

test('playback speed lets vertical swipes scroll and responds to sideways drags and taps', async ({
  page,
}) => {
  await mockYouTube(page);
  await openDemo(page, 'aB3_dE-9xyZ');
  await page.getByRole('button', { name: 'Show YouTube video' }).tap();
  const speed = page.getByRole('slider', { name: 'Playback speed' });
  await expect(page.locator('[data-reference-stage]')).not.toHaveAttribute('data-sliding');
  await touchDrag(page, speed, STRAIGHT_UP);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await scrollAtRest(page);
  expect(await valueOf(speed)).toBe(1);
  await touchDrag(page, speed, [
    [-10, 1],
    [-25, 2],
    [-45, 3],
  ]);
  await expect.poll(() => valueOf(speed)).toBe(0.5);
  await speed.tap();
  await expect.poll(() => valueOf(speed)).toBe(1.5);
});

test('the shelf Aa chip keeps a sideways drag that sets off diagonally', async ({ page }) => {
  await openDemo(page);
  const chip = page.getByRole('slider', { name: 'Text size', exact: true });
  await expect(chip).toBeVisible();
  const before = await valueOf(chip);
  await touchDrag(page, chip, DIAGONAL_START);
  await expect.poll(() => valueOf(chip)).toBeGreaterThan(before + 4);
});

test('the chart dot takes a vertical touch drag without giving up follow or swiping views', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await openDemo(page);
  await page.evaluate(() => {
    const key = 'drumcharter:prefs:v1';
    localStorage.setItem(
      key,
      JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'), countInLength: 'none' }),
    );
  });
  await page.reload();
  const shelf = page.locator('.pill-shelf');
  await shelf.getByRole('button', { name: 'Play', exact: true }).tap();
  const head = page.getByRole('slider', { name: 'Chart position' });
  await expect(head).toBeInViewport();
  await touchDrag(
    page,
    head,
    Array.from({ length: 14 }, (_, i) => [i * 4, (i + 1) * 12]),
  );
  await expect.poll(() => valueOf(head)).toBeGreaterThan(12);
  await expect(shelf.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect(shelf.getByRole('button', { name: 'Follow the song' })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
