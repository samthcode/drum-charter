import { expect, test, type Page } from '@playwright/test';
import { keyboardFixture, showKeyboard } from './keyboard-fixture';

type Frame = { dockBottom: number; copyBottom: number | null; dockShown: boolean };
type FrameWindow = Window & { dockFrames: Frame[]; stopFrames: () => void };

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

/** Note where the dock and any closing sheet's copy stand on every frame. */
async function watchFrames(page: Page) {
  await page.evaluate(() => {
    const target = window as unknown as FrameWindow;
    target.dockFrames = [];
    let frame = 0;
    const look = () => {
      const dock = document.querySelector('.pill-dock-stage .pill-dock');
      const copy = document.querySelector('.pill-sheet-ghost');
      if (dock)
        target.dockFrames.push({
          dockBottom: dock.getBoundingClientRect().bottom,
          copyBottom: copy?.getBoundingClientRect().bottom ?? null,
          dockShown: getComputedStyle(dock).opacity !== '0',
        });
      frame = requestAnimationFrame(look);
    };
    target.stopFrames = () => cancelAnimationFrame(frame);
    look();
  });
  return () =>
    page.evaluate(() => {
      const target = window as unknown as FrameWindow;
      target.stopFrames();
      return target.dockFrames;
    });
}

test('the dock stays on screen through page changes', async ({ page }) => {
  await page.goto('/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  const stop = await watchFrames(page);
  await page.getByRole('link', { name: /^Sheet/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sheet' })).toBeVisible();
  await page.waitForTimeout(400);
  await page.getByRole('link', { name: 'Back to Settings', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await page.waitForTimeout(400);
  const frames = await stop();
  expect(Math.max(...frames.map((frame) => frame.dockBottom))).toBeLessThanOrEqual(844);
});

test('a sheet closed with the keyboard up comes down to meet the dock', async ({ page }) => {
  await keyboardFixture(page);
  await page.goto('/setlists');
  await page.getByRole('button', { name: 'New setlist', exact: true }).first().click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('textbox').first().click();
  await showKeyboard(page, 480);
  await page.waitForTimeout(500);
  const stop = await watchFrames(page);
  await page.keyboard.press('Escape');
  await showKeyboard(page, null);
  await expect(sheet).toHaveCount(0);
  await expect(page.locator('.pill-sheet-ghost')).toHaveCount(0);
  const landing = (await stop()).filter((frame) => frame.copyBottom !== null && frame.dockShown);
  expect(landing.length).toBeGreaterThan(0);
  // The two meet as one surface, rather than the copy fading away in mid-air.
  for (const frame of landing)
    expect(Math.abs(frame.copyBottom! - frame.dockBottom)).toBeLessThan(20);
});
