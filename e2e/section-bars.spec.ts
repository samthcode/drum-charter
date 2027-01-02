import { expect, test, type Page } from '@playwright/test';
import { mergeWithNext } from '../src/lib/arrange';
import { newDrumSheet } from '../src/lib/drums';
import { openChart } from './chart-fixture';
import { seeWhatIsThere } from './pill-helpers';

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('dialog').getByRole('button', { name, exact: typeof name === 'string' });
const bar = (page: Page, n: number) => button(page, new RegExp('^Bar ' + n + ','));
const shortcut = (page: Page) => page.getByRole('button', { name: /^Edit Intro bars/ }).click();

async function open(page: Page) {
  await openChart(page, false, (chart, _song, library) => {
    chart.content.bpmAuto = false;
    Object.assign(chart.content.sections[0], { bars: 32, barsAuto: false });
    library!.sheetMusic = ['Pocket', 'Fill'].map((name) => ({ ...newDrumSheet('4/4'), name }));
  });
  await shortcut(page);
}
test('a phone keeps the inspector tool as bars change and restores the next metre @safari', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await open(page);
  await bar(page, 3).click();
  await button(page, /^Time signature/).click();
  await page
    .getByRole('group', { name: /^Time signature at bar/ })
    .getByRole('button', { name: '3/4', exact: true })
    .click();
  await expect(bar(page, 3)).toHaveAccessibleName(/3\/4/);
  await expect(bar(page, 4)).toHaveAccessibleName(/4\/4/);
  await bar(page, 4).click();
  await expect(button(page, 'This bar')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Back to bar 4').click();
  await button(page, /^Bar note/).click();
  await page.getByLabel('Note at bar 4').fill('Drop out');
  await bar(page, 5).click();
  await page.getByLabel('Note at bar 5').fill('Come back');
  await button(page, /^Vocal entry/).click();
  await button(page, 'Done').click();
  await expect(page.getByLabel('Note at bar 5')).toHaveValue('Come back');
  await seeWhatIsThere(page);
  await button(page, 'Save').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('Saved on this device', { exact: false }).first()).toBeAttached();
  await page.reload();
  await shortcut(page);
  await expect(bar(page, 4)).toHaveAccessibleName(/4\/4.*Drop out/);
  await expect(bar(page, 5)).toHaveAccessibleName(/Come back/);
});
test('a placed loop resumes after a fill and can be taken off the strip', async ({ page }) => {
  await open(page);
  async function insert(name: string) {
    await button(page, new RegExp('^Insert ' + name + '\\b')).click();
  }
  await bar(page, 2).click();
  await button(page, /^Score /).click();
  await button(page, 'Loop').click();
  await insert('Pocket');
  await expect(bar(page, 5)).toHaveAccessibleName(/Pocket/);
  await bar(page, 4).click();
  await button(page, /^Score /).press('Enter');
  await expect(button(page, 'Back to bar 4')).toBeFocused();
  await button(page, 'Add score').click();
  await insert('Fill');
  await expect(bar(page, 4)).toHaveAccessibleName(/Fill/);
  await expect(bar(page, 5)).toHaveAccessibleName(/Pocket/);
  await button(page, 'Save').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await shortcut(page);
  await button(page, 'Inspect Fill at bar 4').click();
  await button(page, 'Disable Fill at bar 4').click();
  await expect(bar(page, 4)).toHaveAccessibleName(/Pocket/);
});
test('a long strip pans, follows keyboard selection and lets you drag a ramp under reduced motion', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  const tape = page.getByRole('group', { name: 'Section bars' });
  await tape.hover();
  await page.mouse.wheel(720, 0);
  await expect.poll(() => tape.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  const bounds = (await tape.boundingBox())!;
  const x = bounds.x + bounds.width / 2,
    y = bounds.y + bounds.height / 2;
  const before = await tape.evaluate((el) => el.scrollLeft);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 100, y, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => tape.evaluate((el) => el.scrollLeft)).toBeGreaterThan(before);
  await bar(page, 1).press('End');
  await expect(bar(page, 32)).toBeInViewport();
  await bar(page, 32).press('ArrowLeft');
  await expect(bar(page, 31)).toBeFocused();
  await button(page, /^Time signature/).click();
  await page
    .getByRole('group', { name: /^Time signature at bar/ })
    .getByRole('button', { name: '2/4', exact: true })
    .click();
  await expect(bar(page, 31)).toBeInViewport({ ratio: 0.99 });
  await button(page, 'Tempo').click();
  await button(page, 'Gradual').click();
  const target = page.getByRole('slider', { name: 'Target BPM' });
  await expect(target).toBeInViewport();
  const handle = (await target.boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2, handle.y - 10, { steps: 6 });
  await page.mouse.up();
  const input = page.getByRole('spinbutton', { name: 'Target BPM' });
  const bpm = Number(await input.inputValue());
  expect(bpm).toBeGreaterThan(100);
  await target.press('ArrowDown');
  await expect(input).toHaveValue(String(bpm - 1));
  await button(page, 'Remove').click();
  await expect(target).toHaveCount(0);
});

test('typing a tempo one digit at a time keeps the edited bar in an automatic count', async ({
  page,
}) => {
  await openChart(page, false, (chart) => {
    chart.content.bpmAuto = false;
    Object.assign(chart.content.sections[0], { bars: 8, barsAuto: true });
  });
  await shortcut(page);
  await bar(page, 4).click();
  await button(page, 'Tempo').click();
  const field = page.getByRole('spinbutton', { name: 'BPM', exact: true });
  await field.selectText();
  await field.pressSequentially('125');
  await expect(field).toHaveValue('125');
  await field.press('Enter');
  await expect(bar(page, 4)).toHaveAccessibleName(/125 BPM/);
  await expect(page.getByLabel('Bar count or expression')).toHaveValue('10');
});

test('repeated tempo taps stay on the stepper when the edit changes a neighbouring estimate', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await openChart(page, false, (chart) => {
    chart.content.bpmAuto = false;
    chart.content.bpm = 96;
    Object.assign(chart.content.sections[0], {
      bars: 8,
      barsAuto: false,
      changeScope: 'section',
      changes: [
        { id: 'r', bar: 3, bpm: 120, meter: '', note: '', toBar: 7 },
        { id: 'm', bar: 5, bpm: null, meter: '3/4', note: '' },
        { id: 'back', bar: 6, bpm: null, meter: '4/4', note: '' },
      ],
    });
  });
  await shortcut(page);
  await bar(page, 4).click();
  await button(page, 'Tempo').click();
  await seeWhatIsThere(page);
  const box = (await button(page, 'Increase BPM').boundingBox())!;
  for (let i = 0; i < 7; i++) {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await seeWhatIsThere(page);
  }
  await expect(page.getByRole('spinbutton', { name: 'Target BPM' })).toHaveValue('127');
  await expect(page.getByRole('switch', { name: /Also update/ }).first()).toBeVisible();
});

test('a long ramp reveals its target and converting to a jump keeps the following tempo', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await openChart(page, false, (chart) => {
    chart.content.bpmAuto = false;
    Object.assign(chart.content.sections[0], {
      bars: 16,
      barsAuto: false,
      changes: [{ id: 'rise', bar: 1, bpm: 150, meter: '', note: '', toBar: 'end' }],
    });
    Object.assign(chart.content.sections[1], { bars: 8, barsAuto: false });
  });
  await shortcut(page);
  await button(page, 'Tempo').click();
  const target = page.getByRole('slider', { name: 'Target BPM' });
  const strip = page.getByRole('group', { name: 'Section bars' });
  const scroll = () => strip.evaluate((el) => el.scrollLeft);
  // Let the sheet reveal the tool before recording the horizontal anchor.
  await seeWhatIsThere(page);
  await expect(bar(page, 1)).toBeInViewport();
  const before = await scroll();
  await bar(page, 2).click();
  await button(page, 'Increase BPM').click();
  expect(await scroll()).toBe(before);
  await button(page, 'Reduce BPM').click();
  await bar(page, 1).click();
  await button(page, 'Jump').click();
  await button(page, 'Gradual').click();
  await expect(target).toBeInViewport();
  await page.getByLabel('Ramp arrives at').selectOption('8');
  await expect(target).toBeInViewport();
  await button(page, 'Jump').click();
  await expect(bar(page, 1)).toBeInViewport();
  await button(page, 'Save').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: /^Edit Verse 1 bars/ }).click();
  await expect(bar(page, 1)).toHaveAccessibleName(/150 BPM/);
});

test('a compound bar edits the same pulse shown on the strip', async ({ page }) => {
  await openChart(page, false, (chart) => {
    chart.content.bpm = 96;
    chart.content.bpmAuto = false;
    Object.assign(chart.content.sections[0], { bars: 8, barsAuto: false });
  });
  await shortcut(page);
  await bar(page, 2).click();
  await button(page, /^Time signature/).click();
  await page
    .getByRole('group', { name: /^Time signature at bar/ })
    .getByRole('button', { name: '6/8', exact: true })
    .click();
  await expect(bar(page, 2)).toHaveAccessibleName(/dotted crotchet = 64/);
  await button(page, 'Tempo').click();
  await expect(page.getByRole('spinbutton', { name: '♩.', exact: true })).toHaveValue('64');
  await button(page, 'Increase BPM').click();
  await expect(bar(page, 2)).toHaveAccessibleName(/dotted crotchet = 65/);
  await button(page, 'Gradual').click();
  const target = page.getByRole('slider', { name: 'Target BPM' });
  await expect(target).toHaveAttribute('aria-valuenow', '65');
  await target.press('ArrowUp');
  await expect(page.getByRole('spinbutton', { name: 'Target ♩.' })).toHaveValue('66');
  await button(page, 'Jump').click();
  await expect(bar(page, 2)).toHaveAccessibleName(/dotted crotchet = 66/);
});

test('a merged pulse survives note, tempo and section timing edits without carrying on', async ({
  page,
}) => {
  await openChart(page, false, (chart) => {
    Object.assign(chart.content, { meter: '6/8', bpm: 120, bpmAuto: false, tempoUnit: 'eighth' });
    const [first, second] = chart.content.sections;
    for (const section of chart.content.sections)
      Object.assign(section, { bars: 4, barsAuto: false });
    Object.assign(second, { bpm: 120, bpmScope: 'section', tempoUnit: 'dotted-quarter' });
    expect(mergeWithNext(chart, first.id)).toBe(true);
  });
  await shortcut(page);
  await bar(page, 2).click();
  await button(page, /^Bar note/).click();
  await page.getByLabel('Note at bar 2').fill('Break');
  await bar(page, 5).click();
  await button(page, 'Tempo').click();
  await button(page, 'Increase BPM').click();
  await button(page, 'Inherit').click();
  await expect(bar(page, 5)).toHaveAccessibleName(/dotted crotchet = 120/);
  await button(page, 'Gradual').click();
  await page.getByLabel('Ramp starts at').selectOption('3');
  await expect(page.getByRole('slider', { name: 'Target BPM' })).toHaveAttribute(
    'aria-valuenow',
    '360',
  );
  await button(page, 'Remove').click();
  await expect(bar(page, 3)).toHaveAccessibleName(/quaver = 120/);
  const scope = page.getByRole('group', { name: 'Apply these changes to' });
  await expect(scope.getByRole('button', { name: 'This section' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await button(page, /^Vocal entry/).click();
  await button(page, 'Move the vocal one beat later').click();
  await button(page, 'Done').click();
  await seeWhatIsThere(page);
  await button(page, 'Save').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('Saved on this device', { exact: false }).first()).toBeAttached();
  await page.reload();
  await shortcut(page);
  await expect(bar(page, 5)).toHaveAccessibleName(/dotted crotchet = 120/);
  await button(page, 'Save').click();
  await page.getByRole('button', { name: /^Edit Verse 1 bars/ }).click();
  await expect(bar(page, 1)).toHaveAccessibleName(/quaver = 120/);
});

test('the section form opens a new score directly when there is nothing to pick', async ({
  page,
}) => {
  await openChart(page, false, (chart, _song, library) => {
    chart.content.bpmAuto = false;
    Object.assign(chart.content.sections[0], { bars: 8, barsAuto: false });
    library!.sheetMusic = [];
  });
  await page.getByRole('button', { name: 'Edit Intro type' }).click();
  await bar(page, 2).click();
  await button(page, /^Score /).click();
  const editor = page.getByRole('dialog', { name: 'Write sheet music', exact: true });
  await editor.getByLabel('Sheet name').fill('Opening');
  await editor.getByRole('button', { name: 'Snare', exact: true }).click();
  await editor.getByRole('button', { name: 'Insert + Save to Sheet Music' }).click();
  await expect(button(page, 'Inspect Opening at bar 2')).toBeVisible();
  await expect(bar(page, 2)).toHaveAccessibleName(/Opening/);
  await expect(bar(page, 3)).toHaveAccessibleName(/No score/);
});

test('overlaps stack, consecutive fills share a lane and a slow ramp fits without vertical scrolling', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await openChart(page, false, (chart, _song, library) => {
    chart.content.bpmAuto = false;
    chart.content.bpm = 8;
    library!.sheetMusic = [{ ...newDrumSheet('4/4'), name: 'Alternate' }];
    Object.assign(chart.content.sections[0], {
      bars: 8,
      barsAuto: false,
      sheets: ['Groove', 'Fill', 'Break'].map((name, i) => ({
        ...newDrumSheet('4/4'),
        ...(i === 0 && { bars: Array.from({ length: 4 }, () => newDrumSheet('4/4').bars[0]) }),
        name,
        playsFrom: { bar: i + 1, loop: i === 0 },
      })),
      changes: [{ id: 'slow', bar: 1, bpm: 4, meter: '', note: '', toBar: 4 }],
    });
  });
  await shortcut(page);
  const strip = page.getByRole('group', { name: 'Section bars' });
  await expect(button(page, 'Inspect Break at bar 3')).toBeVisible();
  await seeWhatIsThere(page);
  const second = (await strip.getByText('4/4', { exact: true }).nth(1).boundingBox())!;
  await page.mouse.click(second.x + second.width / 2, second.y + second.height / 2);
  await expect(bar(page, 1)).toHaveAttribute('aria-pressed', 'true');
  const [groove, fill, brk] = await strip
    .getByRole('button', { name: /^Inspect / })
    .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()));
  expect(fill.top).toBeGreaterThanOrEqual(groove.bottom);
  expect(fill.top).toBe(brk.top);
  expect(fill.right).toBeLessThanOrEqual(brk.left);
  // A change of tempo must not shift the underlying score into the fill.
  const loop = button(page, 'Inspect Groove at bar 1');
  const previews = await loop
    .locator('svg')
    .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()));
  expect(
    previews.some(
      (part) => Math.abs(part.left - fill.left) < 1 && Math.abs(part.right - fill.right) < 1,
    ),
  ).toBe(true);
  await page.mouse.click(fill.left + fill.width / 2, groove.top + groove.height / 2);
  await expect(loop).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Add score').click();
  const picker = page.getByRole('dialog', { name: /Add score at bar 2/ });
  await expect(picker).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(loop).toHaveAttribute('aria-pressed', 'true');
  await bar(page, 1).click();
  await button(page, 'Tempo').click();
  const dot = page.getByRole('slider', { name: 'Target BPM' });
  await expect(dot).toHaveText('4');
  await expect(dot).toBeInViewport({ ratio: 0.99 });
  await seeWhatIsThere(page);
  expect(await strip.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
});

test('dragging stays focused, loop handles bound playback and the last lane collapses', async ({
  page,
}) => {
  await openChart(page, false, (chart, _song, library) => {
    chart.content.bpmAuto = false;
    Object.assign(chart.content.sections[0], { bars: 6, barsAuto: false });
    library!.sheetMusic = [{ ...newDrumSheet('4/4'), name: 'Drive' }];
  });
  await shortcut(page);
  const strip = page.getByRole('group', { name: 'Section bars' });
  await expect(button(page, 'Add sheet music')).toHaveCount(0);
  const height = () => strip.evaluate((el) => el.clientHeight);
  const empty = await height();
  await button(page, /^Score /).click();
  await button(page, /^Insert Drive/).click();
  const clip = button(page, /^Inspect Drive/);
  const last = strip.getByRole('slider', { name: 'Last bar of Drive' });
  const first = strip.getByRole('slider', { name: 'First bar of Drive' });
  await expect(clip).toBeVisible();
  await seeWhatIsThere(page);
  const width = (await bar(page, 1).boundingBox())!.width;
  for (const [control, steps] of [
    [clip, 2],
    [last, 2],
    [first, -1],
  ] as const) {
    const box = (await control.boundingBox())!;
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + steps * width, y, { steps: 8 });
    await expect(control).toBeFocused();
    await page.mouse.up();
    await expect(control).toBeFocused();
  }
  await expect(first).toHaveAttribute('aria-valuenow', '2');
  await expect(last).toHaveAttribute('aria-valuenow', '5');
  await button(page, 'Save').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await shortcut(page);
  await expect(bar(page, 1)).toHaveAccessibleName(/No score/);
  await expect(bar(page, 5)).toHaveAccessibleName(/Drive/);
  await expect(bar(page, 6)).toHaveAccessibleName(/No score/);
  await clip.press('Enter');
  await expect(clip).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(first).toBeFocused();
  await button(page, 'Loop').first().click();
  await expect(last).toHaveAttribute('aria-valuenow', '5');
  await expect(page.getByRole('group', { name: 'Play with the chart' })).toHaveCount(0);
  await expect(bar(page, 6)).toHaveAccessibleName(/No score/);
  await last.press('ArrowDown');
  await expect(bar(page, 5)).toHaveAccessibleName(/No score/);
  await button(page, 'Mute Drive at bar 2').click();
  await button(page, 'Disable Drive at bar 2').click();
  await expect.poll(height).toBe(empty);
  await expect(button(page, /^Score .*Add score/)).toBeVisible();
  await button(page, 'Restore Drive at bar 2').click();
  await expect(button(page, 'Unmute Drive at bar 2')).toBeVisible();
  await clip.click();
  await expect(last).toHaveAttribute('aria-valuenow', '4');
});

test('a point on the ramp begins at the existing speed and edits only that join', async ({
  page,
}) => {
  await openChart(page, false, (chart) => {
    chart.content.bpmAuto = false;
    Object.assign(chart.content.sections[0], {
      bars: 8,
      barsAuto: false,
      changes: [{ id: 'build', bar: 1, bpm: 180, toBar: 'end', meter: '', note: '' }],
    });
  });
  await shortcut(page);
  await button(page, 'Tempo').click();
  await seeWhatIsThere(page);
  const curve = button(page, /^Add tempo point/);
  const start = (await bar(page, 4).boundingBox())!.x;
  const box = (await curve.boundingBox())!;
  const point = page.getByRole('slider', { name: 'Target BPM' });
  await page.mouse.click(start + 2, box.y + box.height - 8);
  await expect(bar(page, 4)).toHaveAttribute('aria-pressed', 'true');
  await expect(point).toHaveAttribute('aria-valuenow', '180');
  await page.mouse.click(start, box.y + box.height / 2);
  await expect(point).toHaveAttribute('aria-valuenow', '130');
  await point.press('ArrowUp');
  await expect(bar(page, 4)).toHaveAccessibleName(/131 BPM/);
  await expect(page.getByRole('slider', { name: 'BPM at section end' })).toHaveAttribute(
    'aria-valuenow',
    '180',
  );
  await button(page, 'Save').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await shortcut(page);
  await expect(bar(page, 4)).toHaveAccessibleName(/131 BPM/);
});

test('dragging beyond the visible bars scrolls with the clip and Escape restores it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await openChart(page, false, (chart) => {
    Object.assign(chart.content.sections[0], {
      bars: 32,
      barsAuto: false,
      sheets: [{ ...newDrumSheet('4/4'), name: 'Drift', playsFrom: { bar: 1 } }],
    });
  });
  await shortcut(page);
  await expect(bar(page, 1)).toBeFocused();
  const strip = page.getByRole('group', { name: 'Section bars' });
  const clip = button(page, /^Inspect Drift/);
  await clip.hover({ trial: true });
  const bounds = (await strip.boundingBox())!;
  const box = (await clip.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width - 2, y, { steps: 6 });
  await expect.poll(() => strip.evaluate((el) => el.scrollLeft > el.clientWidth)).toBe(true);
  await expect(clip).toBeFocused();
  await expect(clip).toBeInViewport();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(clip).toHaveAccessibleName('Inspect Drift at bar 1');
  await expect(clip).toBeFocused();
  await expect(clip).toBeInViewport();
  await clip.press('ArrowRight');
  await expect(clip).toHaveAccessibleName('Inspect Drift at bar 2');
});

test('a custom section time signature stays in the open draft on Enter', async ({ page }) => {
  await open(page);
  const meter = page.getByLabel('Other time signature', { exact: true });
  await meter.fill('7/8');
  await meter.press('Enter');
  await expect(bar(page, 1)).toHaveAccessibleName(/7\/8/);
  await expect(meter).not.toBeFocused();
});

test.describe('score lanes on touch screens', () => {
  test.use({ hasTouch: true, viewport: { width: 360, height: 780 } });
  test('swipe to scroll, tap a score to drag it', async ({ page }) => {
    await openChart(page, false, (chart) => {
      Object.assign(chart.content.sections[0], {
        bars: 16,
        barsAuto: false,
        sheets: [{ ...newDrumSheet('4/4'), name: 'Drive', playsFrom: { bar: 1, loop: true } }],
      });
    });
    await shortcut(page);
    await expect(bar(page, 1)).toBeFocused();
    const strip = page.getByRole('group', { name: 'Section bars' });
    const clip = button(page, /^Inspect Drive/);
    const session = await page.context().newCDPSession(page);
    const swipe = async (direction: number) => {
      const box = (await clip.boundingBox())!;
      const tape = (await strip.boundingBox())!;
      const y = box.y + box.height / 2;
      const x = tape.x + tape.width * (direction > 0 ? 0.25 : 0.75);
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x, y }],
      });
      for (let i = 1; i <= 8; i++)
        await session.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: x + (direction * tape.width * i) / 16, y }],
        });
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    await swipe(-1);
    await expect.poll(() => strip.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    await strip.evaluate((el) => (el.scrollLeft = 0));
    await swipe(1);
    await expect(clip).toHaveAccessibleName('Inspect Drive at bar 1');
    await clip.tap({ position: { x: 35, y: 15 } });
    await expect(clip).toHaveAttribute('aria-pressed', 'true');
    await seeWhatIsThere(page);
    await swipe(1);
    await expect(clip).not.toHaveAccessibleName('Inspect Drive at bar 1');
    await expect(clip).toBeFocused();
  });
});

test('mute stays on the strip, disable stays attached and outside clicks clear the handles', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openChart(page, false, (chart) => {
    Object.assign(chart.content.sections[0], {
      bars: 6,
      barsAuto: false,
      sheets: [
        { ...newDrumSheet('4/4'), name: 'Beat', playsFrom: { bar: 1, loop: true } },
        { ...newDrumSheet('4/4'), name: 'Fill', playsFrom: { bar: 2 } },
      ],
    });
  });
  await shortcut(page);
  const fill = button(page, /^Inspect Fill/);
  const grips = page.getByRole('slider', { name: /bar of Fill/ });
  await expect(grips).toHaveCount(0);
  await expect(button(page, /^Fill /)).toHaveCount(0);
  await fill.click();
  await expect(grips).toHaveCount(2);
  await bar(page, 2).click();
  await expect(grips).toHaveCount(0);
  await expect(fill).toHaveAttribute('aria-pressed', 'false');
  await button(page, 'Mute Fill at bar 2').click();
  await expect(bar(page, 2)).toHaveAccessibleName(/Beat/);
  await fill.press('ArrowRight');
  await expect(button(page, 'Inspect Fill at bar 3')).toBeFocused();
  await button(page, 'Save').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('Saved on this device', { exact: false }).first()).toBeAttached();
  await page.reload();
  await shortcut(page);
  await expect(bar(page, 3)).toHaveAccessibleName(/Beat/);
  await button(page, 'Unmute Fill at bar 3').click();
  await expect(bar(page, 3)).toHaveAccessibleName(/Fill/);
  const beat = button(page, /^Inspect Beat/);
  await beat.press('Enter');
  await button(page, 'Disable Fill at bar 3').click();
  await expect(beat).toHaveAttribute('aria-pressed', 'true');
  await beat.press('Escape');
  await expect(beat).toHaveAttribute('aria-pressed', 'false');
  await expect(fill).toHaveCount(0);
  await expect(button(page, /^Fill Disabled/)).toBeVisible();
  await expect(bar(page, 3)).toHaveAccessibleName(/Beat/);
  await button(page, /^Fill Disabled/).click();
  await button(page, 'Once').click();
  await expect(fill).toHaveAccessibleName('Inspect Fill at bar 3');
  await expect(button(page, /^Fill Disabled/)).toHaveCount(0);
  await button(page, 'Tempo').click();
  await button(page, 'Disable Fill at bar 3').click();
  await expect(button(page, 'Tempo')).toHaveAttribute('aria-pressed', 'true');
});

test('tapping section notes deselects the score and keeps the field under the pointer @safari', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await openChart(page, false, (chart) => {
    Object.assign(chart.content.sections[0], {
      bars: 8,
      barsAuto: false,
      sheets: [
        { ...newDrumSheet('4/4'), name: 'Pocket', playsFrom: { bar: 1, loop: true } },
        { ...newDrumSheet('4/4'), name: 'Fill', playsFrom: { bar: 2 } },
        { ...newDrumSheet('4/4'), name: 'Attached' },
      ],
    });
  });
  await shortcut(page);
  const fill = button(page, 'Inspect Fill at bar 2');
  await fill.click();
  await expect(fill).toHaveAttribute('aria-pressed', 'true');
  const notes = page.getByRole('dialog').getByLabel('Section notes', { exact: true });
  await notes.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const before = (await notes.boundingBox())!;
  const point = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
  await page.mouse.click(point.x, point.y);
  await expect(notes).toBeFocused();
  await expect(fill).toHaveAttribute('aria-pressed', 'false');
  expect(
    await notes.evaluate((el, { x, y }) => document.elementFromPoint(x, y) === el, point),
  ).toBe(true);
});

test('overlaps return to insertion order and a long clip can move past the last full fit', async ({
  page,
}) => {
  await openChart(page, false, (chart) => {
    const part = newDrumSheet('4/4');
    Object.assign(chart.content.sections[0], {
      bars: 6,
      barsAuto: false,
      sheets: [
        { ...part, name: 'First', bars: Array(3).fill(part.bars[0]), playsFrom: { bar: 4 } },
        { ...newDrumSheet('4/4'), name: 'Second', playsFrom: { bar: 3, loop: true, span: 2 } },
        { ...newDrumSheet('4/4'), name: 'Third', playsFrom: { bar: 2 } },
      ],
    });
  });
  await shortcut(page);
  const first = button(page, /^Inspect First/);
  const second = button(page, /^Inspect Second/);
  const above = async () => (await first.boundingBox())!.y < (await second.boundingBox())!.y;
  await expect.poll(above).toBe(true);
  // Third overlaps Second but not First. It still belongs below Second.
  const third = button(page, /^Inspect Third/);
  await third.press('ArrowRight');
  await expect
    .poll(async () => (await second.boundingBox())!.y < (await third.boundingBox())!.y)
    .toBe(true);
  const box = (await first.boundingBox())!;
  const width = (await bar(page, 4).boundingBox())!.width;
  await page.mouse.move(box.x + width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + width * 1.5, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(first).toHaveAccessibleName('Inspect First at bar 5');
  await expect(first).toBeFocused();
  await expect
    .poll(async () => (await first.boundingBox())!.y === (await second.boundingBox())!.y)
    .toBe(true);
  await second.press('ArrowRight');
  await expect.poll(above).toBe(true);
  await first.press('Home');
  await second.press('Home');
  await expect.poll(above).toBe(true);
  await button(page, 'Save').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await shortcut(page);
  await expect.poll(above).toBe(true);
});
