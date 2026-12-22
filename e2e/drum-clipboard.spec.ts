import { expect, test, type Locator, type Page } from '@playwright/test';

const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });

async function newScore(page: Page) {
  await page.goto('/sheet-music');
  await button(page, 'New score').first().click();
  const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
  await button(editor, 'Hi-hat').click();
  return editor;
}
async function middle(target: Locator) {
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
const selected = (editor: Locator, group: string) =>
  editor.getByRole('group', { name: group, exact: true }).locator('[data-selected-range]');

test('dragging over beats and bars selects them to copy and paste', async ({ page }) => {
  const editor = await newScore(page);
  await expect(button(editor, 'Paste')).toBeDisabled();
  await button(editor, 'Beat 3').click();
  await expect(button(editor, 'Copy beat 3')).toBeDisabled();
  await button(editor, 'Snare').click();
  let from = await middle(button(editor, 'Beat 1'));
  let to = await middle(button(editor, 'Beat 3'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y - 60, { steps: 6 });
  await page.mouse.up();
  await expect(selected(editor, 'Select beat')).toHaveCount(3);
  await expect(editor.getByText('Beats 1–3 selected')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+c');
  await expect(button(editor, 'Paste 3 beats')).toBeEnabled();
  await page.keyboard.press('ControlOrMeta+v');
  await expect(button(editor, 'Bar 2')).toHaveAttribute('aria-pressed', 'true');
  await expect(selected(editor, 'Select beat')).toHaveCount(0);
  await expect(button(editor, 'Hi-hat')).toHaveAttribute('aria-pressed', 'true');

  // One tap makes a linked repeat, which can be chained.
  await button(editor, 'Add repeat bar').click();
  await button(editor, 'Add repeat bar').click();
  await expect(editor.getByText('Repeats bar 3')).toBeVisible();
  from = await middle(button(editor, 'Bar 2'));
  to = await middle(button(editor, 'Bar 4'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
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

test('the Settings choice pastes over the music from the chosen beat', async ({ page }) => {
  await page.goto('/settings/sheet');
  await page
    .getByRole('group', { name: 'Sheet music paste' })
    .getByRole('button', { name: 'Overwrite from beat' })
    .click();
  const editor = await newScore(page);
  await button(editor, 'Copy beat 1').click();
  await button(editor, 'Beat 4').click();
  await button(editor, 'Paste 1 beat').click();
  await expect(button(editor, 'Bar 2')).toHaveCount(0);
  await expect(button(editor, 'Beat 4')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Hi-hat')).toHaveAttribute('aria-pressed', 'true');
  // One bar has no tab, so its number selects it.
  await button(editor, 'Bar 1 of 1').click();
  await expect(button(editor, 'Copy bar 1')).toBeEnabled();
});

test.describe('touch', () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true });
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
});
