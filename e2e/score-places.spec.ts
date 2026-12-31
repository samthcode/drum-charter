import { expect, test, type Page } from '@playwright/test';
import { linkedMusicCopy, newDrumSheet, type DrumSheet } from '../src/lib/drums';
import { openChart } from './chart-fixture';
import { seeWhatIsThere, sideways } from './pill-helpers';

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
const openVerse = (page: Page) => page.getByRole('button', { name: /^Edit Verse 1 type/ }).click();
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

test(
  'the focus shelf wraps the removal toast between words and keeps Undo usable',
  { tag: '@safari' },
  async ({ page }) => {
    await openChart(page, false, withScores(score('Groove')));
    await page.getByRole('button', { name: 'Focus view', exact: true }).click();
    await openVerse(page);
    await button(page, /^Remove Groove/).click();
    await button(page, 'Save').click();

    const message = page.getByText('1 sheet removed from chart', { exact: true });
    await expect(message).toBeVisible();
    const lines = await message.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects().length;
    });
    expect(lines).toBeLessThanOrEqual(2);
    await expect(page.getByRole('button', { name: 'Dismiss notification' })).toBeInViewport({
      ratio: 1,
    });
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(onChart(page)).toHaveAccessibleName(/^Preview Groove/);
  },
);

test('one tap plays a groove through the whole section', async ({ page }) => {
  await openChart(page, false, withScores(score('Groove')));
  await openVerse(page);
  await expect(row(page, 'Groove')).toContainText('Silent');
  await plays(page, 'Loop').click();
  await expect(row(page, 'Groove')).toContainText('From bar 1');
  await expect(bar(page, 'Groove', 1)).toBeChecked();
  // Settings had left scores out of Play, so that is offered where it matters.
  const playing = dialog(page).getByRole('switch', { name: /^Hear scores when playing charts/ });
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

test(
  'a fill goes to the end, and a tap, a drag or the keys move it',
  { tag: '@safari' },
  async ({ page }) => {
    await openChart(
      page,
      false,
      withScores(score('Fill'), score('Groove', { bar: 1, loop: true })),
    );
    await openVerse(page);
    await row(page, 'Fill').click();
    await plays(page, 'Once').click();
    await expect(bar(page, 'Fill', 8)).toBeChecked();
    await expect(bar(page, 'Fill', 7)).toHaveAccessibleName('Bar 7, plays Groove');
    expect(await sideways(page)).toEqual([0]);
    // A finger can land anywhere in a bar's cell. Safari sizes a radio button its own way.
    const unpressable = await map(page, 'Fill')
      .locator('label')
      .evaluateAll((cells) =>
        cells.filter((cell) => {
          const radio = cell.querySelector('input')!.getBoundingClientRect();
          const box = cell.getBoundingClientRect();
          return radio.height < box.height - 4 || radio.width < box.width - 4;
        }),
      );
    expect(unpressable).toHaveLength(0);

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
  },
);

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

test('a part split in the middle goes on from there, and the open sheet says how', async ({
  page,
}) => {
  const part = score('Long part', { bar: 1 });
  part.bars = Array.from({ length: 8 }, () => structuredClone(part.bars[0]));
  await openChart(page, false, withScores(part));
  await openVerse(page);
  await button(page, /^Arrange/).click();
  await button(page, /^Split in two/).click();
  await button(page, /^Split after bar/).click();
  await expect(
    dialog(page).getByText('Verse 2 has its own copy of bars 5–8 of “Long part”'),
  ).toBeVisible();
  await expect(onChart(page)).toHaveCount(2);
  // Each half names only the bars it has.
  await expect(onChart(page).first()).toHaveAccessibleName(/plays bars 1–4 · Verse 1/);
  await expect(onChart(page).last()).toHaveAccessibleName(/^Preview .* 4 bars · plays bars 1–4/);
});

test('joining a section with no bar count says that scores will not play', async ({ page }) => {
  await openChart(page, false, (chart, song) => {
    withScores(score('Groove', { bar: 1, loop: true }), score('Fill', { bar: 8 }))!(chart, song);
    chart.content.sections[0].bars = null;
  });
  await page.getByRole('button', { name: 'Add bars for Intro', exact: true }).click();
  await button(page, /^Arrange/).click();
  await button(page, /^Merge/).click();
  await expect(
    dialog(page).getByText('2 scores no longer play, with no bar count to place them'),
  ).toBeVisible();
});

test('a cue says nothing of when its scores play', async ({ page }) => {
  await openChart(page, false, (chart, song) => {
    withScores(score('Groove', { bar: 1, loop: true }), score('Fill', { bar: 8 }))!(chart, song);
    Object.assign(chart.content.sections[1], { cue: true, expression: 'Stop' });
  });
  await expect(onChart(page)).toHaveCount(2);
  for (const music of await onChart(page).all()) {
    await expect(music).not.toHaveAccessibleName(/plays/);
    await expect(music).not.toContainText(/bar \d/i);
  }
});

test('one fill goes to another section in two places', async ({ page }) => {
  await openChart(page, false, withScores(score('Fill', { bar: 4 }), score('Fill', { bar: 8 })));
  await openVerse(page);
  const rows = dialog(page).getByRole('button', { name: /^Fill / });
  const other = dialog(page)
    .getByRole('group', { name: 'Also use Fill in' })
    .getByRole('button', { name: 'Verse 2', exact: true });
  for (const i of [0, 1]) {
    await rows.nth(i).click();
    await expect(other).toHaveAttribute('aria-pressed', 'false');
    await other.click();
    await expect(other).toHaveAttribute('aria-pressed', 'true');
  }
  await button(page, 'Save').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(onChart(page)).toHaveCount(4);
  await expect(onChart(page).nth(2)).toHaveAccessibleName(/plays bar 4 · Verse 2/);
  await expect(onChart(page).nth(3)).toHaveAccessibleName(/plays bar 8 · Verse 2/);
});

test('half the tempo keeps a fill at the end, and says what no longer plays', async ({ page }) => {
  await openChart(page, false, (chart) => {
    chart.content.bpmAuto = false;
    chart.content.sections.forEach((section) =>
      Object.assign(section, { bars: 8, barsAuto: true }),
    );
    chart.content.sections[1].sheets = [score('Stop', { bar: 6 }), score('Fill', { bar: 8 })];
  });
  await page.getByRole('button', { name: /show preview and tap tempo/i }).click();
  await page.getByRole('button', { name: /^Preview and tempo details/ }).click();
  await button(page, /^Half the tempo/).click();
  await button(page, 'Close dialog').click();
  const said = page.getByText('1 score now starts past the end of its section, so it won’t play');
  await expect(said).toBeVisible();
  await expect(onChart(page).first()).toHaveAccessibleName(/^Preview Fill .*plays bar 4/);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(onChart(page).nth(1)).toHaveAccessibleName(/^Preview Fill .*plays bar 8/);
});

test('a fill at the end follows its own section’s timing in the form, and back', async ({
  page,
}) => {
  await openChart(page, false, (chart) => {
    chart.content.bpmAuto = false;
    chart.content.sections.forEach((section) =>
      Object.assign(section, { bars: 8, barsAuto: true }),
    );
    chart.content.sections[1].sheets = [
      score('Groove', { bar: 1, loop: true }),
      score('Fill', { bar: 8 }),
    ];
  });
  const count = page.getByLabel('Bar count or expression');
  /** Change the timing, and expect the fill on whatever bar the count now ends at. */
  const time = async (change: () => Promise<unknown>) => {
    await button(page, /^Bars & timing/).click();
    await button(page, 'Section timing').click();
    await change();
    await button(page, 'Done').click();
    await seeWhatIsThere(page);
    await button(page, 'Done').click();
    const bars = await count.inputValue();
    await expect(row(page, 'Fill')).toContainText(`Bar ${bars} ·`);
    await row(page, 'Fill').click();
    await expect(bar(page, 'Fill', Number(bars))).toBeChecked();
    return Number(bars);
  };
  const tempo = (bpm: string) => time(() => page.getByLabel('Section BPM').fill(bpm));

  await openVerse(page);
  expect(await tempo('60')).toBeLessThan(8);
  expect(await tempo('200')).toBeGreaterThan(8);
  expect(await tempo('100')).toBe(8);
  const inThree = await time(() => button(page, '3/4').click());
  expect(inThree).toBeGreaterThan(8);

  // Nothing is kept until it is saved.
  await button(page, 'Cancel').click();
  await button(page, 'Discard').click();
  await expect(dialog(page)).toHaveCount(0);
  const fill = onChart(page).nth(1);
  await expect(fill).toHaveAccessibleName(/plays bar 8/);

  await openVerse(page);
  const slow = await tempo('60');
  await button(page, 'Save').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(fill).toHaveAccessibleName(new RegExp(`plays bar ${slow} `));
  await expect(page.getByRole('button', { name: `Edit Verse 1 bars: ${slow}` })).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(fill).toHaveAccessibleName(/plays bar 8/);
  await expect(page.getByRole('button', { name: 'Edit Verse 1 bars: 8' })).toBeVisible();
});

test('using the estimate keeps the bar map and a fill at the end', async ({ page }) => {
  await openChart(page, false, (chart, song) => {
    withScores(score('Fill', { bar: 4 }))!(chart, song);
    chart.content.sections[1].bars = 4;
  });
  await openVerse(page);
  await button(page, /^Use estimate/).click();
  await expect(bar(page, 'Fill', 8)).toBeChecked();
  await button(page, 'Automatic').click();
  await expect(bar(page, 'Fill', 4)).toBeChecked();
});

test('a count tried on the way to the estimate leaves the other fills where they were', async ({
  page,
}) => {
  await openChart(page, false, (chart, song) => {
    withScores(score('Middle', { bar: 4 }), score('Fill', { bar: 6 }))!(chart, song);
    chart.content.sections[1].bars = 6;
  });
  await openVerse(page);
  const count = page.getByLabel('Bar count or expression');
  await count.fill('4');
  await button(page, 'Use estimate · 8').click();
  await expect(row(page, 'Fill')).toContainText('Bar 8 ·');
  await expect(row(page, 'Middle')).toContainText('Bar 4 ·');
  await count.fill('6');
  await expect(row(page, 'Fill')).toContainText('Bar 6 ·');
  await expect(row(page, 'Middle')).toContainText('Bar 4 ·');
});

test('a choice of other sections holds when the timing then moves the fill', async ({ page }) => {
  const fill = score('Fill');
  const placed = (at: number) => ({ ...linkedMusicCopy(fill), playsFrom: { bar: at } });
  await openChart(page, false, (chart) => {
    chart.content.bpmAuto = false;
    chart.content.sections.forEach((section) =>
      Object.assign(section, { bars: 8, barsAuto: true }),
    );
    chart.content.sections[1].sheets = [placed(3), placed(8)];
    chart.content.sections[2].sheets = [placed(8)];
  });
  await expect(onChart(page)).toHaveCount(3);
  await openVerse(page);
  const last = dialog(page)
    .getByRole('button', { name: /^Fill / })
    .nth(1);
  const other = dialog(page)
    .getByRole('group', { name: 'Also use Fill in' })
    .getByRole('button', { name: 'Verse 2', exact: true });
  await last.click();
  await expect(other).toHaveAttribute('aria-pressed', 'true');
  await other.click();
  await button(page, /^Bars & timing/).click();
  await button(page, 'Section timing').click();
  await page.getByLabel('Section BPM').fill('60');
  await button(page, 'Done').click();
  await seeWhatIsThere(page);
  await button(page, 'Done').click();
  await expect(last).not.toContainText('Bar 8 ·');
  await last.click();
  await expect(other).toHaveAttribute('aria-pressed', 'false');
  await button(page, 'Save').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(onChart(page)).toHaveCount(2);
});

const scoreOf = (
  name: string,
  bars: number,
  meter: '4/4' | '3/4' = '4/4',
  playsFrom?: DrumSheet['playsFrom'],
): DrumSheet => {
  const base = newDrumSheet(meter);
  base.bars[0][0].hits = [{ tick: 0, drum: 'kick' }];
  base.bars[0][1].hits = [{ tick: 0, drum: 'snare' }];
  return {
    ...base,
    name,
    bars: Array.from({ length: bars }, () => structuredClone(base.bars[0])),
    ...(playsFrom && { playsFrom }),
  };
};

test('inserting a score defaults its position when length matches or divides the section', async ({
  page,
}) => {
  const pickFromLibrary = async (name: string) => {
    await button(page, 'From Sheet Music').click();
    const picker = page.getByRole('dialog', { name: 'From Sheet Music', exact: true });
    await picker.getByRole('button', { name: new RegExp(`^Insert ${name}\\b`) }).click();
    await expect(picker).toHaveCount(0);
  };

  await openChart(page, false, (chart, _song, library) => {
    chart.content.bpmAuto = false;
    Object.assign(chart.content.sections[0], { bars: 4, barsAuto: false });
    Object.assign(chart.content.sections[1], { bars: 8, barsAuto: false });
    Object.assign(chart.content.sections[2], { bars: 8, barsAuto: false });
    library!.sheetMusic = [
      scoreOf('IntroPart', 4),
      scoreOf('Groove', 2),
      scoreOf('Fill', 1),
      scoreOf('Odd', 3),
      scoreOf('Waltz', 2, '3/4'),
    ];
  });

  // Exact match (4-bar score in 4-bar Intro) -> plays once from bar 1.
  await page.getByRole('button', { name: /^Edit Intro type/ }).click();
  await pickFromLibrary('IntroPart');
  await expect(row(page, 'IntroPart')).toContainText('Bars 1–4');
  await expect(plays(page, 'Once')).toHaveAttribute('aria-pressed', 'true');
  await expect(bar(page, 'IntroPart', 1)).toBeChecked();
  await button(page, 'Save').click();
  await expect(dialog(page)).toHaveCount(0);

  // Multiple (2-bar Groove in 8-bar Verse 1) -> loops from bar 1; second score stays silent.
  await openVerse(page);
  await pickFromLibrary('Groove');
  await expect(row(page, 'Groove')).toContainText('From bar 1');
  await expect(plays(page, 'Loop')).toHaveAttribute('aria-pressed', 'true');
  await expect(bar(page, 'Groove', 1)).toBeChecked();
  await pickFromLibrary('Fill');
  await expect(row(page, 'Fill')).toContainText('Silent');
  await expect(plays(page, 'Silent')).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'Save').click();
  await expect(dialog(page)).toHaveCount(0);

  // Non-multiple (3-bar in 8-bar Verse 2) and incompatible metre (3/4 in 4/4) -> stay silent.
  await page.getByRole('button', { name: /^Edit Verse 2 type/ }).click();
  await pickFromLibrary('Odd');
  await expect(row(page, 'Odd')).toContainText('Silent');
  await pickFromLibrary('Waltz');
  await expect(row(page, 'Waltz')).toContainText('Silent');
  await button(page, 'Cancel').click();
  await button(page, 'Discard').click();
  await expect(dialog(page)).toHaveCount(0);

  // Moving a defaulted score by hand clears its default flag so "Also use in" carries the chosen bar.
  await page.getByRole('button', { name: /^Edit Verse 2 type/ }).click();
  await pickFromLibrary('Groove');
  await expect(bar(page, 'Groove', 1)).toBeChecked();
  await bar(page, 'Groove', 5).click();
  await expect(row(page, 'Groove')).toContainText('From bar 5');
  await button(page, 'Other sections').click();
  await dialog(page)
    .getByRole('group', { name: 'Also use Groove in' })
    .getByRole('button', { name: 'Intro', exact: true })
    .click();
  await button(page, 'Save').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: /^Preview Groove .*plays from bar 5 · Intro/ }),
  ).toBeVisible();
});

test('Play moves a playhead across placed chart scores and hides it on silent scores', async ({
  page,
}) => {
  await page.clock.install();
  const groove = scoreOf('Groove', 2, '4/4', { bar: 1, loop: true });
  const fill = scoreOf('Fill', 1, '4/4', { bar: 4 });
  const silent = scoreOf('Reference', 1);
  const verseBeat = scoreOf('VerseBeat', 1, '4/4', { bar: 1, loop: true });

  await openChart(page, false, (chart) => {
    chart.content.bpm = 120;
    chart.content.bpmAuto = false;
    Object.assign(chart.content.sections[0], {
      bars: 4,
      barsAuto: false,
      sheets: [groove, fill, silent],
    });
    Object.assign(chart.content.sections[1], {
      bars: 4,
      barsAuto: false,
      sheets: [verseBeat],
    });
    Object.assign(chart.content.sections[2], { bars: 4, barsAuto: false });
  });
  await page.evaluate(() => {
    const key = 'drumcharter:prefs:v1';
    const prefs = JSON.parse(localStorage.getItem(key) ?? '{}');
    localStorage.setItem(key, JSON.stringify({ ...prefs, countInLength: 'none' }));
  });
  await page.reload();

  const playheadOf = (id: string) =>
    page.locator(`[data-sheet-id="${id}"] [data-score-playhead] [data-state]`);
  const readHead = (id: string) =>
    playheadOf(id).evaluate((el) => {
      const box = el.getBoundingClientRect();
      const score = el.closest('[role="img"]')!.getBoundingClientRect();
      return {
        state: el.getAttribute('data-state'),
        x: box.left - score.left,
        height: box.height,
        inside: box.left >= score.left - 2 && box.right <= score.right + 2 && box.height > 10,
      };
    });

  // Idle: no playhead overlays mounted.
  await expect(page.locator('[data-score-playhead]')).toHaveCount(0);

  const shelf = page.locator('.pill-shelf');
  await shelf.getByRole('button', { name: 'Play', exact: true }).click();
  // Silent scores never mount a playhead overlay.
  await expect(page.locator(`[data-sheet-id="${silent.id}"] [data-score-playhead]`)).toHaveCount(0);

  // Bar 1 (0–2s at 120 BPM 4/4): Groove playhead is visible and moves right inside its stave.
  await page.clock.runFor(250);
  const early = await readHead(groove.id);
  expect(early.state).toBe('playing');
  expect(early.inside).toBe(true);
  expect((await readHead(fill.id)).state).toBe('hidden');

  await page.clock.runFor(800);
  const later = await readHead(groove.id);
  expect(later.state).toBe('playing');
  expect(later.inside).toBe(true);
  expect(later.x).toBeGreaterThan(early.x);

  // Bar 4 (6–8s): hands off cleanly from Groove to Fill.
  await page.clock.runFor(5_400);
  expect((await readHead(groove.id)).state).toBe('hidden');
  const onFill = await readHead(fill.id);
  expect(onFill.state).toBe('playing');
  expect(onFill.inside).toBe(true);

  // Verse 1 (8–16s): hands off to VerseBeat, pauses dimmed, and clears on Stop.
  await page.clock.runFor(2_000);
  expect((await readHead(fill.id)).state).toBe('hidden');
  const onVerse = await readHead(verseBeat.id);
  expect(onVerse.state).toBe('playing');
  expect(onVerse.inside).toBe(true);

  await shelf.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.clock.runFor(50);
  expect((await readHead(verseBeat.id)).state).toBe('paused');

  // There is no ticking clock to repaint either score after a paused seek.
  const slider = page.getByRole('slider', { name: 'Chart position' });
  await slider.press('Home');
  await page.clock.runFor(50);
  expect((await readHead(verseBeat.id)).state).toBe('hidden');
  expect((await readHead(groove.id)).state).toBe('paused');
  await slider.press('PageDown');
  await page.clock.runFor(50);
  expect((await readHead(groove.id)).state).toBe('hidden');
  expect((await readHead(verseBeat.id)).state).toBe('paused');

  await shelf.getByRole('button', { name: 'Start again', exact: true }).click();
  await expect(page.locator('[data-score-playhead]')).toHaveCount(0);
});

for (const [label, viewport] of [
  ['phone portrait', { width: 360, height: 780 }],
  ['phone landscape', { width: 667, height: 375 }],
] as const) {
  test(`Play & follow keeps a looping score playhead on screen (${label})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.clock.install();
    const groove = scoreOf('Groove', 2, '4/4', { bar: 1, loop: true });
    const fill = scoreOf('Fill', 1, '4/4', { bar: 4 });
    const silent = scoreOf('Reference', 1);
    const verseBeat = scoreOf('VerseBeat', 2, '4/4', { bar: 1, loop: true });

    await openChart(page, false, (chart) => {
      chart.content.bpm = 120;
      chart.content.bpmAuto = false;
      Object.assign(chart.content.sections[0], {
        bars: 4,
        barsAuto: false,
        sheets: [groove, fill, silent],
      });
      Object.assign(chart.content.sections[1], {
        bars: 8,
        barsAuto: false,
        sheets: [verseBeat],
      });
      Object.assign(chart.content.sections[2], { bars: 8, barsAuto: false });
    });
    await page.evaluate(() => {
      const key = 'drumcharter:prefs:v1';
      const prefs = JSON.parse(localStorage.getItem(key) ?? '{}');
      localStorage.setItem(key, JSON.stringify({ ...prefs, countInLength: 'none' }));
    });
    await page.reload();

    const shelf = page.locator('.pill-shelf');
    await shelf.getByRole('button', { name: 'Play', exact: true }).click();

    const headBounds = (id: string) =>
      page.locator(`[data-sheet-id="${id}"] [data-score-playhead] [data-state]`).evaluate((el) => {
        const head = el.getBoundingClientRect();
        const header = document.querySelector<HTMLElement>('.sheet-page > .sheet-head');
        const bandTop =
          header && getComputedStyle(header).position === 'sticky'
            ? header.getBoundingClientRect().bottom
            : 0;
        const dock = document.querySelector('.pill-dock-stage')?.getBoundingClientRect();
        const bandBottom = dock && dock.top > bandTop ? dock.top : window.innerHeight;
        const labelEl = el.closest('[role="img"]')?.previousElementSibling;
        const labelTop =
          labelEl instanceof HTMLElement && labelEl.getBoundingClientRect().height > 0
            ? labelEl.getBoundingClientRect().top
            : head.top;
        return {
          state: el.getAttribute('data-state'),
          top: head.top,
          labelTop,
          bottom: head.bottom,
          bandTop,
          bandBottom,
        };
      });

    // Bar 3 (4–6s): Groove (and its bar label) stay visible in the reading band on its second loop.
    await page.clock.runFor(4_600);
    await expect
      .poll(async () => {
        const b = await headBounds(groove.id);
        return (
          b.state === 'playing' &&
          b.labelTop >= b.bandTop - 2 &&
          b.top >= b.bandTop - 2 &&
          b.bottom <= b.bandBottom + 2
        );
      })
      .toBe(true);

    // Bar 4 (6–8s): Fill playhead and its bar label are brought into the reading band too.
    await page.clock.runFor(2_200);
    await expect
      .poll(async () => {
        const b = await headBounds(fill.id);
        return (
          b.state === 'playing' &&
          b.labelTop >= b.bandTop - 2 &&
          b.top >= b.bandTop - 2 &&
          b.bottom <= b.bandBottom + 2
        );
      })
      .toBe(true);
  });
}

test('Both view with long lyrics still follows down to the end of a looping section', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.install();
  const groove = scoreOf('Groove', 2, '4/4', { bar: 1, loop: true });
  const lyricLines = Array.from({ length: 28 }, (_, i) => ({
    id: `v1-line-${i}`,
    text: `Long verse lyric line number ${i + 1}`,
    stanza: Math.floor(i / 4),
    time: null,
  }));

  await openChart(page, false, (chart) => {
    chart.content.bpm = 120;
    chart.content.bpmAuto = false;
    chart.source.lines = lyricLines;
    chart.source.raw = lyricLines.map((l) => l.text).join('\n');
    Object.assign(chart.content.sections[0], { bars: 2, barsAuto: false, lines: [] });
    Object.assign(chart.content.sections[1], {
      bars: 16,
      barsAuto: false,
      lines: structuredClone(lyricLines),
      lyricRange: { start: 0, end: lyricLines.length },
      sheets: [groove],
    });
    Object.assign(chart.content.sections[2], { bars: 4, barsAuto: false, lines: [] });
  });
  await page.evaluate(() => {
    const key = 'drumcharter:prefs:v1';
    const prefs = JSON.parse(localStorage.getItem(key) ?? '{}');
    localStorage.setItem(key, JSON.stringify({ ...prefs, countInLength: 'none' }));
  });
  await page.reload();
  await expect(page.locator('.timeline[data-paired="true"]')).toBeVisible();

  await page.locator('.pill-shelf').getByRole('button', { name: 'Play', exact: true }).click();
  // Intro is 4s (2 bars); bar 6 of Verse 1 (~15s) sits inside the hold window before lyrics pass
  // the groove. Scrolling away by hand and pressing Follow must bring the groove back immediately.
  await page.clock.runFor(15_000);
  await page.mouse.wheel(0, 600);
  await page.clock.runFor(200);
  await page.locator('.pill-shelf').getByRole('button', { name: 'Follow the song' }).click();
  await page.clock.runFor(1_000);
  // Native smooth scroll runs on Chromium's real compositor clock, not page.clock.
  await expect
    .poll(() =>
      page
        .locator(`[data-sheet-id="${groove.id}"] [data-score-playhead] [data-state]`)
        .evaluate((el) => {
          const head = el.getBoundingClientRect();
          const header = document.querySelector<HTMLElement>('.sheet-page > .sheet-head');
          const bandTop =
            header && getComputedStyle(header).position === 'sticky'
              ? header.getBoundingClientRect().bottom
              : 0;
          const dock = document.querySelector('.pill-dock-stage')?.getBoundingClientRect();
          const bandBottom = dock && dock.top > bandTop ? dock.top : window.innerHeight;
          return head.top >= bandTop - 2 && head.bottom <= bandBottom + 2;
        }),
    )
    .toBe(true);

  // At 31s we are late in Verse 1 (bar 14): lyrics and spine playhead stay in the reading band.
  await page.clock.runFor(15_000);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const head = document.querySelector('.timeline-follow-head')!.getBoundingClientRect();
        const header = document.querySelector<HTMLElement>('.sheet-page > .sheet-head');
        const bandTop =
          header && getComputedStyle(header).position === 'sticky'
            ? header.getBoundingClientRect().bottom
            : 0;
        const dock = document.querySelector('.pill-dock-stage')?.getBoundingClientRect();
        const bandBottom = dock && dock.top > bandTop ? dock.top : window.innerHeight;
        return head.top >= bandTop && head.bottom <= bandBottom;
      }),
    )
    .toBe(true);
});

test('Both view glides smoothly without repeated smooth jumps when stacked scores outgrow lyrics', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.clock.install();
  const groove = scoreOf('Groove', 2, '4/4', { bar: 1, loop: true });
  const refs = [scoreOf('Ref 1', 8), scoreOf('Ref 2', 8), scoreOf('Ref 3', 8)];
  const lyricLines = Array.from({ length: 14 }, (_, i) => ({
    id: `m-line-${i}`,
    text: `Medium verse lyric line ${i + 1}`,
    stanza: Math.floor(i / 4),
    time: null,
  }));

  await openChart(page, false, (chart) => {
    chart.content.bpm = 120;
    chart.content.bpmAuto = false;
    chart.source.lines = lyricLines;
    chart.source.raw = lyricLines.map((l) => l.text).join('\n');
    Object.assign(chart.content.sections[0], { bars: 2, barsAuto: false, lines: [] });
    Object.assign(chart.content.sections[1], {
      bars: 16,
      barsAuto: false,
      lines: structuredClone(lyricLines),
      lyricRange: { start: 0, end: lyricLines.length },
      sheets: [groove, ...refs],
    });
    Object.assign(chart.content.sections[2], { bars: 4, barsAuto: false, lines: [] });
  });
  await page.evaluate(() => {
    const key = 'drumcharter:prefs:v1';
    const prefs = JSON.parse(localStorage.getItem(key) ?? '{}');
    localStorage.setItem(key, JSON.stringify({ ...prefs, countInLength: 'none' }));
  });
  await page.reload();
  await expect(page.locator('.timeline[data-paired="true"]')).toBeVisible();

  await page.locator('.pill-shelf').getByRole('button', { name: 'Play', exact: true }).click();
  // Advance into Verse 1 and let initial section entry settle, then count smooth scrollTo calls.
  await page.clock.runFor(10_000);
  await page.evaluate(() => {
    const win = window as unknown as { __smoothScrolls: number };
    win.__smoothScrolls = 0;
    const orig = window.scrollTo.bind(window);
    window.scrollTo = ((...args: unknown[]) => {
      const opt = args[0];
      if (opt && typeof opt === 'object' && (opt as ScrollToOptions).behavior === 'smooth')
        win.__smoothScrolls++;
      return (orig as (...a: unknown[]) => void)(...args);
    }) as typeof window.scrollTo;
  });
  await page.clock.runFor(24_000);
  const { smoothScrolls, headTop, headBottom, bandTop, bandBottom } = await page.evaluate(
    (sheetId) => {
      const win = window as unknown as { __smoothScrolls: number };
      const head = document
        .querySelector(`[data-sheet-id="${sheetId}"] [data-score-playhead] [data-state]`)!
        .getBoundingClientRect();
      const header = document.querySelector<HTMLElement>('.sheet-page > .sheet-head');
      const bandTop =
        header && getComputedStyle(header).position === 'sticky'
          ? header.getBoundingClientRect().bottom
          : 0;
      const dock = document.querySelector('.pill-dock-stage')?.getBoundingClientRect();
      const bandBottom = dock && dock.top > bandTop ? dock.top : window.innerHeight;
      return {
        smoothScrolls: win.__smoothScrolls,
        headTop: head.top,
        headBottom: head.bottom,
        bandTop,
        bandBottom,
      };
    },
    groove.id,
  );
  expect(smoothScrolls).toBe(0);
  // All 14 lines already fit beside the groove at 1366×768, so the groove stays in the band.
  expect(headTop).toBeGreaterThanOrEqual(bandTop - 2);
  expect(headBottom).toBeLessThanOrEqual(bandBottom + 2);
});

test('Both view glides smoothly when tall lyrics and even taller stacked scores both exceed the band', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.clock.install();
  const groove = scoreOf('Groove', 2, '4/4', { bar: 1, loop: true });
  const nextGroove = scoreOf('NextGroove', 2, '4/4', { bar: 1, loop: true });
  const refs = [scoreOf('Ref 1', 8), scoreOf('Ref 2', 8), scoreOf('Ref 3', 8), scoreOf('Ref 4', 8)];
  const lyricLines = Array.from({ length: 24 }, (_, i) => ({
    id: `t-line-${i}`,
    text: `Tall verse lyric line ${i + 1}`,
    stanza: Math.floor(i / 4),
    time: null,
  }));

  let nextSectionId = '';
  await openChart(page, false, (chart) => {
    chart.content.bpm = 120;
    chart.content.bpmAuto = false;
    chart.source.lines = lyricLines;
    chart.source.raw = lyricLines.map((l) => l.text).join('\n');
    Object.assign(chart.content.sections[0], { bars: 2, barsAuto: false, lines: [] });
    Object.assign(chart.content.sections[1], {
      bars: 16,
      barsAuto: false,
      lines: structuredClone(lyricLines),
      lyricRange: { start: 0, end: lyricLines.length },
      sheets: [groove, ...refs],
    });
    nextSectionId = chart.content.sections[2].id;
    Object.assign(chart.content.sections[2], {
      bars: 4,
      barsAuto: false,
      lines: [],
      sheets: [nextGroove],
    });
  });
  await page.evaluate(() => {
    const key = 'drumcharter:prefs:v1';
    const prefs = JSON.parse(localStorage.getItem(key) ?? '{}');
    localStorage.setItem(key, JSON.stringify({ ...prefs, countInLength: 'none' }));
  });
  await page.reload();
  await expect(page.locator('.timeline[data-paired="true"]')).toBeVisible();

  await page.locator('.pill-shelf').getByRole('button', { name: 'Play', exact: true }).click();
  await page.clock.runFor(10_000);
  await page.evaluate(() => {
    const win = window as unknown as { __smoothScrolls: number };
    win.__smoothScrolls = 0;
    const orig = window.scrollTo.bind(window);
    window.scrollTo = ((...args: unknown[]) => {
      const opt = args[0];
      if (opt && typeof opt === 'object' && (opt as ScrollToOptions).behavior === 'smooth')
        win.__smoothScrolls++;
      return (orig as (...a: unknown[]) => void)(...args);
    }) as typeof window.scrollTo;
  });
  // At 34s (bar 15 of Verse 1, 2s before Verse 2): last lyric line clears the dock fade (~45px).
  await page.clock.runFor(24_000);
  const beforeChange = await page.evaluate(() => {
    const win = window as unknown as { __smoothScrolls: number };
    const lines = document.querySelectorAll('.timeline-linked-lyrics .section-lyric-line');
    const last = lines[lines.length - 1]!.getBoundingClientRect();
    const header = document.querySelector<HTMLElement>('.sheet-page > .sheet-head');
    const bandTop =
      header && getComputedStyle(header).position === 'sticky'
        ? header.getBoundingClientRect().bottom
        : 0;
    const dock = document.querySelector('.pill-dock-stage')?.getBoundingClientRect();
    const bandBottom = dock && dock.top > bandTop ? dock.top : window.innerHeight;
    return { smoothScrolls: win.__smoothScrolls, lastLineBottom: last.bottom, bandBottom };
  });
  expect(beforeChange.smoothScrolls).toBe(0);
  expect(beforeChange.lastLineBottom).toBeLessThanOrEqual(beforeChange.bandBottom - 48);

  // Confirm the next section's score activates on transition (read-ahead and no-jump across the
  // change are asserted in the 28-line test below).
  await page.clock.runFor(3_000);
  const nextActive = await page.evaluate(
    (id) =>
      document
        .querySelector(`[data-section-id="${id}"] [data-score-playhead] [data-state]`)
        ?.getAttribute('data-state'),
    nextSectionId,
  );
  expect(nextActive).toBe('playing');
});

test('Both view glides smoothly into a placed next section without jumping at the change', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.install();
  const groove = scoreOf('Groove', 2, '4/4', { bar: 1, loop: true });
  const nextGroove = scoreOf('NextGroove', 2, '4/4', { bar: 1, loop: true });
  const lyricLines = Array.from({ length: 28 }, (_, i) => ({
    id: `n-line-${i}`,
    text: `Transition verse lyric line ${i + 1}`,
    stanza: Math.floor(i / 4),
    time: null,
  }));

  let nextSectionId = '';
  await openChart(page, false, (chart) => {
    chart.content.bpm = 120;
    chart.content.bpmAuto = false;
    chart.source.lines = lyricLines;
    chart.source.raw = lyricLines.map((l) => l.text).join('\n');
    Object.assign(chart.content.sections[0], { bars: 2, barsAuto: false, lines: [] });
    Object.assign(chart.content.sections[1], {
      bars: 16,
      barsAuto: false,
      lines: structuredClone(lyricLines),
      lyricRange: { start: 0, end: lyricLines.length },
      sheets: [groove],
    });
    nextSectionId = chart.content.sections[2].id;
    Object.assign(chart.content.sections[2], {
      bars: 4,
      barsAuto: false,
      lines: [],
      sheets: [nextGroove],
    });
  });
  await page.evaluate(() => {
    const key = 'drumcharter:prefs:v1';
    const prefs = JSON.parse(localStorage.getItem(key) ?? '{}');
    localStorage.setItem(key, JSON.stringify({ ...prefs, countInLength: 'none' }));
  });
  await page.reload();
  await expect(page.locator('.timeline[data-paired="true"]')).toBeVisible();

  await page.locator('.pill-shelf').getByRole('button', { name: 'Play', exact: true }).click();
  await page.clock.runFor(10_000);
  await page.evaluate(() => {
    const win = window as unknown as { __smoothScrolls: number };
    win.__smoothScrolls = 0;
    const orig = window.scrollTo.bind(window);
    window.scrollTo = ((...args: unknown[]) => {
      const opt = args[0];
      if (opt && typeof opt === 'object' && (opt as ScrollToOptions).behavior === 'smooth')
        win.__smoothScrolls++;
      return (orig as (...a: unknown[]) => void)(...args);
    }) as typeof window.scrollTo;
  });
  // At 34s (2s before Verse 2 at 36s): next section top is already inside the band for read-ahead.
  await page.clock.runFor(24_000);
  const ahead = await page.evaluate((id) => {
    const row = document.querySelector(`[data-section-id="${id}"]`)!.getBoundingClientRect();
    const header = document.querySelector<HTMLElement>('.sheet-page > .sheet-head');
    const bandTop =
      header && getComputedStyle(header).position === 'sticky'
        ? header.getBoundingClientRect().bottom
        : 0;
    const dock = document.querySelector('.pill-dock-stage')?.getBoundingClientRect();
    const bandBottom = dock && dock.top > bandTop ? dock.top : window.innerHeight;
    return { nextTop: row.top, bandTop, bandBottom };
  }, nextSectionId);
  expect(ahead.nextTop).toBeGreaterThanOrEqual(ahead.bandTop);
  expect(ahead.nextTop).toBeLessThanOrEqual(ahead.bandBottom - 48);

  // Run past the section change (36s -> 38s): zero smooth jumps.
  await page.clock.runFor(4_000);
  const smoothScrolls = await page.evaluate(
    () => (window as unknown as { __smoothScrolls: number }).__smoothScrolls,
  );
  expect(smoothScrolls).toBe(0);
});

test('Both view with short lyrics and stacked silent scores keeps the looping groove in view', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.clock.install();
  const groove = scoreOf('Groove', 4, '4/4', { bar: 1, loop: true });
  const ref1 = scoreOf('Reference 1', 8);
  const ref2 = scoreOf('Reference 2', 8);
  const line = { id: 'short-line', text: 'One short line', stanza: 0, time: null };

  await openChart(page, false, (chart) => {
    chart.content.bpm = 120;
    chart.content.bpmAuto = false;
    chart.source.lines = [line];
    chart.source.raw = line.text;
    Object.assign(chart.content.sections[0], { bars: 2, barsAuto: false, lines: [] });
    Object.assign(chart.content.sections[1], {
      bars: 16,
      barsAuto: false,
      lines: [structuredClone(line)],
      lyricRange: { start: 0, end: 1 },
      sheets: [groove, ref1, ref2],
    });
    Object.assign(chart.content.sections[2], { bars: 4, barsAuto: false, lines: [] });
  });
  await page.evaluate(() => {
    const key = 'drumcharter:prefs:v1';
    const prefs = JSON.parse(localStorage.getItem(key) ?? '{}');
    localStorage.setItem(key, JSON.stringify({ ...prefs, countInLength: 'none' }));
  });
  await page.reload();
  await expect(page.locator('.timeline[data-paired="true"]')).toBeVisible();

  await page.locator('.pill-shelf').getByRole('button', { name: 'Play', exact: true }).click();
  // Intro is 4s (2 bars); Verse 1 is 32s (16 bars). At 31s we are on bar 14 of Verse 1.
  await page.clock.runFor(31_000);
  const pos = await page
    .locator(`[data-sheet-id="${groove.id}"] [data-score-playhead] [data-state]`)
    .evaluate((el) => {
      const head = el.getBoundingClientRect();
      const header = document.querySelector<HTMLElement>('.sheet-page > .sheet-head');
      const bandTop =
        header && getComputedStyle(header).position === 'sticky'
          ? header.getBoundingClientRect().bottom
          : 0;
      const dock = document.querySelector('.pill-dock-stage')?.getBoundingClientRect();
      const bandBottom = dock && dock.top > bandTop ? dock.top : window.innerHeight;
      return {
        state: el.getAttribute('data-state'),
        top: head.top,
        bottom: head.bottom,
        bandTop,
        bandBottom,
      };
    });
  expect(pos.state).toBe('playing');
  expect(pos.top).toBeGreaterThanOrEqual(pos.bandTop - 2);
  expect(pos.bottom).toBeLessThanOrEqual(pos.bandBottom + 2);
});
