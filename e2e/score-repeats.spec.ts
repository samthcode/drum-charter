import { expect, test, type Locator, type Page } from '@playwright/test';

const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });

/** A score of so many bars with a kick on the first beat of each, open on its Repeats page. */
async function openRepeats(page: Page, bars: number) {
  await page.goto('/sheet-music');
  await button(page, 'New score').first().click();
  const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
  await button(editor, 'Kick').click();
  for (let i = 1; i < bars; i++) await button(editor, 'Duplicate bar').click();
  await button(editor, 'Bar 1').click();
  await button(editor, 'Repeats').click();
  const repeats = page.getByRole('dialog', { name: 'Repeats', exact: true });
  await expect(repeats).not.toHaveAttribute('data-morphing');
  return { editor, repeats };
}
const middle = async (target: Locator) => {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
async function drag(page: Page, from: Locator, to: Locator) {
  const [a, b] = [await middle(from), await middle(to)];
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
}
const selected = (repeats: Locator, name: string) =>
  expect(
    repeats
      .getByRole('group', { name: 'Repeat what is selected' })
      .getByText(name, { exact: true }),
  ).toBeVisible();

test('dragging takes bars, beats or notes, and a full bar is called one', async ({ page }) => {
  const { repeats } = await openRepeats(page, 4);
  await selected(repeats, 'Bar 1');
  await drag(page, button(repeats, 'Bar 2'), button(repeats, 'Bar 4'));
  await selected(repeats, 'Bars 2–4');
  await drag(page, button(repeats, 'Bar 1, beat 2'), button(repeats, 'Bar 1, beat 3'));
  await selected(repeats, 'Bar 1, beats 2–3');
  await drag(page, button(repeats, 'Bar 2, beat 1'), button(repeats, 'Bar 2, beat 4'));
  await selected(repeats, 'Bar 2');
  // Over the notes themselves, any run of them.
  const a = await middle(button(repeats, 'Bar 1, beat 1'));
  const b = await middle(button(repeats, 'Bar 1, beat 2'));
  await page.mouse.move(a.x - 4, a.y - 60);
  await page.mouse.down();
  await page.mouse.move(b.x - 14, b.y - 60, { steps: 8 });
  await page.mouse.up();
  await selected(repeats, 'Bar 1, part of beats 1–2');
  await expect(repeats.getByText(/\bstep/i)).toHaveCount(0);
  await button(repeats, 'Clear selection').click();
  await expect(repeats.getByText('Drag over bar numbers, beats or notes')).toBeVisible();
});

test('Select builds one run of bars by tapping', async ({ page }) => {
  const { repeats } = await openRepeats(page, 6);
  const bar = (n: number) => button(repeats, `Bar ${n}`);
  await button(repeats, 'Select').click();
  await expect(repeats.getByText('Tap the first bar or beat, then the last')).toBeVisible();
  await bar(2).click();
  await bar(5).click();
  await selected(repeats, 'Bars 2–5');
  await bar(5).click();
  await selected(repeats, 'Bars 2–4');
  await bar(1).click();
  await selected(repeats, 'Bars 1–4');
  await expect(bar(4)).toHaveAttribute('aria-pressed', 'true');
  await expect(bar(5)).toHaveAttribute('aria-pressed', 'false');
  // A run of beats goes on, and comes back, past the end of a bar.
  const beat = (n: number, of: number) => button(repeats, `Bar ${n}, beat ${of}`);
  await button(repeats, 'Clear selection').click();
  await beat(2, 1).click();
  await beat(2, 4).click();
  await selected(repeats, 'Bar 2');
  await beat(3, 2).click();
  await selected(repeats, 'Bar 2, beat 1 to bar 3, beat 2');
  await beat(2, 4).click();
  await beat(2, 4).click();
  await selected(repeats, 'Bar 2, beats 1–3');
  // Back to one bar a tap.
  await button(repeats, 'Select').click();
  await bar(6).click();
  await selected(repeats, 'Bar 6');
  await bar(4).click({ modifiers: ['Shift'] });
  await selected(repeats, 'Bars 4–6');
  // Nothing is left to extend from.
  await button(repeats, 'Clear selection').click();
  await bar(2).click({ modifiers: ['Shift'] });
  await selected(repeats, 'Bar 2');
});

test('a repeat gets endings, loses them again, and every change can be undone', async ({
  page,
}) => {
  const { editor, repeats } = await openRepeats(page, 4);
  await drag(page, button(repeats, 'Bar 1'), button(repeats, 'Bar 3'));
  await button(repeats, 'Repeat').click();
  await button(repeats, 'Different ending').click();
  // The second ending is a copy in a bar of its own.
  await selected(repeats, 'Ending 2');
  await expect(button(repeats, 'Bar 5')).toBeVisible();
  await repeats.getByRole('button', { name: /^Repeat of bars 1–4/ }).click();
  await repeats.getByLabel('Total plays').fill('4');
  await repeats.getByLabel('Total plays').press('Enter');
  await selected(repeats, 'Plays 1–3 (3×), then 1–2, 4');
  await button(repeats, 'Ending 1–3.').click();
  await button(repeats, 'Join to next').click();
  // With one ending left there is nothing to tell apart.
  await expect(repeats.getByRole('button', { name: /^Ending \d/ })).toHaveCount(0);
  for (let i = 0; i < 4; i++) await button(repeats, 'Undo').click();
  // Ready to try something else on the same bars.
  await selected(repeats, 'Bars 1–3');
  await expect(button(repeats, 'Bar 5')).toHaveCount(0);
  await expect(repeats.getByRole('button', { name: /^Repeat of/ })).toHaveCount(0);
  await button(repeats, 'Redo').click();
  await button(repeats, 'Back to the score').click();
  // The editor's own history holds the same changes.
  await expect(button(editor, 'Repeats')).toBeFocused();
  await expect(editor.locator('.pill-sheet-swap-out')).toHaveCount(0);
  await expect(editor.getByText('2×')).toBeVisible();
  await button(editor, 'Undo hit or change').click();
  await expect(editor.getByText('2×')).toHaveCount(0);
});

test('a % is added after two bars, written out, or refused with the reason', async ({ page }) => {
  const { repeats } = await openRepeats(page, 3);
  await drag(page, button(repeats, 'Bar 1'), button(repeats, 'Bar 2'));
  await button(repeats, 'Add %').click();
  await selected(repeats, 'Bars 3–4');
  await expect(button(repeats, 'Bar 3, repeats bars 1–2')).toBeVisible();
  // One sign, so both of its bars are taken together.
  await button(repeats, 'Bar 1').click();
  await button(repeats, 'Bar 4, repeats bars 1–2').click();
  await selected(repeats, 'Bars 3–4');
  await button(repeats, 'Write out').click();
  await expect(button(repeats, 'Bar 3')).toBeVisible();
  await drag(page, button(repeats, 'Bar 1'), button(repeats, 'Bar 3'));
  const add = button(repeats, 'Add %');
  await expect(add).toHaveAttribute('aria-disabled', 'true');
  await add.dispatchEvent('click');
  await expect(repeats.getByText('A % stands for one bar or two.')).toBeVisible();
});

test('the page works from the keyboard, and plays from the selection', async ({ page }) => {
  const { editor, repeats } = await openRepeats(page, 4);
  await button(repeats, 'Bar 1').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await selected(repeats, 'Bars 2–3');
  await page.keyboard.press('ArrowDown');
  await expect(button(repeats, 'Bar 3, beat 1')).toBeFocused();
  await page.keyboard.press('Shift+ArrowRight');
  await selected(repeats, 'Bar 3, beats 1–2');
  await page.keyboard.press('d');
  await selected(repeats, 'Bar 3, beats 3–4');
  await page.keyboard.press('ControlOrMeta+z');
  await button(repeats, 'Bar 3').press('Enter');
  await page.keyboard.press('Space');
  await expect(button(repeats, 'Pause')).toBeVisible();
  await button(repeats, 'Stop').click();
  await page.keyboard.press('Escape');
  await expect(repeats).toHaveCount(0);
  await expect(button(editor, 'Bar 3')).toHaveAttribute('aria-pressed', 'true');
});

test('clearing from the keyboard keeps the place in a long score', async ({ page }) => {
  const { repeats } = await openRepeats(page, 24);
  await button(repeats, 'Bar 1').press('End');
  await button(repeats, 'Bar 24').press('Enter');
  await selected(repeats, 'Bar 24');
  await button(repeats, 'Clear selection').press('Enter');
  await expect(button(repeats, 'Bar 24')).toBeFocused();
  await expect(button(repeats, 'Bar 24')).toBeInViewport();
});

test.describe('touch', () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true });
  test('a drag along a line at the edge of the page takes nothing past it', async ({ page }) => {
    const { repeats } = await openRepeats(page, 16);
    const body = repeats.locator('.pill-sheet-body');
    const beat = (n: number) => button(repeats, `Bar 9, beat ${n}`);
    await body.evaluate((el) => {
      const count = el.querySelector('[aria-label="Bar 9, beat 1"]')!;
      const [a, b] = [count, el].map((e) => e.getBoundingClientRect().bottom);
      el.scrollTop += a - b + 6;
    });
    const [a, b] = await Promise.all(
      [1, 3].map(async (n) => {
        const box = (await beat(n).boundingBox())!;
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      }),
    );
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 8 });
    // Long enough for the page to have scrolled a line away.
    await page.waitForTimeout(400);
    await page.mouse.up();
    await selected(repeats, 'Bar 9, beats 1–3');
  });
  test('a finger takes bars over several lines, and scrolls when it sets off upwards', async ({
    page,
  }) => {
    const { repeats } = await openRepeats(page, 12);
    const cdp = await page.context().newCDPSession(page);
    async function swipe(path: { x: number; y: number }[]) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [path[0]] });
      for (const [i, to] of path.entries()) {
        const from = path[i - 1];
        for (let n = 1; from && n <= 6; n++)
          await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [
              { x: from.x + ((to.x - from.x) * n) / 6, y: from.y + ((to.y - from.y) * n) / 6 },
            ],
          });
      }
      await page.waitForTimeout(80);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    const [one, six] = [
      await middle(button(repeats, 'Bar 1')),
      await middle(button(repeats, 'Bar 6')),
    ];
    await swipe([one, { x: one.x + 60, y: one.y }, six]);
    await selected(repeats, 'Bars 1–6');
    await expect(repeats).toBeVisible();
    // Up and down is the page's own.
    const body = repeats.locator('.pill-sheet-body');
    const before = await body.evaluate((el) => el.scrollTop);
    const five = await middle(button(repeats, 'Bar 5'));
    await swipe([five, { x: five.x, y: five.y - 160 }]);
    await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(before);
    await selected(repeats, 'Bars 1–6');
  });
});
