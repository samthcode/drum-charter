import { expect, test, type Locator, type Page } from '@playwright/test';
import { skipOnboarding } from './pill-helpers';
import { createDemo, DEMO_LYRICS } from '../src/lib/demo';
import { buildLocalBackup } from '../src/lib/library-store';
import { emptyLibrary, type Chart } from '../src/lib/model-core';
import { linkedMusicCopy, newDrumSheet, type DrumSheet } from '../src/lib/drums';
import { keyboardFixture, showKeyboard } from './keyboard-fixture';
import {
  moreAction,
  openMenu,
  pickStartAgain,
  seeWhatIsThere,
  switchSheetView,
} from './pill-helpers';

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

async function openSong(page: Page, setup?: (chart: Chart) => void, sheetMusic?: DrumSheet[]) {
  const { song, chart } = createDemo();
  chart.view = 'chart';
  setup?.(chart);
  const backup = buildLocalBackup({
    ...emptyLibrary(),
    songs: [song],
    charts: [chart],
    ...(sheetMusic && { sheetMusic }),
  });
  await importBackup(page, JSON.stringify(backup));
  await page.goto(`/charts/${chart.id}/edit`);
  await expect(page.getByRole('heading', { name: 'Northbound', exact: true })).toBeVisible();
  return chart.id;
}

async function toggleSheetMusic(page: Page, shown: boolean) {
  const menu = await openMenu(page, 'Sections and lyrics');
  const toggle = menu.getByRole('switch', { name: 'Sheet music', exact: true });
  await toggle.tap();
  await expect(toggle).toBeChecked({ checked: shown });
  await button(menu, 'Close dialog').tap();
  await seeWhatIsThere(page);
}

async function nameScore(page: Page, name: string) {
  const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
  await editor.getByLabel('Sheet name').fill(name);
  // Save is where the button that opened the editor often was.
  await seeWhatIsThere(page);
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
  await section.getByRole('button', { name: /^Score .*Add score/ }).tap();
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
  await seeWhatIsThere(page);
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

  await toggleSheetMusic(page, false);
  await expect(open).toHaveCount(0);
  await saved(page);
  await page.reload();
  await expect(row).toContainText('Keep it tight');
  await expect(open).toHaveCount(0);
  await toggleSheetMusic(page, true);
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
  await seeWhatIsThere(page);
  await button(cue, 'Add cue').tap();
  await seeWhatIsThere(page);
  await button(page, 'Done').tap();
  await moreAction(page, /^(Add|Edit) lyrics/);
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

  await moreAction(page, 'Delete arrangement');
  await button(
    page.getByRole('dialog', { name: 'Delete arrangement?' }),
    'Delete arrangement',
  ).tap();
  await expect(page).toHaveURL(/\/$/);
  await saved(page);
  await button(page, 'Open menu').tap();
  await expect(page.getByRole('link', { name: 'Songs', exact: true })).toHaveAccessibleDescription(
    'None yet',
  );
  await page.getByRole('link', { name: 'Sheet Music', exact: true }).tap();
  await expect(page).toHaveURL(/\/sheet-music$/);
  await page.reload();
  const scores = page.getByRole('list', { name: 'Scores' });
  await scores.getByRole('button', { name: /^Turnaround/ }).tap();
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
  await editor.getByLabel('Time signature for this bar').selectOption('5/8');
  await button(editor, 'Beat 2').tap();
  await button(editor, 'Kick').tap();
  // Every note of the only bar fits the new metre, so there is nothing to ask.
  await editor.getByLabel('Time signature for this bar').selectOption('6/8');
  await expect(editor.getByLabel('Time signature for this bar')).toHaveValue('6/8');
  await button(editor, 'Undo hit or change').tap();
  await expect(editor.getByLabel('Time signature for this bar')).toHaveValue('5/8');
  await button(editor, 'Duplicate bar').tap();
  await button(editor, 'Save').tap();
  const scores = page.getByRole('list', { name: 'Scores' });
  const original = scores.getByRole('button', { name: /^Half time/ });
  await expect(original).toContainText('2 bars');
  await saved(page);

  await page.goto(`/charts/${id}/edit`);
  await page.locator('.timeline-row').first().locator('[data-field="notes"]').tap();
  await page.getByRole('button', { name: /^Score .*Add score/ }).tap();
  await button(page, 'Make a copy').tap();
  await button(page, 'Insert Half time 5/8 · 2 bars').tap();
  await button(page, 'Save').tap();
  await page.getByRole('button', { name: /^Preview Half time · 2 bars · / }).tap();
  await button(page.getByRole('dialog', { name: 'Half time', exact: true }), 'Edit').tap();
  const edit = await nameScore(page, 'Verse variation');
  await expect(edit.getByText('Chart in 4/4 · example in 5/8')).toBeVisible();
  await button(edit, 'Hi-hat').tap();
  await button(edit, 'Done').tap();
  await expect(
    page.getByRole('button', { name: /^Preview Verse variation · 2 bars · / }),
  ).toBeVisible();
  await saved(page);

  await page.goto('/sheet-music');
  await expect(scores.getByRole('button', { name: /^Verse variation/ })).toBeVisible();
  await original.tap();
  const preview = page.getByRole('dialog', { name: 'Half time', exact: true });
  const originalScore = preview.getByRole('img', { name: /Kick.*Bar 2.*Kick/ });
  await expect(originalScore).toBeVisible();
  await expect(originalScore).not.toHaveAccessibleName(/Hi-hat/);
});

test('a saved fill survives an incompatible subdivision and can be removed from the section', async ({
  page,
}) => {
  await openSong(page);
  const row = page.locator('.timeline-row').first();
  await row.locator('[data-field="notes"]').tap();
  await page.getByRole('button', { name: /^Score .*Add score/ }).tap();
  const editor = await nameScore(page, 'Loose triplet');
  await button(editor, 'Triplets').tap();
  await editor.getByRole('button', { name: /^Beat 1 step 2/ }).tap();
  await button(editor, 'Snare').tap();
  await button(editor, '1/16').tap();
  await expect(button(editor, 'Triplets')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Insert + Save to Sheet Music').tap();
  await expect(button(page, 'Edit Loose triplet 4/4 · 1 bar')).toBeVisible();
  // Already autosaved into the section, so removing it drops only the chart placement.
  await page.getByRole('button', { name: /^Remove Loose triplet/ }).tap();
  await button(page, 'Save').tap();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await saved(page);
  await page.reload();
  await expect(row).toBeVisible();
  await expect(page.getByRole('button', { name: /^Preview Loose triplet · 1 bar · / })).toHaveCount(
    0,
  );
  await row.locator('[data-field="notes"]').tap();
  await page.getByRole('button', { name: /^Score .*Add score/ }).tap();
  const recovered = button(page, 'Insert Loose triplet 4/4 · 1 bar');
  await expect(recovered.getByRole('img', { name: /2 of 3 Snare/ })).toBeVisible();
});

test('the lower two stave lines enter Floor 2 and Kick 2 in either kit bank', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/sheet-music');
  await button(page, 'New score').first().tap();
  const editor = await nameScore(page, 'Lower lines');
  const pad = editor.locator('[data-sheet-gesture]');
  const tapLane = async (staffY: number) => {
    // Locate each line or space relative to the labels either side of it.
    const r = (await pad.boundingBox())!;
    const floor = (await editor.getByText('FT', { exact: true }).boundingBox())!;
    const kick = (await editor.getByText('KK', { exact: true }).boundingBox())!;
    const position = {
      x: r.width / 4,
      y: floor.y + floor.height / 2 - r.y + (staffY - 2.5) * (kick.y - floor.y),
    };
    await pad.tap({ position });
  };
  const pressed = (name: string, value: boolean) =>
    expect(button(editor, name)).toHaveAttribute('aria-pressed', String(value));

  await tapLane(3);
  await tapLane(4);
  await pressed('Floor tom', false);
  await pressed('Kick', false);
  await pressed('Hat pedal', false);
  await button(editor, 'Show extra kit').tap();
  await pressed('Floor 2', true);
  await pressed('Kick 2', true);

  // All five adjacent lanes can sound together on the same count.
  await tapLane(2.5);
  await tapLane(3.5);
  await tapLane(4.5);
  await tapLane(3);
  await tapLane(4);
  await pressed('Floor 2', false);
  await pressed('Kick 2', false);
  await button(editor, 'Show main kit').tap();
  await pressed('Floor tom', true);
  await pressed('Kick', true);
  await pressed('Hat pedal', true);
});

test('direct stave entry survives cancelling a reset and undoing a confirmed reset', async ({
  page,
}) => {
  await openSong(page);
  await page.locator('.timeline-row').first().locator('[data-field="notes"]').tap();
  await page.getByRole('button', { name: /^Score .*Add score/ }).tap();
  const editor = await nameScore(page, 'Stave test');
  await button(editor, 'Triplets').tap();
  const snare = (await editor.getByText('SN', { exact: true }).boundingBox())!;
  const pad = (await editor.locator('[data-sheet-gesture]').boundingBox())!;
  await page.touchscreen.tap(pad.x + pad.width / 2, snare.y + snare.height / 2);
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Insert + Save to Sheet Music').tap();
  await expect(editor).toBeHidden();
  await seeWhatIsThere(page);
  await button(page, 'Save').tap();
  const preview = page.getByRole('button', { name: /^Preview Stave test · 1 bar · / });
  await expect(preview.getByRole('img')).toHaveAccessibleName(/2 of 3 Snare/);
  const { sheet, ledger, confirm } = await pickStartAgain(page, 'Find sections again');
  await expect(ledger).toContainText('1 score (kept in Sheet Music)');
  await button(sheet, 'Cancel').tap();
  await expect(preview).toBeVisible();
  await pickStartAgain(page, 'Find sections again');
  await confirm.tap();
  await expect(preview).toHaveCount(0);
  await button(page, 'Undo').tap();
  await expect(preview).toBeVisible();
});

test('repeat crosses new and existing bars in a single undo step', async ({ page }) => {
  await page.goto('/sheet-music');
  await button(page, 'New score').first().tap();
  const editor = await nameScore(page, 'Duplet');
  await editor.getByLabel('Time signature for this bar').selectOption('6/8');
  await button(editor, 'Duplet').tap();
  await button(editor, 'Kick').tap();
  await button(editor, 'Repeat beat').tap();
  await page.keyboard.press('Control+z');
  await button(editor, 'Beat 2').tap();
  await expect(button(editor, 'Kick')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Control+Shift+z');
  await expect(button(editor, 'Kick')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Repeat beat').tap();
  await expect(button(editor, 'Bar 2')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Beat 1')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Kick')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Control+z');
  await expect(button(editor, 'Bar 2')).toHaveCount(0);
  await page.keyboard.press('Control+Shift+z');
  await button(editor, 'Snare').tap();
  await button(editor, 'Bar 1').tap();
  await button(editor, 'Beat 2').tap();
  await button(editor, 'Repeat beat').tap();
  await expect(button(editor, 'Bar 2')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Bar 3')).toHaveCount(0);
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Control+z');
  await button(editor, 'Bar 2').tap();
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Snare').tap();
  const kitToggle = button(editor, 'Kit beside stave');
  await expect(kitToggle).toHaveAttribute('aria-pressed', 'false');
  await kitToggle.tap();
  await expect(kitToggle).toHaveAttribute('aria-pressed', 'true');
  await button(editor.getByRole('group', { name: 'Drum kit' }), 'Snare').tap();
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Save').tap();
  await expect(editor).toBeHidden();
  await seeWhatIsThere(page);
  await button(page, 'New score').first().tap();
  const reopened = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
  await expect(button(reopened, 'Kit beside stave')).toHaveAttribute('aria-pressed', 'true');
});

test('a split beat holds a 16th triplet beside 16ths, and quintuplets fill a whole beat', async ({
  page,
}) => {
  await page.goto('/sheet-music');
  await button(page, 'New score').first().tap();
  const editor = await nameScore(page, 'Triplet fill');
  const split = button(editor, 'Split beat');
  await split.tap();
  await expect(split).toHaveAttribute('aria-pressed', 'true');
  await expect(button(editor, 'Beat 1, first quaver')).toHaveAttribute('aria-pressed', 'true');
  await expect(
    editor.getByRole('status').filter({ hasText: 'Beat 1 · first quaver' }),
  ).toBeVisible();
  await button(editor, '1/16 triplets').tap();
  for (const step of [1, 2, 3]) {
    await editor
      .getByRole('button', { name: new RegExp(`^Beat 1, first quaver, step ${step} `) })
      .tap();
    await button(editor, 'Snare').tap();
  }
  await button(editor, 'Beat 1, second quaver').tap();
  await button(editor, '1/16').tap();
  await editor.getByRole('button', { name: 'Beat 1, second quaver, step 2 · a' }).tap();
  await button(editor, 'Snare').tap();
  // Different rhythms in each eighth cannot share one grid.
  await split.tap();
  await expect(editor.getByText(/Quavers differ. Clear one to join/)).toBeVisible();
  await expect(split).toHaveAttribute('aria-pressed', 'true');

  await button(editor, 'Beat 2').tap();
  await button(editor, 'More rhythms').tap();
  await page.getByRole('menuitem', { name: /Quintuplets/ }).tap();
  await expect(button(editor, 'More rhythms · Quintuplets')).toBeVisible();
  await editor.getByRole('button', { name: 'Beat 2 step 3 · ta' }).tap();
  await button(editor, 'Floor tom').tap();
  await expect(split).toHaveAttribute('aria-pressed', 'false');
  await split.tap();
  await expect(editor.getByText(/Quintuplets fill the beat/)).toBeVisible();
  await button(editor, 'Undo hit or change').tap();
  await button(editor, 'Redo hit or change').tap();
  await button(editor, 'Save').tap();
  await expect(editor).toBeHidden();

  const score = page
    .getByRole('list', { name: 'Scores' })
    .getByRole('button', { name: /^Triplet fill/ });
  await expect(score.getByRole('img')).toHaveAccessibleName(
    /Beat 1, first quaver 1 of 3 Snare, 2 of 3 Snare, 3 of 3 Snare; second quaver 2 of 2 Snare\. Beat 2, 3 of 5 Floor tom/,
  );
  await score.tap();
  await button(page.getByRole('dialog', { name: 'Triplet fill', exact: true }), 'Edit').tap();
  const reopened = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
  await expect(button(reopened, 'Beat 1, second quaver')).toBeVisible();
  await button(reopened, 'Beat 1, second quaver').tap();
  await expect(button(reopened, '1/16')).toHaveAttribute('aria-pressed', 'true');
});

test('guards unfinished scores, undoes library edits and deletes only the library entry', async ({
  page,
}) => {
  const id = await openSong(page);
  await page.locator('.timeline-row').first().locator('[data-field="notes"]').tap();
  await page.getByRole('button', { name: /^Score .*Add score/ }).tap();
  const editor = await nameScore(page, 'Backbeat');
  const fill = button(editor, 'Fill bar · Hi-hat');
  await button(editor, 'Hi-hat').tap();
  await fill.tap();
  await fill.tap();
  await button(editor, 'Undo hit or change').tap();
  await button(editor, 'Undo hit or change').tap();
  await expect(button(editor, 'Insert + Save to Sheet Music')).toBeDisabled();
  await button(editor, 'Redo hit or change').tap();
  await button(editor, 'Redo hit or change').tap();
  await button(editor, 'Beat 4').tap();
  await button(editor, 'Snare').tap();
  await editor.getByLabel('Time signature for this bar').selectOption('3/4');
  const metre = page.getByRole('dialog', { name: 'Change to 3/4' });
  await expect(metre).toContainText('3 notes left out');
  await button(metre, 'Cancel metre change').tap();
  await expect(metre).toHaveCount(0);
  await expect(editor.getByLabel('Time signature for this bar')).toHaveValue('4/4');
  await page.keyboard.press('Escape');
  const confirm = page.getByRole('dialog', { name: 'Keep this score?' });
  await button(confirm, 'Keep editing').tap();
  await expect(confirm).toBeHidden();
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Insert + Save to Sheet Music').tap();
  await expect(editor).toBeHidden();
  await seeWhatIsThere(page);
  await button(page, 'Save').tap();
  const placed = page.getByRole('button', { name: /^Preview Backbeat · 1 bar · / });
  await expect(placed).toBeVisible();
  await saved(page);
  await page.goto('/sheet-music');
  const original = page
    .getByRole('list', { name: 'Scores' })
    .getByRole('button', { name: /^Backbeat/ });
  const preview = page.getByRole('dialog', { name: 'Backbeat', exact: true });
  await original.tap();
  await button(preview, 'Edit').tap();
  await nameScore(page, 'Variation');
  await button(editor, 'Done').tap();
  await seeWhatIsThere(page);
  await button(page.getByRole('dialog', { name: 'Update linked chart?' }), 'Update linked').tap();
  await expect(page.getByRole('button', { name: /^Variation/ })).toBeVisible();
  await button(page, 'Undo').tap();
  await original.tap();
  await button(preview, 'Delete score').tap();
  const deletion = page.getByRole('dialog', { name: 'Delete score?' });
  await button(deletion, 'Delete score').tap();
  await expect(original).toHaveCount(0);
  await button(page, 'Undo').tap();
  await original.tap();
  await button(preview, 'Delete score').tap();
  await button(deletion, 'Delete score').tap();
  await expect(original).toHaveCount(0);
  await saved(page);
  await page.goto(`/charts/${id}/edit`);
  await expect(placed.getByRole('img')).toHaveAccessibleName(/Snare/);
  await (await pickStartAgain(page, 'Find sections again')).confirm.tap();
  await expect(placed).toHaveCount(0);
  await saved(page);
  await page.goto('/sheet-music');
  await original.tap();
  await expect(preview.getByRole('img')).toHaveAccessibleName(/Snare/);
});

test('browser Back keeps an unfinished score until the drummer chooses to discard', async ({
  page,
}) => {
  await skipOnboarding(page);
  await page.goto('/');
  await button(page, 'Open menu').tap();
  await expect(page.getByRole('link', { name: 'Songs', exact: true })).toHaveAccessibleDescription(
    'None yet',
  );
  await page.getByRole('link', { name: 'Sheet Music', exact: true }).tap();
  await button(page, 'New score').first().tap();
  const editor = await nameScore(page, 'Work in progress');
  await button(editor, 'Snare').tap();
  await page.evaluate(() => window.history.back());
  const warning = page.getByRole('dialog', { name: 'Keep this score?' });
  await expect(warning).toBeVisible();
  await expect(page).toHaveURL(/\/sheet-music$/);
  await button(warning, 'Keep editing').tap();
  await expect(button(editor, 'Snare')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Save').tap();
  await expect(editor).toBeHidden();
  await expect(page.getByRole('button', { name: /^Work in progress/ })).toBeVisible();
  await saved(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await page.goForward();
  await expect(page.getByRole('button', { name: /^Work in progress/ })).toBeVisible();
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
  await expect(dialog.getByRole('button', { name: /^Gap one/ })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Gap two/ })).toBeVisible();
  await dialog.getByLabel('Cue note').fill('Together');
  await button(dialog, 'Save cue').tap();
  await seeWhatIsThere(page);
  await button(page, 'Done').tap();
  await saved(page);
  await page.reload();
  await expect(page.getByText('Together', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Preview Gap one · 1 bar · / })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Preview Gap two · 1 bar · / })).toBeVisible();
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
  const openEditor = async (tab: Page, name: string) => {
    await button(await open(tab, name), 'Edit').click();
    return tab.getByRole('dialog', { name: 'Write sheet music', exact: true });
  };
  const firstEditor = await openEditor(page, 'Original');
  const otherEditor = await openEditor(other, 'Original');
  await nameScore(other, 'Second tab');
  await button(otherEditor, 'Done').click();
  await expect(scores).toContainText('Second tab');
  await saved(other);
  await nameScore(page, 'First tab');
  await button(firstEditor, 'Done').click();
  await expect(scores).toContainText('First tab');
  await expect(scores).toContainText('Second tab');
  await saved(page);
  const keepEditor = await openEditor(page, 'Second tab');
  await button(await open(other, 'Second tab'), 'Delete score').click();
  await button(other.getByRole('dialog', { name: 'Delete score?' }), 'Delete score').click();
  await expect(scores).not.toContainText('Second tab');
  await saved(other);
  await nameScore(page, 'Kept after delete');
  await button(keepEditor, 'Done').click();
  await expect(scores).toContainText('Kept after delete');
  await saved(page);
  await other.close();
  await page.reload();
  await expect(scores.getByRole('listitem')).toHaveCount(2);
  await expect(scores).toContainText('First tab');
  await expect(scores).toContainText('Kept after delete');
});

test('a chart in an unsupported metre asks for a local time signature', async ({ page }) => {
  await openSong(page, (chart) => {
    chart.content.meter = '13/8';
    chart.content.sections[0].meter = '';
  });
  await page.locator('.timeline-row').first().locator('[data-field="notes"]').tap();
  await page.getByRole('button', { name: /^Score .*Add score/ }).tap();
  const choose = page.getByRole('dialog', { name: 'Choose a time signature' });
  await expect(choose).toContainText('13/8');
  await button(choose, '7/8').tap();
  const editor = await nameScore(page, 'Short fill');
  await expect(editor.getByLabel('Time signature for this bar')).toHaveValue('7/8');
  await expect(editor).toContainText('Chart in 13/8');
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
  await page.getByRole('button', { name: /^Score .*Add score/ }).tap();
  const editor = await nameScore(page, 'Attached from phone');
  await button(editor, 'Snare').tap();
  await expect(
    other.getByRole('button', { name: /^Preview Attached from phone · 1 bar · / }),
  ).toBeVisible();
  await saved(page);
  await write('From the tablet');
  await button(editor, 'Insert + Save to Sheet Music').tap();
  await seeWhatIsThere(page);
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
  ).toBeDisabled();
  await other.close();
});

test('sheet music scaling uses the Settings default and live per-sheet PillDock controls', async ({
  page,
}) => {
  // Set a global default in Settings -> Sheet and verify the live specimen renders staves.
  await page.goto('/settings/sheet');
  const globalSlider = page.getByRole('slider', { name: 'Sheet music', exact: true });
  await expect(globalSlider).toHaveValue('100');
  await expect(page.locator('.settings-specimen [data-specimen-music]')).toBeVisible();
  await globalSlider.fill('75');
  await expect(globalSlider).toHaveValue('75');
  await page.getByRole('button', { name: 'Lyrics', exact: true }).click();
  await expect(page.locator('.settings-specimen [data-specimen-music]')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('slider', { name: 'Sheet music', exact: true })).toHaveValue('75');

  // Open a chart with two attached grooves (one on Verse 1, one on Chorus 1).
  const first = newDrumSheet('4/4');
  first.name = 'Verse pocket';
  first.bars[0][0].hits.push({ tick: 0, drum: 'kick' });
  const second = newDrumSheet('4/4');
  second.name = 'Chorus drive';
  second.bars[0][1].hits.push({ tick: 0, drum: 'snare' });
  const id = await openSong(page, (chart) => {
    chart.content.sections[0].sheets = [first];
    chart.content.sections[1].sheets = [second];
  });

  // Open preview for Verse pocket and enter live in-place Scale mode.
  const verseBtn = page.getByRole('button', { name: /^Preview Verse pocket · 1 bar · / });
  await verseBtn.tap();
  const preview = page.getByRole('dialog', { name: 'Verse pocket', exact: true });
  await preview.getByRole('button', { name: 'Size — scale inline sheet', exact: true }).tap();
  await expect(preview).toBeHidden();

  const dockSlider = page.getByRole('slider', { name: 'Scale Verse pocket', exact: true });
  await expect(dockSlider).toHaveValue('75');
  await dockSlider.fill('60');
  await expect(dockSlider).toHaveValue('60');
  await expect(button(page, 'Default (75%)')).toBeVisible();

  // Switch directly to the second sheet without leaving Scale mode.
  await page.getByRole('button', { name: 'Select Chorus drive to scale', exact: true }).tap();
  const chorusSlider = page.getByRole('slider', { name: 'Scale Chorus drive', exact: true });
  await expect(chorusSlider).toHaveValue('75');
  await chorusSlider.fill('90');
  await button(page, 'Done').tap();
  await expect(chorusSlider).toHaveCount(0);

  // Saved scales persist across reload.
  await saved(page);
  await page.reload();
  await page.getByRole('button', { name: /^Preview Verse pocket · 1 bar · / }).tap();
  await expect(
    page
      .getByRole('dialog', { name: 'Verse pocket', exact: true })
      .getByRole('button', { name: 'Size 60% — scale inline sheet', exact: true }),
  ).toBeVisible();

  // Cancel and Escape revert uncommitted edits; Default resets back to the Settings default.
  await page.getByRole('button', { name: 'Size 60% — scale inline sheet', exact: true }).tap();
  const retrySlider = page.getByRole('slider', { name: 'Scale Verse pocket', exact: true });
  await retrySlider.fill('50');
  await page.keyboard.press('Escape');
  await expect(retrySlider).toHaveCount(0);
  await page.getByRole('button', { name: /^Preview Verse pocket · 1 bar · / }).tap();
  await page.getByRole('button', { name: 'Size 60% — scale inline sheet', exact: true }).tap();
  await button(page, 'Default (75%)').tap();
  await expect(page.getByRole('slider', { name: 'Scale Verse pocket', exact: true })).toHaveValue(
    '75',
  );
  await button(page, 'Done').tap();

  // Gig mode stays read-only with no Size button.
  await saved(page);
  await page.goto(`/charts/${id}/play/chart`);
  await page.getByRole('button', { name: /^Preview Chorus drive · 1 bar · / }).tap();
  const gigPreview = page.getByRole('dialog', { name: 'Chorus drive', exact: true });
  await expect(gigPreview.getByRole('button', { name: /^Size/ })).toHaveCount(0);
});

test('a full score opens at a tapped bar, prints and lends only a chosen range to a chart', async ({
  page,
}) => {
  const { song, chart } = createDemo();
  const sheet = newDrumSheet('4/4');
  sheet.name = 'Long take';
  sheet.bars = Array.from({ length: 24 }, () => newDrumSheet('4/4').bars[0]);
  sheet.bars[0][0].hits.push({ drum: 'crash', tick: 0 });
  await importBackup(
    page,
    JSON.stringify(
      buildLocalBackup({ ...emptyLibrary(), songs: [song], charts: [chart], sheetMusic: [sheet] }),
    ),
  );
  await page.goto('/sheet-music');
  const score = page.getByRole('button', { name: /^Long take/ });
  await score.tap();
  await button(page, 'Edit bar 17').tap();
  const editor = page.getByRole('dialog', { name: 'Write sheet music' });
  await expect(button(editor, 'Bar 17')).toHaveAttribute('aria-pressed', 'true');
  await editor.getByLabel('Time signature for this bar').selectOption('3/4');
  const metre = page.getByRole('dialog', { name: 'Change to 3/4' });
  await expect(metre.getByRole('button', { name: /^This bar/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await button(metre, 'Change').tap();
  await expect(metre).toHaveCount(0);
  await button(editor, 'Snare').tap();
  await button(editor, 'Duplicate bar').tap();
  await button(editor, 'Done').tap();
  await expect(score).toContainText('25 bars');
  await saved(page);
  await score.tap();
  await page.getByRole('link', { name: 'Print / Export' }).tap();
  await expect(page.getByRole('group', { name: /^Page 1 of/ })).toContainText('Long take');
  await page.goto(`/charts/${chart.id}/edit`);
  await page.locator('.timeline-row').first().locator('[data-field="notes"]').tap();
  await page.getByRole('button', { name: /^Score .*Add score/ }).tap();
  await page.getByRole('button', { name: /Choose bars from Long take/ }).tap();
  await button(page, 'Select bar 17').tap();
  await button(page, 'Select bar 19').tap();
  await page.getByLabel('To', { exact: true }).fill('18');
  await button(page, 'Insert bars 17–18').tap();
  await expect(button(page, 'Edit Long take 3/4 · 2 bars')).toBeVisible();
  await button(page, 'Save').tap();
  const excerpt = page.getByRole('button', { name: /Preview Long take · 2 bars/ });
  await expect(excerpt.getByRole('img')).toHaveAccessibleName(/Snare.*Snare/);
  await expect(excerpt.getByRole('img')).not.toHaveAccessibleName(/Crash/);
  await saved(page);
  await page.goto('/sheet-music');
  await expect(score).toContainText('25 bars');
});

test('folder and preview choices survive a reload and multiple deleted scores can be restored', async ({
  page,
}) => {
  const sheetMusic = ['Triplet', 'Shuffle'].map((name) => ({ ...newDrumSheet('6/8'), name }));
  await importBackup(page, JSON.stringify(buildLocalBackup({ ...emptyLibrary(), sheetMusic })));
  await page.goto('/sheet-music');
  await page.getByRole('button', { name: /^Options for Triplet/ }).tap();
  await page.getByRole('menuitem', { name: 'Move to folder' }).tap();
  await page.getByLabel('Folder name').fill('Rehearsal');
  await button(page, 'Move').tap();
  await expect(button(page, 'Rehearsal')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Filters and previews').tap();
  await page.getByRole('slider', { name: 'Previews', exact: true }).press('Home');
  await button(page, 'Done').tap();
  await saved(page);
  await page.reload();
  await expect(button(page, 'Rehearsal')).toBeVisible();
  const list = page.getByRole('list', { name: 'Scores' });
  await expect(list.getByRole('img')).toHaveCount(0);
  for (const name of ['Triplet', 'Shuffle']) {
    await list.getByRole('button', { name: new RegExp('^' + name) }).tap();
    await button(page, 'Delete score').tap();
    await button(page.getByRole('dialog', { name: 'Delete score?' }), 'Delete score').tap();
    await expect(list.getByRole('button', { name: new RegExp('^' + name) })).toHaveCount(0);
  }
  await saved(page);
  await page.goto('/recently-deleted');
  await page.getByRole('button', { name: /Triplet/ }).tap();
  await page.getByRole('button', { name: /Shuffle/ }).tap();
  await button(page, 'Restore 2').tap();
  await expect(page.getByText('Nothing recently deleted')).toBeVisible();
  await saved(page);
  await page.goto('/sheet-music');
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(button(page, 'Rehearsal')).toBeVisible();
});

test('duplicate a score from its menu or preview and move just the copy', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const score = { ...newDrumSheet('6/8'), name: 'Shuffle', folder: 'Takes' };
  score.bars[0][0].hits.push({ drum: 'snare', tick: 0 });
  const backup = buildLocalBackup({ ...emptyLibrary(), sheetMusic: [score] });
  await importBackup(page, JSON.stringify(backup));
  await page.goto('/sheet-music');
  await button(page, 'Takes').tap();
  const list = page.getByRole('list', { name: 'Scores' });
  const row = (name: string) => button(list, name + ' 6/8 · 1 bar');
  await list.getByRole('button', { name: /^Options for Shuffle/ }).tap();
  await page.getByRole('menuitem', { name: 'Duplicate score' }).tap();
  await expect(row('Shuffle copy').getByRole('img')).toHaveAccessibleName(/Snare/);
  await row('Shuffle').tap();
  await button(page.getByRole('dialog'), 'Duplicate score').tap();
  await row('Shuffle copy 2').tap();
  await button(page.getByRole('dialog'), 'Move to folder').tap();
  await expect(page.getByLabel('Folder name')).toHaveValue('Takes');
  await page.getByLabel('Folder name').fill('Practice');
  await button(page, 'Move').tap();
  await expect(
    button(page.getByRole('group', { name: 'Score folders' }), 'Practice'),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(row('Shuffle copy 2')).toBeVisible();
  await saved(page);
  await page.reload();
  await button(page, 'Takes').tap();
  await expect(row('Shuffle')).toBeVisible();
  await expect(row('Shuffle copy')).toBeVisible();
  await expect(row('Shuffle copy 2')).toHaveCount(0);
  await button(page, 'Practice').tap();
  await expect(row('Shuffle copy 2').getByRole('img')).toHaveAccessibleName(/Snare/);
});

test('empty folders persist, and deleting a renamed folder includes scores hidden by search', async ({
  page,
}) => {
  await keyboardFixture(page);
  const sheetMusic = ['Triplet', 'Shuffle'].map((name, i) => ({
    ...newDrumSheet('6/8'),
    name,
    folder: i ? 'Takes' : 'Old',
  }));
  await importBackup(page, JSON.stringify(buildLocalBackup({ ...emptyLibrary(), sheetMusic })));
  await page.goto('/sheet-music');
  await page.getByRole('button', { name: /^Options for Triplet/ }).tap();
  await page.getByRole('menuitem', { name: 'Move to folder' }).tap();
  const folderName = page.getByLabel('Folder name');
  await expect(folderName).toBeFocused();
  await showKeyboard(page, 400);
  await button(page.getByRole('dialog'), 'Takes').tap();
  await showKeyboard(page, null);
  await button(page, 'Move').tap();
  await expect(button(page.getByRole('group', { name: 'Score folders' }), 'Takes')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await saved(page);
  await page.reload();
  await button(page, 'Old').tap();
  await expect(page.getByText('This folder is empty')).toBeVisible();
  await button(page, 'Takes').tap();
  await button(page, 'Folder options for Takes').tap();
  await page.getByRole('menuitem', { name: 'Rename folder' }).tap();
  await expect(folderName).toBeFocused();
  await showKeyboard(page, 400);
  await folderName.fill('Practice');
  await page.keyboard.press('Escape');
  await button(page.getByRole('dialog', { name: 'Discard changes?' }), 'Keep editing').tap();
  await expect(folderName).toHaveValue('Practice');
  await button(page, 'Rename').tap();
  await showKeyboard(page, null);
  await expect(button(page, 'Practice')).toHaveAttribute('aria-pressed', 'true');
  const search = page.getByRole('searchbox', { name: 'Search sheet music' });
  await search.tap();
  await showKeyboard(page, 400);
  await search.fill('Shuffle');
  await button(page, 'Clear search').tap();
  await expect(search).toBeFocused();
  await search.fill('Shuffle');
  await showKeyboard(page, null);
  await button(page, 'Folder options for Practice').tap();
  await page.getByRole('menuitem', { name: 'Delete folder' }).tap();
  await expect(page.getByRole('dialog')).toContainText('2 scores');
  await button(page, 'Delete folder').tap();
  await expect(button(page, 'Practice')).toHaveCount(0);
  await expect(button(page, 'Old')).toBeVisible();
  await button(page, 'Undo').tap();
  await expect(button(page, 'Practice')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('list', { name: 'Scores' }).getByRole('listitem')).toHaveCount(2);
});

test('the preview slider limits each score without trimming the original', async ({ page }) => {
  const sheet = newDrumSheet('4/4');
  sheet.name = 'Break';
  sheet.bars.push(structuredClone(sheet.bars[0]), structuredClone(sheet.bars[0]));
  await importBackup(
    page,
    JSON.stringify(buildLocalBackup({ ...emptyLibrary(), sheetMusic: [sheet] })),
  );
  await page.goto('/sheet-music');
  await button(page, 'Filters and previews').tap();
  const slider = page.getByRole('slider', { name: 'Previews' });
  await slider.press('End');
  await expect(slider).toHaveAttribute('aria-valuetext', 'All');
  await slider.press('Home');
  await button(page, 'More preview bars').tap();
  await slider.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuetext', '2 bars');
  await button(page, 'Done').tap();
  await page.reload();
  const score = page.getByRole('list', { name: 'Scores' }).getByRole('button', { name: /^Break/ });
  await expect(score.getByRole('img')).toHaveAccessibleName(/Bar 2/);
  await expect(score.getByRole('img')).not.toHaveAccessibleName(/Bar 3/);
  await score.tap();
  await expect(button(page, 'Edit bar 3')).toBeVisible();
});

test('focus edits one hit and its grace on a phone, then persists an intentional repeat', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/sheet-music');
  await button(page, 'New score').first().tap();
  const editor = await nameScore(page, 'Grace study');
  const tap = async (name: string) => button(editor, name).tap();
  await tap('Show extra kit');
  await tap('Cowbell');
  await tap('Show main kit');
  await tap('High tom');
  await tap('Snare');
  await tap('Focus');
  await tap('Drag');
  const hint = editor.getByRole('status').filter({ hasText: 'Grace · Snare' });
  await expect(hint).toBeVisible();
  await tap('Ghost');
  await expect(hint).toBeHidden();
  const grace = editor.locator('[data-grace] rect');
  await expect(button(editor, 'Mid tom')).toBeDisabled();
  await expect(button(editor, 'High tom')).toBeEnabled();
  await grace.tap();
  await expect(button(editor, 'Mid tom')).toBeEnabled();
  await expect(button(editor, 'Kick')).toBeDisabled();
  await button(editor, 'Mid tom').press('Enter');
  await expect(button(editor, 'Grace drum')).toBeFocused();
  await expect(editor.getByRole('status').filter({ hasText: 'Grace · Mid tom' })).toBeVisible();
  const floor = button(editor, 'Floor tom');
  await expect(floor).toBeDisabled();
  await grace.hover();
  await page.mouse.down();
  await floor.hover();
  await expect(editor.locator('[data-grace][data-preview]')).toBeVisible();
  await expect(floor).toBeEnabled();
  await page.mouse.up();
  await expect(floor).toBeDisabled();
  await expect(editor.getByRole('status').filter({ hasText: 'Grace · Floor tom' })).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(editor.getByRole('status').filter({ hasText: 'Grace · Mid tom' })).toBeVisible();
  await tap('Finish focus');
  await tap('Add bar');
  await tap('Repeats');
  await button(page, 'Make %').tap();
  await button(page, 'Back to the score').tap();
  await expect(button(editor, 'Write out')).toBeVisible();
  await tap('Bar 1');
  await tap('Kick');
  await tap('Bar 2');
  await tap('Write out');
  await expect(button(editor, 'Kick')).toHaveAttribute('aria-pressed', 'true');
  await tap('Undo hit or change');
  await tap('Save');
  await expect(editor).toBeHidden();
  await expect(page.getByRole('button', { name: /^Grace study/ }).first()).toBeVisible();
  await saved(page);
  await page.reload();
  await page
    .getByRole('button', { name: /^Grace study/ })
    .first()
    .tap();
  const reader = page.getByRole('dialog', { name: 'Grace study', exact: true });
  await expect(
    reader
      .getByRole('img', {
        name: /Cowbell.*High tom.*ghost drag from Mid tom Snare.*Kick.*Repeat previous bar/,
      })
      .first(),
  ).toBeVisible();
});

test('focus selects the nearest note in a tight stack, even from the space around it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/sheet-music');
  await button(page, 'New score').first().tap();
  const editor = await nameScore(page, 'Stacked marcato');
  const tap = async (name: string) => button(editor, name).tap();
  await tap('Marcato');
  await tap('Crash');
  await tap('Hi-hat');
  await tap('Marcato');
  await tap('Snare');
  await tap('Focus');
  const centre = async (drum: string) => {
    const box = await editor.locator(`svg[data-note="${drum}0"]`).first().boundingBox();
    return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
  };
  const crash = await centre('crash');
  const hat = await centre('hat');
  const snare = await centre('snare');
  const middle = (crash.y + hat.y) / 2;
  const taps: Array<[string, number, number]> = [
    ['Crash', 0, crash.y - 34],
    ['Hi-hat', 0, middle + 2],
    ['Crash', 0, middle - 2],
    ['Snare', 0, snare.y + 34],
    ['Crash', 45, crash.y - 6],
    ['Hi-hat', -45, hat.y + 6],
    ['Snare', 45, (hat.y + snare.y) / 2 + 3],
    ['Hi-hat', 45, (hat.y + snare.y) / 2 - 3],
  ];
  const selected = editor.locator('strong[aria-live="polite"]');
  for (const [name, dx, y] of taps) {
    await page.touchscreen.tap(crash.x + dx, y);
    await expect(selected).toHaveText(name);
  }
  await page.mouse.click(crash.x + 30, crash.y);
  await expect(selected).toHaveText('Crash');
  // The grace keeps its own handle in front of the notes' targets.
  await button(editor, 'Next hit').press('Enter');
  await button(editor, 'Next hit').press('Enter');
  await expect(selected).toHaveText('Snare');
  await tap('Flam');
  const grace = editor.locator('[data-grace] rect');
  await grace.hover();
  await page.mouse.down();
  await button(editor, 'Floor tom').hover();
  await page.mouse.up();
  await expect(editor.getByRole('status').filter({ hasText: 'Grace · Floor tom' })).toBeVisible();
  await grace.tap();
  await expect(button(editor, 'Cancel pick')).toBeVisible();
});

test('an empty beat with a dynamic keeps its own subdivision', async ({ page }) => {
  await page.goto('/sheet-music');
  await button(page, 'New score').first().tap();
  const editor = await nameScore(page, 'Soft entrance');
  const second = editor.getByRole('button', { name: /^Beat 1 step 2/ });
  await second.tap();
  await button(editor, 'Phrase').tap();
  await button(page, 'mf').tap();
  await button(editor, 'Beat 2').tap();
  await button(editor, 'Triplets').tap();
  await expect(button(editor, 'Triplets')).toHaveAttribute('aria-pressed', 'true');
  await button(editor, 'Beat 1').tap();
  await button(editor, 'Triplets').tap();
  await expect(editor.getByText(/would move a phrase mark/)).toBeVisible();
  await second.tap();
  await button(editor, 'Phrase').tap();
  await expect(button(page, 'mf')).toHaveAttribute('aria-pressed', 'true');
});

test('a swell, hairpin, volume and passage are editable without changing adjacent counts', async ({
  page,
}) => {
  await page.goto('/sheet-music');
  await button(page, 'New score').first().tap();
  const editor = await nameScore(page, 'Bloom');
  const tap = async (name: string) => button(editor, name).tap();
  await tap('Crash');
  await tap('Beat 2');
  await tap('Crash');
  await tap('Beat 1');
  await tap('Phrase');
  await button(page, 'Tie to next Crash').tap();
  await tap('Phrase');
  await button(page, 'mf').tap();
  await tap('Phrase');
  await page.getByRole('combobox', { name: 'Beat', exact: true }).selectOption({ label: '2' });
  await button(page, 'Crescendo').tap();
  await tap('Repeats');
  await button(page, 'Repeat').tap();
  await button(page, 'One more play').tap();
  await expect(page.getByLabel('Total plays')).toHaveValue('3');
  await button(page, 'Remove repeat').tap();
  await expect(page.getByLabel('Total plays')).toHaveCount(0);
  await button(page, 'Back to the score').tap();
  await tap('Phrase');
  await expect(button(page, 'mf')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(page, 'Remove tie from Crash')).toBeVisible();
  await button(page, 'Remove hairpin').tap();
  await tap('Undo hit or change');
  await tap('Phrase');
  await expect(button(page, 'Crescendo')).toHaveAttribute('aria-pressed', 'true');
});

test.describe('linked scores edited from an open form', () => {
  function pocket() {
    const score = newDrumSheet('4/4');
    score.name = 'Pocket';
    score.bars[0][0].hits.push({ tick: 0, drum: 'kick' });
    return score;
  }
  const previews = (page: Page, name: string) =>
    page.getByRole('button', { name: new RegExp(`^Preview ${name}\\b`) });
  const notes = (page: Page) =>
    page.locator('.timeline-row').first().locator('[data-field="notes"]');
  const prompt = (page: Page) => page.getByRole('dialog', { name: 'Update linked score?' });
  /** The rows of a section's form, which opens one score at a time once it has several. */
  const rows = (page: Page, name: string) =>
    page.locator('[aria-expanded]').filter({ hasText: name });

  /** The first section holds two placements of one score, and its form is open. */
  async function openLinkedSection(page: Page) {
    const score = pocket();
    const id = await openSong(
      page,
      (chart) => {
        chart.content.sections[0].sheets = [linkedMusicCopy(score), linkedMusicCopy(score)];
      },
      [score],
    );
    await expect(previews(page, 'Pocket')).toHaveCount(2);
    await notes(page).tap();
    return id;
  }
  async function rename(page: Page, from: string, to: string) {
    await page
      .getByRole('button', { name: new RegExp(`^Edit ${from}\\b`) })
      .last()
      .tap();
    const editor = await nameScore(page, to);
    await button(editor, 'Done').tap();
    await expect(editor).toBeHidden();
    await seeWhatIsThere(page);
  }

  for (const change of ['copy', 'remove'] as const) {
    test(`updating one placement leaves the other alone after ${change === 'copy' ? 'making it a copy' : 'removing it'}`, async ({
      page,
    }) => {
      await openLinkedSection(page);
      await rows(page, 'Pocket').first().tap();
      await page
        .getByRole('button', {
          name: change === 'copy' ? 'Make a copy · Pocket' : /^Remove Pocket\b/,
        })
        .tap();
      await rows(page, 'Pocket').last().tap();
      await rename(page, 'Pocket', 'Louder');
      // The still-stored sibling would be updated right away until this form saves, so prompt.
      await expect(prompt(page)).toContainText('1 other place in this chart');
      await button(prompt(page), 'Update linked').tap();
      await expect(prompt(page)).toBeHidden();
      await seeWhatIsThere(page);
      await button(page, 'Save').tap();
      await expect(previews(page, 'Louder')).toHaveCount(1);
      await expect(previews(page, 'Pocket')).toHaveCount(change === 'copy' ? 1 : 0);
      await saved(page);
      await page.reload();
      await expect(previews(page, 'Louder')).toHaveCount(1);
      await expect(previews(page, 'Pocket')).toHaveCount(change === 'copy' ? 1 : 0);
    });
  }

  test('going back to a linked edit to keep editing saves it the next time', async ({ page }) => {
    await openLinkedSection(page);
    await rows(page, 'Pocket').last().tap();
    await rename(page, 'Pocket', 'Louder');
    await button(prompt(page), 'Keep editing').tap();
    await expect(prompt(page)).toBeHidden();
    const editor = page.getByRole('dialog', { name: 'Write sheet music' });
    await expect(editor.getByLabel('Sheet name')).toHaveValue('Louder');
    await nameScore(page, 'Loudest');
    await button(editor, 'Done').tap();
    await seeWhatIsThere(page);
    await button(prompt(page), 'Update linked').tap();
    await expect(prompt(page)).toBeHidden();
    await expect(rows(page, 'Loudest')).toHaveCount(2);
  });

  test('cancelling the form after a linked update keeps every placement linked', async ({
    page,
  }) => {
    await openLinkedSection(page);
    await rows(page, 'Pocket').first().tap();
    await page.getByRole('button', { name: 'Make a copy · Pocket' }).tap();
    await rows(page, 'Pocket').last().tap();
    await rename(page, 'Pocket', 'Louder');
    await button(prompt(page), 'Update linked').tap();
    await expect(prompt(page)).toBeHidden();
    await button(page, 'Cancel').tap();
    await button(page, 'Discard').tap();
    await expect(previews(page, 'Louder')).toHaveCount(2);
    await notes(page).tap();
    for (const row of await rows(page, 'Louder').all()) {
      await row.tap();
      await expect(page.getByRole('button', { name: 'Make a copy · Louder' })).toBeVisible();
    }
  });

  test('a score changed in another tab is kept, and the edit becomes a copy', async ({
    page,
    context,
  }) => {
    await openLinkedSection(page);
    const other = await context.newPage();
    await other.goto('/sheet-music');
    const scores = (tab: Page) => tab.getByRole('list', { name: 'Scores' });
    await scores(other).getByText('Pocket', { exact: true }).click();
    await button(other.getByRole('dialog', { name: 'Pocket', exact: true }), 'Edit').click();
    await button(await nameScore(other, 'Second tab'), 'Done').click();
    await seeWhatIsThere(other);
    await button(other.getByRole('dialog', { name: 'Update linked chart?' }), 'Update all').click();
    await expect(scores(other)).toContainText('Second tab');
    await saved(other);

    await rows(page, 'Pocket').last().tap();
    await rename(page, 'Pocket', 'First tab');
    await button(prompt(page), 'Update linked').tap();
    await expect(page.getByText('Score changed elsewhere. Saved a copy.')).toBeVisible();
    await seeWhatIsThere(page);
    await button(page, 'Save').tap();
    await expect(previews(page, 'Second tab')).toHaveCount(1);
    await expect(previews(page, 'First tab')).toHaveCount(1);
    await expect(scores(other)).toContainText('Second tab');
    await expect(scores(other)).toContainText('First tab');
    await other.close();
  });

  test('a section copied on the Cut page drops its link once the score moves on', async ({
    page,
  }) => {
    const score = pocket();
    const id = await openSong(
      page,
      (chart) => {
        chart.content.sections[0].sheets = [linkedMusicCopy(score)];
      },
      [score],
    );
    await page.goto(`/charts/${id}/cut`);
    const details = page.getByRole('button', { name: /^Edit .* details$/ });
    const form = page.getByRole('dialog');
    await details.first().tap();
    await form.getByRole('button', { name: /^Copy .* metadata$/ }).tap();
    const paste = page.getByRole('button', { name: /^Paste metadata into / });
    await paste.nth(1).tap();
    await details.first().tap();
    await rename(page, 'Pocket', 'Louder');
    await expect(prompt(page)).toContainText('1 other place in this chart');
    await button(prompt(page), 'Update linked').tap();
    await expect(prompt(page)).toBeHidden();
    await seeWhatIsThere(page);
    await button(form, 'Save').tap();
    await expect(form).toHaveCount(0);
    // The section pasted before the edit followed it. One pasted after it holds the older take.
    await paste.nth(2).tap();
    await details.nth(1).tap();
    await expect(button(form, 'Make a copy · Louder')).toBeVisible();
    await button(form, 'Cancel').tap();
    await expect(form).toHaveCount(0);
    await details.nth(2).tap();
    await expect(form.getByRole('button', { name: /^Edit Pocket\b/ })).toBeVisible();
    await expect(form.getByRole('button', { name: /^Make a copy/ })).toHaveCount(0);
  });

  test('a form asks about its own changes, not a linked score that is already stored', async ({
    page,
  }) => {
    const score = pocket();
    await openSong(
      page,
      (chart) => {
        chart.content.sections[0].sheets = [linkedMusicCopy(score)];
        chart.content.lyricCues = [
          { line: 0, placement: 'end', text: 'Fill', sheets: [linkedMusicCopy(score)] },
        ];
      },
      [score],
    );
    const form = page.getByRole('dialog');
    const update = async (from: string, to: string) => {
      await rename(page, from, to);
      await button(prompt(page), 'Update linked').tap();
      await expect(prompt(page)).toBeHidden();
      await seeWhatIsThere(page);
    };
    await notes(page).tap();
    await update('Pocket', 'Louder');
    // Stepping away and back shows the score as it now is.
    await button(form, 'Save and next section').tap();
    await button(form, 'Save and previous section').tap();
    await expect(form.getByRole('button', { name: /^Edit Louder\b/ })).toBeVisible();
    await update('Louder', 'Loudest');
    await button(form, 'Cancel').tap();
    await expect(form).toHaveCount(0);
    await expect(previews(page, 'Loudest').first()).toBeVisible();

    // Anything else in the form is still asked about, and is all that Discard drops.
    await notes(page).tap();
    await update('Loudest', 'Pocket');
    await page.getByLabel('Section notes').fill('Not this');
    await button(form, 'Cancel').tap();
    await button(page, 'Discard').tap();
    await expect(form).toHaveCount(0);
    await expect(previews(page, 'Pocket').first()).toBeVisible();
    await expect(page.locator('.timeline-reading').first()).not.toContainText('Not this');

    await switchSheetView(page, 'Lyrics');
    await button(page, 'Edit cues').tap();
    await page.getByRole('button', { name: /^Edit cue.*Fill/ }).tap();
    await update('Pocket', 'Louder');
    await button(form, 'Cancel').tap();
    await expect(form).toHaveCount(0);
  });

  test('a lyric cue can still be deleted after a linked update', async ({ page }) => {
    const score = pocket();
    await openSong(
      page,
      (chart) => {
        chart.content.lyricCues = [
          { line: 0, placement: 'end', text: 'Fill', sheets: [linkedMusicCopy(score)] },
        ];
      },
      [score],
    );
    await switchSheetView(page, 'Lyrics');
    await button(page, 'Edit cues').tap();
    await page.getByRole('button', { name: /^Edit cue.*Fill/ }).tap();
    await rename(page, 'Pocket', 'Louder');
    await expect(prompt(page)).toHaveCount(0);
    await button(page.getByRole('dialog', { name: 'Edit lyric cue' }), 'Delete').tap();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Edit cue.*Fill/ })).toHaveCount(0);
  });

  test('editing a single-placement linked score from the chart updates directly without prompting', async ({
    page,
  }) => {
    const score = pocket();
    await openSong(
      page,
      (chart) => {
        chart.content.sections[0].sheets = [linkedMusicCopy(score)];
      },
      [score],
    );
    await previews(page, 'Pocket').tap();
    await button(page.getByRole('dialog', { name: 'Pocket', exact: true }), 'Edit').tap();
    await button(await nameScore(page, 'Tighter'), 'Done').tap();
    await expect(prompt(page)).toHaveCount(0);
    await expect(previews(page, 'Tighter')).toHaveCount(1);
    await saved(page);
    await page.goto('/sheet-music');
    await expect(page.getByRole('list', { name: 'Scores' })).toContainText('Tighter');
  });

  test('a stale chart editor saves a copy when another tab unlinked and updated the library score', async ({
    page,
    context,
  }) => {
    const score = pocket();
    const id = await openSong(
      page,
      (chart) => {
        chart.content.sections[0].sheets = [linkedMusicCopy(score)];
      },
      [score],
    );
    await previews(page, 'Pocket').tap();
    await button(page.getByRole('dialog', { name: 'Pocket', exact: true }), 'Edit').tap();
    const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });

    const other = await context.newPage();
    await other.goto(`/charts/${id}/edit`);
    await previews(other, 'Pocket').tap();
    const otherPreview = other.getByRole('dialog', { name: 'Pocket', exact: true });
    await otherPreview.getByRole('button', { name: 'Make a copy · Pocket' }).tap();
    await expect(otherPreview).toBeHidden();
    await saved(other);
    await other.goto('/sheet-music');
    const scores = other.getByRole('list', { name: 'Scores' });
    await scores.getByText('Pocket', { exact: true }).click();
    await button(other.getByRole('dialog', { name: 'Pocket', exact: true }), 'Edit').click();
    await button(await nameScore(other, 'Second tab'), 'Done').click();
    await expect(scores).toContainText('Second tab');
    await saved(other);

    await nameScore(page, 'First tab');
    await button(editor, 'Done').tap();
    await expect(editor).toBeHidden();
    await expect(
      page.getByRole('status').filter({ hasText: 'Chart changed. Saved a copy in Sheet Music.' }),
    ).toBeVisible();
    await saved(page);
    await other.reload();
    await expect(scores).toContainText('Second tab');
    await expect(scores).toContainText('First tab');
    await other.goto(`/charts/${id}/edit`);
    await expect(previews(other, 'Pocket')).toHaveCount(1);
    await other.close();
  });
});
