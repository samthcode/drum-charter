import { expect, test, type Locator, type Page } from '@playwright/test';

const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole('button', { name, exact: true });

test('a polyrhythm is added, stretched over a barline, saved and exported', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/sheet-music');
  await button(page, 'New score').first().click();
  const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
  await button(editor, 'Kick').click();
  await button(editor, 'Duplicate bar').click();
  await button(editor, 'Bar 1').click();

  // Three over the bar, then five with a rest on the second step.
  await button(editor, 'Add a rhythm over bar 1').click();
  await expect(button(editor, '3 over 4, bar 1')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, '5 equal steps').click();
  await button(editor, 'Ride').click();
  await button(editor, 'Fill steps · Ride').click();
  const steps = editor.getByRole('group', { name: 'Count', exact: true });
  await button(steps, 'Step 2').click();
  await button(editor, 'Clear step').click();

  // The far end is dragged over the barline to the second beat of bar 2.
  await button(editor, '5 over 4, bar 1').click();
  await editor.getByRole('menuitem', { name: /^Beats covered/ }).click();
  // Hovering waits for the neighbouring bars to zoom in.
  await editor.getByRole('slider', { name: 'Last beat covered' }).hover();
  const beat = (await button(editor, 'Bar 2, beat 2').boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(beat.x + beat.width - 4, beat.y + beat.height / 2, { steps: 8 });
  await page.mouse.up();
  await button(editor, 'Done').click();
  const label = button(editor, '5 over 6, bar 1 beat 1 to bar 2 beat 2');
  await expect(label).toHaveAttribute('aria-pressed', 'true');

  // A step in the next bar brings that bar along, and Beats stays in it.
  await button(steps, 'Step 5').click();
  await expect(button(editor, 'Bar 2')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Beats').click();
  await expect(button(editor, 'Bar 2')).toHaveAttribute('aria-pressed', 'true');
  await expect(label).toHaveAttribute('aria-pressed', 'false');

  // Bars that share it are duplicated together, in one step to undo.
  await button(editor, 'Duplicate bars 1–2').click();
  await expect(button(editor, 'Bar 4')).toBeVisible();
  await button(editor, 'Undo hit or change').click();
  await expect(button(editor, 'Bar 3')).toHaveCount(0);

  await editor.getByRole('textbox', { name: 'Sheet name' }).fill('Five over six');
  await button(editor, 'Save').click();
  await expect(editor).toHaveCount(0);
  const played = /5 equal steps over bar 1 beat 1 to bar 2 beat 2: .*Ride/;
  const score = page.getByRole('button', { name: /^Five over six/ });
  await expect(score.getByRole('img')).toHaveAccessibleName(played);
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await expect(score.getByRole('img')).toHaveAccessibleName(played);
  await score.click();
  await page.getByRole('link', { name: 'Print / Export' }).click();
  await expect(page.getByRole('group', { name: /^Page 1 of/ })).toContainText('Five over six');
  await button(page, 'MD, Markdown').click();
  await expect(page.getByLabel('Markdown output')).toContainText(played);
});

test('on a short phone the first beat and rhythm controls stay separate', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/sheet-music');
  await button(page, 'New score').first().click();
  const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
  await button(editor, '1/16').click();
  await button(editor, 'Hi-hat').click();
  await button(editor, 'Fill bar · Hi-hat').click();
  await button(editor, 'Beat 4').click();
  const first = button(editor, 'Beat 1');
  const plus = button(editor, /^Add a rhythm over/);
  const [beat, add] = await Promise.all([first.boundingBox(), plus.boundingBox()]);
  expect(add!.x + add!.width).toBeLessThanOrEqual(beat!.x);
  await first.click();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await plus.click();
  await expect(button(editor, 'Beats')).toBeInViewport({ ratio: 1 });
  await expect(button(editor, '3 over 4, bar 1')).toBeInViewport({ ratio: 1 });
});

test('sixteen steps on a phone are each chosen by their own number', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/sheet-music');
  await button(page, 'New score').first().click();
  const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
  await button(editor, 'Add a rhythm over bar 1').click();
  await button(editor, 'More counts').click();
  await button(editor, 'More counts').click();
  await button(editor, '16 equal steps').click();
  const steps = editor.getByRole('group', { name: 'Count', exact: true });
  for (const step of [2, 7, 12, 15, 16]) {
    await steps.getByText(`${step}`, { exact: true }).click();
    await expect(button(steps, `Step ${step}`)).toHaveAttribute('aria-pressed', 'true');
  }
});
