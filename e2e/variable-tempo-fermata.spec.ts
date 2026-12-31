import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { openChart } from './chart-fixture';
import { moreAction, pillAtRest, seeWhatIsThere } from './pill-helpers';
import { drumWav } from './reference-fixture';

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
  await dialog.getByRole('button', { name: /^Bars & timing/ }).click();
  await dialog.getByRole('button', { name: /^Bar 2,/ }).click();
  await dialog.getByRole('button', { name: 'Tempo', exact: true }).click();
  await dialog.getByRole('button', { name: 'Gradual', exact: true }).click();
  await dialog.getByLabel('Ramp arrives at').selectOption('8');
  await dialog.getByRole('spinbutton', { name: 'Target BPM' }).fill('128');

  await page.keyboard.press('Tab');

  // The overlay follows the new endpoints.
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

  await page.getByRole('button', { name: 'Edit Breakdown type' }).click();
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

  // Verify the Play transport hold progress hairline sits inside the visible shelf above the dock (U1).
  await page.goto('/charts/' + id + '/edit');
  await openChart(page, false, (chart) => {
    chart.content.bpm = 120;
    chart.content.bpmAuto = false;
    const [first, second] = chart.content.sections;
    Object.assign(first, {
      role: 'breakdown',
      bars: null,
      barsAuto: false,
      fermata: true,
      fermataUntil: 10,
    });
    Object.assign(second, { role: 'chorus', bars: 4, barsAuto: false });
  });
  await page.getByRole('button', { name: /^Play/ }).click();
  const hairline = page.locator('.play-transport-fermata-prog');
  await expect(hairline).toBeVisible({ timeout: 10_000 });
  const boxes = await page.evaluate(() => {
    const h = document.querySelector('.play-transport-fermata-prog')?.getBoundingClientRect();
    const d = document.querySelector('.pill-dock')?.getBoundingClientRect();
    return { hBottom: h?.bottom ?? 9999, dTop: d?.top ?? 0, hHeight: h?.height ?? 0 };
  });
  expect(boxes.hHeight).toBeGreaterThan(0);
  expect(boxes.hBottom).toBeLessThanOrEqual(boxes.dTop + 1);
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
  await pillAtRest(page);
  await expect(dialog.getByRole('alert')).toContainText('ends at 0:16.0');

  // Stability check: slider, nudge buttons, and count-in switch hold their vertical position
  // across typing valid/overlap/invalid times and tapping controls right after typing (no swallowed taps).
  const slider = dialog.getByRole('slider', { name: /When .* starts/ });
  const plusHalf = dialog.getByRole('button', { name: '+0.5s' });
  const cueSwitch = dialog.getByRole('switch', { name: /1-bar count-in/ });
  const nextInput = dialog.getByLabel(/Timestamp when .* starts, or \+seconds/);
  const snapshotY = async () => ({
    slider: Math.round((await slider.boundingBox())!.y),
    nudge: Math.round((await plusHalf.boundingBox())!.y),
    toggle: Math.round((await cueSwitch.boundingBox())!.y),
  });
  const baseY = await snapshotY();

  await nextInput.fill('0:05.0');
  expect(await snapshotY()).toEqual(baseY);
  // Tapping +0.5s directly from the focused input must not be swallowed by blur.
  await plusHalf.click();
  await expect(nextInput).toHaveValue('0:05.5');
  expect(await snapshotY()).toEqual(baseY);

  await nextInput.fill('0:20.0');
  expect(await snapshotY()).toEqual(baseY);
  await cueSwitch.click();
  await expect(cueSwitch).toHaveAttribute('aria-checked', 'true');
  expect(await snapshotY()).toEqual(baseY);
});

test('Pick in waveform preserves unsaved section draft fields and saves both timestamp and notes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await openChart(page, false, (chart) => {
    chart.content.bpm = 120;
    chart.content.bpmAuto = false;
    const [first, second, third] = chart.content.sections;
    Object.assign(first, { role: 'verse', bars: 4, barsAuto: false }); // 8s
    Object.assign(second, { role: 'breakdown', bars: 4, barsAuto: false, notes: '' });
    if (third) Object.assign(third, { role: 'chorus', bars: 4, barsAuto: false });
  });

  // Attach a synthetic reference recording so Pick in waveform is available.
  await moreAction(page, /^Reference audio/);
  const refSheet = page.getByRole('dialog', { name: 'Reference audio & video' });
  const wav = drumWav({ bpm: 120, seconds: 25 });
  await refSheet.getByLabel('Audio file').setInputFiles(wav);
  await expect(refSheet.getByText('rehearsal take.wav')).toBeVisible({ timeout: 15_000 });
  await refSheet.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(refSheet).toHaveCount(0);
  await pillAtRest(page);
  await expect(page.locator('[data-reference-stage]')).toBeVisible();

  // Open Breakdown, type an unsaved note, switch to Fermata, pick a timestamp in waveform, confirm, and save.
  await page.getByRole('button', { name: 'Edit Breakdown type' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Section notes').fill('Crash ring-out then snare flam');
  await dialog.getByRole('button', { name: 'Fermata', exact: true }).click();
  await dialog.getByRole('button', { name: /^Timing/ }).click();

  await dialog.getByRole('button', { name: 'Pick in waveform' }).click();
  const setHere = page.getByRole('button', { name: 'Set here' });
  await expect(setHere).toBeVisible();
  await setHere.click();

  // Back on Timing with the picked timestamp; Done returns to section with our unsaved note intact.
  const backDialog = page.getByRole('dialog');
  await backDialog.getByRole('button', { name: 'Done', exact: true }).click();
  await seeWhatIsThere(page);
  await expect(backDialog.getByLabel('Section notes')).toHaveValue(
    'Crash ring-out then snare flam',
  );
  await backDialog.getByRole('button', { name: 'Save', exact: true }).click();

  const holdRow = page.locator('.timeline-row[data-fermata="true"]');
  await expect(holdRow).toBeVisible();
  await expect(holdRow.locator('.timeline-bars')).toHaveText('Free');
  await expect(holdRow).toContainText('Crash ring-out then snare flam');
});

test('ramp text wraps cleanly inside the sheet at 360px with long section names and enlarged text', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const id = await openChart(page, false, (chart) => {
    chart.content.bpm = 128;
    chart.content.bpmAuto = false;
    chart.content.chartSize = 24; // 133% scale
    const [first, second] = chart.content.sections;
    Object.assign(first, {
      name: 'Extremely long pre-chorus lift',
      titleMode: 'custom',
      bars: 12,
      barsAuto: false,
      changes: [{ id: 'r1', bar: 10, toBar: 'end', bpm: 102.5, meter: '', note: '' }],
    });
    Object.assign(second, {
      role: 'breakdown',
      bars: null,
      barsAuto: false,
      fermata: true,
      fermataUntil: 36,
      fermataCountIn: true,
    });
  });

  const assertRampContained = async () => {
    const ramp = page.locator('.timeline-ramp').first();
    await expect(ramp).toBeVisible();
    const geom = await page.evaluate(() => {
      const sheet = document.querySelector('.sheet-scroll')!.getBoundingClientRect();
      const rampEl = document.querySelector('.timeline-ramp')!;
      const tokens = [...rampEl.querySelectorAll('.timeline-ramp-token')];
      const parts = [...tokens, ...rampEl.querySelectorAll('small')];
      const maxRight = Math.max(
        rampEl.getBoundingClientRect().right,
        ...parts.map((el) => el.getBoundingClientRect().right),
      );
      const maxTokenLines = Math.max(
        0,
        ...tokens.map((el) => new Set([...el.getClientRects()].map((r) => Math.round(r.top))).size),
      );
      const lyricsBtn = rampEl
        .closest('.timeline-row')
        ?.querySelector('.timeline-row-lyrics')
        ?.getBoundingClientRect();
      const hintEl = document.querySelector('.timeline-fermata-hint');
      const hintRects = hintEl ? [...hintEl.getClientRects()] : [];
      const hintToken = hintEl?.querySelector('.timeline-ramp-token');
      const hintTokenLines = hintToken
        ? new Set([...hintToken.getClientRects()].map((r) => Math.round(r.top))).size
        : 1;
      const hintMaxRight = hintRects.length ? Math.max(...hintRects.map((r) => r.right)) : null;
      const hintLyricsLeft =
        hintEl
          ?.closest('.timeline-row')
          ?.querySelector('.timeline-row-lyrics')
          ?.getBoundingClientRect().left ?? null;
      return {
        maxRight,
        maxTokenLines,
        sheetRight: sheet.right,
        lyricsLeft: lyricsBtn?.left ?? null,
        hintMaxRight,
        hintTokenLines,
        hintLyricsLeft,
      };
    });
    expect(geom.maxTokenLines).toBe(1);
    expect(geom.maxRight).toBeLessThanOrEqual(geom.sheetRight + 1);
    if (geom.lyricsLeft !== null) {
      expect(geom.maxRight).toBeLessThanOrEqual(geom.lyricsLeft + 1);
    }
    if (geom.hintMaxRight !== null) {
      expect(geom.hintTokenLines).toBe(1);
      expect(geom.hintMaxRight).toBeLessThanOrEqual(geom.sheetRight + 1);
      if (geom.hintLyricsLeft !== null) {
        expect(geom.hintMaxRight).toBeLessThanOrEqual(geom.hintLyricsLeft + 1);
      }
    }
  };

  await assertRampContained();
  await page.goto('/charts/' + id + '/play');
  await assertRampContained();
});
