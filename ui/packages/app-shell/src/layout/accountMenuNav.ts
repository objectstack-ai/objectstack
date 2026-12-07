// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The account menu's metadata rows (objectstack#39901): the Account app
 * declares the group `grp_account_menu`, and the menu draws it, so a package
 * adds a row through the ordinary `navigationContributions` path and no new
 * menu extension point exists (ruling 6937513776 on objectstack#34591).
 *
 * The group's reserved ids are the contract between the declaration
 * (`ACCOUNT_APP` in `@objectstack/platform-objects`) and this shell:
 *
 *  - `grp_account_menu_organization`: the organization section, first in the
 *    menu. The built-in rows yield on a cloud-managed environment (their
 *    `visible` reads `features.cloudManaged`), and wherever a host contributes
 *    a row of its own into this sub-group ({@link hostOwnsOrganizationSection},
 *    objectstack#40089): the cloud control plane is no cloud-managed runtime,
 *    yet it contributes its own My Organizations there. The menu's built-in
 *    organization switcher yields on the same two conditions.
 *  - `grp_account_menu_admin`: the administration section (Setup), after the
 *    preferences.
 *  - every other child of `grp_account_menu` — its own leaves, a row a package
 *    contributes into the group itself, the leaves of any other sub-group —
 *    is the account section, in served order.
 *
 * Connect an AI Assistant stays in `grp_account_ai_assistant`, where
 * `@objectstack/mcp` contributes it for the Account app's sidebar too; the
 * menu draws that group's rows after the account section.
 *
 * `grp_account_menu` is the menu's, never the Account app sidebar's: the
 * sidebar drops it by this id ({@link withoutAccountMenuGroup}).
 *
 * @module
 */

import type { NavigationItem } from '@object-ui/types';

/** The Account app's menu group. */
export const ACCOUNT_MENU_GROUP_ID = 'grp_account_menu';
/** The organization section inside {@link ACCOUNT_MENU_GROUP_ID}. */
export const ACCOUNT_MENU_ORGANIZATION_GROUP_ID = 'grp_account_menu_organization';
/** The administration section inside {@link ACCOUNT_MENU_GROUP_ID}. */
export const ACCOUNT_MENU_ADMIN_GROUP_ID = 'grp_account_menu_admin';
/** The Account app's AI Assistant group, which the menu draws after the account section. */
export const ACCOUNT_AI_ASSISTANT_GROUP_ID = 'grp_account_ai_assistant';
/**
 * The organization rows the Account app itself declares in
 * {@link ACCOUNT_MENU_ORGANIZATION_GROUP_ID}. Any other row there is a host's.
 */
export const BUILT_IN_ORGANIZATION_ROW_IDS: ReadonlySet<string> = new Set([
  'nav_account_menu_organizations',
  'nav_account_menu_create_organization',
]);

/** The menu's metadata rows, by section, each a list of leaf entries. */
export interface AccountMenuSections {
  organization: NavigationItem[];
  account: NavigationItem[];
  assistant: NavigationItem[];
  admin: NavigationItem[];
}

const NO_ROWS: AccountMenuSections = Object.freeze({
  organization: [],
  account: [],
  assistant: [],
  admin: [],
}) as AccountMenuSections;

/** A group's leaves at every depth, in order; separators are no rows. */
function leaves(items: readonly NavigationItem[] | undefined): NavigationItem[] {
  const out: NavigationItem[] = [];
  for (const item of items ?? []) {
    if (!item || item.type === 'separator') continue;
    if (item.type === 'group') out.push(...leaves(item.children));
    else out.push(item);
  }
  return out;
}

/**
 * The menu's rows, read from the Account app's navigation as served and
 * already gated for this member: the top-level `grp_account_menu`, split into
 * its sections, and the leaves of the top-level `grp_account_ai_assistant`.
 */
export function accountMenuSections(navigation: readonly NavigationItem[] | null | undefined): AccountMenuSections {
  if (!Array.isArray(navigation) || navigation.length === 0) return NO_ROWS;
  const menu = navigation.find((item) => item?.type === 'group' && item.id === ACCOUNT_MENU_GROUP_ID);
  const assistant = navigation.find((item) => item?.type === 'group' && item.id === ACCOUNT_AI_ASSISTANT_GROUP_ID);
  const sections: AccountMenuSections = { organization: [], account: [], assistant: leaves(assistant?.children), admin: [] };
  for (const child of menu?.children ?? []) {
    if (child?.type === 'group' && child.id === ACCOUNT_MENU_ORGANIZATION_GROUP_ID) {
      sections.organization.push(...leaves(child.children));
    } else if (child?.type === 'group' && child.id === ACCOUNT_MENU_ADMIN_GROUP_ID) {
      sections.admin.push(...leaves(child.children));
    } else {
      sections.account.push(...leaves([child]));
    }
  }
  return sections;
}

/** Does a group's subtree hold a leaf the Account app does not declare (a host's row)? */
function holdsHostRow(items: readonly NavigationItem[] | undefined): boolean {
  return leaves(items).some((item) => typeof item.id === 'string' && !BUILT_IN_ORGANIZATION_ROW_IDS.has(item.id));
}

/** `items` without the built-in organization rows, at every group depth. */
function withoutBuiltInOrganizationRows(items: readonly NavigationItem[]): NavigationItem[] {
  return items
    .filter((item) => !(item && item.type !== 'group' && BUILT_IN_ORGANIZATION_ROW_IDS.has(item.id as string)))
    .map((item) =>
      item?.type === 'group' && Array.isArray(item.children)
        ? ({ ...item, children: withoutBuiltInOrganizationRows(item.children) } as NavigationItem)
        : item,
    );
}

/** The served organization sub-group of the top-level `grp_account_menu`, if any. */
function servedOrganizationGroup(navigation: readonly NavigationItem[]): NavigationItem | undefined {
  const menu = navigation.find((item) => item?.type === 'group' && item.id === ACCOUNT_MENU_GROUP_ID);
  return menu?.children?.find((item) => item?.type === 'group' && item.id === ACCOUNT_MENU_ORGANIZATION_GROUP_ID);
}

/**
 * Does a host own the menu's organization section (objectstack#40089)? True
 * when the served `grp_account_menu_organization` holds a row the Account app
 * does not declare. Then the built-in organization rows
 * ({@link withHostOrganizationRows}) and the menu's built-in organization
 * switcher yield to the host's rows. Read on the navigation as served, before
 * any member gate.
 */
export function hostOwnsOrganizationSection(navigation: readonly NavigationItem[] | null | undefined): boolean {
  if (!Array.isArray(navigation)) return false;
  return holdsHostRow(servedOrganizationGroup(navigation)?.children);
}

/**
 * The Account app's navigation as served, where a host's organization rows
 * replace the built-in ones (objectstack#40089): when the top-level
 * `grp_account_menu`'s `grp_account_menu_organization` holds a row the
 * Account app does not declare, the built-in My Organizations and Create
 * Organization rows are dropped from it, so the section draws the host's rows
 * only. With no host row the same list comes back, unchanged.
 *
 * Read on the navigation AS SERVED, before any member gate: a host row that
 * is declared but not drawn for this member (its `visible` false, or its data
 * read still pending) still replaces the built-in rows, so they neither show
 * for a member the host chose to show nothing nor appear and then vanish when
 * the host row's read answers.
 */
export function withHostOrganizationRows(navigation: NavigationItem[]): NavigationItem[];
export function withHostOrganizationRows(navigation: NavigationItem[] | undefined): NavigationItem[] | undefined;
export function withHostOrganizationRows(navigation: NavigationItem[] | undefined): NavigationItem[] | undefined {
  if (!Array.isArray(navigation) || !hostOwnsOrganizationSection(navigation)) return navigation;
  const menuAt = navigation.findIndex((item) => item?.type === 'group' && item.id === ACCOUNT_MENU_GROUP_ID);
  const menu = navigation[menuAt]!;
  const children = menu.children!;
  const organizationAt = children.findIndex(
    (item) => item?.type === 'group' && item.id === ACCOUNT_MENU_ORGANIZATION_GROUP_ID,
  );
  const organization = children[organizationAt]!;
  const nextChildren = [...children];
  nextChildren[organizationAt] = {
    ...organization,
    children: withoutBuiltInOrganizationRows(organization.children ?? []),
  } as NavigationItem;
  const next = [...navigation];
  next[menuAt] = { ...menu, children: nextChildren } as NavigationItem;
  return next;
}

/**
 * `navigation` without the top-level `grp_account_menu`: the Account app's
 * sidebar does not repeat the menu's rows. The same list back when there is
 * nothing to drop.
 */
export function withoutAccountMenuGroup<T extends { id?: unknown; type?: unknown }>(navigation: T[]): T[];
export function withoutAccountMenuGroup<T extends { id?: unknown; type?: unknown }>(navigation: T[] | undefined): T[] | undefined;
export function withoutAccountMenuGroup<T extends { id?: unknown; type?: unknown }>(navigation: T[] | undefined): T[] | undefined {
  if (!Array.isArray(navigation)) return navigation;
  const kept = navigation.filter((item) => !(item?.type === 'group' && item.id === ACCOUNT_MENU_GROUP_ID));
  return kept.length === navigation.length ? navigation : kept;
}
