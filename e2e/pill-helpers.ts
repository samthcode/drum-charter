import { expect, type Page } from '@playwright/test';

/**
 * Open Chart Sheet's two-page More PillSheet and click an action button inside it,
 * following "More options" when the action lives on the second page.
 */
export async function moreAction(page: Page, name: string | RegExp) {
  // Save, in the sheet that often comes before this, is in the same place.
  await seeWhatIsThere(page);
  await page.getByRole('button', { name: 'More chart actions', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'More chart actions', exact: true });
  const action = dialog.getByRole(
    'button',
    typeof name === 'string' ? { name, exact: true } : { name },
  );
  const moreOptions = dialog.getByRole('button', { name: 'More options', exact: true });
  await expect(action.or(moreOptions).first()).toBeVisible();
  if (!(await action.isVisible())) {
    await moreOptions.click();
    await seeWhatIsThere(page);
  }
  await action.click();
}

/**
 * Wait until a sheet closed by a page change has finished its close morph and the
 * returning pill has faded back in, so checks such as Axe colour contrast see the
 * page at rest rather than a half-faded control. One fade can start as another ends,
 * so this waits for a short spell with nothing (finite) animating.
 */
export async function pillAtRest(page: Page) {
  await expect(page.locator('.pill-sheet-ghost')).toHaveCount(0);
  await page.evaluate(async () => {
    const running = () =>
      document
        .getAnimations()
        .filter(
          (animation) =>
            animation.playState === 'running' &&
            animation.effect?.getComputedTiming().endTime !== Infinity,
        );
    const quietFor = 150;
    let quietSince = performance.now();
    while (performance.now() - quietSince < quietFor) {
      const busy = running();
      if (busy.length) {
        await Promise.all(busy.map((animation) => animation.finished.catch(() => undefined)));
        quietSince = performance.now();
      }
      await new Promise(requestAnimationFrame);
    }
  });
}

/** Open the More sheet straight to its second page ("More options"). */
export async function openMoreOptions(page: Page) {
  await seeWhatIsThere(page);
  await page.getByRole('button', { name: 'More chart actions', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'More chart actions', exact: true });
  await dialog.getByRole('button', { name: 'More options', exact: true }).click();
  return dialog;
}

/** Switch Chart Sheet view via the single view toggle or the 3-option Shape-shifter View pill. */
export async function switchSheetView(page: Page, target: 'Chart' | 'Lyrics' | 'Both') {
  if (target !== 'Both') {
    const directToggle = page.getByRole('button', {
      name: target === 'Lyrics' ? 'Show lyrics' : 'Show chart',
      exact: true,
    });
    const reverseToggle = page.getByRole('button', {
      name: target === 'Lyrics' ? 'Show chart' : 'Show lyrics',
      exact: true,
    });
    const viewTrigger = page.getByRole('button', { name: /Change view$/ });
    const group = page.getByRole('group', { name: 'Song view', exact: true });
    await expect(directToggle.or(reverseToggle).or(viewTrigger).or(group)).toBeVisible();
    if (await directToggle.isVisible()) {
      await directToggle.click();
      return;
    }
    if (await reverseToggle.isVisible()) {
      // Already on the target view.
      return;
    }
  }
  const viewTrigger = page.getByRole('button', { name: /Change view$/ });
  const group = page.getByRole('group', { name: 'Song view', exact: true });
  await expect(viewTrigger.or(group)).toBeVisible();
  if (await viewTrigger.isVisible()) {
    await viewTrigger.click();
  }
  await group.getByRole('button', { name: target, exact: true }).click();
  const inFocus = await page
    .getByRole('button', { name: 'Exit focus view', exact: true })
    .isVisible();
  if (!inFocus) {
    await expect(viewTrigger).toBeVisible();
  }
}

/** Assert the Chart Sheet pill currently displays the expected view. */
export async function expectSheetView(page: Page, expected: 'Chart' | 'Lyrics' | 'Both') {
  if (expected === 'Both') {
    await expect(
      page.getByRole('button', { name: 'View Both — Change view', exact: true }),
    ).toBeVisible();
    return;
  }
  const toggleName = expected === 'Chart' ? 'Show lyrics' : 'Show chart';
  await expect(
    page
      .getByRole('button', { name: toggleName, exact: true })
      .or(page.getByRole('button', { name: `View ${expected} — Change view`, exact: true })),
  ).toBeVisible();
}

/** Open the inline Search panel on Songs, Setlists, Chart, or Settings and return the searchbox. */
export async function openPillSearch(page: Page) {
  const searchbox = page.getByRole('searchbox', {
    name: 'Search songs, setlists or create',
    exact: true,
  });
  const trigger = page.getByRole('button', {
    name: /^(Search songs|Search songs or setlists|Library Find song|Find song)/,
  });
  await expect(searchbox.or(trigger.first())).toBeVisible();
  if (!(await searchbox.isVisible())) {
    await trigger.first().click();
  }
  await expect(searchbox).toBeVisible();
  return searchbox;
}

/**
 * For a moment after a sheet closes, the app drops a repeat tap on the same spot, so that a double
 * tap never presses what appears there. Wait that out before pressing something in the place of
 * the button that closed the sheet, as a person does who has to see it first.
 */
export async function seeWhatIsThere(page: Page) {
  await page.waitForTimeout(350);
}
