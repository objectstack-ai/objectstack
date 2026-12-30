// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41614] The batch upsert that names its records by `matchFields`, measured
 * through the real protocol (`batchData`) over a real `ObjectQL` and SQL
 * driver, with the real `SecurityPlugin` middleware in front of it — the pins
 * ruling 7777750322 lists (a)–(g), from permission analysis 7775922063.
 *
 * The match is the import's (`@objectstack/core` `match-key.ts`) and runs as
 * the CALLER, under the batch loop's own context (the transaction's in the
 * atomic arm). What each pin holds:
 *
 *  (a) a match the caller cannot read (row-level policy) is no match: the row
 *      takes the create arm, and on a unique key it gets exactly the refusal a
 *      plain batch create of the same row gets — nothing more;
 *  (b) a key field the caller cannot read (hidden) or reads only masked is
 *      refused, and nothing is written;
 *  (c) a match with create but no edit is refused (no insert instead), and a
 *      miss with edit but no create is refused;
 *  (d) the same key in another organization is not matched;
 *  (e) atomic: a later row sees an earlier row's create, and a failure rolls
 *      every row back;
 *  (f) two visible matches fail the row `AMBIGUOUS_MATCH`;
 *  (g) one key twice in a request fails every such row `DUPLICATE_MATCH_KEY`,
 *      and none of them is written;
 *  (h) record 7787639223: a key set the object does not declare unique (a
 *      unique field, or the exact fields of a unique index) is refused before
 *      any row, and a blank key is a row error, never a create.
 *
 * E1, record 7787619400: matching needs object read — a caller without it
 * is refused and nothing is written. The read check comes before match
 * planning: one `403 PERMISSION_DENIED` for the request, before any row and
 * before any planning refusal, and in the planning a key field the caller
 * cannot read is refused as an undeclared one is.
 *
 * R-c, ruling 7792937708 on #39764: a row whose match value is an object or
 * an array fails `NON_SCALAR_MATCH_KEY` and is never matched or created.
 *
 * Plus the card's own repro: the same row sent twice creates, then updates.
 *
 * The protocol is handed the plugin's own registered `security` service, as
 * the kernel hands it in production, so the object-level read question the
 * batch asks is answered by the same plugin the middleware enforces with.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { PermissionSetSchema } from '@objectstack/spec/security';

import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const MEMBER_DEFAULT = defaultPermissionSets.find((p) => p.name === 'member_default')!;

const INVOICE = 'qa_bu_invoice';
const ME = 'usr_bu_member';
const OTHER = 'usr_bu_other';
const OTHER_ORG = 'org_bu_other';

interface Grant { allowRead?: boolean; allowCreate?: boolean; allowEdit?: boolean }

interface Rig {
  engine: ObjectQL;
  batch: (body: Record<string, unknown>) => Promise<any>;
  stored: (where: Record<string, unknown>) => Promise<Array<Record<string, any>>>;
}
const teardowns: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const t of teardowns.splice(0)) await t();
});

async function boot(grant: Grant = { allowRead: true, allowCreate: true, allowEdit: true }): Promise<Rig> {
  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never,
    true,
  );
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.batch-upsert-match-fields',
    name: 'Batch upsert by matchFields',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [
      {
        name: INVOICE,
        label: 'Invoice',
        sharingModel: 'public_read_write',
        indexes: [{ fields: ['region', 'local_no'], unique: 'organization' }],
        fields: {
          id: { name: 'id', type: 'text', primaryKey: true },
          erp_ref: { name: 'erp_ref', type: 'text', label: 'ERP reference', unique: true },
          batch_code: { name: 'batch_code', type: 'text', label: 'Batch code' },
          email: { name: 'email', type: 'text', label: 'Email', unique: true },
          // Declared unique AFTER rows that share a value were stored (see
          // boot): the only way two visible records can carry one key.
          legacy_code: { name: 'legacy_code', type: 'text', label: 'Legacy code' },
          region: { name: 'region', type: 'text', label: 'Region' },
          local_no: { name: 'local_no', type: 'text', label: 'Local number' },
          secret_ref: { name: 'secret_ref', type: 'text', label: 'Secret reference', unique: true },
          // Masked for every non-system caller (no unmask gate declared).
          bank_ref: { name: 'bank_ref', type: 'text', label: 'Bank reference', maskingRule: 'bank_account', unique: true },
          tags: { name: 'tags', type: 'multiselect', options: [{ label: 'A', value: 'a' }] },
          amount: { name: 'amount', type: 'number' },
          owner: { name: 'owner', type: 'text' },
          hidden: { name: 'hidden', type: 'boolean' },
        },
      },
    ],
  } as never);
  await engine.syncSchemas();
  await installDefaultOrganization(engine as never);
  await engine.getDriverForObject('sys_organization')!.create('sys_organization', { id: OTHER_ORG, name: 'Other' });
  await engine.insert(INVOICE, [
    { id: 'inv_mine', erp_ref: 'ERP-MINE', batch_code: 'B-1', legacy_code: 'L-1', amount: 1, owner: ME, hidden: false, secret_ref: 'S-1', bank_ref: 'BANK-0001' },
    { id: 'inv_twin', erp_ref: 'ERP-TWIN', batch_code: 'B-1', legacy_code: 'L-1', amount: 2, owner: ME, hidden: false },
    { id: 'inv_hidden', erp_ref: 'ERP-HIDDEN', batch_code: 'B-HIDDEN', amount: 3, owner: OTHER, hidden: true },
  ], { context: { isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID } } as never);
  await engine.insert(INVOICE, [
    { id: 'inv_other_org', erp_ref: 'ERP-ELSEWHERE', amount: 4, owner: OTHER, hidden: false, organization_id: OTHER_ORG },
  ], { context: { isSystem: true, tenantId: OTHER_ORG } } as never);
  // `legacy_code` becomes unique in the metadata only now, over rows that
  // already share 'L-1' (a declaration added before its data was cleaned).
  (engine.registry.getObject(INVOICE) as any).fields.legacy_code.unique = true;

  const set = PermissionSetSchema.parse({
    name: 'qa_bu_set',
    objects: { [INVOICE]: { allowRead: !!grant.allowRead, allowCreate: !!grant.allowCreate, allowEdit: !!grant.allowEdit } },
    fields: { [`${INVOICE}.secret_ref`]: { readable: false, editable: false } },
    rowLevelSecurity: [
      { name: 'invoice_read', object: INVOICE, operation: 'select', using: 'record.hidden != true' },
    ],
  });
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        (type === 'permission' ? ([MEMBER_DEFAULT, set]).find((s: any) => s?.name === name) : engine.getSchema(name)) ?? null,
      list: async () => [MEMBER_DEFAULT, set],
    },
  };
  const registered = new Map<string, unknown>();
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: (name: string, service: unknown) => { registered.set(name, service); },
    hook: () => undefined,
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);

  expect(registered.get('security')).toBeDefined();
  const protocol = new ObjectStackProtocolImplementation(engine as never, () => new Map([['security', registered.get('security')]]), undefined);
  const caller = { userId: ME, permissions: ['qa_bu_set'], posture: 'MEMBER', tenantId: DEFAULT_ORGANIZATION_ID };
  teardowns.push(async () => { try { await engine.destroy(); } catch { /* noop */ } });
  return {
    engine,
    batch: (body) => protocol.batchData({ object: INVOICE, request: body as never, context: { ...caller } }),
    stored: async (where) => (await engine.find(INVOICE, { where, context: { isSystem: true } } as never)) as Array<Record<string, any>>,
  };
}

const row = (res: any, i = 0) => res.results[i];

describe('[#41614] batch upsert by matchFields — the card\'s repro', () => {
  it('the same row sent twice creates the record, then updates it', async () => {
    const r = await boot();
    const body = { operation: 'upsert', matchFields: ['erp_ref'], records: [{ data: { erp_ref: 'ERP-UP-1', amount: 10 } }] };
    const first = await r.batch(body);
    expect(first).toMatchObject({ succeeded: 1, failed: 0 });
    const created = await r.stored({ erp_ref: 'ERP-UP-1' });
    expect(created).toHaveLength(1);
    expect(row(first).id).toBe(created[0]!.id);

    const second = await r.batch({ ...body, records: [{ data: { erp_ref: 'ERP-UP-1', amount: 20 } }] });
    expect(second).toMatchObject({ succeeded: 1, failed: 0 });
    const after = await r.stored({ erp_ref: 'ERP-UP-1' });
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: created[0]!.id, amount: 20 });
    // The row answers the write's result: the update's record, by the matched id.
    expect(row(second)).toMatchObject({ id: created[0]!.id, success: true, index: 0 });
    expect(row(second).data).toMatchObject({ id: created[0]!.id, amount: 20 });
  });

  it('without matchFields the upsert still matches by id, as before', async () => {
    const r = await boot();
    const res = await r.batch({ operation: 'upsert', records: [{ id: 'inv_mine', data: { amount: 99 } }, { data: { erp_ref: 'ERP-NEW', amount: 5 } }] });
    expect(res).toMatchObject({ succeeded: 2, failed: 0 });
    expect((await r.stored({ id: 'inv_mine' }))[0]).toMatchObject({ amount: 99 });
    expect(await r.stored({ erp_ref: 'ERP-NEW' })).toHaveLength(1);
  });
});

describe('[#41614] batch upsert by matchFields — permission pins (ruling 7777750322)', () => {
  it('(a) a match hidden by a row-level policy takes the create arm, and gets exactly a plain create\'s refusal on a unique key', async () => {
    const r = await boot();
    expect(await r.engine.find(INVOICE, { where: { erp_ref: 'ERP-HIDDEN' }, context: { userId: ME, permissions: ['qa_bu_set'], posture: 'MEMBER', tenantId: DEFAULT_ORGANIZATION_ID } } as never)).toEqual([]);

    const upsert = await r.batch({ operation: 'upsert', matchFields: ['erp_ref'], records: [{ data: { erp_ref: 'ERP-HIDDEN', amount: 7 } }] });
    const create = await r.batch({ operation: 'create', records: [{ data: { erp_ref: 'ERP-HIDDEN', amount: 7 } }] });

    expect(upsert).toMatchObject({ succeeded: 0, failed: 1 });
    expect(row(upsert).errors).toEqual(row(create).errors);
    expect(row(upsert).errors[0]).toMatchObject({ code: 'UNIQUE_VIOLATION', httpStatus: 409 });
    // Refused means untouched, and nothing else was created.
    expect(await r.stored({ erp_ref: 'ERP-HIDDEN' })).toEqual([expect.objectContaining({ id: 'inv_hidden', amount: 3 })]);
  });


  it('(b) a key field the caller cannot read is refused before any row, as an undeclared field is, and nothing is written', async () => {
    const r = await boot();
    const before = await r.stored({});
    const unreadable = r.batch({ operation: 'upsert', matchFields: ['secret_ref'], records: [{ data: { secret_ref: 'S-1', amount: 50 } }] });
    await expect(unreadable).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
      status: 400,
      message: `matchFields names "secret_ref", which '${INVOICE}' does not declare: a match key is made of the object's own fields.`,
    });
    // The same sentence an undeclared name gets.
    await expect(r.batch({ operation: 'upsert', matchFields: ['secret_reference'], records: [{ data: { amount: 50 } }] }))
      .rejects.toMatchObject({
        code: 'INVALID_REQUEST',
        status: 400,
        message: `matchFields names "secret_reference", which '${INVOICE}' does not declare: a match key is made of the object's own fields.`,
      });
    expect(await r.stored({})).toEqual(before);
  });

  it('(b) a key field the caller reads only masked is refused, and nothing is written', async () => {
    const r = await boot();
    const before = await r.stored({});
    const res = await r.batch({ operation: 'upsert', matchFields: ['bank_ref'], records: [{ data: { bank_ref: 'BANK-0001', amount: 51 } }] });
    expect(res).toMatchObject({ succeeded: 0, failed: 1 });
    expect(row(res).errors[0]).toMatchObject({ code: 'PERMISSION_DENIED', httpStatus: 403 });
    expect(await r.stored({})).toEqual(before);
  });

  it('(c) a match the caller may read but not edit is refused, and no record is inserted instead', async () => {
    const r = await boot({ allowRead: true, allowCreate: true, allowEdit: false });
    const before = await r.stored({});
    const res = await r.batch({ operation: 'upsert', matchFields: ['erp_ref'], records: [{ data: { erp_ref: 'ERP-MINE', amount: 60 } }] });
    expect(res).toMatchObject({ succeeded: 0, failed: 1 });
    expect(row(res).errors[0]).toMatchObject({ code: 'PERMISSION_DENIED', httpStatus: 403 });
    expect(await r.stored({})).toEqual(before);
  });

  it('(c) a miss for a caller who may edit but not create is refused', async () => {
    const r = await boot({ allowRead: true, allowCreate: false, allowEdit: true });
    const before = await r.stored({});
    const res = await r.batch({ operation: 'upsert', matchFields: ['erp_ref'], records: [{ data: { erp_ref: 'ERP-NOWHERE', amount: 61 } }] });
    expect(res).toMatchObject({ succeeded: 0, failed: 1 });
    expect(row(res).errors[0]).toMatchObject({ code: 'PERMISSION_DENIED', httpStatus: 403 });
    expect(await r.stored({})).toEqual(before);
  });

  // Ruling record 7787619400 (E1): matching needs object read, so a caller
  // without it is refused rather than falling to the create arm (the by-id
  // arm inserts instead, ruling 5985885287): one 403 for the request.
  it('a create-only caller (no read on the object) is refused 403 for the request, and nothing is written', async () => {
    // Edit without read is refused at parse (ADR-0049), so a write-only
    // integration account is create-only.
    const r = await boot({ allowRead: false, allowCreate: true, allowEdit: false });
    const before = await r.stored({});
    await expect(r.batch({ operation: 'upsert', matchFields: ['erp_ref'], records: [{ data: { erp_ref: 'ERP-NOREAD', amount: 62 } }] }))
      .rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(await r.stored({})).toEqual(before);
  });

  it('(d) the same key in another organization is not matched', async () => {
    const r = await boot();
    // `inv_other_org` (organization OTHER_ORG) carries ERP-ELSEWHERE; the caller is in the default organization.
    const scoped = await r.batch({ operation: 'upsert', matchFields: ['erp_ref'], records: [{ data: { erp_ref: 'ERP-ELSEWHERE', amount: 40 } }] });
    const stored = await r.stored({ erp_ref: 'ERP-ELSEWHERE' });
    expect(stored.find((x) => x.id === 'inv_other_org')).toMatchObject({ amount: 4, organization_id: OTHER_ORG });
    // Unique is per organization, so the key is free here: the create arm
    // runs and the other organization's row is untouched.
    expect(row(scoped)).toMatchObject({ success: true, data: { organization_id: DEFAULT_ORGANIZATION_ID, amount: 40 } });
    expect(row(scoped).id).not.toBe('inv_other_org');
    expect(stored).toHaveLength(2);
  });

  it('(e) atomic: a later row sees an earlier row\'s create, inside the transaction', async () => {
    const r = await boot();
    const res = await r.batch({
      operation: 'upsert',
      matchFields: [['erp_ref'], ['email']],
      records: [
        { data: { erp_ref: 'ERP-E-1', email: 'e1@example.com', amount: 1 } },
        // Blank on the first key set, so matched by email: the row above.
        { data: { email: 'e1@example.com', amount: 2 } },
      ],
      options: { atomic: true },
    });
    expect(res).toMatchObject({ succeeded: 2, failed: 0 });
    const stored = await r.stored({ email: 'e1@example.com' });
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ erp_ref: 'ERP-E-1', amount: 2 });
    expect(row(res, 1).id).toBe(row(res, 0).id);
  });

  it('(e) atomic: a failed row rolls every row back', async () => {
    const r = await boot();
    const before = await r.stored({});
    const res = await r.batch({
      operation: 'upsert',
      matchFields: ['legacy_code'],
      records: [
        { data: { legacy_code: 'L-NEW', erp_ref: 'ERP-E-2', amount: 1 } },
        { data: { legacy_code: 'L-1', amount: 2 } }, // two visible records: AMBIGUOUS_MATCH
      ],
      options: { atomic: true },
    });
    expect(res).toMatchObject({ succeeded: 0, failed: 2 });
    expect(row(res, 0).errors[0]).toMatchObject({ code: 'ROLLED_BACK' });
    expect(row(res, 1).errors[0]).toMatchObject({ code: 'AMBIGUOUS_MATCH' });
    expect(await r.stored({})).toEqual(before);
  });

  it('(f) a key that matches two visible records fails the row AMBIGUOUS_MATCH, and nothing is written', async () => {
    const r = await boot();
    const before = await r.stored({});
    const res = await r.batch({ operation: 'upsert', matchFields: ['legacy_code'], records: [{ data: { legacy_code: 'L-1', amount: 70 } }] });
    expect(res).toMatchObject({ succeeded: 0, failed: 1 });
    expect(row(res).errors[0]).toMatchObject({ code: 'AMBIGUOUS_MATCH', httpStatus: 409 });
    expect(row(res).errors[0].message).toContain('Legacy code');
    expect(await r.stored({})).toEqual(before);
  });

  it('(g) one key twice in a request fails every such row DUPLICATE_MATCH_KEY, and none of them is written', async () => {
    const r = await boot();
    const before = await r.stored({});
    const res = await r.batch({
      operation: 'upsert',
      matchFields: ['erp_ref'],
      records: [{ data: { erp_ref: 'ERP-G', amount: 1 } }, { data: { erp_ref: 'ERP-G', amount: 2 } }],
      options: { continueOnError: true },
    });
    expect(res).toMatchObject({ succeeded: 0, failed: 2 });
    for (const i of [0, 1]) {
      expect(row(res, i).errors[0]).toMatchObject({ code: 'DUPLICATE_MATCH_KEY', httpStatus: 400 });
      expect(row(res, i).errors[0].message).toContain('Rows 1, 2');
    }
    expect(await r.stored({})).toEqual(before);
  });
});

describe('[#41614] batch upsert by matchFields — request and row refusals', () => {
  // Ruling record 7787639223 (h): the batch's own rules — a key set must be
  // declared unique, and a blank key is a row error, never a create.
  it('(h) a row blank on every key set fails BLANK_MATCH_KEY and is not created (one key set too, unlike the import)', async () => {
    const r = await boot();
    const before = await r.stored({});
    const res = await r.batch({ operation: 'upsert', matchFields: ['erp_ref'], records: [{ data: { amount: 1 } }] });
    expect(row(res).errors[0]).toMatchObject({ code: 'BLANK_MATCH_KEY', httpStatus: 400 });
    expect(await r.stored({})).toEqual(before);
  });

  it('(h) a key set the object does not declare unique is refused before any row, and nothing is written', async () => {
    const r = await boot();
    const before = await r.stored({});
    for (const matchFields of [['batch_code'], [['erp_ref'], ['batch_code']], ['region'], ['region', 'local_no', 'erp_ref']]) {
      await expect(r.batch({ operation: 'upsert', matchFields, records: [{ data: { batch_code: 'B-X', region: 'EU', local_no: '7', erp_ref: 'ERP-X' } }] }))
        .rejects.toMatchObject({ code: 'INVALID_REQUEST', status: 400, message: expect.stringContaining('not declared unique') });
    }
    expect(await r.stored({})).toEqual(before);
  });

  it('(h) the exact field set of a unique index is a match key, in any order', async () => {
    const r = await boot();
    const body = (amount: number) => ({ operation: 'upsert', matchFields: ['local_no', 'region'], records: [{ data: { region: 'EU', local_no: '7', amount } }] });
    const first = await r.batch(body(1));
    expect(first).toMatchObject({ succeeded: 1, failed: 0 });
    const second = await r.batch(body(2));
    expect(second).toMatchObject({ succeeded: 1, failed: 0 });
    expect(row(second).id).toBe(row(first).id);
    expect(await r.stored({ region: 'EU', local_no: '7' })).toEqual([expect.objectContaining({ id: row(first).id, amount: 2 })]);
  });

  it('a row that also carries `id` is refused', async () => {
    const r = await boot();
    const res = await r.batch({ operation: 'upsert', matchFields: ['erp_ref'], records: [{ id: 'inv_mine', data: { erp_ref: 'ERP-MINE' } }] });
    expect(row(res).errors[0]).toMatchObject({ code: 'VALIDATION_FAILED', httpStatus: 400 });
  });

  it.each([
    ['another operation', { operation: 'create', matchFields: ['erp_ref'], records: [{ data: { erp_ref: 'X' } }] }],
    ['an empty key', { operation: 'upsert', matchFields: [], records: [{ data: { erp_ref: 'X' } }] }],
    ['an undeclared field', { operation: 'upsert', matchFields: ['erp_reference'], records: [{ data: { erp_ref: 'X' } }] }],
    ['a multi-value field', { operation: 'upsert', matchFields: ['tags'], records: [{ data: { erp_ref: 'X' } }] }],
  ])('refuses %s with 400 INVALID_REQUEST before any row is written', async (_label, body) => {
    const r = await boot();
    const before = await r.stored({});
    await expect(r.batch(body)).rejects.toMatchObject({ code: 'INVALID_REQUEST', status: 400 });
    expect(await r.stored({})).toEqual(before);
  });

  it('(g) in the default mode the first such row fails DUPLICATE_MATCH_KEY naming every row, the rest are not attempted, none is written', async () => {
    const r = await boot();
    const before = await r.stored({});
    const res = await r.batch({
      operation: 'upsert',
      matchFields: ['erp_ref'],
      records: [{ data: { erp_ref: 'ERP-G', amount: 1 } }, { data: { erp_ref: 'ERP-G', amount: 2 } }],
    });
    expect(res).toMatchObject({ succeeded: 0, failed: 2 });
    expect(row(res, 0).errors[0]).toMatchObject({ code: 'DUPLICATE_MATCH_KEY', httpStatus: 400 });
    expect(row(res, 0).errors[0].message).toContain('Rows 1, 2');
    expect(row(res, 1).errors[0]).toMatchObject({ code: 'NOT_ATTEMPTED' });
    expect(await r.stored({})).toEqual(before);
  });
});

describe('[#39764 R-a] batch upsert by matchFields — the read check comes before match planning', () => {
  const NO_READ: Grant = { allowRead: false, allowCreate: true, allowEdit: false };

  it.each([
    ['a declared unique key', ['erp_ref']],
    ['a field the object does not declare', ['erp_reference']],
    ['a key set that is not declared unique', ['batch_code']],
    ['a field holding several values', ['tags']],
    ['the primary key', ['id']],
  ])('a caller with no read on the object gets one 403 for %s, before any row and before any planning refusal', async (_label, matchFields) => {
    const r = await boot(NO_READ);
    const before = await r.stored({});
    const res = r.batch({
      operation: 'upsert',
      matchFields,
      records: [{ data: { erp_ref: 'ERP-R-A-1', amount: 1 } }, { data: { erp_ref: 'ERP-R-A-2', amount: 2 } }],
      options: { continueOnError: true },
    });
    await expect(res).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(await r.stored({})).toEqual(before);
  });

  // [#42846] That refusal judges the request alone, so it comes before the
  // read check and reads the same whether or not the caller may read.
  it.each([
    ['who may not read the object', NO_READ],
    ['who may read it', undefined],
  ])('a stray matchFields beside a well-placed one is refused 400 before the read check, for a caller %s', async (_label, grant) => {
    const r = await boot(grant);
    const before = await r.stored({});
    await expect(r.batch({
      operation: 'upsert',
      matchFields: ['erp_ref'],
      records: [{ data: { erp_ref: 'ERP-STRAY', amount: 1 } }],
      options: { matchFields: ['erp_ref'] },
    })).rejects.toMatchObject({ code: 'INVALID_REQUEST', status: 400 });
    expect(await r.stored({})).toEqual(before);
  });

  it('control: the same caller without matchFields still takes the by-id upsert\'s insert arm (ruling 5985885287)', async () => {
    const r = await boot(NO_READ);
    const res = await r.batch({ operation: 'upsert', records: [{ data: { erp_ref: 'ERP-R-A-BYID', amount: 3 } }] });
    expect(res).toMatchObject({ succeeded: 1, failed: 0 });
    expect(await r.stored({ erp_ref: 'ERP-R-A-BYID' })).toHaveLength(1);
  });

  it('control: a caller who may read gets the planning refusal for the same request', async () => {
    const r = await boot();
    await expect(r.batch({ operation: 'upsert', matchFields: ['batch_code'], records: [{ data: { batch_code: 'B-X' } }] }))
      .rejects.toMatchObject({ code: 'INVALID_REQUEST', status: 400 });
  });
});

describe('[#39764 R-c] batch upsert by matchFields — a match value that is an object or an array (ruling 7792937708)', () => {
  it.each([
    ['an object', { $ne: null }],
    ['an array', ['ERP-MINE']],
    ['an empty object', {}],
  ])('a row whose match value is %s fails NON_SCALAR_MATCH_KEY, matches nothing and creates nothing', async (_label, value) => {
    const r = await boot();
    const before = await r.stored({});
    const res = await r.batch({
      operation: 'upsert',
      matchFields: ['erp_ref'],
      records: [{ data: { erp_ref: value, amount: 80 } }, { data: { erp_ref: 'ERP-R-C-OK', amount: 81 } }],
      options: { continueOnError: true },
    });
    expect(res).toMatchObject({ succeeded: 1, failed: 1 });
    expect(row(res).errors[0]).toMatchObject({ code: 'NON_SCALAR_MATCH_KEY', httpStatus: 400 });
    // The stored record a filter-shaped value would have reached is untouched,
    // and the only write is the other row's create.
    const after = await r.stored({});
    expect(after.filter((x) => x.erp_ref !== 'ERP-R-C-OK')).toEqual(before);
    expect(await r.stored({ erp_ref: 'ERP-R-C-OK' })).toHaveLength(1);
  });

  it('the refusal is the row\'s own: a later key set\'s object value refuses the row too, and two rows with one such value are not a duplicate key', async () => {
    const r = await boot();
    const before = await r.stored({});
    const res = await r.batch({
      operation: 'upsert',
      matchFields: [['erp_ref'], ['email']],
      records: [
        { data: { erp_ref: 'ERP-R-C-2', email: { $ne: null }, amount: 1 } },
        { data: { erp_ref: ['X'], amount: 2 } },
        { data: { erp_ref: ['X'], amount: 3 } },
      ],
      options: { continueOnError: true },
    });
    expect(res).toMatchObject({ succeeded: 0, failed: 3 });
    for (const i of [0, 1, 2]) expect(row(res, i).errors[0]).toMatchObject({ code: 'NON_SCALAR_MATCH_KEY', httpStatus: 400 });
    expect(await r.stored({})).toEqual(before);
  });
});
