import { expect, test, type Locator, type Page } from '@playwright/test';
import { newDrumSheet } from '../src/lib/drums';
import { openChart } from './chart-fixture';
import { moreAction, pillAtRest, skipOnboarding } from './pill-helpers';
import { keyboardFixture, showKeyboard, type KeyboardWindow } from './keyboard-fixture';

test.beforeEach(({ page }) => skipOnboarding(page));

type Frame = { dockBottom: number; copyBottom: number | null; dockShown: boolean };
type FrameWindow = Window & { dockFrames: Frame[]; stopFrames: () => void };

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

/** Note where the dock and any closing sheet's copy stand on every frame. */
async function watchFrames(page: Page) {
  await page.evaluate(() => {
    const target = window as unknown as FrameWindow;
    target.dockFrames = [];
    let frame = 0;
    const look = () => {
      const dock = document.querySelector('.pill-dock-stage .pill-dock');
      const copy = document.querySelector('.pill-sheet-ghost');
      if (dock)
        target.dockFrames.push({
          dockBottom: dock.getBoundingClientRect().bottom,
          copyBottom: copy?.getBoundingClientRect().bottom ?? null,
          dockShown: getComputedStyle(dock).opacity !== '0',
        });
      frame = requestAnimationFrame(look);
    };
    target.stopFrames = () => cancelAnimationFrame(frame);
    look();
  });
  return () =>
    page.evaluate(() => {
      const target = window as unknown as FrameWindow;
      target.stopFrames();
      return target.dockFrames;
    });
}

test('the dock stays on screen through page changes', async ({ page }) => {
  await page.goto('/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  const stop = await watchFrames(page);
  await page.getByRole('link', { name: /^Sheet/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sheet' })).toBeVisible();
  await page.waitForTimeout(400);
  await page.getByRole('link', { name: 'Back to Settings', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await page.waitForTimeout(400);
  const frames = await stop();
  expect(Math.max(...frames.map((frame) => frame.dockBottom))).toBeLessThanOrEqual(844);
});

test(
  'opening section notes keeps the sheet on screen and reveals the field before landing',
  { tag: '@safari' },
  async ({ page }) => {
    await keyboardFixture(page);
    await openChart(page, false, (chart) => {
      const section = chart.content.sections[0];
      section.notes = 'Cross-stick';
      section.sheets = [{ ...newDrumSheet('4/4'), name: 'Groove' }];
    });
    // Start observing before the tap. On a busy device a round trip through
    // the test runner after focus can miss the entire opening spring.
    const recording = page.evaluate(async () => {
      const field = await new Promise<HTMLTextAreaElement>((resolve) => {
        document.addEventListener('focusin', function onFocus(event) {
          if (!(event.target instanceof HTMLTextAreaElement)) return;
          document.removeEventListener('focusin', onFocus);
          resolve(event.target);
        });
      });
      await new Promise(requestAnimationFrame);
      const dialog = field.closest('dialog')!;
      const body = field.closest('.pill-sheet-body')!;
      const group = field.closest('[data-field-group]')!;
      // WebKit can scroll a focused field while the body is still only pill-sized,
      // even with preventScroll. Then the keyboard contracts the visible area.
      body.scrollTop += field.getBoundingClientRect().top - body.getBoundingClientRect().top;
      (window as unknown as KeyboardWindow).testKeyboard(360);
      const samples = [];
      const deadline = performance.now() + 5000;
      do {
        // Sample after ResizeObserver has revealed the field for this paint.
        await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
        const box = body.getBoundingClientRect();
        const input = group.getBoundingClientRect();
        samples.push({
          sheetTop: dialog.getBoundingClientRect().top,
          bodyHeight: box.height,
          topDelta: box.top - input.top,
          bottomDelta: input.bottom - box.bottom,
          fieldVisible: input.top >= box.top - 1 && input.bottom <= box.bottom + 1,
        });
      } while (
        (dialog.dataset.morphing || dialog.getBoundingClientRect().bottom > 360) &&
        performance.now() < deadline
      );
      return samples;
    });
    await page.locator('.timeline-row').first().locator('[data-field="notes"]').tap();
    const frames = await recording;
    await expect(page.getByLabel('Section notes')).toBeFocused();
    expect(Math.min(...frames.map((frame) => frame.sheetTop))).toBeGreaterThanOrEqual(0);
    const landed = frames.at(-1)!;
    expect(landed.fieldVisible, JSON.stringify(landed)).toBe(true);
    // A stalled tab can skip straight from a pill-sized body to landing.
    const previous = frames.at(-2);
    if (previous && previous.bodyHeight >= landed.bodyHeight)
      expect(previous.fieldVisible, JSON.stringify(previous)).toBe(true);
  },
);

// A keyboard-sized target left the new page far below its destination,
// then snapped it upwards when the spring released the inline height.
for (const scenario of ['Section notes', 'Phrase text']) {
  test(`${scenario} switches pages without dipping as the keyboard closes`, async ({ page }) => {
    await keyboardFixture(page);
    const section = scenario === 'Section notes';
    const keyboardTop = section ? 560 : 508;
    if (section) {
      await page.setViewportSize({ width: 430, height: 932 });
      await openChart(page, false, (chart) => {
        chart.content.sections[0].sheets = [{ ...newDrumSheet('4/4'), name: 'Groove' }];
      });
      await page.locator('.timeline-row').first().locator('[data-field="notes"]').tap();
      await expect(page.getByRole('dialog')).not.toHaveAttribute('data-morphing');
      const notes = page.getByLabel('Section notes');
      await notes.evaluate((el) => el.blur());
      await notes.tap();
    } else {
      await page.goto('/sheet-music');
      await page.getByRole('button', { name: 'New score', exact: true }).first().tap();
      await page.getByRole('button', { name: 'Phrase', exact: true }).tap();
      const phrase = page.getByRole('dialog', { name: 'Phrase', exact: true });
      await phrase.getByRole('button', { name: 'Text', exact: true }).tap();
      await phrase.getByLabel('Your own text').tap();
    }
    const dialog = page.getByRole('dialog').last();
    await showKeyboard(page, keyboardTop);
    await expect
      .poll(() => dialog.evaluate((d) => d.getBoundingClientRect().bottom))
      .toBeLessThanOrEqual(keyboardTop);
    const button = dialog.getByRole('button', { name: section ? /^Vocal entry/ : /^Tempo$/ });
    const path = await button.evaluate(async (tab: HTMLButtonElement) => {
      const sheet = tab.closest('dialog')!;
      const top = () => sheet.getBoundingClientRect().top;
      const positions = [top()];
      tab.click();
      await new Promise(requestAnimationFrame);
      (window as unknown as KeyboardWindow).testKeyboard(null);
      do {
        await new Promise(requestAnimationFrame);
        positions.push(top());
      } while (sheet.style.height || sheet.dataset.keyboard === 'true');
      return positions;
    });
    await expect(
      dialog.getByRole('button', { name: section ? 'Done' : 'Write tempo', exact: true }),
    ).toBeVisible();
    expect(Math.max(...path)).toBeLessThanOrEqual(Math.max(path[0], path.at(-1)!) + 1);
  });
}

for (const action of ['Cancel timing', 'Expand all types', 'Expand while closing']) {
  test(`${action} releases the sheet anchor during keyboard dismissal`, async ({ page }) => {
    // Leave room for the inline controls to grow when the type rail expands.
    const timing = action === 'Cancel timing';
    await page.setViewportSize({ width: 430, height: timing ? 932 : 1280 });
    // Focus queues viewport frames. Install the clock before any can escape to real time.
    await page.clock.install();
    await keyboardFixture(page);
    await openChart(page, false, (chart) => {
      chart.content.sections[0].sheets = (
        timing
          ? ['Groove', 'Fill', 'Break', 'Build', 'Drop', 'Drive', 'Stop', 'Ending']
          : ['Groove']
      ).map((name) => ({
        ...newDrumSheet('4/4'),
        name,
      }));
    });
    await page.locator('.timeline-row').first().locator('[data-field="notes"]').tap();
    const sheet = page.getByRole('dialog');
    await expect(sheet).not.toHaveAttribute('data-morphing');
    if (timing) {
      await sheet.getByRole('button', { name: 'Fermata', exact: true }).tap();
      await sheet.getByRole('button', { name: /^Hold timing/ }).tap();
      await expect.poll(() => sheet.evaluate((d) => !d.style.height)).toBe(true);
    } else await sheet.getByLabel('Section notes').evaluate((el) => el.blur());
    if (timing) await sheet.getByLabel(/Timestamp when/).tap();
    else await sheet.getByLabel('Section notes').tap();
    await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1000));
    const keyboardTop = timing ? 560 : 900;
    await showKeyboard(page, keyboardTop);
    await page.clock.runFor(400);
    const bottomOf = () => sheet.evaluate((d) => d.getBoundingClientRect().bottom);
    expect(await bottomOf()).toBeLessThanOrEqual(keyboardTop);
    if (action === 'Expand all types') {
      await sheet.getByRole('button', { name: /All types/ }).tap();
      await page.clock.runFor(600);
    }
    const topOf = () => sheet.evaluate((d) => d.getBoundingClientRect().top);
    const path = [await topOf()];
    await sheet.evaluate((d, action) => {
      if (action === 'Cancel timing')
        d.querySelector<HTMLButtonElement>('.pill-sheet-dismiss')!.click();
      else (document.activeElement as HTMLElement).blur();
    }, action);
    const startBottom = await bottomOf();
    await showKeyboard(page, null);
    let expanded = action !== 'Expand while closing';
    for (let step = 0; step < 80; step++) {
      await page.clock.runFor(16);
      if (!expanded && (await bottomOf()) !== startBottom) {
        expanded = true;
        await sheet.evaluate((d) => {
          Array.from(d.querySelectorAll('button'))
            .find((b) => b.textContent?.includes('All types'))!
            .click();
        });
      }
      path.push(await topOf());
      const done = await sheet.evaluate((d) => d.dataset.keyboard !== 'true' && !d.style.height);
      if (done && expanded) break;
    }
    // The extra height must be revealed during the glide, not all at once at the end.
    expect(
      path.some((y) => y < path[0] && y > path.at(-1)!),
      `path=${JSON.stringify(path.map(Math.round))}`,
    ).toBe(true);
  });
}

test('moving to the next section keeps scrolled notes above the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await keyboardFixture(page);
  await openChart(page, false, (chart) => {
    for (const section of chart.content.sections)
      section.sheets = ['Groove', 'Fill'].map((name) => ({ ...newDrumSheet('4/4'), name }));
  });
  await page.locator('.timeline-row').first().locator('[data-field="notes"]').tap();
  await showKeyboard(page, 340);
  const sheet = page.getByRole('dialog');
  const notes = sheet.getByLabel('Section notes');
  await expect(sheet).not.toHaveAttribute('data-morphing');
  await expect(notes).toBeInViewport({ ratio: 1 });
  await sheet.getByRole('button', { name: 'Save and next section' }).tap();
  await expect(sheet.getByText(/2 of 3/)).toBeVisible();
  await expect(notes).toBeFocused();
  await expect(notes).toBeInViewport({ ratio: 1 });
});

async function expectRowSpring(button: Locator) {
  const path = await button.evaluate(async (button: HTMLElement) => {
    const d = button.closest('dialog')!;
    const top = () => d.getBoundingClientRect().top;
    const positions = [top()];
    button.click();
    do {
      await new Promise(requestAnimationFrame);
      positions.push(top());
    } while (d.style.height);
    return positions;
  });
  // A disclosure can open while a previous spring is still travelling.
  // The sheet should slow into its new size, never snap there on release.
  const [low, high] = [path[0], path.at(-1)!].sort((a, b) => a - b);
  expect(path.some((y) => y > low && y < high)).toBe(true);
  const steps = path.slice(1).map((y, i) => Math.abs(y - path[i]));
  expect(steps.at(-1)!).toBeLessThan(Math.max(...steps));
}

for (const action of ['Change metre', 'Clear tempo']) {
  test(`${action} springs to fit the new rows without changing pages`, async ({ page }) => {
    await page.setViewportSize({ width: 430, height: action === 'Change metre' ? 1280 : 932 });
    await openChart(page, false);
    const sheet = page.getByRole('dialog');
    if (action === 'Change metre') {
      await page.locator('.timeline-row').first().locator('[data-field="notes"]').tap();
    } else {
      await page.getByRole('button', { name: /^Audio/ }).tap();
      await page.getByRole('button', { name: /^Preview and tempo details/ }).tap();
    }
    const button = sheet.getByRole('button', {
      name: action === 'Change metre' ? '3/4' : 'Clear',
      exact: true,
    });
    await expect(button).toBeVisible();
    await expect.poll(() => sheet.evaluate((d) => !d.style.height)).toBe(true);
    await expectRowSpring(button);
  });
}

test('Drum key and Swing controls resize the score preview smoothly', async ({ page }) => {
  await openChart(page, false, (chart) => {
    chart.content.sections[0].sheets = [{ ...newDrumSheet('4/4'), name: 'Groove' }];
  });
  await page
    .getByRole('button', { name: /^Preview Groove/ })
    .first()
    .tap();
  const sheet = page.getByRole('dialog');
  await expect(sheet).not.toHaveAttribute('data-morphing');
  const key = sheet.locator('summary', { hasText: 'Drum key' });
  await page.clock.install();
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1000));
  await sheet.getByRole('button', { name: /^Tempo/ }).evaluate((b: HTMLButtonElement) => b.click());
  await page.clock.runFor(64);
  await page.clock.resume();
  await expectRowSpring(key);
  await expectRowSpring(key);
  // Swing adds a row to the footer, outside the scrolling sheet body.
  await expectRowSpring(sheet.getByRole('button', { name: 'Swing', exact: true }));
});

for (const direction of ['down', 'up'] as const) {
  test(`a swipe ${direction} takes over a changing sheet and holds it under the finger`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 430, height: 932 });
    await openChart(page, false);
    await page.locator('.timeline-row').first().locator('[data-field="notes"]').tap();
    const sheet = page.getByRole('dialog');
    await expect(sheet).not.toHaveAttribute('data-morphing');
    if (direction === 'up') {
      await sheet.getByRole('button', { name: /All types/ }).tap();
      await expect.poll(() => sheet.evaluate((d) => !d.style.height)).toBe(true);
    }
    const held = await sheet
      .getByRole('button', { name: direction === 'down' ? /All types/ : /Compact/ })
      .evaluate(
        async (button: HTMLButtonElement, offset) => {
          const d = button.closest('dialog')!;
          const bar = d.querySelector('.pill-sheet-bar')!;
          const top = () => d.getBoundingClientRect().top;
          const y = bar.getBoundingClientRect().top;
          const touch = (type: string, offset: number) => {
            const point = new Touch({ identifier: 1, target: bar, clientY: y + offset });
            bar.dispatchEvent(
              new TouchEvent(type, {
                bubbles: true,
                cancelable: true,
                touches: [point],
                changedTouches: [point],
              }),
            );
          };
          const start = top();
          button.click();
          while (top() === start) await new Promise(requestAnimationFrame);
          touch('touchstart', 0);
          const before = top();
          touch('touchmove', offset);
          const resting = top();
          await new Promise((r) => setTimeout(r, 500));
          const end = top();
          touch('touchcancel', offset);
          return { followsFinger: (resting - before) * offset > 0, drift: Math.abs(end - resting) };
        },
        direction === 'down' ? 40 : -40,
      );
    expect(held.followsFinger).toBe(true);
    expect(held.drift).toBeLessThan(1);
  });
}

test('a suggestion row arriving mid-glide moves with the keyboard', async ({ page }) => {
  await keyboardFixture(page);
  await page.goto('/setlists');
  await page.getByRole('button', { name: 'New setlist', exact: true }).first().tap();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('textbox').first()).toBeFocused();
  await expect(sheet).not.toHaveAttribute('data-morphing');
  await page.clock.install();
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1000));
  const bottom = () => sheet.evaluate((d) => d.getBoundingClientRect().bottom);
  await showKeyboard(page, 552);
  await page.clock.runFor(112);
  const before = await bottom();
  await showKeyboard(page, 508);
  await page.clock.runFor(16);
  const after = await bottom();
  await page.clock.runFor(400);
  const end = await bottom();
  expect(before - after).toBeLessThan((before - end) / 2);
  expect(end).toBeLessThanOrEqual(508);
});

test('switching keyboard layouts while typing glides from the current position', async ({
  page,
}) => {
  await keyboardFixture(page);
  await page.goto('/setlists');
  await page.getByRole('button', { name: 'New setlist', exact: true }).first().tap();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('textbox').first()).toBeFocused();
  await expect(dialog).not.toHaveAttribute('data-morphing');
  await page.clock.install();
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1000));
  const bottom = () => dialog.evaluate((d) => d.getBoundingClientRect().bottom);
  await showKeyboard(page, 480);
  await page.clock.runFor(400);
  const path = [await bottom()];
  await showKeyboard(page, 300);
  for (let step = 0; step < 30; step++) {
    await page.clock.runFor(16);
    path.push(await bottom());
  }
  expect(
    path.some((y) => y < path[0] && y > path.at(-1)!),
    `path=${JSON.stringify(path.map(Math.round))}`,
  ).toBe(true);
  expect(path.at(-1)).toBeLessThanOrEqual(300);
  expect(path).toEqual([...path].sort((a, b) => b - a));
});

for (const { width, height, keyboardTop } of [
  { width: 390, height: 844, keyboardTop: 360 },
  { width: 820, height: 1180, keyboardTop: 780 },
]) {
  test(`the score name stays still as the keyboard moves at ${width}×${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await keyboardFixture(page);
    await page.goto('/sheet-music');
    await page.getByRole('button', { name: 'New score', exact: true }).first().tap();
    const editor = page.getByRole('dialog', { name: 'Write sheet music' });
    const name = editor.getByLabel('Sheet name');
    await expect(editor).not.toHaveAttribute('data-morphing');
    await name.tap();
    const path = await name.evaluate(async (field, keyboardTop) => {
      const top = () => field.getBoundingClientRect().top;
      const positions = [top()];
      for (const height of [keyboardTop, null]) {
        if (height === null) field.blur();
        (window as unknown as KeyboardWindow).testKeyboard(height);
        const start = performance.now();
        do {
          await new Promise(requestAnimationFrame);
          positions.push(top());
        } while (performance.now() - start < 400);
      }
      return positions;
    }, keyboardTop);
    expect(Math.max(...path) - Math.min(...path)).toBeLessThanOrEqual(1);
  });
}

test('a keyboard resize keeps the end of a tall lyrics field in view', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 560 });
  await keyboardFixture(page);
  await openChart(page, false);
  await moreAction(page, /^(Add|Edit) lyrics/);
  const field = page.getByLabel('Song lyrics', { exact: true });
  await expect(field).toBeFocused();
  const dialog = page.getByRole('dialog');
  await expect(dialog).not.toHaveAttribute('data-morphing');
  await page.clock.install();
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1000));
  await showKeyboard(page, 300);
  await page.clock.runFor(400);
  const before = await field.evaluate((textarea) => {
    const body = textarea.closest('.pill-sheet-body')!;
    body.scrollTop = body.scrollHeight;
    return textarea.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom;
  });
  await showKeyboard(page, 288);
  await page.clock.runFor(400);
  const after = await field.evaluate((textarea) => {
    const body = textarea.closest('.pill-sheet-body')!;
    return textarea.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom;
  });
  expect(before).toBeLessThanOrEqual(1);
  expect(after).toBeLessThanOrEqual(1);
});

test('a sheet closed with the keyboard up comes down to meet the dock', async ({ page }) => {
  await keyboardFixture(page);
  await page.goto('/setlists');
  await page.getByRole('button', { name: 'New setlist', exact: true }).first().click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('textbox').first().click();
  await showKeyboard(page, 480);
  await page.waitForTimeout(500);
  const stop = await watchFrames(page);
  await page.keyboard.press('Escape');
  await showKeyboard(page, null);
  await expect(sheet).toHaveCount(0);
  await expect(page.locator('.pill-sheet-ghost')).toHaveCount(0);
  const landing = (await stop()).filter((frame) => frame.copyBottom !== null && frame.dockShown);
  expect(landing.length).toBeGreaterThan(0);
  // The two meet as one surface, rather than the copy fading away in mid-air.
  for (const frame of landing)
    expect(Math.abs(frame.copyBottom! - frame.dockBottom)).toBeLessThan(20);
});

test('focus mode moves the chart one way only, in and out', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New chart', exact: true }).first().click();
  await page.getByLabel('Song name').fill('Harbour lights');
  await page.getByRole('button', { name: /^Quick input/ }).click();
  await page.getByLabel('Arrangement script').fill('intro 8\nchorus 8');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  const row = page.locator('.timeline-row').first();
  await expect(row).toBeVisible();
  await pillAtRest(page);
  const path = async (name: string) => {
    const watcher = await row.evaluateHandle((node) => {
      const seen: number[] = [];
      let on = true;
      const look = () => {
        seen.push(node.getBoundingClientRect().top);
        if (on) requestAnimationFrame(look);
      };
      look();
      return {
        stop: () => {
          on = false;
          seen.push(node.getBoundingClientRect().top);
          return seen;
        },
      };
    });
    await page.getByRole('button', { name, exact: true }).click();
    await pillAtRest(page);
    return watcher.evaluate((w) => w.stop());
  };
  const entering = await path('Focus view');
  expect(entering.at(-1)).toBeLessThan(entering[0]);
  expect(Math.max(...entering)).toBeLessThan(entering[0] + 1);
  const leaving = await path('Exit focus view');
  expect(leaving.at(-1)).toBeGreaterThan(leaving[0]);
  expect(Math.min(...leaving)).toBeGreaterThan(leaving[0] - 1);
});
