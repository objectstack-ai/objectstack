// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#37909, ruling P3, parameter 6] A validation rule message's holes, on a
 * write a `runAs: 'system'` flow makes for a person, show what THAT person
 * may read — not what the elevated write may.
 *
 * The flow's data nodes write under `{ isSystem: true, userId: <trigger user>,
 * tenantId }` (`resolveRunDataContext`), and a refused write's sentence is
 * handed back to that person as the run's `innerRefusal.message`
 * (`refusalCarriedBy`). The security contract answers a system context with
 * every field, so a hole over a field the person cannot read would have shown
 * its value to them. The engine asks the field security for the person
 * instead (`engine-rule-message-rendering.ts`, "Whose read"), resolving their
 * grants through `resolveUserAuthzGrants` since the run's context carries
 * none.
 *
 * Directions decided before running:
 *  - a system flow started by a member who cannot read `margin`: the margin
 *    hole renders empty in `innerRefusal.message`, the other holes fill (was:
 *    the margin's value);
 *  - CONTROL, the member's own request making the same write: the same sentence;
 *  - CONTROL, a user-less system write: the margin shows — the only reader
 *    of that sentence is the server log.
 *
 * The real stack: ObjectKernel, ObjectQLPlugin, driver-sql on better-sqlite3
 * `:memory:`, the identity objects and the real SecurityPlugin, plus the real
 * AutomationEngine and its CRUD nodes.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, resolveUserAuthzGrants, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { createIdentityObjectsPlugin } from '@objectstack/plugin-auth';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { AutomationServicePlugin } from './plugin.js';
import type { AutomationEngine } from './engine.js';

const SYS = { isSystem: true } as const;

const MESSAGE = 'Amount {{ record.amount }} is below the margin {{ record.margin }} on {{ record.name }}.';

const deal = {
  name: 'rmr_deal',
  label: 'Deal',
  sharingModel: 'public_read_write',
  fields: {
    name: { name: 'name', label: 'Name', type: 'text' },
    amount: { name: 'amount', label: 'Amount', type: 'number' },
    margin: { name: 'margin', label: 'Margin', type: 'number' },
  },
  validations: [{ type: 'script', name: 'amount_not_negative', message: MESSAGE, condition: 'record.amount < 0', fields: ['amount'] }],
};

/** The deployment's member profile: deals, with the margin withheld. */
const memberProfile = PermissionSetSchema.parse({
  name: 'rmr_member', label: 'Rule message reader: member profile',
  objects: { rmr_deal: { allowRead: true, allowCreate: true, allowEdit: true } },
  fields: { 'rmr_deal.margin': { readable: false, editable: false } },
});

/** start → update_record(rmr_deal, amount = -1) → end. */
const repriceFlow = (runAs: 'system' | 'user', id: string) => ({
  name: `rmr_reprice_${runAs}`, label: `rmr_reprice_${runAs}`, type: 'autolaunched', runAs,
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'write', type: 'update_record', label: 'Write', config: { objectName: 'rmr_deal', filter: { id }, fields: { amount: -1 } } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'write' }, { id: 'e2', source: 'write', target: 'end' }],
});

describe('a rule message on a system flow\'s write shows what the person who started it may read', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let automation: AutomationEngine;
  let orgA = '';
  const DEAL = 'deal_1';

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'fatal' } });
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await kernel.use({
      name: 'test.driver.sqlite', type: 'standard', version: '1.0.0',
      async init(ctx: PluginContext) { ctx.registerService('driver.default', driver); },
    });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin({ suspendedRunStore: 'memory' }));
    await kernel.use(createIdentityObjectsPlugin());
    await kernel.use(new SecurityPlugin({
      defaultPermissionSets: [...securityDefaultPermissionSets, memberProfile],
      fallbackPermissionSet: 'rmr_member',
    }));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();

    ql = kernel.getService<ObjectQL>('objectql');
    automation = kernel.getService<AutomationEngine>('automation');
    ql.registry.registerObject(deal as any, 'rule-message-reader-test', 'rule-message-reader-test');
    await ql.syncSchemas();
    for (const runAs of ['system', 'user'] as const) automation.registerFlow(`rmr_reprice_${runAs}`, repriceFlow(runAs, DEAL) as never);

    const orgs = await ql.find('sys_organization', { context: SYS });
    orgA = String(orgs[0].id);
    await ql.insert('sys_user', { id: 'usr_rep', name: 'Rep', email: 'rep@example.test' }, { context: SYS });
    await ql.insert('sys_member', { id: 'mem_rep', user_id: 'usr_rep', organization_id: orgA, role: 'member' }, { context: SYS });
    await ql.insert('rmr_deal', { id: DEAL, name: 'Acme', amount: 100, margin: 30 }, { context: { ...SYS, tenantId: orgA } });
  }, 30_000);

  afterAll(async () => {
    try { await kernel?.shutdown(); } catch { /* noop */ }
  });

  const refusal = async (write: () => Promise<unknown>): Promise<string> => {
    try {
      await write();
    } catch (e: any) {
      return String(e?.message);
    }
    throw new Error('expected the write to be refused');
  };

  it('⭐ LIT — runAs: \'system\' started by a member who cannot read the margin: the margin hole is empty in innerRefusal', async () => {
    const res = await automation.execute('rmr_reprice_system', { userId: 'usr_rep', tenantId: orgA });
    expect(res.success).toBe(false);
    expect(res.innerRefusal).toEqual({
      code: 'VALIDATION_FAILED',
      message: 'Amount -1 is below the margin  on Acme.',
    });
  });

  it('⭐ LIT — runAs: \'user\', the same member: the same sentence', async () => {
    const res = await automation.execute('rmr_reprice_user', { userId: 'usr_rep', tenantId: orgA });
    expect(res.success).toBe(false);
    expect(res.innerRefusal?.message).toBe('Amount -1 is below the margin  on Acme.');
  });

  it('⭐ LIT — CONTROL: the member\'s own request making the same write reads the same sentence', async () => {
    const g = await resolveUserAuthzGrants(ql, 'usr_rep', { tenantId: orgA, bypassGrantsCache: true });
    const context = { userId: 'usr_rep', tenantId: orgA, isSystem: false, positions: g.positions, permissions: g.permissions, org_user_ids: g.org_user_ids };
    expect(await refusal(() => ql.update('rmr_deal', { amount: -1 }, { where: { id: DEAL }, context } as any)))
      .toBe('Amount -1 is below the margin  on Acme.');
  });

  it('⭐ LIT — CONTROL: a user-less system write keeps the system\'s answer: the margin shows', async () => {
    expect(await refusal(() => ql.update('rmr_deal', { amount: -1 }, { where: { id: DEAL }, context: { ...SYS, tenantId: orgA } } as any)))
      .toBe('Amount -1 is below the margin 30 on Acme.');
  });
});
