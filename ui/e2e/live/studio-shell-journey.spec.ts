import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

/**
 * Live e2e for the App Studio shell as one journey (objectstack#36910, the
 * closing card of the Studio redesign): the left menu opens a type's list, the
 * list narrows, a row opens the item full-screen in the content pane, ‹ › step
 * through the narrowed list, × goes back to the list with the filter kept, and
 * ⌘K opens another item. Each part has its own unit pins on the card that
 * built it; this spec is the one place the parts are driven together, against
 * the real stack, the way an author moves through them.
 *
 * Three tests, each on its own ground:
 *   1. the journey, on the showcase (a package provided by code, so nothing is
 *      written and nothing needs cleaning up);
 *   2. leaving a page that holds unsaved edits through ⌘K asks first, on a
 *      package the test authors (the showcase opens no create page);
 *   3. the addresses that were retired with the pillars, and the server's draft
 *      review link, still land on the new shape: docs, skills, the CLI and the
 *      MCP authoring tools hand these out, and a bookmark outlives a redesign.
 *
 * The addresses asserted here are the ones `studioAddress.ts` builds and
 * `studioAddressTable.ts` maps; the test ids are the shell's own.
 *
 * In the required `Live E2E UI` job's `test:e2e:live:ci` allowlist under the
 * promotion rule (3/3 consecutive green, plus a 5/5 run of the enlarged
 * allowlist, each on a fresh backend); the readings are on this card's PR.
 */
const API = process.env.LIVE_API_URL || 'http://localhost:3000';

/** The showcase: provided by code, so its Studio is browse-only and its items are stable. */
const SHOWCASE = 'com.example.showcase';
/** The two showcase objects a search for "expense" leaves, in the list's order. */
const FIRST = { name: 'showcase_expense_line', label: 'Expense Line' };
const SECOND = { name: 'showcase_expense_report', label: 'Expense Report' };
/** A showcase object the search leaves out. */
const FILTERED_OUT = 'showcase_task';
/** A showcase permission set that is not the first of its list. */
const PERMISSION_SET = { name: 'showcase_manager', label: 'Showcase Manager' };

/**
 * The budget of the first reads after a `page.goto`. Each goto reloads the
 * whole Console, so its first read waits out a cold boot, the Studio route's
 * lazy chunks and then the pane's own read, all of which a slow or contended
 * runner stretches past the 5 s default: under one CPU core the list title
 * after the loose-flows redirect, and the permission set's title still reading
 * its name rather than its label, both outran it (the reading is on
 * objectstack#41189). This is the cold-boot budget `HEADING_AFTER_GOTO_MS` in
 * `master-detail.spec.ts` sizes to the runner's stall tail for the same kind of
 * read, never to a typical load. Each read still waits on what its route
 * settles to: the address the route redirects to, the list's title, the item's
 * exact label (the detail title reads the name until the item's read lands),
 * the review dialog's list.
 */
const AFTER_GOTO_MS = 15_000;

/** The address of a permission set of a package: its page in the Access group. */
const ACCESS_SET_QUERY = new RegExp(`[?&]set=${PERMISSION_SET.name}(?:&|$)`);

const escapeForRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The path of a Studio address under one package, as a URL matcher that allows any query. */
const studioPath = (pkg: string, rest: string) =>
  new RegExp(`/studio/${escapeForRegExp(pkg)}/${escapeForRegExp(rest)}(?:\\?.*)?$`);

/** Open the command palette from wherever the focus is. */
async function openPalette(page: Page) {
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog');
  await expect(palette.getByRole('combobox')).toBeVisible();
  return palette;
}

/**
 * A package the environment authors, for the test that needs a create page:
 * the showcase is provided by code, so the area offers no create page on it.
 */
async function authorWritablePackage(request: APIRequestContext, stamp: number): Promise<string> {
  const id = `com.e2e.shell${stamp}`;
  const res = await request.post(`${API}/api/v1/packages`, {
    data: { manifest: { id, name: `E2E Shell ${stamp}`, version: '0.1.0', type: 'app' } },
  });
  expect(res.ok(), await res.text()).toBeTruthy();
  return id;
}

test('the journey: menu → list filter → full-screen item → ‹ › → × keeps the filter → ⌘K', async ({ page }) => {
  // Opening a package lands on its Overview, inside the two-column frame.
  await page.goto(`/studio/${SHOWCASE}`);
  await expect(page).toHaveURL(studioPath(SHOWCASE, 'overview'));
  await expect(page.getByTestId('studio-menu')).toBeVisible();
  await expect(page.getByTestId('studio-overview-title')).toBeVisible();

  // The menu opens the type's list.
  await page.getByTestId('studio-menu-entry-type:object').click();
  await expect(page).toHaveURL(studioPath(SHOWCASE, 'metadata/object'));
  await expect(page.getByTestId('studio-list-title')).toBeVisible();
  await expect(page.getByTestId(`metadata-row-${FILTERED_OUT}`)).toBeVisible();

  // The search narrows the list, and the address carries the filter.
  await page.getByTestId('metadata-list-search').fill('expense');
  await expect(page).toHaveURL(/[?&]q=expense(?:&|$)/);
  await expect(page.getByTestId(`metadata-row-${FIRST.name}`)).toBeVisible();
  await expect(page.getByTestId(`metadata-row-${SECOND.name}`)).toBeVisible();
  await expect(page.getByTestId(`metadata-row-${FILTERED_OUT}`)).toHaveCount(0);

  // A row opens the item full-screen in the content pane; the menu stays.
  await page.getByTestId(`metadata-row-${FIRST.name}`).click();
  await expect(page).toHaveURL(studioPath(SHOWCASE, `metadata/object/${FIRST.name}`));
  await expect(page).toHaveURL(/[?&]q=expense(?:&|$)/);
  await expect(page.getByTestId('studio-detail-title')).toHaveText(FIRST.label);
  await expect(page.getByTestId('studio-menu')).toBeVisible();
  await expect(page.getByTestId('studio-list-title')).toHaveCount(0);

  // ‹ › step through the narrowed list, not the whole type.
  await expect(page.getByTestId('studio-detail-position')).toHaveText('1 / 2');
  await expect(page.getByTestId('studio-detail-previous')).toBeDisabled();
  await page.getByTestId('studio-detail-next').click();
  await expect(page).toHaveURL(studioPath(SHOWCASE, `metadata/object/${SECOND.name}`));
  await expect(page.getByTestId('studio-detail-title')).toHaveText(SECOND.label);
  await expect(page.getByTestId('studio-detail-position')).toHaveText('2 / 2');
  await expect(page.getByTestId('studio-detail-next')).toBeDisabled();
  await page.getByTestId('studio-detail-previous').click();
  await expect(page).toHaveURL(studioPath(SHOWCASE, `metadata/object/${FIRST.name}`));
  await expect(page.getByTestId('studio-detail-title')).toHaveText(FIRST.label);

  // × goes back to the list, and the filter is still there.
  await page.getByTestId('studio-detail-close').click();
  await expect(page).toHaveURL(studioPath(SHOWCASE, 'metadata/object'));
  await expect(page).toHaveURL(/[?&]q=expense(?:&|$)/);
  await expect(page.getByTestId('metadata-list-search')).toHaveValue('expense');
  await expect(page.getByTestId(`metadata-row-${FIRST.name}`)).toBeVisible();
  await expect(page.getByTestId(`metadata-row-${SECOND.name}`)).toBeVisible();
  await expect(page.getByTestId(`metadata-row-${FILTERED_OUT}`)).toHaveCount(0);

  // ⌘K lists the menu's groups and opens an item of another type by its
  // business label; a permission set opens on its page in the Access group.
  const palette = await openPalette(page);
  await expect(palette.getByTestId('studio-palette-group-data')).toBeVisible();
  await expect(palette.getByTestId('studio-palette-group-security')).toBeVisible();
  await palette.getByRole('combobox').fill(PERMISSION_SET.label);
  await palette.getByTestId(`studio-palette-item-permission:${PERMISSION_SET.name}`).click();
  await expect(page).toHaveURL(studioPath(SHOWCASE, 'access-sets'));
  await expect(page).toHaveURL(ACCESS_SET_QUERY);
  await expect(page.getByTestId('studio-access-set-title')).toHaveText(PERMISSION_SET.label);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('⌘K away from a page with unsaved edits asks first', async ({ page, request }) => {
  const pkgId = await authorWritablePackage(request, Date.now());
  try {
    const createPage = studioPath(pkgId, 'metadata/capability/new');
    await page.goto(`/studio/${pkgId}/metadata/capability/new?package=${pkgId}`);
    await expect(page.getByTestId('resource-save')).toBeVisible();
    const label = page.getByLabel('Label').first();
    await label.fill('Shell Journey Reader');

    // Declined: the author stays, and what they typed is still there.
    const questions: string[] = [];
    page.once('dialog', (dialog) => {
      questions.push(dialog.message());
      void dialog.dismiss();
    });
    let palette = await openPalette(page);
    await palette.getByTestId('studio-palette-entry-type:object').click();
    await expect.poll(() => questions.length).toBe(1);
    expect(questions[0]).toMatch(/unsaved changes/i);
    // The palette closes on a pick either way; it is gone before it is asked for again.
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).toHaveURL(createPage);
    await expect(label).toHaveValue('Shell Journey Reader');

    // Accepted: the palette's pick goes through, to the type's list.
    page.once('dialog', (dialog) => {
      questions.push(dialog.message());
      void dialog.accept();
    });
    palette = await openPalette(page);
    await palette.getByTestId('studio-palette-entry-type:object').click();
    await expect(page).toHaveURL(studioPath(pkgId, 'metadata/object'));
    expect(questions).toHaveLength(2);
    await expect(page.getByTestId('studio-list-title')).toBeVisible();
  } finally {
    await request.delete(`${API}/api/v1/packages/${pkgId}`);
  }
});

test('retired pillar addresses and the server review link land on the new shape', async ({ page }) => {
  // A pillar opened on one item: the item's own address, full-screen.
  await page.goto(`/studio/${SHOWCASE}/data?surface=object:${FIRST.name}`);
  await expect(page).toHaveURL(studioPath(SHOWCASE, `metadata/object/${FIRST.name}`), { timeout: AFTER_GOTO_MS });
  await expect(page.getByTestId('studio-detail-title')).toHaveText(FIRST.label, { timeout: AFTER_GOTO_MS });

  await page.goto(`/studio/${SHOWCASE}/access?surface=permission:${PERMISSION_SET.name}`);
  await expect(page).toHaveURL(studioPath(SHOWCASE, 'access-sets'), { timeout: AFTER_GOTO_MS });
  await expect(page).toHaveURL(ACCESS_SET_QUERY);
  await expect(page.getByTestId('studio-access-set-title')).toHaveText(PERMISSION_SET.label, { timeout: AFTER_GOTO_MS });

  // A bare pillar: the list of the type it held.
  await page.goto(`/studio/${SHOWCASE}/automations`);
  await expect(page).toHaveURL(studioPath(SHOWCASE, 'metadata/flow'), { timeout: AFTER_GOTO_MS });
  await expect(page.getByTestId('studio-list-title')).toBeVisible({ timeout: AFTER_GOTO_MS });

  // The retired package-less scope: the loose flows, on the cross-package leg.
  await page.goto('/studio/~org/automations');
  await expect(page).toHaveURL(/\/studio\/~all\/metadata\/flow\?(?:.*&)?source=loose(?:&|$)/, {
    timeout: AFTER_GOTO_MS,
  });
  await expect(page.getByTestId('studio-list-title')).toBeVisible({ timeout: AFTER_GOTO_MS });

  // The server's draft review link (the CLI's and the MCP authoring tools'):
  // the package's object list with the pending changes open, and the request
  // dropped from the address so a refresh does not reopen it.
  await page.goto(`/studio/${SHOWCASE}/data?changes=review`);
  await expect(page).toHaveURL(studioPath(SHOWCASE, 'metadata/object'), { timeout: AFTER_GOTO_MS });
  await expect(page.getByRole('dialog').getByTestId('draft-changes-list')).toBeVisible({ timeout: AFTER_GOTO_MS });
  await expect(page).not.toHaveURL(/[?&]changes=/);
});
