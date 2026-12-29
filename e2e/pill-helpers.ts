import { expect, type Locator, type Page } from '@playwright/test';

/** Mark first-visit onboarding as seen for tests that exercise the returning-user Home screen. */
export async function skipOnboarding(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('drumcharter:onboarding:v1', 'seen');
  });
}

const SUBMENUS = ['Sections and lyrics', 'Song and audio'] as const;

/** Open the chart's More menu, at its first page or straight at one of its submenus. */
export async function openMenu(page: Page, submenu?: (typeof SUBMENUS)[number]) {
  // Save, in the sheet that often comes before this, is in the same place.
  await seeWhatIsThere(page);
  await page.getByRole('button', { name: 'More chart actions', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'More chart actions', exact: true });
  await expect(menu.getByRole('button', { name: SUBMENUS[0], exact: true })).toBeVisible();
  // A sheet holds its scroll at the top until it has opened, so nothing lower down can be pressed.
  await expect(menu).not.toHaveAttribute('data-morphing');
  if (submenu) {
    await menu.getByRole('button', { name: submenu, exact: true }).click();
    await expect(menu.getByRole('heading', { name: submenu, exact: true })).toBeVisible();
    await seeWhatIsThere(page);
  }
  return menu;
}

/** Press an action in the chart's More menu, on whichever of its pages it sits. */
export async function moreAction(page: Page, name: string | RegExp) {
  const menu = await openMenu(page);
  const action = menu.getByRole(
    'button',
    typeof name === 'string' ? { name, exact: true } : { name },
  );
  for (const submenu of SUBMENUS) {
    if (await action.isVisible()) break;
    const back = menu.getByRole('button', { name: 'Back', exact: true });
    if (await back.isVisible()) {
      await back.click();
      await seeWhatIsThere(page);
    }
    await menu.getByRole('button', { name: submenu, exact: true }).click();
    await expect(menu.getByRole('heading', { name: submenu, exact: true })).toBeVisible();
    await seeWhatIsThere(page);
  }
  await action.click();
}

/** Open Start again from the chart's More menu and pick a choice, without confirming it. */
export async function pickStartAgain(
  page: Page,
  choice: 'Update estimates' | 'Find sections again' | 'Clear all sections',
) {
  const menu = await openMenu(page, 'Sections and lyrics');
  await menu.getByRole('button', { name: 'Start again', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Start again', exact: true });
  await sheet.getByRole('radio', { name: choice }).check();
  await expect(sheet).not.toHaveAttribute('data-morphing');
  await pillAtRest(page);
  await seeWhatIsThere(page);
  // Each choice's ledger holds its place; only the picked one shows.
  const ledger = sheet.locator('dl[data-shown="true"]');
  return { sheet, ledger, confirm: sheet.getByRole('button', { name: choice, exact: true }) };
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
    const springing = () =>
      [...document.querySelectorAll<HTMLElement>('dialog.pill-sheet[open]')].some(
        (dialog) => dialog.hasAttribute('data-morphing') || dialog.style.height !== '',
      );
    const quietFor = 150;
    let quietSince = performance.now();
    while (performance.now() - quietSince < quietFor) {
      const busy = running();
      if (busy.length) {
        await Promise.all(busy.map((animation) => animation.finished.catch(() => undefined)));
        quietSince = performance.now();
      } else if (springing()) {
        quietSince = performance.now();
      }
      await new Promise(requestAnimationFrame);
    }
  });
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

/** Open the shared Search PillSheet on any page and return its focused searchbox. */
export async function openPillSearch(page: Page) {
  const searchbox = page.getByRole('searchbox', {
    name: 'Search songs, setlists or create',
    exact: true,
  });
  const trigger = page.getByRole('button', {
    name: /^(Search or create|Search songs, setlists or create|Search songs|Search songs or setlists|Library Find song|Find song)/,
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

/** How far each open sheet could be scrolled sideways, which should be nowhere. */
export const sideways = (page: Page) =>
  page
    .locator('dialog[open] .pill-sheet-body')
    .evaluateAll((bodies) => bodies.map((body) => body.scrollWidth - body.clientWidth));

/** Drag a finger down over an element by each of `steps` pixels in turn. Made by hand, as only
 * Chromium can be sent real touches. */
export async function dragDown(target: Locator, steps: number[]) {
  await target.evaluate(async (el, steps) => {
    const box = el.getBoundingClientRect();
    const clientX = box.left + box.width / 2;
    const top = box.top + box.height / 2;
    const send = (type: string, clientY: number) => {
      const touch = { identifier: 1, target: el, clientX, clientY };
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, {
        touches: type === 'touchend' ? [] : [touch],
        changedTouches: [touch],
      });
      el.dispatchEvent(event);
    };
    send('touchstart', top);
    for (const step of steps) {
      await new Promise(requestAnimationFrame);
      send('touchmove', top + step);
    }
    // Held still for a moment, so that lifting is not a flick.
    await new Promise((resolve) => setTimeout(resolve, 120));
    send('touchend', top + steps.at(-1)!);
  }, steps);
}
