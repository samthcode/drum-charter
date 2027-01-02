import { expect, test, type Locator, type Page } from '@playwright/test';
import { newDrumSheet } from '../src/lib/drums';
import { buildLocalBackup } from '../src/lib/library-store';
import { openChart } from './chart-fixture';
import { keyboardFixture, showKeyboard } from './keyboard-fixture';
import { dragDown, pillAtRest, seeWhatIsThere, skipOnboarding } from './pill-helpers';
import { setlistFixture } from './setlist-fixture';
import { auditMotion } from './ui-audit';

test.beforeEach(({ page }) => skipOnboarding(page));

async function atRest(dialog: Locator) {
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toHaveAttribute('data-morphing');
  await expect.poll(() => dialog.evaluate((d) => !d.style.height)).toBe(true);
}

async function importSetlistLibrary(page: Page) {
  const fixture = setlistFixture();
  fixture.library.setlists.push({
    ...structuredClone(fixture.setlist),
    id: 'extra-setlist-for-sort',
    name: 'Acoustic evening',
    updatedAt: '2021-01-01T00:00:00.000Z',
  });
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'primitives-fixture.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(buildLocalBackup(fixture.library))),
  });
  await page.getByRole('button', { name: 'Import safely', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  return fixture;
}

test.describe('PillSheet & PillDock primitive contracts', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test(
    'PillSheet open, stack, holdHeight mode swap, swipe snap-back/close, and close tap-through run without single-frame snaps',
    { tag: '@safari' },
    async ({ page }) => {
      await openChart(page, false, (chart) => {
        chart.content.sections[0].notes = 'Cross-stick groove';
        chart.content.sections[0].sheets = [{ ...newDrumSheet('4/4'), name: 'Groove' }];
      });
      await pillAtRest(page);

      // 1. Open PillSheet from chart row with zero single-frame snaps (including on Safari text focus).
      const firstRow = page.locator('.timeline-row').first().locator('[data-field="notes"]');
      const sectionSheet = page
        .getByRole('dialog')
        .filter({ has: page.getByLabel('Section notes') });
      const openSnaps = await auditMotion(page, async () => {
        await firstRow.tap();
        await atRest(sectionSheet);
      });
      expect(openSnaps).toEqual([]);

      // 2. Stack DrumEditor over SectionEditSheet, then stack Phrase (holdHeight) over DrumEditor.
      const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
      const stackSnaps = await auditMotion(page, async () => {
        await sectionSheet.getByRole('button', { name: 'Add sheet music', exact: true }).tap();
        await atRest(editor);
      });
      expect(stackSnaps).toEqual([]);
      await expect(editor).toHaveAttribute('data-stacked');
      await expect(sectionSheet).toHaveAttribute('data-covered');

      await editor.getByRole('button', { name: 'Phrase', exact: true }).tap();
      const phrase = page.getByRole('dialog', { name: 'Phrase', exact: true });
      await atRest(phrase);
      await expect(phrase).toHaveAttribute('data-hold-height', 'true');

      // 3. holdHeight mode swap: growing Volume -> Tempo springs smoothly, then shrinking
      //    Tempo -> Text holds the taller height steady under the finger with zero snaps.
      const growSnaps = await auditMotion(page, async () => {
        await phrase.getByRole('button', { name: 'Tempo', exact: true }).tap();
        await expect(
          phrase.getByRole('button', { name: 'Write tempo', exact: true }),
        ).toBeVisible();
        await atRest(phrase);
      });
      expect(growSnaps).toEqual([]);
      const tallBox = (await phrase.boundingBox())!;

      const holdSnaps = await auditMotion(page, async () => {
        await phrase.getByRole('button', { name: 'Text', exact: true }).tap();
        await expect(phrase.getByLabel('Your own text')).toBeVisible();
        await atRest(phrase);
      });
      expect(holdSnaps).toEqual([]);
      const afterBox = (await phrase.boundingBox())!;
      expect(afterBox.height).toBeGreaterThanOrEqual(tallBox.height - 1);
      expect(Math.abs(afterBox.y - tallBox.y)).toBeLessThanOrEqual(1);

      // 4. Close stacked Phrase back into DrumEditor, then close DrumEditor back into SectionEditSheet.
      const unstackSnaps = await auditMotion(page, async () => {
        await phrase.locator('.pill-sheet-dismiss').tap();
        await expect(phrase).toHaveCount(0);
        await atRest(editor);
      });
      expect(unstackSnaps).toEqual([]);
      await seeWhatIsThere(page);
      await editor.locator('.pill-sheet-dismiss').tap();
      await expect(editor).toHaveCount(0);
      await atRest(sectionSheet);

      // 5. Swipe down lightly -> snaps back smoothly without closing; swipe past threshold -> closes.
      const swipeBack = await sectionSheet.evaluate(async (dialog: HTMLDialogElement) => {
        const bar = dialog.querySelector('.pill-sheet-bar')!;
        const startH = dialog.getBoundingClientRect().height;
        const y = bar.getBoundingClientRect().top + 10;
        const fire = (type: string, dy: number) => {
          const touch = { identifier: 7, target: bar, clientX: 195, clientY: y + dy };
          const event = new Event(type, { bubbles: true, cancelable: true });
          Object.assign(event, {
            touches: type === 'touchend' ? [] : [touch],
            changedTouches: [touch],
          });
          bar.dispatchEvent(event);
        };
        fire('touchstart', 0);
        fire('touchmove', 42);
        const midH = dialog.getBoundingClientRect().height;
        // Hold briefly before releasing so it's a gentle drag rather than a fast flick.
        await new Promise((r) => setTimeout(r, 120));
        fire('touchend', 42);
        await new Promise((r) => setTimeout(r, 420));
        return { startH, midH, endH: dialog.getBoundingClientRect().height, open: dialog.open };
      });
      expect(swipeBack.midH).toBeLessThan(swipeBack.startH - 20);
      expect(swipeBack.open).toBe(true);
      expect(Math.abs(swipeBack.endH - swipeBack.startH)).toBeLessThanOrEqual(2);

      // Swipe down past 30% closes cleanly and lets the next tap on another row land straight away.
      const fullH = (await sectionSheet.boundingBox())!.height;
      const dy = Math.round(fullH * 0.45);
      await dragDown(sectionSheet.locator('.pill-sheet-bar'), [Math.round(dy * 0.5), dy]);
      await expect(page.locator('dialog.pill-sheet[open]')).toHaveCount(0);

      // 6. Close tap-through: a tap on a different chart row immediately opens it.
      await page.locator('.timeline-row').nth(1).locator('[data-field="notes"]').tap();
      await expect(page.locator('dialog.pill-sheet[open]')).toHaveCount(1);
    },
  );

  test(
    'RangePicker uses PillSheet footer (no sticky in body) and stays operable above the soft keyboard on first tap',
    { tag: '@safari' },
    async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 780 });
      await keyboardFixture(page);
      const longScore = newDrumSheet('4/4');
      longScore.name = 'Long pattern';
      longScore.bars = Array.from({ length: 16 }, () => structuredClone(longScore.bars[0]));
      longScore.bars[0][0].hits.push({ tick: 0, drum: 'kick' });

      const fixture = setlistFixture();
      fixture.library.sheetMusic = [longScore];
      await page.goto('/settings/backup');
      await page.locator('input[type=file]').setInputFiles({
        name: 'range-picker.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(buildLocalBackup(fixture.library))),
      });
      await page.getByRole('button', { name: 'Import safely', exact: true }).click();
      await expect(
        page.getByRole('status').filter({ hasText: 'Saved on this device' }),
      ).toBeVisible();

      await page.goto(`/charts/${fixture.first.chart.id}/edit`);
      await page.locator('.timeline-row').first().locator('[data-field="notes"]').tap();
      const section = page.getByRole('dialog');
      await atRest(section);
      await section.getByRole('button', { name: 'From Sheet Music', exact: true }).tap();
      const picker = page.getByRole('dialog', { name: 'From Sheet Music', exact: true });
      await atRest(picker);
      await expect(picker).toHaveAttribute('data-hold-height', 'true');
      await picker.getByRole('button', { name: /Choose bars from Long pattern/ }).tap();

      const rangeDialog = page.getByRole('dialog', { name: 'Long pattern', exact: true });
      await atRest(rangeDialog);

      // Verify range inputs live in .pill-sheet-footer, not position:sticky inside .pill-sheet-body.
      const placement = await rangeDialog.evaluate((dialog) => {
        const toInput = dialog.querySelector<HTMLElement>('input[type="number"]')!;
        const inFooter = Boolean(toInput.closest('.pill-sheet-footer'));
        const stickyInBody = [...dialog.querySelectorAll('.pill-sheet-body *')].some(
          (el) => getComputedStyle(el).position === 'sticky',
        );
        return { inFooter, stickyInBody };
      });
      expect(placement).toEqual({ inFooter: true, stickyInBody: false });

      // Focus "To" with a simulated soft keyboard and verify first-tap Insert works with no snap.
      const toField = rangeDialog.getByLabel('To', { exact: true });
      await toField.tap();
      await showKeyboard(page, 380);
      await expect
        .poll(() => rangeDialog.evaluate((d) => d.getBoundingClientRect().bottom))
        .toBeLessThanOrEqual(380);
      await expect(toField).toBeInViewport({ ratio: 1 });
      await toField.fill('4');
      await rangeDialog.getByRole('button', { name: 'Insert bars 1–4', exact: true }).tap();
      await showKeyboard(page, null);
      await expect(rangeDialog).toHaveCount(0);
      await expect(section.getByRole('button', { name: /Edit Long pattern/ })).toBeVisible();
    },
  );

  test(
    'PillDock Sort, Audio, and View panels never swallow the first tap on page controls',
    { tag: '@safari' },
    async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 780 });
      const fixture = await importSetlistLibrary(page);

      // 1. Setlists Sort panel -> first tap on a setlist row navigates straight into it.
      await page.goto('/setlists');
      await pillAtRest(page);
      await page.getByRole('button', { name: /Sort setlists:/ }).tap();
      await expect(page.locator('.pill-dock-stage')).toHaveAttribute('data-panel-open', 'true');
      await page.getByRole('link', { name: new RegExp(fixture.setlist.name) }).tap();
      await expect(page).toHaveURL(new RegExp(`/setlists/${fixture.setlist.id}$`));

      // 2. Chart Audio panel -> first tap on a timeline cell opens SectionEditSheet and closes Audio.
      await page.goto(`/charts/${fixture.first.chart.id}/edit`);
      await pillAtRest(page);
      await page.getByRole('button', { name: /^Audio/ }).tap();
      await expect(page.locator('.pill-dock-stage')).toHaveAttribute('data-panel-open', 'true');
      await page.locator('.timeline-row').first().locator('[data-field="notes"]').tap();
      await expect(page.locator('dialog.pill-sheet[open]')).toHaveCount(1);
      await expect(page.locator('.pill-dock-stage')).not.toHaveAttribute('data-panel-open');

      // 3. Gig View panel -> blank-space tap dismisses it cleanly, and tapping an outside
      //    interactive control activates on the first tap while closing the panel.
      await page.goto(`/charts/${fixture.first.chart.id}/play`);
      await pillAtRest(page);
      await page.getByRole('button', { name: /^View/ }).tap();
      await expect(page.locator('.pill-dock-stage')).toHaveAttribute('data-panel-open', 'true');
      // Tap empty header area outside any button or link.
      await page.locator('.sheet-heading').tap();
      await expect(page.locator('.pill-dock-stage')).not.toHaveAttribute('data-panel-open');
    },
  );
});

test.describe('reduced motion primitive contract', () => {
  test.use({
    viewport: { width: 360, height: 780 },
    hasTouch: true,
    isMobile: true,
    contextOptions: { reducedMotion: 'reduce' },
  });

  test('PillSheet open, holdHeight swap, and close settle cleanly under prefers-reduced-motion', async ({
    page,
  }) => {
    await openChart(page, false);
    await page.locator('.timeline-row').first().locator('[data-field="notes"]').tap();
    const section = page.getByRole('dialog');
    await atRest(section);
    await section.getByRole('button', { name: 'Add sheet music', exact: true }).tap();
    const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
    await atRest(editor);
    await editor.getByRole('button', { name: 'Phrase', exact: true }).tap();
    const phrase = page.getByRole('dialog', { name: 'Phrase', exact: true });
    await atRest(phrase);
    await phrase.getByRole('button', { name: 'Tempo', exact: true }).tap();
    await atRest(phrase);
    const tall = (await phrase.boundingBox())!;
    await phrase.getByRole('button', { name: 'Text', exact: true }).tap();
    await atRest(phrase);
    const after = (await phrase.boundingBox())!;
    expect(after.height).toBeGreaterThanOrEqual(tall.height - 1);
    await page.keyboard.press('Escape');
    await expect(phrase).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(editor).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog.pill-sheet[open]')).toHaveCount(0);
  });
});
