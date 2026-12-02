import { expect, test } from '@playwright/test';
import { newSong } from '../src/lib/model';
import { openPillSearch } from './pill-helpers';

test('long catalog titles wait through word pauses and send only the final query', async ({
  page,
}) => {
  const queries: string[] = [];
  const recording = newSong('A very long song title with several words', 'Example Artist');
  recording.provider = 'itunes';
  recording.providerId = '123';
  await page.route('**/api/music?**', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('action') === 'search') queries.push(params.get('q')!);
    await route.fulfill({ json: { data: [recording] } });
  });
  await page.goto('/songs');
  await expect(page.getByRole('heading', { name: 'Songs', exact: true })).toBeVisible();
  const input = await openPillSearch(page);
  await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2030-01-01T00:01:00Z'));
  for (const title of [
    'A very',
    'A very long',
    'A very long song',
    'A very long song title with several words',
  ]) {
    await input.fill(title);
    await page.clock.runFor(350);
  }
  expect(queries).toEqual([]);
  await page.clock.runFor(100);
  await expect(
    page.getByRole('button', { name: /^A very long song title with several words / }),
  ).toBeVisible();
  expect(queries).toEqual([recording.title]);
});
