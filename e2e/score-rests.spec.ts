import { expect, test, type Locator, type Page } from '@playwright/test';

const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });

test('create, resize, write out, undo, and save a multi-bar rest in the score editor', async ({
  page,
}) => {
  await page.goto('/sheet-music');
  await button(page, 'New score').first().click();
  const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });

  // Write a beat in bar 1
  await button(editor, 'Kick').click();

  // Add a multi-bar rest via the inline Rest button and verify playback on a trailing rest
  await button(editor, 'Multi-bar rest').click();
  await expect(editor.getByText('Multi-bar rest', { exact: true })).toBeVisible();
  await expect(editor.getByText('Bars 2–5 · 4/4')).toBeVisible();
  await expect(button(editor, 'Bars 2–5, 4-bar rest')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Play').click();
  await expect(button(editor, 'Pause')).toBeVisible();
  await button(editor, 'Pause').click();

  // Resize via quick count, stepper, and direct numeric input
  await button(editor, '16').click();
  await expect(editor.getByText('Bars 2–17 · 4/4')).toBeVisible();
  await button(editor, 'One fewer bar').click();
  await expect(editor.getByText('Bars 2–16 · 4/4')).toBeVisible();

  // Type a count then immediately tap +, quick pill, and Write out without dropping clicks
  const countInput = editor.getByLabel('Bars of rest', { exact: true });
  await countInput.fill('15');
  await button(editor, 'One more bar').click();
  await expect(editor.getByText('Bars 2–17 · 4/4')).toBeVisible();

  await countInput.fill('6');
  await button(editor, '12').click();
  await expect(editor.getByText('Bars 2–13 · 4/4')).toBeVisible();

  // Keyboard Enter on + keeps focus so repeated presses work
  const moreBtn = button(editor, 'One more bar');
  await moreBtn.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(editor.getByText('Bars 2–15 · 4/4')).toBeVisible();

  await countInput.fill('8');
  await countInput.press('Enter');
  await expect(editor.getByText('Bars 2–9 · 4/4')).toBeVisible();

  // Add a normal bar straight after the multi-bar rest
  await button(editor, 'Add bar').click();
  await expect(button(editor, 'Bar 10')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Crash').click();

  // Return to the multi-bar rest and verify type-then-Write-out + Undo
  await button(editor, 'Bars 2–9, 8-bar rest').click();
  await expect(editor.getByText('Bars 2–9 · 4/4')).toBeVisible();
  await countInput.fill('9');
  await button(editor, 'Write out').click();
  await expect(button(editor, 'Bar 2')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Bar 9')).toBeAttached();

  // Undo restores the collapsed 8-bar rest
  await button(editor, 'Undo hit or change').click();
  await expect(button(editor, 'Bars 2–9, 8-bar rest')).toHaveAttribute('aria-pressed', 'true');

  // Repeats page shows the multi-bar rest as one lane and lets its count be edited without blur-dropping clicks
  await button(editor, 'Repeats').click();
  const repeats = page.getByRole('dialog', { name: 'Repeats', exact: true });
  await expect(repeats).not.toHaveAttribute('data-morphing');
  await expect(button(repeats, 'Bars 2–9, 8-bar rest')).toHaveAttribute('aria-pressed', 'true');
  await repeats.getByLabel('Bars of rest', { exact: true }).fill('1');
  await button(repeats, '12').click();
  await expect(button(repeats, 'Bars 2–13, 12-bar rest')).toBeVisible();
  await expect(button(repeats, 'Write out')).toBeInViewport();
  await button(repeats, 'Back to the score').click();

  // Save the score and verify the library card reflects the full 14-bar count
  await editor.getByLabel('Sheet name').fill('Intro with rest');
  await button(editor, 'Save').click();
  await expect(page.getByText('Intro with rest')).toBeVisible();
  await expect(page.getByText('4/4 · 14 bars')).toBeVisible();
});

test('multi-bar rest editor holds height steady on narrow phone viewport', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/sheet-music');
  await button(page, 'New score').first().click();
  const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
  await expect(editor).not.toHaveAttribute('data-morphing');

  await button(editor, 'Kick').click();
  const stave = editor.getByRole('group', { name: 'Stave' });
  const single = (await stave.boundingBox())!;

  await button(editor, 'Multi-bar rest').click();
  await expect(editor.getByText('Bars 2–5 · 4/4')).toBeVisible();
  const rest = (await stave.boundingBox())!;
  expect(rest.y).toBeGreaterThan(single.y);

  // Once the second bar introduces the strip, switching between the rest
  // and a written bar must keep the stave anchored.
  await button(editor, 'Bar 1').click();
  const written = (await stave.boundingBox())!;
  expect(Math.abs(written.y - rest.y)).toBeLessThanOrEqual(2);

  // Leading multi-bar rest with metre keeps tab label on one line
  await button(editor, 'Kick').click(); // clear bar 1
  await button(editor, 'Bars 2–5, 4-bar rest').click();
  await button(editor, 'Bar 1').click({ modifiers: ['Shift'] });
  await button(editor, 'Multi-bar rest for bars 1–5').click();
  await button(editor, '16').click();
  const leadTab = button(editor, 'Bars 1–16, 16-bar rest');
  await expect(leadTab).toBeVisible();
  const wrappedLines = await leadTab
    .locator('span')
    .first()
    .evaluate((el) => {
      const range = document.createRange();
      range.selectNode(el.firstChild!);
      return range.getClientRects().length;
    });
  expect(wrappedLines).toBe(1);
});
