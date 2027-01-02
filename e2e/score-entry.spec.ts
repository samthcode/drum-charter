import { expect, test, type Locator, type Page } from '@playwright/test';
import { buildLocalBackup } from '../src/lib/library-store';
import { createDemo } from '../src/lib/demo';
import { emptyLibrary, newSection } from '../src/lib/model';

const button = (scope: Page | Locator, name: string) =>
  scope.getByRole('button', { name, exact: true });
const editorOf = (page: Page) =>
  page.getByRole('dialog', { name: 'Write sheet music', exact: true });

async function newScore(page: Page) {
  await page.goto('/sheet-music');
  await button(page, 'New score').first().click();
  return editorOf(page);
}
const stave = (editor: Locator) => editor.getByRole('group', { name: 'Stave', exact: true });
/** The notes of the current beat, as a screen reader hears them. */
const written = (editor: Locator, notes: string | RegExp) =>
  expect(editor.getByText(/^Bar \d+, beat/)).toHaveText(notes);
/** The left of a beat and the middle of the stave, where the drummer would point. */
async function onStave(editor: Locator, beat: number, along: number) {
  const beats = (await button(editor, `Beat ${beat}`).boundingBox())!;
  const lines = (await stave(editor).boundingBox())!;
  return { x: beats.x + beats.width * along, y: lines.y + lines.height / 2 };
}
async function dragStave(
  page: Page,
  editor: Locator,
  from: [number, number],
  to: [number, number],
) {
  const a = await onStave(editor, ...from);
  const b = await onStave(editor, ...to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
}

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('a notice leaves the next tap free, even over the score title', async ({ page }) => {
    const editor = await newScore(page);
    const title = editor.getByRole('textbox', { name: 'Sheet name' });
    const status = editor.getByRole('status');
    await button(editor, 'Snare').tap();
    await button(editor, 'Copy beat 1').tap();
    await expect(status).toHaveText('Copied beat 1');
    await button(editor, 'Paste 1 beat').tap();
    await expect(status).toContainText('Already here');
    await title.tap();
    await expect(title).toBeFocused();
    await expect(status).toBeEmpty();
    await button(editor, 'Paste 1 beat').tap();
    await expect(status).toContainText('Already here');
    await button(editor, 'Kick').tap();
    await expect(button(editor, 'Kick')).toHaveAttribute('aria-pressed', 'true');
  });

  test('a second hi-hat and the first kick reach the pad with a beat ready to paste', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    const editor = await newScore(page);
    const tapLane = async (name: string, fraction: number) => {
      const pad = (await editor.locator('[data-sheet-gesture="pad"]').boundingBox())!;
      const lane = (await editor.getByText(name, { exact: true }).boundingBox())!;
      await page.touchscreen.tap(pad.x + pad.width * fraction, lane.y + lane.height / 2);
    };
    await button(editor, 'Snare').tap();
    await button(editor, 'Copy beat 1').tap();
    await button(editor, 'Beat 2').tap();
    await tapLane('HH', 1 / 4);
    await expect(button(editor, 'Fill bar · Hi-hat')).toBeVisible();
    await tapLane('HH', 3 / 4);
    await expect(editor.locator('svg[data-note^="hat"]')).toHaveCount(2);
    await button(editor, 'Beat 3').tap();
    await button(editor, '1/16').tap();
    await tapLane('KK', 1 / 8);
    await written(editor, /beat 3, 1 of 4 Kick/);

    // On a crowded side-kit beat the clipboard must leave empty lanes tappable.
    await page.setViewportSize({ width: 375, height: 667 });
    await button(editor, 'Kit beside stave').tap();
    await tapLane('HH', 1 / 8);
    await tapLane('FT', 1 / 8);
    await tapLane('SN', 3 / 8);
    await tapLane('KK', 5 / 8);
    await tapLane('HT', 5 / 8);
    await expect(button(editor, 'Fill bar · High tom')).toBeVisible();
    await tapLane('HH', 5 / 8);
    await expect(button(editor, 'Fill bar · Hi-hat')).toBeVisible();
    await tapLane('HH', 7 / 8);
    await expect(editor.locator('svg[data-note^="hat"]')).toHaveCount(3);
    await written(editor, /beat 3, .*High tom/);

    await button(editor, 'Beat 4').tap();
    await button(editor, 'Triplets').tap();
    await tapLane('KK', 1 / 6);
    await tapLane('SN', 1 / 2);
    await tapLane('HH', 5 / 6);
    await expect(button(editor, 'Fill bar · Hi-hat')).toBeVisible();
    await tapLane('HT', 1 / 6);
    await written(editor, /beat 4, .*High tom/);
  });

  test('a full space above Ride enters Crash and a half space enters hi-hat', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const editor = await newScore(page);
    await button(editor, 'Ride').tap();
    await button(editor, 'Mid tom').tap();

    const pad = editor.locator('[data-sheet-gesture="pad"]');
    const centre = async (drum: string) => {
      const box = (await pad.locator(`svg[data-note^="${drum}"]`).boundingBox())!;
      return box.y + box.height / 2;
    };
    const ride = await centre('ride');
    const space = (await centre('mid')) - ride;
    const box = (await pad.boundingBox())!;
    const second = box.x + box.width * 0.75;
    await page.touchscreen.tap(second, ride - space);
    await page.touchscreen.tap(second, ride - space / 2);
    await written(editor, /2 of 2 Crash and Hi-hat$/);
    expect((ride - (await centre('crash'))) / space).toBeCloseTo(1);
    expect((ride - (await centre('hat'))) / space).toBeCloseTo(0.5);
  });

  test('a lane label changes its active hit and sets the sound for new hits', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    const editor = await newScore(page);
    await expect(editor).not.toHaveAttribute('data-morphing');
    const pad = editor.locator('[data-sheet-gesture="pad"]');
    const tap = async (label: string, step: number) => {
      const r = (await pad.boundingBox())!;
      const lane = (await editor.getByText(label, { exact: true }).boundingBox())!;
      expect(lane.x + lane.width).toBeLessThanOrEqual(r.x);
      await page.touchscreen.tap(r.x + (r.width * (step + 0.5)) / 2, lane.y + lane.height / 2);
    };
    await button(editor, 'Hi-hat · switch to Open hat').tap();
    await expect(button(editor, 'Undo hit or change')).toBeDisabled();
    await tap('OH', 0);
    await tap('OH', 1);
    await button(editor, 'Open hat · switch to Half-open hi-hat').tap();
    await written(editor, /1 of 2 Open hat, 2 of 2 half-open Hi-hat/);
    await button(editor, 'Half-open hi-hat · switch to Hi-hat').tap();
    await written(editor, /1 of 2 Open hat, 2 of 2 Hi-hat$/);
    await button(editor, 'Undo hit or change').tap();
    await written(editor, /1 of 2 Open hat, 2 of 2 half-open Hi-hat/);
    await expect(button(editor, 'Half-open hi-hat · switch to Hi-hat')).toBeVisible();
    await tap('½H', 1);
    await written(editor, /beat 1, 1 of 2 Open hat$/);

    await button(editor, 'Beat 2').tap();
    await button(editor, 'Crash 2 · switch to Splash').tap();
    await tap('SP', 0);
    await button(editor, 'Crash · switch to China').tap();
    await tap('CH', 1);
    await written(editor, /1 of 2 Splash, 2 of 2 China/);
    await button(editor, 'Beat 3').tap();
    await button(editor, 'Ride · switch to Ride bell').tap();
    await tap('RB', 0);
    await button(editor, 'High tom · switch to Cowbell').tap();
    await tap('CB', 1);
    await written(editor, /1 of 2 Ride bell, 2 of 2 Cowbell/);
    await button(editor, 'Beat 4').tap();
    await tap('SP', 0);
    await tap('HH', 1);
    await written(editor, /1 of 2 Splash, 2 of 2 Hi-hat/);
  });

  test('switching Crash 2 preserves the count, accent and other notes through Undo and Redo', async ({
    page,
  }) => {
    const editor = await newScore(page);
    const tap = (name: string) => button(editor, name).tap();
    await tap('Show extra kit');
    await tap('Crash 2');
    await tap('Beat 1 step 2 · &');
    await tap('Kick');
    await tap('Accent');
    await tap('Crash 2');
    await tap('Accent');
    await tap('Crash 2 · switch to Splash');
    const switched = /1 of 2 Crash 2, 2 of 2 accent Splash and Kick$/;
    await written(editor, switched);
    await expect(button(editor, 'Fill bar · Splash')).toBeVisible();
    await tap('Undo hit or change');
    await written(editor, /1 of 2 Crash 2, 2 of 2 accent Crash 2 and Kick$/);
    await expect(button(editor, 'Crash 2 · switch to Splash')).toBeVisible();
    await tap('Redo hit or change');
    await written(editor, switched);
    await tap('Beat 1 step 1 · 1');
    await tap('Crash 2 · switch to Splash');
    await written(editor, /1 of 2 Splash, 2 of 2 accent Splash and Kick$/);
  });

  test('two sounds already sharing a line stay intact when choosing the next sound', async ({
    page,
  }) => {
    const editor = await newScore(page);
    await button(editor, 'Show extra kit').tap();
    await button(editor, 'Crash 2').tap();
    await button(editor, 'Splash').tap();
    await button(editor, 'Crash 2 · switch to Splash').tap();
    await written(editor, /1 of 2 Crash 2 and Splash$/);
    await button(editor, 'Undo hit or change').tap();
    await written(editor, /1 of 2 Crash 2$/);
  });

  test('Fill and locked counts follow the chosen hi-hat sound', async ({ page }) => {
    const editor = await newScore(page);
    await button(editor, 'Hi-hat · switch to Open hat').tap();
    await button(editor, 'Open hat · switch to Half-open hi-hat').tap();
    await button(editor, 'Lock instrument · Half-open hi-hat').tap();
    await button(editor, 'Beat 1 step 1 · 1').tap();
    await written(editor, /1 of 2 half-open Hi-hat/);
    await button(editor, 'Fill bar · Half-open hi-hat').tap();
    await written(editor, /1 of 2 half-open Hi-hat, 2 of 2 half-open Hi-hat/);
    await button(editor, 'Undo hit or change').tap();
    await written(editor, /1 of 2 half-open Hi-hat$/);
  });

  test('the side kit keeps the lane switches and counts usable on a small phone', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const editor = await newScore(page);
    await button(editor, 'Kit beside stave').tap();
    await button(editor, 'Kick').tap();
    await button(editor, 'Duplicate bar').tap();
    await button(editor, '1/32').tap();
    await button(editor, 'Crash 2 · switch to Splash').tap();
    await expect(button(editor, 'Fill bar · Splash')).toBeVisible();
    await button(editor, 'Lock instrument · Splash').tap();
    const counts = editor.getByRole('group', { name: 'Count', exact: true });
    await counts.getByRole('button').last().tap();
    await written(editor, /8 of 8 Splash/);
    await expect(button(editor, 'Repeat beat')).toBeInViewport();
    await button(editor, 'Bar 2').tap();
    await expect(button(editor, 'Copy bar 2')).toBeEnabled();
  });

  test('either end of the kit switch changes layers, including in the slim side kit', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    const editor = await newScore(page);
    await expect(editor).not.toHaveAttribute('data-morphing');
    const toggle = async (label: string, fraction: number) => {
      const target = button(editor, label);
      const box = (await target.boundingBox())!;
      await target.tap({ position: { x: box.width * fraction, y: box.height / 2 } });
    };
    await toggle('Show extra kit', 0.15);
    await expect(button(editor, 'Cowbell')).toBeVisible();
    await toggle('Show main kit', 0.85);
    await expect(button(editor, 'Crash')).toBeVisible();
    await button(editor, 'Slim drum kit').tap();
    await button(editor, 'Kit beside stave').tap();
    await toggle('Show drums · page 2 of 2', 0.15);
    await expect(button(editor, 'Cowbell')).toBeVisible();
    await button(editor, 'Cowbell').focus();
    await page.keyboard.press('Tab');
    await expect(button(editor, 'Show drums · page 1 of 2')).toBeFocused();
    await page.keyboard.press('Space');
    await expect(button(editor, 'Open hat')).toBeVisible();
    await expect(button(editor, 'Undo hit or change')).toBeDisabled();
  });

  test('swiping the palette switches layers without adding notes', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const editor = await newScore(page);
    await expect(editor).not.toHaveAttribute('data-morphing');
    const kit = editor.getByRole('group', { name: 'Drum kit' });
    const cdp = await page.context().newCDPSession(page);
    const swipe = async (direction: number) => {
      const r = (await kit.boundingBox())!;
      const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', dx = 0) =>
        cdp.send('Input.dispatchTouchEvent', {
          type,
          touchPoints:
            type === 'touchEnd' ? [] : [{ x: r.x + r.width / 2 + dx * direction, y: r.y + 20 }],
        });
      await touch('touchStart');
      for (let i = 1; i <= 5; i++) await touch('touchMove', i * 16);
      await touch('touchEnd');
    };
    await swipe(-1);
    await expect(button(editor, 'Cowbell')).toBeVisible();
    await expect(button(editor, 'Undo hit or change')).toBeDisabled();
    // The first tap after a flick should play the new drum.
    await button(editor, 'Cowbell').tap();
    await written(editor, /Cowbell/);
    await swipe(1);
    await expect(button(editor, 'Crash')).toBeVisible();
    await button(editor, 'Undo hit or change').tap();
    await expect(button(editor, 'Undo hit or change')).toBeDisabled();
  });

  test('note and count actions share a busy beat without covering the note', async ({ page }) => {
    const editor = await newScore(page);
    await button(editor, '1/32').tap();
    await button(editor, 'Kick').tap();
    const fill = button(editor, 'Fill bar · Kick');
    await expect(fill).toBeVisible();
    const note = editor.locator('svg[data-note="kick0"]');
    const tools = editor.getByRole('group', { name: 'Beat tools' });
    const focus = tools.getByRole('button').last();
    await expect(focus).toHaveAccessibleName('Focus');
    const repeat = button(editor, 'Repeat beat');
    const counts = editor.getByRole('group', { name: 'Count', exact: true });
    const targets = [fill, focus, repeat, counts, note];
    const boxes = await Promise.all(targets.map(async (target) => (await target.boundingBox())!));
    // The two actions flank the counts, leaving every step available.
    const [, right, left, row] = boxes;
    expect(left.x + left.width).toBeLessThanOrEqual(row.x);
    expect(right.x).toBeGreaterThanOrEqual(row.x + row.width);
    for (const action of [left, right]) {
      const centre = action.y + action.height / 2;
      expect(centre).toBeGreaterThan(row.y);
      expect(centre).toBeLessThan(row.y + row.height);
    }
    for (const [index, a] of boxes.entries()) {
      for (const b of boxes.slice(index + 1)) {
        expect(
          a.x + a.width <= b.x ||
            b.x + b.width <= a.x ||
            a.y + a.height <= b.y ||
            b.y + b.height <= a.y,
        ).toBe(true);
      }
    }
    await button(editor, 'Accent').tap();
    await expect(fill).toBeVisible();
    await expect(button(editor, 'Accent')).toHaveAttribute('aria-pressed', 'true');
    await button(editor, 'Beat 1').tap();
    await expect(button(editor, 'Copy beat 1')).toBeEnabled();
    await expect(fill).toBeVisible();
  });

  test('a brush stays on for new hits until it is tapped again', async ({ page }) => {
    const editor = await newScore(page);
    await button(editor, 'Accent').tap();
    await button(editor, 'Snare').tap();
    await button(editor, 'Beat 2').tap();
    await button(editor, 'Snare').tap();
    await written(editor, 'Bar 1, beat 2, 1 of 2 accent Snare');
    await button(editor, 'Accent').tap();
    await button(editor, 'Beat 3').tap();
    await button(editor, 'Snare').tap();
    await written(editor, 'Bar 1, beat 3, 1 of 2 Snare');

    // A technique from the palette takes its place in the row while it is on.
    await button(editor, 'More brushes').tap();
    await page.getByRole('menu').getByText('Flam', { exact: true }).tap();
    await expect(button(editor, 'Flam')).toHaveAttribute('aria-pressed', 'true');
    await button(editor, 'Beat 4').tap();
    await button(editor, 'Snare').tap();
    await written(editor, /beat 4, .*flam.*Snare|beat 4, .*Snare.*flam/i);
    await button(editor, 'Flam').tap();
    await expect(button(editor, 'More brushes')).toBeVisible();
  });

  test('sticking walks from note to note, and a pattern covers the bar', async ({ page }) => {
    const editor = await newScore(page);
    await button(editor, '1/16').tap();
    await button(editor, 'Snare').tap();
    await button(editor, 'Bar 1').tap();
    await button(editor, 'Fill bar 1 · Snare').tap();
    await button(editor, 'Bar 1').tap();
    await button(editor, 'Sticking').tap();
    const tools = editor.getByRole('group', { name: 'Sticking', exact: true });
    await tools.getByRole('button', { name: /^Right hand/ }).tap();
    await tools.getByRole('button', { name: /^Left hand/ }).tap();
    await written(editor, /1 of 4 Snare R, 2 of 4 Snare L, 3 of 4 Snare, 4 of 4 Snare$/);
    await tools.getByRole('button', { name: /^Paradiddle over/ }).tap();
    await button(editor, 'Finish sticking').tap();
    await button(editor, 'Beat 1').tap();
    await written(editor, /3 of 4 Snare [RL], 4 of 4 Snare [RL]$/);
    await button(editor, 'Undo hit or change').tap();
    await written(editor, /1 of 4 Snare R, 2 of 4 Snare L, 3 of 4 Snare, 4 of 4 Snare$/);
  });

  test('the stave and the pad keep their places as tools open', async ({ page }) => {
    const editor = await newScore(page);
    await button(editor, 'Snare').tap();
    const places = async () =>
      Promise.all(
        ['Stave', 'Select beat', 'Drum kit'].map(async (name) => {
          const part = editor.getByRole('group', { name, exact: true });
          const { y, height } = (await part.boundingBox())!;
          return [Math.round(y), Math.round(height)];
        }),
      );
    // The sheet settles after its entrance.
    await expect
      .poll(async () => {
        const before = await places();
        await page.waitForTimeout(100);
        return JSON.stringify(before) === JSON.stringify(await places());
      })
      .toBe(true);
    const before = await places();
    const steps: [open: string, close: string][] = [
      ['Focus', 'Finish focus'],
      ['Sticking', 'Finish sticking'],
      ['Bar 1', 'Bar 1'],
    ];
    for (const [open, close] of steps) {
      await button(editor, open).tap();
      expect(await places(), open).toEqual(before);
      if (open === 'Focus') {
        await button(editor, close).press('Enter');
        await expect(button(editor, 'Focus')).toBeFocused();
      } else await button(editor, close).tap();
      expect(await places(), close).toEqual(before);
    }
    await button(editor, 'Add bar').tap();
    // Another bar is drawn to its own size, in the same room.
    expect((await places()).at(-1)).toEqual(before.at(-1));
  });
});

test('steps selected on the stave are marked, moved and repeated', async ({ page }) => {
  const editor = await newScore(page);
  await button(editor, 'Snare').click();
  await button(editor, 'Repeat beat').click();
  await dragStave(page, editor, [1, 0.2], [2, 0.95]);
  const range = editor.getByRole('group', { name: /^Change / });
  await expect(range).toBeVisible();
  await button(editor, 'Accent').click();
  await editor.getByRole('button', { name: /^Repeat / }).click();
  // The repeat stays selected, so it can go on or be cleared.
  await editor.getByRole('button', { name: /^Repeat / }).click();
  await range.getByRole('button', { name: /^Clear / }).click();
  await page.keyboard.press('Escape');
  await expect(range).toHaveCount(0);
  await written(editor, /^(?!.*Snare)/);
  await button(editor, 'Bar 1').click();
  for (const [beat, notes] of [
    [1, '1 of 2 accent Snare'],
    [2, '1 of 2 accent Snare'],
  ] as const) {
    await button(editor, `Beat ${beat}`).click();
    await written(editor, `Bar 1, beat ${beat}, ${notes}`);
  }
});

test('a new metre keeps what the drummer chooses, over the bars they choose', async ({ page }) => {
  const editor = await newScore(page);
  await button(editor, 'Kick').click();
  await button(editor, 'Beat 4').click();
  await button(editor, 'Snare').click();
  await button(editor, 'Duplicate bar').click();
  const metre = editor.getByLabel('Time signature for this bar');
  await metre.selectOption('3/4');
  const sheet = page.getByRole('dialog', { name: 'Change to 3/4' });
  await sheet.getByRole('button', { name: /^Every bar/ }).click();
  await expect(sheet.getByRole('button', { name: /^Keep the notes that fit/ })).toContainText(
    '2 notes left out',
  );
  await sheet.getByRole('button', { name: /^Move the barlines/ }).click();
  await button(sheet, 'Change').click();
  await expect(sheet).toHaveCount(0);
  // Eight beats fill three bars of three, with every note kept.
  await expect(button(editor, 'Bar 3')).toBeVisible();
  await expect(metre).toHaveValue('3/4');
  await button(editor, 'Undo hit or change').click();
  await expect(button(editor, 'Bar 3')).toHaveCount(0);
  await expect(metre).toHaveValue('4/4');
});

test('Space activates a beat tool reached by Tab', async ({ page }) => {
  const editor = await newScore(page);
  await button(editor, 'Kick').click();
  await button(editor, 'Fill bar · Kick').focus();
  await page.keyboard.press('Shift+Tab');
  const lock = button(editor, 'Lock instrument · Kick');
  await expect(lock).toBeFocused();
  await page.keyboard.press('Space', { delay: 100 });
  await expect(lock).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Control+z');
  const count = editor.getByRole('group', { name: 'Count', exact: true });
  await expect(count.getByRole('button', { pressed: true })).toBeFocused();
});

test('Repeat and Paste keep keyboard focus as the active pad moves', async ({ page }) => {
  const editor = await newScore(page);
  await button(editor, 'Kick').click();
  const repeat = button(editor, 'Repeat beat');
  await repeat.press('Enter');
  await expect(repeat).toBeFocused();
  await page.keyboard.press('Enter');
  await written(editor, /beat 3, .*Kick/);
  await page.keyboard.press('Control+ArrowRight');
  await expect(button(editor, 'Beat 4')).toBeFocused();

  await button(editor, 'Bar 1').click();
  await button(editor, 'Copy bar 1').click();
  await button(editor, 'Beat 3 step 1 · 3').click();
  const paste = button(editor, 'Paste 1 bar');
  await paste.press('Enter');
  await expect(paste).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button(editor, 'Bar 3')).toHaveAttribute('aria-pressed', 'true');
});

test('a groove can be written from the keyboard', async ({ page }) => {
  const editor = await newScore(page);
  await button(editor, 'Beat 1').focus();
  await page.keyboard.press('k');
  await page.keyboard.press('h');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('h');
  await page.keyboard.press('Control+ArrowRight');
  await page.keyboard.press('Shift+S');
  await written(editor, 'Bar 1, beat 2, 1 of 2 accent Snare');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(editor.getByRole('group', { name: /^Change / })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Backspace');
  await written(editor, /^(?!.*Snare)/);
  // Typing a name writes no notes.
  await editor.getByLabel('Sheet name').click();
  await page.keyboard.type('Shuffle sketch');
  await written(editor, /^(?!.*Snare)/);
  await button(editor, 'Keyboard shortcuts').click();
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toContainText('Hi-hat');
});

test('a held key writes once', async ({ page }) => {
  const editor = await newScore(page);
  await button(editor, 'Beat 1').focus();
  for (let i = 0; i < 4; i++) await page.keyboard.down('s');
  await page.keyboard.up('s');
  await written(editor, 'Bar 1, beat 1, 1 of 2 Snare');
  for (let i = 0; i < 4; i++) await page.keyboard.down('n');
  await page.keyboard.up('n');
  await expect(button(editor, 'Bar 2')).toBeVisible();
  await expect(button(editor, 'Bar 3')).toHaveCount(0);
  // Moving goes on for as long as the key is held.
  await page.keyboard.press('[');
  for (let i = 0; i < 4; i++) await page.keyboard.down('ArrowRight');
  await page.keyboard.up('ArrowRight');
  await written(editor, /^Bar 1, beat 3/);
});

test('a new grouping covers the bars the drummer chooses, and their repeats', async ({ page }) => {
  const editor = await newScore(page);
  const metre = editor.getByLabel('Time signature for this bar');
  const grouping = editor.getByLabel('Beat grouping for this bar');
  await metre.selectOption('7/8');
  await button(editor, 'Kick').click();
  await button(editor, 'Duplicate bar').click();
  await button(editor, 'Repeats').click();
  await button(page, 'Add %').click();
  await button(page, 'Back to the score').click();
  await button(editor, 'Bar 1').click();
  const regroup = async (groups: string, scope: RegExp) => {
    await grouping.selectOption(groups);
    const sheet = page.getByRole('dialog', { name: `Group 7/8 as ${groups}` });
    await sheet.getByRole('button', { name: scope }).click();
    await button(sheet, 'Change').click();
    await expect(sheet).toHaveCount(0);
  };
  await regroup('3+2+2', /^Every bar/);
  for (const bar of [1, 2, 3]) {
    await button(editor, `Bar ${bar}`).click();
    await expect(grouping).toHaveValue('3+2+2');
  }
  // The last bar still repeats the one before it, so that one takes it along.
  await button(editor, 'Bar 2').click();
  await regroup('2+3+2', /^This bar/);
  await button(editor, 'Bar 3').click();
  await expect(grouping).toHaveValue('2+3+2');
  await button(editor, 'Bar 1').click();
  await expect(grouping).toHaveValue('3+2+2');
});

test('a score written for one verse goes to the others and says where it is used', async ({
  page,
}) => {
  const { song, chart } = createDemo();
  chart.view = 'chart';
  const { sections } = chart.content;
  sections.forEach((s) => (s.sheets = undefined));
  const [verse] = sections;
  const others = [1, 2].map(() => ({ ...newSection('verse'), role: 'verse' as const }));
  verse.role = 'verse';
  verse.titleMode = 'auto';
  chart.content.sections = [
    verse,
    ...sections.slice(1).filter((s) => s.role !== 'verse'),
    ...others,
  ];
  await page.goto('/settings/backup');
  await page.locator('input[type=file]').setInputFiles({
    name: 'rehearsal.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify(buildLocalBackup({ ...emptyLibrary(), songs: [song], charts: [chart] })),
    ),
  });
  await button(page, 'Import safely').click();
  await expect(page.getByText('Saved on this device').first()).toBeAttached();
  await page.goto(`/charts/${chart.id}/edit`);
  const open = () => page.locator('.timeline-row').first().locator('[data-field="notes"]').click();
  await open();
  await page.getByRole('button', { name: /^Score .*Add score/ }).click();
  const editor = editorOf(page);
  await editor.getByLabel('Sheet name').fill('Verse groove');
  await button(editor, 'Snare').click();
  await button(editor, 'Insert + Save to Sheet Music').click();
  const reuse = page.getByRole('group', { name: 'Also use Verse groove in' });
  await button(reuse, 'All 2 others of this type').click();
  await expect(button(reuse, 'Verse 3')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Save').click();
  await expect(page.getByText('Score added to Verse 2, Verse 3')).toBeVisible();
  const placed = page.getByRole('button', { name: /^Preview Verse groove/ });
  await expect(placed).toHaveCount(3);

  // The form shows where the score already is, and can take it back.
  await open();
  await page.getByRole('button', { name: /^Inspect Verse groove/ }).click();
  await expect(button(reuse, 'Verse 2')).toHaveAttribute('aria-pressed', 'true');
  await button(reuse, 'Verse 2').click();
  await button(page, 'Save').click();
  await expect(placed).toHaveCount(2);
  await button(page, 'Undo').first().click();
  await expect(placed).toHaveCount(3);

  // A copy that goes nowhere leaves nothing behind, and a section that has the score says so.
  await open();
  await page.getByRole('button', { name: /^Inspect Verse groove/ }).click();
  await page.getByRole('button', { name: /^Make a copy/ }).click();
  await expect(button(reuse, 'Verse 2')).toHaveAttribute('aria-pressed', 'true');
  await button(reuse, 'Verse 2').click();
  await button(reuse, 'Verse 2').click();
  await page.keyboard.press('Escape');
  await expect(reuse).toHaveCount(0);
  await page.keyboard.press('Escape');
  await button(page, 'Discard').click();
  await expect(reuse).toHaveCount(0);

  await expect(page.getByText('Saved on this device').first()).toBeAttached();

  await placed.first().click();
  const preview = page.getByRole('dialog', { name: 'Verse groove', exact: true });
  await expect(preview.getByRole('region', { name: 'Also used in' })).toContainText(
    'Verse 2, Verse 3',
  );
  await page.goto('/sheet-music');
  const scores = page
    .getByRole('list', { name: 'Scores' })
    .getByRole('button', { name: /^Verse groove/ });
  await expect(scores).toHaveCount(1);
  await scores.click();
  const uses = preview.getByRole('region', { name: 'Used in', exact: true });
  await expect(uses).toContainText('Verse 1, Verse 2, Verse 3');
  await uses.getByRole('link', { name: new RegExp(song.title) }).click();
  // The chart itself opens, with the score in its first section.
  await expect(page.getByRole('heading', { name: song.title, exact: true })).toBeVisible();
  await expect(page.locator('.timeline-row').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^Preview Verse groove/ })).toHaveCount(3);
});
