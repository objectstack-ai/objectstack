// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0057 D1, ADR-0090 Addendum — the record depth of a flow run that waited.
//
// A run keeps the permission sets its user held when it started, through a
// pause and a restart. The posts those sets are held through are what a record
// depth is read by, and they are stored with them. A run stored without the
// posts has them read again when it goes on, and a set the user no longer holds
// then brings no unit depth: nothing says which unit it was held in.
//
// Pat leads the east unit; Pat's own unit is home. The runs start and pause on a
// first kernel, the assignment ends, and a second kernel over the same database
// file resumes them. The hierarchy resolver is this suite's own: the people of
// the units it is handed, or of the person's own units.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import type { Flow } from '@objectstack/spec/automation';
import type { IHierarchyScopeResolver } from '@objectstack/spec/contracts';

const DEAL = 'waited_deal';
const FLOW = 'waited_read_deals';
const SYS = { context: { isSystem: true } };

/** Screen, then the open deals the run's own user reads. */
const readDeals: Flow = {
  name: FLOW, label: 'Read deals after a wait', type: 'screen', runAs: 'user', status: 'active',
  variables: [{ name: 'found', type: 'text', isOutput: true }],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'ask', type: 'screen', label: 'Ask', config: { title: 'Go on?', fields: [{ name: 'note', label: 'Note', type: 'text' }] } },
    { id: 'get', type: 'get_record', label: 'Deals', config: { objectName: DEAL, filter: { stage: 'open' }, limit: 50, outputVariable: 'found' } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'ask' }, { id: 'e2', source: 'ask', target: 'get' }, { id: 'e3', source: 'get', target: 'end' }],
};

const app = defineStack({
  manifest: { id: 'com.dogfood.waited-depth', namespace: 'waited', version: '0.0.0', type: 'app', name: 'Waited depth' },
  requires: ['hierarchy-security'],
  objects: [ObjectSchema.create({
    name: DEAL, label: 'Deal', sharingModel: 'private',
    fields: { name: Field.text({ label: 'Name', required: true }), stage: Field.text({ label: 'Stage' }) },
  })],
  flows: [readDeals],
  permissions: [{ name: 'waited_lead', label: 'Lead', objects: { [DEAL]: { allowRead: true, readScope: 'unit' } } }],
  positions: [{ name: 'waited_lead', label: 'Lead', permissionSets: ['waited_lead'] }],
});

const PEOPLE = ['pat', 'eve', 'hana'] as const;
const email = (who: string) => `waited-${who}@verify.test`;

async function boot(databaseFile: string): Promise<{ stack: VerifyStack; ql: any; automation: any }> {
  const stack = await bootStack(app, { automation: true, databaseFile });
  await stack.signIn();
  const ql: any = await stack.kernel.getServiceAsync('objectql');
  const people = async (where: Record<string, unknown>): Promise<string[]> =>
    ((await ql.find('sys_business_unit_member', { where, ...SYS })) as Array<{ user_id: string }>).map((m) => m.user_id);
  const resolver: IHierarchyScopeResolver = {
    appliesDepthLegs: true,
    async resolveOwnerIds(ctx) {
      const owners = new Set([ctx.userId]);
      for (const leg of ctx.depthLegs ?? []) {
        if (!('units' in leg)) continue;
        const units = leg.units ?? ((await ql.find('sys_business_unit_member', { where: { user_id: ctx.userId }, ...SYS })) as any[]).map((m) => m.business_unit_id);
        for (const id of await people({ business_unit_id: { $in: units } })) owners.add(id);
      }
      return [...owners];
    },
  };
  (stack.kernel as any).registerService('hierarchy-scope-resolver', resolver);
  return { stack, ql, automation: await stack.kernel.getServiceAsync('automation') };
}

describe('the record depth of a run resumed after its user\'s assignment ended', () => {
  let dir: string;
  let stack: VerifyStack | undefined;
  let ql: any;
  let automation: any;
  const ids: Record<string, string> = {};
  const runs: Record<string, string> = {};

  /** The context a paused run is stored with. */
  const storedContext = async (runId: string) =>
    JSON.parse(((await ql.find('sys_automation_run', { where: { id: runId }, limit: 1, ...SYS })) as any[])[0].context_json);
  const resumed = async (runId: string): Promise<string[]> => {
    const result = await automation.resume(runId, { variables: { note: 'on' } });
    expect(result.success, JSON.stringify(result)).toBe(true);
    return (result.output.found as Array<{ name: string }>).map((d) => d.name).sort();
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-waited-depth-'));
    const file = join(dir, 'verify.sqlite');
    ({ stack, ql, automation } = await boot(file));
    for (const who of PEOPLE) {
      await stack.signUp(email(who));
      ids[who] = ((await ql.find('sys_user', { where: { email: email(who) }, limit: 1, ...SYS })) as any[])[0].id;
    }
    const org = await (await stack.kernel.getServiceAsync<{ defaultOrgId(): Promise<string | null> }>('tenancy')).defaultOrgId();
    for (const unit of ['east', 'home']) await ql.insert('sys_business_unit', { id: `bu_${unit}`, name: unit, kind: 'department', organization_id: org, active: true }, SYS);
    for (const [who, unit] of [['pat', 'home'], ['hana', 'home'], ['eve', 'east']] as const) {
      await ql.insert('sys_business_unit_member', { id: `m_${who}`, user_id: ids[who], business_unit_id: `bu_${unit}`, organization_id: org }, SYS);
    }
    await ql.insert('sys_user_position', { id: 'p_pat', user_id: ids.pat, position: 'waited_lead', business_unit_id: 'bu_east', organization_id: org }, SYS);
    for (const who of PEOPLE) await ql.insert(DEAL, { name: who, stage: 'open', owner_id: ids[who], organization_id: org }, SYS);

    for (const name of ['standing', 'standingUnposted', 'posted', 'unposted']) {
      // Started for Pat by the server: run setup resolves Pat's grants, as for a run a record change starts.
      const started = await automation.execute(FLOW, { userId: ids.pat, tenantId: org, params: {}, event: 'manual' });
      expect(started.status, JSON.stringify(started)).toBe('paused');
      runs[name] = started.runId;
    }
    // The stored form of a run whose addresses name each set and not its posts.
    for (const name of ['standingUnposted', 'unposted']) {
      const context = await storedContext(runs[name]!);
      for (const address of context.permissionSetAddresses) delete address.posts;
      await ql.update('sys_automation_run', { id: runs[name], context_json: JSON.stringify(context) }, SYS);
    }
    await stack.stop();
    ({ stack, ql, automation } = await boot(file));
  }, 180_000);

  afterAll(async () => {
    await stack?.stop().catch(() => {});
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('CONTROL: while the assignment stands, each run reads the people of the post\'s unit', async () => {
    expect(await resumed(runs.standing!)).toEqual(['eve', 'pat']);
    expect(await resumed(runs.standingUnposted!)).toEqual(['eve', 'pat']);
  });

  describe('once the assignment has ended', () => {
    beforeAll(async () => {
      await ql.delete('sys_user_position', { where: { id: 'p_pat' }, ...SYS });
    });

    it('a run stored with its posts reads by the posts it started with', async () => {
      expect((await storedContext(runs.posted!)).permissionSetAddresses).toContainEqual(expect.objectContaining({
        name: 'waited_lead', posts: [{ position: 'waited_lead', unit: 'bu_east' }],
      }));
      expect(await resumed(runs.posted!)).toEqual(['eve', 'pat']);
    });

    it('a run stored without them reads Pat\'s own records, not the people of Pat\'s own unit', async () => {
      expect((await storedContext(runs.unposted!)).permissionSetAddresses.every((a: object) => !('posts' in a))).toBe(true);
      expect(await resumed(runs.unposted!)).toEqual(['pat']);
    });
  });
});
