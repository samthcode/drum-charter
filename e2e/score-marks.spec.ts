import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { seeWhatIsThere } from './pill-helpers';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });

async function newScore(page: Page, name: string) {
  await page.goto('/sheet-music');
  await button(page, 'New score').first().tap();
  const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
  await editor.getByLabel('Sheet name').fill(name);
  return editor;
}
/** One page of the Phrase sheet, from the editor. */
async function open(page: Page, editor: Locator, tab: string) {
  await button(editor, 'Phrase').tap();
  const dialog = page.getByRole('dialog', { name: 'Phrase', exact: true });
  await button(dialog, tab).tap();
  return dialog;
}
/** The score as the text export says it, which names every mark. */
async function exported(page: Page, name: string) {
  await page.getByRole('button', { name: new RegExp(`^${name} \\d`) }).tap();
  await page.getByRole('link', { name: 'Print / Export' }).tap();
  await page.getByRole('button', { name: 'Text, Plain text' }).tap();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /^(Save|Download)/ }).tap(),
  ]);
  return readFile(await download.path(), 'utf8');
}

test('feel, tempo, text and a fermata are written, edited, undone and exported', async ({
  page,
}) => {
  const editor = await newScore(page, 'Brushes');
  await button(editor, 'Snare').tap();
  let phrase = await open(page, editor, 'Tempo');
  await button(phrase, 'Swing quavers').tap();
  phrase = await open(page, editor, 'Tempo');
  await expect(button(phrase, 'Swing quavers')).toHaveAttribute('aria-pressed', 'true');
  await phrase.getByLabel('Beats per minute').fill('900');
  await expect(button(phrase, 'Write tempo')).toBeDisabled();
  await phrase.getByLabel('Beats per minute').fill('132');
  await button(phrase, 'Write tempo').tap();
  phrase = await open(page, editor, 'Tempo');
  await button(phrase, 'Fermata').tap();

  await button(editor, 'Beat 3').tap();
  phrase = await open(page, editor, 'Text');
  await button(phrase, 'Fill').tap();
  phrase = await open(page, editor, 'Text');
  await expect(button(phrase, 'Fill')).toHaveAttribute('aria-pressed', 'true');
  await phrase.getByLabel('Your own text').fill('No 🥁 here');
  await expect(phrase.getByRole('alert')).toBeVisible();
  await phrase.getByLabel('Your own text').fill('Light  sticks');
  await button(phrase, 'Volume').tap();
  await page.keyboard.press('Escape');
  await button(page.getByRole('dialog', { name: 'Discard changes?' }), 'Keep editing').tap();
  await seeWhatIsThere(page);
  await button(phrase, 'Text').tap();
  await phrase.getByLabel('Your own text').press('Enter');
  phrase = await open(page, editor, 'Text');
  await expect(phrase.getByLabel('Your own text')).toHaveValue('Light sticks');
  await button(phrase, 'Remove text').tap();
  await button(editor, 'Undo hit or change').tap();

  // A mark on another step is found from any step of its bar.
  await button(editor, 'Beat 2').tap();
  phrase = await open(page, editor, 'Tempo');
  await phrase.getByRole('button', { name: /^Remove Fermata, beat 1/ }).tap();

  await button(editor, 'Save').tap();
  const text = await exported(page, 'Brushes');
  expect(text).toContain('Feel: swung quavers');
  expect(text).toContain('Tempo: crotchet = 132');
  expect(text).toContain('“Light sticks” at bar 1 beat 3');
  expect(text).not.toContain('Fermata');
});

test('a repeat gets endings, and D.C. al Coda needs its signs', async ({ page }) => {
  const editor = await newScore(page, 'Form');
  await button(editor, 'Kick').tap();
  for (let i = 0; i < 5; i++) await button(editor, 'Duplicate bar').tap();
  await button(editor, 'Bar 3').tap();
  await button(editor, 'Repeats').tap();
  const repeats = page.getByRole('dialog', { name: 'Repeats', exact: true });
  const bar = (n: number) => repeats.getByRole('button', { name: `Bar ${n}`, exact: true });
  // It opens on the bar being written. Select takes a whole run of them, tap by tap.
  await expect(repeats.getByText('Bar 3', { exact: true })).toBeVisible();
  await button(repeats, 'Select').tap();
  await bar(1).tap();
  await bar(3).tap();
  await button(repeats, 'Select').tap();
  await button(repeats, 'Repeat').tap();
  await button(repeats, 'One more play').tap();
  // The bar after the repeat becomes its second ending.
  await bar(4).tap();
  await button(repeats, 'Ending').tap();
  await expect(repeats.getByText('Ending 3', { exact: true })).toBeVisible();
  await repeats.getByRole('button', { name: /^Repeat of bars 1–4, plays 3 times/ }).tap();
  await expect(repeats.getByText('Plays 1–3 (2×), then 1–2, 4')).toBeVisible();

  await bar(5).tap();
  await button(repeats, 'Signs').tap();
  // A way back that has nowhere to go says what it needs.
  await repeats.getByRole('button', { name: 'D.C. al Coda' }).dispatchEvent('click');
  await expect(repeats.getByText(/^Write To Coda first/)).toBeVisible();
  await button(repeats, 'To Coda').tap();
  await bar(6).tap();
  await button(repeats, 'Signs').tap();
  await button(repeats, 'Coda').tap();
  await bar(5).tap();
  await button(repeats, 'Signs').tap();
  await button(repeats, 'D.C. al Coda').tap();
  await expect(button(repeats, 'D.C. al Coda')).toHaveAttribute('aria-pressed', 'true');
  await button(repeats, 'Back to the score').tap();

  await button(editor, 'Save').tap();
  const text = await exported(page, 'Form');
  expect(text).toContain('Repeat bars 1–4 ×3');
  expect(text).toContain('Ending 1, 2');
  expect(text).toContain('Ending 3');
  expect(text).toContain('D.C. al Coda');
});

test('regrouping a bar keeps its hits, and undo brings the groups back', async ({ page }) => {
  const editor = await newScore(page, 'Seven');
  await expect(editor.getByLabel('Beat grouping for this bar')).toHaveCount(0);
  await editor.getByLabel('Time signature for this bar').selectOption('7/8');
  await button(editor, 'Beat 3').tap();
  await button(editor, 'Snare').tap();
  const grouping = editor.getByLabel('Beat grouping for this bar');
  await grouping.selectOption('3+2+2');
  await expect(grouping).toHaveValue('3+2+2');
  await button(editor, 'Undo hit or change').tap();
  await expect(grouping).toHaveValue('2+2+3');
  await button(editor, 'Redo hit or change').tap();
  await button(editor, 'Save').tap();
  const text = await exported(page, 'Seven');
  expect(text).toContain('Bar 1 · Grouped 3+2+2.');
  // The snare still sounds on the fifth eighth: after a group of three, and one of the next two.
  expect(text).toMatch(/1\+a2e\+a3e\+a\n *SD \|-{5}o-{5}\|/);
});

test('the cross-stick sign follows the setting in a score written before it', async ({ page }) => {
  const editor = await newScore(page, 'Rim');
  await button(editor, 'Snare').tap();
  await button(editor, 'Focus').tap();
  await button(editor, 'Cross-stick').tap();
  await button(editor, 'Save').tap();
  const preview = page
    .getByRole('button', { name: /^Rim \d/ })
    .locator('svg')
    .first();
  const drawn = () => preview.innerHTML();
  await expect(preview).toBeVisible();
  // Leaving the page before the write lands would lose the score.
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  const before = await drawn();
  await page.goto('/settings/sheet');
  const circled = button(page.getByRole('region', { name: 'Cross-stick notehead' }), 'Circled x');
  await circled.tap();
  await expect(circled).toHaveAttribute('aria-pressed', 'true');
  await page.goto('/sheet-music');
  await expect.poll(drawn).not.toBe(before);
});
