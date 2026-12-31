import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { openChart } from './chart-fixture';
import { moreAction, pickStartAgain, seeWhatIsThere } from './pill-helpers';

test('Verse 2 returns to 156 BPM inline, and vocal entries stay off the chart and gig sheet', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const id = await openChart(page, false, (chart) => {
    chart.content.bpm = 156;
    chart.content.bpmAuto = false;
    const [opening, second] = chart.content.sections;
    Object.assign(opening, { role: 'verse', bpm: 98, bpmScope: 'section', pickupBeats: 0.5 });
    Object.assign(second, { bars: 32, notes: 'Open hats', vocalDelayBeats: 4 });
  });
  const rows = page.locator('.timeline-reading');
  const checkTempo = async () => {
    await expect(rows.locator('.timeline-bpm')).toHaveText(['98 BPM', '156 BPM']);
    const verse = rows.filter({ hasText: 'Verse 2' });
    await expect(verse).toContainText('32');
    await expect(verse).toContainText('156 BPM');
    await expect(verse).toContainText('Open hats');
  };
  await checkTempo();
  await expect(page.getByText(/-(beat|bar) (pickup|delay)/)).toHaveCount(0);
  await page.goto('/charts/' + id + '/play');
  await checkTempo();
  await expect(page.getByText(/-(beat|bar) (pickup|delay)/)).toHaveCount(0);
});

test('Chart and Cut share a cancellable timing draft, including scoped BPM and a pickup', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const id = await openChart(page);
  const button = (name: string | RegExp) =>
    page.getByRole('dialog').getByRole('button', { name, exact: typeof name === 'string' });
  await page.getByRole('button', { name: 'Edit Intro type' }).click();
  await button(/^Timing/).click();
  const bpm = page.getByLabel('Section BPM');
  await bpm.fill('95');
  await button('Increase tempo').click();
  await expect(bpm).toHaveValue('96');
  await button('Move the vocal one beat earlier').click();
  await expect(page.getByRole('dialog')).toContainText('1-beat pickup');
  await expect(page.getByRole('slider', { name: 'Intro vocal entry' })).toBeVisible();
  await expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await button('Done').click();
  await button(/^Bars & timing/).click();
  await button('Section timing').click();
  await bpm.fill('110');
  await page.keyboard.press('Escape');
  await button('Done').click();
  await seeWhatIsThere(page);
  await expect(button(/^Bars & timing/)).toContainText('96 BPM');
  await button('Save').click();
  await expect(page.locator('.timeline-reading .timeline-bpm')).toHaveText(['96 BPM', '100 BPM']);
  await expect(page.getByText('Intro · 1-beat pickup')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto('/charts/' + id + '/cut');
  await page.getByRole('button', { name: 'Edit Intro details' }).click();
  await button(/^Bars & timing/).click();
  await button('Section timing').click();
  await expect(bpm).toHaveValue('96');
  await button('From here').click();
  await bpm.fill('118');
  await button('Done').click();
  await seeWhatIsThere(page);
  await button('Done').click();
  await seeWhatIsThere(page);
  await button('Save').click();
  await expect(page.getByText(/118 BPM · 1-beat pickup/)).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByText(/96 BPM · 1-beat pickup/)).toBeVisible();
});
test('a chart with no tempo takes the recording timing after the beat map is throttled, with Undo', async ({
  page,
}) => {
  await openChart(
    page,
    true,
    (chart, song) => {
      song.bpm = null;
      delete song.bpmSource;
      chart.content.bpm = null;
      delete chart.content.bpmAuto;
    },
    3,
  );
  await expect(page.getByText('Added timing from the recording')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.timeline-bpm')).toHaveText(['96 BPM', '156 BPM']);
  await expect(page.getByText('156 BPM · 4/4', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Review timing/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('.timeline-bpm')).toHaveCount(0);
  await page.waitForTimeout(500);
  await expect(page.locator('.timeline-bpm')).toHaveCount(0);
});

test('recording recommendations require acceptance and undo together', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openChart(page);
  await moreAction(page, /^Tempo & preview/);
  await expect(page.getByLabel('Tempo', { exact: true })).toHaveValue('100');
  await page
    .getByRole('dialog', { name: 'Preview & tempo' })
    .getByRole('button', { name: /Review timing/ })
    .click();
  const review = page.getByRole('dialog', { name: 'Review timing' });
  await expect(review).toContainText('156 BPM');
  await expect(review).toContainText('96 BPM');
  await review.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.locator('.timeline-bpm')).toHaveText(['96 BPM', '156 BPM']);
  await expect(page.getByText('156 BPM · 4/4', { exact: true })).toBeVisible();
  await moreAction(page, 'Undo');
  await expect(page.locator('.timeline-bpm')).toHaveCount(0);
  await expect(page.getByText('100 BPM · 4/4', { exact: true })).toBeVisible();
});

test('tap, inherit and explicit zero work without recording beats', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openChart(page, false);
  const button = (name: string | RegExp) =>
    page.getByRole('dialog').getByRole('button', { name, exact: typeof name === 'string' });
  await page.getByRole('button', { name: 'Edit Intro type' }).click();
  await button(/^Timing/).click();
  const bpm = page.getByLabel('Section BPM');
  for (let i = 0; i < 4; i++) {
    if (i) await page.waitForTimeout(450);
    await button(/^Tap BPM/).click();
  }
  expect(Number(await bpm.inputValue())).toBeGreaterThan(40);
  await button(/Inherit · 100/).click();
  await expect(bpm).toHaveValue('');
  // Stepping away and back says the vocal is on the 1 on purpose.
  await button('Move the vocal one beat later').click();
  await button('Move the vocal one beat earlier').click();
  await expect(page.getByRole('dialog')).toContainText('Set by you');
  await button('Done').click();
  await seeWhatIsThere(page);
  await button('Save').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit Intro type' }).click();
  await expect(button(/^Bars & timing/)).toContainText('Vocal on the 1');
  await button(/^Bars & timing/).click();
  await button('Section timing').click();
  await expect(page.getByRole('dialog')).toContainText('Vocal on the 1');
  await expect(page.getByRole('dialog')).toContainText('Set by you');
  await expect(bpm).toHaveAttribute('placeholder', '100');
});

test('keeping current timing leaves the chart unchanged and sticks on Cut', async ({ page }) => {
  const id = await openChart(page, true, (chart) => {
    const middle = { ...chart.source.lines[0], id: 'mid-intro', time: 10, text: 'Still here' };
    chart.source.lines.splice(1, 0, middle);
    chart.content.sections[0].lines.push(middle);
  });
  await moreAction(page, /^Tempo & preview/);
  await page
    .getByRole('dialog', { name: 'Preview & tempo' })
    .getByRole('button', { name: /Review timing/ })
    .click();
  await page.getByRole('button', { name: 'Keep current' }).click();
  await expect(page.getByLabel('Tempo', { exact: true })).toHaveValue('100');
  await expect(page.getByRole('button', { name: /Review timing/ })).toHaveCount(0);
  await expect(page.locator('.timeline-bpm')).toHaveCount(0);
  const beats = page.waitForResponse(/action=beats/);
  await page.goto('/charts/' + id + '/cut');
  await (await beats).finished();
  await expect(page.getByText('100 BPM · 4/4', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Review timing/ })).toHaveCount(0);
  // Splitting the slow passage creates a new section ID with the same suggested tempo.
  await page.getByRole('button', { name: 'Cut after line 1', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Edit .* details/ })).toHaveCount(4);
  await expect(page.getByRole('button', { name: /Review timing/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit Intro details' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Bars & timing/ }).click();
  await dialog.getByRole('button', { name: 'Section timing', exact: true }).click();
  await page.getByLabel('Section BPM').fill('96');
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await seeWhatIsThere(page);
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await seeWhatIsThere(page);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/96 BPM/).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /Review timing/ })).toHaveCount(0);
});

test('Undo and Redo remember the tempos declined on both sides of a cut', async ({ page }) => {
  const id = await openChart(page, false, (chart, song) => {
    song.duration = 120;
    song.bpm = chart.content.bpm = 156;
    const [intro, verse, last] = chart.content.sections;
    intro.lines.push(...verse.lines);
    chart.content.sections = [intro, last];
  });
  // Two 20-second passages at 90 and 102 BPM, followed by the main tempo.
  const beats = Array.from({ length: 274 }, (_, i) =>
    i < 30 ? (i * 60) / 90 : i < 64 ? 20 + ((i - 30) * 60) / 102 : 40 + ((i - 64) * 60) / 156,
  );
  await page.route('**/api/music?action=beats**', (route) =>
    route.fulfill({ json: { data: { mbid: 'test', sequences: [beats] } } }),
  );
  await page.goto('/charts/' + id + '/cut');
  const offer = page.getByRole('button', { name: /Review timing/ });
  const keep = async (suggestion: RegExp) => {
    await offer.click();
    await expect(page.getByRole('dialog')).toContainText(suggestion);
    await page.getByRole('button', { name: 'Keep current' }).click();
    await expect(offer).toHaveCount(0);
  };
  await keep(/96 BPM/);
  await page.getByRole('button', { name: 'Cut after line 1', exact: true }).click();
  await keep(/90 BPM.*102 BPM/s);
  for (const name of ['Undo', 'Redo']) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(offer).toHaveCount(0);
  }
});

test('keeping a nearby typed tempo dismisses the section suggestions too', async ({ page }) => {
  await openChart(page, true, (chart) => {
    chart.initialTimingPending = true;
    chart.content.bpm = 154;
    chart.content.bpmAuto = false;
  });
  await page.getByRole('button', { name: /Review timing.*154 → 156 BPM/ }).click();
  await expect(page.getByRole('dialog')).toContainText('96 BPM');
  await page.getByRole('button', { name: 'Keep current' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Review timing/ })).toHaveCount(0);
  await expect(page.getByText('154 BPM · 4/4', { exact: true })).toBeVisible();
});

test('an artistless song skips recording beats even with a MusicBrainz ID', async ({ page }) => {
  const beats: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('action=beats')) beats.push(request.url());
  });
  await openChart(page, true, (_, song) => {
    song.artist = ' ';
    song.provider = 'musicbrainz';
    song.providerId = '7fd935bc-b8b2-4850-9d53-b68792bb41e7';
  });
  await moreAction(page, /^Tempo & preview/);
  await expect(page.getByLabel('Tempo', { exact: true })).toHaveValue('100');
  expect(beats).toEqual([]);
  await expect(page.getByRole('button', { name: /Review timing/ })).toHaveCount(0);
});

test('review is one tap from the chart and Cut, with Undo on Cut', async ({ page }) => {
  const id = await openChart(page);
  const offer = page.getByRole('button', { name: /Review timing.*100 → 156 BPM/ });
  await offer.click();
  const review = page.getByRole('dialog', { name: 'Review timing' });
  await expect(review).toContainText('96 BPM');
  await page.keyboard.press('Escape');
  await expect(review).toBeHidden();
  await page.goto('/charts/' + id + '/cut');
  await offer.click();
  await review.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByText('156 BPM · 4/4', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(offer).toBeVisible();
});

test('one bar late moves the downbeat and survives re-detection and reopening Cut', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 740 });
  // The counts automatic timing writes for this song.
  const id = await openChart(page, false, (chart) => {
    for (const section of chart.content.sections.slice(0, 2))
      Object.assign(section, { bars: 8, barsAuto: true });
  });
  await page.getByRole('button', { name: /^Edit Verse 1 bars/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Section timing' }).click();
  const later = dialog.getByRole('button', { name: 'Move the vocal one beat later' });
  for (let i = 0; i < 4; i++) await later.click();
  await expect(dialog).toContainText('1-bar delay');
  // Starting a bar earlier makes Verse 1 itself longer: stated, not offered as a choice.
  const counts = dialog.getByRole('group', { name: 'Bar counts this changes' });
  await expect(counts).toContainText(/^Verse 1 · 8 → 9 bars/);
  await expect(counts.getByRole('switch', { name: /^Verse 1/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await seeWhatIsThere(page);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Verse 1 · 1-bar delay')).toBeVisible();
  await (await pickStartAgain(page, 'Update estimates')).confirm.click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.goto('/charts/' + id + '/cut');
  await expect(page.getByText('1-bar delay')).toBeVisible();
});

test('a neighbouring estimate changes only when the drummer chooses to update it', async ({
  page,
}) => {
  await openChart(page, false);
  const dialog = page.getByRole('dialog');
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  await page.getByRole('button', { name: 'Edit Intro type' }).click();
  await dialog.getByLabel('Bar count or expression').fill('12');
  await save.click();
  await page.getByRole('button', { name: 'Edit Intro type' }).click();
  await dialog.getByRole('button', { name: 'Use estimate · 8' }).click();
  await save.click();
  await expect(page.getByRole('button', { name: /^Edit Intro bars: 8/ })).toBeVisible();

  const lateVerse = async () => {
    await page.getByRole('button', { name: 'Edit Verse 1 type' }).click();
    await dialog.getByRole('button', { name: /^Timing/ }).click();
    const later = dialog.getByRole('button', { name: 'Move the vocal one beat later' });
    for (let i = 0; i < 4; i++) await later.click();
    await expect(dialog).toContainText('Also update Intro · 8 → 7 bars');
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  };
  await lateVerse();
  // Cancel leaves both counts as they were.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await dialog.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Edit Intro bars: 8/ })).toBeVisible();

  await lateVerse();
  await dialog.getByRole('switch', { name: /Also update Intro/ }).click();
  await save.click();
  await expect(page.getByRole('button', { name: /^Edit Intro bars: 7/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Edit Verse 1 bars: 9/ })).toBeVisible();
});

test('looking at Timing changes nothing, even where an automatic count is out of date', async ({
  page,
}) => {
  await openChart(page, false, (chart) => {
    chart.content.bpmAuto = false;
    // 20 seconds at 100 BPM is 8 bars.
    for (const section of chart.content.sections) Object.assign(section, { bars: 8 });
    Object.assign(chart.content.sections[0], { bars: 4, barsAuto: true });
  });
  const dialog = page.getByRole('dialog');
  const button = (name: string | RegExp) =>
    dialog.getByRole('button', { name, exact: typeof name === 'string' });
  const estimates = dialog.getByRole('group', { name: 'Bar counts this changes' });
  const bars = page.getByRole('button', { name: 'Edit Intro bars: 4' });
  await bars.click();
  await button('Section timing').click();
  await expect(page.getByLabel('Section BPM')).toBeVisible();
  await expect(estimates).toHaveCount(0);
  await button('Done').click();
  await expect(page.getByLabel('Bar count or expression')).toHaveValue('4');
  await button('Cancel').click();
  await expect(dialog).toHaveCount(0);

  await bars.click();
  await button('Section timing').click();
  await button('Done').click();
  await seeWhatIsThere(page);
  await button('Save').click();
  await expect(dialog).toHaveCount(0);
  await expect(bars).toBeVisible();

  // A change to the timing brings the estimate up to date, and says so.
  await bars.click();
  await button('Section timing').click();
  await page.getByLabel('Section BPM').fill('200');
  await expect(estimates).toContainText('Intro · 4 →');
  await page.getByLabel('Section BPM').fill('');
  await expect(estimates).toHaveCount(0);
});

test('a count the drummer set does not follow the timing, so no change is stated', async ({
  page,
}) => {
  await openChart(page, false, (chart) => {
    Object.assign(chart.content.sections[0], { bars: 8, barsAuto: true });
    chart.content.sections[1].bars = 8;
  });
  const dialog = page.getByRole('dialog');
  await page.getByRole('button', { name: /^Edit Verse 1 bars/ }).click();
  await dialog.getByRole('button', { name: 'Section timing' }).click();
  const later = dialog.getByRole('button', { name: 'Move the vocal one beat later' });
  for (let i = 0; i < 4; i++) await later.click();
  await expect(dialog).toContainText('Also update Intro · 8 → 7 bars');
  await expect(dialog.getByText(/^Verse 1 · \d+ → \d+ bars$/)).toHaveCount(0);
});
