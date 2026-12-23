// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0093 D8.1] Who reads a flow's runs is a member of their organization.
 *
 * Measured over the real doors of a booted app, once per posture: `single`
 * (the default boot) and the walled `isolated`, with each person's own session.
 * Two organizations each run the same two flows, one that finishes and one
 * that parks on its screen:
 *
 *   - `stays` is a member of the first organization and holds the grant on
 *     `sys_automation_run` there;
 *   - `rival` owns the second organization, `clerk` is a member of it and
 *     holds the same grant there;
 *   - `moved` was a member of the first with the grant, and is now a member of
 *     the second with it; `left` was one too, and is now a member of none;
 *   - the platform administrator belongs to neither.
 *
 * The run list and the run read are asked bare and under the namespace's
 * address. The same rule with an API key is
 * `organization-membership-doors.dogfood.test.ts`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineStack, defineFlow } from '@objectstack/spec';
import { PermissionSetSchema } from '@objectstack/spec/security';

type Row = Record<string, any>;
const SYS = { context: { isSystem: true } } as const;
const PASSWORD = 'Member!Pass123';
const RUNS = 'sys_automation_run';
const FINISHES = 'rrm_note';
const PARKS = 'rrm_ask';
/** A flow whose runs are stored rows only: this process ran none of them. */
const STORED = 'rrm_stored';
const PEOPLE = ['stays', 'rival', 'clerk', 'moved', 'left'] as const;
type Who = (typeof PEOPLE)[number];
const mail = (who: string) => `rrm.${who}@example.com`;

const quick = (name: string) => defineFlow({
  name, label: name, description: 'Ends at once.', type: 'autolaunched', status: 'active', runAs: 'system',
  nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }],
  edges: [{ id: 'e1', source: 'start', target: 'end' }],
} as never);
const parks = defineFlow({
  name: PARKS, label: 'Ask', description: 'One screen, then the end.', type: 'screen', status: 'active', runAs: 'system',
  variables: [{ name: 'topic', type: 'text', isInput: true, isOutput: false }],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'ask', type: 'screen', label: 'Ask', config: { title: 'Ask', fields: [{ name: 'comment', label: 'Comment', type: 'text' }] } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'ask' }, { id: 'e2', source: 'ask', target: 'end' }],
} as never);
const app = defineStack({
  manifest: { id: 'com.dogfood.rrm', namespace: 'rrm', version: '0.0.0', type: 'app', name: 'Run reads', description: 'One flow that ends and one that parks.' },
  requires: ['automation'],
  flows: [quick(FINISHES), quick(STORED), parks],
} as never);

/** The grant the run reads ask first. */
const reader = PermissionSetSchema.parse({
  name: 'rrm_reader', label: 'Run reader',
  objects: { [RUNS]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false } },
});

describe.each(['single', 'isolated'] as const)('who reads a flow\'s runs is a member of their organization — posture `%s`', (posture) => {
  let stack: VerifyStack;
  let ql: any;
  let automation: any;
  let first = '';
  let second = '';
  let adminToken = '';
  const previousMembershipPolicy = process.env.OS_AUTH_MEMBERSHIP_POLICY;
  const ids = {} as Record<Who, string>;
  const tokens = {} as Record<Who, string>;
  /** Per organization, the finished run and the parked run of it. */
  const runs = {} as Record<'first' | 'second', Record<typeof FINISHES | typeof PARKS, string>>;

  const find = async (object: string, where: Row): Promise<Row[]> => ql.find(object, { where, limit: 500, ...SYS });
  async function http(token: string, method: string, path: string, body?: unknown) {
    const res = await stack.apiAs(token, method, path, body as never);
    const text = await res.text();
    let json: any;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: res.status, body: json, text, code: json?.code ?? json?.error?.code };
  }
  /** The two spellings of one flow's doors. */
  const doors = (flow: string) => [`/automation/${flow}/runs`, `/automation/rrm/${flow}/runs`];
  async function page(token: string, path: string) {
    const answer = await http(token, 'GET', path);
    expect(answer.status, `${path}: ${answer.text}`).toBe(200);
    return { ids: (answer.body.data.runs as Row[]).map((run) => String(run.id)), hasMore: answer.body.data.hasMore as boolean };
  }
  /** `flow`'s run `id` is served to `token` at both spellings of the list and of the read. */
  async function expectServed(token: string, flow: string, id: string, note: string) {
    for (const door of doors(flow)) {
      expect((await page(token, door)).ids, `${note}: ${door}`).toContain(id);
      const read = await http(token, 'GET', `${door}/${id}`);
      expect(read.status, `${note}: ${door}/${id} ${read.text}`).toBe(200);
      expect([read.body.data.id, read.body.data.flowName], note).toEqual([id, flow]);
    }
  }
  /** Neither spelling lists the run, and the read answers byte for byte what it answers for an unknown id. */
  async function expectAsUnknown(token: string, flow: string, id: string, note: string) {
    const unknown = `${id.slice(0, -4)}zzzz`;
    for (const door of doors(flow)) {
      expect((await page(token, door)).ids, `${note}: ${door}`).not.toContain(id);
      const read = await http(token, 'GET', `${door}/${id}`);
      expect([read.status, read.code], `${note}: ${door}/${id} ${read.text}`).toEqual([404, 'RUN_NOT_FOUND']);
      const other = await http(token, 'GET', `${door}/${unknown}`);
      expect([read.status, read.text.split(id).join('ID')], note).toEqual([other.status, other.text.split(unknown).join('ID')]);
    }
  }
  const signIn = async (who: Who, organizationId: string | null) => {
    tokens[who] = await stack.signIn(mail(who), PASSWORD);
    const active = await http(tokens[who], 'POST', '/auth/organization/set-active', { organizationId });
    expect(active.status, active.text).toBe(200);
  };
  async function join(who: Who, organizationId: string, role: string) {
    if (!(await find('sys_member', { user_id: ids[who], organization_id: organizationId }))[0]) {
      await ql.insert('sys_member', { user_id: ids[who], organization_id: organizationId, role }, SYS);
    }
  }
  const grant = (who: Who, organizationId: string) =>
    ql.insert('sys_user_permission_set', { user_id: ids[who], permission_set: reader.name, organization_id: organizationId }, SYS);
  const leaveFirst = (who: Who) => ql.delete('sys_member', { where: { user_id: ids[who], organization_id: first }, multi: true, ...SYS });
  /** `who` runs both flows, in the organization they are active in. */
  async function runBoth(who: Who): Promise<Record<typeof FINISHES | typeof PARKS, string>> {
    const before = new Set((await automation.listRuns(FINISHES, { limit: 50 })).map((run: Row) => run.id));
    const done = await http(tokens[who], 'POST', `/automation/${FINISHES}/trigger`, {});
    expect(done.status, done.text).toBe(200);
    const finished = (await automation.listRuns(FINISHES, { limit: 50 })).find((run: Row) => !before.has(run.id));
    const parked = await http(tokens[who], 'POST', `/automation/${PARKS}/trigger`, { params: { topic: `the topic of ${who}` } });
    expect(parked.status, parked.text).toBe(200);
    return { [FINISHES]: String(finished.id), [PARKS]: String(parked.body.data.runId) } as Record<typeof FINISHES | typeof PARKS, string>;
  }

  beforeAll(async () => {
    if (posture !== 'single') process.env.OS_AUTH_MEMBERSHIP_POLICY = 'invite-only';
    stack = await bootStack(app as never, {
      automation: true,
      ...(posture === 'single' ? {} : { multiTenant: 'posture-only' }),
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, reader] }),
    } as never);
    ql = await stack.kernel.getServiceAsync('objectql');
    automation = await stack.kernel.getServiceAsync('automation');
    adminToken = await stack.signIn();
    const adminId = String((await find('sys_user', { email: 'admin@objectos.ai' }))[0].id);
    first = posture === 'single'
      ? String((await find('sys_organization', { slug: 'default' }))[0].id)
      : String((await ql.insert('sys_organization', { name: 'First', slug: 'rrm-first' }, SYS)).id);
    for (const who of PEOPLE) {
      await stack.signUp(mail(who), PASSWORD, who);
      ids[who] = String((await find('sys_user', { email: mail(who) }))[0].id);
      if (posture === 'single') {
        // The deployment enrols whoever signs up in its one organization.
        for (let i = 0; i < 60 && !(await find('sys_member', { user_id: ids[who] })).length; i++) await new Promise((r) => setTimeout(r, 250));
      }
    }
    second = String((await ql.insert('sys_organization', { name: 'Second', slug: 'rrm-second' }, SYS)).id);

    // While `moved` and `left` are members of the first organization.
    for (const who of ['stays', 'moved', 'left'] as const) {
      await join(who, first, 'member');
      await grant(who, first);
      await signIn(who, first);
    }
    runs.first = await runBoth('stays');
    for (const who of ['moved', 'left'] as const) {
      for (const flow of [FINISHES, PARKS] as const) await expectServed(tokens[who], flow, runs.first[flow], `${who}, while a member`);
    }

    // The second organization, and who ends where.
    for (const [who, role] of [['rival', 'owner'], ['clerk', 'member'], ['moved', 'member']] as const) {
      await join(who, second, role);
      await leaveFirst(who);
      if (who !== 'rival') await grant(who, second);
      await signIn(who, second);
    }
    await leaveFirst('left');
    tokens.left = await stack.signIn(mail('left'), PASSWORD);
    runs.second = await runBoth('rival');
    await ql.delete('sys_member', { where: { user_id: adminId }, multi: true, ...SYS });
    adminToken = await stack.signIn();

    // Stored rows of runs no process here ran, oldest first: every tenth is the first organization's.
    for (let i = 0; i < 40; i++) {
      const startedAt = new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString();
      await ql.insert(RUNS, {
        id: `run_stored_${i}`, flow_name: STORED, status: i % 20 === 0 ? 'failed' : 'completed',
        organization_id: i % 10 === 0 ? first : second, started_at: startedAt, finished_at: startedAt,
      }, SYS);
    }
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (previousMembershipPolicy === undefined) delete process.env.OS_AUTH_MEMBERSHIP_POLICY;
    else process.env.OS_AUTH_MEMBERSHIP_POLICY = previousMembershipPolicy;
  });

  it('CONTROL: the posture is the one named, and each person stands where the head of this file says', async () => {
    expect(await stack.kernel.getServiceAsync('tenancy')).toMatchObject({ posture, degraded: false });
    const standing = async (token: string) => {
      const context = (await stack.contextFor(token)) as Row;
      return [context.accessible_org_ids, context.posture === 'PLATFORM_ADMIN'];
    };
    expect(await standing(tokens.stays)).toEqual([[first], false]);
    for (const who of ['rival', 'clerk', 'moved'] as const) expect(await standing(tokens[who]), who).toEqual([[second], false]);
    expect(await standing(tokens.left)).toEqual([[], false]);
    expect(await standing(adminToken)).toEqual([[], true]);
    expect([runs.first, runs.second].map((r) => [r[FINISHES], r[PARKS]]).flat().every(Boolean)).toBe(true);
  });

  it.each([FINISHES, PARKS] as const)('a member is served the runs of `%s` of their organization, and no other', async (flow) => {
    await expectServed(tokens.stays, flow, runs.first[flow], 'stays');
    await expectAsUnknown(tokens.stays, flow, runs.second[flow], 'stays');
    for (const who of ['rival', 'clerk', 'moved'] as const) {
      await expectServed(tokens[who], flow, runs.second[flow], who);
      await expectAsUnknown(tokens[who], flow, runs.first[flow], who);
    }
  });

  it('a parked run carries its variables to a member', async () => {
    const own = await http(tokens.stays, 'GET', `/automation/${PARKS}/runs/${runs.first[PARKS]}`);
    expect(own.body.data).toMatchObject({ status: 'paused', variables: { topic: 'the topic of stays' } });
    expect(own.text, 'the answer has no organization of its own').not.toContain('"organizationId"');
  });

  it('a member of no organization is served none', async () => {
    for (const flow of [FINISHES, PARKS] as const) {
      for (const door of doors(flow)) {
        for (const path of [door, `${door}/${runs.first[flow]}`, `${door}/${runs.second[flow]}`]) {
          const answer = await http(tokens.left, 'GET', path);
          // The grant was held in the organization they left, and it is asked first.
          expect([answer.status, answer.code], `${path}: ${answer.text}`).toEqual([403, 'PERMISSION_DENIED']);
        }
      }
    }
  });

  it('platform standing is served every organization\'s, with no membership', async () => {
    for (const organization of ['first', 'second'] as const) {
      for (const flow of [FINISHES, PARKS] as const) await expectServed(adminToken, flow, runs[organization][flow], `the administrator, ${organization}`);
    }
  });

  it('a run that names no organization is served to a member of any', async () => {
    const seen = new Set((await automation.listRuns(FINISHES, { limit: 50 })).map((run: Row) => run.id));
    await automation.execute(FINISHES, { event: 'manual' });
    const run = (await automation.listRuns(FINISHES, { limit: 50 })).find((r: Row) => !seen.has(r.id));
    for (const who of ['stays', 'rival', 'clerk', 'moved'] as const) await expectServed(tokens[who], FINISHES, String(run.id), who);
  });

  it('from the stored rows alone: a page is full, and `hasMore` speaks of the reader\'s own runs', async () => {
    const own = (minutes: number[]) => minutes.map((i) => `stored_${i}`);
    for (const door of doors(STORED)) {
      expect(await page(tokens.stays, `${door}?limit=3`), door).toEqual({ ids: own([30, 20, 10]), hasMore: true });
      expect(await page(tokens.stays, `${door}?limit=4`), door).toEqual({ ids: own([30, 20, 10, 0]), hasMore: false });
      expect(await page(tokens.stays, `${door}?status=failed`), door).toEqual({ ids: own([20, 0]), hasMore: false });
      expect(await page(tokens.stays, `${door}?status=paused`), door).toEqual({ ids: [], hasMore: false });
      expect(await page(tokens.clerk, `${door}?limit=2`), door).toEqual({ ids: own([39, 38]), hasMore: true });
      expect((await page(tokens.clerk, `${door}?limit=36`)).hasMore, door).toBe(false);
      expect(await page(adminToken, `${door}?limit=2`), door).toEqual({ ids: own([39, 38]), hasMore: true });
    }
    await expectServed(tokens.stays, STORED, 'stored_10', 'stays');
    await expectAsUnknown(tokens.clerk, STORED, 'stored_10', 'clerk');
  });

  it('the object read of the same rows keeps the same line', async () => {
    const rowId = (id: string) => `run_${id}`;
    const served = async (token: string, id: string) => (await http(token, 'GET', `/data/${RUNS}/${id}`)).status === 200;
    expect([await served(tokens.stays, rowId('stored_10')), await served(tokens.stays, rowId('stored_11'))]).toEqual([true, false]);
    expect([await served(tokens.clerk, rowId('stored_10')), await served(tokens.clerk, rowId('stored_11'))]).toEqual([false, true]);
    expect(await served(tokens.rival, runs.first[PARKS])).toBe(false);
  });
});
