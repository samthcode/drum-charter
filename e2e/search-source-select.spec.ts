import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('music source dropdown supports keyboard selection without submitting the form', async ({
  page,
}) => {
  const providers: string[] = [];
  await page.route('**/api/music?**', (route) => {
    providers.push(new URL(route.request().url()).searchParams.get('provider') ?? '');
    return route.fulfill({ json: { data: [] } });
  });
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/search');
  await page.getByLabel('Song title or artist').fill('Blondie');
  const trigger = page.getByRole('button', { name: 'Music source', exact: true });
  const list = page.getByRole('listbox', { name: 'Music source' });
  await expect(trigger).toHaveText('Apple song search');
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(list).toBeVisible();
  await expect(list).toBeFocused();
  expect(providers).toEqual([]);
  await page.keyboard.press('ArrowDown');
  const active = await list.getAttribute('aria-activedescendant');
  await expect(page.locator(`[id="${active}"]`)).toHaveText('MusicBrainz');
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveText('Apple song search');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(list).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveText('MusicBrainz');
  expect(providers).toEqual([]);
  await page.getByLabel('Song title or artist').press('Enter');
  await expect(page.getByRole('heading', { name: 'No matching recordings' })).toBeVisible();
  expect(providers).toEqual(['musicbrainz']);
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(list).toBeVisible();
  const accessibility = await new AxeBuilder({ page })
    .exclude('nextjs-portal')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(accessibility.violations).toEqual([]);
  await page.keyboard.press('Escape');
});
