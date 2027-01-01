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
  await button(page, '3/4').click();
  await expect(bar(page, 3)).toHaveAccessibleName(/3\/4/);
  await expect(bar(page, 4)).toHaveAccessibleName(/4\/4/);
  await bar(page, 4).click();
  await expect(button(page, 'This bar')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Back to bar 4').click();
  await button(page, /^Bar note/).click();
  await page.getByLabel('Note at bar 4').fill('Drop out');
  await bar(page, 5).click();
  await page.getByLabel('Note at bar 5').fill('Come back');
  await button(page, 'Section timing').click();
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
    await button(page, 'From Sheet Music').click();
    await button(page, new RegExp('^Insert ' + name + '\\b')).click();
  }
  await button(page, 'Add score at bar 2').click();
  await button(page, 'Loop').click();
  await insert('Pocket');
  await expect(bar(page, 5)).toHaveAccessibleName(/Pocket/);
  await bar(page, 4).click();
  await button(page, 'Add score').press('Enter');
  await expect(button(page, 'Back to bar 4')).toBeFocused();
  await insert('Fill');
  await expect(bar(page, 4)).toHaveAccessibleName(/Fill/);
  await expect(bar(page, 5)).toHaveAccessibleName(/Pocket/);
  await button(page, 'Save').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await shortcut(page);
  await button(page, 'Fill at bar 4').click();
  await button(page, 'Unplace Fill').click();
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
  await button(page, '2/4').click();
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
  await button(page, 'Section timing').click();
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
  await button(page, '6/8').click();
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
  await button(page, 'Section timing').click();
  const scope = page.getByRole('group', { name: 'Apply these changes to' });
  await expect(scope.getByRole('button', { name: 'This section' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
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
