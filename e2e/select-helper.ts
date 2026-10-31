import { expect, type Locator, type Page } from '@playwright/test';

/** Select from a themed listbox using the same visible interaction as a keyboard/mouse user. */
export async function choose(scope: Page | Locator, label: string, value: string) {
  const page = 'page' in scope ? scope.page() : scope;
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const trigger = scope.getByRole('button', { name: new RegExp(`^${escaped}(?:: |$)`) });
  await trigger.click();
  const options = page.getByRole('listbox', { name: new RegExp(`^${escaped}(?:: |$)`) });
  await expect(options).toBeVisible();
  await options.locator(`[data-option-value="${value}"]`).click();
  await expect(options).toBeHidden();
}
