import { expect, test, type Locator, type Page } from '@playwright/test';
import { dragDown } from './pill-helpers';
import {
  barOf,
  beatOf,
  button,
  count,
  drag,
  finger,
  middle,
  newScore as blankScore,
  repeatLastBar,
  tool,
} from './score-editor';

async function newScore(page: Page) {
  const editor = await blankScore(page);
  await button(editor, 'Hi-hat').click();
  return editor;
}
const usePaste = async (page: Page, name: string) => {
  await page.goto('/settings/sheet');
  const choice = page
    .getByRole('group', { name: 'Sheet music paste' })
    .getByRole('button', { name, exact: true });
  await choice.click();
  await expect(choice).toHaveAttribute('aria-pressed', 'true');
};
const bars = (editor: Locator) =>
  editor.getByRole('group', { name: 'Bars', exact: true }).locator('[data-selected]');
const says = (editor: Locator, selection: string) =>
  expect(editor.getByText(new RegExp(`\\. ${selection} selected$`))).toBeAttached();
const nothingSelected = (editor: Locator) =>
  expect(button(editor, 'Done with selection')).toHaveCount(0);

test('beats and bars are selected on the score to copy and paste', async ({ page }) => {
  await usePaste(page, 'New bar');
  const editor = await newScore(page);
  await expect(button(editor, 'Paste')).toBeDisabled();
  await count(editor, 3).click();
  await expect(button(editor, 'Copy part of beat 3')).toBeDisabled();
  await button(editor, 'Snare').click();
  await expect(button(editor, 'Copy beat 3')).toBeEnabled();
  await beatOf(editor, 1).click();
  await says(editor, 'Beat 1');
  await beatOf(editor, 3).click({ modifiers: ['Shift'] });
  await says(editor, 'Beats 1–3');
  await page.keyboard.press('ControlOrMeta+c');
  await expect(button(editor, 'Paste 3 beats')).toBeEnabled();
  await page.keyboard.press('ControlOrMeta+v');
  await expect(barOf(editor, 2)).toHaveAttribute('aria-pressed', 'true');
  await nothingSelected(editor);
  await expect(button(editor, 'Hi-hat')).toHaveAttribute('aria-pressed', 'true');

  // A linked repeat can be chained.
  await button(editor, 'Repeats').click();
  await button(page, 'Add %').click();
  await button(page, 'Add %').click();
  await button(page, 'Back to the score').click();
  await expect(editor.getByText('Repeats bar 3')).toBeVisible();
  await barOf(editor, 2).click();
  await drag(page, barOf(editor, 2), barOf(editor, 4));
  await expect(bars(editor)).toHaveCount(3);
  await button(editor, 'Copy bars 2–4').click();
  await button(editor, 'Paste 3 bars').click();
  await expect(barOf(editor, 7)).toHaveAttribute('aria-pressed', 'true');
  await expect(editor.getByText('Repeats bar 6')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(barOf(editor, 7)).toHaveCount(0);

  // A range the user picks is replaced.
  await barOf(editor, 1).click();
  await barOf(editor, 4).click({ modifiers: ['Shift'] });
  await expect(bars(editor)).toHaveCount(4);
  await button(editor, 'Paste 3 bars').click();
  await expect(barOf(editor, 4)).toHaveCount(0);

  // Keyboard ranges, and no shortcut while typing a name.
  await barOf(editor, 1).click();
  await barOf(editor, 1).press('Shift+ArrowRight');
  await barOf(editor, 1).press('Shift+ArrowRight');
  await expect(button(editor, 'Copy bars 1–3')).toBeVisible();
  await barOf(editor, 1).press('Shift+ArrowLeft');
  await expect(button(editor, 'Copy bars 1–2')).toBeVisible();
  await editor.getByLabel('Sheet name').fill('Clip');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(barOf(editor, 4)).toHaveCount(0);
  await editor.getByLabel('Sheet name').fill('Clip');
  await button(editor, 'Save').click();
  await expect(editor).toBeHidden();

  // The clipboard reaches other scores, and survives a reload.
  await page.reload();
  const other = await newScore(page);
  await button(other, 'Paste 3 bars').click();
  await expect(barOf(other, 4)).toHaveAttribute('aria-pressed', 'true');
});

test('beats paste over the music from the chosen beat and step', async ({ page }) => {
  const editor = await newScore(page);
  await button(editor, 'Copy beat 1').click();
  // Pasting straight back changes nothing, and says so.
  await button(editor, 'Paste 1 beat').click();
  await expect(editor.getByText('Already here')).toBeVisible();
  await count(editor, 4).click();
  await button(editor, 'Paste 1 beat').click();
  await expect(barOf(editor, 2)).toHaveCount(0);
  await expect(count(editor, 4)).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Hi-hat')).toHaveAttribute('aria-pressed', 'true');

  // From the off-beat, two eighths fill it and the start of the next beat.
  await count(editor, 1, '&').click();
  await button(editor, 'Snare').click();
  await button(editor, 'Copy beat 1').click();
  await count(editor, 2, '&').click();
  await button(editor, 'Paste 1 beat').click();
  await expect(barOf(editor, 2)).toHaveCount(0);
  await expect(count(editor, 2, '&')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Hi-hat')).toHaveAttribute('aria-pressed', 'true');
  await count(editor, 3).click();
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');

  // The last off-beat runs on into a new bar.
  await count(editor, 4, '&').click();
  await button(editor, 'Paste 1 beat').click();
  await expect(barOf(editor, 1)).toHaveAttribute('aria-pressed', 'true');
  await count(editor, 1, '1', 2).click();
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');

  // Whole bars still go in after the current one.
  await barOf(editor, 2).click();
  await button(editor, 'Copy bar 2').click();
  await button(editor, 'Paste 1 bar').click();
  await expect(barOf(editor, 3)).toHaveAttribute('aria-pressed', 'true');
});

test('steps select like beats do, to copy and paste', async ({ page }) => {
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
  await count(editor, 3, '&').click();
  await button(editor, 'Paste notes').click();
  await expect(count(editor, 3, '&')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Copy beat 3')).toBeEnabled();

  // A drag, which can stray above the counts. It never writes, even with a drum locked.
  await button(editor, 'Hi-hat').click({ delay: 700 });
  await expect(button(editor, 'Hi-hat, locked')).toBeVisible();
  await drag(page, count(editor, 1, 'e'), count(editor, 1, 'a'), -40);
  await says(editor, 'Part of beat 1');
  await expect(editor.getByText(/1 of 4 Hi-hat, 2 of 4 Snare, 4 of 4 Kick\./)).toBeAttached();
  await button(editor, 'Hi-hat, locked').click();
  await button(editor, 'Copy part of beat 1').click();
  await count(editor, 2, '&').click();
  await nothingSelected(editor);
  await button(editor, 'Paste notes').click();
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Kick')).toHaveAttribute('aria-pressed', 'false');
  await count(editor, 3).click();
  await expect(button(editor, 'Kick')).toHaveAttribute('aria-pressed', 'true');

  // Shift+click and Shift+arrows, back past the start too.
  await count(editor, 1, '&').click();
  await count(editor, 1, 'a').click({ modifiers: ['Shift'] });
  await says(editor, 'Part of beat 1');
  await count(editor, 1, '&').press('Shift+ArrowLeft');
  await nothingSelected(editor);
  await count(editor, 1, '&').press('Shift+ArrowLeft');
  await count(editor, 1, '&').press('Shift+ArrowLeft');
  await count(editor, 1, '&').press('Shift+ArrowLeft');
  await says(editor, 'Part of beat 1');

  // A new grid covers the whole beat and keeps it selected. Escape and an open note put it down.
  await button(editor, '1/32').click();
  await says(editor, 'Beat 1');
  await page.keyboard.press('Escape');
  await nothingSelected(editor);
  await count(editor, 1).press('Shift+ArrowRight');
  await says(editor, 'Part of beat 1');
  await page.keyboard.press('e');
  await button(editor, 'Finish focus').click();
  await nothingSelected(editor);

  // One eighth of a split beat has steps of its own.
  await tool(editor, 'Split beat');
  await drag(page, count(editor, 1, '&'), count(editor, 1, 'a'));
  await says(editor, 'Part of beat 1');
  await button(editor, 'Copy part of beat 1').click();
  await count(editor, 4).click();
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
  await expect(barOf(editor, 2)).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Hi-hat')).toHaveAttribute('aria-pressed', 'true');
  // A selected run of steps is overwritten all the same.
  await count(editor, 3, '3', 2).click();
  await count(editor, 3, '3', 2).press('Shift+ArrowRight');
  await button(editor, 'Paste 1 beat').click();
  await expect(barOf(editor, 3)).toHaveCount(0);
  await expect(count(editor, 3, '3', 2)).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Hi-hat')).toHaveAttribute('aria-pressed', 'true');
});

test('a bar number selects the whole bar', async ({ page }) => {
  const editor = await newScore(page);
  await barOf(editor, 1).click();
  await expect(bars(editor)).toHaveCount(1);
  await expect(button(editor, 'Copy bar 1')).toBeEnabled();
  await expect(button(editor, 'Repeat bar 1')).toBeVisible();
  // A second tap goes back to writing in the bar.
  await barOf(editor, 1).click();
  await expect(bars(editor)).toHaveCount(0);
  await expect(button(editor, 'Repeat beat')).toBeVisible();
});

test.describe('touch', () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true });
  test('a drag along the bars slides the score, and a held touch selects them', async ({
    page,
  }) => {
    const editor = await newScore(page);
    for (let i = 0; i < 9; i++) await repeatLastBar(editor);
    await barOf(editor, 10).press('Home');
    const left = () => editor.locator('[data-tape-roll]').evaluate((el) => el.scrollLeft);
    await expect.poll(left).toBe(0);
    const touch = await finger(page);
    const [one, three, eight] = [
      await middle(barOf(editor, 1)),
      await middle(barOf(editor, 3)),
      await middle(barOf(editor, 8)),
    ];
    const along = async (from: typeof one, to: typeof one) => {
      for (let i = 1; i <= 8; i++)
        await touch('touchMove', { x: from.x + ((to.x - from.x) * i) / 8, y: from.y + i });
    };
    await touch('touchStart', one);
    await along(one, eight);
    await touch('touchEnd');
    await expect.poll(left).toBeGreaterThan(1000);
    await nothingSelected(editor);

    await touch('touchStart', three);
    await expect(bars(editor)).toHaveCount(1);
    await along(three, { x: 359, y: three.y });
    await expect(button(editor, 'Copy bars 3–10')).toBeVisible();
    await touch('touchEnd');
    await expect(button(editor, 'Copy bars 3–10')).toBeVisible();

    // A selected run gives its tools the row. Once it is copied, Paste waits beside Undo.
    await button(editor, 'Copy bars 3–10').tap();
    await button(editor, 'Done with selection').tap();
    await nothingSelected(editor);
    await expect(button(editor, 'Paste 8 bars')).toBeVisible();
  });

  test('a tap counts straight after a swipe that never slowed down', async ({ page }) => {
    const editor = await newScore(page);
    for (let i = 0; i < 3; i++) await repeatLastBar(editor);
    await barOf(editor, 1).click();
    const touch = await finger(page);
    const swipe = async (from: Locator, to: Locator) => {
      const [a, b] = [await middle(from), await middle(to)];
      await touch('touchStart', a);
      for (let i = 1; i <= 10; i++) {
        await touch('touchMove', { x: a.x + ((b.x - a.x) * i) / 10, y: a.y });
        await page.waitForTimeout(12);
      }
      await touch('touchEnd');
    };
    const snare = button(editor, 'Snare');
    await swipe(barOf(editor, 4), barOf(editor, 1));
    await snare.tap();
    await expect(snare).toHaveAttribute('aria-pressed', 'true');

    await swipe(count(editor, 1), count(editor, 3));
    await button(editor, /^Copy /).tap();
    await button(editor, 'Done with selection').tap();
    await expect(button(editor, /^Paste /)).toBeVisible();
  });

  test(
    'a menu stays inside the sheet, and closes as the sheet is swiped',
    { tag: '@safari' },
    async ({ page }) => {
      const editor = await newScore(page);
      await button(editor, 'More tools').tap();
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
    const touch = await finger(page);
    // Held on its name, the snare stays on for the counts. A drag along them still selects.
    const snare = await middle(button(editor, 'Snare'));
    await touch('touchStart', snare);
    await expect(button(editor, 'Snare, locked')).toBeVisible();
    await touch('touchEnd');
    const from = await middle(count(editor, 1, 'a'));
    const to = await middle(count(editor, 1, 'e'));
    await touch('touchStart', from);
    for (let i = 1; i <= 6; i++)
      await touch('touchMove', { x: from.x + ((to.x - from.x) * i) / 6, y: from.y });
    // Settle the finger before lifting so Chromium's synthetic touch doesn't register a fling.
    await page.waitForTimeout(80);
    await touch('touchMove', to);
    await touch('touchEnd');
    await says(editor, 'Part of beat 1');
    await button(editor, 'Copy part of beat 1').tap();
    await button(editor, 'Done with selection').tap();
    await button(editor, 'Snare, locked').tap();
    await count(editor, 2, '&').tap();
    await button(editor, 'Paste notes').tap();
    await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');
    await expect(count(editor, 2, '&')).toHaveAttribute('aria-pressed', 'true');
  });
});
