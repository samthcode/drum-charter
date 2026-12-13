import { expect, test, type Locator, type Page } from '@playwright/test';
import { createDemo, DEMO_LYRICS } from '../src/lib/demo';
import { buildLocalBackup } from '../src/lib/library-store';
import { recoveryFiles } from '../src/lib/backup';
import { emptyLibrary, type Chart } from '../src/lib/model-core';
import { newDrumSheet } from '../src/lib/drums';
import { moreAction, switchSheetView } from './pill-helpers';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });

async function saved(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
}

async function importBackup(page: Page, json: string) {
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'rehearsal.json',
    mimeType: 'application/json',
    buffer: Buffer.from(json),
  });
  await button(page, 'Import safely').click();
  await saved(page);
}

async function openSong(page: Page, setup?: (chart: Chart) => void) {
  const { song, chart } = createDemo();
  chart.view = 'chart';
  setup?.(chart);
  const backup = buildLocalBackup({ ...emptyLibrary(), songs: [song], charts: [chart] });
  await importBackup(page, JSON.stringify(backup));
  await page.goto(`/charts/${chart.id}/edit`);
  await expect(page.getByRole('heading', { name: 'Northbound', exact: true })).toBeVisible();
  return chart.id;
}

async function nameScore(page: Page, name: string) {
  const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
  await editor.getByLabel('Sheet name').fill(name);
  return editor;
}

test('a section groove keeps its counts, independent visibility and read-only gig preview', async ({
  page,
}) => {
  const id = await openSong(page);
  const row = page.locator('.timeline-row').first();
  await row.locator('[data-field="notes"]').tap();
  const section = page.getByRole('dialog').filter({ has: page.getByLabel('Section notes') });
  await section.getByLabel('Section notes').fill('Keep it tight');
  await button(section, 'Add sheet music').tap();
  const editor = await nameScore(page, 'Pocket');
  await expect(button(editor, 'Insert + Save to Sheet Music')).toBeDisabled();
  await button(editor, '1/16').tap();
  await button(editor, 'Kick').tap();
  await button(editor, 'Hi-hat').tap();
  await editor.getByRole('button', { name: /^Beat 1 step 4/ }).tap();
  await button(editor, 'Snare').tap();
  await button(editor, 'Undo hit or change').tap();
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'false');
  await button(editor, 'Redo hit or change').tap();
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Insert + Save to Sheet Music').tap();
  await button(section, 'Save').tap();
  await expect(row).toContainText('Keep it tight');

  const open = page.getByRole('button', { name: /^Preview Pocket · 1 bar · / });
  const preview = page.getByRole('dialog', { name: 'Pocket', exact: true });
  const rhythm = /1 of 4 Hi-hat and Kick.*4 of 4 Snare/;
  await open.tap();
  await expect(preview.getByRole('img', { name: rhythm })).toBeVisible();
  await button(preview, 'Hide this sheet').tap();
  await expect(preview).toBeHidden();
  await expect(open).toBeVisible();
  await expect(open.getByRole('img')).toHaveCount(0);

  await moreAction(page, 'Hide sheet music');
  await expect(open).toHaveCount(0);
  await saved(page);
  await page.reload();
  await expect(row).toContainText('Keep it tight');
  await expect(open).toHaveCount(0);
  await moreAction(page, 'Show sheet music');
  await open.tap();
  await button(preview, 'Show inline').tap();
  await expect(open.getByRole('img', { name: rhythm })).toBeVisible();

  await saved(page);
  await page.goto(`/charts/${id}/play/chart`);
  await open.tap();
  await expect(preview.getByRole('img', { name: rhythm })).toBeVisible();
  await expect(button(preview, 'Edit')).toHaveCount(0);
  await expect(button(preview, 'Hide this sheet')).toHaveCount(0);
  await button(preview, 'Close preview').tap();
  await expect(preview).toBeHidden();
});

test('a music-only cue follows its words and its score survives deleting the song chart', async ({
  page,
}) => {
  await openSong(page);
  await switchSheetView(page, 'Lyrics');
  await button(page, 'Edit cues').tap();
  await page.getByRole('button', { name: /^Add cue to line 1:/ }).tap();
  const cue = page.getByRole('dialog', { name: 'Add lyric cue', exact: true });
  await button(cue, 'Add sheet music').tap();
  const editor = await nameScore(page, 'Turnaround');
  await button(editor, 'Snare').tap();
  await button(editor, 'Insert + Save to Sheet Music').tap();
  await button(cue, 'Add cue').tap();
  await button(page, 'Done').tap();
  await moreAction(page, 'Edit lyrics');
  const lyrics = page.getByRole('dialog', { name: 'Edit lyrics', exact: true });
  await lyrics
    .getByRole('textbox', { name: 'Song lyrics', exact: true })
    .fill('One more line before the verse\n' + DEMO_LYRICS);
  await button(lyrics, 'Save lyrics').tap();
  const line = page
    .locator('.lyric-line-block')
    .filter({ hasText: 'The streetlights count the miles behind' });
  await expect(line.getByRole('button', { name: /^Preview Turnaround · 1 bar · / })).toBeVisible();
  await saved(page);

  await moreAction(page, 'Delete chart');
  await button(page.getByRole('dialog', { name: 'Delete chart?' }), 'Delete chart').tap();
  await expect(page).toHaveURL(/\/$/);
  await saved(page);
  await button(page, 'Open menu').tap();
  await page.getByRole('link', { name: 'Sheet Music', exact: true }).tap();
  await expect(page).toHaveURL(/\/sheet-music$/);
  await page.reload();
  const scores = page.getByRole('list', { name: 'Scores' });
  await scores.getByRole('button', { name: /Turnaround/ }).tap();
  const preview = page.getByRole('dialog', { name: 'Turnaround', exact: true });
  await expect(preview.getByRole('img', { name: /Snare/ })).toBeVisible();
});

test('a reusable score and its edited chart copy are both kept in Sheet Music', async ({
  page,
}) => {
  const id = await openSong(page);
  await page.goto('/sheet-music');
  await button(page, 'New score').first().tap();
  const editor = await nameScore(page, 'Half time');
  await editor.getByLabel('Sheet time signature').selectOption('5/8');
  await button(editor, 'Beat 2').tap();
  await button(editor, 'Kick').tap();
  // The second group still lasts three eighths in 6/8, but starts an eighth later.
  await editor.getByLabel('Sheet time signature').selectOption('6/8');
  await expect(editor.getByLabel('Sheet time signature')).toHaveValue('5/8');
  await button(editor, 'Duplicate bar').tap();
  await button(editor, 'Save').tap();
  const scores = page.getByRole('list', { name: 'Scores' });
  const original = scores.getByRole('button', { name: /Half time/ });
  await expect(original).toContainText('2 bars');
  await saved(page);

  await page.goto(`/charts/${id}/edit`);
  await page.locator('.timeline-row').first().locator('[data-field="notes"]').tap();
  await button(page, 'From Sheet Music').tap();
  await button(page, 'Insert Half time 5/8 · 2 bars').tap();
  await button(page, 'Save').tap();
  await page.getByRole('button', { name: /^Preview Half time · 2 bars · / }).tap();
  await button(page.getByRole('dialog', { name: 'Half time', exact: true }), 'Edit').tap();
  const edit = await nameScore(page, 'Verse variation');
  await expect(edit.getByText('Chart in 4/4 · example in 5/8')).toBeVisible();
  await button(edit, 'Hi-hat').tap();
  await button(edit, 'Save').tap();
  await expect(
    page.getByRole('button', { name: /^Preview Verse variation · 2 bars · / }),
  ).toBeVisible();
  await saved(page);

  await page.goto('/sheet-music');
  await expect(scores.getByRole('button', { name: /Verse variation/ })).toBeVisible();
  await original.tap();
  const preview = page.getByRole('dialog', { name: 'Half time', exact: true });
  const originalScore = preview.getByRole('img', { name: /Kick.*Bar 2.*Kick/ });
  await expect(originalScore).toBeVisible();
  await expect(originalScore).not.toHaveAccessibleName(/Hi-hat/);
});

test('a saved fill survives an incompatible subdivision and cancelling the section draft', async ({
  page,
}) => {
  await openSong(page);
  const row = page.locator('.timeline-row').first();
  await row.locator('[data-field="notes"]').tap();
  await button(page, 'Add sheet music').tap();
  const editor = await nameScore(page, 'Loose triplet');
  await button(editor, 'Triplets').tap();
  await editor.getByRole('button', { name: /^Beat 1 step 2/ }).tap();
  await button(editor, 'Snare').tap();
  await button(editor, '1/16').tap();
  await expect(button(editor, 'Triplets')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Insert + Save to Sheet Music').tap();
  await expect(button(page, 'Edit Loose triplet 4/4 · 1 bar')).toBeVisible();
  await button(page, 'Cancel').tap();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await saved(page);
  await page.reload();
  await expect(row).toBeVisible();
  await expect(page.getByRole('button', { name: /^Preview Loose triplet · 1 bar · / })).toHaveCount(
    0,
  );
  await row.locator('[data-field="notes"]').tap();
  await button(page, 'From Sheet Music').tap();
  const recovered = button(page, 'Insert Loose triplet 4/4 · 1 bar');
  await expect(recovered.getByRole('img', { name: /2 of 3 Snare/ })).toBeVisible();
});

test('direct stave entry survives cancelling a reset and undoing a confirmed reset', async ({
  page,
}) => {
  await openSong(page);
  await page.locator('.timeline-row').first().locator('[data-field="notes"]').tap();
  await button(page, 'Add sheet music').tap();
  const editor = await nameScore(page, 'Stave test');
  await button(editor, 'Triplets').tap();
  await editor.locator('[data-sheet-gesture]').tap();
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Insert + Save to Sheet Music').tap();
  await expect(editor).toBeHidden();
  await button(page, 'Save').tap();
  const preview = page.getByRole('button', { name: /^Preview Stave test · 1 bar · / });
  await expect(preview.getByRole('img')).toHaveAccessibleName(/2 of 3 Snare/);
  await moreAction(page, 'Re-detect from lyrics');
  const warning = page.getByRole('dialog', { name: 'Re-detect?', exact: true });
  await expect(warning).toContainText('1 sheet');
  await button(warning, 'Cancel').tap();
  await expect(preview).toBeVisible();
  await moreAction(page, 'Re-detect from lyrics');
  await button(warning, 'Re-detect').tap();
  await expect(preview).toHaveCount(0);
  await button(page, 'Undo').tap();
  await expect(preview).toBeVisible();
});

test('local history stays in the music editor after repeating into the last beat', async ({
  page,
}) => {
  await page.goto('/sheet-music');
  await button(page, 'New score').first().tap();
  const editor = await nameScore(page, 'Duplet');
  await editor.getByLabel('Sheet time signature').selectOption('6/8');
  await button(editor, 'Duplet').tap();
  await button(editor, 'Kick').tap();
  await button(editor, 'Repeat beat').tap();
  await expect(button(editor, 'Repeat beat')).toBeDisabled();
  await page.keyboard.press('Control+z');
  await button(editor, 'Beat 2').tap();
  await expect(button(editor, 'Kick')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Control+Shift+z');
  await expect(button(editor, 'Kick')).toHaveAttribute('aria-pressed', 'true');
  const kitToggle = button(editor, 'Kit beside stave');
  await expect(kitToggle).toHaveAttribute('aria-pressed', 'false');
  await kitToggle.tap();
  await expect(kitToggle).toHaveAttribute('aria-pressed', 'true');
  await button(editor.getByRole('group', { name: 'Drum kit' }), 'Snare').tap();
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Save').tap();
  await expect(editor).toBeHidden();
  await button(page, 'New score').first().tap();
  const reopened = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
  await expect(button(reopened, 'Kit beside stave')).toHaveAttribute('aria-pressed', 'true');
});

test('guards unfinished scores, undoes library edits and deletes only the library entry', async ({
  page,
}) => {
  const id = await openSong(page);
  await page.locator('.timeline-row').first().locator('[data-field="notes"]').tap();
  await button(page, 'Add sheet music').tap();
  const editor = await nameScore(page, 'Backbeat');
  const fill = button(editor, 'Fill bar · Hi-hat');
  await fill.tap();
  await fill.tap();
  await button(editor, 'Undo hit or change').tap();
  await expect(button(editor, 'Insert + Save to Sheet Music')).toBeDisabled();
  await button(editor, 'Redo hit or change').tap();
  await button(editor, 'Beat 4').tap();
  await button(editor, 'Snare').tap();
  await editor.getByLabel('Sheet time signature').selectOption('3/4');
  await expect(editor.getByLabel('Sheet time signature')).toHaveValue('4/4');
  await expect(editor.getByText(/would move or remove hits/)).toBeVisible();
  await page.keyboard.press('Escape');
  const confirm = page.getByRole('dialog', { name: 'Discard changes?' });
  await button(confirm, 'Keep editing').tap();
  await expect(confirm).toBeHidden();
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Insert + Save to Sheet Music').tap();
  await expect(editor).toBeHidden();
  await button(page, 'Save').tap();
  const placed = page.getByRole('button', { name: /^Preview Backbeat · 1 bar · / });
  await expect(placed).toBeVisible();
  await saved(page);
  await page.goto('/sheet-music');
  const original = page
    .getByRole('list', { name: 'Scores' })
    .getByRole('button', { name: /Backbeat/ });
  const preview = page.getByRole('dialog', { name: 'Backbeat', exact: true });
  await original.tap();
  await button(preview, 'Edit').tap();
  await nameScore(page, 'Variation');
  await button(editor, 'Save').tap();
  await expect(page.getByRole('button', { name: /Variation/ })).toBeVisible();
  await button(page, 'Undo').tap();
  await original.tap();
  await button(preview, 'Delete').tap();
  const deletion = page.getByRole('dialog', { name: 'Delete score?' });
  await button(deletion, 'Delete score').tap();
  await expect(original).toHaveCount(0);
  await button(page, 'Undo').tap();
  await original.tap();
  await button(preview, 'Delete').tap();
  await button(deletion, 'Delete score').tap();
  await expect(original).toHaveCount(0);
  await saved(page);
  await page.goto(`/charts/${id}/edit`);
  await expect(placed.getByRole('img')).toHaveAccessibleName(/Snare/);
  await moreAction(page, 'Re-detect from lyrics');
  await button(page.getByRole('dialog', { name: 'Re-detect?', exact: true }), 'Re-detect').tap();
  await expect(placed).toHaveCount(0);
  await saved(page);
  await page.goto('/sheet-music');
  await original.tap();
  await expect(preview.getByRole('img')).toHaveAccessibleName(/Snare/);
});

test('discarding a new draft leaves no accidental library entry', async ({ page }) => {
  await page.goto('/sheet-music');
  await button(page, 'New score').first().tap();
  const editor = await nameScore(page, 'Draft');
  await button(editor, 'Kick').tap();
  // An intentional backdrop tap still reaches the unsaved-score guard.
  await page.touchscreen.tap(1, 1);
  const warning = page.getByRole('dialog', { name: 'Discard changes?' });
  await button(warning, 'Keep editing').tap();
  await expect(warning).toBeHidden();
  await expect(button(editor, 'Kick')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Cancel sheet music').tap();
  await button(warning, 'Discard').tap();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('Your sheet music starts here')).toBeVisible();
});

test('browser Back keeps an unfinished score until the drummer chooses to discard', async ({
  page,
}) => {
  await page.goto('/');
  await button(page, 'Open menu').tap();
  await page.getByRole('link', { name: 'Sheet Music', exact: true }).tap();
  await button(page, 'New score').first().tap();
  const editor = await nameScore(page, 'Work in progress');
  await button(editor, 'Snare').tap();
  await page.evaluate(() => window.history.back());
  const warning = page.getByRole('dialog', { name: 'Discard changes?' });
  await expect(warning).toBeVisible();
  await expect(page).toHaveURL(/\/sheet-music$/);
  await button(warning, 'Keep editing').tap();
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Save').tap();
  await expect(editor).toBeHidden();
  await expect(page.getByRole('button', { name: /Work in progress/ })).toBeVisible();
  await saved(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await page.goForward();
  await expect(page.getByRole('button', { name: /Work in progress/ })).toBeVisible();
});

test('editing a merged lyric gap preserves both imported scores', async ({ page }) => {
  await openSong(page, (chart) => {
    const first = newDrumSheet('4/4');
    first.name = 'Gap one';
    first.bars[0][0].hits.push({ drum: 'snare', tick: 0 });
    const second = newDrumSheet('4/4');
    second.name = 'Gap two';
    second.bars[0][0].hits.push({ drum: 'kick', tick: 0 });
    chart.content.lyricCues = [
      { line: 0, placement: 'after', text: 'Rim', sheets: [first] },
      { line: 1, placement: 'before', text: 'Kick', sheets: [second] },
    ];
  });
  await switchSheetView(page, 'Lyrics');
  await button(page, 'Edit cues').tap();
  await page.getByRole('button', { name: /Edit cue after line 1: Rim · Kick/ }).tap();
  const dialog = page.getByRole('dialog', { name: 'Edit lyric cue' });
  await expect(button(dialog, 'Edit Gap one 4/4 · 1 bar')).toBeVisible();
  await expect(button(dialog, 'Edit Gap two 4/4 · 1 bar')).toBeVisible();
  await dialog.getByLabel('Cue note').fill('Together');
  await button(dialog, 'Save cue').tap();
  await button(page, 'Done').tap();
  await saved(page);
  await page.reload();
  await expect(page.getByText('Together', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Preview Gap one · 1 bar · / })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Preview Gap two · 1 bar · / })).toBeVisible();
});

test('undoing an edit to a recovered score restores just the original take', async ({ page }) => {
  const sheet = newDrumSheet('4/4');
  sheet.name = 'Original take';
  sheet.bars[0][0].hits.push({ drum: 'snare', tick: 0 });
  const { scores } = recoveryFiles({ ...emptyLibrary(), sheetMusic: [sheet] });
  await importBackup(page, scores[0]);
  await page.goto('/sheet-music');
  const list = page.getByRole('list', { name: 'Scores' });
  await list.getByText('Original take').tap();
  await button(page.getByRole('dialog', { name: 'Original take' }), 'Edit').tap();
  const editor = await nameScore(page, 'Rename');
  await button(editor, 'Save').tap();
  await expect(list).toContainText('Rename');
  await button(page, 'Undo').tap();
  await expect(list).toContainText('Original take');
  await expect(list.getByRole('listitem')).toHaveCount(1);
});

test('a tab saves its draft as a copy when another tab edits or deletes the score', async ({
  page,
  context,
}) => {
  await page.goto('/sheet-music');
  await button(page, 'New score').first().tap();
  const editor = await nameScore(page, 'Original');
  await button(editor, 'Kick').tap();
  await button(editor, 'Save').tap();
  const scores = page.locator('ul[aria-label="Scores"]');
  await expect(scores).toContainText('Original');
  await saved(page);
  const other = await context.newPage();
  await other.goto('/sheet-music');
  const open = async (tab: Page, name: string) => {
    await tab.getByRole('list', { name: 'Scores' }).getByText(name, { exact: true }).click();
    return tab.getByRole('dialog', { name, exact: true });
  };
  const edit = async (tab: Page, name: string, change: string) => {
    await button(await open(tab, name), 'Edit').click();
    return nameScore(tab, change);
  };
  await edit(page, 'Original', 'First tab');
  const otherEditor = await edit(other, 'Original', 'Second tab');
  await button(otherEditor, 'Save').click();
  await expect(scores).toContainText('Second tab');
  await button(editor, 'Save').click();
  await expect(scores).toContainText('First tab');
  await expect(scores).toContainText('Second tab');
  await saved(page);
  await edit(page, 'Second tab', 'Kept after delete');
  await button(await open(other, 'Second tab'), 'Delete').click();
  await button(other, 'Delete score').click();
  await expect(scores).not.toContainText('Second tab');
  await button(editor, 'Save').click();
  await expect(scores).toContainText('Kept after delete');
  await saved(page);
  await other.close();
  await page.reload();
  await expect(scores.getByRole('listitem')).toHaveCount(2);
  await expect(scores).toContainText('First tab');
  await expect(scores).toContainText('Kept after delete');
});

test('another tab switching to Lyrics cannot close a section’s unfinished score', async ({
  page,
  context,
}) => {
  const id = await openSong(page);
  const other = await context.newPage();
  await other.goto(`/charts/${id}/edit`);
  await page.locator('.timeline-row').first().locator('[data-field="notes"]').tap();
  await button(page, 'Add sheet music').tap();
  const editor = await nameScore(page, 'Across tabs');
  await button(editor, 'Kick').tap();
  await switchSheetView(other, 'Lyrics');
  await saved(other);
  await expect(button(editor, 'Kick')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Insert + Save to Sheet Music').tap();
  await button(page, 'Save').tap();
  await saved(page);
  await other.close();
  await page.reload();
  await switchSheetView(page, 'Chart');
  await expect(page.getByRole('button', { name: /^Preview Across tabs · 1 bar · / })).toBeVisible();
});

test('hiding a stale preview preserves the newer notes in the other tab', async ({
  page,
  context,
}) => {
  const id = await openSong(page, (chart) => {
    const sheet = newDrumSheet('4/4');
    sheet.name = 'First take';
    sheet.bars[0][0].hits = [{ tick: 0, drum: 'kick' }];
    chart.content.sections[0].sheets = [sheet];
  });
  const other = await context.newPage();
  await other.goto(`/charts/${id}/edit`);
  await page.getByRole('button', { name: /^Preview First take · 1 bar · / }).tap();
  await other.getByRole('button', { name: /^Preview First take · 1 bar · / }).tap();
  await button(other, 'Edit').tap();
  const edit = await nameScore(other, 'Second take');
  await button(edit, 'Hi-hat').tap();
  await button(edit, 'Save').tap();
  await expect(
    other.getByRole('button', { name: /^Preview Second take · 1 bar · / }),
  ).toBeVisible();
  await saved(other);
  await button(page, 'Hide this sheet').tap();
  const open = page.getByRole('button', { name: /^Preview Second take · 1 bar · / });
  await expect(open).toBeVisible();
  await expect(open.getByRole('img')).toHaveCount(0);
  await saved(page);
  await other.close();
  await page.reload();
  await open.tap();
  await expect(
    page.getByRole('dialog').getByRole('img', { name: /Hi-hat and Kick/ }),
  ).toBeVisible();
});

test('a chart in an unsupported metre asks for a local time signature', async ({ page }) => {
  await openSong(page, (chart) => {
    chart.content.meter = '11/8';
    chart.content.sections[0].meter = '';
  });
  await page.locator('.timeline-row').first().locator('[data-field="notes"]').tap();
  await button(page, 'Add sheet music').tap();
  const choose = page.getByRole('dialog', { name: 'Choose a time signature' });
  await expect(choose).toContainText('11/8');
  await button(choose, '7/8').tap();
  const editor = await nameScore(page, 'Short fill');
  await expect(editor.getByLabel('Sheet time signature')).toHaveValue('7/8');
  await expect(editor).toContainText('Chart in 11/8');
});

test('adding a score keeps newer section fields and a later remote edit clears local Undo', async ({
  page,
  context,
}) => {
  const id = await openSong(page);
  const other = await context.newPage();
  await other.goto(`/charts/${id}/edit`);
  const notes = (tab: Page) => tab.locator('.timeline-row').first().locator('[data-field="notes"]');
  const write = async (value: string) => {
    await notes(other).tap();
    await other.getByLabel('Section notes').fill(value);
    await other.getByLabel('Bar count or expression').fill('17');
    await button(other, 'Save').tap();
    await expect(notes(other)).toContainText(value);
    await saved(other);
  };
  await notes(page).tap();
  await button(page, 'Add sheet music').tap();
  const editor = await nameScore(page, 'Attached from phone');
  await button(editor, 'Snare').tap();
  await write('From the tablet');
  await button(editor, 'Insert + Save to Sheet Music').tap();
  await button(page, 'Save').tap();
  await expect(notes(page)).toContainText('From the tablet');
  await expect(page.locator('.timeline-row').first()).toContainText('17');
  const score = page.getByRole('button', { name: /^Preview Attached from phone · 1 bar · / });
  await expect(score).toBeVisible();
  await expect(
    other.getByRole('button', { name: /^Preview Attached from phone · 1 bar · / }),
  ).toBeVisible();
  await score.tap();
  await button(page, 'Hide this sheet').tap();
  await expect(
    other.getByRole('button', { name: /^Preview Attached from phone · 1 bar · / }).getByRole('img'),
  ).toHaveCount(0);
  await write('Final tablet notes');
  await expect(notes(page)).toContainText('Final tablet notes');
  await page.keyboard.press('Control+z');
  await expect(notes(page)).toContainText('Final tablet notes');
  await button(page, 'More chart actions').tap();
  await expect(
    page.getByRole('dialog').getByRole('button', { name: 'Undo', exact: true }),
  ).toHaveCount(0);
  await other.close();
});

test('inserting a music-only cue preserves a caption concurrently written in the same slot', async ({
  page,
  context,
}) => {
  const id = await openSong(page);
  await switchSheetView(page, 'Lyrics');
  await saved(page);
  const other = await context.newPage();
  await other.goto(`/charts/${id}/edit`);
  const add = async (tab: Page) => {
    await button(tab, 'Edit cues').tap();
    await tab.getByRole('button', { name: /^Add cue to line 1:/ }).tap();
  };
  await add(page);
  await button(page, 'Add sheet music').tap();
  const editor = await nameScore(page, 'Gap on one');
  await button(editor, 'Snare').tap();
  await add(other);
  await other.getByLabel('Cue note').fill('Leave some space');
  await button(other, 'Add cue').tap();
  await expect(other.getByText('Leave some space', { exact: true })).toBeVisible();
  await saved(other);
  await button(editor, 'Insert + Save to Sheet Music').tap();
  await button(page, 'Add cue').tap();
  await button(page, 'Done').tap();
  await saved(page);
  await other.close();
  await page.reload();
  await expect(page.getByText('Leave some space', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Preview Gap on one · 1 bar · / })).toBeVisible();
});

test('simultaneous caption changes preserve the newer saved words and warn the other tab', async ({
  page,
  context,
}) => {
  const id = await openSong(page, (chart) => {
    chart.view = 'lyrics';
    chart.content.lyricCues = [{ line: 0, placement: 'end', text: 'Original cue' }];
  });
  const other = await context.newPage();
  await other.goto(`/charts/${id}/edit`);
  for (const tab of [page, other]) {
    await button(tab, 'Edit cues').tap();
    await button(tab, 'Edit cue for line 1: Original cue').tap();
    await tab.getByLabel('Cue note').fill(tab === page ? 'First draft' : 'Saved elsewhere');
  }
  await button(other, 'Save cue').tap();
  await expect(button(other, 'Edit cue for line 1: Saved elsewhere')).toBeVisible();
  await saved(other);
  await button(page, 'Save cue').tap();
  await expect(
    page.getByText('Kept the cue caption from another tab', { exact: true }).first(),
  ).toBeVisible();
  await expect(button(page, 'Edit cue for line 1: Saved elsewhere')).toBeVisible();
  await saved(page);
  await other.close();
  await page.reload();
  await expect(page.getByText('Saved elsewhere', { exact: true })).toBeVisible();
});

test('a marked kit hit toggles off after reopening, even with subsequent script loads blocked', async ({
  page,
}) => {
  await page.goto('/sheet-music');
  await expect(button(page, 'New score').first()).toBeVisible();
  await page.route(/\.js(\?.*)?$/, (route) => route.abort());
  await button(page, 'New score').first().tap();
  const editor = await nameScore(page, 'Accented');
  await button(editor, 'Accent').tap();
  await button(editor, 'Snare').tap();
  await button(editor, 'Save').tap();
  await page.getByRole('list', { name: 'Scores' }).getByText('Accented').tap();
  await button(page, 'Edit').tap();
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Snare').tap();
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'false');
  await expect(button(editor, 'Save')).toBeDisabled();
});

test('only the accepted finger can complete a stave drag and cancellation commits nothing', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Uses the Chromium multi-touch input protocol.');
  await page.goto('/sheet-music');
  await button(page, 'New score').first().tap();
  const editor = await nameScore(page, 'Two fingers');
  await button(editor, '1/4').tap();
  const pad = editor.locator('[data-sheet-gesture]');
  const targets = await pad.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const point = (line: number, id: number) => ({
      x: r.left + r.width / 2,
      y: r.top + r.height * ((line + 1.75) / 7),
      id,
    });
    return { snare: point(1.5, 1), kick: point(3.5, 1), second: point(-0.5, 2) };
  });
  const cdp = await page.context().newCDPSession(page);
  const touch = (
    type: 'touchStart' | 'touchMove' | 'touchCancel' | 'touchEnd',
    ...touchPoints: (typeof targets.snare)[]
  ) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  await touch('touchStart', targets.kick);
  await touch('touchCancel');
  await expect(button(editor, 'Save')).toBeDisabled();
  await touch('touchStart', targets.snare);
  await touch('touchMove', targets.kick);
  await touch('touchStart', targets.kick, targets.second);
  await touch('touchEnd');
  await expect(button(editor, 'Kick')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Hi-hat')).toHaveAttribute('aria-pressed', 'false');
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'false');
  await cdp.detach();
});
