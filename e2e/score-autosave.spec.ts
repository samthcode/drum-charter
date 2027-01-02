import { expect, test, type Locator, type Page } from '@playwright/test';
import { createDemo } from '../src/lib/demo';
import { linkedMusicCopy, newDrumSheet, type DrumSheet } from '../src/lib/drums';
import { buildLocalBackup } from '../src/lib/library-store';
import { emptyLibrary, type Library } from '../src/lib/model-core';
import { seeWhatIsThere, switchSheetView } from './pill-helpers';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });
const sheet = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
const editorOf = (page: Page) => sheet(page, 'Write sheet music');

async function saved(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeAttached();
}

function groove(name: string): DrumSheet {
  const score = newDrumSheet('4/4');
  score.name = name;
  score.bars[0][0].hits.push({ tick: 0, drum: 'kick' });
  return score;
}

async function importLibrary(
  page: Page,
  {
    withLinked = true,
    secondPlacement = false,
    folder,
  }: { withLinked?: boolean; secondPlacement?: boolean; folder?: string } = {},
) {
  const score = groove('Pocket');
  if (folder) score.folder = folder;
  const { song, chart } = createDemo();
  chart.view = 'chart';
  if (withLinked) {
    chart.content.sections[0].sheets = [linkedMusicCopy(score)];
    if (secondPlacement) chart.content.sections[1].sheets = [linkedMusicCopy(score)];
  }
  const backup = buildLocalBackup({
    ...emptyLibrary(),
    songs: [song],
    charts: [chart],
    sheetMusic: withLinked ? [score] : [],
  });
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'rehearsal.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await button(page, 'Import safely').click();
  await saved(page);
  return chart.id;
}

const libraryOnDisk = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{
        scores: { name?: string; hits: number; folder?: string }[];
        deleted: number;
      }>((resolve) => {
        const open = indexedDB.open('drumcharter');
        open.onsuccess = () => {
          const get = open.result.transaction('library').objectStore('library').get('root');
          get.onsuccess = () => {
            open.result.close();
            const lib = get.result as Library;
            resolve({
              scores: (lib.sheetMusic ?? []).map(({ name, bars, folder }) => ({
                name,
                hits: bars.flat().flatMap((beat) => beat.hits).length,
                ...(folder && { folder }),
              })),
              deleted: lib.deleted?.length ?? 0,
            });
          };
        };
      }),
  );

const chartPlacementsOnDisk = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ name?: string; sourceId?: string; playsFrom?: unknown }[]>((resolve) => {
        const open = indexedDB.open('drumcharter');
        open.onsuccess = () => {
          const get = open.result.transaction('library').objectStore('library').get('root');
          get.onsuccess = () => {
            open.result.close();
            const lib = get.result as Library;
            const sheets = (lib.charts[0]?.content.sections ?? []).flatMap((s) => s.sheets ?? []);
            resolve(sheets.map(({ name, sourceId, playsFrom }) => ({ name, sourceId, playsFrom })));
          };
        };
      }),
  );

const hideTab = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  });

const showTab = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  });

test('adding a new score to a chart autosaves into the chart on tab close, and can be removed', async ({
  page,
}) => {
  const id = await importLibrary(page, { withLinked: false });
  await page.goto(`/charts/${id}/edit`);
  const row = page.locator('.timeline-row').first();
  await row.locator('[data-field="notes"]').click();
  const section = page.getByRole('dialog').filter({ has: page.getByLabel('Section notes') });
  await section.getByRole('button', { name: /^Score .*Add score/ }).click();
  await editorOf(page).getByLabel('Sheet name').fill('Backbeat');
  await button(editorOf(page), 'Snare').click();

  // Leave immediately without pressing Insert: autosave flushes into the chart and Sheet Music.
  await page.reload();
  await expect(page.getByRole('alert').filter({ hasText: 'not saved' })).toHaveCount(0);
  const placed = page.getByRole('button', { name: /^Preview Backbeat · 1 bar · / });
  await expect(placed).toBeVisible();
  await expect
    .poll(() => libraryOnDisk(page))
    .toEqual({
      scores: [{ name: 'Backbeat', hits: 1 }],
      deleted: 0,
    });

  // The user can remove it from the chart if they don't want it there.
  await row.locator('[data-field="notes"]').click();
  await section.getByRole('button', { name: /^Inspect Backbeat/ }).click();
  await section.getByRole('button', { name: /^Remove Backbeat/ }).click();
  await button(section, 'Save').click();
  await expect(placed).toHaveCount(0);
});

test('closing a new chart score without pressing Insert asks Keep or Discard, with timed permanent delete', async ({
  page,
}) => {
  const id = await importLibrary(page, { withLinked: false });
  await page.goto(`/charts/${id}/edit`);
  await page.locator('.timeline-row').first().locator('[data-field="notes"]').click();
  const section = page.getByRole('dialog').filter({ has: page.getByLabel('Section notes') });

  // 1) Close without Insert -> Discard -> Undo restores it inside the open section form.
  await section.getByRole('button', { name: /^Score .*Add score/ }).click();
  await editorOf(page).getByLabel('Sheet name').fill('First take');
  await button(editorOf(page), 'Snare').click();
  await button(editorOf(page), 'Close sheet music').click();
  const keepPrompt = sheet(page, 'Keep this score?');
  await expect(keepPrompt).toBeVisible();
  await button(keepPrompt, 'Discard').click();
  await expect(editorOf(page)).toHaveCount(0);
  await expect(section.getByRole('button', { name: /^Edit First take/ })).toHaveCount(0);
  // During the undo period the score is held in deleted, NOT permanently deleted yet.
  await expect.poll(() => libraryOnDisk(page)).toEqual({ scores: [], deleted: 1 });

  await expect(section.getByText('Score discarded')).toBeVisible();
  await button(section, 'Undo').click();
  await expect(section.getByRole('button', { name: /^Edit First take/ })).toBeVisible();
  await expect
    .poll(() => libraryOnDisk(page))
    .toEqual({
      scores: [{ name: 'First take', hits: 1 }],
      deleted: 0,
    });

  // 2) Discard a second score and end the undo period -> permanently deleted (not in Recently deleted).
  await section.getByRole('button', { name: /^Bar 2,/ }).click();
  await section.getByRole('button', { name: /^Score .*Add score/ }).click();
  await button(page, 'Write score').click();
  await editorOf(page).getByLabel('Sheet name').fill('Second take');
  await button(editorOf(page), 'Kick').click();
  await button(editorOf(page), 'Close sheet music').click();
  await button(keepPrompt, 'Discard').click();
  await expect
    .poll(() => libraryOnDisk(page))
    .toEqual({
      scores: [{ name: 'First take', hits: 1 }],
      deleted: 1,
    });
  await button(section, 'Dismiss').click();
  await expect
    .poll(() => libraryOnDisk(page))
    .toEqual({
      scores: [{ name: 'First take', hits: 1 }],
      deleted: 0,
    });

  // 3) Close without Insert -> Keep keeps it in the chart and Sheet Music.
  await section.getByRole('button', { name: /^Bar 3,/ }).click();
  await section.getByRole('button', { name: /^Score .*Add score/ }).click();
  await button(page, 'Write score').click();
  await editorOf(page).getByLabel('Sheet name').fill('Third take');
  await button(editorOf(page), 'Hi-hat').click();
  await button(editorOf(page), 'Close sheet music').click();
  await button(keepPrompt, 'Keep').click();
  await expect(section.getByRole('button', { name: /^Edit Third take/ })).toBeVisible();
  await button(section, 'Cancel').click();
  await expect(page.getByRole('button', { name: /^Preview Third take/ })).toBeVisible();
});

test('a new score in Sheet Music autosaves in its folder, and Discard permanently deletes on undo expiry', async ({
  page,
}) => {
  await importLibrary(page, { folder: 'Warm-ups' });
  await page.goto('/sheet-music');
  const folder = button(page.getByRole('group', { name: 'Score folders' }), 'Warm-ups');
  await folder.click();
  await button(page, 'New score').first().click();
  await button(editorOf(page), 'Snare').click();
  // Reloading mid-write keeps the autosaved score in its folder with no recovery banner.
  await page.reload();
  await expect(page.getByRole('alert').filter({ hasText: 'not saved' })).toHaveCount(0);
  await folder.click();
  await expect(page.getByRole('button', { name: /^1-bar 4\/4 groove \d/ }).first()).toBeVisible();

  // Closing a new score without Save asks Keep or Discard; dismissing the Undo toast deletes it forever.
  await button(page, 'New score').first().click();
  await editorOf(page).getByLabel('Sheet name').fill('Throwaway');
  await button(editorOf(page), 'Kick').click();
  await button(editorOf(page), 'Close sheet music').click();
  await button(sheet(page, 'Keep this score?'), 'Discard').click();
  await expect(page.getByRole('status').filter({ hasText: 'Score discarded' })).toBeVisible();
  await expect.poll(async () => (await libraryOnDisk(page)).deleted).toBe(1);
  await button(page, 'Dismiss notification').click();
  await expect.poll(async () => (await libraryOnDisk(page)).deleted).toBe(0);
});

test('an already-inserted single-placement score autosaves without a discard prompt', async ({
  page,
}) => {
  const singleId = await importLibrary(page, { withLinked: true, secondPlacement: false });
  await page.goto(`/charts/${singleId}/edit`);
  await page.getByRole('button', { name: /^Preview Pocket/ }).click();
  await button(sheet(page, 'Pocket'), 'Edit').click();
  await button(editorOf(page), 'Snare').click();
  await button(editorOf(page), 'Close sheet music').click();
  await expect(editorOf(page)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect
    .poll(() => libraryOnDisk(page))
    .toEqual({
      scores: [{ name: 'Pocket', hits: 2 }],
      deleted: 0,
    });
});

test('a linked score never prompts to discard, prompts about linked places on close, and saves a copy on tab close', async ({
  page,
}) => {
  const linkedId = await importLibrary(page, { withLinked: true, secondPlacement: true });
  await page.goto(`/charts/${linkedId}/edit`);
  await page
    .getByRole('button', { name: /^Preview Pocket/ })
    .first()
    .click();
  await button(sheet(page, 'Pocket'), 'Edit').click();
  await button(editorOf(page), 'Snare').click();
  await button(editorOf(page), 'Close sheet music').click();
  const linkedPrompt = sheet(page, 'Update linked score?');
  await expect(linkedPrompt).toBeVisible();
  await seeWhatIsThere(page);
  await button(linkedPrompt, 'Update linked').click();
  await expect
    .poll(() => libraryOnDisk(page))
    .toEqual({
      scores: [{ name: 'Pocket', hits: 2 }],
      deleted: 0,
    });

  // Closing the tab while editing a linked score saves a detached copy safely without overwriting the other placement.
  await page
    .getByRole('button', { name: /^Preview Pocket/ })
    .first()
    .click();
  await button(sheet(page, 'Pocket'), 'Edit').click();
  await editorOf(page).getByLabel('Sheet name').fill('Solo take');
  await button(editorOf(page), 'Hi-hat').click();
  await page.reload();
  await expect(page.getByRole('alert').filter({ hasText: 'not saved' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Preview Solo take/ })).toHaveCount(1);
  await expect(page.getByRole('button', { name: /^Preview Pocket/ })).toHaveCount(1);
  await expect.poll(async () => (await libraryOnDisk(page)).scores.length).toBe(2);
  // The detached copy must not still carry the original score's sourceId.
  await expect
    .poll(
      async () => (await chartPlacementsOnDisk(page)).find((p) => p.name === 'Solo take')?.sourceId,
    )
    .toBeUndefined();
  await expect
    .poll(async () =>
      Boolean((await chartPlacementsOnDisk(page)).find((p) => p.name === 'Pocket')?.sourceId),
    )
    .toBe(true);
});

test('reverting a backgrounded linked edit cleans up the shadow copy and preserves the link', async ({
  page,
}) => {
  const linkedId = await importLibrary(page, { withLinked: true, secondPlacement: true });
  await page.goto(`/charts/${linkedId}/edit`);
  await page
    .getByRole('button', { name: /^Preview Pocket/ })
    .first()
    .click();
  await button(sheet(page, 'Pocket'), 'Edit').click();
  await button(editorOf(page), 'Snare').click();
  await hideTab(page);
  await expect.poll(async () => (await libraryOnDisk(page)).scores.length).toBe(2);
  await showTab(page);
  await button(editorOf(page), 'Undo hit or change').click();
  await button(editorOf(page), 'Close sheet music').click();
  await expect(editorOf(page)).toHaveCount(0);
  await expect
    .poll(() => libraryOnDisk(page))
    .toEqual({ scores: [{ name: 'Pocket', hits: 1 }], deleted: 0 });
  await expect
    .poll(async () => (await chartPlacementsOnDisk(page)).every((p) => Boolean(p.sourceId)))
    .toBe(true);

  // R1: navigating Back on a reverted backgrounded linked edit also cleans up the shadow copy.
  await page
    .getByRole('button', { name: /^Preview Pocket/ })
    .first()
    .click();
  await button(sheet(page, 'Pocket'), 'Edit').click();
  await button(editorOf(page), 'Snare').click();
  await hideTab(page);
  await expect.poll(async () => (await libraryOnDisk(page)).scores.length).toBe(2);
  await showTab(page);
  await button(editorOf(page), 'Undo hit or change').click();
  await page.goBack();
  await expect
    .poll(() => libraryOnDisk(page))
    .toEqual({ scores: [{ name: 'Pocket', hits: 1 }], deleted: 0 });
  await expect
    .poll(async () => (await chartPlacementsOnDisk(page)).every((p) => Boolean(p.sourceId)))
    .toBe(true);
});

test('adding a score to a new lyric cue keeps a later caption and preserves explicit placement as a score grows', async ({
  page,
}) => {
  const id = await importLibrary(page, { withLinked: false });
  await page.goto(`/charts/${id}/edit`);

  // Growing the score keeps the placement chosen on the strip.
  await page.locator('.timeline-row').first().locator('[data-field="notes"]').click();
  const section = page.getByRole('dialog').filter({ has: page.getByLabel('Section notes') });
  await section.getByRole('button', { name: /^Score .*Add score/ }).click();
  await editorOf(page).getByLabel('Sheet name').fill('Odd phrase');
  await button(editorOf(page), 'Snare').click();
  await expect
    .poll(async () => (await chartPlacementsOnDisk(page))[0]?.playsFrom)
    .toEqual({
      bar: 1,
      loop: false,
    });
  await button(editorOf(page), 'Duplicate bar').click();
  await button(editorOf(page), 'Duplicate bar').click();
  await button(editorOf(page), 'Insert + Save to Sheet Music').click();
  await expect
    .poll(async () => (await chartPlacementsOnDisk(page))[0]?.playsFrom)
    .toEqual({ bar: 1, loop: false });
  await button(section, 'Cancel').click();

  // New lyric cue: insert a score first, then type a caption and save.
  await switchSheetView(page, 'Lyrics');
  await button(page, 'Edit cues').click();
  await page.getByRole('button', { name: /^Add cue to line 1:/ }).click();
  const cue = sheet(page, 'Add lyric cue');
  await button(cue, 'Add sheet music').click();
  await editorOf(page).getByLabel('Sheet name').fill('Fill');
  await button(editorOf(page), 'Snare').click();
  await button(editorOf(page), 'Insert + Save to Sheet Music').click();
  await expect(editorOf(page)).toHaveCount(0);
  await seeWhatIsThere(page);
  await cue.getByLabel('Cue note').fill('Rim click');
  await button(cue, 'Add cue').click();
  await expect(page.getByText('Rim click', { exact: true })).toBeVisible();
  await expect(page.getByText('Kept the cue caption from another tab')).toHaveCount(0);
});

test('emptying, undoing and backgrounding edge cases never lose edits or leave stray copies', async ({
  page,
}) => {
  // N1: clearing an existing score, backgrounding, undoing back to an edit, and reloading keeps the edit.
  const id = await importLibrary(page, { withLinked: true, secondPlacement: false });
  await page.goto(`/charts/${id}/edit`);
  await page.getByRole('button', { name: /^Preview Pocket/ }).click();
  await button(sheet(page, 'Pocket'), 'Edit').click();
  await button(editorOf(page), 'Snare').click();
  await expect.poll(async () => (await libraryOnDisk(page)).scores[0]?.hits).toBe(2);
  await button(editorOf(page), 'Kick').click();
  await button(editorOf(page), 'Snare').click();
  await hideTab(page);
  await expect.poll(async () => (await libraryOnDisk(page)).scores[0]?.hits).toBe(1);
  await showTab(page);
  await button(editorOf(page), 'Undo hit or change').click();
  await button(editorOf(page), 'Undo hit or change').click();
  await page.reload();
  await expect.poll(async () => (await libraryOnDisk(page)).scores[0]?.hits).toBe(2);

  // N4: editing an unlinked chart score and undoing back to original leaves no duplicate in Sheet Music.
  await page.getByRole('button', { name: /^Preview Pocket/ }).click();
  await sheet(page, 'Pocket').getByRole('button', { name: 'Make a copy · Pocket' }).click();
  await page.getByRole('button', { name: /^Preview Pocket/ }).click();
  await button(sheet(page, 'Pocket'), 'Edit').click();
  await button(editorOf(page), 'Hi-hat').click();
  await expect.poll(async () => (await libraryOnDisk(page)).scores.length).toBe(2);
  await button(editorOf(page), 'Undo hit or change').click();
  await button(editorOf(page), 'Close sheet music').click();
  await expect.poll(async () => (await libraryOnDisk(page)).scores.length).toBe(1);

  // N5: pressing Back on an emptied new score deletes the empty autosaved score.
  await page.goto('/sheet-music');
  await button(page, 'New score').first().click();
  await button(editorOf(page), 'Snare').click();
  await expect.poll(async () => (await libraryOnDisk(page)).scores.length).toBe(2);
  await button(editorOf(page), 'Undo hit or change').click();
  await page.goBack();
  await expect.poll(async () => (await libraryOnDisk(page)).scores.length).toBe(1);
});

test('backgrounding a linked edit before choosing Make a copy still supports Ctrl+Z Undo', async ({
  page,
}) => {
  const linkedId = await importLibrary(page, { withLinked: true, secondPlacement: true });
  await page.goto(`/charts/${linkedId}/edit`);
  await page
    .getByRole('button', { name: /^Preview Pocket/ })
    .first()
    .click();
  await button(sheet(page, 'Pocket'), 'Edit').click();
  await editorOf(page).getByLabel('Sheet name').fill('Detached');
  await button(editorOf(page), 'Snare').click();
  await hideTab(page);
  await expect.poll(async () => (await libraryOnDisk(page)).scores.length).toBe(2);
  await showTab(page);
  await button(editorOf(page), 'Done').click();
  const linkedPrompt = sheet(page, 'Update linked score?');
  await expect(linkedPrompt).toBeVisible();
  await seeWhatIsThere(page);
  await button(linkedPrompt, 'Make a copy').click();
  await expect(page.getByRole('button', { name: /^Preview Detached/ })).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('button', { name: /^Preview Pocket/ })).toHaveCount(2);
  await expect
    .poll(async () => (await chartPlacementsOnDisk(page)).every((p) => Boolean(p.sourceId)))
    .toBe(true);

  // R5: Make a copy in the section form, edit, undo, Done, then Cancel keeps the stored link.
  await page.locator('.timeline-row').first().locator('[data-field="notes"]').click();
  const section = page.getByRole('dialog').filter({ has: page.getByLabel('Section notes') });
  await section.getByRole('button', { name: 'Make a copy · Pocket' }).click();
  await section.getByRole('button', { name: /^Edit Pocket/ }).click();
  await button(editorOf(page), 'Snare').click();
  await expect.poll(async () => (await libraryOnDisk(page)).scores.length).toBe(2);
  await button(editorOf(page), 'Undo hit or change').click();
  await button(editorOf(page), 'Done').click();
  await expect(editorOf(page)).toHaveCount(0);
  await seeWhatIsThere(page);
  await button(section, 'Cancel').click();
  await button(sheet(page, 'Discard changes?'), 'Discard').click();
  await expect
    .poll(async () => (await chartPlacementsOnDisk(page)).every((p) => Boolean(p.sourceId)))
    .toBe(true);

  // R6: editing a linked score → Make a copy → editing again before Save never triggers a false conflict.
  await page.locator('.timeline-row').first().locator('[data-field="notes"]').click();
  await section.getByRole('button', { name: /^Edit Pocket/ }).click();
  await button(editorOf(page), 'Snare').click();
  await button(editorOf(page), 'Done').click();
  await expect(linkedPrompt).toBeVisible();
  await seeWhatIsThere(page);
  await button(linkedPrompt, 'Make a copy').click();
  await expect
    .poll(async () => (await libraryOnDisk(page)).scores.filter((s) => s.name === 'Pocket').length)
    .toBe(2);
  await seeWhatIsThere(page);
  await section.getByRole('button', { name: /^Edit Pocket/ }).click();
  await button(editorOf(page), 'Hi-hat').click();
  await button(editorOf(page), 'Done').click();
  await expect(section.getByText(/Score changed elsewhere/)).toHaveCount(0);
  await expect
    .poll(async () =>
      (await libraryOnDisk(page)).scores
        .filter((s) => s.name === 'Pocket')
        .map((s) => s.hits)
        .sort(),
    )
    .toEqual([1, 3]);
});

test('undoing an unlinked edit never overwrites another tab and discard Undo pauses on Timing', async ({
  context,
  page,
}) => {
  // R2: reverting an unlinked score edit in the section form leaves another tab's newer edit intact.
  const id = await importLibrary(page, { withLinked: true, secondPlacement: false });
  await page.goto(`/charts/${id}/edit`);
  await page.getByRole('button', { name: /^Preview Pocket/ }).click();
  await sheet(page, 'Pocket').getByRole('button', { name: 'Make a copy · Pocket' }).click();
  await saved(page);

  await page.locator('.timeline-row').first().locator('[data-field="notes"]').click();
  const section = page.getByRole('dialog').filter({ has: page.getByLabel('Section notes') });
  await section.getByRole('button', { name: /^Edit Pocket/ }).click();
  await button(editorOf(page), 'Snare').click();
  await expect.poll(async () => (await libraryOnDisk(page)).scores.length).toBe(2);

  const tabB = await context.newPage();
  await tabB.goto(`/charts/${id}/edit`);
  await tabB.getByRole('button', { name: /^Preview Pocket/ }).click();
  await button(sheet(tabB, 'Pocket'), 'Edit').click();
  await editorOf(tabB).getByLabel('Sheet name').fill('Other tab');
  await button(editorOf(tabB), 'Hi-hat').click();
  await button(editorOf(tabB), 'Done').click();
  await saved(tabB);
  await tabB.close();

  await button(editorOf(page), 'Undo hit or change').click();
  await button(editorOf(page), 'Done').click();
  await expect.poll(async () => (await chartPlacementsOnDisk(page))[0]?.name).toBe('Other tab');

  // UI-9: Discard Undo timer stays paused while viewing Timing in the section sheet.
  await button(section, 'Cancel').click();
  await page.locator('.timeline-row').first().locator('[data-field="notes"]').click();
  await section.getByRole('button', { name: /^Score .*Add score/ }).click();
  await button(page, 'Write score').click();
  await editorOf(page).getByLabel('Sheet name').fill('Paused discard');
  await button(editorOf(page), 'Snare').click();
  await button(editorOf(page), 'Close sheet music').click();
  await button(sheet(page, 'Keep this score?'), 'Discard').click();
  await expect(section.getByRole('status').filter({ hasText: 'Score discarded' })).toBeVisible();
  await section.getByRole('button', { name: /^Vocal entry/ }).click();
  await expect(sheet(page, 'Verse 1 · Vocal entry')).toBeVisible();
  await page.waitForTimeout(8500);
  await button(sheet(page, 'Verse 1 · Vocal entry'), 'Done').click();
  await expect(section.getByRole('status').filter({ hasText: 'Score discarded' })).toBeVisible();
  await button(section, 'Undo').click();
  await expect(section.getByRole('button', { name: /^Edit Paused discard/ })).toBeVisible();
});

test('deleting a section keeps its own Undo toast and landscape Discard scrolls the strip into view', async ({
  page,
}) => {
  // UI-11: on phone landscape, discarding a score below the fold scrolls the Undo strip into view.
  await page.setViewportSize({ width: 667, height: 375 });
  const id = await importLibrary(page, { withLinked: false });
  await page.goto(`/charts/${id}/edit`);
  await page.locator('.timeline-row').first().locator('[data-field="notes"]').click();
  const section = page.getByRole('dialog').filter({ has: page.getByLabel('Section notes') });
  const addBtn = section.getByRole('button', { name: /^Score .*Add score/ });
  await addBtn.evaluate((el) => {
    const body = el.closest<HTMLElement>('.pill-sheet-body');
    if (body && el instanceof HTMLElement)
      body.scrollTop = Math.max(0, el.offsetTop - body.clientHeight + el.offsetHeight + 8);
  });
  await addBtn.click();
  await editorOf(page).getByLabel('Sheet name').fill('Landscape');
  await button(editorOf(page), 'Snare').click();
  await button(editorOf(page), 'Close sheet music').click();
  await button(sheet(page, 'Keep this score?'), 'Discard').click();
  const strip = section.getByRole('status').filter({ hasText: 'Score discarded' });
  await expect(strip).toBeVisible();
  await expect
    .poll(async () =>
      strip.evaluate((el) => {
        const body = el.closest<HTMLElement>('.pill-sheet-body');
        if (!body) return false;
        const b = body.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        return r.top >= b.top - 1 && r.bottom <= b.bottom + 1;
      }),
    )
    .toBe(true);

  // UI-10: deleting the section while a discard is pending lets the section's Undo toast win.
  await section.getByRole('button', { name: /^Arrange/ }).click();
  const arrangeSheet = sheet(page, 'Verse 1 · Arrange');
  await expect(arrangeSheet).toBeVisible();
  await seeWhatIsThere(page);
  await arrangeSheet.getByRole('button', { name: /^Delete section/ }).click();
  const toast = page.getByRole('status').filter({ hasText: 'Deleted Verse 1' });
  await expect(toast).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Score discarded' })).toHaveCount(0);
  await expect.poll(async () => (await libraryOnDisk(page)).deleted).toBe(1);
  await button(toast, 'Undo').click();
  await expect(page.locator('.timeline-row')).toHaveCount(8);
});
