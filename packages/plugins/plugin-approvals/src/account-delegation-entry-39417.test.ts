// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #39417 — the member's own Out of Office entry (ruling 7406107455, letter A,
// card 2: "a 'mine' list view; an entry in the personal area […], gated on the
// object").
//
// Every member reads, creates and edits their own `sys_approval_delegation`
// rows (`member_default`, `sys_approval_delegation_self`; pinned at the HTTP
// door in `packages/qa/dogfood/test/approval-delegation-own-rows.dogfood.test.ts`).
// This file pins how they reach them:
//
//   1. the plugin contributes one entry into the Account app's Inbox group,
//      gated on the object, opening the caller-scoped `mine` view;
//   2. merged the way `/api/v1/meta/app` serves the app, the entry lands in
//      `grp_account_inbox`, after the group's own entries;
//   3. `mine` filters on the delegator being the caller, and is declared AFTER
//      the unscoped `active` view, so an entry naming no view (a breadcrumb,
//      an object link) still opens the tenant-wide grid;
//   4. Setup's entry names `active` explicitly, so the administrator's grid and
//      the member's list are two different pages (objectstack#39886: no page
//      reachable from two menus).

import { describe, it, expect } from 'vitest';
import { NavigationContributionSchema } from '@objectstack/spec/ui';
import { ACCOUNT_APP } from '@objectstack/platform-objects/apps';
import { ObjectQL } from '@objectstack/objectql';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';

const OBJ = 'sys_approval_delegation';
const ENTRY = 'nav_account_approval_delegations';

/** The plugin's one manifest, as `init` registers it. */
async function registeredManifest(): Promise<any> {
  const registered: any[] = [];
  const ctx: any = {
    getService: (name: string) => (name === 'manifest' ? { register: (m: any) => registered.push(m) } : undefined),
    logger: { info: () => {}, warn: () => {} },
  };
  await new ApprovalsServicePlugin({ disableService: true }).init(ctx);
  expect(registered).toHaveLength(1);
  return registered[0];
}

const isCallerScoped = (view: unknown): boolean => JSON.stringify(view ?? {}).includes('{current_user_id}');
const listViews = (SysApprovalDelegation as any).listViews as Record<string, any>;

describe('#39417 — the Account app carries the member\'s Out of Office entry', () => {
  it('contributes one object entry into grp_account_inbox, gated on the object, opening mine', async () => {
    const manifest = await registeredManifest();
    const account = (manifest.navigationContributions as any[]).filter((c) => c.app === 'account');
    expect(account).toHaveLength(1);
    expect(account[0]).toMatchObject({ app: 'account', group: 'grp_account_inbox' });
    expect(account[0].items).toEqual([
      expect.objectContaining({
        id: ENTRY,
        type: 'object',
        objectName: OBJ,
        viewName: 'mine',
        requiresObject: OBJ,
      }),
    ]);

    // The keys survive the contribution schema rather than being stripped.
    const parsed = NavigationContributionSchema.safeParse(account[0]);
    expect(parsed.error?.issues ?? []).toEqual([]);
    expect(parsed.data?.items[0]).toMatchObject({ viewName: 'mine', requiresObject: OBJ });
  });

  it('merged into the Account app, the entry sits in the Inbox group after the group\'s own entries', async () => {
    const engine = new ObjectQL();
    engine.registerApp({
      id: 'com.objectstack.account',
      namespace: 'account',
      version: '0.0.0',
      type: 'plugin',
      scope: 'system',
      name: 'Account',
      apps: [ACCOUNT_APP],
    } as any);
    engine.registerApp(await registeredManifest());

    const merged = engine.registry.getApp('account') as { navigation?: any[] } | undefined;
    const inbox = merged?.navigation?.find((n) => n.id === 'grp_account_inbox');
    expect(inbox, 'the Account app declares grp_account_inbox').toBeDefined();
    const ids = (inbox.children as any[]).map((c) => c.id);
    // Non-vacuity: the group's own entries are there, and the contribution follows them.
    const own = (ACCOUNT_APP.navigation as any[]).find((n) => n.id === 'grp_account_inbox').children.map((c: any) => c.id);
    expect(own.length).toBeGreaterThan(0);
    expect(ids).toEqual([...own, ENTRY]);
    expect(inbox.children.at(-1)).toMatchObject({ objectName: OBJ, viewName: 'mine' });
  });
});

describe('#39417 — the mine view and the Setup entry are two different pages', () => {
  it('mine is the caller\'s own rows: delegator_id equals the caller', () => {
    expect(listViews.mine).toBeDefined();
    expect(listViews.mine.filter).toEqual([{ field: 'delegator_id', operator: 'equals', value: '{current_user_id}' }]);
    expect(listViews.mine.data).toEqual({ provider: 'object', object: OBJ });
  });

  it('the first declared view is the unscoped active grid, and mine comes after it', () => {
    const names = Object.keys(listViews);
    expect(names[0]).toBe('active');
    expect(isCallerScoped(listViews.active)).toBe(false);
    expect(names.indexOf('mine')).toBeGreaterThan(0);
    // Non-vacuity: the object really declares a caller-scoped view, so the
    // order and the named views are what decide each landing page.
    expect(isCallerScoped(listViews.mine)).toBe(true);
  });

  it('Setup\'s Approval Delegations entry names active, and the Account entry names mine', async () => {
    const manifest = await registeredManifest();
    const items = (manifest.navigationContributions as any[]).flatMap((c) =>
      (c.items as any[]).map((i) => ({ app: c.app, ...i })),
    );
    const delegationEntries = items.filter((i) => i.objectName === OBJ);
    expect(delegationEntries.map((i) => [i.app, i.id, i.viewName])).toEqual([
      ['setup', 'nav_approval_delegations', 'active'],
      ['account', ENTRY, 'mine'],
    ]);
    expect(isCallerScoped(listViews[delegationEntries[0].viewName])).toBe(false);
    expect(isCallerScoped(listViews[delegationEntries[1].viewName])).toBe(true);
  });
});
