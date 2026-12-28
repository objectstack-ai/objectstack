// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The copies the audit objects hold of a record follow the record's own door.
 *
 * The activity stream (`sys_activity`: `summary`, `record_label`, `metadata`,
 * `changed_fields`, `milestone_key`) and the compliance ledger
 * (`sys_audit_log`: `old_value`, `new_value`) carry values of the record each
 * row is about. They are served to a reader through the reader's field answer
 * (`served-fields.ts`). The rule, per reader of those copies:
 *
 *  - no field-visibility service installed: nothing narrows a direct read of
 *    the record either, so the copies are served whole;
 *  - a service installed with no field answer for this reader (`undefined`,
 *    or a throw): a non-system reader is served none of those columns, the
 *    activity rows the redaction withholds as rows (an update, a fired
 *    milestone, an unstamped row) are not served, a filter, sort or grouping
 *    over one of the columns is refused, and a server-chosen search leaves
 *    them out of its set;
 *  - a system read is served them whole.
 *
 * ## The rig
 *
 * A real `ObjectQL` over the real SQLite driver, the real `AuditPlugin` (its
 * CRUD mirror writes every row below, and its middleware chain serves them),
 * and one stand-in: the security service, answering the contract members the
 * audit plugin asks. The stand-in's field answer about the record's object for
 * a non-system reader is switched per case. A real security plugin
 * behind the generic data door is pinned in `plugin-security`
 * (`audit-copies-field-answer.integration.test.ts` there).
 *
 * Disclosure discipline: no test title states a value.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import type { EngineAggregateOptions, EngineQueryOptions } from '@objectstack/spec/data';

import { AuditPlugin } from './audit-plugin.js';
import { ACTIVITY_QUERY_GUARD, AUDIT_LOG_QUERY_GUARD, withheldSearchColumns } from './parent-field-query-guard.js';
import { singlePostureTenancy } from './__tests__/single-posture-tenancy.js';
import { USER_STAND_IN } from './__tests__/system-stand-ins.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const ACTIVITY = 'sys_activity';
const LEDGER = 'sys_audit_log';
const ITEM = 'acf_item';
const HARNESS_PACKAGE = 'com.objectstack.audit.test.audit-copies-field-answer';

const SYS: EngineQueryOptions['context'] = { isSystem: true } as EngineQueryOptions['context'];
const MEMBER = { userId: 'u_member', tenantId: 'org_1', positions: ['org_member'] } as unknown as EngineQueryOptions['context'];

/** Synthetic values, one per field per version. */
const V = { secret1: 'ACFSECRETONE41', secret2: 'ACFSECRETTWO42', open1: 'ACFOPENONE43', open2: 'ACFOPENTWO44' };
const VALUES = Object.values(V);

const itemObject = {
  name: ITEM,
  label: 'Copies Item',
  titleFormat: '{name}',
  fields: {
    name: { name: 'name', label: 'Name', type: 'text' as const },
    f_secret: { name: 'f_secret', label: 'Secret', type: 'text' as const },
    f_open: { name: 'f_open', label: 'Open', type: 'text' as const },
  },
};

/** The activity stream's value-bearing columns, as the field redaction names them. */
const ACTIVITY_VALUE_COLUMNS = ['summary', 'record_label', 'metadata', 'changed_fields', 'milestone_key'];
const LEDGER_VALUE_COLUMNS = ['old_value', 'new_value'];

type Row = Record<string, any>;
type Mode = 'answer' | 'undefined' | 'throw';

/** How the stand-in answers a non-system reader's field question about the item. */
let mode: Mode = 'answer';

async function boot(withSecurity: boolean) {
  const kernel = new ObjectKernel({ logger: { level: 'silent' } });
  let engine!: ObjectQL;
  const allFields = (object: string): string[] | undefined => {
    const schema = (engine as any).getSchema(object);
    return schema ? ['id', ...Object.keys((schema.fields ?? {}) as Record<string, unknown>)] : undefined;
  };
  const fieldAnswer = async (object: string, context?: any): Promise<string[] | undefined> => {
    const all = allFields(object);
    if (!all) return undefined;
    if (context?.isSystem || object !== ITEM) return all;
    if (mode === 'undefined') return undefined;
    if (mode === 'throw') throw new Error('field answer unavailable');
    return all;
  };
  const security = {
    getReadableFields: fieldAnswer,
    getQueryableFields: fieldAnswer,
    async canReadObject(): Promise<boolean> {
      return true;
    },
    async getReadFilter(): Promise<Record<string, unknown> | undefined> {
      return undefined;
    },
    async explain(_request: { object: string }, context?: any): Promise<{ allowed: boolean }> {
      return { allowed: !context?.isSystem };
    },
  };
  await kernel.use(new ObjectQLPlugin());
  if (withSecurity) {
    await kernel.use({
      name: 'test.security-double',
      version: '0.0.0',
      init: async (ctx: any) => ctx.registerService('security', security),
      start: async () => {},
    } as any);
  }
  await kernel.use(singlePostureTenancy());
  await kernel.use(new AuditPlugin());
  await kernel.bootstrap();

  engine = kernel.getService<ObjectQL>('objectql');
  const driver = new SqliteWasmDriver({ filename: ':memory:' });
  await driver.connect();
  engine.registerDriver(driver, true);
  engine.registry.registerObject(itemObject as any, HARNESS_PACKAGE);
  engine.registry.registerObject(USER_STAND_IN as any, HARNESS_PACKAGE);
  await engine.syncSchemas();
  await installDefaultOrganization(engine);

  const id = String((await engine.insert(
    ITEM,
    { name: 'item', f_secret: V.secret1, f_open: V.open1 },
    { context: SYS },
  )).id);
  await engine.update(ITEM, { f_secret: V.secret2, f_open: V.open2 }, { where: { id }, context: SYS });
  return { kernel, engine, security, id };
}

const shutdown = async (kernel: ObjectKernel | undefined) => {
  if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
};

/** The engine's refusal of a call, as `{ code, status }`; `undefined` when it was not refused. */
async function refusalOf(run: () => Promise<unknown>): Promise<{ code: unknown; status: unknown } | undefined> {
  try {
    await run();
    return undefined;
  } catch (err: any) {
    return { code: err?.code, status: err?.status ?? err?.statusCode };
  }
}

describe('the audit copies of a record are served only where the reader\'s field answer can be had', () => {
  let kernel: ObjectKernel;
  let engine: ObjectQL;
  let security: Awaited<ReturnType<typeof boot>>['security'];
  let itemId = '';

  const scoped = () => ({ object_name: ITEM, record_id: itemId });
  const activity = (context: EngineQueryOptions['context']) =>
    engine.find(ACTIVITY, { where: scoped(), orderBy: [{ field: 'timestamp', order: 'asc' }], context }) as Promise<Row[]>;
  const ledger = (context: EngineQueryOptions['context']) =>
    engine.find(LEDGER, { where: scoped(), orderBy: [{ field: 'created_at', order: 'asc' }], context }) as Promise<Row[]>;

  beforeAll(async () => {
    ({ kernel, engine, security, id: itemId } = await boot(true));
  }, 120_000);

  afterAll(async () => {
    mode = 'answer';
    await shutdown(kernel);
  }, 30_000);

  it('control: at rest, both copies carry the values this file reasons about', async () => {
    mode = 'answer';
    const rows = [...(await activity(SYS)), ...(await ledger(SYS))];
    const blob = JSON.stringify(rows);
    for (const v of VALUES) expect(blob).toContain(v);
    expect((await activity(SYS)).map((r) => r.type)).toEqual(['created', 'updated']);
    expect((await ledger(SYS)).map((r) => r.action)).toEqual(['create', 'update']);
  });

  it('control: a reader the service answers for is served both copies', async () => {
    mode = 'answer';
    const rows = await activity(MEMBER);
    expect(rows.map((r) => r.type)).toEqual(['created', 'updated']);
    expect(JSON.stringify(rows)).toContain(V.secret2);
    expect(JSON.stringify(await ledger(MEMBER))).toContain(V.secret2);
    expect(await refusalOf(() => engine.find(ACTIVITY, { where: { ...scoped(), summary: { $contains: 'x' } }, context: MEMBER })))
      .toBeUndefined();
    // (The parent is named: with none, the query could match a row about a stored metadata item,
    // which only an author or a holder of the audit capability may ask; `ledger-stored-item-rows`.)
    expect(await refusalOf(() => engine.find(LEDGER, { where: { ...scoped(), new_value: { $contains: 'x' } }, context: MEMBER })))
      .toBeUndefined();
    expect(await refusalOf(() =>
      engine.find(ACTIVITY, { where: scoped(), orderBy: [{ field: 'summary', order: 'asc' }], context: MEMBER })))
      .toBeUndefined();
  });

  describe.each(['undefined', 'throw'] as const)('a service installed whose field answer is %s', (noAnswer) => {
    it('the activity stream serves the member no value-bearing column of any row', async () => {
      mode = noAnswer;
      const rows = await activity(MEMBER);
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) for (const col of ACTIVITY_VALUE_COLUMNS) expect(row, `${row.type} ${col}`).not.toHaveProperty(col);
      const blob = JSON.stringify(rows);
      for (const v of VALUES) expect(blob).not.toContain(v);
    });

    it('the activity stream withholds the update row as a row, and its count agrees', async () => {
      mode = noAnswer;
      const rows = await activity(MEMBER);
      expect(rows.map((r) => r.type)).toEqual(['created']);
      expect(await engine.count(ACTIVITY, { where: scoped() }, { context: MEMBER })).toBe(rows.length);
    });

    it('the by-id activity read serves no value-bearing column either', async () => {
      mode = noAnswer;
      const [created] = (await activity(SYS)).filter((r) => r.type === 'created');
      const row = (await engine.findOne(ACTIVITY, { where: { id: created.id }, context: MEMBER })) as Row;
      expect(row?.id).toBe(created.id);
      for (const col of ACTIVITY_VALUE_COLUMNS) expect(row).not.toHaveProperty(col);
    });

    it('the compliance ledger serves the member no before/after copy', async () => {
      mode = noAnswer;
      const rows = await ledger(MEMBER);
      expect(rows.map((r) => r.action)).toEqual(['create', 'update']);
      for (const row of rows) for (const col of LEDGER_VALUE_COLUMNS) expect(row, `${row.action} ${col}`).not.toHaveProperty(col);
      const blob = JSON.stringify(rows);
      for (const v of VALUES) expect(blob).not.toContain(v);
    });

    it('a query over an activity value-bearing column is refused', async () => {
      mode = noAnswer;
      const refusal = await refusalOf(() =>
        engine.find(ACTIVITY, { where: { ...scoped(), summary: { $contains: 'x' } }, context: MEMBER }));
      expect(refusal).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    });

    it('a query over a ledger before/after column is refused', async () => {
      mode = noAnswer;
      const refusal = await refusalOf(() =>
        engine.find(LEDGER, { where: { ...scoped(), new_value: { $contains: 'x' } }, context: MEMBER }));
      expect(refusal).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    });

    it('a sort over an activity value-bearing column is refused', async () => {
      mode = noAnswer;
      const refusal = await refusalOf(() =>
        engine.find(ACTIVITY, { where: scoped(), orderBy: [{ field: 'summary', order: 'asc' }], context: MEMBER }));
      expect(refusal).toEqual({ code: 'PERMISSION_DENIED', status: 403 });
    });

    it('a grouping by a value-bearing column is refused at both objects', async () => {
      mode = noAnswer;
      for (const [object, column] of [[ACTIVITY, 'summary'], [LEDGER, 'new_value']] as const) {
        const options: EngineAggregateOptions = {
          where: scoped(),
          groupBy: [column],
          aggregations: [{ function: 'count', alias: 'n' }],
          context: MEMBER,
        };
        expect(await refusalOf(() => engine.aggregate(object, options)), object)
          .toEqual({ code: 'PERMISSION_DENIED', status: 403 });
      }
    });

    it('a query naming no parent object over a value-bearing column is refused', async () => {
      mode = noAnswer;
      for (const [object, column] of [[ACTIVITY, 'summary'], [LEDGER, 'new_value']] as const) {
        expect(await refusalOf(() =>
          engine.find(object, { where: { [column]: { $contains: 'x' } }, context: MEMBER })), object)
          .toEqual({ code: 'PERMISSION_DENIED', status: 403 });
      }
    });

    it('a projection naming the value-bearing columns is served without them', async () => {
      mode = noAnswer;
      const activityRows = (await engine.find(ACTIVITY, {
        where: scoped(),
        fields: ['id', 'type', ...ACTIVITY_VALUE_COLUMNS],
        context: MEMBER,
      })) as Row[];
      expect(activityRows.map((r) => r.type)).toEqual(['created']);
      for (const row of activityRows) for (const col of ACTIVITY_VALUE_COLUMNS) expect(row, col).not.toHaveProperty(col);
      const ledgerRows = (await engine.find(LEDGER, {
        where: scoped(),
        fields: ['id', 'action', ...LEDGER_VALUE_COLUMNS],
        context: MEMBER,
      })) as Row[];
      expect(ledgerRows.map((r) => r.action).sort()).toEqual(['create', 'update']);
      for (const row of ledgerRows) for (const col of LEDGER_VALUE_COLUMNS) expect(row, col).not.toHaveProperty(col);
      for (const v of VALUES) expect(JSON.stringify([...activityRows, ...ledgerRows])).not.toContain(v);
    });

    it('the by-id read of the update row serves nothing', async () => {
      mode = noAnswer;
      const [updated] = (await activity(SYS)).filter((r) => r.type === 'updated');
      expect(updated?.id).toBeTruthy();
      expect(await engine.findOne(ACTIVITY, { where: { id: updated.id }, context: MEMBER })).toBeFalsy();
    });

    it('a server-chosen search leaves the value-bearing columns out of its set', async () => {
      mode = noAnswer;
      for (const [guard, columns] of [[ACTIVITY_QUERY_GUARD, ['summary']], [AUDIT_LOG_QUERY_GUARD, ['new_value']]] as const) {
        const withheld = await withheldSearchColumns(
          engine as any,
          guard,
          security,
          { where: scoped(), context: MEMBER, searchFields: [...columns, 'id'] },
          { warn: () => {} },
        );
        expect(withheld, guard.object).toEqual(columns);
      }
    });

    it('a system read is served both copies whole', async () => {
      mode = noAnswer;
      const rows = await activity(SYS);
      expect(rows.map((r) => r.type)).toEqual(['created', 'updated']);
      const blob = JSON.stringify([...rows, ...(await ledger(SYS))]);
      for (const v of VALUES) expect(blob).toContain(v);
    });
  });
});

describe('with no field-visibility service installed, the copies are served whole, as the record is', () => {
  let kernel: ObjectKernel;
  let engine: ObjectQL;
  let itemId = '';
  const scoped = () => ({ object_name: ITEM, record_id: itemId });

  beforeAll(async () => {
    mode = 'answer';
    ({ kernel, engine, id: itemId } = await boot(false));
  }, 120_000);

  afterAll(async () => {
    await shutdown(kernel);
  }, 30_000);

  it('a direct read of the record by the member is served whole', async () => {
    const [record] = (await engine.find(ITEM, { where: { id: itemId }, context: MEMBER })) as Row[];
    expect(record).toMatchObject({ f_secret: V.secret2, f_open: V.open2 });
  });

  it('the activity stream serves the member every row with its values', async () => {
    const rows = (await engine.find(ACTIVITY, { where: scoped(), context: MEMBER })) as Row[];
    expect(rows.map((r) => r.type).sort()).toEqual(['created', 'updated']);
    expect(JSON.stringify(rows)).toContain(V.secret2);
    expect(rows.every((r) => typeof r.summary === 'string' && r.summary.length > 0)).toBe(true);
  });

  it('the compliance ledger serves the member its before/after copies', async () => {
    const rows = (await engine.find(LEDGER, { where: scoped(), context: MEMBER })) as Row[];
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).toContain(V.secret1);
  });

  it('a query over a value-bearing column is not refused', async () => {
    expect(await refusalOf(() =>
      engine.find(ACTIVITY, { where: { ...scoped(), summary: { $contains: 'x' } }, context: MEMBER }))).toBeUndefined();
    expect(await refusalOf(() =>
      engine.find(LEDGER, { where: { ...scoped(), new_value: { $contains: 'x' } }, context: MEMBER }))).toBeUndefined();
  });
});
