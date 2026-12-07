// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #39903: the account app's Mobile App entry is withdrawn until the ObjectOS
// mobile app is published. The Console keeps `account:mobile_app` registered
// (pinned in app-shell's `MobileAppPage.test.tsx`), so re-adding the entry is
// one nav item after Profile plus its label in each pack. This pins that the
// entry and its labels are gone from every place navigation is drawn from:
// the sidebar tree, the account menu group, and the translation packs.
import { describe, it, expect } from 'vitest';
import { AppSchema } from '@objectstack/spec/ui';

import { ACCOUNT_APP } from './account.app.js';
import { en } from './translations/en.js';
import { zhCN } from './translations/zh-CN.js';

type NavItem = { id?: string; componentRef?: string; children?: NavItem[] };

function allItems(items: NavItem[] | undefined, out: NavItem[] = []): NavItem[] {
  for (const item of items ?? []) {
    out.push(item);
    allItems(item.children, out);
  }
  return out;
}

describe("the account app's withdrawn Mobile App entry", () => {
  it('no nav item, at any depth, names it or opens `account:mobile_app`', () => {
    const items = allItems(ACCOUNT_APP.navigation as NavItem[]);
    expect(items.map((item) => item.id)).not.toContain('nav_account_mobile_app');
    expect(items.filter((item) => item.componentRef === 'account:mobile_app')).toEqual([]);
  });

  it('Profile is followed by Preferences (#39902), then directly by the Inbox group', () => {
    const ids = (ACCOUNT_APP.navigation as NavItem[]).map((item) => item.id);
    const profile = ids.indexOf('nav_account_profile');
    expect(profile, 'the account app lost its Profile entry').toBeGreaterThanOrEqual(0);
    expect(ids[profile + 1]).toBe('nav_account_preferences');
    expect(ids[profile + 2]).toBe('grp_account_inbox');
  });

  it('its label left the packs with it', () => {
    expect(JSON.stringify(en)).not.toContain('nav_account_mobile_app');
    expect(JSON.stringify(zhCN)).not.toContain('nav_account_mobile_app');
  });

  it('CONTROL: the app without the entry still parses as an App', () => {
    expect(AppSchema.safeParse(ACCOUNT_APP).success).toBe(true);
  });
});
