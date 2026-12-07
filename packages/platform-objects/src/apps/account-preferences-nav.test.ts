// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #39902: the Account app's Preferences page, `account:preferences_card`, is a
// sidebar entry right after Profile, and never an account menu row (the menu's
// Language row opens the same language list as a dialog).
import { describe, it, expect } from 'vitest';
import { AppSchema } from '@objectstack/spec/ui';

import { ACCOUNT_APP } from './account.app.js';
import { en } from './translations/en.js';
import { zhCN } from './translations/zh-CN.js';

type NavItem = { id?: string; type?: string; componentRef?: string; children?: NavItem[] };

const top = ACCOUNT_APP.navigation as NavItem[];

describe("the account app's Preferences entry (#39902)", () => {
  it('is a component entry opening `account:preferences_card`, right after Profile', () => {
    const ids = top.map((item) => item.id);
    expect(ids[ids.indexOf('nav_account_profile') + 1]).toBe('nav_account_preferences');
    expect(top.find((item) => item.id === 'nav_account_preferences')).toMatchObject({
      type: 'component',
      componentRef: 'account:preferences_card',
    });
  });

  it('is not an account menu row', () => {
    const menu = top.find((item) => item.id === 'grp_account_menu');
    expect(JSON.stringify(menu)).not.toContain('preferences');
  });

  it('carries its label in the packs (偏好 in zh-CN)', () => {
    const label = (pack: unknown) =>
      (pack as { apps: { account: { navigation: Record<string, { label: string }> } } }).apps.account.navigation
        .nav_account_preferences?.label;
    expect(label(en)).toBe('Preferences');
    expect(label(zhCN)).toBe('偏好');
  });

  it('CONTROL: the app still parses as an App', () => {
    expect(AppSchema.safeParse(ACCOUNT_APP).success).toBe(true);
  });
});
