import { test, expect } from '@playwright/test';
import { addLineItem, selectOption } from './helpers';

const API = process.env.LIVE_API_URL || 'http://localhost:3000';

/**
 * B2 follow-up (#1581): parent-scoped conditional rules in inline grids —
 * "paid invoice → lock lines". An invoice line column declares
 * `readonlyWhen: "parent.status == 'paid'"` on quantity / unit price / product;
 * the cell evaluates that CEL per row against the live header as `parent`, so
 * flipping the header status to "paid" locks the stored lines, and flipping it
 * back unlocks them. A line that is not stored yet stays open: the server
 * exempts an insert from `readonlyWhen`, and so does the grid
 * (objectstack#45082). Nothing is saved: a stored paid invoice opens no form.
 *
 * This is the header-driven generalization of B2 to grid cells (the row-scoped
 * variant — `record.*` — is covered by grid-conditional-rules.spec.ts). The
 * live header record is bound as `parent` by <MasterDetailForm>, isolated so the
 * lock never re-renders (and thus never resets) the header form.
 */
test('a stored line locks when the header status becomes "paid" and unlocks when it changes back; a new line stays open', async ({ page, request }) => {
  const res = await request.get(`${API}/api/v1/data/showcase_invoice?$top=50`);
  expect(res.ok(), `GET showcase_invoice answered ${res.status()}`).toBe(true);
  const body = await res.json();
  const invoice = (body?.records ?? body?.data ?? []).find((r: { name?: string }) => r.name === 'INV-1002');
  expect(invoice, 'the seeded draft invoice INV-1002 exists').toBeTruthy();

  await page.goto(`/apps/showcase_app/showcase_invoice/record/${encodeURIComponent(invoice.id)}/edit`);
  const grid = page.getByTestId('line-items');
  const qty = grid.locator('input[aria-label="Qty"]');
  const unitPrice = grid.locator('input[aria-label="Unit Price"]');
  await expect(grid.locator('input[aria-label="Description"]').first()).not.toHaveValue('');
  const stored = await qty.count();
  expect(stored, 'INV-1002 has a stored line').toBeGreaterThan(0);

  // A new line below the stored ones, with a quantity typed on each.
  await addLineItem(page);
  const added = qty.nth(stored);
  await qty.first().fill('3');
  await added.fill('4');

  // The draft header leaves both editable.
  await expect(qty.first()).toBeEnabled();
  await expect(unitPrice.first()).toBeEnabled();
  await expect(added).toBeEnabled();

  // Header → paid: the stored line locks (parent.status == 'paid'), the new one does not.
  await selectOption(page, 'status', 'paid');
  await expect(qty.first()).toBeDisabled();
  await expect(unitPrice.first()).toBeDisabled();
  await expect(added).toBeEnabled();
  await expect(unitPrice.nth(stored)).toBeEnabled();
  // The locking re-render must not have wiped the typed quantities.
  await expect(qty.first()).toHaveValue('3');
  await expect(added).toHaveValue('4');

  // Header back to draft: the stored line is editable again.
  await selectOption(page, 'status', 'draft');
  await expect(qty.first()).toBeEnabled();
  await expect(unitPrice.first()).toBeEnabled();
});
