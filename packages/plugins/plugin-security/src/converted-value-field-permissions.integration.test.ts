// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A stored home amount (`currencyConfig.homeAmount.field`, ADR-0144 D5) and a
 * stored base quantity (`unitConfig.baseQuantity.field`, ADR-0158 U7 R2)
 * follow the field permission of the amount or quantity that declares them, as
 * a computed field follows its inputs: a caller who is not served the source
 * whole is not served its converted value. The maintainer ruled the amount
 * half on 2026-12-29; the quantity half is the security seat's extension of
 * the same rule (ADR-0158 U7, note of that day).
 *
 * The stack is the real `ObjectKernel`, `ObjectQLPlugin`, `SecurityPlugin` and
 * caller resolution over an in-memory SQLite database, with the platform's own
 * `sys_exchange_rate` and `sys_unit`. Every value read below was stored by the
 * engine's own write-time conversion.
 *
 * One line carries four amounts and four quantities, one per way a source is
 * not served whole, so each caller isolates one of them:
 *
 * | source                          | not served whole to                              |
 * |---------------------------------|--------------------------------------------------|
 * | `amount`, `weight`              | a set that marks them `readable: false`          |
 * | `gated_amount`, `gated_weight`  | a caller without the capability they require     |
 * | `masked_amount`, `masked_weight`| a caller without the capability that unmasks them |
 * | `derived_amount`, `derived_weight` | a caller who may not read the field they are computed from |
 *
 * A fifth pair, `open_masked_amount` and `open_masked_weight`, declares a
 * `maskingRule` and no `requiredPermissions`: it is served masked to every
 * caller, so its converted values are served to none.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, resolveAuthzContext, assembleExecutionContext, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SysExchangeRate, SysUnit } from '@objectstack/platform-objects/system';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';

const INVOICE = 'cvf_invoice';
const LINE = 'cvf_line';
const NOTE = 'cvf_note';
const PLAIN = 'cvf_plain';
const ORG = 'org_cvf';
const SYS = { isSystem: true, tenantId: ORG } as const;
const COST = 'cvf_read_cost';
const UNMASK = 'cvf_unmask';

type Row = Record<string, any>;

/** One amount with its stored home amount and rate, and one quantity with its stored base quantity and factor. */
const pair = (prefix: string, amount: Row = {}, quantity: Row = {}) => ({
  [`${prefix}amount`]: {
    type: 'currency',
    label: `${prefix}amount`,
    currencyConfig: {
      currencyMode: 'record',
      currencyField: 'currency_code',
      homeAmount: { field: `${prefix}amount_home`, rateDate: 'doc_date', rateField: `${prefix}amount_rate` },
    },
    ...amount,
  },
  [`${prefix}amount_home`]: { type: 'currency', label: `${prefix}amount_home`, readonly: true },
  [`${prefix}amount_rate`]: { type: 'number', label: `${prefix}amount_rate`, scale: 12, readonly: true },
  [`${prefix}weight`]: {
    type: 'number',
    label: `${prefix}weight`,
    scale: 3,
    unitConfig: {
      unitMode: 'record',
      unitField: 'weight_unit',
      baseQuantity: { field: `${prefix}weight_kg`, factorUsedField: `${prefix}weight_factor` },
    },
    ...quantity,
  },
  [`${prefix}weight_kg`]: { type: 'number', label: `${prefix}weight_kg`, scale: 3, readonly: true, unitConfig: { unitMode: 'fixed', unit: 'KGM' } },
  [`${prefix}weight_factor`]: { type: 'number', label: `${prefix}weight_factor`, scale: 12, readonly: true },
});

const LINE_FIELDS = {
  title: { type: 'text', label: 'Title' },
  invoice: { type: 'lookup', label: 'Invoice', reference: INVOICE },
  currency_code: { type: 'text', label: 'Currency', valueDomain: 'iso_4217_currency' },
  doc_date: { type: 'date', label: 'Date' },
  weight_unit: { type: 'text', label: 'Unit' },
  cost: { type: 'number', label: 'Cost', scale: 2 },
  crates: { type: 'number', label: 'Crates' },
  ...pair(''),
  ...pair('gated_', { requiredPermissions: [COST] }, { requiredPermissions: [COST] }),
  ...pair(
    'masked_',
    { maskingRule: { keepHead: 1, keepTail: 0 }, requiredPermissions: [UNMASK] },
    { maskingRule: { keepHead: 1, keepTail: 0 }, requiredPermissions: [UNMASK] },
  ),
  ...pair(
    'derived_',
    { readonly: true, expression: 'record.cost * 2.0' },
    { readonly: true, expression: 'record.crates * 500.0' },
  ),
  // A mask no capability lifts: served masked to every caller.
  ...pair('open_masked_', { maskingRule: { keepHead: 1, keepTail: 0 } }, { maskingRule: { keepHead: 1, keepTail: 0 } }),
  // Stored computed fields over a converted value.
  fee: { type: 'number', label: 'Fee', scale: 2, expression: 'coalesce(record.amount_home, 0) * 2.0' },
  freight: { type: 'number', label: 'Freight', scale: 3, expression: 'coalesce(record.weight_kg, 0) * 3.0' },
};

/** The fields of one prefix: the two converted values, then the rate and the factor stored beside them. */
const converted = (prefix: string) => [`${prefix}amount_home`, `${prefix}weight_kg`];
const beside = (prefix: string) => [`${prefix}amount_rate`, `${prefix}weight_factor`];
const sources = (prefix: string) => [`${prefix}amount`, `${prefix}weight`];
const PREFIXES = ['', 'gated_', 'masked_', 'derived_'];

const hide = (...names: string[]) =>
  Object.fromEntries(names.map((n) => [`${LINE}.${n}`, { readable: false, editable: true }]));
const GRANT = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false };
/** Every object-wide bit a set can carry on an object. */
const EVERY_BIT = { ...GRANT, allowDelete: true, viewAllRecords: true, modifyAllRecords: true, viewAllFields: true };
const set = (name: string, over: Row = {}) => PermissionSetSchema.parse({
  name,
  label: name,
  objects: { [INVOICE]: GRANT, [LINE]: GRANT, [NOTE]: GRANT, [PLAIN]: GRANT },
  systemPermissions: [COST, UNMASK],
  ...over,
});

/** What a caller with no set of its own would hold: the object grants, and no capability. */
const BASE = set('cvf_base', { systemPermissions: [] });

/** Each caller, its permission set, and the prefixes whose source it is not served whole. */
const CALLERS = {
  full: { set: set('cvf_full'), withheld: [] as string[] },
  everything: { set: set('cvf_everything', { objects: { [INVOICE]: EVERY_BIT, [LINE]: EVERY_BIT, [NOTE]: EVERY_BIT, [PLAIN]: EVERY_BIT } }), withheld: [] as string[] },
  by_set: { set: set('cvf_by_set', { fields: hide('amount', 'weight') }), withheld: [''] },
  no_capability: { set: set('cvf_no_capability', { systemPermissions: [UNMASK] }), withheld: ['gated_'] },
  masked: { set: set('cvf_masked', { systemPermissions: [COST] }), withheld: ['masked_'] },
  input_hidden: { set: set('cvf_input_hidden', { fields: hide('cost', 'crates') }), withheld: ['derived_'] },
  result_only: { set: set('cvf_result_only', { fields: hide('amount_home', 'weight_kg') }), withheld: [] as string[] },
} as const;
type Caller = keyof typeof CALLERS;
const RESTRICTED = (Object.keys(CALLERS) as Caller[]).filter((c) => CALLERS[c].withheld.length > 0);

function driverPlugin(): Plugin {
  return {
    name: 'test.driver.sqlite',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService(
        'driver.default',
        new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
      );
    },
  };
}

function objectsPlugin(): Plugin {
  return {
    name: 'test.objects',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.converted-value-field-permissions',
        namespace: 'cvf',
        version: '1.0.0',
        type: 'plugin',
        name: 'Converted value fixture',
        objects: [
          SysUser,
          SysMember,
          SysOrganization,
          SysExchangeRate,
          SysUnit,
          {
            name: INVOICE,
            label: 'Invoice',
            sharingModel: 'public_read_write',
            fields: {
              title: { type: 'text', label: 'Title' },
              total_home: {
                type: 'summary', label: 'Total',
                summaryOperations: { object: LINE, field: 'amount_home', function: 'sum', relationshipField: 'invoice' },
              },
              total_kg: {
                type: 'summary', label: 'Total weight',
                summaryOperations: { object: LINE, field: 'weight_kg', function: 'sum', relationshipField: 'invoice' },
              },
            },
          },
          { name: LINE, label: 'Line', sharingModel: 'public_read_write', fields: LINE_FIELDS },
          {
            name: NOTE,
            label: 'Note',
            sharingModel: 'public_read_write',
            fields: { title: { type: 'text', label: 'Title' }, line: { type: 'lookup', label: 'Line', reference: LINE } },
          },
          // The line's plain fields with no conversion declared: the same stored columns, written as given.
          {
            name: PLAIN,
            label: 'Plain',
            sharingModel: 'public_read_write',
            fields: {
              title: { type: 'text', label: 'Title' },
              amount: { type: 'currency', label: 'Amount' },
              amount_home: { type: 'currency', label: 'Home amount' },
              weight: { type: 'number', label: 'Weight', scale: 3 },
              weight_kg: { type: 'number', label: 'Weight in kg', scale: 3 },
            },
          },
        ],
      });
    },
  };
}

/** What a refused call carries (the ADR-0112 envelope), or `landed`. */
async function outcome(p: Promise<unknown>): Promise<Row> {
  try {
    return { landed: await p };
  } catch (e: any) {
    return { code: e?.code, status: e?.statusCode ?? e?.status, forbiddenFields: e?.details?.forbiddenFields };
  }
}
const REFUSED = { code: 'PERMISSION_DENIED', status: 403 };

describe('a home amount and a base quantity follow the field permission of their source, with the real security plugin', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let plugin: SecurityPlugin;
  let driver: SqlDriver;
  const as = {} as Record<Caller, any>;

  /** A line of 100 EUR (a EUR is 1.25 USD) and 1 500 g, with each other pair filled the same way. */
  const line = (id: string, over: Row = {}): Row => ({
    id, title: id, invoice: 'inv1', currency_code: 'EUR', doc_date: '2026-03-20', weight_unit: 'GRM',
    amount: 100, weight: 1500, gated_amount: 100, gated_weight: 1500, masked_amount: 100, masked_weight: 1500,
    open_masked_amount: 100, open_masked_weight: 1500, cost: 50, crates: 3, ...over,
  });
  const stored = async (id: string): Promise<Row> =>
    (await ql.find(LINE, { where: { id }, context: SYS } as never))[0] as Row;
  const find = async (caller: Caller, id = 'l1'): Promise<Row> =>
    (await ql.find(LINE, { where: { id }, context: as[caller] } as never))[0] as Row;
  const withheldFrom = (caller: Caller) => CALLERS[caller].withheld.flatMap(converted);
  const servedTo = (caller: Caller) =>
    PREFIXES.filter((p) => !(CALLERS[caller].withheld as readonly string[]).includes(p)).flatMap(converted);

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(driverPlugin());
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(objectsPlugin());
    plugin = new SecurityPlugin({
      defaultPermissionSets: [...defaultPermissionSets, BASE, ...Object.values(CALLERS).map((c) => c.set)],
      fallbackPermissionSet: BASE.name,
    });
    await kernel.use(plugin);
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    driver = kernel.getService<SqlDriver>('driver.default');
    ql.setHomeLocalizationResolver(async () => ({ currency: 'USD' }));

    await ql.insert('sys_organization', { id: ORG, name: 'Lines Co', slug: 'lines' }, { context: SYS } as never);
    // "1 home unit = `rate` units of the foreign currency": 100 EUR is 125 USD.
    await ql.insert('sys_exchange_rate', { currency: 'EUR', effective_date: '2026-01-01', rate: 0.8, source: 'manual' }, { context: SYS } as never);
    for (const caller of Object.keys(CALLERS) as Caller[]) {
      const id = `usr_cvf_${caller}`;
      await ql.insert('sys_user', { id, name: id, email: `${id}@lines.test`, email_verified: true }, { context: SYS } as never);
      await ql.insert('sys_member', { user_id: id, organization_id: ORG, role: 'member' }, { context: SYS } as never);
      const authz = await resolveAuthzContext({
        ql,
        headers: {},
        getSession: async () => ({ user: { id }, session: { id: `ses_${id}`, userId: id, activeOrganizationId: ORG } }),
      } as never);
      as[caller] = { ...(assembleExecutionContext({ authz } as never) as object), permissions: [CALLERS[caller].set.name] };
    }
    await ql.insert(INVOICE, { id: 'inv1', title: 'Invoice 1' }, { context: SYS } as never);
    await ql.insert(LINE, line('l1'), { context: SYS } as never);
    await ql.insert(LINE, line('l2', { amount: 20, weight: 500 }), { context: SYS } as never);
    await ql.insert(NOTE, { id: 'n1', title: 'Note', line: 'l1' }, { context: SYS } as never);
    await ql.insert(PLAIN, { id: 'p1', title: 'Plain', amount: 100, amount_home: 125, weight: 1500, weight_kg: 1.5 }, { context: SYS } as never);
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  it('the fixture: the engine stored every converted value, and a stored computed field over each of two', async () => {
    expect(await stored('l1')).toMatchObject({
      amount_home: 125, amount_rate: 0.8, weight_kg: 1.5, weight_factor: 0.001,
      gated_amount_home: 125, gated_weight_kg: 1.5, masked_amount_home: 125, masked_weight_kg: 1.5,
      derived_amount: 100, derived_amount_home: 125, derived_weight: 1500, derived_weight_kg: 1.5,
      open_masked_amount: 100, open_masked_amount_home: 125, open_masked_weight: 1500, open_masked_weight_kg: 1.5,
      fee: 250, freight: 4.5,
    });
  });

  describe.each(RESTRICTED)('a caller not served a source whole (%s)', (caller) => {
    it('find and findOne serve no converted value of that source, and every other one', async () => {
      const one = await ql.findOne(LINE, { where: { id: 'l1' }, context: as[caller] } as never) as Row;
      for (const row of [await find(caller), one]) {
        expect(row).toMatchObject({ id: 'l1' });
        for (const field of withheldFrom(caller)) expect(row, field).not.toHaveProperty(field);
        for (const field of servedTo(caller)) expect(row, field).toHaveProperty(field);
      }
    });

    it('a projection naming only a converted value serves no value for it', async () => {
      const [row] = await ql.find(LINE, { where: { id: 'l1' }, fields: ['id', ...withheldFrom(caller)], context: as[caller] } as never) as Row[];
      for (const field of withheldFrom(caller)) expect(row, field).not.toHaveProperty(field);
    });

    it('the answer of an insert and of an update carries none', async () => {
      const id = `w_${caller}`;
      const inserted = await ql.insert(LINE, { id, title: id, invoice: 'inv1', currency_code: 'EUR', doc_date: '2026-03-20', weight_unit: 'GRM' }, { context: as[caller] } as never) as Row;
      const updated = await ql.update(LINE, { title: `${id} again` }, { where: { id }, context: as[caller] } as never) as Row;
      for (const [door, row] of [['insert', inserted], ['update', updated]] as const) {
        expect(row, door).toMatchObject({ id });
        for (const field of withheldFrom(caller)) expect(row, `${door} ${field}`).not.toHaveProperty(field);
      }
    });

    it('a record expanded through a reference carries none', async () => {
      const note = await ql.findOne(NOTE, { where: { id: 'n1' }, expand: { line: { object: LINE } }, context: as[caller] } as never) as Row;
      expect(note.line).toMatchObject({ id: 'l1' });
      for (const field of withheldFrom(caller)) expect(note.line, field).not.toHaveProperty(field);
      for (const field of servedTo(caller)) expect(note.line, field).toHaveProperty(field);
    });

    it('a filter, a sort, a group and an aggregate over one are refused', async () => {
      for (const field of withheldFrom(caller)) {
        const context = as[caller];
        expect(await outcome(ql.find(LINE, { where: { [field]: { $gt: 1 } }, fields: ['id'], context } as never)), `filter ${field}`)
          .toMatchObject(REFUSED);
        expect(await outcome(ql.find(LINE, { orderBy: [{ field, order: 'asc' }], fields: ['id'], context } as never)), `sort ${field}`)
          .toMatchObject(REFUSED);
        expect(await outcome((ql as any).aggregate(LINE, { groupBy: [field], aggregations: [{ function: 'count', alias: 'n' }], context })), `group ${field}`)
          .toMatchObject({ ...REFUSED, forbiddenFields: [field] });
        expect(await outcome((ql as any).aggregate(LINE, { aggregations: [{ function: 'sum', field, alias: 's' }], context })), `aggregate ${field}`)
          .toMatchObject({ ...REFUSED, forbiddenFields: [field] });
      }
    });

    it('the served object schema, the readable, queryable and writable fields and the record field access leave it out', async () => {
      const context = as[caller];
      const answers: Record<string, Set<string>> = {
        schema: new Set(await plugin.getMetadataReadableFields(LINE, context)),
        readable: new Set(await plugin.getReadableFields(LINE, context)),
        queryable: new Set(await plugin.getQueryableFields(LINE, context)),
        writable: new Set(await plugin.getWritableFields(LINE, context)),
      };
      const access: any = await plugin.getRecordFieldAccess(LINE, 'l1', context);
      answers['record readable'] = new Set(access.readable);
      answers['record editable'] = new Set(access.editable);
      for (const [door, fields] of Object.entries(answers)) {
        for (const field of withheldFrom(caller)) expect(fields.has(field), `${door} ${field}`).toBe(false);
      }
      for (const door of ['schema', 'readable', 'queryable', 'record readable']) {
        for (const field of servedTo(caller)) expect(answers[door]!.has(field), `${door} ${field}`).toBe(true);
      }
    });

    it('a save that names one is refused, and the same save without it is accepted', async () => {
      const context = as[caller];
      const id = `named_${caller}`;
      await ql.insert(LINE, line(id, { amount: 20, weight: 500 }), { context: SYS } as never);
      for (const field of withheldFrom(caller)) {
        expect(await outcome(ql.update(LINE, { [field]: 1 }, { where: { id }, context } as never)), field)
          .toMatchObject({ ...REFUSED, forbiddenFields: [field] });
        expect(await outcome(ql.update(LINE, { title: `${id} ${field}`, [field]: 1 }, { where: { id }, context } as never)), `update ${field}`)
          .toMatchObject({ ...REFUSED, forbiddenFields: [field] });
        expect(await outcome(ql.update(LINE, { title: `${id} ${field}` }, { where: { id }, context } as never)), `update without ${field}`)
          .toHaveProperty('landed');
        const row = { id: `${id}_${field}`, title: id, invoice: 'inv1', currency_code: 'EUR', doc_date: '2026-03-20', weight_unit: 'GRM', cost: 50, crates: 3 };
        expect(await outcome(ql.insert(LINE, { ...row, [field]: 1 }, { context } as never)), `insert ${field}`)
          .toMatchObject({ ...REFUSED, forbiddenFields: [field] });
        expect(await outcome(ql.insert(LINE, row, { context } as never)), `insert without ${field}`).toHaveProperty('landed');
      }
      // Nothing of the refused saves was stored.
      expect(await stored(id)).toMatchObject({ amount_home: 25, weight_kg: 0.5, gated_amount_home: 125, masked_weight_kg: 1.5, derived_amount_home: 125 });
    });

    it('the rate, the factor used, the currency, the unit and the date stay served', async () => {
      const row = await find(caller);
      expect(row).toMatchObject({ currency_code: 'EUR', weight_unit: 'GRM', doc_date: '2026-03-20' });
      for (const field of PREFIXES.flatMap(beside)) expect(row, field).toHaveProperty(field);
    });
  });

  it('a stored computed field that reads a converted value follows it', async () => {
    const row = await find('by_set');
    for (const field of ['fee', 'freight']) expect(row, field).not.toHaveProperty(field);
    expect(await outcome(ql.find(LINE, { where: { fee: { $gt: 1 } }, fields: ['id'], context: as.by_set } as never))).toMatchObject(REFUSED);
    const readable = new Set(await plugin.getReadableFields(LINE, as.by_set));
    for (const field of ['fee', 'freight']) expect(readable.has(field), field).toBe(false);
    expect(await find('no_capability')).toMatchObject({ fee: 250, freight: 4.5 });
  });

  it('a masked source is served masked, and its converted value not at all', async () => {
    const row = await find('masked');
    expect(row).toMatchObject({ masked_amount: '1**', masked_weight: '1***' });
    for (const field of converted('masked_')) expect(row, field).not.toHaveProperty(field);
  });

  it('a source masked with no capability to lift the mask: its converted value is served to no caller, whatever they hold', async () => {
    for (const caller of ['full', 'everything'] as const) {
      const context = as[caller];
      const row = await find(caller);
      expect(row, caller).toMatchObject({ open_masked_amount: '1**', open_masked_weight: '1***', open_masked_amount_rate: 0.8, open_masked_weight_factor: 0.001 });
      const readable = new Set(await plugin.getReadableFields(LINE, context));
      for (const field of converted('open_masked_')) {
        expect(row, `${caller} ${field}`).not.toHaveProperty(field);
        expect(readable.has(field), `${caller} readable ${field}`).toBe(false);
        expect(await outcome((ql as any).aggregate(LINE, { aggregations: [{ function: 'sum', field, alias: 's' }], context })), `${caller} total ${field}`)
          .toMatchObject({ ...REFUSED, forbiddenFields: [field] });
        expect(await outcome(ql.find(LINE, { where: { [field]: { $gt: 1 } }, fields: ['id'], context } as never)), `${caller} filter ${field}`)
          .toMatchObject(REFUSED);
      }
      // Every other converted value is served to them.
      for (const field of PREFIXES.flatMap(converted)) expect(row, `${caller} ${field}`).toHaveProperty(field);
    }
  });

  it('CONTROL: a save that names a converted value, by a caller served its source whole, is accepted and the engine stores its own conversion', async () => {
    await ql.insert(LINE, line('named_full', { amount: 20, weight: 500 }), { context: SYS } as never);
    expect(await outcome(ql.update(LINE, { title: 'named_full again', amount_home: 1, weight_kg: 1 }, { where: { id: 'named_full' }, context: as.full } as never)))
      .toHaveProperty('landed');
    expect(await stored('named_full')).toMatchObject({ title: 'named_full again', amount_home: 25, weight_kg: 0.5 });
  });

  it('CONTROL: a caller served every source whole gets each converted value, the rates and the totals', async () => {
    const row = await find('full');
    expect(row).toMatchObject({
      amount: 100, amount_home: 125, amount_rate: 0.8, weight: 1500, weight_kg: 1.5, weight_factor: 0.001,
      gated_amount_home: 125, gated_weight_kg: 1.5, masked_amount: 100, masked_amount_home: 125, masked_weight_kg: 1.5,
      derived_amount_home: 125, derived_weight_kg: 1.5, fee: 250, freight: 4.5,
    });
    const context = as.full;
    expect(await ql.find(LINE, { where: { amount_home: { $gt: 100 } }, fields: ['id'], orderBy: [{ field: 'weight_kg', order: 'asc' }], context } as never))
      .toEqual([{ id: 'l1' }]);
    const [sum] = await (ql as any).aggregate(LINE, {
      where: { id: { $in: ['l1', 'l2'] } },
      aggregations: [{ function: 'sum', field: 'amount_home', alias: 'home' }, { function: 'sum', field: 'weight_kg', alias: 'kg' }],
      context,
    }) as Row[];
    expect(sum).toMatchObject({ home: 150, kg: 2 });
    const readable = new Set(await plugin.getMetadataReadableFields(LINE, context));
    for (const field of PREFIXES.flatMap(converted)) expect(readable.has(field), field).toBe(true);
  });

  it('CONTROL: hiding only a converted value leaves its source readable', async () => {
    const row = await find('result_only');
    expect(row).toMatchObject({ amount: 100, weight: 1500, amount_rate: 0.8, weight_factor: 0.001 });
    for (const field of converted('')) expect(row, field).not.toHaveProperty(field);
    const readable = new Set(await plugin.getReadableFields(LINE, as.result_only));
    for (const field of sources('')) expect(readable.has(field), field).toBe(true);
    for (const field of converted('')) expect(readable.has(field), field).toBe(false);
  });

  it('the save of a caller who is not served the source still stores the right converted value', async () => {
    // A save that names neither the source nor its result: the date moves, so the engine converts again.
    await ql.insert(LINE, line('s1'), { context: SYS } as never);
    await ql.insert('sys_exchange_rate', { currency: 'EUR', effective_date: '2026-06-01', rate: 0.5, source: 'manual' }, { context: SYS } as never);
    const answer = await ql.update(LINE, { doc_date: '2026-06-02', weight_unit: 'KGM' }, { where: { id: 's1' }, context: as.by_set } as never) as Row;
    for (const field of [...sources(''), ...converted('')]) expect(answer, field).not.toHaveProperty(field);
    expect(await stored('s1')).toMatchObject({ amount: 100, amount_home: 200, amount_rate: 0.5, weight: 1500, weight_kg: 1500, weight_factor: 1 });

    // A save that writes the source the caller may edit and not read, on a new record and on a stored one.
    const inserted = await ql.insert(LINE, line('s2', { amount: 40, weight: 250 }), { context: as.by_set } as never) as Row;
    for (const field of [...sources(''), ...converted('')]) expect(inserted, field).not.toHaveProperty(field);
    expect(await stored('s2')).toMatchObject({ amount: 40, amount_home: 50, amount_rate: 0.8, weight: 250, weight_kg: 0.25, weight_factor: 0.001 });
    await ql.update(LINE, { amount: 80, weight: 750 }, { where: { id: 's2' }, context: as.by_set } as never);
    expect(await stored('s2')).toMatchObject({ amount: 80, amount_home: 100, weight: 750, weight_kg: 0.75 });

    // The caller whose source is computed from a field it may not read saves the record too.
    await ql.update(LINE, { title: 's2 again' }, { where: { id: 's2' }, context: as.input_hidden } as never);
    expect(await stored('s2')).toMatchObject({ title: 's2 again', derived_amount: 100, derived_amount_home: 125, derived_weight_kg: 1.5 });
  });

  it('a roll-up over a converted value stays the parent field\'s: its reader is served the total and not the lines\' values', async () => {
    const invoice = await ql.findOne(INVOICE, { where: { id: 'inv1' }, context: as.by_set } as never) as Row;
    const total = (await ql.findOne(INVOICE, { where: { id: 'inv1' }, context: SYS } as never) as Row);
    expect(total.total_home).toBeGreaterThan(0);
    expect(invoice).toMatchObject({ total_home: total.total_home, total_kg: total.total_kg });
    for (const field of converted('')) expect(await find('by_set'), field).not.toHaveProperty(field);
  });

  it('CONTROL: an object that declares no conversion is served whole, and a read of either object costs the same queries', async () => {
    expect((await ql.find(PLAIN, { where: { id: 'p1' }, context: as.by_set } as never))[0])
      .toMatchObject({ amount: 100, amount_home: 125, weight: 1500, weight_kg: 1.5 });
    const readable = new Set(await plugin.getReadableFields(PLAIN, as.by_set));
    for (const field of ['amount', 'amount_home', 'weight', 'weight_kg']) expect(readable.has(field), field).toBe(true);

    const counted = async (object: string, id: string): Promise<number> => {
      let calls = 0;
      const methods = ['find', 'findOne', 'count', 'aggregate', 'execute'] as const;
      const originals = methods.map((m) => (driver as any)[m]);
      methods.forEach((m, i) => {
        if (typeof originals[i] === 'function') (driver as any)[m] = (...args: unknown[]) => { calls += 1; return originals[i].apply(driver, args); };
      });
      try {
        await ql.find(object, { where: { id }, context: as.by_set } as never);
      } finally {
        methods.forEach((m, i) => { (driver as any)[m] = originals[i]; });
      }
      return calls;
    };
    // Each object's posture is resolved by the reads above; what is counted is one more read.
    await counted(LINE, 'l1');
    await counted(PLAIN, 'p1');
    expect(await counted(LINE, 'l1')).toBe(await counted(PLAIN, 'p1'));
  });
});
