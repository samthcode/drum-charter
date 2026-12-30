import { expect, test, type Locator } from '@playwright/test';
import { buildLocalBackup } from '../src/lib/library-store';
import { createDemo } from '../src/lib/demo';
import { emptyLibrary, newSection } from '../src/lib/model';
import {
  barOf,
  beatOf,
  button,
  count,
  drag,
  editorOf,
  finger,
  metreOf,
  middle,
  newScore,
  pickMetre,
  repeatLastBar,
  tool,
  written,
} from './score-editor';

/** The space on the pad beside a drum's name, level with a count. */
async function padAt(editor: Locator, drum: string, step: Locator) {
  const row = editor.getByRole('group', { name: 'Drum kit', exact: true });
  const { y } = await middle(button(row, drum));
  return { x: (await middle(step)).x, y };
}

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('a tap on the pad writes that drum at that step, and a hold opens the note', async ({
    page,
  }) => {
    const editor = await newScore(page);
    const at = async (drum: string, beat: number, said?: string) =>
      padAt(editor, drum, count(editor, beat, said));
    const tap = async (...place: Parameters<typeof at>) => {
      const { x, y } = await at(...place);
      await page.touchscreen.tap(x, y);
    };
    await tap('Snare', 2);
    await written(editor, 'Bar 1 of 1, beat 2, 1 of 2 Snare');
    await tap('Kick', 1, '&');
    await written(editor, 'Bar 1 of 1, beat 1, 2 of 2 Kick');
    // The same place again takes it out.
    await tap('Kick', 1, '&');
    await written(editor, 'Bar 1 of 1, beat 1, rest');

    // A finger that slides reaches the drum it ends on.
    const touch = await finger(page);
    const [from, to] = [await at('Kick', 3), await at('Floor tom', 3)];
    await touch('touchStart', from);
    await touch('touchMove', { x: from.x, y: (from.y + to.y) / 2 });
    await touch('touchMove', to);
    await touch('touchEnd');
    await written(editor, 'Bar 1 of 1, beat 3, 1 of 2 Floor tom');

    await touch('touchStart', await at('Snare', 2));
    const note = editor.getByRole('group', { name: 'Edit note', exact: true });
    await expect(note).toContainText('Snare');
    await touch('touchEnd');
    await button(note, 'Finish focus').tap();
    await written(editor, 'Bar 1 of 1, beat 2, 1 of 2 Snare');
  });

  test('a drum held by its name goes in wherever the counts are tapped', async ({ page }) => {
    const editor = await newScore(page);
    const touch = await finger(page);
    await touch('touchStart', await middle(button(editor, 'Kick')));
    await expect(button(editor, 'Kick, locked')).toBeVisible();
    await touch('touchEnd');
    await count(editor, 1).tap();
    await count(editor, 3, '&').tap();
    await written(editor, 'Bar 1 of 1, beat 3, 2 of 2 Kick');
    // Another name takes the lock over, and its own name lets it go.
    await button(editor, 'Snare').tap();
    await count(editor, 2).tap();
    await written(editor, 'Bar 1 of 1, beat 2, 1 of 2 Snare');
    await button(editor, 'Snare, locked').tap();
    await count(editor, 1).tap();
    await written(editor, 'Bar 1 of 1, beat 1, 1 of 2 Kick');
  });

  test('a brush stays on for new hits until it is tapped again', async ({ page }) => {
    const editor = await newScore(page);
    await button(editor, 'Accent').tap();
    await button(editor, 'Snare').tap();
    await count(editor, 2).tap();
    await button(editor, 'Snare').tap();
    await written(editor, 'Bar 1 of 1, beat 2, 1 of 2 accent Snare');
    await button(editor, 'Accent').tap();
    await count(editor, 3).tap();
    await button(editor, 'Snare').tap();
    await written(editor, 'Bar 1 of 1, beat 3, 1 of 2 Snare');

    // The stroke picked last keeps the place at the end of the row.
    await expect(button(editor, 'Drag')).toHaveCount(0);
    await tool(editor, 'Drag');
    await expect(button(editor, 'Drag')).toHaveAttribute('aria-pressed', 'true');
    await count(editor, 4).tap();
    await button(editor, 'Snare').tap();
    await written(editor, /beat 4, .*drag.*Snare|beat 4, .*Snare.*drag/i);
    await button(editor, 'Drag').tap();
    await expect(button(editor, 'Drag')).toHaveAttribute('aria-pressed', 'false');
  });

  test('holding any brush puts the whole brush down', async ({ page }) => {
    const editor = await newScore(page);
    await button(editor, 'Accent').tap();
    await button(editor, 'Flam').tap();
    await expect(button(editor, 'Flam')).toHaveAttribute('aria-pressed', 'true');
    const touch = await finger(page);
    await touch('touchStart', await middle(button(editor, 'Flam')));
    await expect(button(editor, 'Accent')).toHaveAttribute('aria-pressed', 'false');
    await touch('touchEnd');
    await expect(button(editor, 'Flam')).toHaveAttribute('aria-pressed', 'false');
  });

  test('a note held while the score changes does not undo the change', async ({ page }) => {
    const editor = await newScore(page);
    await button(editor, 'Snare').tap();
    const touch = await finger(page);
    await touch('touchStart', await padAt(editor, 'Snare', count(editor, 1)));
    await page.keyboard.press('k');
    await written(editor, /Kick/);
    // Long enough for the hold to have opened the note.
    await page.waitForTimeout(700);
    await written(editor, /Kick/);
    await touch('touchEnd');
  });

  test('sticking walks from note to note, and a pattern covers the bar', async ({ page }) => {
    const editor = await newScore(page);
    await button(editor, '1/16').tap();
    await button(editor, 'Snare').tap();
    await barOf(editor, 1).tap();
    await button(editor, 'Fill bar 1 · Snare').tap();
    await button(editor, 'Done with selection').tap();
    await tool(editor, 'Sticking');
    const tools = editor.getByRole('group', { name: 'Sticking', exact: true });
    await tools.getByRole('button', { name: /^Right hand/ }).tap();
    await tools.getByRole('button', { name: /^Left hand/ }).tap();
    await written(editor, /1 of 4 Snare R, 2 of 4 Snare L, 3 of 4 Snare, 4 of 4 Snare$/);
    await tools.getByRole('button', { name: /^Paradiddle over/ }).tap();
    await button(editor, 'Finish sticking').tap();
    await count(editor, 1).tap();
    await written(editor, /3 of 4 Snare [RL], 4 of 4 Snare [RL]$/);
    await button(editor, 'Undo hit or change').tap();
    await written(editor, /1 of 4 Snare R, 2 of 4 Snare L, 3 of 4 Snare, 4 of 4 Snare$/);
  });

  test('the stave and the pad keep their places as tools open', async ({ page }) => {
    const editor = await newScore(page);
    await button(editor, 'Snare').tap();
    const places = async () =>
      Promise.all(
        ['Stave', 'Count', 'Drum kit'].map(async (name) => {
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
    const steps: [open: () => Promise<void>, close: string][] = [
      [() => tool(editor, 'Edit note'), 'Finish focus'],
      [() => tool(editor, 'Sticking'), 'Finish sticking'],
      [() => barOf(editor, 1).tap(), 'Done with selection'],
      [() => button(editor, 'Accent').tap(), 'Accent'],
      [() => button(editor, 'Add bar').tap(), 'Undo hit or change'],
    ];
    for (const [open, close] of steps) {
      await open();
      expect(await places(), `before ${close}`).toEqual(before);
      await button(editor, close).tap();
      expect(await places(), `after ${close}`).toEqual(before);
    }
  });
});

test('the lines of the stave and the pad run straight on past the drum names', async ({ page }) => {
  const editor = await newScore(page);
  for (const drum of ['Snare', 'Kick', 'Crash']) await button(editor, drum).click();
  for (let i = 0; i < 3; i++) await repeatLastBar(editor);
  for (const [width, height] of [
    [390, 844],
    [667, 375],
    [820, 1180],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height });
    for (const bar of [1, 3]) {
      await barOf(editor, bar).click();
      await expect
        .poll(() =>
          editor.locator('[data-sheet-gesture="tape"]').evaluate((tape) => {
            const roll = tape.querySelector('[data-tape-roll]')!.getBoundingClientRect();
            const names = tape.querySelector('[aria-label="Drum kit"]')!.getBoundingClientRect();
            const lines = [...tape.querySelectorAll('[data-staff-line]')].map((line) =>
              line.getBoundingClientRect(),
            );
            return {
              lines: lines.length,
              whole: lines.every((l) => l.left <= names.left && l.right >= roll.right),
            };
          }),
        )
        .toEqual({ lines: 10, whole: true });
    }
  }
});

test('beats that fill a bar repeat as a new bar, as the bar itself does', async ({ page }) => {
  const editor = await newScore(page);
  await button(editor, 'Snare').click();
  await button(editor, 'New bar').click();
  await button(editor, 'Kick').click();
  await beatOf(editor, 1).click();
  await beatOf(editor, 4).click({ modifiers: ['Shift'] });
  await button(editor, 'Repeat bar 1').click();
  await expect(barOf(editor, 3)).toBeVisible();
  await barOf(editor, 3).click();
  await written(editor, 'Bar 3 of 3, beat 1, 1 of 2 Kick. Bar 3 selected');
});

test('a tap reaches either of two notes that share a place', async ({ page }) => {
  const editor = await newScore(page);
  await button(editor, 'Every drum').click();
  await button(editor, 'High tom').click();
  await button(editor, 'Cowbell').click();
  await written(editor, /High tom.*Cowbell|Cowbell.*High tom/);
  const head = async (drum: string) => middle(editor.locator(`[data-pad] [data-note="${drum}"]`));
  const cowbell = await head('cowbell');
  await page.mouse.click(cowbell.x, cowbell.y);
  await written(editor, 'Bar 1 of 1, beat 1, 1 of 2 High tom');
  await button(editor, 'Cowbell').click();
  const tom = await head('high');
  await page.mouse.click(tom.x, tom.y);
  await written(editor, 'Bar 1 of 1, beat 1, 1 of 2 Cowbell');
});

test('undo in the middle of a drag leaves the editor working', async ({ page }) => {
  const editor = await newScore(page);
  await button(editor, 'Snare').click();
  await button(editor, 'New bar').click();
  const [one, two] = [await middle(barOf(editor, 1)), await middle(barOf(editor, 2))];
  await page.mouse.move(two.x, two.y);
  await page.mouse.down();
  await page.mouse.move(one.x, one.y, { steps: 4 });
  await page.mouse.move(two.x, two.y, { steps: 4 });
  await page.keyboard.press('ControlOrMeta+z');
  await expect(barOf(editor, 2)).toHaveCount(0);
  await page.mouse.move(one.x, one.y, { steps: 4 });
  await page.mouse.up();
  await written(editor, 'Bar 1 of 1, beat 1, 1 of 2 Snare');

  await button(editor, 'New bar').click();
  const [from, to] = [
    await middle(count(editor, 1, '1', 2)),
    await middle(count(editor, 2, '2', 2)),
  ];
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.keyboard.press('ControlOrMeta+z');
  await expect(barOf(editor, 2)).toHaveCount(0);
  await page.mouse.move(from.x, from.y, { steps: 4 });
  await page.mouse.up();
  await written(editor, /^Bar 1 of 1/);
});

test('a drag along the counts that comes back writes nothing', async ({ page }) => {
  const editor = await newScore(page);
  const kick = await middle(button(editor, 'Kick'));
  await page.mouse.move(kick.x, kick.y);
  await page.mouse.down();
  await expect(button(editor, 'Kick, locked')).toBeVisible();
  await page.mouse.up();
  const [from, to] = [await middle(count(editor, 2)), await middle(count(editor, 3))];
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.move(from.x, from.y, { steps: 4 });
  await page.mouse.up();
  await written(editor, /beat 2, rest$/);
});

test('the keyboard stays in Focus while it covers the kit', async ({ page }) => {
  const editor = await newScore(page);
  await button(editor, 'Snare').click();
  await tool(editor, 'Edit note');
  await expect(button(editor, 'Finish focus')).toBeFocused();
  const covered = editor.getByRole('group', { name: /^(Drum kit|Count)$/ }).locator(':focus');
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Shift+Tab');
    await expect(covered).toHaveCount(0);
    for (const name of ['Every drum', 'New bar'])
      await expect(button(editor, name)).not.toBeFocused();
  }
  await button(editor, 'Finish focus').click();
  await expect(button(editor, 'Kick')).toBeVisible();
});

test('selected steps are marked, moved and repeated', async ({ page }) => {
  const editor = await newScore(page);
  await button(editor, 'Snare').click();
  await button(editor, 'Repeat beat').click();
  await drag(page, count(editor, 1), count(editor, 2, '&'));
  const range = editor.getByRole('group', { name: /^Change / });
  await expect(range).toBeVisible();
  await button(editor, 'Accent').click();
  await range.getByRole('button', { name: /^Repeat / }).click();
  // The repeat stays selected, so it can go on or be cleared.
  await range.getByRole('button', { name: /^Repeat / }).click();
  await editor.getByRole('button', { name: /^Clear / }).click();
  await page.keyboard.press('Escape');
  await expect(button(editor, 'Done with selection')).toHaveCount(0);
  await written(editor, /^(?!.*Snare)/);
  for (const beat of [1, 2]) {
    await count(editor, beat).click();
    await written(editor, new RegExp(`^Bar 1 of \\d+, beat ${beat}, 1 of 2 accent Snare$`));
  }
});

test('the score can be seen in its own spacing, and written in there too', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const editor = await newScore(page);
  await button(editor, '1/16').click();
  const spacing = button(editor, 'Spacing as written');
  const room = () =>
    editor.locator('[data-tape-roll]').evaluate((el) => el.scrollWidth - el.clientWidth);
  const spread = await room();
  await spacing.click();
  await expect(spacing).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(room).toBeLessThan(spread);
  await count(editor, 1, 'e').click();
  await button(editor, 'Snare').click();
  await written(editor, 'Bar 1 of 1, beat 1, 2 of 4 Snare');
  await spacing.click();
  await expect.poll(room).toBe(spread);
  await expect(count(editor, 1, 'e')).toHaveAttribute('aria-pressed', 'true');
});

test('a new metre keeps what the drummer chooses, over the bars they choose', async ({ page }) => {
  const editor = await newScore(page);
  await button(editor, 'Kick').click();
  await count(editor, 4).click();
  await button(editor, 'Snare').click();
  await repeatLastBar(editor);
  await pickMetre(editor, '3/4');
  const sheet = page.getByRole('dialog', { name: 'Change to 3/4' });
  await sheet.getByRole('button', { name: /^Every bar/ }).click();
  await expect(sheet.getByRole('button', { name: /^Keep the notes that fit/ })).toContainText(
    '2 notes left out',
  );
  await sheet.getByRole('button', { name: /^Move the barlines/ }).click();
  await button(sheet, 'Change').click();
  await expect(sheet).toHaveCount(0);
  // Eight beats fill three bars of three, with every note kept.
  await expect(barOf(editor, 3)).toBeVisible();
  await expect(metreOf(editor, '3/4')).toBeVisible();
  await button(editor, 'Undo hit or change').click();
  await expect(barOf(editor, 3)).toHaveCount(0);
  await expect(metreOf(editor, '4/4')).toBeVisible();
});

test('the time signature on show is the one that changes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const editor = await newScore(page);
  await button(editor, 'New bar').click();
  await pickMetre(editor, '3/4');
  const sheet = page.getByRole('dialog', { name: 'Change to 3/4' });
  await sheet
    .getByRole('button', { name: /^(Only|Just|This) / })
    .first()
    .click();
  await button(sheet, 'Change').click();
  // The cursor is in the second bar, but the first one's sign is at the start of the stave.
  await written(editor, /^Bar 2 of 2/);
  await metreOf(editor, '4/4').click();
  await expect(editor.getByRole('menu')).toContainText('Time signature · bar 1');
});

test('a groove can be written from the keyboard', async ({ page }) => {
  const editor = await newScore(page);
  await count(editor, 1).focus();
  await page.keyboard.press('k');
  await page.keyboard.press('h');
  await page.keyboard.press('ArrowRight');
  // The browser's focus goes along the counts too.
  await expect(count(editor, 1, '&')).toBeFocused();
  await page.keyboard.press('h');
  await page.keyboard.press('Control+ArrowRight');
  await page.keyboard.press('Shift+S');
  await written(editor, 'Bar 1 of 1, beat 2, 1 of 2 accent Snare');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(button(editor, 'Done with selection')).toBeVisible();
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
  await count(editor, 1).focus();
  for (let i = 0; i < 4; i++) await page.keyboard.down('s');
  await page.keyboard.up('s');
  await written(editor, 'Bar 1 of 1, beat 1, 1 of 2 Snare');
  for (let i = 0; i < 4; i++) await page.keyboard.down('n');
  await page.keyboard.up('n');
  await expect(barOf(editor, 2)).toBeVisible();
  await expect(barOf(editor, 3)).toHaveCount(0);
  // Moving goes on for as long as the key is held.
  await page.keyboard.press('[');
  for (let i = 0; i < 4; i++) await page.keyboard.down('ArrowRight');
  await page.keyboard.up('ArrowRight');
  await written(editor, /^Bar 1 of 2, beat 3/);
});

test('a new grouping covers the bars the drummer chooses, and their repeats', async ({ page }) => {
  const editor = await newScore(page);
  await pickMetre(editor, '7/8');
  await button(editor, 'Kick').click();
  await repeatLastBar(editor);
  await button(editor, 'Repeats').click();
  await button(page, 'Add %').click();
  await button(page, 'Back to the score').click();
  await barOf(editor, 1).click();
  const regroup = async (groups: string, scope: RegExp) => {
    await pickMetre(editor, groups);
    const sheet = page.getByRole('dialog', { name: `Group 7/8 as ${groups}` });
    await sheet.getByRole('button', { name: scope }).click();
    await button(sheet, 'Change').click();
    await expect(sheet).toHaveCount(0);
  };
  const grouped = async (bar: number, groups: string) => {
    await barOf(editor, bar).click();
    await metreOf(editor).click();
    await expect(editor.getByRole('menuitem', { name: groups, exact: true })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await page.keyboard.press('Escape');
  };
  await regroup('3+2+2', /^Every bar/);
  for (const bar of [2, 3, 1]) await grouped(bar, '3+2+2');
  // The last bar still repeats the one before it, so that one takes it along.
  await barOf(editor, 2).click();
  await regroup('2+3+2', /^This bar/);
  await grouped(3, '2+3+2');
  await grouped(1, '3+2+2');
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
  await button(page, 'Add sheet music').click();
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
  await expect(button(reuse, 'Verse 2')).toHaveAttribute('aria-pressed', 'true');
  await button(reuse, 'Verse 2').click();
  await button(page, 'Save').click();
  await expect(placed).toHaveCount(2);
  await button(page, 'Undo').first().click();
  await expect(placed).toHaveCount(3);

  // A copy that goes nowhere leaves nothing behind, and a section that has the score says so.
  await open();
  await page.getByRole('button', { name: /^Make a copy/ }).click();
  await expect(button(reuse, 'Verse 2')).toHaveAttribute('aria-pressed', 'true');
  await button(reuse, 'Verse 2').click();
  await button(reuse, 'Verse 2').click();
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
