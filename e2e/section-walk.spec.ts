import { expect, test, type Page } from '@playwright/test';
import { newDrumSheet } from '../src/lib/drums';
import { openChart } from './chart-fixture';
import { openMenu, seeWhatIsThere } from './pill-helpers';

test.use({ viewport: { width: 360, height: 780 } });

const dialog = (page: Page) => page.getByRole('dialog');
const button = (page: Page, name: string | RegExp) =>
  dialog(page).getByRole('button', { name, exact: typeof name === 'string' });
const bars = (page: Page) => page.getByLabel('Bar count or expression');
const names = (page: Page) => page.locator('.timeline-reading .timeline-section');
const title = (page: Page, name: string) =>
  expect(dialog(page).getByRole('heading', { name })).toBeAttached();

/** Sections as detection leaves them: guessed counts, one it was sure of. */
const detected: Parameters<typeof openChart>[2] = (chart) => {
  chart.content.bpmAuto = false;
  chart.content.sections.forEach((section, i) =>
    Object.assign(section, {
      provenance: 'lyric-repeat',
      bars: 8 + i,
      barsAuto: true,
      barsConfident: i === 1,
    }),
  );
};

/** Sections written by hand, so nothing re-estimates while a test edits them. */
const written: Parameters<typeof openChart>[2] = (chart) => {
  chart.content.bpmAuto = false;
  chart.content.sections.forEach((section) => Object.assign(section, { bars: 8, barsAuto: false }));
};

test('Next and Previous save each section without closing the sheet', async ({ page }) => {
  await openChart(page, false, written);
  await page.getByRole('button', { name: 'Edit Intro type' }).click();
  await button(page, 'One bar more').click();
  await expect(bars(page)).toHaveValue('9');
  await button(page, /^Bar 2,/).click();
  await button(page, /^Bar note/).click();
  await page.getByLabel('Note at bar 2').fill('Intro only');
  await expect(button(page, 'Save and previous section')).toBeDisabled();
  await button(page, 'Save and next section').click();
  await title(page, 'Verse 1');
  await expect(dialog(page).getByRole('group', { name: 'Section bars' })).toHaveCount(1);
  await expect(button(page, /^Bar 2,/)).not.toHaveAccessibleName(/Intro only/);
  await expect(page.locator('[data-section-id]').first()).toContainText('9');
  await bars(page).fill('16');
  await button(page, 'Save and next section').click();
  await title(page, 'Verse 2');
  await expect(button(page, 'Save and next section')).toBeDisabled();
  await button(page, 'Save and previous section').click();
  await expect(bars(page)).toHaveValue('16');

  // Enter belongs to the note; it does not save and leave.
  await page.getByLabel('Section notes').fill('Cross-stick');
  await page.getByLabel('Section notes').press('Enter');
  await expect(dialog(page)).toBeVisible();
  await button(page, 'Save').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('.timeline-reading')).toContainText(['9', 'Cross-stick', '8']);
  await page.getByRole('button', { name: /^Edit Verse 1 bars/ }).click();
  await expect(button(page, /^Bar 2,/)).not.toHaveAccessibleName(/Intro only/);
});

test(
  'an estimate is accepted by tapping it, where it shows',
  { tag: '@safari' },
  async ({ page }) => {
    await openChart(page, false, detected);
    await page.getByRole('button', { name: 'Check 2 sections' }).click();
    await button(page, 'Confirm 8 bars').click();
    await title(page, 'Verse 2');
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Edit Intro bars: 8' })).toBeVisible();

    // Away from the checks there may be more to change, so it waits for Save.
    await page.getByRole('button', { name: /^Edit Verse 2 bars: 10/ }).click();
    await button(page, 'Confirm 10 bars').click();
    await expect(button(page, 'Confirm 10 bars')).toHaveCount(0);
    await button(page, 'Save').click();
    await expect(
      page.getByRole('button', { name: 'Edit Verse 2 bars: 10', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /^Check \d/ })).toHaveCount(0);
  },
);

test('Check sections walks through the guesses, and a skipped one stays to check', async ({
  page,
}) => {
  await openChart(page, false, detected);
  await page.getByRole('button', { name: 'Check 2 sections' }).click();
  await expect(dialog(page)).toContainText('Checking 1 of 2');
  await title(page, 'Intro');
  await bars(page).fill('4');
  await button(page, 'Confirm').click();
  await expect(dialog(page)).toContainText('Checking 2 of 2');
  await title(page, 'Verse 2');
  await button(page, 'Skip for now').click();
  await expect(dialog(page)).toHaveCount(0);

  await page.getByRole('button', { name: 'Check 1 section' }).click();
  await bars(page).fill('');
  await button(page, 'Confirm').click();
  await expect(dialog(page).getByRole('alert')).toContainText('Add a count');
  await bars(page).fill('12');
  await button(page, 'Confirm').click();
  await expect(page.getByText('Every section checked')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Check \d/ })).toHaveCount(0);
});

test('Split in two brings its choice into view on a phone held sideways', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 375 });
  await openChart(page, false, written);
  await page.getByRole('button', { name: 'Edit Verse 1 type' }).click();
  await button(page, /^Arrange/).click();
  await seeWhatIsThere(page);
  await button(page, /^Split in two/).click();
  await expect(button(page, /^Split after bar/)).toBeInViewport({ ratio: 1 });
});

test('Arrange splits, moves, duplicates and deletes, with one Undo across Chart and Cut', async ({
  page,
}) => {
  const id = await openChart(page, false, written);
  await page.getByRole('button', { name: 'Edit Verse 1 type' }).click();
  await button(page, /^Arrange/).click();
  await button(page, /^Split in two/).click();
  await button(page, 'Split one bar earlier').click();
  await button(page, /^Split after bar/).click();
  await expect(names(page)).toHaveText(['Intro', 'Verse 1', 'Verse 2', 'Verse 3']);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit Verse 1 bars: 3' })).toBeVisible();

  await page.getByRole('button', { name: 'Edit Intro type' }).click();
  await button(page, /^Arrange/).click();
  await button(page, 'Move down').click();
  await expect(names(page)).toHaveText(['Verse 1', 'Intro', 'Verse 2', 'Verse 3']);
  await button(page, /^Delete section/).click();
  await expect(names(page)).toHaveText(['Verse 1', 'Verse 2', 'Verse 3']);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(names(page)).toHaveText(['Verse 1', 'Intro', 'Verse 2', 'Verse 3']);

  // Its toast fades out. Cut has an Undo of its own, so wait for only that one.
  await expect(page.locator('.pill-shelf-toast')).toHaveCount(0);

  // Cut undoes what was arranged on the chart.
  await page.getByRole('button', { name: 'Cut sections', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${id}/cut$`));
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(names(page)).toHaveText(['Intro', 'Verse 1', 'Verse 2']);
});

test('pressing Enter twice on an Undo toast undoes one edit', async ({ page }) => {
  await openChart(page, false, written);
  for (const remaining of [['Verse 1', 'Verse 2'], ['Verse 2']]) {
    await page.locator('.timeline-reading .timeline-section').first().click();
    await button(page, /^Arrange/).click();
    await seeWhatIsThere(page);
    await button(page, /^Delete section/).click();
    await expect(names(page)).toHaveCount(remaining.length);
  }
  const undo = page.locator('.pill-shelf-toast-action');
  await undo.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.locator('.pill-shelf-toast')).toHaveCount(0);
  await expect(names(page)).toHaveCount(2);
});

test('a section can change time signature, and again part-way through', async ({ page }) => {
  const id = await openChart(page, false, (chart, song) => {
    written(chart, song);
    Object.assign(chart.content, { bpm: 78, meter: '6/8' });
  });
  await page.getByRole('button', { name: 'Edit Verse 1 type' }).click();
  await button(page, 'Section timing').click();
  const metre = dialog(page).getByRole('group', { name: 'Time signature', exact: true });
  await metre.getByRole('button', { name: '4/4', exact: true }).click();
  await button(page, 'Done').click();
  await button(page, /^Bar 2,/).click();
  await button(page, /^Time signature/).click();
  await button(page, 'From here').click();
  const inside = dialog(page).getByLabel('Other time signature at bar 2');
  await inside.fill('7/8');
  await expect(button(page, /^Bar 2,/)).toHaveAccessibleName(/7\/8/);
  await seeWhatIsThere(page);
  await button(page, 'Save').click();
  await expect(dialog(page)).toHaveCount(0);

  const rows = page.locator('.timeline-reading');
  const check = async () => {
    await expect(rows.nth(1)).toContainText('4/4');
    await expect(rows.nth(1)).toContainText('7/8');
    // The quaver never changes speed: 78 of them a minute is 39 crotchets.
    await expect(rows.nth(1)).toContainText('39 BPM');
    await expect(rows.nth(1)).toContainText('♪ = 78');
    await expect(rows.nth(2)).toContainText('6/8');
  };
  await check();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeAttached();
  await page.goto(`/charts/${id}/play`);
  await check();
});

test('half and double time say what they would do to the bars', async ({ page }) => {
  await openChart(page, false);
  await page.getByRole('button', { name: /^Audio/ }).click();
  await page.getByRole('button', { name: /^Preview and tempo details/ }).click();
  const tempo = page.getByLabel('Tempo', { exact: true });
  await expect(tempo).toHaveValue('100');
  await button(page, /^Double the tempo, 200 BPM, \d+ bars/).click();
  await expect(tempo).toHaveValue('200');
  await button(page, /^Half the tempo, 100 BPM/).click();
  await expect(tempo).toHaveValue('100');
});

test('half and double time go there and back, and add no sections', async ({ page }) => {
  await openChart(page, false, (chart, song) => {
    written(chart, song);
    chart.content.bpm = 123.05;
  });
  const sections = await names(page).allTextContents();
  await page.getByRole('button', { name: /^Audio/ }).click();
  await page.getByRole('button', { name: /^Preview and tempo details/ }).click();
  const tempo = page.getByLabel('Tempo', { exact: true });
  await button(page, /^Half the tempo/).click();
  await expect(tempo).toHaveValue('61.53');
  await button(page, /^Double the tempo/).click();
  await expect(tempo).toHaveValue('123.05');
  await button(page, /^Double the tempo/).click();
  await expect(tempo).toHaveValue('246.1');
  await page.keyboard.press('Escape');
  await expect(names(page)).toHaveText(sections);
});

test('a change inside a section ends with it, unless it is told to carry on', async ({ page }) => {
  await openChart(page, false, written);
  const openTiming = async (name: string) => {
    await page.getByRole('button', { name: `Edit ${name} type` }).click();
    await button(page, 'Section timing').click();
  };
  const save = async () => {
    await button(page, 'Done').click();
    await seeWhatIsThere(page);
    await button(page, 'Save').click();
    await expect(dialog(page)).toHaveCount(0);
  };
  const scope = dialog(page).getByRole('group', { name: 'Apply these changes to' });
  await openTiming('Verse 1');
  await expect(scope).toHaveCount(0);
  await button(page, 'Done').click();
  await button(page, /^Bar 2,/).click();
  await button(page, /^Time signature/).click();
  await button(page, 'From here').click();
  await dialog(page).getByLabel('Other time signature at bar 2').fill('2/4');
  await button(page, 'Section timing').click();
  await expect(scope.getByRole('button', { name: 'This section' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await save();

  await openTiming('Verse 2');
  await expect(button(page, 'Inherit · 4/4')).toBeVisible();
  await save();

  await openTiming('Verse 1');
  await scope.getByRole('button', { name: 'From here' }).click();
  await save();
  await openTiming('Verse 2');
  await expect(button(page, 'Inherit · 2/4')).toBeVisible();
});

test('Arrange says so when a section takes on a tempo it did not have', async ({ page }) => {
  await openChart(page, false, (chart, song) => {
    written(chart, song);
    song.bpm = null;
    chart.content.bpm = null;
    Object.assign(chart.content.sections[1], { bpm: 90, bpmScope: 'following' });
  });
  await page.getByRole('button', { name: 'Edit Intro type' }).click();
  await button(page, /^Arrange/).click();
  await button(page, 'Move down').click();
  await expect(dialog(page)).toContainText('Intro had no tempo and now plays at 90 BPM');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(names(page)).toHaveText(['Intro', 'Verse 1', 'Verse 2']);
});

test('chart notes sit over the sections, and unsaved words are asked about', async ({ page }) => {
  const id = await openChart(page, false, written);
  const more = await openMenu(page);
  await more.getByRole('button', { name: /^Chart notes/ }).click();
  const notes = page.getByRole('textbox', { name: 'Chart notes' });
  await notes.fill('Brushes throughout');
  await page.keyboard.press('Escape');
  const ask = page.getByRole('dialog', { name: 'Discard changes?' });
  await ask.getByRole('button', { name: 'Keep editing' }).click();
  await expect(notes).toHaveValue('Brushes throughout');
  await page
    .getByRole('dialog', { name: 'Chart notes' })
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  await expect(page.getByRole('button', { name: 'Edit chart notes: Brushes' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeAttached();
  await page.goto(`/charts/${id}/play`);
  await expect(page.getByText('Brushes throughout')).toBeVisible();
});

test('Copy on the Cut page saves what was typed first, and copies that', async ({ page }) => {
  const id = await openChart(page, false, written);
  await page.goto(`/charts/${id}/cut`);
  const toast = (text: string) => page.getByText(text, { exact: true });
  await page.getByRole('button', { name: 'Edit Verse 1 details' }).click();
  await button(page, 'Copy Verse 1 metadata').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(toast('Copied Verse 1 — tap Paste on any section')).toBeVisible();

  await page.getByRole('button', { name: 'Edit Verse 1 details' }).click();
  // Words are a count the form takes, so they are saved and copied as they stand.
  await bars(page).fill('vamp');
  await page.getByLabel('Section notes').fill('Cross-stick');
  await button(page, 'Copy Verse 1 metadata').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(toast('Saved and copied Verse 1 — tap Paste on any section')).toBeVisible();
  await page.getByRole('button', { name: 'Paste metadata into Intro' }).click();

  // What saving did to other sections is still said, with its Undo.
  await page.getByRole('button', { name: 'Edit Verse 2 details' }).click();
  await button(page, 'Bridge').click();
  await button(page, 'Copy Bridge metadata').click();
  await expect(toast('Saved and copied Bridge. Updated 1 other section')).toBeVisible();

  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(names(page).nth(0)).toHaveText('Verse 1');
  await expect(names(page).nth(1)).toHaveText('Bridge');
  const rows = page.locator('.timeline-reading');
  for (const row of [0, 1]) await expect(rows.nth(row)).toContainText('Cross-stick');
  for (const row of [0, 1]) await expect(rows.nth(row)).toContainText('vamp');
});

test('a score chosen for other sections is saved with its own section and never the next', async ({
  page,
}) => {
  await openChart(page, false, (chart, song) => {
    written(chart, song);
    chart.content.sections[1].sheets = [{ ...newDrumSheet('4/4'), name: 'Groove' }];
  });
  const scores = page.getByRole('button', { name: /^Preview Groove/ });
  const reuse = dialog(page).getByRole('group', { name: 'Also use Groove in' });
  const use = (name: string) => reuse.getByRole('button', { name, exact: true });
  const ask = page.getByRole('dialog', { name: 'Discard changes?' });
  await expect(scores).toHaveCount(1);

  await page.getByRole('button', { name: 'Edit Verse 1 type' }).click();
  await use('Verse 2').click();
  await expect(use('Verse 2')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await ask.getByRole('button', { name: 'Keep editing' }).click();
  await button(page, 'Save and next section').click();
  await title(page, 'Verse 2');
  await expect(scores).toHaveCount(2);
  await expect(use('Verse 1')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Save and previous section').click();
  await title(page, 'Verse 1');
  // Thinking better of it leaves nothing to save.
  await use('Verse 2').click();
  await use('Verse 2').click();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(scores).toHaveCount(2);
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect(scores).toHaveCount(1);

  // Arranging saves the choice first, even when the section itself then goes.
  await page.getByRole('button', { name: 'Edit Verse 1 type' }).click();
  await use('Verse 2').click();
  await button(page, /^Arrange/).click();
  await button(page, 'Move down').click();
  await expect(names(page)).toHaveText(['Intro', 'Verse 1', 'Verse 2']);
  await expect(scores).toHaveCount(2);
  await page.keyboard.press('Escape');
  await reuse.getByRole('button', { name: /^(Other|Choose) sections$/ }).click();
  await use('Intro').click();
  await button(page, /^Arrange/).click();
  await seeWhatIsThere(page);
  await button(page, /^Delete section/).click();
  await expect(names(page)).toHaveText(['Intro', 'Verse 1']);
  await expect(scores).toHaveCount(2);
});

test('the other sections a score can go to open and close again', async ({ page }) => {
  await openChart(page, false, (chart, song) => {
    written(chart, song);
    chart.content.sections[1].sheets = [{ ...newDrumSheet('4/4'), name: 'Groove' }];
  });
  await page.getByRole('button', { name: 'Edit Verse 1 type' }).click();
  const reuse = dialog(page).getByRole('group', { name: 'Also use Groove in' });
  const use = (name: string) => reuse.getByRole('button', { name, exact: true });
  await expect(use('Intro')).toHaveCount(0);
  await use('Other sections').click();
  await expect(use('Intro')).toBeVisible();
  await use('Compact').click();
  await expect(use('Intro')).toHaveCount(0);
  await expect(use('Verse 2')).toBeVisible();

  // One that has been chosen is never put out of sight.
  await use('Other sections').click();
  await use('Intro').click();
  await use('Compact').click();
  await expect(use('Intro')).toHaveAttribute('aria-pressed', 'true');
});

test('confirming a section saves the score chosen for another', async ({ page }) => {
  await openChart(page, false, (chart, song) => {
    detected(chart, song);
    chart.content.sections[0].sheets = [{ ...newDrumSheet('4/4'), name: 'Groove' }];
  });
  const scores = page.getByRole('button', { name: /^Preview Groove/ });
  await page.getByRole('button', { name: 'Check 2 sections' }).click();
  const reuse = dialog(page).getByRole('group', { name: 'Also use Groove in' });
  await reuse.getByRole('button', { name: 'Choose sections' }).click();
  await reuse.getByRole('button', { name: 'Verse 1', exact: true }).click();
  await button(page, 'Confirm').click();
  await title(page, 'Verse 2');
  await expect(scores).toHaveCount(2);
  await expect(reuse).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(scores).toHaveCount(2);
});

test('a score started in a 6/8 section takes its metre and its speed', async ({ page }) => {
  await openChart(page, false, (chart, song) => {
    written(chart, song);
    Object.assign(chart.content.sections[1], {
      bpm: 60,
      meter: '6/8',
      tempoUnit: 'dotted-quarter',
    });
  });
  await page.getByRole('button', { name: 'Edit Verse 1 type' }).click();
  await button(page, 'Add sheet music').click();
  const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
  await editor.getByLabel('Sheet name').fill('Jig');
  await editor.getByRole('button', { name: 'Snare', exact: true }).click();
  await editor.getByRole('button', { name: 'Insert + Save to Sheet Music', exact: true }).click();
  await expect(button(page, /^Jig/)).toContainText('6/8');
  await seeWhatIsThere(page);
  await button(page, 'Save').click();
  await page.getByRole('button', { name: /^Preview Jig/ }).click();
  await button(page, /^Tempo/).click();
  await expect(dialog(page).getByRole('slider', { name: 'Tempo', exact: true })).toHaveValue('60');
});

test('Back still asks about a section after a score opened over it has closed', async ({
  page,
}) => {
  await openChart(page, false, written);
  await page.getByRole('button', { name: 'Cut sections', exact: true }).click();
  await expect(page).toHaveURL(/\/cut$/);
  await page.getByRole('button', { name: 'Edit Verse 1 bars: 8' }).click();
  await page.getByLabel('Section notes').fill('Cross-stick');
  await button(page, 'Add sheet music').click();
  const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
  await editor.getByRole('button', { name: 'Snare', exact: true }).click();
  const keep = page.getByRole('dialog', { name: 'Keep this score?' });
  const ask = page.getByRole('dialog', { name: 'Discard changes?' });
  await page.evaluate(() => window.history.back());
  await keep.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByLabel('Section notes')).toHaveValue('Cross-stick');
  await page.evaluate(() => window.history.back());
  await ask.getByRole('button', { name: 'Keep editing' }).click();
  await expect(page).toHaveURL(/\/cut$/);
  await expect(page.getByLabel('Section notes')).toHaveValue('Cross-stick');
});
