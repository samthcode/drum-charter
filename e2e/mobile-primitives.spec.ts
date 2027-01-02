import { expect, test, type Locator, type Page } from '@playwright/test';
import { newDrumSheet } from '../src/lib/drums';
import { buildLocalBackup } from '../src/lib/library-store';
import { openChart } from './chart-fixture';
import { keyboardFixture, showKeyboard } from './keyboard-fixture';
import { importMessyLibrary } from './messy-library';
import { dragDown, pillAtRest, seeWhatIsThere, skipOnboarding } from './pill-helpers';
import { mockYouTube } from './reference-fixture';
import { setlistFixture } from './setlist-fixture';
import { auditMotion } from './ui-audit';

test.beforeEach(({ page }) => skipOnboarding(page));

async function atRest(dialog: Locator) {
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toHaveAttribute('data-morphing');
  await expect.poll(() => dialog.evaluate((d) => !d.style.height)).toBe(true);
}

/**
 * On a fresh SectionEditSheet open, the 4 bar action buttons play wall-clock CSS entrance
 * slides (pill-sheet-actions-in 8px / pill-hero-in 10px+scale), which WebKit can collapse into
 * one rAF under 2-worker CPU load. Exempt only those identified entrance controls so every
 * dialog, dock, heading, input, anchor, and body/footer button keeps the strict 6px bar.
 */
const SECTION_BAR_ENTRANCE_BUTTONS = new Set([
  'button "Save"',
  'button "Edit Intro lyrics"',
  'button "Save and previous section"',
  'button "Save and next section"',
]);
const filterOpenBarSlides = (snaps: Awaited<ReturnType<typeof auditMotion>>) =>
  snaps.filter((snap) => !(SECTION_BAR_ENTRANCE_BUTTONS.has(snap.what) && snap.px <= 14));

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
    'PillSheet open, stack, single-class token overrides, swipe snap-back/close, and close tap-through run without single-frame snaps',
    { tag: '@safari' },
    async ({ page }) => {
      await openChart(page, false, (chart) => {
        chart.content.sections[0].notes = 'Cross-stick groove';
        chart.content.sections[0].sheets = [{ ...newDrumSheet('4/4'), name: 'Groove' }];
      });
      await pillAtRest(page);

      // 1. Open PillSheet from chart row with zero layout snaps and zero dialog scrollTop mutation
      //    (locks in the WebKit overflow:clip fix where text focus used to scroll dialog to -33px).
      const firstRow = page.locator('.timeline-row').first().locator('[data-field="notes"]');
      const sectionSheet = page
        .getByRole('dialog')
        .filter({ has: page.getByLabel('Section notes') });
      await page.evaluate(() => {
        const w = window as unknown as {
          __maxDialogScroll?: number;
          __scrollRaf?: number;
        };
        w.__maxDialogScroll = 0;
        const poll = () => {
          const d = document.querySelector<HTMLDialogElement>('dialog.pill-sheet[open]');
          if (d) w.__maxDialogScroll = Math.max(w.__maxDialogScroll ?? 0, Math.abs(d.scrollTop));
          w.__scrollRaf = requestAnimationFrame(poll);
        };
        poll();
      });
      const openSnaps = await auditMotion(
        page,
        async () => {
          await firstRow.tap();
          await atRest(sectionSheet);
        },
        600,
        100,
      );
      const maxDialogScroll = await page.evaluate(() => {
        const w = window as unknown as {
          __maxDialogScroll?: number;
          __scrollRaf?: number;
        };
        if (w.__scrollRaf) cancelAnimationFrame(w.__scrollRaf);
        return w.__maxDialogScroll ?? 0;
      });
      expect(filterOpenBarSlides(openSnaps)).toEqual([]);
      expect(maxDialogScroll).toBe(0);
      const defaultTopInset = await sectionSheet.evaluate((d) => {
        const body = d.querySelector<HTMLElement>('.pill-sheet-body')!;
        const first = body.firstElementChild as HTMLElement;
        return first.getBoundingClientRect().top - body.getBoundingClientRect().top;
      });

      // 2. Stack DrumEditor over SectionEditSheet; verify zero-specificity tokens let .editor keep
      //    its tighter body inset without collapsing the BeatPad area.
      const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
      const stackSnaps = await auditMotion(
        page,
        async () => {
          await sectionSheet.getByRole('button', { name: 'Add sheet music', exact: true }).tap();
          await atRest(editor);
        },
        600,
        100,
      );
      expect(stackSnaps).toEqual([]);
      await expect(editor).toHaveAttribute('data-stacked');
      await expect(sectionSheet).toHaveAttribute('data-covered');
      const editorTopInset = await editor.evaluate((d) => {
        const body = d.querySelector<HTMLElement>('.pill-sheet-body')!;
        const first = body.firstElementChild as HTMLElement;
        return first.getBoundingClientRect().top - body.getBoundingClientRect().top;
      });
      expect(editorTopInset).toBeLessThan(defaultTopInset);

      // 3. Stack Phrase over DrumEditor and switch tabs cleanly without single-frame snaps.
      await editor.getByRole('button', { name: 'Phrase', exact: true }).tap();
      const phrase = page.getByRole('dialog', { name: 'Phrase', exact: true });
      await atRest(phrase);
      await expect(phrase).not.toHaveAttribute('data-hold-height');

      const growSnaps = await auditMotion(
        page,
        async () => {
          await phrase.getByRole('button', { name: 'Tempo', exact: true }).tap();
          await expect(
            phrase.getByRole('button', { name: 'Write tempo', exact: true }),
          ).toBeVisible();
          await atRest(phrase);
        },
        600,
        100,
      );
      expect(growSnaps).toEqual([]);

      // 4. Close stacked Phrase back into DrumEditor, then close DrumEditor back into SectionEditSheet.
      const unstackSnaps = await auditMotion(
        page,
        async () => {
          await phrase.locator('.pill-sheet-dismiss').tap();
          await expect(phrase).toHaveCount(0);
          await atRest(editor);
        },
        600,
        100,
      );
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
        return { startH, midH };
      });
      await atRest(sectionSheet);
      const endBox = (await sectionSheet.boundingBox())!;
      expect(swipeBack.midH).toBeLessThan(swipeBack.startH - 20);
      expect(Math.abs(endBox.height - swipeBack.startH)).toBeLessThanOrEqual(2);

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
    'holdHeight sheets hold height across filter toggles, reset on viewport resize, and never snap on drag release or swipe-close',
    { tag: '@safari' },
    async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 780 });
      await importMessyLibrary(page);
      await page.goto('/songs');
      await pillAtRest(page);

      await page
        .getByRole('button', { name: /Filter/i })
        .first()
        .tap();
      const filters = page.getByRole('dialog', { name: 'Sort and filter', exact: true });
      await atRest(filters);
      await expect(filters).toHaveAttribute('data-hold-height', 'true');
      const narrowHeight = (await filters.boundingBox())!.height;

      // 1. Light drag on a holdHeight sheet must spring back smoothly with zero single-frame snap.
      const snapBackSnaps = await auditMotion(
        page,
        async () => {
          await dragDown(filters.locator('.pill-sheet-bar'), [24, 48, 64]);
          await atRest(filters);
        },
        600,
        100,
      );
      expect(snapBackSnaps).toEqual([]);
      expect(Math.abs((await filters.boundingBox())!.height - narrowHeight)).toBeLessThanOrEqual(2);

      // 2. Interrupting a snap-back mid-spring with a second drag never jumps back to held height.
      const midCatch = await filters.evaluate(async (dialog: HTMLDialogElement) => {
        const bar = dialog.querySelector('.pill-sheet-bar')!;
        const box = bar.getBoundingClientRect();
        const clientX = box.left + box.width / 2;
        const top = box.top + box.height / 2;
        const send = (id: number, type: string, clientY: number) => {
          const touch = { identifier: id, target: bar, clientX, clientY };
          const event = new Event(type, { bubbles: true, cancelable: true });
          Object.assign(event, {
            touches: type === 'touchend' ? [] : [touch],
            changedTouches: [touch],
          });
          bar.dispatchEvent(event);
        };
        send(10, 'touchstart', top);
        await new Promise(requestAnimationFrame);
        send(10, 'touchmove', top + 140);
        await new Promise((r) => setTimeout(r, 120));
        send(10, 'touchend', top + 140);
        // Wait 2 frames into the snap-back spring, then catch with a second drag.
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        const beforeCatch = Math.round(dialog.getBoundingClientRect().height);
        send(11, 'touchstart', top);
        send(11, 'touchmove', top + 12);
        const afterCatch = Math.round(dialog.getBoundingClientRect().height);
        await new Promise((r) => setTimeout(r, 120));
        send(11, 'touchend', top + 12);
        return { beforeCatch, afterCatch };
      });
      await atRest(filters);
      expect(midCatch.beforeCatch).toBeLessThan(narrowHeight - 40);
      expect(Math.abs(midCatch.afterCatch - midCatch.beforeCatch)).toBeLessThanOrEqual(25);

      // 3. Resizing viewport width (at the exact same height) resets the held height so wider
      //    layouts drop stale narrow-phone wrapped height instead of staying artificially tall.
      await page.setViewportSize({ width: 900, height: 780 });
      await expect
        .poll(() => filters.evaluate((d) => Math.round(d.getBoundingClientRect().height)))
        .toBeLessThan(narrowHeight);
      await atRest(filters);

      // 4. Closing mid-snap-back (via Escape) starts the closing ghost from the mid-spring height,
      //    not snapped back to the full held height.
      const desktopHeight = (await filters.boundingBox())!.height;
      const midClose = await filters.evaluate(async (dialog: HTMLDialogElement) => {
        let ghostStart: number | null = null;
        const observer = new MutationObserver(() => {
          const ghost = document.querySelector<HTMLElement>('.pill-sheet-ghost');
          if (ghost && ghostStart === null) {
            ghostStart = Math.round(ghost.getBoundingClientRect().height);
          }
        });
        observer.observe(document.body, { childList: true, subtree: true });
        const bar = dialog.querySelector('.pill-sheet-bar')!;
        const box = bar.getBoundingClientRect();
        const clientX = box.left + box.width / 2;
        const top = box.top + box.height / 2;
        const send = (type: string, clientY: number) => {
          const touch = { identifier: 12, target: bar, clientX, clientY };
          const event = new Event(type, { bubbles: true, cancelable: true });
          Object.assign(event, {
            touches: type === 'touchend' ? [] : [touch],
            changedTouches: [touch],
          });
          bar.dispatchEvent(event);
        };
        send('touchstart', top);
        await new Promise(requestAnimationFrame);
        send('touchmove', top + 140);
        await new Promise((r) => setTimeout(r, 120));
        send('touchend', top + 140);
        await new Promise(requestAnimationFrame);
        const midHeight = Math.round(dialog.getBoundingClientRect().height);
        dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
        await new Promise((r) => setTimeout(r, 80));
        observer.disconnect();
        return { midHeight, ghostStart: ghostStart as number | null };
      });
      await expect(filters).toHaveCount(0);
      expect(midClose.midHeight).toBeLessThan(desktopHeight - 40);
      expect(midClose.ghostStart).not.toBeNull();
      expect(midClose.ghostStart!).toBeLessThanOrEqual(midClose.midHeight + 25);

      // 5. Swiping past threshold hands the pulled height straight to the closing ghost
      //    without snapping back up to the held full height on release.
      await page
        .getByRole('button', { name: /Filter/i })
        .first()
        .tap();
      await atRest(filters);
      const beforeClose = (await filters.boundingBox())!.height;
      const pull = Math.round(beforeClose * 0.45);
      const ghostStartHeight = await filters.evaluate(
        async (dialog: HTMLDialogElement, targetPull: number) => {
          let captured: number | null = null;
          const observer = new MutationObserver(() => {
            const ghost = document.querySelector<HTMLElement>('.pill-sheet-ghost');
            if (ghost && captured === null) {
              captured = Math.round(ghost.getBoundingClientRect().height);
            }
          });
          observer.observe(document.body, { childList: true, subtree: true });
          const bar = dialog.querySelector('.pill-sheet-bar')!;
          const box = bar.getBoundingClientRect();
          const clientX = box.left + box.width / 2;
          const top = box.top + box.height / 2;
          const send = (type: string, clientY: number) => {
            const touch = { identifier: 9, target: bar, clientX, clientY };
            const event = new Event(type, { bubbles: true, cancelable: true });
            Object.assign(event, {
              touches: type === 'touchend' ? [] : [touch],
              changedTouches: [touch],
            });
            bar.dispatchEvent(event);
          };
          send('touchstart', top);
          await new Promise(requestAnimationFrame);
          send('touchmove', top + Math.round(targetPull * 0.5));
          await new Promise(requestAnimationFrame);
          send('touchmove', top + targetPull);
          const pulledHeight = Math.round(dialog.getBoundingClientRect().height);
          await new Promise((r) => setTimeout(r, 120));
          send('touchend', top + targetPull);
          await new Promise((r) => setTimeout(r, 80));
          observer.disconnect();
          return { pulledHeight, ghostStart: captured as number | null };
        },
        pull,
      );
      await expect(filters).toHaveCount(0);
      expect(ghostStartHeight.pulledHeight).toBeLessThan(beforeClose - 100);
      expect(ghostStartHeight.ghostStart).not.toBeNull();
      expect(ghostStartHeight.ghostStart!).toBeLessThanOrEqual(ghostStartHeight.pulledHeight + 2);
    },
  );

  test(
    'RangePicker footer and scroll="inner" sheets stay operable above soft keyboards including landscape',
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

      // Focus "To" with a simulated soft keyboard and verify first-tap Insert works cleanly.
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

      // Verify scroll="inner" sheets can still reveal a focused search input on landscape keyboards.
      await page.setViewportSize({ width: 667, height: 375 });
      await page.goto(`/setlists/${fixture.setlist.id}`);
      await pillAtRest(page);
      await page.getByRole('button', { name: 'Add songs', exact: true }).tap();
      const addSongs = page.getByRole('dialog', { name: 'Add songs', exact: true });
      await atRest(addSongs);
      await expect(addSongs).toHaveAttribute('data-scroll', 'inner');
      const searchInput = addSongs.getByRole('searchbox');
      await searchInput.tap();
      await showKeyboard(page, 180);
      // Wait for the keyboard glide to settle the dialog above 180px before checking input reveal.
      await expect
        .poll(() => addSongs.evaluate((d) => d.getBoundingClientRect().bottom))
        .toBeLessThanOrEqual(180);
      await expect
        .poll(() =>
          addSongs.evaluate((dialog) => {
            const body = dialog.querySelector<HTMLElement>('.pill-sheet-body')!;
            const input = dialog.querySelector<HTMLElement>('input[type="search"]')!;
            const bodyRect = body.getBoundingClientRect();
            const inputRect = input.getBoundingClientRect();
            return inputRect.top >= bodyRect.top - 1 && inputRect.bottom <= bodyRect.bottom + 1;
          }),
        )
        .toBe(true);
      await showKeyboard(page, null);

      // Verify QuickInput reveals soft-wrapped lines clear of the raised scrim and footer,
      // reveals earlier lines in long scrolling scripts, and respects manual scroll/pan.
      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto('/charts/new/quick?title=Quick+rehearsal');
      const script = page.getByLabel('Arrangement script');
      await script.tap();
      await showKeyboard(page, 315, 10);
      await expect
        .poll(() => page.locator('[data-quick-input]').getAttribute('data-keyboard'))
        .toBe('true');

      const lastGlyphClearsScrim = () =>
        page.evaluate(() => {
          const mirror = document.querySelector<HTMLElement>('[data-script-mirror]')!;
          const footer = document.querySelector<HTMLElement>('footer')!;
          const footerRect = footer.getBoundingClientRect();
          // Ensure the keyboard glide has settled the footer above the keyboard edge (315 + 10 = 325).
          if (footerRect.bottom > 318) return false;
          const walker = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT);
          let last: Text | null = null;
          for (let n = walker.nextNode(); n; n = walker.nextNode()) last = n as Text;
          if (!last || !last.length) return false;
          const range = document.createRange();
          range.setStart(last, last.length - 1);
          range.setEnd(last, last.length);
          const glyphBottom = range.getBoundingClientRect().bottom;
          return glyphBottom <= footerRect.top - 32;
        });

      // 1a) Typical 3-line soft-wrapped script must keep its final glyph clear of the 32px scrim.
      await script.fill(
        'intro 4 count in on hats\nverse 16 ride the bell, crash on four\nchorus 8 open hats, big fill out',
      );
      await expect.poll(lastGlyphClearsScrim).toBe(true);

      // 1b) Long single soft-wrapped line (~140 chars) must keep its final glyph above the scrim,
      //     and a caret placed at a soft-wrap boundary (start of a wrapped visual line) must stay
      //     clear of the scrim even during incremental (< 24px) keyboard contractions.
      const wrapped = `intro 4 ${'steady cross-stick pocket into a huge crescendo fill around the kit '.repeat(2)}`;
      await script.fill(wrapped);
      await expect(page.getByText('1 section · 4 bars · 4/4')).toBeVisible();
      await expect.poll(lastGlyphClearsScrim).toBe(true);

      // Incremental keyboard contraction (315 -> 295 -> 285 -> 275): glyph stays clear of the scrim.
      await showKeyboard(page, 295, 10);
      await showKeyboard(page, 285, 10);
      await showKeyboard(page, 275, 10);
      await expect
        .poll(() =>
          page.evaluate(() => {
            const mirror = document.querySelector<HTMLElement>('[data-script-mirror]')!;
            const footer = document.querySelector<HTMLElement>('footer')!;
            const footerRect = footer.getBoundingClientRect();
            if (footerRect.bottom > 278) return false;
            const walker = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT);
            let last: Text | null = null;
            for (let n = walker.nextNode(); n; n = walker.nextNode()) last = n as Text;
            if (!last || !last.length) return false;
            const range = document.createRange();
            range.setStart(last, last.length - 1);
            range.setEnd(last, last.length);
            return range.getBoundingClientRect().bottom <= footerRect.top - 32;
          }),
        )
        .toBe(true);

      // Reset to 315px, scroll to top, then place caret at a soft-wrap boundary: wrapped line clears scrim.
      await showKeyboard(page, 315, 10);
      await expect
        .poll(() =>
          page.evaluate(
            () => document.querySelector<HTMLElement>('footer')!.getBoundingClientRect().bottom,
          ),
        )
        .toBeGreaterThanOrEqual(315);
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      );
      await page.evaluate(() => window.scrollTo(0, 0));
      const wrapIndex = await page.evaluate(() => {
        const mirror = document.querySelector<HTMLElement>('[data-script-mirror]')!;
        const walker = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT);
        const nodes: Text[] = [];
        for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
        const charTop = (idx: number) => {
          let seen = 0;
          for (const node of nodes) {
            if (idx < seen + node.length) {
              const r = document.createRange();
              r.setStart(node, idx - seen);
              r.setEnd(node, idx - seen + 1);
              return r.getBoundingClientRect().top;
            }
            seen += node.length;
          }
          return 0;
        };
        const total = nodes.reduce((s, n) => s + n.length, 0);
        // Pick the last soft-wrap boundary (closest to the bottom scrim).
        let boundary = 0;
        for (let i = 1; i < total; i++) {
          if (charTop(i) - charTop(i - 1) > 10) boundary = i;
        }
        return boundary;
      });
      expect(wrapIndex).toBeGreaterThan(0);
      await script.evaluate((ta: HTMLTextAreaElement, idx: number) => {
        ta.setSelectionRange(idx, idx);
      }, wrapIndex);
      await expect
        .poll(() =>
          page.evaluate((idx: number) => {
            const mirror = document.querySelector<HTMLElement>('[data-script-mirror]')!;
            const footer = document.querySelector<HTMLElement>('footer')!;
            const walker = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT);
            let seen = 0;
            for (let n = walker.nextNode(); n; n = walker.nextNode()) {
              const text = n as Text;
              if (idx < seen + text.length) {
                const r = document.createRange();
                r.setStart(text, idx - seen);
                r.setEnd(text, idx - seen + 1);
                return r.getBoundingClientRect().bottom <= footer.getBoundingClientRect().top - 32;
              }
              seen += text.length;
            }
            return false;
          }, wrapIndex),
        )
        .toBe(true);

      // 2) Deliberate manual scroll to top + 24px visual-viewport pan must NOT yank scroll back.
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      );
      await page.evaluate(() => window.scrollTo(0, 0));
      await showKeyboard(page, 315, 34);
      await page.waitForTimeout(120);
      const scrollAfterPan = await page.evaluate(() => window.scrollY);
      expect(scrollAfterPan).toBe(0);

      // 2b) Closing and reopening the keyboard glides page scroll smoothly instead of jumping in 1 frame.
      await showKeyboard(page, null);
      await expect
        .poll(() => page.locator('[data-quick-input]').getAttribute('data-keyboard'))
        .toBe('false');
      await page.evaluate(() => {
        window.scrollTo(0, 0);
        const w = window as unknown as { __scrollSteps?: number[]; __scrollTrack?: number };
        w.__scrollSteps = [];
        let prev = window.scrollY;
        const tick = () => {
          const cur = window.scrollY;
          if (cur !== prev) {
            w.__scrollSteps!.push(Math.abs(cur - prev));
            prev = cur;
          }
          w.__scrollTrack = requestAnimationFrame(tick);
        };
        w.__scrollTrack = requestAnimationFrame(tick);
      });
      await showKeyboard(page, 315, 10);
      await expect.poll(lastGlyphClearsScrim).toBe(true);
      await page.waitForTimeout(120);
      const openGlide = await page.evaluate(() => {
        const w = window as unknown as { __scrollSteps?: number[]; __scrollTrack?: number };
        if (w.__scrollTrack) cancelAnimationFrame(w.__scrollTrack);
        const steps = w.__scrollSteps ?? [];
        const total = steps.reduce((a, b) => a + b, 0);
        return { frames: steps.length, maxStep: steps.length ? Math.max(...steps) : 0, total };
      });
      expect(openGlide.total).toBeGreaterThan(60);
      expect(openGlide.frames).toBeGreaterThanOrEqual(3);
      expect(openGlide.maxStep).toBeLessThan(openGlide.total * 0.7);

      // 2c) Shrink-then-grow keyboard open (null -> 280 -> 315) must retarget instead of cancelling.
      await showKeyboard(page, null);
      await expect
        .poll(() => page.locator('[data-quick-input]').getAttribute('data-keyboard'))
        .toBe('false');
      await page.evaluate(() => window.scrollTo(0, 0));
      await showKeyboard(page, 280, 10);
      await page.waitForTimeout(20);
      await showKeyboard(page, 315, 10);
      await expect.poll(lastGlyphClearsScrim).toBe(true);

      // 2d) Tapping a different offset on a line inside the scrim fade glides smoothly (even in WebKit
      //     where click precedes selectionchange).
      await page.evaluate(() => {
        window.scrollBy(0, -34);
        const w = window as unknown as { __tapSteps?: number[]; __tapTrack?: number };
        w.__tapSteps = [];
        let prev = window.scrollY;
        const tick = () => {
          const cur = window.scrollY;
          if (cur !== prev) {
            w.__tapSteps!.push(Math.abs(cur - prev));
            prev = cur;
          }
          w.__tapTrack = requestAnimationFrame(tick);
        };
        w.__tapTrack = requestAnimationFrame(tick);
      });
      const fadeTap = await page.evaluate(() => {
        const mirror = document.querySelector<HTMLElement>('[data-script-mirror]')!;
        const walker = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT);
        let last: Text | null = null;
        for (let n = walker.nextNode(); n; n = walker.nextNode()) last = n as Text;
        const r = document.createRange();
        r.setStart(last!, Math.max(0, last!.length - 6));
        r.setEnd(last!, Math.max(1, last!.length - 5));
        const rect = r.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      });
      await page.touchscreen.tap(fadeTap.x, fadeTap.y);
      await expect.poll(lastGlyphClearsScrim).toBe(true);
      await page.waitForTimeout(120);
      const tapGlide = await page.evaluate(() => {
        const w = window as unknown as { __tapSteps?: number[]; __tapTrack?: number };
        if (w.__tapTrack) cancelAnimationFrame(w.__tapTrack);
        const steps = w.__tapSteps ?? [];
        const total = steps.reduce((a, b) => a + b, 0);
        return { frames: steps.length, maxStep: steps.length ? Math.max(...steps) : 0, total };
      });
      expect(tapGlide.total).toBeGreaterThanOrEqual(20);
      expect(tapGlide.frames).toBeGreaterThanOrEqual(2);
      expect(tapGlide.maxStep).toBeLessThan(tapGlide.total);

      // 3) Long 14-line script: moving the caret back to line 2 reveals it inside .scriptScroll.
      const longScript = Array.from({ length: 14 }, (_, i) => `verse ${i + 1} 8`).join('\n');
      await script.fill(longScript);
      await expect
        .poll(() =>
          page.evaluate(() => {
            const box = document.querySelector<HTMLElement>('[data-script-scroll]')!;
            return box.scrollTop > 0;
          }),
        )
        .toBe(true);
      await script.evaluate((ta: HTMLTextAreaElement) => {
        const line2 = ta.value.indexOf('\n') + 1;
        ta.setSelectionRange(line2, line2);
      });
      await expect
        .poll(() =>
          page.evaluate(() => {
            const box = document.querySelector<HTMLElement>('[data-script-scroll]')!;
            return box.scrollTop;
          }),
        )
        .toBeLessThanOrEqual(40);

      // 3b) Deliberate inner scroll of .scriptScroll (hiding line 1 above scrollBox) is preserved
      //     across a small keyboard contraction (315 -> 305) instead of snapping scrollTop back to 0.
      await script.evaluate((ta: HTMLTextAreaElement) => {
        ta.setSelectionRange(0, 0);
      });
      await expect
        .poll(() =>
          page.evaluate(
            () => document.querySelector<HTMLElement>('[data-script-scroll]')!.scrollTop,
          ),
        )
        .toBe(0);
      await page.evaluate(() => {
        document.querySelector<HTMLElement>('[data-script-scroll]')!.scrollTop = 56;
      });
      await showKeyboard(page, 305, 10);
      await page.waitForTimeout(160);
      expect(
        await page.evaluate(
          () => document.querySelector<HTMLElement>('[data-script-scroll]')!.scrollTop,
        ),
      ).toBe(56);

      // 4) Tapping line 2 of a blurred long script places the caret on line 2 instead of scrolling
      //    away to the old caret at the bottom.
      await showKeyboard(page, 315, 10);
      await script.evaluate((ta: HTMLTextAreaElement) => {
        ta.setSelectionRange(ta.value.length, ta.value.length);
      });
      await page.getByLabel('Song title').tap();
      await page.evaluate(() => {
        const box = document.querySelector<HTMLElement>('[data-script-scroll]')!;
        box.scrollTop = 0;
        window.scrollTo(0, 0);
      });
      const line2Point = await page.evaluate(() => {
        const ta = document.querySelector<HTMLTextAreaElement>('textarea')!;
        const box = ta.getBoundingClientRect();
        const lh = parseFloat(getComputedStyle(ta).lineHeight) || 28;
        return { x: box.left + 32, y: box.top + lh * 1.5 };
      });
      await page.touchscreen.tap(line2Point.x, line2Point.y);
      await page.waitForTimeout(320);
      const tappedState = await page.evaluate(() => {
        const ta = document.querySelector<HTMLTextAreaElement>('textarea')!;
        const box = document.querySelector<HTMLElement>('[data-script-scroll]')!;
        const line1End = ta.value.indexOf('\n');
        const line2End = ta.value.indexOf('\n', line1End + 1);
        return {
          caret: ta.selectionStart,
          line1End,
          line2End,
          scrollTop: box.scrollTop,
        };
      });
      expect(tappedState.caret).toBeGreaterThan(tappedState.line1End);
      expect(tappedState.caret).toBeLessThanOrEqual(tappedState.line2End);
      expect(tappedState.scrollTop).toBeLessThanOrEqual(40);

      // 4b) Under forced-colors mode, tapping line 1 of a blurred script still hit-tests the mirror.
      await page.emulateMedia({ forcedColors: 'active' });
      await script.evaluate((ta: HTMLTextAreaElement) => {
        ta.setSelectionRange(ta.value.length, ta.value.length);
      });
      await page.getByLabel('Song title').tap();
      await page.evaluate(() => {
        const box = document.querySelector<HTMLElement>('[data-script-scroll]')!;
        box.scrollTop = 0;
        window.scrollTo(0, 0);
      });
      const line1Point = await page.evaluate(() => {
        const ta = document.querySelector<HTMLTextAreaElement>('textarea')!;
        const box = ta.getBoundingClientRect();
        const lh = parseFloat(getComputedStyle(ta).lineHeight) || 28;
        return { x: box.left + 32, y: box.top + lh * 0.5 };
      });
      await page.touchscreen.tap(line1Point.x, line1Point.y);
      const forcedCaret = await script.evaluate((ta: HTMLTextAreaElement) => ta.selectionStart);
      expect(forcedCaret).toBeLessThanOrEqual(tappedState.line1End);
      await page.emulateMedia({ forcedColors: 'none' });

      // 4c) Mid-contraction expansion back to 315px (after 2 frames, 3 frames, or 70ms) stops the
      //     obsolete contraction tween synchronously with zero extra scroll once already clear.
      await script.fill(wrapped);
      await expect(page.getByText('1 section · 4 bars · 4/4')).toBeVisible();
      await expect.poll(lastGlyphClearsScrim).toBe(true);
      for (const waitFrames of [2, 3, 0]) {
        await showKeyboard(page, 250, 10);
        if (waitFrames > 0) {
          await page.evaluate(
            (n: number) =>
              new Promise<void>((resolve) => {
                let left = n;
                const tick = () => {
                  left -= 1;
                  if (left <= 0) resolve();
                  else requestAnimationFrame(tick);
                };
                requestAnimationFrame(tick);
              }),
            waitFrames,
          );
        } else {
          await page.waitForTimeout(70);
        }
        await showKeyboard(page, 315, 10);
        const scrollAtExpand = await page.evaluate(() => window.scrollY);
        await page.waitForTimeout(160);
        const scrollAfterExpand = await page.evaluate(() => window.scrollY);
        expect(scrollAfterExpand).toBe(scrollAtExpand);
      }
      await showKeyboard(page, null);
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

      // 3. Gig View panel -> dragging across blank space leaves it open, then a clean tap dismisses it.
      await page.goto(`/charts/${fixture.first.chart.id}/play`);
      await pillAtRest(page);
      await page.getByRole('button', { name: /^View/ }).tap();
      await expect(page.locator('.pill-dock-stage')).toHaveAttribute('data-panel-open', 'true');
      const headingBox = (await page.locator('.sheet-heading').boundingBox())!;
      await page.mouse.move(headingBox.x + 12, headingBox.y + headingBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(headingBox.x + 62, headingBox.y + headingBox.height / 2, { steps: 5 });
      await page.mouse.up();
      await expect(page.locator('.pill-dock-stage')).toHaveAttribute('data-panel-open', 'true');
      await page.locator('.sheet-heading').tap();
      await expect(page.locator('.pill-dock-stage')).not.toHaveAttribute('data-panel-open');
    },
  );

  test('LayerMenu closes immediately when starting a draw gesture on the BeatPad', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await importMessyLibrary(page);
    await page.goto('/sheet-music');
    await pillAtRest(page);
    await page.getByText('3:4 Over-the-Bar Polyrhythm Breakdown').first().tap();
    const preview = page.getByRole('dialog');
    await atRest(preview);
    await preview.getByRole('button', { name: 'Edit', exact: true }).tap();
    const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
    await atRest(editor);

    // Select the polyrhythm layer, tap again to open its LayerMenu, then drag on the BeatPad.
    const layerTrigger = editor.getByRole('button', { name: /3 over 4/i }).first();
    await layerTrigger.tap();
    await layerTrigger.tap();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();

    const pad = editor.locator('[data-sheet-gesture]').first();
    const box = (await pad.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.5, { steps: 4 });
    await expect(menu).toHaveCount(0);
    await page.mouse.up();
  });

  test('DrumEditor with side video keeps outgoing swap-out body aligned on landscape and desktop', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 667, height: 375 });
    await mockYouTube(page);
    const fixture = setlistFixture();
    fixture.library.songs[0].youtubeId = 'aB3_dE-9xyZ';
    await page.goto('/settings/backup');
    await page.locator('input[type=file]').setInputFiles({
      name: 'video-swap.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(buildLocalBackup(fixture.library))),
    });
    await page.getByRole('button', { name: 'Import safely', exact: true }).click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Saved on this device' }),
    ).toBeVisible();

    await page.goto(`/charts/${fixture.first.chart.id}/edit`);
    await pillAtRest(page);
    await page.locator('.timeline-row').first().locator('[data-field="notes"]').tap();
    const section = page.getByRole('dialog');
    await atRest(section);
    await section.getByRole('button', { name: 'Add sheet music', exact: true }).tap();
    const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
    await atRest(editor);
    await editor.getByRole('button', { name: 'Video', exact: true }).tap();
    await expect(editor.locator('iframe')).toBeVisible();

    // Verify at both landscape phone (667x375) and desktop (1280x800) that the outgoing
    // swap-out body preserves --pill-sheet-inset-start and stays aligned within 1px.
    for (const viewport of [
      { width: 667, height: 375 },
      { width: 1280, height: 800 },
    ]) {
      await page.setViewportSize(viewport);
      await atRest(editor);
      const liveBodyX = await editor.evaluate((d) =>
        Math.round(d.querySelector('.pill-sheet-body')!.getBoundingClientRect().left),
      );
      await page.evaluate(() => {
        const w = window as unknown as { __swapOutBodyX?: number | null };
        w.__swapOutBodyX = null;
        const observer = new MutationObserver(() => {
          const body = document.querySelector<HTMLElement>('.pill-sheet-swap-out .pill-sheet-body');
          if (body && w.__swapOutBodyX === null) {
            w.__swapOutBodyX = Math.round(body.getBoundingClientRect().left);
            observer.disconnect();
          }
        });
        observer.observe(document.body, { childList: true, subtree: true });
      });
      await editor.getByRole('button', { name: 'Phrase', exact: true }).tap();
      const phrase = page.getByRole('dialog', { name: 'Phrase', exact: true });
      await atRest(phrase);
      const swapOutBodyX = await page.evaluate(
        () => (window as unknown as { __swapOutBodyX?: number | null }).__swapOutBodyX ?? null,
      );
      expect(swapOutBodyX).not.toBeNull();
      expect(Math.abs(swapOutBodyX! - liveBodyX)).toBeLessThanOrEqual(1);
      await phrase.locator('.pill-sheet-dismiss').tap();
      await expect(phrase).toHaveCount(0);
      await atRest(editor);
    }
  });
});

test.describe('reduced motion primitive contract', () => {
  test.use({
    viewport: { width: 360, height: 780 },
    hasTouch: true,
    isMobile: true,
    contextOptions: { reducedMotion: 'reduce' },
  });

  test('PillSheet open, holdHeight swipe drag, and close settle without collapsing under prefers-reduced-motion', async ({
    page,
  }) => {
    const fixture = setlistFixture();
    fixture.library.sheetMusic = Array.from({ length: 9 }, (_, i) => ({
      ...newDrumSheet('4/4'),
      name: `Pattern ${i + 1}`,
    }));
    await page.goto('/settings/backup');
    await page.locator('input[type=file]').setInputFiles({
      name: 'reduced-hold.json',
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
    const heldHeight = (await picker.boundingBox())!.height;

    // Filter down to 0 matches, then sample height mid-drag: must stay pinned to heldHeight.
    await picker.getByRole('searchbox').fill('zzzz-no-match');
    await atRest(picker);
    expect((await picker.boundingBox())!.height).toBeGreaterThanOrEqual(heldHeight - 1);

    const dragHeights = await picker.evaluate(async (dialog: HTMLDialogElement) => {
      const bar = dialog.querySelector('.pill-sheet-bar')!;
      const box = bar.getBoundingClientRect();
      const clientX = box.left + box.width / 2;
      const top = box.top + box.height / 2;
      const fire = (type: string, dy: number) => {
        const touch = { identifier: 21, target: bar, clientX, clientY: top + dy };
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.assign(event, {
          touches: type === 'touchend' ? [] : [touch],
          changedTouches: [touch],
        });
        bar.dispatchEvent(event);
      };
      fire('touchstart', 0);
      fire('touchmove', 42);
      const midH = Math.round(dialog.getBoundingClientRect().height);
      await new Promise((r) => setTimeout(r, 120));
      fire('touchend', 42);
      const endH = Math.round(dialog.getBoundingClientRect().height);
      return { midH, endH };
    });
    expect(dragHeights.midH).toBeGreaterThanOrEqual(heldHeight - 2);
    expect(dragHeights.endH).toBeGreaterThanOrEqual(heldHeight - 2);

    await picker.locator('.pill-sheet-dismiss').tap();
    await expect(picker).toHaveCount(0);
    await atRest(section);
    await seeWhatIsThere(page);
    await section.getByRole('button', { name: 'Cancel', exact: true }).tap();
    await expect(page.locator('dialog.pill-sheet[open]')).toHaveCount(0);
  });
});
