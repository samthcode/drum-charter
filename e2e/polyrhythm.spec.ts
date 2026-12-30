import { expect, test } from '@playwright/test';
import { barOf, beatOf, button, count, drag, newScore, repeatLastBar, tool } from './score-editor';

test('a polyrhythm is added, stretched over a barline, saved and exported', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const editor = await newScore(page);
  await button(editor, 'Kick').click();
  await repeatLastBar(editor);
  await count(editor, 1).click();

  // Three over the bar, then five with a rest on the second step.
  await tool(editor, 'Polyrhythm');
  await expect(button(editor, '3 over 4, bar 1')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, '5 equal steps').click();
  await button(editor, 'Ride').click();
  await tool(editor, 'Fill steps');
  const steps = editor.getByRole('group', { name: 'Count', exact: true });
  await button(steps, 'Step 2').click();
  await tool(editor, 'Clear step');

  // The far end is dragged over the barline to the second beat of bar 2.
  await button(editor, '5 over 4, bar 1').click();
  await editor.getByRole('menuitem', { name: /^Beats covered/ }).click();
  await editor.getByRole('slider', { name: 'Last beat covered' }).hover();
  const beat = (await beatOf(editor, 2, 2).boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(beat.x + beat.width - 4, beat.y + beat.height / 2, { steps: 8 });
  await page.mouse.up();
  await button(editor, 'Done').click();
  const label = button(editor, '5 over 6, bar 1 beat 1 to bar 2 beat 2');
  await expect(label).toHaveAttribute('aria-pressed', 'true');

  // A step in the next bar brings that bar along, and Beats stays in it.
  await button(steps, 'Step 5').click();
  await expect(button(editor, 'Bar 2')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Write in the beats').click();
  await expect(button(editor, 'Bar 2')).toHaveAttribute('aria-pressed', 'true');
  await expect(label).toHaveAttribute('aria-pressed', 'false');

  // Bars that share it are repeated together, in one step to undo.
  await button(editor, 'Bar 1').click();
  await button(editor, 'Repeat bars 1–2').click();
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

test('sixteen steps on a phone are each chosen by their own number', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const editor = await newScore(page);
  await tool(editor, 'Polyrhythm');
  const sixteen = button(editor, '16 equal steps');
  while (!(await sixteen.isVisible())) await button(editor, 'More counts').click();
  await sixteen.click();
  const steps = editor.getByRole('group', { name: 'Count', exact: true });
  for (const step of [2, 7, 12, 15, 16]) {
    await steps.getByText(`${step}`, { exact: true }).click();
    await expect(button(steps, `Step ${step}`)).toHaveAttribute('aria-pressed', 'true');
  }
});

test('ordinary counts beside a polyrhythm are selected as themselves', async ({ page }) => {
  const editor = await newScore(page);
  await button(editor, 'New bar').click();
  await barOf(editor, 1).click();
  await button(editor, 'Done with selection').click();
  await tool(editor, 'Polyrhythm');
  await expect(button(editor, /^\d+ over 4, bar 1$/)).toHaveAttribute('aria-pressed', 'true');
  await drag(page, count(editor, 1, '1', 2), count(editor, 2, '2', 2));
  await expect(button(editor, /^\d+ over 4, bar 1$/)).toHaveAttribute('aria-pressed', 'false');
  await expect(button(editor, 'Copy part of beats 1–2')).toBeVisible();
});

test('two rhythms over the same beats each have a label to tap', async ({ page }) => {
  const editor = await newScore(page);
  await tool(editor, 'Polyrhythm');
  await button(editor, 'Write in the beats').click();
  await tool(editor, 'Polyrhythm');
  const labels = editor.getByRole('group', { name: 'Rhythms', exact: true }).getByRole('button');
  await expect(labels).toHaveCount(2);
  for (const i of [0, 1]) {
    await labels.nth(i).click();
    await expect(labels.nth(i)).toHaveAttribute('aria-pressed', 'true');
  }
});
