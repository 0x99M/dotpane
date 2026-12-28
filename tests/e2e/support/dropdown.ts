// The app's dropdown (apps/web/src/components/ui/Select.tsx, OQ-150) is a button that opens a
// list, not the browser's own <select>, so Playwright's selectOption does not apply. Chosen here
// as someone would: open it, then click the option, found by its value or by its words.
import type { Locator } from '@playwright/test';

export async function choose(
  dropdown: Locator,
  option: { value: string } | { label: string },
): Promise<void> {
  await dropdown.click();
  const page = dropdown.page();
  const item =
    'value' in option
      ? page.locator(`[role="option"][data-value="${option.value}"]`)
      : page.getByRole('option', { name: option.label, exact: true });
  await item.click();
}
