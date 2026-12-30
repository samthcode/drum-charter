import { expect, type Locator, type Page } from '@playwright/test';

export const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole('button', { name, exact: true });
export const editorOf = (page: Page) =>
  page.getByRole('dialog', { name: 'Write sheet music', exact: true });

export async function newScore(page: Page) {
  await page.goto('/sheet-music');
  await button(page, 'New score').first().click();
  const editor = editorOf(page);
  await expect(editor).not.toHaveAttribute('data-morphing');
  return editor;
}

/** The count of a step under the stave, or of the start of its beat. A tap goes there. */
export const count = (editor: Locator, beat: number, said = `${beat}`, bar = 1) =>
  editor
    .getByRole('group', { name: 'Count', exact: true })
    .getByRole('button', { name: new RegExp(`^Bar ${bar}, beat ${beat},.* · ${said}$`) });
/** A beat on the stave itself. A tap selects it. */
export const beatOf = (editor: Locator, beat: number, bar = 1) =>
  button(editor.getByRole('group', { name: 'Stave', exact: true }), `Bar ${bar}, beat ${beat}`);
/** A bar in the row along the top. */
export const barOf = (editor: Locator, bar: number) =>
  button(editor.getByRole('group', { name: 'Bars', exact: true }), `Bar ${bar}`);
/** What the cursor is on, as a screen reader hears it. */
export const written = (editor: Locator, notes: string | RegExp) =>
  expect(editor.getByText(/^Bar \d+ of \d+, /)).toHaveText(notes);

/** Use a tool that has its own button on a wide screen, and a place in the ••• menu on others. */
export async function tool(editor: Locator, name: string) {
  if (await button(editor, name).isVisible()) return button(editor, name).click();
  await button(editor, 'More tools').click();
  await editor.getByRole('menuitem', { name, exact: true }).click();
}
export const metreOf = (editor: Locator, metre?: string) =>
  button(editor, metre ? `Time signature for this bar, ${metre}` : /^Time signature for this bar/);
/** Pick a time signature or a grouping from the menu over the metre on the stave. */
export async function pickMetre(editor: Locator, name: string) {
  await metreOf(editor).click();
  await editor.getByRole('menuitem', { name, exact: true }).click();
}
/** Add the last bar again after it. */
export const repeatLastBar = (editor: Locator) => button(editor, /^Repeat \d+$/).click();

export async function middle(target: Locator) {
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
export async function drag(page: Page, from: Locator, to: Locator, dy = 0) {
  const [a, b] = [await middle(from), await middle(to)];
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y + dy, { steps: 8 });
  await page.mouse.up();
}
/** One finger, moved by hand. */
export async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  return (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: { x: number; y: number }) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] });
}
