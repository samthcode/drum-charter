import { expect, type Page } from '@playwright/test';

/** Start on the handle's touch target and keep the pointer down between moves. */
export async function grabPlayhead(page: Page) {
  const head = page.getByRole('slider', { name: 'Chart position' });
  await expect(head).toBeInViewport();
  const box = (await head.boundingBox())!;
  const x = box.x + box.width / 2 - 16;
  await page.mouse.move(x, box.y + box.height / 2);
  await page.mouse.down();
  return {
    head,
    label: head.locator('~ .timeline-scrub-label'),
    time: async () => Number(await head.getAttribute('aria-valuenow')),
    move: (y: number) => page.mouse.move(x, y),
    async row(index: number, progress = 0.5) {
      const row = (await page.locator('.timeline-row').nth(index).boundingBox())!;
      await page.mouse.move(x, row.y + row.height * progress, { steps: 6 });
    },
  };
}
