import { test, expect, type APIRequestContext, type Browser, type Locator, type Page } from '@playwright/test';
import { signInMember, type LiveMember } from '../member';

/**
 * Shared fixtures for the Setup navigation e2e (objectstack#39060, the
 * end-to-end row of the Setup navigation epic objectstack#39050).
 *
 * Three roles are driven here, each read from the code on `main`:
 *
 * - the PLATFORM ADMINISTRATOR is the dev server's seeded admin, the account
 *   `global-setup.ts` signs in (`admin_full_access`, every capability), so a
 *   spec drives it with the config's own storageState;
 * - the AUDITOR is the separation-of-duties audit officer `setup.app.ts`
 *   names on `group_audit_data`: a member who may open Setup (`setup.access`,
 *   the app's own gate) and holds the ledger's read capability
 *   (`view_all_audit_log`, `@objectstack/plugin-audit`'s gate on the Audit
 *   Log entry) and no platform-settings power (`manage_platform_settings`).
 *   `packages/cli/test/setup-diagnostics-audience.pin.test.ts` pins that exact
 *   pair (`['setup.access', 'view_all_audit_log']`) over the wire. No shipped
 *   set carries the pair, so the spec authors one the way an administrator
 *   does, through the metadata door (`PUT /api/v1/meta/permission/:name`,
 *   ADR-0131 D3), and the member is created holding it (`member.ts`);
 * - the DEPARTMENT ADMINISTRATOR is the shipped organization-scoped admin set,
 *   `organization_admin` (`@objectstack/plugin-security`'s
 *   `default-permission-sets.ts`), the maintainer's ruling on objectstack#39319
 *   (option A): an administrator of the organization's records and members in
 *   Setup (`setup.access`, `setup.write`, `manage_org_users`, wildcard object
 *   read) with no platform-settings power (`manage_platform_settings`), no
 *   Studio (`studio.access`) and no ledger read capability
 *   (`view_all_audit_log`). The set ships, so nothing is authored: the member
 *   is created holding it (`member.ts`).
 */

const API = process.env.LIVE_API_URL || 'http://localhost:3000';

/** The Setup app's address (`setup.app.ts`, `name: 'setup'`). */
export const SETUP = '/apps/setup';

/** The permission set this file authors for the auditor: exactly the pinned pair. */
export const AUDITOR_PERMISSION_SET = 'e2e_setup_auditor_39060';
const AUDITOR_CAPABILITIES = ['setup.access', 'view_all_audit_log'];

/**
 * The package the auditor's permission set is saved into. A new metadata item
 * names a writable package (objectstack ADR-0070 D1) and the showcase is
 * provided by code, so this file authors a package of its own, the way the
 * Studio live specs do. One fixed id, so every test (and every project run in
 * parallel) authors or finds the same package and the same set.
 */
const AUDITOR_PACKAGE = 'com.e2e.setupauditor39060';

/** Author the auditor's package, or find it when an earlier test already did. */
async function authorAuditorPackage(admin: APIRequestContext): Promise<string> {
  const exists = async () => (await admin.get(`${API}/api/v1/packages/${AUDITOR_PACKAGE}`)).ok();
  if (await exists()) return AUDITOR_PACKAGE;
  const res = await admin.post(`${API}/api/v1/packages`, {
    data: { manifest: { id: AUDITOR_PACKAGE, name: 'E2E Setup Auditor', version: '0.1.0', type: 'app' } },
  });
  // A parallel test may have authored it between the read and the install,
  // which answers 409; the package then exists, and that is all this needs.
  expect(res.ok() || (await exists()), `authoring ${AUDITOR_PACKAGE}: ${await res.text()}`).toBe(true);
  return AUDITOR_PACKAGE;
}

/**
 * Author (or find) the auditor's permission set and sign a member holding it
 * in. `admin` is the spec's `request` fixture (the global setup's admin).
 */
export async function signInAuditor(admin: APIRequestContext): Promise<LiveMember> {
  const pkgId = await authorAuditorPackage(admin);
  const saved = await admin.put(`${API}/api/v1/meta/permission/${AUDITOR_PERMISSION_SET}?package=${pkgId}`, {
    data: {
      name: AUDITOR_PERMISSION_SET,
      label: 'E2E Setup Auditor',
      objects: {},
      systemPermissions: AUDITOR_CAPABILITIES,
    },
  });
  expect(saved.status(), `saving ${AUDITOR_PERMISSION_SET}: ${await saved.text()}`).toBe(200);
  return signInMember(admin, AUDITOR_PERMISSION_SET);
}

/** The desktop sidebar (the off-canvas phone drawer carries `data-mobile`). */
export function desktopSidebar(page: Page): Locator {
  return page.locator('[data-sidebar="sidebar"]:not([data-mobile="true"])');
}

/** The phone's app home, where the app's menu is drawn (objectstack#35881). */
export function phoneMenu(page: Page): Locator {
  return page.getByTestId('phone-app-home-menu');
}

/** Every group disclosure button in the menu (`NavigationGroupSection`'s label). */
function groupButtons(menu: Locator): Locator {
  return menu.locator('button[data-sidebar="group-label"]');
}

/** A Setup group's disclosure button, by its label. */
export function groupButton(menu: Locator, label: string): Locator {
  return groupButtons(menu).and(menu.getByRole('button', { name: label, exact: true }));
}

/** The labels of every group disclosure in the menu, in order. */
export async function groupLabels(menu: Locator): Promise<string[]> {
  const names = await groupButtons(menu).evaluateAll((els) =>
    els.map((el) => {
      // The label is the button's first text; the closed-count badge is aria-hidden.
      const clone = el.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
      return (clone.textContent ?? '').trim();
    }),
  );
  return names.filter((n) => n !== '');
}

/** An entry row's link, by its label. */
export function entryLink(menu: Locator, label: string): Locator {
  return menu.getByRole('link', { name: label, exact: true });
}

/**
 * What a role is shown in Setup, read from the gates on `main`: the app's
 * `requiredPermissions` (`setup.access`), each group's and each entry's
 * (`setup.app.ts`, `setup-nav.contributions.ts` and the contributing
 * plugins), and the console's object-read prune for an `object` entry.
 */
export interface RoleExpectation {
  /** The group labels the role is shown, in the ruled order, and no other. */
  groups: string[];
  /**
   * Entries the role is shown, by group, in their order inside the group (other
   * entries may sit between them). A group named in `exact` lists all of them.
   */
  sees: Record<string, string[]>;
  /** Groups whose entries are listed in full, in order. */
  exact: string[];
  /** Entry labels the role is shown nowhere in Setup. */
  notShown: string[];
  /** Whether the pinned System Overview entry is drawn above the groups. */
  overview: boolean;
}

/** The nine groups, in the ruled order (epic ruling D1, regrouped by objectstack#47926, `setup.app.ts`). */
export const ALL_GROUPS = [
  'Users & Organization',
  'Company Settings',
  'Access & Sharing',
  'Apps & AI',
  'Routing & Approvals',
  'Audit & Data',
  'Notifications',
  'Login & Security',
  'Integrations & Developer',
];

/** The shipped organization-scoped admin set the department administrator row drives. */
export const DEPARTMENT_ADMIN_PERMISSION_SET = 'organization_admin';

/** The entries gated on `manage_platform_settings`, alone or by their group's gate. */
const PLATFORM_SETTINGS_ENTRIES = [
  // group_apps_ai: no group gate; these three carry it on the entry (Browse Marketplace gates on `manage_metadata`).
  'Installed Apps',
  'AI Model Service',
  'Connect an AI Assistant',
  // group_routing_approvals: the group's own gate.
  'Approval Requests',
  'Assignment Rules',
  'Work Queues',
  // group_access_sharing: plugin-sharing's entry.
  'Sharing Rules',
  // group_audit_data: no group gate; these carry it on the entry.
  'Sharing Details',
  'Delivery Log',
  // group_notifications
  'Email Channel',
  'SMS Channel',
  // group_login_security
  'Sign-in Methods',
  'Sessions',
  // group_integrations_dev: no group gate (objectstack#47926); these carry it on the entry.
  'API Keys',
  'OAuth Applications',
  'Datasources',
  'Webhooks',
  'HTTP Deliveries',
  'Public Forms',
  'Data Retention',
  'File Storage',
];

export const ROLES = {
  /**
   * The seeded platform administrator: every gate passes, so every group is
   * shown, the pinned System Overview above them.
   */
  admin: {
    overview: true,
    groups: ALL_GROUPS,
    sees: {
      'Users & Organization': ['Users', 'Invitations', 'Teams', 'Business Units'],
      'Company Settings': ['Company Information', 'Branding', 'Language & Region', 'Working Calendars', 'Holidays & Workday Swaps', 'Exchange Rates', 'Units of Measure'],
      // The access overview, the upgrade notices (objectstack#41804), then the
      // positions and permission-set lists the access directory opens, each
      // behind `studio.access` (`setup-nav.contributions.ts`), then
      // plugin-sharing's Sharing Rules.
      // Position Members, Permission Set Grants and the directory hub are
      // retired from the menu (objectstack#41584): their old addresses
      // redirect.
      'Access & Sharing': ['Access Overview', 'Upgrade Notices', 'Positions', 'Permission Sets', 'Sharing Rules'],
      'Apps & AI': ['Installed Apps', 'AI Model Service', 'Connect an AI Assistant'],
      'Routing & Approvals': ['Approval Requests', 'Approval History', 'Approval Delegations', 'Assignment Rules', 'Work Queues'],
      'Audit & Data': ['Audit Log', 'Recycle Bin', 'Job Runs', 'Sharing Details', 'Delivery Log', 'Notification Events'],
      Notifications: ['Notification Templates', 'Email Channel', 'SMS Channel', 'Notification Preferences'],
      'Login & Security': ['Sign-in Methods', 'Access policy', 'Sessions'],
      'Integrations & Developer': ['API Keys', 'OAuth Applications', 'Calendar subscriptions', 'Datasources', 'Webhooks', 'HTTP Deliveries', 'Public Forms', 'Data Retention', 'File Storage'],
    },
    exact: ['Access & Sharing'],
    // Retired from Setup by the epic: the All Settings hub (the command palette
    // finds every settings page) and the Approvals Inbox (ruling D2); and the
    // three pages their lists open (objectstack#47925).
    notShown: ['All Settings', 'Approvals Inbox', 'Queue Members', 'Failing Jobs', 'Standard Unit Decimals'],
  },
  /**
   * The auditor (`setup.access` + `view_all_audit_log`): the Audit Log, which
   * is gated on its own read capability, and the entries no capability gates;
   * nothing gated on `manage_platform_settings` (alone or by its group) and
   * nothing gated on `studio.access`. Apps & AI and Routing & Approvals are not
   * shown at all: every entry of the first, and the whole of the second, carry
   * that gate. Access & Sharing is not shown either: its access entries carry
   * `studio.access` and its sharing entry `manage_platform_settings`
   * (objectstack#41584). Integrations & Developer is shown for Calendar
   * subscriptions, the one entry there that asks for nothing
   * (objectstack#47926). Notifications is shown for the object entries the
   * member baseline reads (`member_default`).
   */
  auditor: {
    overview: false,
    groups: [
      'Users & Organization',
      'Company Settings',
      'Audit & Data',
      'Notifications',
      'Login & Security',
      'Integrations & Developer',
    ],
    sees: {
      'Users & Organization': ['Users'],
      'Company Settings': ['Company Information', 'Language & Region'],
      'Audit & Data': ['Audit Log', 'Recycle Bin'],
      'Login & Security': ['Access policy'],
      'Integrations & Developer': ['Calendar subscriptions'],
    },
    exact: ['Audit & Data', 'Integrations & Developer'],
    notShown: ['System Overview', 'Access Overview', 'Upgrade Notices', 'Positions', 'Permission Sets', 'Position Members', 'Permission Set Grants', ...PLATFORM_SETTINGS_ENTRIES],
  },
  /**
   * The department administrator (`organization_admin`: `setup.access`,
   * `setup.write`, `manage_org_users`, `manage_mailboxes`,
   * `manage_connector_connections`, and read on every object): every entry no
   * capability gates, the object entries included, since the set reads every
   * object. Nothing gated on `manage_platform_settings` (alone or by its
   * group), so the same three groups as the auditor's are not shown (Access &
   * Sharing among them: nothing there it may open, `studio.access` or
   * `manage_platform_settings`); and not the Audit Log, whose
   * entry is gated on `view_all_audit_log`, which the set does not carry (a
   * platform administrator holds it by default, every other position only by
   * explicit grant). Two entries are gated on the capabilities it adds:
   * Notification Events (`setup.write`) and Connector Connections
   * (`manage_connector_connections`).
   */
  deptAdmin: {
    overview: false,
    groups: [
      'Users & Organization',
      'Company Settings',
      'Audit & Data',
      'Notifications',
      'Login & Security',
      'Integrations & Developer',
    ],
    sees: {
      'Users & Organization': ['Users', 'Invitations', 'Teams', 'Business Units'],
      'Company Settings': ['Company Information', 'Language & Region', 'Working Calendars', 'Holidays & Workday Swaps', 'Exchange Rates', 'Units of Measure'],
      'Audit & Data': ['Recycle Bin', 'Notification Events'],
      Notifications: ['Notification Templates', 'Notification Preferences'],
      'Login & Security': ['Access policy'],
      'Integrations & Developer': ['Calendar subscriptions', 'Connector Connections'],
    },
    exact: ['Audit & Data'],
    notShown: ['System Overview', 'Access Overview', 'Upgrade Notices', 'Positions', 'Permission Sets', 'Position Members', 'Permission Set Grants', 'Audit Log', ...PLATFORM_SETTINGS_ENTRIES],
  },
} satisfies Record<string, RoleExpectation>;

export type RoleName = keyof typeof ROLES;

/** The group container (`SidebarGroup`) whose disclosure is `label`. */
function groupSection(menu: Locator, label: string): Locator {
  const page = menu.page();
  return menu.locator('[data-sidebar="group"]').filter({
    has: page.locator('button[data-sidebar="group-label"]').and(page.getByRole('button', { name: label, exact: true })),
  });
}

/** The entry labels a group lists, in order. */
async function entryLabels(menu: Locator, label: string): Promise<string[]> {
  return groupSection(menu, label)
    .getByRole('link')
    .evaluateAll((els) => els.map((el) => (el.textContent ?? '').trim()));
}

/** Open every group of `labels` that is closed. */
export async function openGroups(menu: Locator, labels: string[]): Promise<void> {
  for (const label of labels) {
    const button = groupButton(menu, label);
    if ((await button.getAttribute('aria-expanded')) === 'false') await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
  }
}

/**
 * Wait until the menu has drawn its first group. Only the first: on a phone a
 * menu longer than the window draws the sections that fit in its first frame
 * and the rest in a transition right after it (`PhoneFirstFrame` in
 * `@object-ui/layout`), so a read of the whole menu must retry until it holds.
 */
export async function menuDrawn(menu: Locator, firstGroup: string): Promise<void> {
  await expect(groupButton(menu, firstGroup)).toBeVisible({ timeout: 30_000 });
}

/**
 * Assert the role's Setup menu: its groups in order, then (every group opened)
 * the entries it must list, in order, and the ones it must not list anywhere.
 */
export async function expectRoleMenu(menu: Locator, role: RoleExpectation): Promise<void> {
  const { groups } = role;
  await menuDrawn(menu, groups[0]);
  // Retried, not read once: the admin's phone menu is drawn in two stages (see
  // `menuDrawn`), and its first frame holds only the first four groups.
  await expect.poll(() => groupLabels(menu)).toEqual(groups);
  if (role.overview) await expect(entryLink(menu, 'System Overview')).toBeVisible();
  else await expect(entryLink(menu, 'System Overview')).toHaveCount(0);

  await openGroups(menu, groups);
  for (const [group, wanted] of Object.entries(role.sees)) {
    const listed = await entryLabels(menu, group);
    if (role.exact.includes(group)) {
      expect({ group, listed }).toEqual({ group, listed: wanted });
    } else {
      // In order, with other entries allowed between them.
      const inOrder = listed.filter((name) => wanted.includes(name));
      expect({ group, listed: inOrder }).toEqual({ group, listed: wanted });
    }
  }
  for (const name of role.notShown) {
    await expect(entryLink(menu, name), `${name} is not shown`).toHaveCount(0);
  }
  // Read again at the end: a group drawn from the landing's recorded visit would
  // come after the first read.
  expect(await groupLabels(menu)).toEqual(groups);
}

/** The command palette's dialog (`COMMAND_PALETTE_TESTID` in `@object-ui/app-shell`). */
export function palette(page: Page): Locator {
  return page.getByTestId('overlay:command-palette');
}

/** The palette rows that open a navigation entry, by the entry label they show. */
export function paletteEntry(page: Page, label: string): Locator {
  return palette(page)
    .getByRole('option')
    .filter({ has: page.getByTestId('palette-nav-entry-path').filter({ hasText: new RegExp(`(^|› )${escapeRegExp(label)}$`) }) });
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The searches by an old name (`keywords`, objectstack#39052 / #39057): each
 * renamed entry's former source-language label, and the entry it must find.
 * Both are open to every role that may enter Setup (no capability gate).
 */
export const OLD_NAME_SEARCHES = [
  { query: 'Localization', finds: 'Language & Region', group: 'Company Settings' },
] as const;

/** An old name only the administrator's entry answers (`manage_platform_settings`). */
export const ADMIN_ONLY_OLD_NAME = { query: 'Mail Delivery', finds: 'Email Channel', group: 'Notifications' } as const;

/**
 * The pages that open from the toolbar of a list instead of the menu
 * (objectstack#47925), and the roles the button is drawn for. An address a
 * role may not read still shows no button.
 */
export const LIST_BUTTONS: ReadonlyArray<{ list: string; button: string; opens: RegExp; roles: readonly string[] }> = [
  { list: `${SETUP}/sys_queue`, button: 'All Members', opens: /\/sys_queue_member(?:[/?#]|$)/, roles: ['admin'] },
  { list: `${SETUP}/sys_job_run/view/recent`, button: 'Failing Jobs', opens: /\/settings\/failing_jobs(?:[?#]|$)/, roles: ['admin'] },
  { list: `${SETUP}/sys_unit`, button: 'Standard Unit Decimals', opens: /\/sys_standard_unit_setting(?:[/?#]|$)/, roles: ['admin', 'auditor', 'deptAdmin'] },
];

/** A queue an installed app declares: it has no record page, so its members are reached from the members list alone. */
const DECLARED_QUEUE = { name: 'e2e_declared_queue', label: 'E2E Declared Queue' };

/** Install an app that declares the queue, and give the queue a member, unless an earlier test did. */
async function installStaffedQueue(admin: APIRequestContext): Promise<void> {
  const declared = async () => (await admin.get(`${API}/api/v1/meta/queue/${DECLARED_QUEUE.name}`)).ok();
  if (!(await declared())) {
    const installed = await admin.post(`${API}/api/v1/marketplace/install-local`, {
      data: {
        manifest: {
          id: 'com.e2e.declaredqueue',
          namespace: 'e2eq',
          name: 'E2E Declared Queue',
          version: '1.0.0',
          type: 'app',
          queues: [{ ...DECLARED_QUEUE, members: [{ type: 'position', value: 'org_member' }] }],
        },
      },
    });
    // A parallel test may have installed it first; the queue being served is all this needs.
    expect(await declared(), `installing the declared queue: ${await installed.text()}`).toBe(true);
  }
  const filter = encodeURIComponent(JSON.stringify({ queue: DECLARED_QUEUE.name }));
  const held = await (await admin.get(`${API}/api/v1/data/sys_queue_member?$filter=${filter}`)).json();
  if (held.records?.length) return;
  const added = await admin.post(`${API}/api/v1/data/sys_queue_member`, {
    data: { queue: DECLARED_QUEUE.name, recipient_type: 'position', recipient_id: 'org_member' },
  });
  expect(added.ok(), `adding a member: ${await added.text()}`).toBe(true);
}

/** The ⋯ menu that holds a list's buttons on a phone. */
const listMenu = (page: Page): Locator => page.getByRole('button', { name: 'More actions', exact: true });

/** The two viewports the card names. */
export type Viewport = 'desktop' | 'phone';

/** The browser options of each viewport (the phone ones are the phone drawer spec's). */
export const VIEWPORTS = {
  desktop: { viewport: { width: 1280, height: 900 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
} as const;

/** The Setup menu of the viewport: the desktop sidebar, or the phone's app home. */
export function setupMenu(page: Page, kind: Viewport): Locator {
  return kind === 'desktop' ? desktopSidebar(page) : phoneMenu(page);
}

/**
 * Open the command palette from the search button the viewport draws: the
 * sidebar's 「Search…」 on a desktop, the bottom bar's on a phone.
 */
export async function openPalette(page: Page, kind: Viewport): Promise<void> {
  if (kind === 'desktop') await page.getByTestId('action:command-palette:open').click();
  else await page.getByTestId('phone-app-nav-search').tap();
  await expect(palette(page)).toBeVisible();
}

/** Type `query` into the open palette. */
export async function searchPalette(page: Page, query: string): Promise<void> {
  const input = palette(page).locator('input');
  await input.fill(query);
  await expect(input).toHaveValue(query);
}

/**
 * Open Setup as `role` at the viewport, in a context of its own. The admin is
 * the session the config hands every spec (`use.storageState`, written by
 * `global-setup.ts`); a context the `browser` fixture makes does not inherit
 * it, so it is named.
 */
async function openSetupAs(kind: Viewport, role: RoleName, browser: Browser, request: APIRequestContext): Promise<Page> {
  const storageState =
    role === 'admin'
      ? test.info().project.use.storageState
      : role === 'auditor'
        ? (await signInAuditor(request)).storageState
        : (await signInMember(request, DEPARTMENT_ADMIN_PERMISSION_SET)).storageState;
  expect(storageState, `a session for the ${role}`).toBeTruthy();
  const context = await browser.newContext({ ...VIEWPORTS[kind], storageState });
  const page = await context.newPage();
  await page.goto(SETUP);
  return page;
}

/**
 * The cases, for every role, at one viewport. Each viewport's spec file calls
 * it once, so the desktop and phone runs drive the same assertions.
 */
export function defineSetupNavSuite(kind: Viewport): void {
  for (const role of Object.keys(ROLES) as RoleName[]) {
    const expected = ROLES[role];

    test.describe(`Setup navigation, ${role}, ${kind}`, () => {
      test('shows the groups and entries its gates allow, and none they withhold', async ({ browser, request }) => {
        const page = await openSetupAs(kind, role, browser, request);
        await expectRoleMenu(setupMenu(page, kind), expected);
        await page.context().close();
      });

      test('a page that left the menu opens from its list, for a role that may open it', async ({ browser, request }) => {
        test.slow(); // Three lists and the pages they open, each a full load.
        await installStaffedQueue(request);
        const page = await openSetupAs(kind, role, browser, request);
        await menuDrawn(setupMenu(page, kind), expected.groups[0]);
        for (const { list, button, opens, roles } of LIST_BUTTONS) {
          await page.goto(list);
          const named = page.getByRole(kind === 'desktop' ? 'button' : 'menuitem', { name: button, exact: true });
          if (!roles.includes(role)) {
            // The list has answered this role, so its toolbar is the final one.
            await expect(page.getByText(/^(?:No queues yet|You don.t have permission to view these records\.)/)).toBeVisible();
            if (kind === 'phone') {
              await listMenu(page).tap();
              await expect(page.getByRole('menuitem').first()).toBeVisible();
            }
            await expect(named, `${button} is not offered to the ${role}`).toHaveCount(0);
            continue;
          }
          if (kind === 'phone') await listMenu(page).tap();
          await named.click();
          await expect(page).toHaveURL(opens);
          if (button === 'All Members') {
            await expect(page.getByText(DECLARED_QUEUE.label, { exact: true }).first()).toBeVisible();
          }
        }
        await page.context().close();
      });

      test('a group it closes stays closed after a reload, and one it opens stays open', async ({ browser, request }) => {
        const page = await openSetupAs(kind, role, browser, request);
        const menu = setupMenu(page, kind);
        await menuDrawn(menu, expected.groups[0]);
        // Audit & Data opens by default (as the other day-to-day groups) and holds
        // no role's landing page; Company Settings starts closed.
        const opened = groupButton(menu, 'Audit & Data');
        const closed = groupButton(menu, 'Company Settings');
        await expect(opened).toHaveAttribute('aria-expanded', 'true');
        await expect(closed).toHaveAttribute('aria-expanded', 'false');

        await opened.click();
        await closed.click();
        await expect(opened).toHaveAttribute('aria-expanded', 'false');
        await expect(closed).toHaveAttribute('aria-expanded', 'true');

        await page.reload();
        await menuDrawn(menu, expected.groups[0]);
        await expect(opened).toHaveAttribute('aria-expanded', 'false');
        await expect(closed).toHaveAttribute('aria-expanded', 'true');
        await page.context().close();
      });

      test('the command palette finds a renamed entry by its old name', async ({ browser, request }) => {
        const page = await openSetupAs(kind, role, browser, request);
        await menuDrawn(setupMenu(page, kind), expected.groups[0]);
        for (const search of OLD_NAME_SEARCHES) {
          await openPalette(page, kind);
          await searchPalette(page, search.query);
          const row = paletteEntry(page, search.finds);
          await expect(row).toHaveCount(1);
          await expect(row.getByTestId('palette-nav-entry-path')).toHaveText(`${search.group} › ${search.finds}`);
          await expect(row.getByTestId('palette-nav-entry-keyword')).toContainText(search.query);
          await row.click();
          await expect(page).toHaveURL(/\/settings\/localization(?:[?#]|$)/);
        }

        // An old name whose entry is gated on manage_platform_settings: found by
        // the administrator only. From Setup's root again: a phone draws its
        // bottom bar's search button there, not on a settings page.
        await page.goto(SETUP);
        await menuDrawn(setupMenu(page, kind), expected.groups[0]);
        await openPalette(page, kind);
        await searchPalette(page, OLD_NAME_SEARCHES[0].query);
        await expect(paletteEntry(page, OLD_NAME_SEARCHES[0].finds)).toHaveCount(1);
        await searchPalette(page, ADMIN_ONLY_OLD_NAME.query);
        // The rows have followed the new query before the answer is read.
        await expect(paletteEntry(page, OLD_NAME_SEARCHES[0].finds)).toHaveCount(0);
        await expect(paletteEntry(page, ADMIN_ONLY_OLD_NAME.finds)).toHaveCount(role === 'admin' ? 1 : 0);
        await page.context().close();
      });
    });
  }
}
