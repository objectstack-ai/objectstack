import { test, expect } from '@playwright/test';

/**
 * Live e2e for objectstack#45875: the line about an app's positions nobody
 * holds never moves a list that is drawn. The seeded admin is shown it on the
 * Showcase, whose positions start with no holders, and its reads answer after
 * the rows in most loads. The race is not waited for here, it is arranged: the
 * line's second read is held until the first row stands, so every run is the
 * bad case.
 *
 * On a phone the line is not drawn on that page at all, where it lay on the
 * rows (objectstack#47411).
 *
 * jsdom lays nothing out, so `UnheldPositionsNotice.test.tsx` pins when the
 * line leaves the flow, and this measures what that is for: the row's place.
 *
 * In `test:e2e:live:nightly`, not the required `:ci` allowlist.
 */

for (const [device, viewport] of [
  ['a desktop', { width: 1280, height: 800 }],
  ['a phone', { width: 390, height: 844 }],
] as const) {
  test(`the unheld-positions line does not move the rows of a drawn list on ${device}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    let release: () => void = () => {};
    const rowsDrawn = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/api/v1/security/my-delegable-scope', async (route) => {
      await rowsDrawn;
      await route.continue();
    });
    await page.goto('/apps/showcase_app/showcase_task');

    const row = page.locator('tbody tr, [data-testid="grid-mobile-card"]').filter({ hasText: /\S/ }).first();
    await row.waitFor();
    const line = page.getByTestId('unheld-positions-notice');
    await expect(line).toHaveCount(0);
    const before = await row.boundingBox();
    release();

    await expect(line).toHaveCount(1);
    expect(await row.boundingBox()).toEqual(before);
    if (viewport.width < 768) {
      await expect(line).toBeHidden();
    } else {
      await expect(line).toBeVisible();
      // It can be pressed where it lies, and nothing the page draws covers it.
      await line.getByTestId('unheld-positions-assign').click({ trial: true });
      await line.getByTestId('unheld-positions-put-away').click({ trial: true });
    }

    // The press that opens the record takes it off the list. From that next page
    // on it stands above the page: the route slot starts where it ends.
    await (viewport.width < 768 ? row : row.locator('a').first()).click();
    await page.waitForURL(/\/record\//);
    await expect(line).toBeVisible();
    const gap = async () => {
      const [stands, slot] = [await line.boundingBox(), await page.getByTestId('console-route').boundingBox()];
      return slot!.y - (stands!.y + stands!.height);
    };
    await expect.poll(gap).toBe(0);
  });
}
