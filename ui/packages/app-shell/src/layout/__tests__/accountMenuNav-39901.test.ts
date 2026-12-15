/**
 * objectstack#39901 — the account menu's sections, read from the Account app's
 * served navigation: the reserved sub-groups of `grp_account_menu`, every
 * other child as the account section, and `grp_account_ai_assistant`'s rows.
 * And the sidebar's half: the Account app's sidebar drops `grp_account_menu`.
 */
import { describe, it, expect } from 'vitest';
import type { NavigationItem } from '@object-ui/types';
import { accountMenuSections, withoutAccountMenuGroup } from '../accountMenuNav.js';

const leaf = (id: string): NavigationItem => ({ id, type: 'url', label: id, url: `/${id}` }) as NavigationItem;
const group = (id: string, children: NavigationItem[]): NavigationItem =>
  ({ id, type: 'group', label: id, children }) as NavigationItem;

/** The Account app's navigation as the platform declares it (abridged). */
const declared = (extra: { organization?: NavigationItem[]; menu?: NavigationItem[] } = {}): NavigationItem[] => [
  leaf('nav_account_profile'),
  group('grp_account_ai_assistant', [leaf('nav_connect_agent')]),
  group('grp_account_menu', [
    group('grp_account_menu_organization', [
      leaf('nav_account_menu_organizations'),
      leaf('nav_account_menu_create_organization'),
      ...(extra.organization ?? []),
    ]),
    leaf('nav_account_menu_settings'),
    group('grp_account_menu_admin', [leaf('nav_account_menu_setup')]),
    ...(extra.menu ?? []),
  ]),
];

const ids = (items: NavigationItem[]) => items.map((item) => item.id);

describe('accountMenuSections (objectstack#39901)', () => {
  it('splits the declared group into its organization, account and admin sections', () => {
    const sections = accountMenuSections(declared());
    expect(ids(sections.organization)).toEqual(['nav_account_menu_organizations', 'nav_account_menu_create_organization']);
    expect(ids(sections.account)).toEqual(['nav_account_menu_settings']);
    expect(ids(sections.assistant)).toEqual(['nav_connect_agent']);
    expect(ids(sections.admin)).toEqual(['nav_account_menu_setup']);
  });

  it("a package's row contributed into grp_account_menu itself joins the account section, after the group's own", () => {
    const sections = accountMenuSections(declared({ menu: [leaf('nav_third_party')] }));
    expect(ids(sections.account)).toEqual(['nav_account_menu_settings', 'nav_third_party']);
  });

  it('a row contributed into the organization sub-group joins the organization section (the cloud path)', () => {
    const sections = accountMenuSections(declared({ organization: [leaf('nav_cloud_organizations')] }));
    expect(ids(sections.organization)).toContain('nav_cloud_organizations');
  });

  // objectstack#41305 — a host's per-kind page groups are declarations the
  // legacy organization addresses read, not menu rows.
  it('draws no row of the organization page groups, at any depth below them; only a direct child of the section is one', () => {
    const sections = accountMenuSections(
      declared({
        organization: [
          leaf('nav_cloud_organizations'),
          group('grp_account_menu_organization_members', [leaf('nav_cloud_members')]),
          group('grp_account_menu_organization_invitations', [group('grp_inner', [leaf('nav_cloud_invitations')])]),
          group('grp_account_menu_organization_settings', [leaf('nav_cloud_settings')]),
          group('grp_other', [leaf('nav_other'), group('grp_account_menu_organization_settings', [leaf('nav_nested')])]),
        ],
      }),
    );
    expect(ids(sections.organization)).toEqual([
      'nav_account_menu_organizations',
      'nav_account_menu_create_organization',
      'nav_cloud_organizations',
      'nav_other',
      'nav_nested',
    ]);
  });

  it('a contributed sub-group is flattened into the account section; separators are no rows', () => {
    const sections = accountMenuSections(
      declared({ menu: [group('grp_extra', [leaf('nav_a'), { id: 'sep', type: 'separator' } as NavigationItem, leaf('nav_b')])] }),
    );
    expect(ids(sections.account)).toEqual(['nav_account_menu_settings', 'nav_a', 'nav_b']);
  });

  it('reads nothing when the navigation carries no menu group', () => {
    const sections = accountMenuSections([leaf('nav_account_profile')]);
    expect(sections).toEqual({ organization: [], account: [], assistant: [], admin: [] });
    expect(accountMenuSections(undefined).account).toEqual([]);
  });

  it('only a TOP-LEVEL group counts: an equally named group nested elsewhere is not the menu', () => {
    const sections = accountMenuSections([group('grp_other', [group('grp_account_menu', [leaf('nav_x')])])]);
    expect(sections.account).toEqual([]);
  });
});

describe('withoutAccountMenuGroup (objectstack#39901)', () => {
  it("drops the top-level grp_account_menu and keeps every other entry in order", () => {
    expect(ids(withoutAccountMenuGroup(declared()))).toEqual(['nav_account_profile', 'grp_account_ai_assistant']);
  });

  it('hands the same list back when there is nothing to drop', () => {
    const list = [leaf('a'), leaf('b')];
    expect(withoutAccountMenuGroup(list)).toBe(list);
    expect(withoutAccountMenuGroup(undefined)).toBeUndefined();
  });
});
