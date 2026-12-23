// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Checklist item `records-forms.encrypted-field-behavior` (#26573): the api
// clauses the field-zoo round-trip does not reach, pinned at the REST data
// door of a booted stack. `packages/objectql/src/secret-fields.test.ts` drives
// a real engine over a stub driver with no HTTP, so it is evidence of its own
// layer and never these clauses' pass (RUNNER rule 6).
//
//   acceptance[2], negative[2] — PATCHing `f_secret` back as SECRET_MASK is a
//     no-op: the stored ref is the same and it still decrypts to the original.
//   acceptance[4], negative[3] — a group-by or MIN/MAX over `f_secret` or
//     `f_password` through `POST /data/:object/query` is refused
//     (400 INVALID_FIELD), never a value distribution.
//   acceptance[3], negative[1] — with NO crypto provider, a non-empty secret
//     write is refused and nothing is persisted; a `password` write needs no
//     provider.
//   (ADR-0100, beside acceptance[4]) — the same credential columns as filter
//     and sort keys: refused 400 INVALID_FIELD for a signed-in caller, a
//     has-a-value check served; an `internal: true` column likewise at the
//     door. The seeded admin's sign-in in each `beforeAll` is the login leg.
//   acceptance[4], negative[0], negative[3] — the same rule at every analytics
//     door (query, SQL echo, dataset query and batch, the MCP dataset tools),
//     for an administrator and an ordinary member.
//
// ## Two boots
//
// The showcase, as shipped, for the field zoo's `f_secret` (Field.secret) and
// `f_password` (Field.password, ackPlaintextMasking). `bootStack` wires one
// LocalCryptoProvider, as `objectstack dev` / `serve` do.
//
// A scratch object for the fail-closed half, on a stack whose engine is left
// with no provider. No stock composition boots that way (the item's
// fixtures.knownGaps[1]) and `bootStack` always wires one, so this boot unsets
// it once after bootstrap — `engine.setCryptoProvider(undefined)`, the same
// field the host's own wiring writes — before any request is made. That is the
// engine state of a boot that never wired one; the door it is driven through
// is the real REST data door.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MCPServerPlugin } from '@objectstack/mcp';
import { AppPlugin } from '@objectstack/runtime';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { SECRET_MASK } from '@objectstack/objectql';
import { bootShowcase } from './showcase-boot.js';

const ZOO = 'showcase_field_zoo';
const SECRET = 'topsecret-value';
const PASSWORD = 'p@ssw0rd!';

type Answer = { status: number; json: any; text: string };

describe('records-forms.encrypted-field-behavior — the showcase field zoo over REST', () => {
  let stack: VerifyStack;
  let ql: any;
  let token = '';
  let projectId = '';

  const call = async (method: string, path: string, body?: unknown): Promise<Answer> => {
    const res = await stack.apiAs(token, method, path, body);
    const text = await res.text();
    let json: any = {};
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text };
  };
  /** The business row as the driver holds it — the ref, never the plaintext (an engine read masks it). */
  const storedRef = async (id: string) => {
    const [row] = await ql.getDriver(ZOO).find(ZOO, { where: { id } });
    return row?.f_secret;
  };

  beforeAll(async () => {
    stack = await bootShowcase();
    token = await stack.signIn();
    ql = await stack.kernel.getServiceAsync('objectql');
    const [project] = await stack.rows('showcase_project', {});
    projectId = String(project.id);
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  });

  it('acceptance[2], negative[2]: an echoed mask leaves the stored secret unchanged', async () => {
    const created = await call('POST', `/data/${ZOO}`, { name: 'efb-mask', f_master_detail: projectId, f_secret: SECRET });
    expect(created.status, created.text).toBe(201);
    expect(created.text).not.toContain(SECRET);
    const [row] = await stack.rows(ZOO, { name: 'efb-mask' });
    const id = String(row.id);
    const before = await storedRef(id);
    expect(String(before)).toMatch(/^secret:/);
    expect(await ql.resolveSecretField(ZOO, id, 'f_secret')).toBe(SECRET);

    const patched = await call('PATCH', `/data/${ZOO}/${id}`, { name: 'efb-mask-renamed', f_secret: SECRET_MASK });
    expect(patched.status, patched.text).toBe(200);
    const read = await call('GET', `/data/${ZOO}/${id}`);
    expect(read.status, read.text).toBe(200);
    expect((read.json.record ?? read.json).f_secret).toBe(SECRET_MASK);
    expect(read.text).not.toContain(SECRET);

    expect(await storedRef(id)).toBe(before);
    expect(await ql.resolveSecretField(ZOO, id, 'f_secret')).toBe(SECRET);
    const [renamed] = await stack.rows(ZOO, { id });
    expect(renamed.name).toBe('efb-mask-renamed');
  });

  it('acceptance[4], negative[3]: a group-by or MIN/MAX over a credential column is refused, not answered', async () => {
    const created = await call('POST', `/data/${ZOO}`, {
      name: 'efb-agg', f_master_detail: projectId, f_secret: SECRET, f_password: PASSWORD,
    });
    expect(created.status, created.text).toBe(201);
    const queries: Array<[string, unknown]> = [
      ['group by f_secret', { groupBy: ['f_secret'], aggregations: [{ function: 'count', alias: 'n' }] }],
      ['group by f_password', { groupBy: ['f_password'], aggregations: [{ function: 'count', alias: 'n' }] }],
      ['max(f_secret)', { aggregations: [{ function: 'max', field: 'f_secret', alias: 'm' }] }],
      ['min(f_password)', { aggregations: [{ function: 'min', field: 'f_password', alias: 'm' }] }],
    ];
    for (const [label, body] of queries) {
      const res = await call('POST', `/data/${ZOO}/query`, body);
      expect(res.status, `${label}: ${res.text}`).toBe(400);
      expect(res.json.code, `${label}: ${res.text}`).toBe('INVALID_FIELD');
      expect(res.text, label).not.toContain(SECRET);
      expect(res.text, label).not.toContain(PASSWORD);
    }
    // Control: the same door answers a group-by that names no credential column.
    const control = await call('POST', `/data/${ZOO}/query`, { groupBy: ['name'], aggregations: [{ function: 'count', alias: 'n' }] });
    expect(control.status, control.text).toBe(200);
  });

  // ADR-0100, the filter / sort half of the credential-column guard: the
  // aggregate refusal above extended to filter and sort keys. A signed-in admin
  // is not a system context, so every one of these is refused before the
  // driver; a has-a-value check and every other column are served.
  it('a filter or sort key on a credential column is refused; a has-a-value check is served', async () => {
    const created = await call('POST', `/data/${ZOO}`, {
      name: 'efb-pred', f_master_detail: projectId, f_secret: SECRET, f_password: PASSWORD,
    });
    expect(created.status, created.text).toBe(201);

    const refused: Array<[string, string, string, unknown?]> = [
      ['where equality', 'POST', `/data/${ZOO}/query`, { where: { f_password: PASSWORD } }],
      ['where range', 'POST', `/data/${ZOO}/query`, { where: { f_password: { $gt: 'a' } } }],
      ['where $startsWith', 'POST', `/data/${ZOO}/query`, { where: { f_password: { $startsWith: 'p' } } }],
      ['where $contains', 'POST', `/data/${ZOO}/query`, { where: { f_password: { $contains: 's' } } }],
      ['where on the secret column', 'POST', `/data/${ZOO}/query`, { where: { f_secret: { $startsWith: 'secret:' } } }],
      ['orderBy the password column', 'POST', `/data/${ZOO}/query`, { orderBy: [{ field: 'f_password', order: 'asc' }] }],
      ['list filter param', 'GET', `/data/${ZOO}?filter=${encodeURIComponent(JSON.stringify(['f_password', '=', PASSWORD]))}`],
    ];
    for (const [label, method, path, body] of refused) {
      const res = await call(method, path, body);
      expect(res.status, `${label}: ${res.text}`).toBe(400);
      expect(res.json.code, `${label}: ${res.text}`).toBe('INVALID_FIELD');
      expect(res.text, label).not.toContain(PASSWORD);
      expect(res.text, label).not.toContain(SECRET);
    }

    const presence = await call('POST', `/data/${ZOO}/query`, { where: { name: 'efb-pred', f_password: { $null: false } } });
    expect(presence.status, presence.text).toBe(200);
    expect(presence.json.records.map((r: any) => r.name)).toEqual(['efb-pred']);
    expect(presence.text).not.toContain(PASSWORD);
    const unset = await call('POST', `/data/${ZOO}/query`, { where: { name: 'efb-pred', f_password: null } });
    expect(unset.status, unset.text).toBe(200);
    expect(unset.json.records).toHaveLength(0);

    const control = await call('POST', `/data/${ZOO}/query`, { where: { name: 'efb-pred' }, orderBy: [{ field: 'name', order: 'asc' }] });
    expect(control.status, control.text).toBe(200);
    expect(control.json.records).toHaveLength(1);
  });
});

// ── fail-closed: no crypto provider ──────────────────────────────────────

const VAULT = 'efb_vault';

const efbStack = defineStack({
  manifest: {
    id: 'com.dogfood.encrypted-field-behavior', namespace: 'efb', version: '0.0.0', type: 'app',
    name: 'Encrypted field fail-closed fixture', description: 'A secret and a password field on one object.',
  },
  objects: [
    ObjectSchema.create({
      name: VAULT, label: 'Vault', pluralLabel: 'Vaults', sharingModel: 'public_read_write',
      fields: {
        name: Field.text({ label: 'Name', required: true }),
        token: Field.secret({ label: 'Token' }),
        pin: Field.password({ label: 'PIN', ackPlaintextMasking: true }),
        digest: Field.text({ label: 'Digest', internal: true }),
      },
    }),
  ],
} as never);

describe('records-forms.encrypted-field-behavior — fail-closed with no crypto provider', () => {
  let stack: VerifyStack;
  let token = '';

  beforeAll(async () => {
    stack = await bootStack(efbStack);
    const engine = (await stack.kernel.getServiceAsync('objectql')) as { setCryptoProvider(p: unknown): void };
    engine.setCryptoProvider(undefined);
    token = await stack.signIn();
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
  });

  it('acceptance[3], negative[1]: a non-empty secret write is refused and nothing is persisted', async () => {
    const res = await stack.apiAs(token, 'POST', `/data/${VAULT}`, { name: 'efb-closed', token: 'x-cleartext' });
    const text = await res.text();
    // The engine's fail-closed throw is a plain Error, so REST answers its sanitised
    // terminal branch: a refusal, with the message kept server-side.
    expect(res.status, text).toBe(500);
    expect(JSON.parse(text).code).toBe('INTERNAL_ERROR');
    expect(text).not.toContain('x-cleartext');
    expect(await stack.rows(VAULT, { name: 'efb-closed' })).toHaveLength(0);
    const list = await stack.apiAs(token, 'GET', `/data/${VAULT}`);
    expect(await list.text()).not.toContain('x-cleartext');
  });

  it('acceptance[3]: a password write needs no provider — stored, and masked on read', async () => {
    const res = await stack.apiAs(token, 'POST', `/data/${VAULT}`, { name: 'efb-pin', pin: '4242-pin' });
    expect(res.status, await res.clone().text()).toBe(201);
    const [row] = await stack.rows(VAULT, { name: 'efb-pin' });
    expect(row, 'the password write is stored').toBeTruthy();
    const read = await stack.apiAs(token, 'GET', `/data/${VAULT}/${row.id}`);
    const body: any = await read.json();
    expect((body.record ?? body).pin).toBe(SECRET_MASK);
  });

  it('a sort or filter key on a password or an `internal: true` column is refused at the REST door', async () => {
    const res = await stack.apiAs(token, 'POST', `/data/${VAULT}`, { name: 'efb-keys', pin: '7777-pin', digest: 'd-7777' });
    expect(res.status, await res.clone().text()).toBe(201);
    const bodies: Array<[string, unknown]> = [
      ['orderBy pin', { orderBy: [{ field: 'pin', order: 'desc' }] }],
      ['where pin', { where: { pin: { $startsWith: '7' } } }],
      ['orderBy digest', { orderBy: [{ field: 'digest', order: 'desc' }] }],
      ['where digest', { where: { digest: 'd-7777' } }],
    ];
    for (const [label, body] of bodies) {
      const answer = await stack.apiAs(token, 'POST', `/data/${VAULT}/query`, body);
      const text = await answer.text();
      expect(answer.status, `${label}: ${text}`).toBe(400);
      expect(JSON.parse(text).code, `${label}: ${text}`).toBe('INVALID_FIELD');
      expect(text, label).not.toContain('7777-pin');
      expect(text, label).not.toContain('d-7777');
    }
    // Control: the same door sorts and filters by a plain column.
    const control = await stack.apiAs(token, 'POST', `/data/${VAULT}/query`, {
      where: { name: 'efb-keys' }, orderBy: [{ field: 'name', order: 'asc' }],
    });
    expect(control.status, await control.clone().text()).toBe(200);
  });
});

// ── the analytics doors ──────────────────────────────────────────────────

const CRED = 'efbd_vault';
const SLIP = 'efbd_slip';
const READER_SET = 'efbd_reader';
const PIN = '9191-pin';
const TOKEN = 'token-9191';

const dimension = (name: string, field: string) => ({ name, label: name, field, type: 'string' as const });
const ROWS_MEASURE = { name: 'row_count', label: 'Rows', aggregate: 'count' as const };

/** Two objects joined by a lookup, and one saved dataset per way a dataset can name a credential column. */
const credentialStack = defineStack({
  manifest: {
    id: 'com.dogfood.encrypted-field-analytics', namespace: 'efbd', version: '0.0.0', type: 'app',
    name: 'Encrypted field analytics fixture', description: 'Credential columns behind the analytics doors.',
  },
  objects: [
    ObjectSchema.create({
      name: CRED, label: 'Vault', pluralLabel: 'Vaults', sharingModel: 'public_read_write',
      fields: {
        name: Field.text({ label: 'Name', required: true }),
        tier: Field.text({ label: 'Tier' }),
        token: Field.secret({ label: 'Token' }),
        pin: Field.password({ label: 'PIN', ackPlaintextMasking: true }),
      },
    }),
    ObjectSchema.create({
      name: SLIP, label: 'Slip', pluralLabel: 'Slips', sharingModel: 'public_read_write',
      fields: { name: Field.text({ label: 'Name', required: true }), vault: Field.lookup(CRED, { label: 'Vault' }) },
    }),
  ],
  // The member's only grant on the two objects.
  permissions: [{
    name: READER_SET, label: 'Vault reader', objects: { [CRED]: { allowRead: true }, [SLIP]: { allowRead: true } }, fields: {},
  }],
  datasets: [
    {
      name: 'efbd_mixed', label: 'Mixed', object: CRED,
      dimensions: [dimension('tier', 'tier'), dimension('sealed', 'pin')],
      measures: [ROWS_MEASURE, { name: 'with_pin', label: 'With a PIN', aggregate: 'count', filter: { pin: { $null: false } } }],
    },
    { name: 'efbd_filtered', label: 'Filtered', object: CRED, filter: { pin: { $startsWith: '9' } }, dimensions: [], measures: [ROWS_MEASURE] },
  ],
} as never);

describe('records-forms.encrypted-field-behavior — a credential column at the analytics doors', () => {
  let stack: VerifyStack;
  const tokens: Record<string, string> = {};

  const post = async (persona: string, path: string, body: unknown): Promise<Answer> => {
    const res = await stack.apiAs(tokens[persona]!, 'POST', path, body);
    const text = await res.text();
    let json: any = {};
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text };
  };
  const codeOf = (json: any) => json?.error?.code ?? json?.code;
  const query = (body: Record<string, unknown>) => (p: string) => post(p, '/analytics/query', { measures: ['count'], ...body });
  const inline = (extra: Record<string, unknown>, selection: Record<string, unknown> = {}) => (p: string) =>
    post(p, '/analytics/dataset/query', {
      dataset: { name: 'efbd_inline', label: 'Inline', object: CRED, dimensions: [], measures: [ROWS_MEASURE], ...extra },
      selection: { measures: ['row_count'], ...selection },
    });
  const tool = async (persona: string, name: string, args: Record<string, unknown>) => {
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${tokens[persona]}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const rpc: any = await res.json();
    expect(rpc.error, JSON.stringify(rpc.error)).toBeUndefined();
    return { isError: rpc.result?.isError === true, text: String(rpc.result?.content?.[0]?.text ?? '') };
  };

  /** The rule's answer: the data door's envelope, locating the field, and no stored value. */
  const expectRefused = (label: string, res: Answer, field: string) => {
    expect(res.status, `${label}: ${res.text}`).toBe(400);
    expect(codeOf(res.json), `${label}: ${res.text}`).toBe('INVALID_FIELD');
    expect(res.text, label).toContain(field);
    expect(res.text, label).not.toContain(PIN);
    expect(res.text, label).not.toMatch(/secret:/);
  };

  beforeAll(async () => {
    stack = await bootShowcase({
      extraPlugins: [new AppPlugin(credentialStack), new MCPServerPlugin()],
    });
    tokens.admin = await stack.signIn();
    tokens.member = await stack.signUp('efb.analytics@verify.test');
    for (const row of [{ name: 'a', tier: 'gold', pin: PIN, token: TOKEN }, { name: 'b', tier: 'gold' }]) {
      const res = await post('admin', `/data/${CRED}`, row);
      expect(res.status, res.text).toBe(201);
    }
    const ql: any = await stack.kernel.getServiceAsync('objectql');
    const member = await ql.findOne('sys_user', { where: { email: 'efb.analytics@verify.test' }, context: { isSystem: true } });
    await ql.insert('sys_user_permission_set', { user_id: member.id, permission_set: READER_SET }, { context: { isSystem: true } });
    const [vault] = await stack.rows(CRED, { name: 'a' });
    const slip = await post('admin', `/data/${SLIP}`, { name: 's', vault: vault.id });
    expect(slip.status, slip.text).toBe(201);
  }, 240_000);

  afterAll(async () => {
    await stack?.stop();
  });

  const POSITIONS: Array<[string, string, (persona: string) => Promise<Answer>]> = [
    ['dimension', 'pin', query({ cube: CRED, dimensions: ['pin'] })],
    ['qualified dimension', 'pin', query({ cube: CRED, dimensions: [`${CRED}.pin`] })],
    ['dimension on the secret column', 'token', query({ cube: CRED, dimensions: ['token'] })],
    ['time dimension', 'pin', query({ cube: CRED, timeDimensions: [{ dimension: 'pin', granularity: 'month' }] })],
    ['time dimension window', 'pin', query({ cube: CRED, timeDimensions: [{ dimension: 'pin', dateRange: ['2000-01-01', '2100-01-01'] }] })],
    ['min', 'pin', query({ cube: CRED, measures: ['pin_min'] })],
    ['max', 'pin', query({ cube: CRED, measures: ['pin_max'] })],
    ['count distinct', 'pin', query({ cube: CRED, measures: ['pin_count_distinct'] })],
    ['where equality', 'pin', query({ cube: CRED, where: { pin: PIN } })],
    ['where $startsWith', 'pin', query({ cube: CRED, where: { pin: { $startsWith: '9' } } })],
    ['where under $and/$or/$not', 'pin', query({ cube: CRED, where: { $or: [{ tier: 'x' }, { $and: [{ $not: { pin: { $gt: '1' } } }] }] } })],
    ['where presence beside a comparison', 'pin', query({ cube: CRED, where: { pin: { $null: false, $gt: '1' } } })],
    ['where { $field } comparand', 'pin', query({ cube: CRED, where: { tier: { $lt: { $field: 'pin' } } } })],
    ['where empty $nin', 'pin', query({ cube: CRED, where: { pin: { $nin: [] } } })],
    ['where empty $in', 'pin', query({ cube: CRED, where: { pin: { $in: [] } } })],
    ['order', 'pin', query({ cube: CRED, dimensions: ['tier'], order: { pin: 'asc' } })],
    ['hop dimension', 'pin', query({ cube: SLIP, dimensions: ['vault.pin'] })],
    ['hop where', 'pin', query({ cube: SLIP, where: { 'vault.pin': PIN } })],
    ['nested relation where', 'pin', query({ cube: SLIP, where: { vault: { pin: PIN } } })],
    ['SQL echo', 'pin', (p) => post(p, '/analytics/sql', { cube: CRED, measures: ['count'], dimensions: ['pin'] })],
    ['inline dataset dimension', 'pin', inline({ dimensions: [dimension('sealed', 'pin')] }, { dimensions: ['sealed'] })],
    ['inline dataset measure', 'pin', inline({ measures: [{ name: 'row_count', label: 'R', aggregate: 'count_distinct', field: 'pin' }] })],
    ['inline dataset measure filter', 'pin', inline({ measures: [{ ...ROWS_MEASURE, filter: { pin: PIN } }] })],
    ['inline dataset filter', 'pin', inline({ filter: { pin: PIN } })],
    ['runtime filter', 'pin', inline({}, { runtimeFilter: { pin: PIN } })],
    ['saved dataset dimension', 'pin', (p) => post(p, '/analytics/dataset/query', { datasetName: 'efbd_mixed', selection: { measures: ['row_count'], dimensions: ['sealed'] } })],
    ['saved dataset filter', 'pin', (p) => post(p, '/analytics/dataset/query', { datasetName: 'efbd_filtered', selection: { measures: ['row_count'] } })],
  ];

  for (const persona of ['admin', 'member']) {
    it.each(POSITIONS)(`${persona} — %s is refused as the data door refuses it`, async (label, field, call) => {
      expectRefused(label, await call(persona), field);
    });

    it(`${persona} — a dataset batch and the MCP dataset tools give the same answer`, async () => {
      const batch = await post(persona, '/analytics/dataset/query/batch', {
        queries: [
          { datasetName: 'efbd_mixed', selection: { measures: ['row_count'], dimensions: ['sealed'] } },
          { datasetName: 'efbd_mixed', selection: { measures: ['row_count'], dimensions: ['tier'] } },
        ],
      });
      const [refused, served] = batch.json.data.results;
      expect([refused.status, refused.error?.code], batch.text).toEqual([400, 'INVALID_FIELD']);
      expect(served.data?.rows, batch.text).toHaveLength(1);
      expect(batch.text).not.toContain(PIN);

      const viaTool = await tool(persona, 'query_dataset', {
        datasetName: 'efbd_mixed', selection: { measures: ['row_count'], dimensions: ['sealed'] },
      });
      expect(viaTool.isError, viaTool.text).toBe(true);
      expect(viaTool.text).toContain('INVALID_FIELD');
      expect(viaTool.text).not.toContain(PIN);

      const listed = await tool(persona, 'list_datasets', { terms: ['mixed'] });
      expect(listed.isError, listed.text).toBe(false);
      expect(listed.text).toContain('efbd_mixed');
      expect(listed.text).not.toContain('sealed');
    });

    it(`${persona} — CONTROL: a count, a has-a-value check and every other column are served`, async () => {
      const count = async (body: Record<string, unknown>) => {
        const res = await query({ cube: CRED, ...body })(persona);
        expect(res.status, res.text).toBe(200);
        expect(res.text).not.toContain(PIN);
        return Number((res.json.data?.rows ?? res.json.rows)[0].count);
      };
      expect(await count({})).toBe(2);
      expect(await count({ dimensions: ['tier'] })).toBe(2);
      expect(await count({ where: { pin: { $null: false } } })).toBe(1);
      expect(await count({ where: { pin: null } })).toBe(1);
      expect(await count({ where: { $not: { pin: null } } })).toBe(1);
      const saved = await post(persona, '/analytics/dataset/query', { datasetName: 'efbd_mixed', selection: { measures: ['row_count', 'with_pin'] } });
      expect(saved.status, saved.text).toBe(200);
      const [row] = saved.json.data?.rows ?? saved.json.rows;
      expect([Number(row.row_count), Number(row.with_pin)]).toEqual([2, 1]);
    });
  }
});
