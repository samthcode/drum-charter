import { expect, test, type Page } from '@playwright/test';
import { newDrumSheet, type DrumSheet } from '../src/lib/drums';
import { openChart } from './chart-fixture';

test.use({ viewport: { width: 360, height: 780 } });

const dialog = (page: Page) => page.getByRole('dialog');
const button = (page: Page, name: string | RegExp) =>
  dialog(page).getByRole('button', { name, exact: typeof name === 'string' });
const row = (page: Page, name: string) => button(page, new RegExp(`^${name} `));
const plays = (page: Page, name: string) =>
  dialog(page)
    .getByRole('group', { name: 'Play with the chart' })
    .getByRole('button', { name, exact: true });
const map = (page: Page, name: string) =>
  dialog(page).getByRole('radiogroup', { name: `Bar where ${name} starts` });
const bar = (page: Page, name: string, at: number) =>
  map(page, name).getByRole('radio', { name: new RegExp(`^Bar ${at}(,|$)`) });
const openVerse = (page: Page) => page.getByRole('button', { name: /^Edit Verse 1 bars/ }).click();
/** The scores on the chart itself, in the order they are drawn. */
const onChart = (page: Page) => page.getByRole('button', { name: /^Preview / });

const score = (name: string, playsFrom?: DrumSheet['playsFrom']): DrumSheet => ({
  ...newDrumSheet('4/4'),
  name,
  ...(playsFrom && { playsFrom }),
});
const withScores =
  (...sheets: DrumSheet[]): Parameters<typeof openChart>[2] =>
  (chart) => {
    chart.content.bpmAuto = false;
    chart.content.sections.forEach((section) =>
      Object.assign(section, { bars: 8, barsAuto: false }),
    );
    chart.content.sections[1].sheets = sheets;
  };

test('one tap plays a groove through the whole section', async ({ page }) => {
  await openChart(page, false, withScores(score('Groove')));
  await openVerse(page);
  await expect(row(page, 'Groove')).toContainText('Silent');
  await plays(page, 'Loop').click();
  await expect(row(page, 'Groove')).toContainText('From bar 1');
  await expect(bar(page, 'Groove', 1)).toBeChecked();
  // Settings had left scores out of Play, so that is offered where it matters.
  const playing = dialog(page).getByRole('switch', { name: /^Play scores with the chart/ });
  await expect(playing).not.toBeChecked();
  await playing.click();
  await expect(playing).toBeChecked();
  await button(page, 'Save').click();
  await expect(dialog(page)).toHaveCount(0);
  // A groove all the way through goes without saying.
  await expect(onChart(page)).toHaveAccessibleName(/^Preview Groove · 1 bar · Verse 1/);
  await page.keyboard.press('Control+z');
  await openVerse(page);
  await expect(row(page, 'Groove')).toContainText('Silent');
});

test('a fill goes to the end, and a tap, a drag or the keys move it', async ({ page }) => {
  await openChart(page, false, withScores(score('Fill'), score('Groove', { bar: 1, loop: true })));
  await openVerse(page);
  await row(page, 'Fill').click();
  await plays(page, 'Once').click();
  await expect(bar(page, 'Fill', 8)).toBeChecked();
  await expect(bar(page, 'Fill', 7)).toHaveAccessibleName('Bar 7, plays Groove');

  await bar(page, 'Fill', 4).click();
  await expect(row(page, 'Fill')).toContainText('Bar 4');
  const from = (await bar(page, 'Fill', 4).boundingBox())!;
  const to = (await bar(page, 'Fill', 6).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(bar(page, 'Fill', 6)).toBeChecked();
  await bar(page, 'Fill', 6).focus();
  await page.keyboard.press('ArrowRight');
  await expect(bar(page, 'Fill', 7)).toBeChecked();
  await page.keyboard.press('Home');
  await expect(bar(page, 'Fill', 1)).toBeFocused();
  await page.keyboard.press('End');
  await expect(bar(page, 'Fill', 8)).toBeChecked();

  // On the chart they stand in the order they play, whichever was added first.
  await button(page, 'Save').click();
  await expect(onChart(page)).toHaveCount(2);
  await expect(onChart(page).first()).toHaveAccessibleName(/^Preview Groove .*plays from bar 1/);
  await expect(onChart(page).last()).toHaveAccessibleName(/^Preview Fill .*plays bar 8/);
  await expect(onChart(page).last()).toContainText('Bar 8');
});

test('a start past the end of a shortened section is kept and explained', async ({ page }) => {
  await openChart(page, false, withScores(score('Fill', { bar: 8 })));
  await openVerse(page);
  const count = page.getByLabel('Bar count or expression');
  await count.fill('4');
  await expect(row(page, 'Fill')).toContainText('Bar 8, not heard');
  await expect(dialog(page).getByText(/^Not heard: /)).toBeVisible();
  // With no count to draw, the bar is stepped to or typed.
  await count.fill('');
  const start = dialog(page).getByRole('textbox', { name: 'Start bar' });
  await expect(start).toHaveValue('8');
  await button(page, 'One bar later').click();
  await expect(start).toHaveValue('9');
  await start.fill('12');
  await count.fill('8+8');
  await expect(bar(page, 'Fill', 12)).toBeChecked();
  await button(page, 'Save').click();
  await expect(onChart(page)).toContainText('Bar 12');
});

test('splitting a section shares its scores out, and Undo puts them back', async ({ page }) => {
  await openChart(
    page,
    false,
    withScores(score('Groove', { bar: 1, loop: true }), score('Fill', { bar: 8 })),
  );
  await expect(onChart(page)).toHaveCount(2);
  await openVerse(page);
  await button(page, /^Arrange/).click();
  await button(page, /^Split in two/).click();
  await button(page, /^Split after bar/).click();
  await expect(onChart(page)).toHaveCount(3);
  await expect(onChart(page).last()).toHaveAccessibleName(/^Preview Fill .*plays bar 4/);
  await button(page, 'Cancel').click();
  await expect(dialog(page)).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(onChart(page)).toHaveCount(2);
  await expect(onChart(page).last()).toHaveAccessibleName(/^Preview Fill .*plays bar 8/);
});
