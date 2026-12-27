// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0057 D1, ADR-0090 Addendum — the record depth of a flow run that waited.
//
// A run keeps the permission sets its user held when it started, through a
// pause and a restart. The posts those sets are held through are what a record
// depth is read by, and the platform reads them again when the run goes on,
// whether or not the run was stored with them. A set the user no longer holds
// brings no depth.
//
// Pat leads the east unit and has a desk there, a second position with no depth;
// Pat's own unit is home. Kit leads without a unit, so in Kit's own, home. The
// runs start and pause on a first kernel, the lead assignments end, and a second
// kernel over the same database file resumes them. Pat's desk stands, so east
// stays a live anchor of Pat's: the hierarchy resolver, which holds a leg to the
// caller's live anchors as the contract asks, cannot be what answers here.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import type { Flow } from '@objectstack/spec/automation';
import type { HierarchyScopeContext, IHierarchyScopeResolver } from '@objectstack/spec/contracts';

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
  permissions: [
    { name: 'waited_lead', label: 'Lead', objects: { [DEAL]: { allowRead: true, readScope: 'unit' } } },
    { name: 'waited_desk', label: 'Desk', objects: { [DEAL]: { allowRead: true } } },
  ],
  positions: [
    { name: 'waited_lead', label: 'Lead', permissionSets: ['waited_lead'] },
    { name: 'waited_desk', label: 'Desk', permissionSets: ['waited_desk'] },
  ],
});

const PEOPLE = ['pat', 'eve', 'hana', 'kit'] as const;
const email = (who: string) => `waited-${who}@verify.test`;

async function boot(databaseFile: string): Promise<{ stack: VerifyStack; ql: any; automation: any }> {
  const stack = await bootStack(app, { automation: true, databaseFile });
  await stack.signIn();
  const ql: any = await stack.kernel.getServiceAsync('objectql');
  const people = async (where: Record<string, unknown>): Promise<string[]> =>
    ((await ql.find('sys_business_unit_member', { where, ...SYS })) as Array<{ user_id: string }>).map((m) => m.user_id);
  // The contract's reader of legs: a named unit counts while it is a live anchor of the caller's.
  const liveAnchors = async (ctx: HierarchyScopeContext): Promise<Set<string>> => {
    const rows = (await ql.find('sys_user_position', { where: { user_id: ctx.userId }, ...SYS })) as Array<Record<string, string | null>>;
    const now = Date.now();
    return new Set(rows
      .filter((a) => (ctx.organizationId === null || a.organization_id === ctx.organizationId)
        && !(a.valid_from && Date.parse(a.valid_from) > now) && !(a.valid_until && Date.parse(a.valid_until) <= now))
      .flatMap((a) => a.business_unit_id ?? []));
  };
  const resolver: IHierarchyScopeResolver = {
    appliesDepthLegs: true,
    async resolveOwnerIds(ctx) {
      const owners = new Set([ctx.userId]);
      const live = await liveAnchors(ctx);
      for (const leg of ctx.depthLegs ?? []) {
        if (!('units' in leg)) continue;
        const units = leg.units?.filter((unit) => live.has(unit)) ?? ((await ql.find('sys_business_unit_member', { where: { user_id: ctx.userId }, ...SYS })) as any[]).map((m) => m.business_unit_id);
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
  let org: string | null = null;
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
    org = await (await stack.kernel.getServiceAsync<{ defaultOrgId(): Promise<string | null> }>('tenancy')).defaultOrgId();
    for (const unit of ['east', 'home']) await ql.insert('sys_business_unit', { id: `bu_${unit}`, name: unit, kind: 'department', organization_id: org, active: true }, SYS);
    for (const [who, unit] of [['pat', 'home'], ['hana', 'home'], ['kit', 'home'], ['eve', 'east']] as const) {
      await ql.insert('sys_business_unit_member', { id: `m_${who}`, user_id: ids[who], business_unit_id: `bu_${unit}`, organization_id: org }, SYS);
    }
    for (const [id, who, position, unit] of [
      ['p_pat', 'pat', 'waited_lead', 'bu_east'], ['p_desk', 'pat', 'waited_desk', 'bu_east'], ['p_kit', 'kit', 'waited_lead', null],
    ] as const) await ql.insert('sys_user_position', { id, user_id: ids[who], position, business_unit_id: unit, organization_id: org }, SYS);
    for (const who of PEOPLE) await ql.insert(DEAL, { name: who, stage: 'open', owner_id: ids[who], organization_id: org }, SYS);

    for (const [name, who] of [
      ['standing', 'pat'], ['standingUnposted', 'pat'], ['posted', 'pat'], ['unposted', 'pat'],
      ['kitStanding', 'kit'], ['kitPosted', 'kit'], ['kitUnposted', 'kit'],
    ] as const) {
      // Started for the person by the server: run setup resolves their grants, as for a run a record change starts.
      const started = await automation.execute(FLOW, { userId: ids[who], tenantId: org, params: {}, event: 'manual' });
      expect(started.status, JSON.stringify(started)).toBe('paused');
      runs[name] = started.runId;
    }
    // The stored form of a run whose addresses name each set and not its posts.
    for (const name of ['standingUnposted', 'unposted', 'kitUnposted']) {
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
    expect(await resumed(runs.kitStanding!)).toEqual(['hana', 'kit', 'pat']);
  });

  it('CONTROL: the resolver here holds a leg to the caller\'s live anchors, as the contract asks', async () => {
    const resolver = await stack!.kernel.getServiceAsync<IHierarchyScopeResolver>('hierarchy-scope-resolver');
    const answer = (unit: string) => resolver.resolveOwnerIds(
      { userId: ids.pat!, organizationId: org, posture: 'single', depthLegs: [{ scope: 'unit', units: [unit] }] }, 'unit');
    expect((await answer('bu_east')).sort()).toEqual([ids.eve, ids.pat].sort());
    expect(await answer('bu_home')).toEqual([ids.pat]);
  });

  describe('once the assignment has ended', () => {
    beforeAll(async () => {
      for (const id of ['p_pat', 'p_kit']) await ql.delete('sys_user_position', { where: { id }, ...SYS });
    });

    const statesPosts = async (runId: string): Promise<boolean> =>
      (await storedContext(runId)).permissionSetAddresses.some((a: { name: string; posts?: unknown }) => a.name === 'waited_lead' && a.posts !== undefined);

    it.each([['with its posts', 'posted', 'kitPosted', true], ['without them', 'unposted', 'kitUnposted', false]] as const)(
      'a run stored %s reads the person\'s own records, not the unit the ended post named, nor their own unit',
      async (_, pat, kit, posted) => {
        expect(await statesPosts(runs[pat]!)).toBe(posted);
        expect(await statesPosts(runs[kit]!)).toBe(posted);
        expect(await resumed(runs[pat]!)).toEqual(['pat']);
        expect(await resumed(runs[kit]!)).toEqual(['kit']);
      },
    );
  });
});
