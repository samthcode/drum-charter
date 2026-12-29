import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { openChart } from './chart-fixture';
import { seeWhatIsThere } from './pill-helpers';

test('author gradual speed-up inside a section, view contour graph, and read in Chart & Gig mode', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const id = await openChart(page, false, (chart) => {
    chart.content.bpm = 96;
    chart.content.bpmAuto = false;
    const [intro, verse] = chart.content.sections;
    Object.assign(intro, { role: 'bridge', bars: 8, barsAuto: false });
    Object.assign(verse, { role: 'chorus', bars: 8, barsAuto: false });
  });

  await page.getByRole('button', { name: 'Edit Bridge type' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Timing/ }).click();

  await dialog.getByRole('button', { name: 'Add change' }).click();
  await dialog.getByRole('button', { name: 'Gradual', exact: true }).click();
  await dialog.getByLabel(/Target tempo reaching Bar 8/).fill('128');

  // Contour graph displays with start and end BPM labels marked directly on the graph.
  const graph = dialog.getByRole('img', { name: /Tempo contour from 96 to 128 BPM/ });
  await expect(graph).toBeVisible();
  await expect(graph).toContainText('96');
  await expect(graph).toContainText('128');

  await expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await seeWhatIsThere(page);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();

  // Editable chart shows directional ramp and carries 128 BPM cleanly.
  const bridgeRow = page.locator('.timeline-row').filter({ hasText: 'Bridge' });
  await expect(bridgeRow).toContainText('Bar 2 → 8 · 96 → 128 BPM');

  // Gig view shows the same ramp read-only.
  await page.goto('/charts/' + id + '/play');
  await expect(page.locator('.timeline-row').filter({ hasText: 'Bridge' })).toContainText(
    'Bar 2 → 8 · 96 → 128 BPM',
  );
});

test('author a Fermata section with +seconds and 1-bar count-in, verify Gig & Play readout', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const id = await openChart(page, false, (chart) => {
    chart.content.bpm = 120;
    chart.content.bpmAuto = false;
    const [first, second, third] = chart.content.sections;
    Object.assign(first, { role: 'verse', bars: 4, barsAuto: false }); // 8s
    Object.assign(second, { role: 'breakdown', bars: 4, barsAuto: false, notes: 'Ring out' });
    if (third) Object.assign(third, { role: 'chorus', bars: 4, barsAuto: false });
  });

  await page.getByRole('button', { name: 'Edit Breakdown bars: 4' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Fermata', exact: true }).click();
  await dialog.getByRole('button', { name: /^Timing/ }).click();

  await expect(dialog.getByRole('button', { name: 'Fermata (no bars)' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const nextInput = dialog.getByLabel(/Timestamp when .* starts, or \+seconds/);
  await nextInput.fill('+6s');
  await expect(dialog).toContainText('6.0s');
  await expect(dialog).toContainText('0:14.0');

  // Toggle optional 1-bar count-in on.
  const cueSwitch = dialog.getByRole('switch', { name: /1-bar count-in/ });
  await cueSwitch.click();
  await expect(cueSwitch).toHaveAttribute('aria-checked', 'true');
  await expect(dialog).toContainText('shaded at end of hold');

  await expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await seeWhatIsThere(page);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();

  const holdRow = page.locator('.timeline-row[data-fermata="true"]');
  await expect(holdRow).toBeVisible();
  await expect(holdRow.locator('.timeline-bars')).toHaveText('Free');
  await expect(holdRow).toContainText('6.0s · 1-bar cue');
  await expect(holdRow.locator('.timeline-node')).toHaveAttribute('data-kind', 'fermata');

  // Gig view keeps Free and hides the edit-mode duration hint.
  await page.goto('/charts/' + id + '/play');
  const gigHold = page.locator('.timeline-row[data-fermata="true"]');
  await expect(gigHold.locator('.timeline-bars')).toHaveText('Free');
  await expect(gigHold).not.toContainText('6.0s · 1-bar cue');
});

test('fermata warns cleanly on overlap when an earlier section grows past the pinned timestamp', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await openChart(page, false, (chart) => {
    chart.content.bpm = 120;
    chart.content.bpmAuto = false;
    const [first, second] = chart.content.sections;
    Object.assign(first, { role: 'verse', bars: 8, barsAuto: false }); // 16s
    Object.assign(second, {
      role: 'breakdown',
      bars: null,
      barsAuto: false,
      fermata: true,
      fermataUntil: 12, // earlier than 16s!
    });
  });

  const holdRow = page.locator('.timeline-row[data-fermata="true"]');
  await expect(holdRow).toContainText('Overlap');

  await holdRow.getByRole('button', { name: 'Edit Breakdown fermata' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Timing/ }).click();
  await expect(dialog.getByRole('alert')).toContainText('ends at 0:16.0');
});
