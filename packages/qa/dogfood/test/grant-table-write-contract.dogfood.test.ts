// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#26571] `access-security.grant-table-write-contract`, acceptance[1] and
// acceptance[3], through the REST data door on the stock showcase.
//
// The plugin-security engine pins (`grant-permission-set-name.test.ts`,
// `granted-by-writer-provenance.test.ts`) prove the contract on a real engine
// and read the thrown error through `resolveThrownHttpError`. The item's
// clauses are scored at the `api` oracle, so this file writes the grant table
// the way an administrator does — `POST /data/sys_user_permission_set` — and
// reads the answer the wire carries:
//
//   - acceptance[1]: a grant naming the retired `permission_set_id` column is
//     400 INVALID_FIELD; a second identical grant is 409 UNIQUE_VIOLATION;
//   - acceptance[3]: a grant naming someone else as `granted_by` stores the
//     caller.
//
// acceptance[2] (the inverted window) is pinned beside the window semantics in
// `permission-set-assignment-window.dogfood.test.ts`. acceptance[4] is the
// walled-boot leg (knownGaps).
//
// [ADR-0090 D10] The second top-level block: a grant is a person's, and an
// agent ceiling set is not a person's set, so every write door of the grant
// table refuses an assignment naming one, for an administrator too — the
// engine pins are `agent-ceiling-grant-refusal.test.ts` in plugin-security.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { MCP_AGENT_PERMISSION_SETS, MCP_AGENT_PERMISSION_SET_READ } from '@objectstack/spec/ai';
import { bootShowcase } from './showcase-boot.js';
import { catalogPermissionSet } from './catalog-permission-set.js';

const SYS = { isSystem: true } as const;
const GRANTS = '/data/sys_user_permission_set';
const SET = 'showcase_auditor';
/** What every direct grant states: when it ends, and why. */
const TERMS = { valid_until: '2099-01-01T00:00:00.000Z', reason: 'QA fixture grant' };

const codeOf = (body: any) => body?.code ?? body?.error?.code;
const idOf = (b: any) => b?.id ?? b?.record?.id ?? b?.data?.id;

// One showcase boot for the file: each block below signs up its own users and
// judges only the grants it wrote for them.
let stack: VerifyStack;
let ql: any;
let admin: string;

beforeAll(async () => {
  stack = await bootShowcase();
  admin = await stack.signIn();
  ql = await stack.kernel.getServiceAsync('objectql');
}, 120_000);

afterAll(async () => {
  await stack?.stop();
});

describe('the grant table\'s write contract over the REST data door', () => {
  let adminId: string;
  const uid: Record<string, string> = {};

  const userIdOf = async (email: string) => String((await ql.findOne('sys_user', { where: { email }, context: SYS }))?.id ?? '');

  beforeAll(async () => {
    const session = (await (await stack.apiAs(admin, 'GET', '/auth/get-session')).json()) as any;
    adminId = String(session?.user?.id ?? '');
    expect(adminId, 'the admin has an id').toBeTruthy();
    expect(await catalogPermissionSet(ql, SET), `${SET} is served by the catalog`).toBeTruthy();
    for (const who of ['dup', 'retired', 'provenance', 'granter']) {
      const email = `grant-contract-${who}@verify.test`;
      await stack.signUp(email);
      uid[who] = await userIdOf(email);
      expect(uid[who], `${who} signed up`).toBeTruthy();
    }
  }, 120_000);

  it('acceptance[1]: a grant naming the retired permission_set_id column is 400 INVALID_FIELD, and nothing is stored', async () => {
    const res = await stack.apiAs(admin, 'POST', GRANTS, { user_id: uid.retired, permission_set_id: SET, ...TERMS });
    const body = await res.json();
    expect([res.status, codeOf(body)], JSON.stringify(body)).toEqual([400, 'INVALID_FIELD']);
    expect(JSON.stringify(body), 'the refusal names the column').toContain('permission_set_id');
    expect(await ql.find('sys_user_permission_set', { where: { user_id: uid.retired }, context: SYS })).toEqual([]);
  });

  it('acceptance[1]: a second identical grant is 409 UNIQUE_VIOLATION, and one row stands', async () => {
    const first = await stack.apiAs(admin, 'POST', GRANTS, { user_id: uid.dup, permission_set: SET, ...TERMS });
    expect(first.status, await first.clone().text()).toBe(201);
    const second = await stack.apiAs(admin, 'POST', GRANTS, { user_id: uid.dup, permission_set: SET, ...TERMS });
    const body = await second.json();
    expect([second.status, codeOf(body)], JSON.stringify(body)).toEqual([409, 'UNIQUE_VIOLATION']);
    expect(await ql.find('sys_user_permission_set', { where: { user_id: uid.dup }, context: SYS })).toHaveLength(1);
  });

  it('acceptance[3]: a grant naming ANOTHER user as granted_by stores the caller', async () => {
    const res = await stack.apiAs(admin, 'POST', GRANTS, {
      user_id: uid.provenance, permission_set: SET, granted_by: uid.granter, ...TERMS,
    });
    expect(res.status, await res.clone().text()).toBe(201);
    const id = idOf(await res.json());
    expect(id, 'the created grant id').toBeTruthy();

    const read = await stack.apiAs(admin, 'GET', `${GRANTS}/${id}`);
    expect(read.status).toBe(200);
    const row = (await read.json()) as any;
    expect((row?.record ?? row?.data ?? row)?.granted_by, 'the wire read-back names the writer').toBe(adminId);
    const stored = await ql.findOne('sys_user_permission_set', { where: { id }, context: SYS });
    expect(stored?.granted_by, 'and so does the stored row').toBe(adminId);
  });
});

describe('a grant naming an agent ceiling set is refused at every write door of the grant table', () => {
  let personId: string;
  let grantId: string;

  /** The field errors the wire carries, wherever the door nests them. */
  const fieldsOf = (body: any): any[] =>
    body?.error?.details?.fields ?? body?.details?.fields ?? body?.fields ?? [];
  /** A refused grant write's identifying answer: 400 VALIDATION_FAILED, `invalid_value` at `permission_set`. */
  const expectRefused = async (res: Response, setName: string, label: string) => {
    const body = await res.json();
    expect([res.status, codeOf(body)], `${label}: ${JSON.stringify(body)}`).toEqual([400, 'VALIDATION_FAILED']);
    expect(fieldsOf(body)[0], `${label}: ${JSON.stringify(body)}`).toMatchObject({
      field: 'permission_set', code: 'invalid_value', value: setName,
    });
  };
  const ceilingGrantsOf = async (userId: string) =>
    ((await ql.find('sys_user_permission_set', { where: { user_id: userId }, context: SYS })) as any[])
      .filter((g) => (MCP_AGENT_PERMISSION_SETS as readonly string[]).includes(String(g?.permission_set)));

  beforeAll(async () => {
    // The stock catalog serves every agent ceiling set, so the refusal below is
    // this rule's and never the catalog's `reference_not_found`.
    for (const name of MCP_AGENT_PERMISSION_SETS) {
      expect(await catalogPermissionSet(ql, name), `${name} is served by the catalog`).toBeTruthy();
    }
    const email = 'grant-contract-agent-ceiling@verify.test';
    await stack.signUp(email);
    personId = String((await ql.findOne('sys_user', { where: { email }, context: SYS }))?.id ?? '');
    expect(personId, 'the person signed up').toBeTruthy();
    // A person grant to rename on the update doors.
    const res = await stack.apiAs(admin, 'POST', GRANTS, { user_id: personId, permission_set: SET, ...TERMS });
    expect(res.status, await res.clone().text()).toBe(201);
    grantId = String(idOf(await res.json()) ?? '');
    expect(grantId, 'the person grant id').toBeTruthy();
  }, 120_000);

  it('POST /data/sys_user_permission_set refuses each agent ceiling set from an administrator, and stores none', async () => {
    for (const name of MCP_AGENT_PERMISSION_SETS) {
      await expectRefused(await stack.apiAs(admin, 'POST', GRANTS, { user_id: personId, permission_set: name, ...TERMS }), name, name);
    }
    expect(await ceilingGrantsOf(personId)).toEqual([]);
  });

  it('PATCH /data/sys_user_permission_set/:id refuses renaming a grant to an agent ceiling set, and the grant keeps its set', async () => {
    await expectRefused(
      await stack.apiAs(admin, 'PATCH', `${GRANTS}/${grantId}`, { permission_set: MCP_AGENT_PERMISSION_SET_READ }),
      MCP_AGENT_PERMISSION_SET_READ, 'PATCH',
    );
    const stored = await ql.findOne('sys_user_permission_set', { where: { id: grantId }, context: SYS });
    expect(stored?.permission_set).toBe(SET);
  });

  it('createMany and the cross-object batch refuse a row naming an agent ceiling set with the whole envelope, and store none', async () => {
    const row = { user_id: personId, permission_set: MCP_AGENT_PERMISSION_SET_READ };
    await expectRefused(
      await stack.apiAs(admin, 'POST', `${GRANTS}/createMany`, [row]), MCP_AGENT_PERMISSION_SET_READ, 'createMany',
    );
    await expectRefused(
      await stack.apiAs(admin, 'POST', '/batch', {
        operations: [{ action: 'create', object: 'sys_user_permission_set', data: row }],
      }),
      MCP_AGENT_PERMISSION_SET_READ, '/batch',
    );
    expect(await ceilingGrantsOf(personId)).toEqual([]);
  });

  it('updateMany and the per-object batch fail the row naming an agent ceiling set in their per-row report, and store none', async () => {
    // These two doors answer a per-row outcome report: the request is `207`
    // (a row failed), and the refused row carries the single-record door's
    // code and status.
    const doors: Array<[string, () => Promise<Response>]> = [
      ['updateMany', () => stack.apiAs(admin, 'POST', `${GRANTS}/updateMany`, {
        records: [{ id: grantId, data: { permission_set: MCP_AGENT_PERMISSION_SET_READ } }],
      })],
      ['batch create', () => stack.apiAs(admin, 'POST', `${GRANTS}/batch`, {
        operation: 'create', records: [{ data: { user_id: personId, permission_set: MCP_AGENT_PERMISSION_SET_READ } }],
      })],
    ];
    for (const [door, call] of doors) {
      const res = await call();
      const body = (await res.json()) as any;
      const text = JSON.stringify(body);
      expect(res.status, `${door}: ${text}`).toBe(207);
      expect(body, `${door}: ${text}`).toMatchObject({ success: false, total: 1, succeeded: 0, failed: 1 });
      expect(body.results?.[0]?.errors?.[0], `${door}: ${text}`).toMatchObject({ code: 'VALIDATION_FAILED', httpStatus: 400 });
    }
    expect(await ceilingGrantsOf(personId)).toEqual([]);
    const stored = await ql.findOne('sys_user_permission_set', { where: { id: grantId }, context: SYS });
    expect(stored?.permission_set).toBe(SET);
  });

  it('both import doors fail a row naming an agent ceiling set at permission_set, and store none', async () => {
    type Row = { ok: boolean; action: string; code?: string; field?: string };
    const rows = [{ user_id: personId, permission_set: MCP_AGENT_PERMISSION_SET_READ }];
    const sync = await stack.apiAs(admin, 'POST', `${GRANTS}/import`, { format: 'json', rows });
    expect(sync.status, await sync.clone().text()).toBe(200);
    const [syncRow] = ((await sync.json()) as { results: Row[] }).results;
    expect(syncRow, JSON.stringify(syncRow)).toMatchObject({ ok: false, action: 'failed', code: 'invalid_value', field: 'permission_set' });

    const job = await stack.apiAs(admin, 'POST', `${GRANTS}/import/jobs`, { format: 'json', rows });
    expect(job.status, await job.clone().text()).toBe(201);
    const { jobId } = (await job.json()) as { jobId: string };
    let jobRows: Row[] | undefined;
    for (let i = 0; i < 400 && !jobRows; i++) {
      const body: any = await (await stack.apiAs(admin, 'GET', `/data/import/jobs/${jobId}/results`)).json();
      if (body.status === 'succeeded' || body.status === 'failed') jobRows = body.results;
      else await new Promise((r) => setTimeout(r, 25));
    }
    expect(jobRows?.[0], JSON.stringify(jobRows)).toMatchObject({ ok: false, action: 'failed', code: 'invalid_value', field: 'permission_set' });
    expect(await ceilingGrantsOf(personId)).toEqual([]);
  });
});

// The control beside this one, Create User with a set and neither term, is
// `create-user-permission-set.dogfood.test.ts` G1.
describe('a set given to a person directly states when it ends and why, at every write door of the grant table', () => {
  let personId: string;
  const NEITHER = [['valid_until', 'required'], ['reason', 'required']];

  const fieldsOf = (body: any): any[] =>
    body?.error?.details?.fields ?? body?.details?.fields ?? body?.fields ?? [];
  const expectRefused = async (res: Response, faults: string[][], label: string) => {
    const body = await res.json();
    expect([res.status, codeOf(body)], `${label}: ${JSON.stringify(body)}`).toEqual([400, 'VALIDATION_FAILED']);
    expect(fieldsOf(body).map((f) => [f.field, f.code]), `${label}: ${JSON.stringify(body)}`).toEqual(faults);
  };
  const grantsOf = async (userId: string): Promise<any[]> =>
    ql.find('sys_user_permission_set', { where: { user_id: userId }, context: SYS });

  beforeAll(async () => {
    const email = 'grant-terms@verify.test';
    await stack.signUp(email);
    personId = String((await ql.findOne('sys_user', { where: { email }, context: SYS }))?.id ?? '');
    expect(personId, 'the person signed up').toBeTruthy();
  }, 120_000);

  it('POST, createMany and /batch refuse a grant with neither, and store none', async () => {
    const row = { user_id: personId, permission_set: SET };
    await expectRefused(await stack.apiAs(admin, 'POST', GRANTS, row), NEITHER, 'POST');
    await expectRefused(await stack.apiAs(admin, 'POST', `${GRANTS}/createMany`, [row]), NEITHER, 'createMany');
    await expectRefused(await stack.apiAs(admin, 'POST', '/batch', {
      operations: [{ action: 'create', object: 'sys_user_permission_set', data: row }],
    }), NEITHER, '/batch');
    await expectRefused(await stack.apiAs(admin, 'POST', GRANTS, { ...row, reason: TERMS.reason }), [NEITHER[0]], 'no end date');
    await expectRefused(await stack.apiAs(admin, 'POST', GRANTS, { ...row, valid_until: TERMS.valid_until }), [NEITHER[1]], 'no reason');
    expect(await grantsOf(personId)).toEqual([]);
  });

  it('a body cannot claim to be the start of an account', async () => {
    const context = { accountCreationGrant: personId, 'objectstack.core.accountCreationGrant': personId };
    const res = await stack.apiAs(admin, 'POST', '/batch', {
      context, operations: [{ action: 'create', object: 'sys_user_permission_set', data: { user_id: personId, permission_set: SET }, context, options: { context } }],
    });
    expect(res.status, await res.clone().text()).toBe(400);
    expect(await grantsOf(personId)).toEqual([]);
  });

  it('PATCH refuses clearing either one; an earlier end date lands', async () => {
    const created = await stack.apiAs(admin, 'POST', GRANTS, { user_id: personId, permission_set: SET, ...TERMS });
    expect(created.status, await created.clone().text()).toBe(201);
    const id = String(idOf(await created.json()));
    await expectRefused(await stack.apiAs(admin, 'PATCH', `${GRANTS}/${id}`, { valid_until: null, reason: null }), NEITHER, 'PATCH');
    const early = await stack.apiAs(admin, 'PATCH', `${GRANTS}/${id}`, { valid_until: '2098-01-01T00:00:00.000Z' });
    expect(early.status, await early.clone().text()).toBe(200);
    const [stored] = await grantsOf(personId);
    expect([new Date(stored.valid_until).toISOString(), stored.reason]).toEqual(['2098-01-01T00:00:00.000Z', TERMS.reason]);
  });
});

// [ADR-0090 D10] The same rule on every other door that gives a person a set:
// a position (its definition at the metadata door, its assignment at the data
// door) and a seed. The engine pins are `agent-ceiling-grant-refusal.test.ts`.
describe('an agent ceiling set reaches no person through a position or a seed', () => {
  const PKG = 'app.agentceilingdoors';
  const CEILING = MCP_AGENT_PERMISSION_SET_READ;
  let personId: string;
  let personToken: string;

  const fieldsOf = (body: any): any[] =>
    body?.error?.details?.fields ?? body?.details?.fields ?? body?.fields ?? [];
  const expectRefused = async (res: Response, field: string, value: string, label: string) => {
    const body = await res.json();
    expect([res.status, codeOf(body)], `${label}: ${JSON.stringify(body)}`).toEqual([400, 'VALIDATION_FAILED']);
    expect(fieldsOf(body)[0], `${label}: ${JSON.stringify(body)}`).toMatchObject({ field, code: 'invalid_value', value });
  };

  beforeAll(async () => {
    const email = 'grant-contract-agent-ceiling-doors@verify.test';
    personToken = await stack.signUp(email);
    personId = String((await ql.findOne('sys_user', { where: { email }, context: SYS }))?.id ?? '');
    expect(personId, 'the person signed up').toBeTruthy();
    const created = await stack.apiAs(admin, 'POST', '/packages', {
      manifest: { id: PKG, name: 'Agent ceiling doors', version: '0.1.0', type: 'app', namespace: 'agentceil' },
    });
    expect(created.status, await created.clone().text()).toBe(201);
  }, 120_000);

  it('the metadata door refuses a position whose definition names an agent ceiling set, active and draft, and stores neither', async () => {
    const body = { name: 'agent_ceiling_position', label: 'Agent ceiling', permissionSets: [SET, CEILING] };
    await expectRefused(await stack.apiAs(admin, 'PUT', '/meta/position/agent_ceiling_position', body), 'permissionSets', CEILING, 'active');
    await expectRefused(
      await stack.apiAs(admin, 'PUT', `/meta/position/agent_ceiling_position?mode=draft&package=${PKG}`, body),
      'permissionSets', CEILING, 'draft',
    );
    const read = await stack.apiAs(admin, 'GET', '/meta/position/agent_ceiling_position');
    expect(read.status, 'no such position was stored').toBe(404);
  });

  it('control: a position naming a person set is saved, assigned, and its holder holds that set', async () => {
    // [#38174] A new item is created into a writable package (ADR-0070 D1).
    const saved = await stack.apiAs(admin, 'PUT', `/meta/position/person_set_position?package=${PKG}`, {
      name: 'person_set_position', label: 'Person set', permissionSets: [SET],
    });
    expect(saved.status, await saved.clone().text()).toBe(200);
    const assigned = await stack.apiAs(admin, 'POST', '/data/sys_user_position', { user_id: personId, position: 'person_set_position' });
    expect(assigned.status, await assigned.clone().text()).toBe(201);
  });

  it('the data door refuses assigning a position a package declares with an agent ceiling set, and stores nothing', async () => {
    // A definition declared in code never meets the metadata door: registered
    // the way a package's declaration reaches the catalog.
    ql.registry.registerItem(
      'position', { name: 'declared_ceiling_position', label: 'Declared', permissionSets: [CEILING] }, 'name', 'app.declared-ceiling',
    );
    const res = await stack.apiAs(admin, 'POST', '/data/sys_user_position', { user_id: personId, position: 'declared_ceiling_position' });
    await expectRefused(res, 'position', 'declared_ceiling_position', 'assignment');
    expect(await ql.find('sys_user_position', { where: { user_id: personId, position: 'declared_ceiling_position' }, context: SYS })).toEqual([]);
  });

  it('a published seed granting an agent ceiling set stores no grant, and a person-set seed does', async () => {
    const seed = (name: string, set: string) => stack.apiAs(admin, 'PUT', `/meta/seed/${name}?mode=draft&package=${PKG}`, {
      object: 'sys_user_permission_set', externalId: ['user_id', 'permission_set'], records: [{ user_id: personId, permission_set: set }],
    });
    expect((await seed('agent_ceiling_grant_seed', CEILING)).status).toBe(200);
    expect((await seed('person_set_grant_seed', SET)).status).toBe(200);
    const published = await stack.apiAs(admin, 'POST', `/packages/${PKG}/publish-drafts`, {});
    expect(published.status, await published.clone().text()).toBe(200);
    const grants = (await ql.find('sys_user_permission_set', { where: { user_id: personId }, context: SYS })) as any[];
    expect(grants.map((g) => g.permission_set)).toContain(SET);
    expect(grants.filter((g) => (MCP_AGENT_PERMISSION_SETS as readonly string[]).includes(String(g.permission_set)))).toEqual([]);
  });

  it('control: the person resolves the person set and no agent ceiling set', async () => {
    const res = await stack.apiAs(personToken, 'GET', '/auth/me/permissions');
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    const sets: string[] = (body?.data ?? body)?.permissionSets ?? [];
    expect(sets).toContain(SET);
    expect(sets.filter((s) => (MCP_AGENT_PERMISSION_SETS as readonly string[]).includes(s))).toEqual([]);
  });
});
