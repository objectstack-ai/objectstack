// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The account menu's rows are the Account app's `grp_account_menu`
// (objectstack#39901): the shell (`ui/packages/app-shell/src/layout/accountMenuNav.ts`)
// splits it by the reserved ids pinned here, so a renamed id would empty a
// section of the menu with every gate green.
import { describe, it, expect } from 'vitest';
import { AppSchema } from '@objectstack/spec/ui';

import { ACCOUNT_APP } from './account.app.js';
import { zhCN } from './translations/zh-CN.js';

type NavItem = {
  id?: string;
  type?: string;
  url?: string;
  componentRef?: string;
  visible?: unknown;
  requiredPermissions?: string[];
  children?: NavItem[];
};

const topLevel = (): NavItem[] => (ACCOUNT_APP.navigation ?? []) as NavItem[];
const menu = (): NavItem | undefined => topLevel().find((item) => item.id === 'grp_account_menu');
const child = (id: string): NavItem | undefined => menu()?.children?.find((item) => item.id === id);
const YIELDS_UNDER_CLOUD = 'features.multiOrgEnabled != false && features.cloudManaged != true && features.hostOrganizationMenu != true';

describe("the Account app's account-menu group", () => {
  it('is a top-level group, last, so the app landing never elects it', () => {
    const items = topLevel();
    expect(menu()?.type).toBe('group');
    expect(items[items.length - 1]?.id).toBe('grp_account_menu');
  });

  it('declares its sections in menu order: organization, Account Settings, administration', () => {
    expect(menu()?.children?.map((item) => item.id)).toEqual([
      'grp_account_menu_organization',
      'nav_account_menu_settings',
      'grp_account_menu_admin',
    ]);
  });

  it('gates both built-in organization rows on multi-org and NOT cloud-managed', () => {
    const rows = child('grp_account_menu_organization')?.children ?? [];
    expect(rows.map((row) => [row.id, row.url, row.visible])).toEqual([
      ['nav_account_menu_organizations', '/organizations?manage=1', YIELDS_UNDER_CLOUD],
      ['nav_account_menu_create_organization', '/organizations?create=1', YIELDS_UNDER_CLOUD],
    ]);
  });

  it('opens the profile card from Account Settings, ungated', () => {
    expect(child('nav_account_menu_settings')).toMatchObject({ type: 'component', componentRef: 'account:profile_card' });
    expect(child('nav_account_menu_settings')?.requiredPermissions).toBeUndefined();
  });

  it("gates Setup on the Setup app's entry capability", () => {
    const rows = child('grp_account_menu_admin')?.children ?? [];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'nav_account_menu_setup', url: '/apps/setup', requiredPermissions: ['setup.access'] });
  });

  it('names the organisation 「组织」 in zh-CN (cloud#2939 ruling, letter A)', () => {
    const nav = (zhCN.apps as Record<string, { navigation?: Record<string, { label?: string }> }>).account?.navigation ?? {};
    expect(nav.nav_account_menu_organizations?.label).toBe('我的组织');
    expect(nav.nav_account_menu_create_organization?.label).toBe('创建组织');
    expect(nav.nav_account_menu_settings?.label).toBe('账户设置');
    expect(nav.nav_account_menu_setup?.label).toBe('系统设置');
  });

  it('CONTROL: the app with the group still parses as an App', () => {
    expect(AppSchema.safeParse(ACCOUNT_APP).success).toBe(true);
  });
});
