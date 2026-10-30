import { expect, test, type Page } from '@playwright/test';
import { DEMO_LYRICS } from '../src/lib/demo';

async function originalDemo(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /Explore an original demo/ }).click();
  await expect(
    page.locator('.editor-title-row').getByRole('heading', { level: 1, name: 'Northbound' }),
  ).toBeVisible();
}
async function locallySaved(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
}

test('account-free library, original demo, editor, export, theme, and reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();
  await expect(page.getByRole('link', { name: /sign in|sign up/i })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('library-light.png'), fullPage: true });
  await originalDemo(page);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const details = page.locator('.section-details');
  await details.getByLabel('Bars', { exact: true }).fill('12');
  await details.getByLabel('Section notes', { exact: false }).fill('Tight hats. Two-bar fill.');
  await locallySaved(page);
  await page.screenshot({ path: test.info().outputPath('editor-light.png'), fullPage: true });
  const url = page.url();
  await page.reload();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(details.getByLabel('Bars', { exact: true })).toHaveValue('12');
  await expect(details.getByLabel('Section notes', { exact: false })).toHaveValue(
    'Tight hats. Two-bar fill.',
  );
  await page.getByRole('link', { name: 'Preview / Export' }).click();
  await expect(page.locator('.export-preview')).toContainText('12 bars');
  await page.getByLabel('Lyrics', { exact: true }).selectOption('none');
  await expect(page.locator('.export-preview .paper-lyrics')).toHaveCount(0);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '.md', exact: true }).click();
  expect((await downloadPromise).suggestedFilename()).toMatch(/\.md$/);
  await page.screenshot({ path: test.info().outputPath('export-light.png'), fullPage: true });
  await page.getByRole('button', { name: /Theme:/ }).click();
  await page.getByRole('button', { name: /Theme:/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.goto(url);
  await page.screenshot({ path: test.info().outputPath('editor-dark.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('automatic sectioning runs in the browser Worker and preserves changed chorus lyrics', async ({
  page,
}) => {
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Original road test');
  await page.getByLabel('Artist', { exact: true }).fill('Test artist');
  await page.getByLabel('Lyrics or outline (optional)').fill(DEMO_LYRICS);
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Review detected sections' })).toBeVisible();
  await expect(page.locator('.slice-block')).toHaveCount(10);
  await expect(page.locator('.slice-block').nth(3).locator('.slice-title')).toContainText(
    'Chorus 1',
  );
  await expect(page.getByLabel('Section 4 type', { exact: true })).toHaveValue('chorus');
  await page.screenshot({ path: test.info().outputPath('sectioning.png'), fullPage: true });
  await page.getByRole('button', { name: 'Use these sections' }).click();
  await expect(page.locator('.arrangement-list>li')).toHaveCount(8);
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const doc = page.locator('.live-preview .chart-paper');
  await expect(doc).not.toContainText('Intro?');
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  await page.locator('.arrangement-item').filter({ hasText: 'Chorus 3' }).click();
  await expect(
    page.locator('.section-details').getByLabel('Section lyrics', { exact: false }),
  ).toHaveValue(/inside the beat\nWe find our way inside the beat/);
});

test('manual slicing, undo, naming-only suggestions and reload do not move cuts', async ({
  page,
}) => {
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Manual test');
  await page
    .getByLabel('Lyrics or outline (optional)')
    .fill(
      'New words to start the day\nSome other things we want to say\n\nCarry all the light with me\nLet the river take us free\n\nDifferent words along the shore\nMorning opens every door\n\nCarry all the light with me\nLet the river take us free',
    );
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.locator('.slice-block')).toHaveCount(6);
  await page.getByRole('button', { name: 'Slice lyrics myself', exact: true }).click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Start with uncut lyrics' }).click();
  await expect(page.locator('.slice-block')).toHaveCount(1);
  await page.getByRole('button', { name: 'Split Section 1 after line 2', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Split section', exact: true })
    .getByRole('button', { name: 'Split section', exact: true })
    .click();
  await expect(page.locator('.slice-block')).toHaveCount(2);
  await page.getByRole('button', { name: 'Undo slicing edit' }).click();
  await expect(page.locator('.slice-block')).toHaveCount(1);
  await page.getByRole('button', { name: 'Redo slicing edit' }).click();
  await expect(page.locator('.slice-block')).toHaveCount(2);
  await page.locator('.slice-block').first().getByText('Custom title (optional)').click();
  await page.getByLabel('Section 1 custom title', { exact: true }).fill('My opening');
  const countBefore = await page.locator('.slice-block').count();
  const linesBefore = await page.locator('.line-text').allTextContents();
  await page.getByRole('button', { name: 'Suggest section types' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'No boundaries have moved' }),
  ).toBeVisible();
  expect(await page.locator('.slice-block').count()).toBe(countBefore);
  expect(await page.locator('.line-text').allTextContents()).toEqual(linesBefore);
  await expect(page.getByLabel('Section 1 custom title', { exact: true })).toHaveValue(
    'My opening',
  );
  await locallySaved(page);
  await page.reload();
  await expect(page.getByLabel('Section 1 custom title', { exact: true })).toHaveValue(
    'My opening',
  );
  await expect(page.locator('.slice-block')).toHaveCount(2);
});

test('slicing types update titles while suggestions preserve custom titles', async ({ page }) => {
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Section type review');
  await page
    .getByLabel('Lyrics or outline (optional)')
    .fill(
      'Verse line one\nVerse line two\n\nCarry all the light with me\nLet the river take us free\n\nDifferent verse line one\nDifferent verse line two\n\nCarry all the light with me\nLet the river take us free',
    );
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.locator('.slice-block')).toHaveCount(6);
  await page.getByRole('button', { name: 'Slice lyrics myself', exact: true }).click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Start with uncut lyrics' }).click();
  for (const section of [1, 2, 3]) {
    await page
      .getByRole('button', { name: `Split Section ${section} after line 2`, exact: true })
      .click();
    await page
      .getByRole('dialog', { name: 'Split section', exact: true })
      .getByRole('button', { name: 'Split section', exact: true })
      .click();
  }
  const blocks = page.locator('.slice-block');
  await blocks.nth(1).getByText('Custom title (optional)').click();
  await page.getByLabel('Section 2 custom title', { exact: true }).fill('Big hook');
  await page.getByRole('button', { name: 'Suggest section types' }).click();
  await expect(blocks.nth(1).getByText('Suggested type: Chorus')).toBeVisible();
  await blocks.nth(1).getByRole('button', { name: 'Use type' }).click();
  await expect(blocks.nth(1).locator('.slice-title strong')).toHaveText('Big hook');
  await page.getByLabel('Section 4 type', { exact: true }).selectOption('chorus');
  await expect(blocks.nth(3).locator('.slice-title strong')).toHaveText('Chorus 2');
  await expect(page.getByText('Reconsider name')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo slicing edit' }).click();
  await expect(blocks.nth(3).locator('.slice-title strong')).toHaveText('Section 3');
  await page.getByRole('button', { name: 'Redo slicing edit' }).click();
  await expect(blocks.nth(3).locator('.slice-title strong')).toHaveText('Chorus 2');
  await locallySaved(page);
  await page.reload();
  await expect(blocks.nth(1).locator('.slice-title strong')).toHaveText('Big hook');
  await expect(blocks.nth(3).locator('.slice-title strong')).toHaveText('Chorus 2');
  await page.getByRole('button', { name: 'Use these sections' }).click();
  await expect(page.locator('.arrangement-item strong')).toHaveText([
    'Section 1',
    'Big hook',
    'Section 2',
    'Chorus 2',
  ]);
});

test('section types drive titles through edits, reordering, custom names, and reload', async ({
  page,
}) => {
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Type driven titles');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await page.getByLabel('New section type').selectOption('chorus');
  await page.locator('.add-section').getByRole('button', { name: 'Add section' }).click();
  await expect(page.locator('.section-details h2')).toHaveText('Chorus 1');
  await page.locator('.add-section').getByRole('button', { name: 'Add section' }).click();
  await expect(page.locator('.arrangement-item strong')).toHaveText(['Chorus 1', 'Chorus 2']);
  await page.getByLabel('Section type', { exact: true }).selectOption('verse');
  await expect(page.locator('.arrangement-item strong')).toHaveText(['Chorus 1', 'Verse 1']);
  await page.getByLabel('Section type', { exact: true }).selectOption('chorus');
  await page.getByRole('button', { name: 'Move selected section up' }).click();
  await expect(page.locator('.arrangement-item strong')).toHaveText(['Chorus 1', 'Chorus 2']);
  await expect(page.locator('.section-details h2')).toHaveText('Chorus 1');
  await page.locator('.section-details').getByText('Custom title (optional)').click();
  await page.getByLabel('Custom section title', { exact: true }).fill('Final lift');
  await expect(page.locator('.arrangement-item strong')).toHaveText(['Final lift', 'Chorus 2']);
  await page.getByRole('button', { name: 'Save version', exact: true }).click();
  await locallySaved(page);
  await page.reload();
  await expect(page.locator('.arrangement-item strong')).toHaveText(['Final lift', 'Chorus 2']);
  await page.locator('.arrangement-item').first().click();
  await page
    .locator('.section-details')
    .getByRole('button', { name: 'Use automatic title' })
    .click();
  await expect(page.locator('.arrangement-item strong')).toHaveText(['Chorus 1', 'Chorus 2']);
  await page
    .locator('.section-details')
    .getByRole('button', { name: 'Duplicate', exact: true })
    .click();
  await expect(page.locator('.arrangement-item strong')).toHaveText([
    'Chorus 1',
    'Chorus 2',
    'Chorus 3',
  ]);
  page.once('dialog', (dialog) => dialog.accept());
  await page
    .locator('.section-details')
    .getByRole('button', { name: 'Remove', exact: true })
    .click();
  await expect(page.locator('.arrangement-item strong')).toHaveText(['Chorus 1', 'Chorus 2']);
  await page.getByRole('link', { name: 'Preview / Export' }).click();
  await expect(page.locator('.export-preview')).toContainText('Chorus 2');
  const savedVersion = await page
    .getByLabel('Content version')
    .locator('option')
    .nth(1)
    .getAttribute('value');
  await page.getByLabel('Content version').selectOption(savedVersion!);
  await expect(page.locator('.export-preview')).toContainText('Final lift');
});

test('saved-version setlists remain stable after later chart edits', async ({ page }) => {
  await originalDemo(page);
  const chartUrl = page.url();
  await page.getByRole('button', { name: 'Save version', exact: true }).click();
  await locallySaved(page);
  await page.getByRole('link', { name: 'Setlists', exact: true }).click();
  await page.getByRole('button', { name: 'New setlist', exact: true }).click();
  await page.getByLabel('Setlist name', { exact: true }).fill('Friday show');
  await page.getByRole('button', { name: 'Create setlist', exact: true }).click();
  await expect(page).toHaveURL(/\/setlists\/[\w-]+$/);
  const setlistUrl = page.url();
  await page.getByRole('button', { name: 'Add chart', exact: true }).click();
  await page.getByRole('button', { name: 'Add v1', exact: true }).click();
  await expect(page.locator('.setlist-entries>li')).toHaveCount(1);
  await locallySaved(page);
  await page.goto(chartUrl);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page
    .locator('.section-details')
    .getByLabel('Section notes', { exact: false })
    .fill('LATER EDIT MUST NOT CHANGE THE SHOW');
  await page.getByRole('button', { name: 'Save version', exact: true }).click();
  await locallySaved(page);
  await page.goto(setlistUrl);
  await expect(page.getByRole('button', { name: /Newer version available/ })).toBeVisible();
  await page.getByRole('button', { name: 'Preview / Export', exact: true }).click();
  await expect(page.locator('.setlist-print')).not.toContainText(
    'LATER EDIT MUST NOT CHANGE THE SHOW',
  );
  await expect(page.locator('.setlist-print')).toContainText(
    'Tight hats, light kick. Leave space.',
  );
});

test('project backup imports into a fresh browser profile', async ({ page, browser }) => {
  await originalDemo(page);
  await page.getByRole('button', { name: 'Save version', exact: true }).click();
  const event = page.waitForEvent('download');
  await page.getByRole('button', { name: 'More chart actions' }).click();
  await page.getByRole('button', { name: 'Download project', exact: true }).click();
  const file = await event;
  const filePath = await file.path();
  expect(filePath).not.toBeNull();
  const fresh = await browser.newContext();
  const other = await fresh.newPage();
  await other.goto(new URL('/settings', page.url()).href);
  await other.locator('input[type=file]').setInputFiles(filePath!);
  await expect(other.getByRole('heading', { name: 'Review import' })).toBeVisible();
  await other.getByRole('button', { name: 'Import safely' }).click();
  await locallySaved(other);
  await other.getByRole('link', { name: 'Library', exact: true }).click();
  await other.getByRole('link', { name: 'Rehearsal roadmap', exact: true }).click();
  await expect(
    other.locator('.editor-title-row').getByRole('heading', { level: 1, name: 'Northbound' }),
  ).toBeVisible();
  await fresh.close();
});

test('provider outage never blocks manual creation', async ({ page }) => {
  await page.route('**/api/music?**', (route) =>
    route.fulfill({ status: 503, json: { error: 'Provider temporarily unavailable.' } }),
  );
  await page.goto('/search');
  await page.getByLabel('Song title or artist').fill('Some song');
  await page.getByRole('button', { name: 'Search songs', exact: true }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Provider temporarily unavailable' }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Start from scratch' }).click();
  await page.getByLabel('Song title', { exact: true }).fill('Still works');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(
    page.locator('.editor-title-row').getByRole('heading', { level: 1, name: 'Still works' }),
  ).toBeVisible();
});

test('storage failure is honest and still permits in-memory editing/export', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', {
      get() {
        throw new Error('Storage disabled');
      },
    });
  });
  await page.goto('/');
  await expect(
    page.getByRole('alert').filter({ hasText: 'Browser storage could not be opened' }),
  ).toBeVisible();
  await page.getByRole('button', { name: /Explore an original demo/ }).click();
  await expect(
    page.locator('.editor-title-row').getByRole('heading', { level: 1, name: 'Northbound' }),
  ).toBeVisible();
  const event = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download recovery backup' }).click();
  expect((await event).suggestedFilename()).toBe('drumcharter-recovery.json');
});

test('stale tabs cannot overwrite a newer saved library', async ({ page, context }) => {
  await context.addInitScript(() => {
    Object.defineProperty(window, 'BroadcastChannel', { value: undefined, configurable: true });
  });
  await originalDemo(page);
  await locallySaved(page);
  const chartUrl = page.url();
  const other = await context.newPage();
  await other.goto(chartUrl);
  await expect(other.locator('.editor-title-row h1')).toHaveText('Northbound');
  await page.getByRole('button', { name: 'Chart settings', exact: true }).click();
  await other.getByRole('button', { name: 'Chart settings', exact: true }).click();
  await page
    .getByLabel('Performance notes', { exact: true })
    .fill('Newer notes saved from first tab');
  await locallySaved(page);
  await other.getByLabel('Performance notes', { exact: true }).fill('Recovery copy from stale tab');
  await expect(other.locator('.storage-warning')).toContainText('newer library');
  await expect(other.getByLabel('Performance notes', { exact: true })).toHaveValue(
    'Recovery copy from stale tab',
  );
  const download = other.waitForEvent('download');
  await other.getByRole('button', { name: 'Download recovery backup' }).click();
  await download;
  other.once('dialog', (dialog) => dialog.accept());
  await other.getByRole('button', { name: 'Reload saved library' }).click();
  await expect(other.getByLabel('Performance notes', { exact: true })).toHaveValue(
    'Newer notes saved from first tab',
  );
  await other.close();
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test('navigation and arrange/edit/preview views fit the viewport', async ({ page }) => {
    await page.goto('/');
    await page.screenshot({ path: test.info().outputPath('library-mobile.png'), fullPage: true });
    await originalDemo(page);
    await page.getByRole('button', { name: 'Arrange', exact: true }).click();
    await expect(page.locator('.arrangement')).toBeVisible();
    await page.locator('.arrangement-item.role-chorus').filter({ hasText: 'Chorus 1' }).click();
    await expect(page.locator('.section-details')).toBeVisible();
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    await expect(page.locator('.live-preview')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    ).toBe(true);
    await page.screenshot({ path: test.info().outputPath('editor-mobile.png'), fullPage: true });
  });
});
