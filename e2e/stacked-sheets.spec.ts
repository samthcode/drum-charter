import { expect, test, type Locator, type Page } from '@playwright/test';
import { createDemo } from '../src/lib/demo';
import { buildLocalBackup } from '../src/lib/library-store';
import { emptyLibrary } from '../src/lib/model-core';
import { seeWhatIsThere } from './pill-helpers';
import { linkedMusicCopy, newDrumSheet } from '../src/lib/drums';

const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });
const sheet = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
const openSheets = (page: Page) => page.locator('dialog.pill-sheet[open]');

/** Open the first section's form on a chart that already holds a six-bar linked score. */
async function openSection(page: Page) {
  const score = newDrumSheet('4/4');
  score.name = 'Long';
  score.bars = Array.from({ length: 6 }, () => structuredClone(score.bars[0]));
  score.bars[0][0].hits.push({ tick: 0, drum: 'kick' });
  const { song, chart } = createDemo();
  chart.view = 'chart';
  chart.content.sections[0].sheets = [linkedMusicCopy(score)];
  const backup = buildLocalBackup({
    ...emptyLibrary(),
    songs: [song],
    charts: [chart],
    sheetMusic: [score],
  });
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'rehearsal.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await button(page, 'Import safely').click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto(`/charts/${chart.id}/edit`);
  await page.locator('.timeline-row').first().locator('[data-field="notes"]').click();
  await expect(openSheets(page)).toHaveCount(1);
  return page.getByRole('dialog').filter({ has: page.getByLabel('Section notes') });
}

/** Wait for a sheet to stop moving, so that its place on the screen can be read. */
async function atRest(dialog: Locator) {
  await expect(dialog).toBeVisible();
  let last = '';
  await expect
    .poll(async () => {
      const before = last;
      last = JSON.stringify(await dialog.boundingBox());
      return last === before;
    })
    .toBe(true);
}

/** Press the same spot twice, as fast as a double tap. */
async function twice(page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
}

/** Count the times the hidden dock plays its return while a sheet is still open. */
async function watchDock(page: Page) {
  await page.evaluate(() => {
    const stage = document.querySelector<HTMLElement>('.pill-dock-stage')!;
    stage.dataset.earlyReturns = '0';
    new MutationObserver(() => {
      if (stage.dataset.returning && document.querySelector('dialog.pill-sheet[open]'))
        stage.dataset.earlyReturns = String(Number(stage.dataset.earlyReturns) + 1);
    }).observe(stage, { attributeFilter: ['data-returning'] });
  });
}

for (const { name, width, height, reducedMotion } of [
  { name: 'phone', width: 360, height: 780, reducedMotion: 'no-preference' },
  { name: 'desktop', width: 1280, height: 800, reducedMotion: 'no-preference' },
  { name: 'reduced-motion phone', width: 360, height: 780, reducedMotion: 'reduce' },
] as const)
  test.describe(name, () => {
    test.use({ viewport: { width, height }, contextOptions: { reducedMotion } });

    test('the page takes the next tap while a sheet is still closing', async ({ page }) => {
      await openSection(page);
      // Close, then straight away press another row: both in one task, so no animation has run.
      const target = await page.evaluate(() => {
        const row = document.querySelectorAll<HTMLElement>('.timeline-row')[1];
        document.querySelector<HTMLElement>('dialog.pill-sheet[open] .pill-sheet-dismiss')!.click();
        return new Promise<string>((resolve) =>
          requestAnimationFrame(() => {
            const cell = row.querySelector<HTMLElement>('[data-field="bars"]')!;
            const { left, top, width, height } = cell.getBoundingClientRect();
            const hit = document.elementFromPoint(left + width / 2, top + height / 2);
            resolve(cell.contains(hit) ? 'reachable' : (hit?.tagName ?? 'nothing'));
          }),
        );
      });
      expect(target).toBe('reachable');
      await expect(openSheets(page)).toHaveCount(0);
    });

    test('a double tap never reaches the sheet beneath the one it closes', async ({ page }) => {
      const section = await openSection(page);
      const discard = sheet(page, 'Discard changes?');

      // Keep editing goes back to the form, and × beneath it is not pressed again.
      await section.getByLabel('Section notes').fill('Half-time feel');
      await section.locator('.pill-sheet-dismiss').click();
      await atRest(discard);
      await twice(page, button(discard, 'Keep editing'));
      await expect(discard).toBeHidden();
      await expect(openSheets(page)).toHaveCount(1);
      await expect(section.getByLabel('Section notes')).toHaveValue('Half-time feel');

      // A sheet over the score editor closes alone.
      await section.getByRole('button', { name: /^Score .*Add score/ }).click();
      await button(page, 'Write score').click();
      const editor = sheet(page, 'Write sheet music');
      await button(editor, 'Repeats').click();
      const repeats = sheet(page, 'Repeats');
      await atRest(repeats);
      await twice(page, repeats.locator('.pill-sheet-dismiss'));
      await expect(repeats).toBeHidden();
      await expect(openSheets(page)).toHaveCount(2);
      await expect(editor).toBeVisible();
      await seeWhatIsThere(page);
      await button(editor, 'Close sheet music').click();
      await expect(openSheets(page)).toHaveCount(1);

      // Discard closes both, and stops there: nothing on the page is pressed.
      const url = page.url();
      await atRest(section);
      await seeWhatIsThere(page);
      await section.locator('.pill-sheet-dismiss').click();
      await atRest(discard);
      await twice(page, button(discard, 'Discard'));
      await expect(openSheets(page)).toHaveCount(0);
      expect(page.url()).toBe(url);
      // The next tap is taken as meant.
      await page.locator('.timeline-row').first().locator('[data-field="notes"]').click();
      await expect(openSheets(page)).toHaveCount(1);
    });

    test('a double tap that turns a sheet to another page stops there', async ({ page }) => {
      const section = await openSection(page);
      const notes = section.getByLabel('Section notes');
      const form = openSheets(page);
      const inForm = async () => {
        await seeWhatIsThere(page);
        await expect(form).toHaveCount(1);
        await expect(notes).toBeVisible();
      };

      // Save is where Done was, and × closes the form where it had closed the page.
      for (const [opener, press] of [
        [/^Vocal entry/, () => form.locator('.pill-sheet-dismiss')],
        [/^Arrange/, () => form.locator('.pill-sheet-dismiss')],
        [/^Vocal entry/, () => button(form, 'Done')],
        [/^Arrange/, () => button(form, 'Done')],
      ] as const) {
        await form.getByRole('button', { name: opener }).click();
        await expect(button(form, 'Done')).toBeVisible();
        await seeWhatIsThere(page);
        await atRest(form);
        await twice(page, press());
        await inForm();
      }

      // Nor does repeating a bar press what then stands in the same place.
      await section.getByRole('button', { name: /^Score .*Add score/ }).click();
      await button(page, 'Write score').click();
      const editor = sheet(page, 'Write sheet music');
      await button(editor, 'Snare').click();
      await button(editor, 'Duplicate bar').click();
      await button(editor, 'Repeats').click();
      const repeats = sheet(page, 'Repeats');
      await atRest(repeats);
      await twice(page, button(repeats, 'Repeat'));
      await expect(button(repeats, 'Remove repeat')).toBeVisible();
      await seeWhatIsThere(page);
      await expect(button(repeats, 'Remove repeat')).toBeVisible();
    });

    test(
      'a press that is not a tap counts where a tap has just turned the page',
      { tag: '@safari' },
      async ({ page }) => {
        const section = await openSection(page);
        const form = openSheets(page);
        const row = page.locator('.timeline-row').first().locator('[data-field="notes"]');
        /** What a press other than by pointer sends: Safari gives it the middle of the button. */
        const press = (detail: number, key?: string) =>
          button(form, 'Save').evaluate(
            (save, { detail, key }) => {
              const { left, top, width, height } = save.getBoundingClientRect();
              if (key) save.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
              const [clientX, clientY] = [left + width / 2, top + height / 2];
              save.dispatchEvent(
                new MouseEvent('click', {
                  bubbles: true,
                  cancelable: true,
                  detail,
                  clientX,
                  clientY,
                }),
              );
            },
            { detail, key },
          );
        for (const [detail, key, wait] of [
          [0, 'Enter', false],
          [1, 'Enter', false],
          [0, undefined, false],
          // As the app sends for a tap on a sheet that moved. It is one, so it waits its turn.
          [1, undefined, true],
        ] as const) {
          await section.getByRole('button', { name: /^Vocal entry/ }).click();
          await atRest(form);
          await button(form, 'Done').click();
          await expect(section).toBeVisible();
          if (wait) await seeWhatIsThere(page);
          await press(detail, key);
          await expect(form).toHaveCount(0);
          await seeWhatIsThere(page);
          await row.click();
          await expect(section).toBeVisible();
          await atRest(form);
        }
      },
    );

    test(
      'sheets three deep each close onto the one beneath, then the dock',
      { tag: '@safari' },
      async ({ page }) => {
        const section = await openSection(page);
        await watchDock(page);
        await expect(section).not.toHaveAttribute('data-stacked');
        await section.getByRole('button', { name: /^Score .*Add score/ }).click();
        await button(page, 'Write score').click();
        const editor = sheet(page, 'Write sheet music');
        await expect(editor).toHaveAttribute('data-stacked');
        await expect(section).toHaveAttribute('data-covered');
        await button(editor, 'Hi-hat').click();

        for (const [opener, title] of [
          ['Repeats', 'Repeats'],
          ['Phrase', 'Phrase'],
        ]) {
          await button(editor, opener).click();
          await expect(sheet(page, title)).toHaveAttribute('data-stacked');
          await expect(openSheets(page)).toHaveCount(3);
          await expect(editor).toHaveAttribute('data-covered');
          await page.keyboard.press('Escape');
          await expect(openSheets(page)).toHaveCount(2);
          await expect(editor).not.toHaveAttribute('data-covered');
          await expect(button(editor, opener)).toBeFocused();
        }

        const keep = sheet(page, 'Keep this score?');
        await button(editor, 'Close sheet music').click();
        await expect(keep).toHaveAttribute('data-stacked');
        await button(keep, 'Keep editing').click();
        await expect(keep).toBeHidden();
        await expect(button(editor, 'Hi-hat')).toHaveAttribute('aria-pressed', 'true');
        await seeWhatIsThere(page);

        await button(editor, 'Close sheet music').click();
        await button(keep, 'Discard').click();
        await expect(editor).toBeHidden();
        await expect(section).toBeVisible();
        await expect(section).not.toHaveAttribute('data-covered');
        await expect(page.locator('.pill-dock-stage')).toHaveAttribute('data-early-returns', '0');

        await button(section, 'Cancel').click();
        await expect(openSheets(page)).toHaveCount(0);
        await button(page, 'More chart actions').click();
        await expect(sheet(page, 'More chart actions')).not.toHaveAttribute('data-stacked');
      },
    );

    test('a sheet replacing a stacked one stays stacked on the same sheet', async ({ page }) => {
      const section = await openSection(page);
      await section.getByRole('button', { name: /^Score .*Add score/ }).click();
      const picker = sheet(page, 'Add score at bar 1');
      await expect(picker).toHaveAttribute('data-stacked');
      await picker.getByRole('button', { name: /^Choose bars from Long/ }).click();
      const range = sheet(page, 'Long');
      await expect(range).toHaveAttribute('data-stacked');
      await expect(openSheets(page)).toHaveCount(2);
      await button(range, 'Back to scores').click();
      await expect(picker).toHaveAttribute('data-stacked');
      await page.keyboard.press('Escape');
      await expect(openSheets(page)).toHaveCount(1);
      await expect(section).toBeVisible();
      await expect(section).not.toHaveAttribute('data-covered');
    });

    test('closing an already-inserted score autosaves and keeps the form where it was', async ({
      page,
    }) => {
      const section = await openSection(page);
      const body = section.locator('.pill-sheet-body');
      const attached = section.getByRole('button', { name: /^Edit Long/ });
      await expect(section).not.toHaveAttribute('data-morphing');
      await attached.evaluate((score) => score.scrollIntoView({ block: 'end' }));
      const scrolled = await body.evaluate((element) => element.scrollTop);
      const editor = sheet(page, 'Write sheet music');
      await attached.click();
      await editor.getByLabel('Sheet name').fill('Changed');
      await button(editor, 'Close sheet music').click();
      await expect(openSheets(page)).toHaveCount(1);
      await expect(section).not.toHaveAttribute('data-morphing');
      await expect(page.locator('.pill-sheet-swap-out')).toHaveCount(0);
      expect(await body.evaluate((element) => element.scrollTop)).toBe(scrolled);
      // Cancel is where the editor's × was.
      await seeWhatIsThere(page);
      await button(section, 'Cancel').click();
      await expect(openSheets(page)).toHaveCount(0);

      // Opened from the chart itself, there is nothing beneath the editor to return to.
      await page
        .getByRole('button', { name: /^Preview Changed/ })
        .first()
        .click();
      await button(sheet(page, 'Changed'), 'Edit').click();
      await editor.getByLabel('Sheet name').fill('Long');
      await button(editor, 'Close sheet music').click();
      await expect(openSheets(page)).toHaveCount(0);
      await expect(page.locator('.pill-sheet-ghost')).toHaveCount(0);
      await expect(button(page, 'More chart actions')).toBeVisible();
    });
  });
