import { expect, test, type Locator, type Page } from '@playwright/test';
import { createDemo } from '../src/lib/demo';
import { linkedMusicCopy, newDrumSheet, type DrumSheet } from '../src/lib/drums';
import { buildLocalBackup } from '../src/lib/library-store';
import { emptyLibrary, type Library } from '../src/lib/model-core';
import { seeWhatIsThere } from './pill-helpers';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });
const sheet = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
const openSheets = (page: Page) => page.locator('dialog.pill-sheet[open]');
const editorOf = (page: Page) => sheet(page, 'Write sheet music');
const offerOf = (page: Page) => sheet(page, 'Restore unsaved changes?');
const noticeOf = (page: Page) =>
  page.getByRole('alert').filter({ hasText: 'A score you were writing was not saved.' });

async function saved(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeAttached();
}

function groove(name: string): DrumSheet {
  const score = newDrumSheet('4/4');
  score.name = name;
  score.bars[0][0].hits.push({ tick: 0, drum: 'kick' });
  return score;
}

/** A chart whose first section plays a score that is also in Sheet Music. */
async function importLibrary(page: Page, folder?: string) {
  const score = groove('Pocket');
  if (folder) score.folder = folder;
  const { song, chart } = createDemo();
  chart.view = 'chart';
  chart.content.sections[0].sheets = [linkedMusicCopy(score)];
  const backup = buildLocalBackup({
    ...emptyLibrary(),
    songs: [song],
    charts: [chart],
    sheetMusic: [score],
  });
  // Leaving with a score open asks first. The person means it, or the phone does not ask.
  page.on('dialog', (dialog) => dialog.accept());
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

const scoresOnDisk = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ name?: string; hits: number }[]>((resolve) => {
        const open = indexedDB.open('drumcharter');
        open.onsuccess = () => {
          const get = open.result.transaction('library').objectStore('library').get('root');
          get.onsuccess = () => {
            open.result.close();
            resolve(
              ((get.result as Library).sheetMusic ?? []).map(({ name, bars }) => ({
                name,
                hits: bars.flat().flatMap((beat) => beat.hits).length,
              })),
            );
          };
        };
      }),
  );

/** Put a page's app in the background, where it keeps what is being written. */
const toBackground = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  });

const namesKept = (page: Page) =>
  page.evaluate(() =>
    Object.entries(localStorage)
      .filter(([key]) => key.includes('score-draft'))
      .map(([, text]) => (JSON.parse(text) as { sheet: { name?: string } }).sheet.name),
  );

const openScore = (page: Page, name: string) =>
  page
    .getByRole('button', { name: new RegExp(`^${name} \\d`) })
    .first()
    .click();

/** Open Pocket from Sheet Music and add a snare, without saving. */
async function changePocket(page: Page) {
  await page.goto('/sheet-music');
  await openScore(page, 'Pocket');
  await button(sheet(page, 'Pocket'), 'Edit').click();
  await button(editorOf(page), 'Snare').click();
  await expect(button(editorOf(page), 'Snare')).toHaveAttribute('aria-pressed', 'true');
}

test('changes to a score are offered when it is next opened, and go back over it', async ({
  page,
}) => {
  await importLibrary(page);
  await changePocket(page);
  await page.goto('/sheet-music');
  await expect(page.getByRole('heading', { name: 'Sheet Music', exact: true })).toBeVisible();
  await expect(noticeOf(page)).toHaveCount(0);

  // Put off, the changes stay, and the score opens as it was saved.
  await openScore(page, 'Pocket');
  await expect(offerOf(page)).toContainText('closed just now');
  await button(offerOf(page), 'Not now').click();
  await seeWhatIsThere(page);
  await sheet(page, 'Pocket').locator('.pill-sheet-dismiss').click();

  await openScore(page, 'Pocket');
  await button(offerOf(page), 'Restore').click();
  await seeWhatIsThere(page);
  await expect(button(editorOf(page), 'Snare')).toHaveAttribute('aria-pressed', 'true');
  // Closed again before saving, they are still there.
  await page.reload();
  await openScore(page, 'Pocket');
  await button(offerOf(page), 'Restore').click();
  await seeWhatIsThere(page);
  await button(editorOf(page), 'Save').click();
  // It is linked, so saving asks as it always does. Closing on that question loses nothing.
  const prompt = page.getByRole('dialog', { name: /^Update linked/ });
  await expect(prompt).toBeVisible();
  await page.reload();
  await openScore(page, 'Pocket');
  await button(offerOf(page), 'Restore').click();
  await seeWhatIsThere(page);
  await button(editorOf(page), 'Save').click();
  await seeWhatIsThere(page);
  await button(prompt, 'Update linked').click();
  await expect.poll(() => scoresOnDisk(page)).toEqual([{ name: 'Pocket', hits: 2 }]);

  await page.reload();
  await openScore(page, 'Pocket');
  await expect(sheet(page, 'Pocket')).toBeVisible();
  await expect(offerOf(page)).toHaveCount(0);
});

test('changes are let go when discarded, in the editor or later', async ({ page }) => {
  await importLibrary(page);
  await changePocket(page);
  // The app goes to the background and comes back, then the changes are discarded.
  await toBackground(page);
  const kept = () => page.evaluate(() => Object.keys(localStorage).join().includes('score-draft'));
  expect(await kept()).toBe(true);
  await button(editorOf(page), 'Cancel sheet music').click();
  await button(sheet(page, 'Discard changes?'), 'Discard').click();
  await expect(editorOf(page)).toHaveCount(0);
  expect(await kept()).toBe(false);

  await changePocket(page);
  await page.reload();
  await openScore(page, 'Pocket');
  await button(offerOf(page), 'Discard').click();
  await button(sheet(page, 'Discard these changes?'), 'Cancel').click();
  await button(offerOf(page), 'Discard').click();
  await button(sheet(page, 'Discard these changes?'), 'Discard').click();
  await expect(sheet(page, 'Pocket')).toBeVisible();
  expect(await kept()).toBe(false);
  expect(await scoresOnDisk(page)).toEqual([{ name: 'Pocket', hits: 1 }]);
});

test('changes never replace a score that has moved on since', async ({ page, context }) => {
  await importLibrary(page);
  await changePocket(page);
  await page.goto('/songs');
  const other = await context.newPage();
  await other.goto('/sheet-music');
  await openScore(other, 'Pocket');
  await button(offerOf(other), 'Not now').click();
  await button(sheet(other, 'Pocket'), 'Edit').click();
  await editorOf(other).getByLabel('Sheet name').fill('Pocket two');
  await seeWhatIsThere(other);
  await button(editorOf(other), 'Save').click();
  await seeWhatIsThere(other);
  await other
    .getByRole('dialog', { name: /^Update linked/ })
    .getByRole('button', { name: 'Update linked', exact: true })
    .click();
  await expect.poll(() => scoresOnDisk(other)).toEqual([{ name: 'Pocket two', hits: 1 }]);
  await other.close();

  await page.goto('/sheet-music');
  await openScore(page, 'Pocket two');
  await expect(offerOf(page)).toContainText('changed since');
  await button(offerOf(page), 'Restore as a copy').click();
  await seeWhatIsThere(page);
  await button(editorOf(page), 'Save').click();
  await expect
    .poll(() => scoresOnDisk(page))
    .toEqual([
      { name: 'Pocket', hits: 2 },
      { name: 'Pocket two', hits: 1 },
    ]);
});

test('a score placed in a section keeps its changes, whether or not its form was saved', async ({
  page,
}) => {
  const id = await importLibrary(page);
  const chart = `/charts/${id}/edit`;
  const openSection = async () => {
    await page.goto(chart);
    await page.locator('.timeline-row').first().locator('[data-field="notes"]').click();
    return page.getByRole('dialog').filter({ has: page.getByLabel('Section notes') });
  };
  let section = await openSection();
  await section.getByRole('button', { name: /^Edit Pocket/ }).click();
  await button(editorOf(page), 'Snare').click();
  section = await openSection();
  await section.getByRole('button', { name: /^Edit Pocket/ }).click();
  await button(offerOf(page), 'Restore').click();
  await seeWhatIsThere(page);
  await expect(button(editorOf(page), 'Snare')).toHaveAttribute('aria-pressed', 'true');
  await button(editorOf(page), 'Save').click();
  await expect.poll(() => scoresOnDisk(page)).toEqual([{ name: 'Pocket', hits: 2 }]);

  // Written here and inserted, then changed, with the section itself never saved.
  await button(section, 'Add sheet music').click();
  await editorOf(page).getByLabel('Sheet name').fill('Fill');
  await button(editorOf(page), 'Snare').click();
  await button(editorOf(page), 'Insert + Save to Sheet Music').click();
  await section.getByRole('button', { name: /^Edit Fill/ }).click();
  await button(editorOf(page), 'Hi-hat').click();
  await expect.poll(async () => (await scoresOnDisk(page)).length).toBe(2);
  await page.goto('/sheet-music');
  await openScore(page, 'Fill');
  await button(offerOf(page), 'Restore').click();
  await seeWhatIsThere(page);
  await button(editorOf(page), 'Save').click();
  await expect.poll(async () => (await scoresOnDisk(page))[0]).toEqual({ name: 'Fill', hits: 2 });
});

test('a new score waits on the next page, out of the way of anyone playing', async ({ page }) => {
  const id = await importLibrary(page);
  await page.goto('/sheet-music');
  await button(page, 'New score').first().click();
  await editorOf(page).getByLabel('Sheet name').fill('Shuffle');
  await button(editorOf(page), 'Snare').click();
  const notice = noticeOf(page);
  // The app goes while the draft is playing full screen, which had not let go of it.
  await button(editorOf(page), 'Play full screen').click();
  await expect(sheet(page, 'Shuffle')).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(/\/play$/);
  await expect(sheet(page, 'Score not found')).toBeVisible();
  await expect(notice).toBeHidden();
  await button(sheet(page, 'Score not found'), 'Go back').click();
  await expect(notice).toBeVisible();

  await page.goto(`/charts/${id}/play/chart`);
  await expect(page.locator('.timeline-row').first()).toBeVisible();
  await expect(notice).toBeHidden();
  await page.goto(`/charts/${id}/edit`);
  await expect(notice).toContainText('Shuffle');
  await button(page, 'Focus view').click();
  await expect(notice).toBeHidden();
  await button(page, 'Exit focus view').click();
  await expect(notice).toBeVisible();

  // Later is for this visit only.
  await button(notice, 'Later').click();
  await expect(notice).toHaveCount(0);
  await page.goto('/songs');
  await button(notice, 'Continue writing').click();
  await expect(editorOf(page).getByLabel('Sheet name')).toHaveValue('Shuffle');
  await expect(button(editorOf(page), 'Snare')).toHaveAttribute('aria-pressed', 'true');
  await button(editorOf(page), 'Save').click();
  await expect(notice).toHaveCount(0);
  await expect
    .poll(async () => (await scoresOnDisk(page))[0])
    .toEqual({ name: 'Shuffle', hits: 1 });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Songs', exact: true })).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test('a new score comes back to its folder, named only if it was', async ({ page }) => {
  await importLibrary(page, 'Warm-ups');
  await page.goto('/sheet-music');
  const folder = button(page.getByRole('group', { name: 'Score folders' }), 'Warm-ups');
  await folder.click();
  await button(page, 'New score').first().click();
  await button(editorOf(page), 'Snare').click();
  await page.goto('/songs');
  await expect(noticeOf(page)).toContainText('1-bar 4/4 groove');
  await button(noticeOf(page), 'Continue writing').click();
  // The name it would get now is not one that was typed: it still follows the music.
  await expect(editorOf(page).getByLabel('Sheet name')).toHaveValue('');
  await button(editorOf(page), 'Duplicate bar').click();
  await button(editorOf(page), 'Save').click();
  await expect
    .poll(async () => (await scoresOnDisk(page))[0])
    .toEqual({ name: '2-bar 4/4 groove', hits: 2 });
  await page.goto('/sheet-music');
  await folder.click();
  await expect(page.getByRole('button', { name: /^2-bar 4\/4 groove \d/ }).first()).toBeVisible();
});

test('one tab at a time carries on with a score, or discards it', async ({ page, context }) => {
  await importLibrary(page);
  await page.goto('/sheet-music');
  await button(page, 'New score').first().click();
  await editorOf(page).getByLabel('Sheet name').fill('Shuffle');
  await button(editorOf(page), 'Snare').click();
  await page.goto('/songs');
  const other = await context.newPage();
  await other.goto('/songs');
  await expect(noticeOf(other)).toContainText('Shuffle');
  await expect(noticeOf(page)).toContainText('Shuffle');

  await button(noticeOf(page), 'Continue writing').click();
  await expect(editorOf(page)).toBeVisible();
  const kept = () => other.evaluate(() => Object.keys(localStorage).join().includes('score-draft'));
  for (const answer of ['Discard', 'Continue writing']) {
    await button(noticeOf(other), answer).click();
    await expect(other.getByText('This score is open in another tab')).toBeVisible();
    await expect(noticeOf(other)).toHaveCount(0);
    await expect(openSheets(other)).toHaveCount(0);
    expect(await kept()).toBe(true);
    if (answer === 'Discard') {
      // A page opened afresh does not offer it either, until the other tab lets it go.
      await page.goto('/songs');
      await expect(noticeOf(other)).toBeVisible();
      await button(noticeOf(page), 'Continue writing').click();
      await expect(editorOf(page)).toBeVisible();
    }
  }
  await button(editorOf(page), 'Save').click();
  await expect
    .poll(async () => (await scoresOnDisk(page)).map(({ name }) => name))
    .toEqual(['Shuffle', 'Pocket']);
  await expect(noticeOf(other)).toHaveCount(0);

  // The same goes for changes to a score that both tabs offer as it opens.
  await changePocket(page);
  for (const tab of [page, other]) {
    await tab.goto('/sheet-music');
    await openScore(tab, 'Pocket');
    await expect(offerOf(tab)).toBeVisible();
    await seeWhatIsThere(tab);
  }
  await button(offerOf(page), 'Restore').click();
  await expect(editorOf(page)).toBeVisible();
  await button(offerOf(other), 'Restore').click();
  const taken = sheet(other, 'Nothing was changed');
  await expect(taken).toContainText('This score is open in another tab');
  await button(taken, 'Open saved score').click();
  await expect(sheet(other, 'Pocket')).toBeVisible();
  expect(await kept()).toBe(true);
});

test('discarding a new score takes that one, whatever another tab leaves meanwhile', async ({
  page,
  context,
}) => {
  await importLibrary(page);
  const begin = async (tab: Page, name: string) => {
    await tab.goto('/sheet-music');
    await button(tab, 'New score').first().click();
    await editorOf(tab).getByLabel('Sheet name').fill(name);
    await button(editorOf(tab), 'Snare').click();
  };
  await begin(page, 'Alpha');
  const other = await context.newPage();
  other.on('dialog', (dialog) => dialog.accept());
  await begin(other, 'Charlie');
  await toBackground(other);
  await page.goto('/songs');
  await button(noticeOf(page), 'Discard').click();
  const question = sheet(page, 'Discard this score?');
  await expect(question).toContainText('Alpha');
  await other.goto('/manifest.webmanifest');
  await expect(noticeOf(page)).toContainText('Charlie');
  await expect(question).toContainText('Alpha');
  await button(question, 'Discard').click();
  await expect.poll(() => namesKept(page)).toEqual(['Charlie']);
  await page.reload();
  await expect(noticeOf(page)).toContainText('Charlie');
});

test('an offer is honoured though another tab has left newer changes, and those come next', async ({
  page,
  context,
}) => {
  await importLibrary(page);
  await page.goto('/sheet-music');
  await openScore(page, 'Pocket');
  await button(sheet(page, 'Pocket'), 'Edit').click();
  await editorOf(page).getByLabel('Sheet name').fill('First');
  await page.goto('/sheet-music');
  await openScore(page, 'Pocket');
  await expect(offerOf(page)).toContainText('First');

  const other = await context.newPage();
  other.on('dialog', (dialog) => dialog.accept());
  await other.goto('/sheet-music');
  await openScore(other, 'Pocket');
  await button(offerOf(other), 'Not now').click();
  await button(sheet(other, 'Pocket'), 'Edit').click();
  await editorOf(other).getByLabel('Sheet name').fill('Second');
  await other.goto('/sheet-music');
  await openScore(other, 'Pocket');
  await expect(offerOf(other)).toContainText('Second');
  await seeWhatIsThere(other);
  await button(offerOf(other), 'Not now').click();

  await button(offerOf(page), 'Restore').click();
  await expect(editorOf(page).getByLabel('Sheet name')).toHaveValue('First');
  await seeWhatIsThere(page);
  await button(editorOf(page), 'Cancel sheet music').click();
  await button(sheet(page, 'Discard changes?'), 'Discard').click();
  await expect(editorOf(page)).toHaveCount(0);
  expect(await namesKept(page)).toEqual(['Second']);
  await openScore(page, 'Pocket');
  await expect(offerOf(page)).toContainText('Second');
});

test('deleting the library deletes what was kept with it, and says so', async ({ page }) => {
  await importLibrary(page);
  await page.goto('/settings/backup');
  const open = button(page, 'Delete local library');
  const confirm = sheet(page, 'Delete local library?');
  await open.click();
  await expect(confirm).not.toContainText('unsaved');
  await button(confirm, 'Cancel').click();

  await page.goto('/sheet-music');
  await button(page, 'New score').first().click();
  await button(editorOf(page), 'Snare').click();
  await page.goto('/settings/backup');
  await page.evaluate(() => localStorage.setItem('drumcharter:timing-dismissed:v1:x', '{}'));
  await page.evaluate(() => localStorage.setItem('drumcharter:unsaved:v1:torn', '{"library":'));
  await expect(noticeOf(page)).toBeVisible();
  await open.click();
  await expect(confirm).toContainText('unsaved');
  await confirm.getByLabel('Type DELETE to confirm').fill('DELETE');
  await button(confirm, 'Delete local library').click();
  await expect(noticeOf(page)).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(localStorage).join())).not.toMatch(
    /score-draft|unsaved|timing-dismissed/,
  );
});
