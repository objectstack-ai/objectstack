// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A permission set that marks an app `default_on` in `tabPermissions` declares
// it its holders' first-landing app (the maintainer's ruling on #39408 item 2,
// option D). The merge of the caller's held sets is where that declaration either
// reaches the console or is erased: the tab rank used to put `visible` above
// `default_on`, so a baseline set that merely showed the app overwrote the
// position set's declaration and the landing resolvers never saw it.
//
// These cases drive the real resolver (`resolveAuthzContext`, whose
// `foldCatalogSetBodies` produces `ExecutionContext.tabPermissions`) over held
// sets that disagree about one app, in both holding orders, and read the merged
// value back.

import { describe, it, expect } from 'vitest';
import { resolveAuthzContext } from './resolve-authz-context.js';
import { bindCatalogFromTables } from './__tests__/security-catalog.testkit.js';

function makeQl(tables: Record<string, any[]>) {
  return bindCatalogFromTables({
    async find(object: string, opts: any) {
      const rows = tables[object] ?? [];
      const where = opts?.where ?? {};
      const hit = rows.filter((r) =>
        Object.entries(where).every(([k, v]) => {
          if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
          if (v && typeof v === 'object' && '$in' in (v as any)) return (v as any).$in.includes(r[k]);
          if (v === null) return (r[k] ?? null) === null;
          return r[k] === v;
        }),
      );
      return typeof opts?.limit === 'number' ? hit.slice(0, opts.limit) : hit;
    },
  }, tables);
}

const session = (userId: string) =>
  async () => ({ user: { id: userId }, session: { activeOrganizationId: 'o1' } });

/** One member holding two sets, `first` granted before `second`. */
async function mergedTabs(
  first: Record<string, string>,
  second: Record<string, string>,
): Promise<Record<string, string> | undefined> {
  const ql = makeQl({
    sys_user: [{ id: 'u1' }],
    sys_member: [{ user_id: 'u1', role: 'member', organization_id: 'o1' }],
    sys_user_position: [],
    sys_user_permission_set: [
      { user_id: 'u1', permission_set_id: 'ps_a', permission_set: 'set_a', organization_id: 'o1' },
      { user_id: 'u1', permission_set_id: 'ps_b', permission_set: 'set_b', organization_id: 'o1' },
    ],
    sys_permission_set: [
      { id: 'ps_a', name: 'set_a', tab_permissions: first },
      { id: 'ps_b', name: 'set_b', tab_permissions: second },
    ],
  });
  const ctx = await resolveAuthzContext({
    userAuthGates: undefined,
    apiKeyLifecycle: undefined,
    ql,
    headers: new Headers(),
    getSession: session('u1'),
  });
  return ctx.tabPermissions as Record<string, string> | undefined;
}

describe('resolveAuthzContext — a held default_on survives the merge', () => {
  it('default_on outranks visible, whichever set is held first', async () => {
    expect((await mergedTabs({ work: 'visible' }, { work: 'default_on' }))?.work).toBe('default_on');
    expect((await mergedTabs({ work: 'default_on' }, { work: 'visible' }))?.work).toBe('default_on');
  });

  it('default_on outranks default_off and hidden', async () => {
    expect((await mergedTabs({ work: 'default_off' }, { work: 'default_on' }))?.work).toBe('default_on');
    expect((await mergedTabs({ work: 'default_on' }, { work: 'hidden' }))?.work).toBe('default_on');
  });

  it('the rest of the order is unchanged: visible over default_off over hidden', async () => {
    expect((await mergedTabs({ work: 'default_off' }, { work: 'visible' }))?.work).toBe('visible');
    expect((await mergedTabs({ work: 'hidden' }, { work: 'default_off' }))?.work).toBe('default_off');
    expect((await mergedTabs({ work: 'hidden' }, { work: 'visible' }))?.work).toBe('visible');
  });

  it('a set that names other apps leaves this one alone', async () => {
    const tabs = await mergedTabs({ demo: 'visible' }, { work: 'default_on' });
    expect(tabs).toEqual({ demo: 'visible', work: 'default_on' });
  });
});
