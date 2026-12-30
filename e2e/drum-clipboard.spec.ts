import { expect, test, type Locator, type Page } from '@playwright/test';
import { dragDown } from './pill-helpers';

const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });

async function newScore(page: Page, drum = 'Hi-hat') {
  await page.goto('/sheet-music');
  await button(page, 'New score').first().click();
  const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
  await expect(editor).not.toHaveAttribute('data-morphing');
  await button(editor, drum).click();
  return editor;
}
async function middle(target: Locator) {
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
/** A count on the pad, such as `e` in beat 1. */
const count = (editor: Locator, beat: number, said: string) =>
  editor
    .getByRole('group', { name: 'Count', exact: true })
    .getByRole('button', { name: new RegExp(`^Beat ${beat}\\b.* · ${said}$`) });
async function drag(page: Page, from: Locator, to: Locator, dy = 0) {
  const a = await middle(from);
  const b = await middle(to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y + dy, { steps: 6 });
  await page.mouse.up();
}
const usePaste = async (page: Page, name: string) => {
  await page.goto('/settings/sheet');
  const choice = page
    .getByRole('group', { name: 'Sheet music paste' })
    .getByRole('button', { name, exact: true });
  await choice.click();
  await expect(choice).toHaveAttribute('aria-pressed', 'true');
};
const selected = (editor: Locator, group: string) =>
  editor.getByRole('group', { name: group, exact: true }).locator('[data-selected-range]');

test('dragging over beats and bars selects them to copy and paste', async ({ page }) => {
  await usePaste(page, 'New bar');
  const editor = await newScore(page);
  await expect(button(editor, 'Paste')).toBeDisabled();
  await button(editor, 'Beat 3').click();
  await expect(button(editor, 'Copy beat 3')).toBeDisabled();
  await button(editor, 'Snare').click();
  await drag(page, button(editor, 'Beat 1'), button(editor, 'Beat 3'), -60);
  await expect(selected(editor, 'Select beat')).toHaveCount(3);
  await expect(editor.getByText('Beats 1–3 selected')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+c');
  await expect(button(editor, 'Paste 3 beats')).toBeEnabled();
  await page.keyboard.press('ControlOrMeta+v');
  await expect(button(editor, 'Bar 2')).toHaveAttribute('aria-pressed', 'true');
  await expect(selected(editor, 'Select beat')).toHaveCount(0);
  await expect(button(editor, 'Hi-hat')).toHaveAttribute('aria-pressed', 'true');

  // A linked repeat can be chained.
  await button(editor, 'Repeats').click();
  await button(page, 'Add %').click();
  await button(page, 'Add %').click();
  await button(page, 'Back to the score').click();
  await expect(editor.getByText('Repeats bar 3')).toBeVisible();
  await drag(page, button(editor, 'Bar 2'), button(editor, 'Bar 4'));
  await expect(selected(editor, 'Bars')).toHaveCount(3);
  await button(editor, 'Copy bars 2–4').click();
  await button(editor, 'Paste 3 bars').click();
  await expect(button(editor, 'Bar 7')).toHaveAttribute('aria-pressed', 'true');
  await expect(editor.getByText('Repeats bar 6')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(button(editor, 'Bar 7')).toHaveCount(0);

  // A range the user picks is replaced.
  await button(editor, 'Bar 1').click();
  await button(editor, 'Bar 4').click({ modifiers: ['Shift'] });
  await expect(selected(editor, 'Bars')).toHaveCount(4);
  await button(editor, 'Paste 3 bars').click();
  await expect(button(editor, 'Bar 4')).toHaveCount(0);

  // Keyboard ranges, and no shortcut while typing a name.
  await button(editor, 'Bar 1').click();
  await button(editor, 'Bar 1').press('Shift+ArrowRight');
  await button(editor, 'Bar 1').press('Shift+ArrowRight');
  await expect(button(editor, 'Copy bars 1–3')).toBeVisible();
  await button(editor, 'Bar 1').press('Shift+ArrowLeft');
  await expect(button(editor, 'Copy bars 1–2')).toBeVisible();
  await editor.getByLabel('Sheet name').fill('Clip');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(button(editor, 'Bar 4')).toHaveCount(0);
  await editor.getByLabel('Sheet name').fill('Clip');
  await button(editor, 'Save').click();
  await expect(editor).toBeHidden();

  // The clipboard reaches other scores, and survives a reload.
  await page.reload();
  const other = await newScore(page);
  await button(other, 'Paste 3 bars').click();
  await expect(button(other, 'Bar 4')).toHaveAttribute('aria-pressed', 'true');
});

test('beats paste over the music from the chosen beat and step', async ({ page }) => {
  const editor = await newScore(page);
  await button(editor, 'Copy beat 1').click();
  // Pasting straight back changes nothing, and says so.
  await button(editor, 'Paste 1 beat').click();
  await expect(editor.getByText('Already here')).toBeVisible();
  await button(editor, 'Beat 4').click();
  await button(editor, 'Paste 1 beat').click();
  await expect(button(editor, 'Bar 2')).toHaveCount(0);
  await expect(button(editor, 'Beat 4')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Hi-hat')).toHaveAttribute('aria-pressed', 'true');

  // From the off-beat, two eighths fill it and the start of the next beat.
  await button(editor, 'Beat 1').click();
  await count(editor, 1, '&').click();
  await button(editor, 'Snare').click();
  await button(editor, 'Copy beat 1').click();
  await button(editor, 'Beat 2').click();
  await count(editor, 2, '&').click();
  await button(editor, 'Paste 1 beat').click();
  await expect(button(editor, 'Bar 2')).toHaveCount(0);
  await expect(count(editor, 2, '&')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Hi-hat')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Beat 3').click();
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');

  // The last off-beat runs on into a new bar.
  await button(editor, 'Beat 4').click();
  await count(editor, 4, '&').click();
  await button(editor, 'Paste 1 beat').click();
  await expect(button(editor, 'Bar 1')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Bar 2').click();
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');

  // Whole bars still go in after the current one.
  await button(editor, 'Copy bar 2').click();
  await button(editor, 'Paste 1 bar').click();
  await expect(button(editor, 'Bar 3')).toHaveAttribute('aria-pressed', 'true');
});

test('steps on the pad select like beats do, to copy and paste', async ({ page }) => {
  const editor = await newScore(page);
  await button(editor, '1/16').click();
  await count(editor, 1, 'e').click();
  await expect(button(editor, 'Copy part of beat 1')).toBeDisabled();
  await button(editor, 'Snare').click();
  await count(editor, 1, 'a').click();
  await button(editor, 'Kick').click();

  // One step.
  await count(editor, 1, 'e').click();
  await button(editor, 'Copy part of beat 1').click();
  await button(editor, 'Beat 3').click();
  await count(editor, 3, '&').click();
  await button(editor, 'Paste notes').click();
  await expect(count(editor, 3, '&')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Copy beat 3')).toBeEnabled();

  // A drag, which can stray above the counts. It never writes, even with a drum locked.
  await button(editor, 'Beat 1').click();
  await count(editor, 1, '1').click();
  await editor.getByRole('button', { name: /^Lock instrument/ }).click();
  await drag(page, count(editor, 1, 'e'), count(editor, 1, 'a'), -40);
  await expect(selected(editor, 'Count')).toHaveCount(3);
  await expect(editor.getByText('Part of beat 1 selected')).toBeVisible();
  await expect(editor.getByText(/1 of 4 Hi-hat, 2 of 4 Snare, 4 of 4 Kick$/)).toBeAttached();
  await editor.getByRole('button', { name: /^Lock instrument/ }).click();
  await button(editor, 'Copy part of beat 1').click();
  await button(editor, 'Beat 2').click();
  await expect(selected(editor, 'Count')).toHaveCount(0);
  await count(editor, 2, '&').click();
  await button(editor, 'Paste notes').click();
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Kick')).toHaveAttribute('aria-pressed', 'false');
  await button(editor, 'Beat 3').click();
  await expect(button(editor, 'Kick')).toHaveAttribute('aria-pressed', 'true');

  // Shift+click and Shift+arrows, back past the start too.
  await button(editor, 'Beat 1').click();
  await count(editor, 1, '&').click();
  await count(editor, 1, 'a').click({ modifiers: ['Shift'] });
  await expect(button(editor, 'Copy part of beat 1')).toBeVisible();
  await count(editor, 1, '&').press('Shift+ArrowLeft');
  await expect(selected(editor, 'Count')).toHaveCount(0);
  await count(editor, 1, '&').press('Shift+ArrowLeft');
  await count(editor, 1, '&').press('Shift+ArrowLeft');
  await count(editor, 1, '&').press('Shift+ArrowLeft');
  await expect(button(editor, 'Copy part of beat 1')).toBeVisible();

  // A new grid covers the whole beat and keeps it selected. Escape and Focus put it down.
  await button(editor, '1/32').click();
  await expect(selected(editor, 'Count')).toHaveCount(8);
  await page.keyboard.press('Escape');
  await expect(selected(editor, 'Count')).toHaveCount(0);
  await button(editor, 'Beat 1').click();
  await expect(button(editor, 'Copy beat 1')).toBeVisible();
  await count(editor, 1, '1').press('Shift+ArrowRight');
  await expect(selected(editor, 'Count')).toHaveCount(2);
  await button(editor, 'Focus').click();
  await button(editor, 'Finish focus').click();
  await expect(selected(editor, 'Count')).toHaveCount(0);

  // One eighth of a split beat has steps of its own.
  await button(editor, 'Split beat').click();
  await button(editor, 'Beat 1, second quaver').click();
  await drag(page, count(editor, 1, '&'), count(editor, 1, 'a'));
  await expect(selected(editor, 'Count')).toHaveCount(3);
  await button(editor, 'Copy part of beat 1').click();
  await button(editor, 'Beat 4').click();
  await button(editor, 'Paste notes').click();
  await count(editor, 4, 'e').click();
  await expect(button(editor, 'Kick')).toHaveAttribute('aria-pressed', 'true');
});

test('the Settings choice puts pasted beats in a new bar', async ({ page }) => {
  await usePaste(page, 'New bar');
  const editor = await newScore(page);
  await button(editor, 'Copy beat 1').click();
  await count(editor, 1, '&').click();
  await button(editor, 'Paste 1 beat').click();
  await expect(button(editor, 'Bar 2')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Hi-hat')).toHaveAttribute('aria-pressed', 'true');
  // A selected run of steps is overwritten all the same.
  await button(editor, 'Beat 3').click();
  await count(editor, 3, '3').press('Shift+ArrowRight');
  await button(editor, 'Paste 1 beat').click();
  await expect(button(editor, 'Bar 3')).toHaveCount(0);
  await expect(button(editor, 'Beat 3')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Hi-hat')).toHaveAttribute('aria-pressed', 'true');
});

test('a bar number selects the whole bar', async ({ page }) => {
  const editor = await newScore(page);
  await button(editor, 'Bar 1').click();
  await expect(selected(editor, 'Bars')).toHaveCount(1);
  await expect(button(editor, 'Copy bar 1')).toBeEnabled();
  await expect(button(editor, 'Repeat bar 1')).toBeVisible();
  // A second tap goes back to writing in the bar.
  await button(editor, 'Bar 1').click();
  await expect(selected(editor, 'Bars')).toHaveCount(0);
  await expect(button(editor, 'Add bar')).toBeVisible();
});

test.describe('touch', () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true });
  test('opening the clipboard keeps the same bars under the finger in landscape', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 667, height: 375 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const editor = await newScore(page, 'Kick');
    for (let i = 0; i < 5; i++) await button(editor, 'Duplicate bar').tap();
    await button(editor, 'Bar 6').tap({ trial: true });
    const last = await middle(button(editor, 'Bar 6'));
    await page.touchscreen.tap(last.x, last.y);
    await button(editor, 'Copy bar 6').tap();
    await expect(button(editor, 'Paste 1 bar')).toBeEnabled();
    // A repeat tap must deselect the bar, even when Paste becomes available.
    await page.touchscreen.tap(last.x, last.y);
    await expect(selected(editor, 'Bars')).toHaveCount(0);
    await expect(button(editor, 'Bar 7')).toHaveCount(0);
    const neighbour = await middle(button(editor, 'Bar 5'));
    await page.touchscreen.tap(last.x, last.y);
    await expect(button(editor, 'Copy bar 6')).toBeVisible();
    await page.touchscreen.tap(neighbour.x, neighbour.y);
    await expect(button(editor, 'Bar 5')).toHaveAttribute('aria-pressed', 'true');
  });

  test('a flick scrolls the bars, and a held touch selects them past the edge', async ({
    page,
  }) => {
    const editor = await newScore(page);
    for (let i = 0; i < 9; i++) await button(editor, 'Duplicate bar').tap();
    await button(editor, 'Bar 10').press('Home');
    const rail = editor.getByRole('group', { name: 'Bars', exact: true });
    const left = () => rail.evaluate((el) => el.scrollLeft);
    await expect.poll(left).toBe(0);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: string, x?: number, y?: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type: type as 'touchStart',
        touchPoints: x === undefined ? [] : [{ x, y: y! }],
      });
    const from = await middle(button(editor, 'Bar 4'));
    await touch('touchStart', from.x, from.y);
    for (let i = 1; i <= 8; i++) await touch('touchMove', from.x - i * 15, from.y);
    await touch('touchEnd');
    await expect.poll(left).toBeGreaterThan(40);
    await expect(selected(editor, 'Bars')).toHaveCount(0);

    // A touch that lands on a moving row only stops it, so let the flick run out.
    await expect
      .poll(async () => {
        const before = await left();
        await page.waitForTimeout(100);
        return (await left()) - before;
      })
      .toBe(0);
    await rail.evaluate((el) => el.scrollTo({ left: 0, behavior: 'instant' }));
    const start = await middle(button(editor, 'Bar 3'));
    await touch('touchStart', start.x, start.y);
    await expect(selected(editor, 'Bars')).toHaveCount(1);
    for (let i = 1; i <= 8; i++) await touch('touchMove', start.x + i * 4, start.y + i);
    await touch('touchMove', 350, start.y);
    await expect(button(editor, 'Copy bars 3–10')).toBeVisible();
    await touch('touchEnd');
    await expect(button(editor, 'Copy bars 3–10')).toBeVisible();

    const beat = await middle(button(editor, 'Beat 4'));
    const first = await middle(button(editor, 'Beat 2'));
    await touch('touchStart', beat.x, beat.y);
    for (let i = 1; i <= 6; i++)
      await touch('touchMove', beat.x + ((first.x - beat.x) * i) / 6, beat.y + 2);
    // Settle the finger before lifting so Chromium's synthetic touch doesn't register a fling.
    await page.waitForTimeout(80);
    await touch('touchMove', first.x, beat.y + 2);
    await touch('touchEnd');
    await expect(button(editor, 'Copy beats 2–4')).toBeVisible();
    await button(editor, 'Beat 1').tap();
    await expect(button(editor, 'Copy beat 1')).toBeVisible();
  });

  test(
    'a menu stays inside the sheet, and closes as the sheet is swiped',
    { tag: '@safari' },
    async ({ page }) => {
      const editor = await newScore(page);
      await button(editor, 'More brushes').tap();
      const menu = page.getByRole('menu');
      await expect(menu).toBeVisible();
      await expect
        .poll(async () => {
          const inner = await menu.boundingBox();
          const outer = await editor.boundingBox();
          return (
            Boolean(inner && outer) &&
            inner!.x >= outer!.x &&
            inner!.x + inner!.width <= outer!.x + outer!.width
          );
        })
        .toBe(true);

      const title = editor.getByRole('heading').first();
      await dragDown(title, [8, 16, 24, 16, 0]);
      await expect(menu).toBeHidden();
      // Only the menu has gone. The sheet went back under the finger, and stays.
      await expect(editor).toBeVisible();
    },
  );

  test('a finger dragged along the counts selects steps', async ({ page }) => {
    const editor = await newScore(page);
    await button(editor, '1/16').tap();
    await count(editor, 1, 'e').tap();
    await button(editor, 'Snare').tap();
    await editor.getByRole('button', { name: /^Lock instrument/ }).tap();
    const cdp = await page.context().newCDPSession(page);
    const from = await middle(count(editor, 1, 'a'));
    const to = await middle(count(editor, 1, 'e'));
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: x === undefined ? [] : [{ x, y: from.y }],
      });
    await touch('touchStart', from.x);
    for (let i = 1; i <= 6; i++) await touch('touchMove', from.x + ((to.x - from.x) * i) / 6);
    // Settle the finger before lifting so Chromium's synthetic touch doesn't register a fling.
    await page.waitForTimeout(80);
    await touch('touchMove', to.x);
    await touch('touchEnd');
    await expect(selected(editor, 'Count')).toHaveCount(3);
    await button(editor, 'Copy part of beat 1').tap();
    await button(editor, 'Beat 2').tap();
    await button(editor, 'Hi-hat').tap();
    await editor.getByRole('button', { name: /^Lock instrument/ }).tap();
    await count(editor, 2, '&').tap();
    await button(editor, 'Paste notes').tap();
    await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');
    await expect(count(editor, 2, '&')).toHaveAttribute('aria-pressed', 'true');
  });
});
