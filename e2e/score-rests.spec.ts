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

  // Add a multi-bar rest via the inline Rest button
  await button(editor, 'Multi-bar rest').click();
  await expect(editor.getByText('Multi-bar rest', { exact: true })).toBeVisible();
  await expect(editor.getByText('Bars 2–5 · 4/4')).toBeVisible();
  await expect(button(editor, 'Bars 2–5, 4-bar rest')).toHaveAttribute('aria-pressed', 'true');

  // Resize via quick count, stepper, and direct numeric input
  await button(editor, '16').click();
  await expect(editor.getByText('Bars 2–17 · 4/4')).toBeVisible();
  await button(editor, 'One fewer bar').click();
  await expect(editor.getByText('Bars 2–16 · 4/4')).toBeVisible();

  const countInput = editor.getByLabel('Bars of rest', { exact: true });
  await countInput.fill('8');
  await countInput.press('Enter');
  await expect(editor.getByText('Bars 2–9 · 4/4')).toBeVisible();

  // Add a normal bar straight after the multi-bar rest
  await button(editor, 'Add bar').click();
  await expect(button(editor, 'Bar 10')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Crash').click();

  // Return to the multi-bar rest and verify Write out + Undo
  await button(editor, 'Bars 2–9, 8-bar rest').click();
  await expect(editor.getByText('Bars 2–9 · 4/4')).toBeVisible();
  await button(editor, 'Write out').click();
  await expect(button(editor, 'Bar 2')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Bar 9')).toBeAttached();

  // Undo restores the collapsed 8-bar rest
  await button(editor, 'Undo hit or change').click();
  await expect(button(editor, 'Bars 2–9, 8-bar rest')).toHaveAttribute('aria-pressed', 'true');

  // Repeats page shows the multi-bar rest as one lane and lets its count be edited
  await button(editor, 'Repeats').click();
  const repeats = page.getByRole('dialog', { name: 'Repeats', exact: true });
  await expect(repeats).not.toHaveAttribute('data-morphing');
  await expect(button(repeats, 'Bars 2–9, 8-bar rest')).toHaveAttribute('aria-pressed', 'true');
  await button(repeats, '12 bars').click();
  await expect(button(repeats, 'Bars 2–13, 12-bar rest')).toBeVisible();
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

  await button(editor, 'Kick').click();
  const stave = editor.getByRole('group', { name: 'Stave' });
  const before = (await stave.boundingBox())!;

  await button(editor, 'Multi-bar rest').click();
  await expect(editor.getByText('Bars 2–5 · 4/4')).toBeVisible();
  const after = (await stave.boundingBox())!;

  // Stave top edge stays anchored (nothing shifts under the finger)
  expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(2);
});
