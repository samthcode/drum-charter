import { expect, test } from '@playwright/test';

test('arrangement defaults and duplicate labels agree across picker, song, library, and deletion', async ({
  page,
}) => {
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Repertoire');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.getByRole('button', { name: /Edit chart variant name/ })).toHaveAccessibleName(
    'Edit chart variant name: Main chart',
  );
  await page.getByRole('button', { name: 'New chart for this song', exact: true }).click();
  await expect(page.getByRole('button', { name: /Edit chart variant name/ })).toHaveAccessibleName(
    'Edit chart variant name: Arrangement 2',
  );
  await page.getByRole('button', { name: /Edit chart variant name/ }).click();
  await page.getByLabel('Chart variant name', { exact: true }).fill('Main chart');
  await page.getByLabel('Chart variant name', { exact: true }).press('Enter');
  const labels = ['Main chart · Chart 1', 'Main chart · Chart 2'];
  await page.getByRole('button', { name: 'Chart', exact: true }).click();
  await expect(page.getByRole('option')).toHaveText(labels);
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Back to song', exact: true }).click();
  const list = page.getByRole('list', { name: 'Charts for Repertoire' });
  await expect(list.getByRole('heading')).toHaveText(labels);
  await page.getByRole('link', { name: 'Back to library', exact: true }).click();
  await expect(page.locator('.chart-links a')).toHaveText(labels);
  await expect(page.getByRole('region', { name: 'Repertoire' })).toContainText(labels[1]);
  await page
    .getByRole('button', { name: `Delete chart ${labels[1]} for Repertoire`, exact: true })
    .click();
  const deletion = page.getByRole('dialog', { name: 'Delete chart?' });
  await expect(deletion).toContainText(labels[1]);
  await deletion.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'New chart for Repertoire', exact: true }).click();
  await expect(page.getByRole('button', { name: /Edit chart variant name/ })).toHaveAccessibleName(
    'Edit chart variant name: Arrangement 3',
  );
  await page.getByRole('link', { name: 'Back to song', exact: true }).click();
  await page.getByRole('button', { name: 'New chart for this song', exact: true }).click();
  await expect(page.getByRole('button', { name: /Edit chart variant name/ })).toHaveAccessibleName(
    'Edit chart variant name: Arrangement 4',
  );
  await expect(page.getByRole('status').filter({ hasText: 'Saved on this device' })).toBeVisible();
  await page.reload();
  await page.getByRole('link', { name: 'Back to song', exact: true }).click();
  await expect(list.getByRole('heading')).toHaveText([
    'Main chart · Chart 1',
    'Main chart · Chart 2',
    'Arrangement 3',
    'Arrangement 4',
  ]);
});

for (const origin of ['library', 'song', 'editor']) {
  test(`deleting from the ${origin} closes arrangement gaps across navigation and preserves saved versions`, async ({
    page,
  }) => {
    await page.goto('/new');
    await page.getByLabel('Song title', { exact: true }).fill('Sequential arrangements');
    await page.getByRole('button', { name: 'Create chart', exact: true }).click();
    await expect(
      page.getByRole('button', { name: /Edit chart variant name/ }),
    ).toHaveAccessibleName('Edit chart variant name: Main chart');
    await page.getByRole('button', { name: 'New chart for this song', exact: true }).click();
    await expect(
      page.getByRole('button', { name: /Edit chart variant name/ }),
    ).toHaveAccessibleName('Edit chart variant name: Arrangement 2');
    await page.getByRole('button', { name: 'New chart for this song', exact: true }).click();
    await expect(
      page.getByRole('button', { name: /Edit chart variant name/ }),
    ).toHaveAccessibleName('Edit chart variant name: Arrangement 3');
    const thirdUrl = page.url();
    await page.getByRole('button', { name: 'Save version', exact: true }).click();
    await page.getByRole('button', { name: 'New chart for this song', exact: true }).click();
    await expect(
      page.getByRole('button', { name: /Edit chart variant name/ }),
    ).toHaveAccessibleName('Edit chart variant name: Arrangement 4');
    await page.getByRole('button', { name: /Edit chart variant name/ }).click();
    await page.getByLabel('Chart variant name', { exact: true }).fill('Encore cues');
    await page.getByLabel('Chart variant name', { exact: true }).press('Enter');
    if (origin === 'editor') {
      await page.getByRole('button', { name: 'Chart', exact: true }).click();
      await page.getByRole('option', { name: 'Arrangement 2', exact: true }).click();
      await expect(
        page.getByRole('button', { name: /Edit chart variant name/ }),
      ).toHaveAccessibleName('Edit chart variant name: Arrangement 2');
      await page.getByRole('button', { name: 'More chart actions' }).click();
      await page.getByRole('menuitem', { name: 'Delete chart', exact: true }).click();
    } else {
      await page.getByRole('link', { name: 'Back to song', exact: true }).click();
      if (origin === 'library')
        await page.getByRole('link', { name: 'Back to library', exact: true }).click();
      await page
        .getByRole('button', {
          name:
            origin === 'library'
              ? 'Delete chart Arrangement 2 for Sequential arrangements'
              : 'Delete chart Arrangement 2',
          exact: true,
        })
        .click();
    }
    await page
      .getByRole('dialog', { name: 'Delete chart?' })
      .getByRole('button', { name: 'Delete chart', exact: true })
      .click();
    if (origin === 'editor') await expect(page).toHaveURL(thirdUrl);
    await page.getByRole('link', { name: 'Library', exact: true }).click();
    const labels = ['Main chart', 'Arrangement 2', 'Encore cues'];
    await expect(page.locator('.chart-links a')).toHaveText(labels);
    await expect(
      page.locator('.chart-links').getByRole('link', { name: 'Arrangement 2', exact: true }),
    ).toHaveAttribute('href', new URL(thirdUrl).pathname);
    await page
      .locator('.chart-links')
      .getByRole('link', { name: 'Arrangement 2', exact: true })
      .click();
    await expect(
      page.getByRole('button', { name: /Edit chart variant name/ }),
    ).toHaveAccessibleName('Edit chart variant name: Arrangement 2');
    await page.getByRole('button', { name: 'Chart', exact: true }).click();
    await expect(page.getByRole('option')).toHaveText(labels);
    await page.keyboard.press('Escape');
    await page.getByRole('link', { name: 'Preview / Export', exact: true }).click();
    await expect(page.locator('.paper-subtitle')).toHaveText('Arrangement 2');
    await page.getByRole('button', { name: 'Content version', exact: true }).click();
    await page.getByRole('option', { name: /Saved version 1/ }).click();
    await expect(page.locator('.paper-subtitle')).toHaveText('Arrangement 3');
    await page.getByRole('link', { name: 'Back to song', exact: true }).click();
    await expect(
      page.getByRole('list', { name: 'Charts for Sequential arrangements' }).getByRole('heading'),
    ).toHaveText(labels);
    await expect(
      page.getByRole('status').filter({ hasText: 'Saved on this device' }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole('list', { name: 'Charts for Sequential arrangements' }).getByRole('heading'),
    ).toHaveText(labels);
  });
}

test('duplicate-name chart numbers close up when the middle chart is deleted', async ({ page }) => {
  await page.goto('/new');
  await page.getByLabel('Song title', { exact: true }).fill('Matching names');
  await page.getByRole('button', { name: 'Create chart', exact: true }).click();
  await expect(page.getByRole('button', { name: /Edit chart variant name/ })).toHaveAccessibleName(
    'Edit chart variant name: Main chart',
  );
  for (const number of [2, 3]) {
    await page.getByRole('button', { name: 'New chart for this song', exact: true }).click();
    await expect(
      page.getByRole('button', { name: /Edit chart variant name/ }),
    ).toHaveAccessibleName(`Edit chart variant name: Arrangement ${number}`);
    await page.getByRole('button', { name: /Edit chart variant name/ }).click();
    await page.getByLabel('Chart variant name', { exact: true }).fill('Main chart');
    await page.getByLabel('Chart variant name', { exact: true }).press('Enter');
  }
  const thirdUrl = page.url();
  await page.getByRole('button', { name: 'Chart', exact: true }).click();
  await expect(page.getByRole('option')).toHaveText([
    'Main chart · Chart 1',
    'Main chart · Chart 2',
    'Main chart · Chart 3',
  ]);
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Library', exact: true }).click();
  await page
    .getByRole('button', {
      name: 'Delete chart Main chart · Chart 2 for Matching names',
      exact: true,
    })
    .click();
  await page
    .getByRole('dialog', { name: 'Delete chart?' })
    .getByRole('button', { name: 'Delete chart', exact: true })
    .click();
  const labels = ['Main chart · Chart 1', 'Main chart · Chart 2'];
  await expect(page.locator('.chart-links a')).toHaveText(labels);
  await page.locator('.chart-links').getByRole('link', { name: labels[1], exact: true }).click();
  await expect(page).toHaveURL(thirdUrl);
  await expect(page.getByRole('button', { name: 'Chart', exact: true })).toHaveText(labels[1]);
  await page.getByRole('link', { name: 'Preview / Export', exact: true }).click();
  await expect(page.locator('.paper-subtitle')).toHaveText(labels[1]);
  await page.getByRole('link', { name: 'Back to song', exact: true }).click();
  await expect(
    page.getByRole('list', { name: 'Charts for Matching names' }).getByRole('heading'),
  ).toHaveText(labels);
});
