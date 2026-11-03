import { expect, test, type Page } from '@playwright/test';
import { choose } from './select-helper';
import type { Library } from '../src/lib/model';

const original =
  '[Verse]\nCopper lanterns light the road\nQuiet footsteps carry home\nMorning opens every door\nLeave the rain upon the shore\n\n[Chorus]\nKeep a little time alive\nLet the rhythm be our guide';
async function create(page: Page) {
  await page.route('**/api/music?**', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Original flow rehearsal');
  await page.getByLabel('Lyrics or outline (optional)').fill(original);
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.locator('.slice-block')).toHaveCount(4);
}
async function saved(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
}

test('creates and analyzes lyrics without crypto.randomUUID and preserves them on reload', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
  });
  await create(page);
  await saved(page);
  const chartURL = page.url();
  await expect(page).toHaveURL(/\/charts\/[0-9a-f-]{36}\/edit$/);
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  await expect(page.locator('.roadmap-row')).toHaveCount(2);
  await page.reload();
  await expect(page).toHaveURL(chartURL);
  await expect(page.locator('.roadmap-row')).toHaveCount(2);
});

test('direct lyric details persist, inline split counts can be reviewed, and a prepared version is preserved', async ({
  page,
}) => {
  await create(page);
  await page.getByLabel('Section 2 bars', { exact: true }).fill('8');
  await page
    .locator('.slice-block')
    .nth(1)
    .locator('summary')
    .filter({ hasText: 'Tempo / meter changes' })
    .click();
  await page.getByLabel('Section 2 BPM', { exact: true }).fill('90');
  await page.getByLabel('Section 2 meter', { exact: true }).fill('6/8');
  await page
    .getByLabel('Section 2 notes', { exact: true })
    .fill('Soft hats; build into the chorus');
  await page.getByLabel('Section 3 bars', { exact: true }).fill('8');
  await saved(page);
  await page.reload();
  await page.getByRole('button', { name: 'Slice lyrics', exact: true }).click();
  await expect(
    page.locator('.slice-block').nth(1).locator('summary').filter({ hasText: '90 BPM' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  await expect(page.locator('.roadmap-row')).toHaveCount(2);
  await expect(page.locator('.roadmap-row').first()).toContainText('90 BPM');
  await expect(page.locator('.roadmap-row').first()).toContainText('6/8');
  await page.getByRole('button', { name: 'Save version', exact: true }).click();
  await page.locator('.arrangement-item').first().click();
  await page.getByRole('button', { name: 'Split Verse 1 after line 2', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Split section', exact: true })).toHaveCount(0);
  await expect(page.locator('.roadmap-row')).toHaveCount(3);
  await expect(page.locator('.roadmap-bars').nth(0)).toHaveValue('');
  await expect(page.locator('.roadmap-bars').nth(1)).toHaveValue('');
  await page.locator('.roadmap-bars').nth(0).fill('3');
  await page.locator('.roadmap-bars').nth(1).fill('5');
  expect(
    await page
      .locator('.roadmap-bars')
      .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value)),
  ).toEqual(['3', '5', '8']);
  // Undo the two reviewed counts, then the split itself.
  for (let i = 0; i < 3; i++)
    await page.getByRole('button', { name: 'Undo chart edit', exact: true }).click();
  await expect(page.locator('.roadmap-row')).toHaveCount(2);
  await expect(page.locator('.roadmap-bars').first()).toHaveValue('8');
  for (let i = 0; i < 3; i++)
    await page.getByRole('button', { name: 'Redo chart edit', exact: true }).click();
  await choose(page, 'Section type', 'verse');
  await saved(page);
  await page.getByRole('link', { name: 'Preview / Export' }).click();
  await expect(page.locator('.export-preview .paper-count')).toHaveText([
    '3 bars',
    '5 bars',
    '8 bars',
  ]);
  await expect(page.locator('.export-preview .paper-musical').first()).toContainText('90 BPM');
  await expect(page.locator('.export-preview .paper-musical').nth(1)).toContainText('6/8');
  await expect(page.locator('.export-preview')).toContainText('Previous unsplit section: 8 bars');
  await choose(page, 'Lyrics', 'all');
  expect(await page.locator('.export-preview .paper-lyrics p').allTextContents()).toEqual(
    original.split('\n').filter((line) => line && !line.startsWith('[')),
  );
  await page.getByRole('button', { name: 'Content version', exact: true }).click();
  await page.getByRole('option', { name: /Saved version 1/ }).click();
  await expect(page.locator('.export-preview .paper-count')).toHaveText(['8 bars', '8 bars']);
  await expect(page.locator('.export-preview')).not.toContainText('Previous unsplit section');
});

test('late initial analysis cannot overwrite direct edits made while its Worker is pending', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const control = window as Window & { releaseAnalysis?: () => void };
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener(
          'message',
          (event) => {
            event.stopImmediatePropagation();
            control.releaseAnalysis = () => {
              this.onmessage?.call(this, new MessageEvent('message', { data: event.data }));
            };
          },
          { capture: true },
        );
      }
    };
  });
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Pending analysis rehearsal');
  await page.getByLabel('Lyrics or outline (optional)').fill(original);
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => typeof (window as Window & { releaseAnalysis?: () => void }).releaseAnalysis,
      ),
    )
    .toBe('function');
  await page.getByLabel('Section 1 notes', { exact: true }).fill('My edit wins');
  await page.evaluate(() =>
    (window as Window & { releaseAnalysis?: () => void }).releaseAnalysis?.(),
  );
  await expect(page.locator('.slice-block')).toHaveCount(1);
  await expect(page.getByLabel('Section 1 notes', { exact: true })).toHaveValue('My edit wins');
  await expect(page.getByRole('button', { name: 'Undo chart change', exact: true })).toBeEnabled();
});

test('legacy arrangements and pending proposals are retained, and baseline creation is explicit', async ({
  page,
}) => {
  await create(page);
  await page.getByLabel('Section 2 notes', { exact: true }).fill('Legacy chart note');
  await saved(page);
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('drumcharter', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('library', 'readwrite');
          const store = tx.objectStore('library');
          const get = store.get('root');
          get.onsuccess = () => {
            const data = get.result as Library;
            const chart = data.charts[0];
            delete chart.analysisBaseline;
            chart.workspace = {
              mode: 'auto',
              baseHash: 'legacy-base',
              sections: structuredClone(chart.content.sections),
              undo: [],
              redo: [],
            };
            chart.workspace.sections[1].notes = 'Legacy pending draft note';
            store.put(data, 'root');
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
  await page.reload();
  await page.getByRole('button', { name: 'Slice lyrics', exact: true }).click();
  await expect(page.getByLabel('Section 2 notes', { exact: true })).toHaveValue(
    'Legacy chart note',
  );
  await expect(
    page.getByRole('button', { name: 'Create analysis baseline', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Create analysis baseline', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Revert to analysis', exact: true })).toBeEnabled();
  await expect(page.getByLabel('Section 2 notes', { exact: true })).toHaveValue(
    'Legacy chart note',
  );
  await page.getByRole('button', { name: 'Resume slicing draft', exact: true }).click();
  const draft = page.getByRole('dialog', { name: 'Slice original lyrics', exact: true });
  await expect(
    draft.getByRole('button', { name: 'Replace current sections', exact: true }),
  ).toBeDisabled();
  await draft.getByRole('button', { name: 'Create new chart variant', exact: true }).click();
  await expect(page.getByRole('button', { name: /Edit chart variant name/ })).toHaveAccessibleName(
    /hand\-sliced/,
  );
  await page.getByRole('button', { name: 'Slice lyrics', exact: true }).click();
  await expect(page.getByLabel('Section 1 notes', { exact: true })).toHaveValue(
    'Legacy pending draft note',
  );
});
