// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Handler source is served to authors (`manage_metadata` or `studio.access`),
 * on the compliance ledger as on the activity stream: a ledger row written for
 * a stored metadata item whose document can carry a handler is served by what
 * it is about (who, when, which item, which action; no entry of the item's
 * body), and a query that evaluates the columns that hold the row before and
 * after is refused whenever it can match such a row. A holder of the ledger's
 * audit capability (`view_all_audit_log`) reads the ledger whole, as an author
 * does.
 *
 * The rows are written by the real audit writer for real writes of
 * `sys_metadata`, as the platform registers it, and every read goes through
 * the real engine middleware chain with the read gate and the query guard
 * mounted by the plugins themselves. The one stand-in is the security service,
 * which serves every field of every object to every reader: what is withheld
 * here is withheld by this rule alone.
 *
 * ⚠️ Disclosure discipline: no test title states a value or a column.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import type { IRealtimeService, RealtimeEventPayload } from '@objectstack/spec/contracts';
import type { EngineAggregateOptions, EngineQueryOptions } from '@objectstack/spec/data';

import { AuditPlugin } from './audit-plugin.js';
import { singlePostureTenancy } from './__tests__/single-posture-tenancy.js';
import { PLATFORM_TARGET_STAND_INS } from './__tests__/system-stand-ins.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const LEDGER = 'sys_audit_log';
const STORED = 'sys_metadata';
/** An ordinary object. */
const TASK = 'lsr_task';
/** An object with a reference field into the ledger. */
const NOTE = 'lsr_note';
const HARNESS_PACKAGE = 'com.objectstack.audit.test.ledger-stored-item-rows';
const ORG = DEFAULT_ORGANIZATION_ID;
/** The columns that hold the row before and after the write. */
const SIDES = ['old_value', 'new_value'] as const;

type Row = Record<string, any>;
type Ctx = EngineQueryOptions['context'];
type Caller = NonNullable<Ctx>;

const SYS = { isSystem: true } as const;
/** The session the stored items are written by: the platform's own write, for one organization. */
const WRITER = { isSystem: true, userId: 'u_lsr_author', tenantId: ORG };
/** Readers served the ledger's rows whole: the two kinds of author, and the holder of the audit capability. */
const AUTHORS: Array<[string, Caller]> = [
  ['a holder of manage_metadata', { userId: 'u_lsr_mm', tenantId: ORG, positions: ['org_admin'], systemPermissions: ['manage_metadata'] }],
  ['a holder of studio.access', { userId: 'u_lsr_studio', tenantId: ORG, positions: ['org_member'], systemPermissions: ['studio.access'] }],
];
const AUTHOR = AUTHORS[0][1];
const AUDITOR: Caller = { userId: 'u_lsr_audit', tenantId: ORG, positions: ['org_member'], systemPermissions: ['view_all_audit_log'] };
const OTHERS: Array<[string, Caller]> = [
  ['an organization administrator', { userId: 'u_lsr_admin', tenantId: ORG, positions: ['org_admin'], systemPermissions: ['setup.access', 'setup.write'] }],
  ['a member', { userId: 'u_lsr_member', tenantId: ORG, positions: ['org_member'] }],
];

/** Synthetic script texts, and a text no row holds. */
const SCRIPT = { one: 'LSRSCRIPTONE71', two: 'LSRSCRIPTTWO72', gone: 'LSRSCRIPTGONE73', none: 'LSRNOMATCH74' };
const hook = (name: string, mark: string) =>
  JSON.stringify({ name, object: TASK, events: ['beforeInsert'], body: { language: 'js', source: `/* ${mark} */ return;` } });
const view = (label: string) => JSON.stringify({ name: 'lsr_board', label, type: 'grid', columns: ['name'] });

/**
 * Where a value holds one of the script texts, whatever key it sits in: every
 * text at every depth is looked at as it is and, when it holds a JSON value,
 * read and walked in turn.
 */
function scriptTextIn(value: unknown, path = '$'): string[] {
  if (typeof value === 'string') {
    if ([SCRIPT.one, SCRIPT.two, SCRIPT.gone].some((mark) => value.includes(mark))) return [path];
    try {
      const read: unknown = JSON.parse(value);
      return (typeof read === 'object' && read !== null) || typeof read === 'string' ? scriptTextIn(read, `${path}<text>`) : [];
    } catch {
      return [];
    }
  }
  if (Array.isArray(value)) return value.flatMap((member, i) => scriptTextIn(member, `${path}[${i}]`));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, member]) => scriptTextIn(member, `${path}.${key}`));
  return [];
}

/** The ADR-0112 envelope the engine's own refusal carries. */
async function expectRefused(probe: Promise<unknown>, columns: string[], label: string): Promise<void> {
  let thrown: any = null;
  try {
    await probe;
  } catch (err) {
    thrown = err;
  }
  expect(thrown, `${label}: the query was answered instead of refused`).not.toBeNull();
  expect(thrown.code, label).toBe('PERMISSION_DENIED');
  expect(thrown.status, label).toBe(403);
  expect(thrown.fields, label).toEqual(columns);
  expect(String(thrown.message), label).toContain('manage_metadata or studio.access');
  expect(String(thrown.message), label).toContain('view_all_audit_log');
  expect(scriptTextIn(String(thrown.message)), label).toEqual([]);
}

describe('handler source is served to authors: the ledger rows of a stored metadata item', () => {
  let kernel: ObjectKernel;
  let engine: ObjectQL;
  const published: RealtimeEventPayload[] = [];
  /** The records written in `beforeAll`, by what they are, and the id of the ledger row about no record. */
  const item = { hook: '', removed: '', view: '', task: '', noRecord: '' };

  const find = (context: Ctx, where: Record<string, unknown>, extra: EngineQueryOptions = {}) =>
    engine.find(LEDGER, { where, context, ...extra }) as Promise<Row[]>;
  const byId = (rows: Row[]) => Object.fromEntries(rows.map((row) => [row.id, row]));
  const about = (rows: Row[], record: string) => rows.filter((row) => row.record_id === record);
  /** A row whose copy names a type that carries no handler: the creation of the view. */
  const namesAViewType = (row: Row) => row.record_id === item.view && row.action === 'create';
  /** The rows about a stored item that are served by the rule: every one but the view's creation. */
  const judged = (rows: Row[]) => rows.filter((row) => row.object_name === STORED && !namesAViewType(row));
  const asStored = (rows: Row[]) => rows.filter((row) => row.object_name !== STORED || namesAViewType(row));

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use({
      name: 'test.security-double',
      version: '0.0.0',
      init: async (ctx: any) =>
        ctx.registerService('security', {
          getReadableFields: async (object: string) => Object.keys(((engine as any).getSchema(object)?.fields ?? {}) as object),
          getQueryableFields: async (object: string) => Object.keys(((engine as any).getSchema(object)?.fields ?? {}) as object),
          canReadObject: async () => true,
          getReadFilter: async () => undefined,
        }),
      start: async () => {},
    } as any);
    await kernel.use(singlePostureTenancy());
    await kernel.use(new AuditPlugin());
    await kernel.bootstrap();

    engine = kernel.getService<ObjectQL>('objectql');
    const driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    engine.registerDriver(driver, true);
    const name = { name: 'name', label: 'Name', type: 'text' as const };
    const objects = [
      { name: TASK, label: 'Task', nameField: 'name', fields: { name, status: { name: 'status', label: 'Status', type: 'text' as const, trackHistory: true } } },
      { name: NOTE, label: 'Note', nameField: 'name', fields: { name, entry: { name: 'entry', label: 'Entry', type: 'lookup' as const, reference: LEDGER } } },
    ];
    for (const object of [...objects, ...PLATFORM_TARGET_STAND_INS]) engine.registry.registerObject(object as any, HARNESS_PACKAGE);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    const realtime: IRealtimeService = {
      publish: async (event: RealtimeEventPayload) => { published.push(event); },
      subscribe: async () => 'sub-1',
      unsubscribe: async () => undefined,
    };
    engine.setRealtimeService(realtime);

    const insert = async (object: string, data: Row, context: Ctx = WRITER) => String((await engine.insert(object, data, { context })).id);
    // A hook: created, its body changed, then another column changed.
    item.hook = await insert(STORED, { type: 'hook', name: 'lsr_guard', state: 'draft', metadata: hook('lsr_guard', SCRIPT.one) });
    await engine.update(STORED, { metadata: hook('lsr_guard', SCRIPT.two) }, { where: { id: item.hook }, context: WRITER });
    await engine.update(STORED, { state: 'active' }, { where: { id: item.hook }, context: WRITER });
    // A hook that is removed again.
    item.removed = await insert(STORED, { type: 'hook', name: 'lsr_gone', state: 'active', metadata: hook('lsr_gone', SCRIPT.gone) });
    await engine.delete(STORED, { where: { id: item.removed }, context: WRITER });
    // A view: a type whose document carries no handler.
    item.view = await insert(STORED, { type: 'view', name: 'lsr_board', state: 'active', metadata: view('Board') });
    await engine.update(STORED, { metadata: view('Open tasks') }, { where: { id: item.view }, context: WRITER });
    // An ordinary record.
    item.task = await insert(TASK, { name: 'Ship', status: 'open' });
    await engine.update(TASK, { status: 'done' }, { where: { id: item.task }, context: WRITER });
    // A row about no record, as the ledger's other writers make them: what it notes sits under a key of the body column's name.
    item.noRecord = await insert(
      LEDGER,
      { action: 'export', user_id: null, object_name: null, record_id: null, tenant_id: ORG, metadata: JSON.stringify({ event: 'lsr.export', metadata: { rows: 3 } }) },
      SYS,
    );
    // Notes that point at the ledger row of the hook's change and of the task's change.
    const changed = (await find(SYS, { object_name: STORED, record_id: item.hook, action: 'update' })).find((row) => scriptTextIn(row).length > 0)!;
    await insert(NOTE, { name: 'about the change', entry: changed.id }, SYS);
    await insert(NOTE, { name: 'about the task', entry: (await find(SYS, { object_name: TASK, action: 'update' }))[0].id }, SYS);
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  it('control: the writer made a row for every write, each for the organization, and the rows about the hooks hold script text at rest', async () => {
    const stored = await find(SYS, { object_name: STORED });
    expect(about(stored, item.hook).map((row) => row.action).sort()).toEqual(['create', 'update', 'update']);
    expect(about(stored, item.removed).map((row) => row.action).sort()).toEqual(['create', 'delete']);
    expect(about(stored, item.view).map((row) => row.action).sort()).toEqual(['create', 'update']);
    for (const row of stored) expect(row.tenant_id, row.id).toBe(ORG);
    for (const mark of [SCRIPT.one, SCRIPT.two, SCRIPT.gone]) {
      expect(stored.filter((row) => JSON.stringify(row).includes(mark)).length, mark).toBeGreaterThan(0);
    }
    // The text sits in the two columns that hold the row before and after, and in no other.
    expect(new Set(scriptTextIn(stored).map((path) => path.split(/[.<[]/)[2]))).toEqual(new Set(SIDES));
    expect(await find(SYS, { object_name: TASK })).toHaveLength(2);
  });

  it('control: what the writer notes beside a row about a stored item repeats no value of that item', async () => {
    // The ledger's own notes column is not part of the query rule (its default
    // view filters by it), which holds only while no writer copies the row
    // there: a writer that starts to turns this red.
    const values = [SCRIPT.one, SCRIPT.two, SCRIPT.gone, 'lsr_guard', 'lsr_gone', 'lsr_board', 'Open tasks', 'beforeInsert'];
    for (const row of await find(SYS, { object_name: STORED })) {
      for (const value of values) expect(String(row.metadata ?? ''), `${row.id} ${value}`).not.toContain(value);
    }
  });

  for (const [label, caller] of OTHERS) {
    describe(label, () => {
      it('is served every row about a stored item an author is, and no script text in any of them, whatever key it sat in', async () => {
        const authors = byId(await find(AUTHOR, { object_name: STORED }));
        const served = await find(caller, { object_name: STORED });
        // (The rows of the item that was removed are served to neither: their record is gone.)
        expect(served.map((row) => row.id).sort()).toEqual(Object.keys(authors).sort());
        expect(about(served, item.hook)).toHaveLength(3);
        expect(scriptTextIn(served)).toEqual([]);
        for (const row of judged(served)) {
          // The row stays: which item, which action, who and when, every column an author is served but the two sides.
          const { old_value: _old, new_value: _new, ...rest } = authors[row.id];
          const { old_value: before, new_value: after, ...mine } = row;
          expect(mine, row.id).toEqual(rest);
          expect(row, row.id).toMatchObject({ object_name: STORED, user_id: WRITER.userId, tenant_id: ORG });
          // No side holds an entry of the body any more; a side that held other columns keeps them.
          for (const side of [before, after]) {
            if (side !== null && side !== undefined) expect(JSON.parse(side), row.id).not.toHaveProperty('metadata');
          }
          expect(scriptTextIn(await engine.findOne(LEDGER, { where: { id: row.id }, context: caller })), row.id).toEqual([]);
        }
        const state = about(served, item.hook).find((row) => row.action === 'update' && JSON.parse(row.new_value).state === 'active');
        expect(state, 'the change of another column keeps both sides').toMatchObject({ old_value: authors[state!.id].old_value });
        const created = about(served, item.hook).find((row) => row.action === 'create')!;
        expect(JSON.parse(created.new_value)).toMatchObject({ name: 'lsr_guard', type: 'hook', state: 'draft' });
        // Asked for one side at a time, the answer is the same.
        for (const fields of [['id', 'old_value'], ['id', 'new_value'], ['id', 'metadata']]) {
          const projected = await find(caller, { object_name: STORED }, { fields });
          expect(projected).toHaveLength(served.length);
          expect(scriptTextIn(projected), fields.join()).toEqual([]);
        }
      });

      it('is served a row that names a type without handler, the rows of an ordinary record and a row about no record as an author is', async () => {
        const [mine, authors] = [await find(caller, {}), byId(await find(AUTHOR, {}))];
        expect(mine).toHaveLength(Object.keys(authors).length);
        const others = asStored(mine);
        expect(others.filter((row) => row.object_name === STORED)).toHaveLength(1);
        expect(others.filter((row) => row.object_name === TASK)).toHaveLength(2);
        expect(others.filter((row) => row.id === item.noRecord)).toHaveLength(1);
        for (const row of others) expect(row, row.id).toEqual(authors[row.id]);
        expect(JSON.parse(mine.find((row) => row.id === item.noRecord)!.metadata)).toEqual({ event: 'lsr.export', metadata: { rows: 3 } });
        // A change of the view names no type: it is judged as a row that can carry a handler.
        const change = about(mine, item.view).find((row) => row.action === 'update')!;
        expect([change.old_value, change.new_value].map((side) => JSON.parse(side))).toEqual([{}, {}]);
      });

      it('lists the ledger, by its own views too, when the query names neither side', async () => {
        expect(await find(caller, { object_name: TASK, record_id: item.task })).toHaveLength(2);
        expect((await find(caller, {}, { orderBy: [{ field: 'created_at', order: 'desc' }] })).length).toBe((await find(AUTHOR, {})).length);
        expect(await engine.count(LEDGER, { where: { object_name: STORED }, context: caller })).toBe(
          await engine.count(LEDGER, { where: { object_name: STORED }, context: AUTHOR }),
        );
        // The condition the ledger's default view puts on its notes column.
        const notes = { $or: [{ metadata: null }, { metadata: { $notContains: 'auth.last_login_stamp' } }] };
        expect((await find(caller, notes)).length).toBe((await find(AUTHOR, notes)).length);
      });

      it('is refused every query over a side that can match a row about a stored item, held value or not', async () => {
        const reaching: Record<string, unknown>[] = [
          { object_name: STORED },
          { object_name: 'sys_metadata_history' },
          {},
          { object_name: { $ne: TASK } },
          { object_name: { $in: [TASK, STORED] } },
          { $or: [{ object_name: TASK }, { object_name: NOTE }] },
          { $not: { object_name: STORED } },
          { object_name: 'SYS_METADATA' },
        ];
        for (const column of SIDES) {
          for (const pin of reaching) {
            const label = `${column} ${JSON.stringify(pin)}`;
            for (const value of [SCRIPT.two, SCRIPT.none]) {
              const where = { ...pin, [column]: { $contains: value } };
              await expectRefused(find(caller, where), [column], label);
              await expectRefused(engine.count(LEDGER, { where, context: caller }), [column], label);
              await expectRefused(find(caller, pin, { search: value, searchFields: [column] }), [column], label);
            }
            await expectRefused(find(caller, pin, { orderBy: [{ field: column, order: 'asc' }] }), [column], label);
            const group: EngineAggregateOptions = { where: pin, groupBy: [column], aggregations: [{ function: 'count', alias: 'n' }], context: caller };
            await expectRefused(engine.aggregate(LEDGER, group), [column], label);
            const counted: EngineAggregateOptions = { where: pin, aggregations: [{ function: 'count', field: column, alias: 'n' }], context: caller };
            await expectRefused(engine.aggregate(LEDGER, counted), [column], label);
          }
        }
      });

      it('a search the server chooses the columns of answers alike for a held text and an absent one', async () => {
        for (const pin of [{ object_name: STORED }, {}]) {
          const held = await find(caller, pin, { search: SCRIPT.two });
          const absent = await find(caller, pin, { search: SCRIPT.none });
          expect(held).toHaveLength(absent.length);
        }
      });

      it('is refused the same condition asked through a reference field into the ledger', async () => {
        for (const column of SIDES) {
          for (const value of [SCRIPT.two, SCRIPT.none]) {
            await expectRefused(engine.find(NOTE, { where: { entry: { [column]: { $contains: value } } }, context: caller }), [column], column);
            await expectRefused(
              engine.find(NOTE, { where: { entry: { object_name: STORED, [column]: { $contains: value } } }, context: caller }),
              [column],
              column,
            );
          }
        }
        // Pinned to another object, the condition is evaluated, as it is for an author.
        const pinned = { entry: { object_name: TASK, new_value: { $contains: 'done' } } };
        expect(await engine.find(NOTE, { where: pinned, context: caller })).toHaveLength(1);
      });

      it('queries a side of the rows of other objects as an author does', async () => {
        for (const where of [
          { object_name: TASK, new_value: { $contains: 'done' } },
          { object_name: { $in: [TASK, NOTE] }, new_value: { $contains: 'done' } },
          { $and: [{ object_name: TASK }, { new_value: { $contains: 'done' } }] },
        ]) {
          const mine = await find(caller, where);
          expect(mine).toHaveLength(1);
          expect(mine).toEqual(await find(AUTHOR, where));
        }
        const sorted = await find(caller, { object_name: TASK }, { orderBy: [{ field: 'new_value', order: 'asc' }] });
        expect(sorted.map((row) => row.id)).toEqual((await find(AUTHOR, { object_name: TASK }, { orderBy: [{ field: 'new_value', order: 'asc' }] })).map((row) => row.id));
      });
    });
  }

  for (const [label, caller] of [...AUTHORS, ['a holder of the audit capability', AUDITOR] as [string, Caller]]) {
    it(`${label} is served the rows whole and may query both sides of them`, async () => {
      const stored = byId(await find(SYS, { object_name: STORED }));
      const served = await find(caller, { object_name: STORED });
      // The audit capability reads past the record's own gate: the rows of the removed item too.
      expect(served).toHaveLength(caller === AUDITOR ? 7 : 5);
      for (const row of served) expect(row, row.id).toEqual(stored[row.id]);
      for (const mark of [SCRIPT.one, SCRIPT.two]) {
        expect(served.filter((row) => JSON.stringify(row).includes(mark)).length, mark).toBeGreaterThan(0);
      }
      for (const column of SIDES) {
        // The change holds the first text before and the second after.
        const held = column === 'old_value' ? SCRIPT.one : SCRIPT.two;
        expect((await find(caller, { object_name: STORED, record_id: item.hook, action: 'update', [column]: { $contains: held } })).length, column).toBe(1);
        expect(await find(caller, { [column]: { $contains: SCRIPT.none } })).toHaveLength(0);
        await find(caller, {}, { orderBy: [{ field: column, order: 'asc' }] });
      }
      expect(await engine.find(NOTE, { where: { entry: { new_value: { $contains: SCRIPT.two } } }, context: caller })).toHaveLength(1);
    });
  }

  it('a record event of such a row carries no script text to any subscriber, and the row of an ordinary record is published as stored', async () => {
    const stored = byId(await find(SYS, {}));
    const events = published.filter((event) => event.object === LEDGER).map((event) => event.payload as Row);
    const of = (record: string) => events.filter((event) => stored[event.recordId]?.record_id === record);
    expect(of(item.hook)).toHaveLength(3);
    expect(of(item.removed)).toHaveLength(2);
    for (const event of [...of(item.hook), ...of(item.removed), ...of(item.view)]) {
      expect(scriptTextIn(event), event.recordId).toEqual([]);
      expect(event.after, event.recordId).toMatchObject({ object_name: STORED, record_id: stored[event.recordId].record_id, action: stored[event.recordId].action });
    }
    expect(of(item.task)).toHaveLength(2);
    for (const event of of(item.task)) {
      for (const column of SIDES) expect(event.after[column], event.recordId).toEqual(stored[event.recordId][column]);
    }
    const noRecord = events.find((event) => event.recordId === item.noRecord)!;
    expect(JSON.parse(noRecord.after.metadata)).toEqual({ event: 'lsr.export', metadata: { rows: 3 } });
  });
});
