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
 *   - `both` owns the second organization and is a plain member of the first,
 *     so the grant is theirs while the second is active and not while the first is;
 *   - the platform administrator belongs to neither.
 *
 * The run list and the run read are asked bare and under the namespace's
 * address, and the run's row through every generic door that serves a record.
 * Under `isolated` the two answer one person with the same runs. The screen and
 * the resume of a paused run answer a person it is not served to as they answer
 * an unknown id, on a name one package holds and on one two hold. The same rule
 * with an API key is `organization-membership-doors.dogfood.test.ts`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { AppPlugin } from '@objectstack/runtime';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MCPServerPlugin } from '@objectstack/mcp';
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
/** A flow name two packages hold, each its own flow, which parks. */
const SHARED = 'rrm_shared';
const PEOPLE = ['stays', 'rival', 'clerk', 'moved', 'left', 'both'] as const;
type Who = (typeof PEOPLE)[number];
const mail = (who: string) => `rrm.${who}@example.com`;

const quick = (name: string) => defineFlow({
  name, label: name, description: 'Ends at once.', type: 'screen', status: 'active', runAs: 'system',
  nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }],
  edges: [{ id: 'e1', source: 'start', target: 'end' }],
} as never);
const asks = (name: string) => defineFlow({
  name, label: 'Ask', description: 'One screen, then the end.', type: 'screen', status: 'active', runAs: 'system',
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
  flows: [quick(FINISHES), quick(STORED), asks(PARKS), asks(SHARED)],
} as never);
/** The other holder of the shared name. */
const secondHolder = defineStack({
  manifest: { id: 'com.dogfood.rrm.second', namespace: 'rrmb', version: '0.0.0', type: 'app', name: 'Second holder', description: 'Holds one flow name twice.' },
  flows: [asks(SHARED)],
} as never);

/** The grant the run reads ask first. */
const reader = PermissionSetSchema.parse({
  name: 'rrm_reader', label: 'Run reader',
  objects: { [RUNS]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false, allowExport: true } },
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
      extraPlugins: [new AppPlugin(secondHolder as never), new MCPServerPlugin()],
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
    await join('both', first, 'member');
    await join('both', second, 'owner');
    await signIn('both', second);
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
    const both = (await stack.contextFor(tokens.both)) as Row;
    expect([[...both.accessible_org_ids].sort(), both.tenantId, both.posture === 'PLATFORM_ADMIN']).toEqual([[first, second].sort(), second, false]);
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

  /** The ids `token` is served of the three flows, by the run lists and by the object read. */
  async function servedIds(token: string) {
    const listed: string[] = [];
    for (const flow of [FINISHES, PARKS, STORED]) listed.push(...(await page(token, `/automation/${flow}/runs?limit=100`)).ids);
    const rows = await http(token, 'GET', `/data/${RUNS}?limit=500`);
    expect(rows.status, rows.text).toBe(200);
    const read = (rows.body.data?.records ?? rows.body.records ?? rows.body.data) as Row[];
    // A finished run's row is filed under `run_` and the run's id, a paused one's under the id itself.
    const own = read.map((row) => (row.status === 'paused' ? String(row.id) : String(row.id).replace(/^run_/, '')));
    return { listed: listed.sort(), read: own.sort() };
  }

  it('each person is served the same runs by the run lists as by the object read', async () => {
    for (const who of ['stays', 'rival', 'clerk', 'moved', 'both'] as const) {
      const { listed, read } = await servedIds(tokens[who]);
      expect(listed.length, who).toBeGreaterThan(4);
      expect(listed, who).toEqual(read);
    }
  });

  it('the grant and the run speak of one organization, for a member of two', async () => {
    const parked = async (starter: 'stays' | 'rival') => {
      const run = await http(tokens[starter], 'POST', `/automation/${PARKS}/trigger`, { params: { topic: 'which organization' } });
      expect(run.status, run.text).toBe(200);
      return String(run.body.data.runId);
    };
    /** What the screen and the resume answer `both` of a run `starter` parked. */
    const continues = async (starter: 'stays' | 'rival') => {
      const door = `/automation/${PARKS}/runs/${await parked(starter)}`;
      const screen = await http(tokens.both, 'GET', `${door}/screen`);
      const resumed = await http(tokens.both, 'POST', `${door}/resume`, { inputs: { comment: 'go' } });
      return [screen.status, resumed.status];
    };
    // Active in the second, which they own: the grant is theirs there.
    for (const flow of [FINISHES, PARKS] as const) {
      await expectServed(tokens.both, flow, runs.second[flow], 'both, in the second');
      if (posture === 'single') await expectServed(tokens.both, flow, runs.first[flow], 'both, where no wall stands');
      else await expectAsUnknown(tokens.both, flow, runs.first[flow], 'both, of the first');
    }
    expect(await continues('rival')).toEqual([200, 200]);
    // The grant is of the second and does not reach the first's run: the run read's own `404`.
    expect(await continues('stays')).toEqual(posture === 'single' ? [200, 200] : [404, 404]);

    // Active in the first, where they hold no grant.
    await signIn('both', first);
    for (const organization of ['first', 'second'] as const) {
      for (const path of [doors(PARKS)[0], `${doors(PARKS)[0]}/${runs[organization][PARKS]}`, `/data/${RUNS}/${runs[organization][PARKS]}`]) {
        const answer = await http(tokens.both, 'GET', path);
        expect([answer.status, answer.code], `${path}: ${answer.text}`).toEqual([403, 'PERMISSION_DENIED']);
      }
    }
    for (const starter of ['stays', 'rival'] as const) expect(await continues(starter), starter).toEqual([403, 403]);

    // The run they started themselves needs the membership alone, whichever organization is active.
    const started = await http(tokens.both, 'POST', `/automation/${PARKS}/trigger`, { params: { topic: 'mine' } });
    expect(started.status, started.text).toBe(200);
    await signIn('both', second);
    const mine = `/automation/${PARKS}/runs/${started.body.data.runId}`;
    expect((await http(tokens.both, 'GET', `${mine}/screen`)).status).toBe(200);
    expect((await http(tokens.both, 'POST', `${mine}/resume`, { inputs: { comment: 'go' } })).status).toBe(200);
  });

  it('the screen and the resume of a paused run answer whom it is not served as they answer an unknown id', async () => {
    const park = async (path: string) => {
      const run = await http(tokens.stays, 'POST', `/automation/${path}/trigger`, { params: { topic: 'whose' } });
      expect(run.status, run.text).toBe(200);
      return String(run.body.data.runId);
    };
    const ask = async (token: string, door: string, id: string) => {
      const answers = [];
      for (const [method, tail, body] of [['GET', 'screen', undefined], ['POST', 'resume', { inputs: { comment: 'go' } }]] as const) {
        const answer = await http(token, method, `${door}/${id}/${tail}`, body);
        answers.push([tail, answer.status, answer.text.split(id).join('ID')]);
      }
      return answers;
    };
    const seen: Row = {};
    // One holder, by both spellings; then the name two packages hold, by the address and bare.
    for (const [start, ...paths] of [[PARKS, PARKS, `rrm/${PARKS}`], [`rrm/${SHARED}`, SHARED, `rrm/${SHARED}`]]) {
      const id = await park(start);
      const unknown = `${id.slice(0, -4)}zzzz`;
      for (const path of paths) {
        const door = `/automation/${path}/runs`;
        for (const who of ['rival', 'clerk', 'moved', 'left'] as const) {
          const answers = await ask(tokens[who], door, id);
          expect.soft(answers, `${who}, ${door}`).toEqual(await ask(tokens[who], door, unknown));
          seen[`${who} ${path}`] = answers.map(([, status]) => status);
        }
        // CONTROL: a member of the run's organization is served it.
        expect((await http(tokens.stays, 'GET', `${door}/${id}/screen`)).status, door).toBe(200);
      }
      const resumed = await http(tokens.stays, 'POST', `/automation/${paths[0]}/runs/${id}/resume`, { inputs: { comment: 'go' } });
      expect(resumed.status, `still parked for its starter: ${resumed.text}`).toBe(200);
      // Ended now, it is as unknown to them.
      for (const path of paths) {
        for (const who of ['rival', 'left'] as const) {
          expect.soft(await ask(tokens[who], `/automation/${path}/runs`, id), `${who}, ended, ${path}`)
            .toEqual(await ask(tokens[who], `/automation/${path}/runs`, unknown));
        }
      }
    }
    expect.soft(seen).toEqual(Object.fromEntries(([['rival', 404, 404], ['clerk', 404, 404], ['moved', 404, 404], ['left', 404, 403]] as const).flatMap(
      ([who, screen, resume]) => [PARKS, `rrm/${PARKS}`, `rrm/${SHARED}`].map((path) => [`${who} ${path}`, [screen, resume]] as const)
        .concat([[`${who} ${SHARED}`, [409, 409]]] as never),
    )));
  });

  it(`a run that names no organization is served to ${posture === 'single' ? 'a member of any' : 'nobody but platform standing'}`, async () => {
    const seen = new Set((await automation.listRuns(FINISHES, { limit: 50 })).map((run: Row) => run.id));
    await automation.execute(FINISHES, { event: 'manual' });
    const run = (await automation.listRuns(FINISHES, { limit: 50 })).find((r: Row) => !seen.has(r.id));
    for (const who of ['stays', 'rival', 'clerk', 'moved', 'both'] as const) {
      await (posture === 'single' ? expectServed : expectAsUnknown)(tokens[who], FINISHES, String(run.id), who);
    }
    await expectServed(adminToken, FINISHES, String(run.id), 'the administrator');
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

  /** The stored rows of an answer of the data door, by their number, highest first. */
  const numbers = (text: string) => [...new Set([...text.matchAll(/run_stored_(\d+)/g)].map((m) => Number(m[1])))].sort((a, b) => b - a);
  const OWN = { first: [30, 20, 10, 0], second: Array.from({ length: 40 }, (_, i) => 39 - i).filter((i) => i % 10 !== 0) };

  it('the object read of the same rows keeps the same line: one row, a list, a query, a record page', async () => {
    const at = async (token: string, id: string) => (await http(token, 'GET', `/data/${RUNS}/run_${id}`)).status;
    const page = async (token: string, id: string) => (await http(token, 'POST', `/data/${RUNS}/run_${id}/page`, {})).status;
    for (const [who, own, other] of [['stays', 'stored_10', 'stored_11'], ['clerk', 'stored_11', 'stored_10'], ['moved', 'stored_11', 'stored_10']] as const) {
      expect([await at(tokens[who], own), await at(tokens[who], other)], who).toEqual([200, 404]);
      expect([await page(tokens[who], own), await page(tokens[who], other)], who).toEqual([200, 404]);
      const expected = who === 'stays' ? OWN.first : OWN.second;
      const list = await http(tokens[who], 'GET', `/data/${RUNS}?flow_name=${STORED}&limit=100`);
      expect(numbers(list.text), `${who}: ${list.status}`).toEqual(expected);
      const query = await http(tokens[who], 'POST', `/data/${RUNS}/query`, { where: { flow_name: STORED }, limit: 100 });
      expect(numbers(query.text), `${who}: ${query.status}`).toEqual(expected);
    }
    expect([await at(adminToken, 'stored_10'), await at(adminToken, 'stored_11')]).toEqual([200, 200]);
    expect(await at(tokens.left, 'stored_10')).not.toBe(200);
  });

  it('a search and a count keep it too', async () => {
    const counted = async (token: string) => {
      const answer = await http(token, 'POST', '/analytics/query', { cube: RUNS, measures: ['count'], where: { flow_name: STORED } });
      expect(answer.status, answer.text).toBe(200);
      return Number(Object.values((answer.body.data?.rows ?? answer.body.rows)[0])[0]);
    };
    expect([await counted(tokens.stays), await counted(tokens.clerk)]).toEqual([OWN.first.length, OWN.second.length]);
    for (const [who, own, organization] of [['stays', 'first', 'second'], ['clerk', 'second', 'first'], ['moved', 'second', 'first']] as const) {
      const found = await http(tokens[who], 'GET', `/search?q=${encodeURIComponent('the topic of')}&objects=${RUNS}`);
      expect(found.status, found.text).toBe(200);
      expect(found.text, `${who}, their own organization's`).toContain(runs[own][PARKS]);
      for (const flow of [FINISHES, PARKS] as const) expect(found.text, who).not.toContain(runs[organization][flow]);
    }
  });

  it('so do the other doors onto a row: a related list, its field access, an export', async () => {
    for (const [who, own, other] of [['stays', 10, 11], ['clerk', 11, 10]] as const) {
      const [token, expected] = [tokens[who], who === 'stays' ? OWN.first : OWN.second];
      const access = async (i: number) => (await http(token, 'GET', `/data/${RUNS}/run_stored_${i}/field-access`)).status;
      expect([await access(own), await access(other)], who).toEqual([200, 404]);
      const file = await http(token, 'GET', `/data/${RUNS}/export?format=csv`);
      expect([file.status, numbers(file.text)], who).toEqual([200, expected]);
      for (const organization of [first, second]) {
        const lists = await http(token, 'POST', `/data/sys_organization/${organization}/page`, {
          related: [{ object: RUNS, field: 'organization_id', filter: { flow_name: STORED }, sort: [{ field: 'started_at', order: 'desc' }], top: 3 }],
        });
        expect(numbers(lists.text), `${who}: ${lists.text.slice(0, 300)}`)
          .toEqual(organization === (who === 'stays' ? first : second) ? expected.slice(0, 3) : []);
      }
    }
  });

  it('a run\'s row is written through no data door, and the MCP tools serve it to nobody', async () => {
    const tool = async (token: string, name: string, args: Row) => {
      const res = await stack.api('/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      });
      return res.text();
    };
    for (const id of ['run_stored_10', 'run_stored_11']) {
      for (const [method, path, body] of [
        ['PATCH', `/data/${RUNS}/${id}`, { flow_name: 'x' }], ['DELETE', `/data/${RUNS}/${id}`, undefined],
        ['POST', `/data/${RUNS}/batch`, { operation: 'update', records: [{ id, data: { flow_name: 'x' } }] }],
      ] as const) {
        const answer = await http(tokens.stays, method, path, body);
        expect([answer.status, answer.code], `${method} ${path}`).toEqual([405, 'OBJECT_API_METHOD_NOT_ALLOWED']);
      }
      expect(await tool(tokens.stays, 'get_record', { objectName: RUNS, recordId: id })).toContain('PERMISSION_DENIED');
    }
    for (const who of ['stays', 'clerk'] as const) {
      expect(await tool(tokens[who], 'query_records', { objectName: RUNS, limit: 40 })).toContain('PERMISSION_DENIED');
      expect(await tool(tokens[who], 'aggregate_records', { objectName: RUNS, aggregations: [{ function: 'count', alias: 'n' }] })).toContain('PERMISSION_DENIED');
    }
  });
});
