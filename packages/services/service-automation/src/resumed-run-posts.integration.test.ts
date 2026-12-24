// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 Addendum] Each time a run goes on, the person's grants are read
 * once, afresh, also where no durable store holds the run while it waits: a set
 * whose assignment has ended brings no record depth, however often the run went
 * on before. The real engine, security plugin and record sharing; a run kept in
 * memory only. The read is a fresh read with the grants cache on, too. The run
 * that waits over a restart is in the dogfood suite (`record-depth-resumed-run.dogfood.test.ts`).
 *
 * A lead reads every deal, by the org-wide read depth of the position's set;
 * without the position a member reads their own.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AUTHZ_GRANTS_CACHE_TTL_ENV, ObjectKernel, resolveUserAuthzGrants, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { createIdentityObjectsPlugin } from '@objectstack/plugin-auth';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { RESUME_AUTHORITY_SERVICE, type AutomationContext, type ResumeSignal } from '@objectstack/spec/contracts';
import { PermissionSetSchema } from '@objectstack/spec/security';
import type { AutomationEngine } from './engine.js';
import { AutomationServicePlugin } from './plugin.js';
import { resolveRunDataContext } from './runtime-identity.js';

const DEAL = 'posts_deal';
const SYS = { isSystem: true } as const;
const PEOPLE = ['ann', 'ben', 'cam', 'dee', 'oli'] as const;
const EVERYONE = [...PEOPLE];

const deal = {
  name: DEAL, label: 'Deal', sharingModel: 'private',
  fields: { name: { name: 'name', label: 'Name', type: 'text' } },
};
const lead = PermissionSetSchema.parse({ name: 'posts_lead', label: 'Lead', objects: { [DEAL]: { allowRead: true, readScope: 'org' } } });
const member = PermissionSetSchema.parse({ name: 'posts_member', label: 'Member', objects: { [DEAL]: { allowRead: true } } });

const HOLD = defineActionDescriptor({ type: 'hold', version: '1.0.0', name: 'Hold', supportsPause: true, resumeAuthority: 'any' });

/** start, then `types` in a line, then end. */
const line = (name: string, types: ReadonlyArray<string | { type: string; config: unknown }>) => {
  const nodes = [
    { id: 'start', type: 'start', label: 'Start' },
    ...types.map((node, i) => ({ id: `n${i}`, label: `n${i}`, ...(typeof node === 'string' ? { type: node } : node) })),
    { id: 'end', type: 'end', label: 'End' },
  ];
  return {
    name, label: name, type: 'autolaunched', runAs: 'user', nodes,
    edges: nodes.slice(1).map((node, i) => ({ id: `e${i}`, source: nodes[i]!.id, target: node.id })),
  };
};

describe('a run held in memory that goes on more than once', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let driver: SqlDriver;
  let automation: AutomationEngine;
  let org = '';
  /** What each `look` read, in order. */
  let seen: string[][] = [];

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'fatal' } });
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await kernel.use({
      name: 'test.driver.sqlite', type: 'standard', version: '1.0.0',
      async init(ctx: PluginContext) { ctx.registerService('driver.default', driver); },
    });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin({ suspendedRunStore: 'memory' }));
    await kernel.use(createIdentityObjectsPlugin());
    await kernel.use(new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, lead, member] }));
    await kernel.use(new SharingServicePlugin());
    await kernel.bootstrap();

    ql = kernel.getService<ObjectQL>('objectql');
    automation = kernel.getService<AutomationEngine>('automation');
    automation.registerNodeExecutor({ type: 'hold', descriptor: HOLD, async execute() { return { success: true, suspend: true }; } } as never);
    // The read a `get_record` node makes, with the context it hands the engine.
    automation.registerNodeExecutor({ type: 'look', async execute(_node: unknown, _vars: unknown, context: AutomationContext) {
      const rows = await ql.find(DEAL, { context: resolveRunDataContext(context) } as never) as Array<{ name: string }>;
      seen.push(rows.map((row) => row.name).sort());
      return { success: true };
    } } as never);
    ql.registerApp({
      id: 'com.example.resumed-posts', name: 'Resumed posts', version: '1.0.0', type: 'app', objects: [deal],
      positions: [{ name: 'posts_lead', label: 'Lead', permissionSets: ['posts_lead'] }],
    } as never);
    await ql.syncSchemas();

    org = String((await ql.find('sys_organization', { context: SYS }) as Array<{ id: string }>)[0]!.id);
    for (const id of PEOPLE) {
      await ql.insert('sys_user', { id, name: id, email: `${id}@example.test` }, { context: SYS });
      await ql.insert('sys_member', { id: `mem_${id}`, user_id: id, organization_id: org, role: 'member' }, { context: SYS });
      await ql.insert('sys_user_permission_set', { id: `ups_${id}`, user_id: id, permission_set: 'posts_member', organization_id: org }, { context: SYS });
      await ql.insert('sys_user_position', { id: `pos_${id}`, user_id: id, position: 'posts_lead', organization_id: org }, { context: SYS });
      await ql.insert(DEAL, { name: id, owner_id: id, organization_id: org }, { context: SYS });
    }
    automation.registerFlow('posts_three', line('posts_three', ['hold', 'look', 'hold', 'look', 'hold', 'look']) as never);
    automation.registerFlow('posts_child', line('posts_child', ['hold', 'look', 'hold', 'look']) as never);
    automation.registerFlow('posts_parent', line('posts_parent', [{ type: 'subflow', config: { flowName: 'posts_child' } }, 'look']) as never);
  }, 60_000);

  afterEach(() => { vi.unstubAllEnvs(); });
  afterAll(async () => { await kernel?.shutdown().catch(() => {}); });

  /** A run for `userId`, started by the server, at its first pause. */
  const started = async (flow: string, userId: string): Promise<string> => {
    seen = [];
    const run = await automation.execute(flow, { userId, tenantId: org, event: 'manual' } as never);
    expect(run.status, JSON.stringify(run)).toBe('paused');
    return run.runId!;
  };
  /** What the run reads when it goes on. */
  const goesOn = async (runId: string, signal?: ResumeSignal): Promise<string[][]> => {
    seen = [];
    const result = await automation.resume(runId, signal);
    expect(result.success, JSON.stringify(result)).toBe(true);
    return seen;
  };
  const endAssignment = (userId: string) => ql.delete('sys_user_position', { where: { id: `pos_${userId}` }, context: SYS } as never);

  it('reads the grants afresh each time: the assignment stands, then ends', async () => {
    const run = await started('posts_three', 'ann');
    expect(await goesOn(run)).toEqual([EVERYONE]);
    expect(await goesOn(run), 'CONTROL: the assignment stands').toEqual([EVERYONE]);
    await endAssignment('ann');
    expect(await goesOn(run)).toEqual([['ann']]);
  });

  it('for a segment a decision moved to its decider, too', async () => {
    const run = await started('posts_three', 'oli');
    expect(await goesOn(run, { resumedBy: 'ben', [RESUME_AUTHORITY_SERVICE]: true })).toEqual([EVERYONE]);
    expect(await goesOn(run)).toEqual([EVERYONE]);
    await endAssignment('ben');
    expect(await goesOn(run)).toEqual([['ben']]);
  });

  it('for a called run that goes on, and the run that called it in the same call', async () => {
    const run = await started('posts_parent', 'cam');
    expect(await goesOn(run)).toEqual([EVERYONE]);
    await endAssignment('cam');
    expect(await goesOn(run)).toEqual([['cam'], ['cam']]);
  });

  it('afresh with the grants cache on, too', async () => {
    vi.stubEnv(AUTHZ_GRANTS_CACHE_TTL_ENV, '600000');
    const cached = async () => (await resolveUserAuthzGrants(ql, 'dee', { tenantId: org })).positions;
    const run = await started('posts_three', 'dee');
    expect(await cached()).toContain('posts_lead');
    expect(await goesOn(run)).toEqual([EVERYONE]);
    // Written at the driver.
    await driver.delete('sys_user_position', 'pos_dee');
    expect(await cached(), 'CONTROL: the entry is live').toContain('posts_lead');
    expect(await goesOn(run)).toEqual([['dee']]);
  });
});
